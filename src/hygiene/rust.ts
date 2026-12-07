import type { Issue } from "./rules";
import { dirOf, isGenerated, joinRel } from "./source";

export interface RustReport {
  issues: Issue[];
  crates: number;
  notEvaluated: string[];
}

type Toml = Record<string, unknown>;
const parseToml = (text: string): Toml | null => {
  try {
    return Bun.TOML.parse(text) as Toml;
  } catch {
    return null;
  }
};
const lineOfKey = (text: string, key: string, after = 0) => {
  const idx = text
    .slice(after)
    .search(
      new RegExp(
        `^\\s*(?:\\[[^\\]]*\\.)?${key.replace(/[.*+?^${}()|[\]-]/g, "\\$&")}(?:\\]|\\s*=|\\.)`,
        "m",
      ),
    );
  return idx === -1 ? 1 : text.slice(0, after + idx).split("\n").length;
};

/** Crates whose library name differs from the package name (resolved via cargo metadata upstream). */
const LIB_NAMES: Record<string, string> = {
  "xml-rs": "xml",
  "rustls-webpki": "webpki",
  "md-5": "md5",
  "sha-1": "sha1",
  "rust-crypto": "crypto",
  "rust-ini": "ini",
  "pretty-env-logger": "pretty_env_logger",
};

/**
 * Blanks Rust comments (including nested block comments) and, unless
 * keepStrings, string/char literal contents; lifetimes and labels stay code.
 */
