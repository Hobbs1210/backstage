import type { Issue } from "./rules";
import { dirOf, isGenerated, stripComments } from "./source";

export interface GoReport {
  issues: Issue[];
  modules: number;
  packages: number;
  notEvaluated: string[];
}

const lineAt = (text: string, idx: number) =>
  text.slice(0, idx).split("\n").length;

function words(text: string) {
  const freq = new Map<string, number>();
  for (const m of text.matchAll(/[A-Za-z_]\w*/g))
    freq.set(m[0], (freq.get(m[0]) ?? 0) + 1);
  return freq;
}

/**
 * Go hygiene following staticcheck U1000 liveness rules: exported identifiers
 * and methods are treated as used; unexported package-level functions, types,
 * variables, and constants with no other reference in their package are
 * reported, as are `internal/` packages nothing in the module imports and
 * direct `require`s no package imports.
 */
export function analyzeGo(
  files: string[],
  read: (path: string) => string | null,
): GoReport {
  const issues: Issue[] = [];
  const notEvaluated: string[] = [];
  const mods = files.filter((f) => /(?:^|\/)go\.mod$/.test(f));
  if (!mods.length) return { issues, modules: 0, packages: 0, notEvaluated };
  const modDirs = mods.map(dirOf);
  const owner = (f: string) =>
    modDirs
      .filter((d) => d === "" || f.startsWith(`${d}/`))
      .sort((a, b) => b.length - a.length)[0];
  let packageCount = 0;
  // Imports from every module in the repository: Go lets any package under the
  // parent of `internal/` import it, and nested modules (go.mod in a
  // subdirectory, go.work workspaces) share that path prefix.
  const repoImports = new Set<string>();
  for (const f of files) {
    if (!f.endsWith(".go") || /(?:^|\/)(?:vendor|testdata)\//.test(f)) continue;
    const code = stripComments(read(f) ?? "", "c");
    for (const block of code.matchAll(/\bimport\s*\(([\s\S]*?)\)/g))
      for (const m of block[1].matchAll(/"([^"]+)"/g)) repoImports.add(m[1]);
    for (const m of code.matchAll(/\bimport\s+(?:[\w.]+\s+)?"([^"]+)"/g))
      repoImports.add(m[1]);
  }
  const workspace = files.some((f) => /(?:^|\/)go\.work$/.test(f));
  const multiModule = mods.length > 1 || workspace;
  if (multiModule)
    notEvaluated.push(
      `Go: ${mods.length} module(s)${workspace ? " and a go.work workspace" : ""}; internal packages are checked against imports from every module, at low confidence, because replace directives and workspaces outside this scan may import them.`,
    );
  for (const mod of mods) {
    const text = read(mod) ?? "";
    const dir = dirOf(mod);
    const modulePath = /^\s*module\s+(\S+)/m.exec(text)?.[1] ?? "";
    const goFiles = files.filter(
      (f) =>
        f.endsWith(".go") &&
        owner(f) === dir &&
        !/(?:^|\/)(?:vendor|testdata)\//.test(f),
    );
    const sources = new Map<
      string,
      { raw: string; code: string; masked: string; pkg: string }
    >();
    for (const f of goFiles) {
      const raw = read(f);
      if (raw === null) continue;
      const code = stripComments(raw, "c");
      sources.set(f, {
        raw,
        code,
        // Raw-string contents blanked so text such as "type x ..." inside `...` is not a declaration.
        masked: stripComments(raw, "c", true),
        pkg: /^\s*package\s+(\w+)/m.exec(code)?.[1] ?? "",
      });
    }
    // Imports across the module.
    const imports = new Set<string>();
    for (const { code } of sources.values()) {
      for (const block of code.matchAll(/\bimport\s*\(([\s\S]*?)\)/g))
        for (const m of block[1].matchAll(/"([^"]+)"/g)) imports.add(m[1]);
      for (const m of code.matchAll(/\bimport\s+(?:[\w.]+\s+)?"([^"]+)"/g))
        imports.add(m[1]);
    }
    // go.mod direct requirements.
    const tools = new Set(
      [...text.matchAll(/^\s*tool\s+(\S+)/gm)].map((m) => m[1]),
    );
    for (const block of text.matchAll(/^\s*tool\s*\(([\s\S]*?)\)/gm))
      for (const m of block[1].matchAll(/^\s*(\S+)/gm)) tools.add(m[1]);
    const requires: { path: string; idx: number }[] = [];
    for (const block of text.matchAll(/^\s*require\s*\(([\s\S]*?)^\s*\)/gm)) {
      const base = (block.index ?? 0) + block[0].indexOf(block[1]);
      for (const m of block[1].matchAll(/^\s*(\S+)\s+v\S+(.*)$/gm))
        if (!/\/\/\s*indirect/.test(m[2]))
          requires.push({ path: m[1], idx: base + (m.index ?? 0) });
    }
    for (const m of text.matchAll(/^\s*require\s+(\S+)\s+v\S+(.*)$/gm))
      if (!/\/\/\s*indirect/.test(m[2]))
        requires.push({ path: m[1], idx: m.index ?? 0 });
    for (const r of requires) {
      const used =
        [...imports].some((i) => i === r.path || i.startsWith(`${r.path}/`)) ||
        [...tools].some((t) => t === r.path || t.startsWith(`${r.path}/`));
      if (used) continue;
      issues.push({
        rule: "unused-dependency",
        path: mod,
        line: lineAt(text, r.idx),
        symbol: r.path,
        confidence: "high",
        message: `Go module '${r.path}' is required directly but no package in this module imports it (go mod tidy would drop or mark it indirect)`,
      });
    }
    // Packages.
    const byDir = new Map<string, string[]>();
    for (const f of sources.keys())
      byDir.set(dirOf(f), [...(byDir.get(dirOf(f)) ?? []), f]);
    packageCount += byDir.size;
    for (const [pkgDir, list] of byDir) {
      const rel = dir ? pkgDir.slice(dir.length + 1) : pkgDir;
      const importPath = [modulePath, rel].filter(Boolean).join("/");
      const nonTest = list.filter((f) => !f.endsWith("_test.go"));
      const pkgName = /^\s*package\s+(\w+)/m.exec(
        sources.get(nonTest[0] ?? list[0])?.code ?? "",
      )?.[1];
      if (
        /(?:^|\/)internal(?:\/|$)/.test(rel) &&
        nonTest.length &&
        pkgName !== "main" &&
        ![...repoImports].some(
          (i) => i === importPath || i.startsWith(`${importPath}/`),
        ) &&
        !nonTest.every((f) => isGenerated(f, sources.get(f)?.raw ?? ""))
      )
        issues.push({
          rule: "unused-package",
          path: nonTest[0],
          line: 1,
          symbol: importPath,
          ...(multiModule || list.some((f) => f.endsWith("_test.go"))
            ? { confidence: "low" as const }
            : {}),
          message: multiModule
            ? `Internal package '${importPath}' is not imported by any module in this repository`
            : `Internal package '${importPath}' is not imported anywhere in the module (Go forbids imports from outside it)`,
        });
      // Unexported package-level declarations (plus exported ones in package main),
      // grouped by package clause: generator files (`package main` + //go:build ignore) share
      // a directory with the library package but not its identifiers.
      const freqByPkg = new Map<string, Map<string, number>>();
      const linkedByPkg = new Map<string, string>();
      for (const name of new Set(list.map((f) => sources.get(f)?.pkg ?? ""))) {
        const same = list.filter(
          (f) =>
            sources.get(f)?.pkg === name ||
            sources.get(f)?.pkg === `${name}_test`,
        );
        freqByPkg.set(
          name,
          words(same.map((f) => sources.get(f)?.code ?? "").join("\n")),
        );
        linkedByPkg.set(
          name,
          same.map((f) => sources.get(f)?.raw ?? "").join("\n"),
        );
      }
      for (const f of nonTest) {
        const src = sources.get(f);
        const filePkg = src?.pkg ?? "";
        const freq = freqByPkg.get(filePkg) ?? new Map<string, number>();
        const linked = linkedByPkg.get(filePkg) ?? "";
        if (
          !src ||
          isGenerated(f, src.raw) ||
          /^\s*import\s+"C"/m.test(src.code)
        )
          continue;
        const lines = src.masked.split("\n");
        const rawLines = src.raw.split("\n");
        let group: "var" | "const" | null = null;
        let iota = false;
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (group) {
            if (/^\)/.test(line)) {
              group = null;
              continue;
            }
            const m =
              /^\t([A-Za-z_]\w*)\b(?:\s*,\s*[A-Za-z_]\w*)*\s*(?:[\w.*[\]]+\s*)?(?:=|$)/.exec(
                line,
              );
            if (m && !(group === "const" && iota)) consider(m[1], group, i);
            continue;
          }
          const open = /^(var|const)\s*\(/.exec(line);
          if (open) {
            group = open[1] as "var" | "const";
            const end = lines.findIndex((l, k) => k > i && /^\)/.test(l));
            iota =
              group === "const" &&
              lines
                .slice(i, end === -1 ? undefined : end)
                .join("\n")
                .includes("iota");
            continue;
          }
          const fn = /^func\s+([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*\(/.exec(line);
          if (fn) {
            const bodyless =
              !/\{\s*$/.test(line) &&
              !/\{/.test(lines[i + 1] ?? "") &&
              !line.includes("{");
            if (!bodyless) consider(fn[1], "func", i);
            continue;
          }
          const single = /^(type|var|const)\s+([A-Za-z_]\w*)\b/.exec(line);
          if (single) consider(single[2], single[1], i);
        }
        function consider(name: string, kind: string, i: number) {
          if (name === "_" || name === "init" || name === "main") return;
          const exported = /^[A-Z]/.test(name);
          if (exported && filePkg !== "main") return;
          if (
            new RegExp(
              `//go:linkname\\s+${name}\\b|//export\\s+${name}\\b`,
            ).test(linked)
          )
            return;
          if (/^\s*\/\/\s*(?:lint:ignore|nolint)/.test(rawLines[i - 1] ?? ""))
            return;
          if ((freq.get(name) ?? 0) > 1) return;
          issues.push({
            rule: "unused-symbol",
            path: f,
            line: i + 1,
            symbol: name,
            confidence: "medium",
            message: `Package-level ${kind} '${name}' is never referenced in package ${filePkg || "?"} (staticcheck U1000)`,
          });
        }
      }
    }
  }
  notEvaluated.push(
    "Go: unused methods, struct fields, and exported identifiers in library packages need staticcheck (U1000) or deadcode; build-tag variants are read together, so platform-specific uses keep identifiers alive.",
  );
  return { issues, modules: mods.length, packages: packageCount, notEvaluated };
}