export function maskRust(text: string, keepStrings = false) {
  const out: string[] = [];
  const n = text.length;
  const blank = (x: string) => x.replace(/[^\n]/g, " ");
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      out.push(blank(text.slice(i, stop)));
      i = stop;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      let depth = 0;
      let j = i;
      while (j < n) {
        if (text[j] === "/" && text[j + 1] === "*") {
          depth++;
          j += 2;
        } else if (text[j] === "*" && text[j + 1] === "/") {
          depth--;
          j += 2;
          if (depth === 0) break;
        } else j++;
      }
      out.push(blank(text.slice(i, j)));
      i = j;
      continue;
    }
    const raw = /^b?r(#*)"/.exec(text.slice(i, i + 64));
    if (raw && !/[\w]/.test(text[i - 1] ?? "")) {
      const close = `"${raw[1]}`;
      const start = i + raw[0].length;
      const end = text.indexOf(close, start);
      const stop = end === -1 ? n : end;
      out.push(
        raw[0],
        keepStrings ? text.slice(start, stop) : blank(text.slice(start, stop)),
        text.slice(stop, stop + close.length),
      );
      i = stop + close.length;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out.push(
        '"',
        keepStrings ? text.slice(i + 1, j) : blank(text.slice(i + 1, j)),
        '"',
      );
      i = j + 1;
      continue;
    }
    if (ch === "'") {
      // Char literal ('x', '\n', '\u{..}') versus lifetime or label ('a).
      const esc = text[i + 1] === "\\";
      const end = esc
        ? text.indexOf("'", i + 2)
        : text[i + 2] === "'"
          ? i + 2
          : -1;
      if (end !== -1 && end - i <= 12) {
        out.push("'", blank(text.slice(i + 1, end)), "'");
        i = end + 1;
        continue;
      }
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

function words(text: string) {
  const freq = new Map<string, number>();
  for (const m of text.matchAll(/[A-Za-z_]\w*/g))
    freq.set(m[0], (freq.get(m[0]) ?? 0) + 1);
  return freq;
}

/**
 * Rust hygiene: `.rs` files outside every crate target's module tree (never
 * compiled), private free functions with no other reference in the crate,
 * unused Cargo dependencies (cargo-machete heuristic), and unused
 * `[workspace.dependencies]` entries.
 */
export function analyzeRust(
  files: string[],
  read: (path: string) => string | null,
): RustReport {
  const issues: Issue[] = [];
  const notEvaluated: string[] = [];
  const tomls = files.filter((f) => /(?:^|\/)Cargo\.toml$/.test(f));
  if (!tomls.length) return { issues, crates: 0, notEvaluated };
  const fileSet = new Set(files);
  const crateDirs = tomls.map(dirOf);
  const owner = (f: string) =>
    crateDirs
      .filter((d) => d === "" || f.startsWith(`${d}/`))
      .sort((a, b) => b.length - a.length)[0];
  let crates = 0;
  const workspaceRefs = new Set<string>();
  for (const tomlPath of tomls) {
    const text = read(tomlPath) ?? "";
    const toml = parseToml(text);
    if (!toml) continue;
    for (const section of [
      "dependencies",
      "dev-dependencies",
      "build-dependencies",
    ])
      for (const [name, spec] of Object.entries((toml[section] as Toml) ?? {}))
        if (
          spec &&
          typeof spec === "object" &&
          (spec as Toml).workspace === true
        )
          workspaceRefs.add(name);
    for (const target of Object.values((toml.target as Toml) ?? {}))
      for (const section of [
        "dependencies",
        "dev-dependencies",
        "build-dependencies",
      ])
        for (const [name, spec] of Object.entries(
          ((target as Toml)[section] as Toml) ?? {},
        ))
          if (
            spec &&
            typeof spec === "object" &&
            (spec as Toml).workspace === true
          )
            workspaceRefs.add(name);
  }
  // [workspace.metadata.cargo-machete] ignored applies to every member under that workspace.
  const workspaceIgnores: {
    dir: string;
    names: string[];
    renamed: Record<string, string>;
  }[] = [];
  for (const tomlPath of tomls) {
    const ws = parseToml(read(tomlPath) ?? "")?.workspace as Toml | undefined;
    const meta = (ws?.metadata as Toml)?.["cargo-machete"] as Toml | undefined;
    const names = (meta?.ignored as string[]) ?? [];
    const renamed = (meta?.renamed as Record<string, string>) ?? {};
    if (names.length || Object.keys(renamed).length)
      workspaceIgnores.push({ dir: dirOf(tomlPath), names, renamed });
  }
  for (const tomlPath of tomls) {
    const text = read(tomlPath) ?? "";
    const toml = parseToml(text);
    if (!toml) continue;
    const dir = dirOf(tomlPath);
    const ws = toml.workspace as Toml | undefined;
    const wsIgnored = new Set(
      (((ws?.metadata as Toml)?.["cargo-machete"] as Toml)
        ?.ignored as string[]) ?? [],
    );
    if (ws?.dependencies) {
      const after = text.search(/^\s*\[workspace\.dependencies\]/m);
      for (const name of Object.keys(ws.dependencies as Toml))
        if (!workspaceRefs.has(name) && !wsIgnored.has(name))
          issues.push({
            rule: "unused-dependency",
            path: tomlPath,
            line: lineOfKey(text, name, Math.max(0, after)),
            symbol: name,
            confidence: "high",
            message: `Workspace dependency '${name}' is not referenced by any member (\`${name}.workspace = true\`)`,
          });
    }
    const pkg = toml.package as Toml | undefined;
    if (!pkg) continue;
    crates++;
    const rs = files.filter(
      (f) =>
        f.endsWith(".rs") && owner(f) === dir && !/(?:^|\/)target\//.test(f),
    );
    const code = new Map<string, string>();
    const structure = new Map<string, string>();
    for (const f of rs) {
      const raw = read(f) ?? "";
      code.set(f, maskRust(raw, true));
      structure.set(f, maskRust(raw));
    }
    // Crate targets.
    const roots = new Set<string>();
    const add = (p: string | undefined) => {
      if (!p) return;
      const rel = joinRel(dir, p);
      if (fileSet.has(rel)) roots.add(rel);
    };
    add("src/lib.rs");
    add("src/main.rs");
    add(typeof pkg.build === "string" ? pkg.build : "build.rs");
    add(((toml.lib as Toml)?.path as string) ?? undefined);
    for (const kind of ["bin", "example", "test", "bench"])
      for (const t of (toml[kind] as Toml[] | undefined) ?? [])
        add(t.path as string);
    for (const f of rs) {
      const rel = dir ? f.slice(dir.length + 1) : f;
      if (
        /^src\/bin\/[^/]+\.rs$|^src\/bin\/[^/]+\/main\.rs$|^(?:examples|tests|benches)\/[^/]+\.rs$|^(?:examples|tests|benches)\/[^/]+\/main\.rs$/.test(
          rel,
        )
      )
        roots.add(f);
    }
    // Module files can live in directories the shared walker skips (for example `build/`);
    // read them directly when a declaration names them.
    const exists = (f: string) =>
      fileSet.has(f) || code.has(f) || read(f) !== null;
    const load = (f: string) => {
      if (code.has(f)) return;
      const raw = read(f) ?? "";
      code.set(f, maskRust(raw, true));
      structure.set(f, maskRust(raw));
    };
    // Module tree, walked from a set of target roots.
    let uncertain = false;
    const walk = (start: Iterable<string>) => {
      const reached = new Set<string>();
      const queue = [...start].map((f) => ({ f, root: true }));
      while (queue.length) {
        const { f, root } = queue.pop() as { f: string; root: boolean };
        if (reached.has(f)) continue;
        reached.add(f);
        load(f);
        const src = code.get(f) ?? "";
        const shape = structure.get(f) ?? "";
        const base = dirOf(f);
        const stem = (f.split("/").pop() ?? "").replace(/\.rs$/, "");
        const modDir =
          root || stem === "mod" || stem === "lib" || stem === "main"
            ? base
            : joinRel(base, stem);
        const inline: { name: string; depth: number }[] = [];
        let depth = 0;
        const tokens = src.matchAll(
          /(#\[path\s*=\s*"([^"]+)"\]\s*(?:#!?\[[^\]]*\]\s*)*)?(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*([;{])|[{}]|\b(?:include!|include_str!)\s*\(\s*(?:concat!\s*\()?[^)]*?"([^"]+\.rs)"/g,
        );
        for (const m of tokens) {
          // Braces and declarations only count outside literals.
          if (shape[m.index ?? 0] !== src[m.index ?? 0]) continue;
          if (m[0] === "{") {
            depth++;
            continue;
          }
          if (m[0] === "}") {
            depth--;
            while (inline.length && inline[inline.length - 1].depth > depth)
              inline.pop();
            continue;
          }
          if (m[5]) {
            const target = joinRel(base, m[5]);
            if (exists(target)) queue.push({ f: target, root: false });
            else uncertain = true;
            continue;
          }
          const name = m[3];
          if (m[4] === "{") {
            depth++;
            inline.push({ name, depth });
            continue;
          }
          const nested = inline.map((x) => x.name).join("/");
          if (m[2]) {
            const target = joinRel(base, nested, m[2]);
            if (exists(target)) queue.push({ f: target, root: false });
            else uncertain = true;
            continue;
          }
          const candidates = [
            joinRel(modDir, nested, `${name}.rs`),
            joinRel(modDir, nested, name, "mod.rs"),
          ];
          const hit = candidates.find((c) => exists(c));
          if (hit) queue.push({ f: hit, root: false });
        }
        if (/\bmacro_rules!\s*\w+[\s\S]*?\bmod\s+\$/.test(src))
          uncertain = true;
      }
      return reached;
    };
    const reached = walk(roots);
    if (roots.size)
      for (const f of rs) {
        if (reached.has(f) || isGenerated(f, read(f) ?? "")) continue;
        issues.push({
          rule: "orphaned-source-file",
          path: f,
          line: 1,
          confidence: uncertain ? "medium" : "high",
          message:
            "Rust file is not part of any crate target's module tree, so it is never compiled",
        });
      }
    // Private free functions never referenced in the crate.
    const freq = words([...code.values()].join("\n"));
    for (const f of rs) {
      if (!reached.has(f)) continue;
      const lines = (code.get(f) ?? "").split("\n");
      for (let i = 0; i < lines.length; i++) {
        const m =
          /^(?:const\s+|async\s+|unsafe\s+|extern\s+"[^"]*"\s+)*fn\s+([A-Za-z_]\w*)/.exec(
            lines[i],
          );
        if (!m || m[1] === "main") continue;
        let k = i - 1;
        while (k >= 0 && !lines[k].trim()) k--;
        // Single-line or multi-line attributes (`#[cfg_attr(\n  ...\n)]`) keep the function.
        if (k >= 0 && (/^\s*#!?\[/.test(lines[k]) || /\]\s*$/.test(lines[k])))
          continue;
        if ((freq.get(m[1]) ?? 0) > 1) continue;
        issues.push({
          rule: "unused-symbol",
          path: f,
          line: i + 1,
          symbol: m[1],
          confidence: "medium",
          message: `Private function '${m[1]}' is never referenced in the crate (rustc dead_code)`,
        });
      }
    }
    // Unused Cargo dependencies (cargo-machete heuristic).
    const ignored = new Set(
      (((pkg.metadata as Toml)?.["cargo-machete"] as Toml)
        ?.ignored as string[]) ?? [],
    );
    for (const x of wsIgnored) ignored.add(x);
    // [*.metadata.cargo-machete.renamed] maps a package to the library name used in code.
    const renamed: Record<string, string> = {};
    for (const w of workspaceIgnores)
      if (w.dir === "" || dir === w.dir || dir.startsWith(`${w.dir}/`)) {
        for (const x of w.names) ignored.add(x);
        Object.assign(renamed, w.renamed);
      }
    Object.assign(
      renamed,
      (((pkg.metadata as Toml)?.["cargo-machete"] as Toml)?.renamed as Record<
        string,
        string
      >) ?? {},
    );
    // Build scripts only satisfy build-dependencies, and crate sources only normal ones.
    const buildScripts = [...roots].filter(
      (r) =>
        /build\.rs$/.test(r) || r === joinRel(dir, String(pkg.build ?? "")),
    );
    // Build-script evidence includes every module the build script declares (`mod embed;`).
    const buildRoots = walk(buildScripts);
    for (const f of walk([...roots].filter((r) => !buildScripts.includes(r))))
      buildRoots.delete(f);
    const all = [...code]
      .filter(([f]) => !buildRoots.has(f))
      .map(([, c]) => c)
      .join("\n");
    const build = [...buildRoots].map((r) => code.get(r) ?? "").join("\n");
    const sections: [string, Toml][] = [];
    for (const s of ["dependencies", "dev-dependencies", "build-dependencies"])
      sections.push([s, (toml[s] as Toml) ?? {}]);
    for (const target of Object.values((toml.target as Toml) ?? {}))
      for (const s of [
        "dependencies",
        "dev-dependencies",
        "build-dependencies",
      ])
        sections.push([s, ((target as Toml)[s] as Toml) ?? {}]);
    const tomlLines = text.split("\n");
    for (const [section, deps] of sections)
      for (const name of Object.keys(deps)) {
        if (ignored.has(name)) continue;
        const ident = (renamed[name] ?? LIB_NAMES[name] ?? name).replace(
          /-/g,
          "_",
        );
        const haystack = section === "build-dependencies" ? build : all;
        const header = text.search(
          new RegExp(`^\\s*\\[(?:target\\.[^\\]]+\\.)?${section}\\]`, "m"),
        );
        const re = new RegExp(
          `(?<![\\w:])(?:::)?${ident}(?:::|\\s*;|\\s+as\\b|!)|extern\\s+crate\\s+${ident}\\b|\\buse\\s+${ident}\\b|#\\[${ident}::`,
        );
        if (re.test(haystack)) continue;
        const line = lineOfKey(text, name, Math.max(0, header));
        // A nearby comment explaining feature-only or transitive intent lowers confidence.
        const above: string[] = [];
        for (let l = line - 2; l >= 0; l--) {
          const t = tomlLines[l] ?? "";
          if (!t.trim() || /^\s*\[/.test(t)) break;
          if (/^\s*#/.test(t)) above.push(t);
        }
        const intent =
          /feature|transitive|unification|not (?:used|imported) directly|re-?export|pinned/i.test(
            above.join(" "),
          );
        issues.push({
          rule: "unused-dependency",
          path: tomlPath,
          line,
          symbol: name,
          ...(intent ? { confidence: "low" as const } : {}),
          message: `Cargo ${section.replace(/ies$/, "y")} '${name}' is not referenced in ${section === "build-dependencies" ? "build.rs" : "crate sources"} (cargo-machete heuristic; feature-only crates need [package.metadata.cargo-machete] ignored)`,
        });
      }
  }
  notEvaluated.push(
    "Rust: methods, trait items, struct fields, and cfg-gated code need the compiler (cargo check with dead_code and unused_imports warnings, cargo-udeps for dependencies).",
  );
  return { issues, crates, notEvaluated };
}
