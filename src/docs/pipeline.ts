import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import type { Config } from "../core/config";
import { files, source } from "../core/files";
import { atomic, digest, json, locked, scoped } from "../core/io";
import { redact, run, runJsTool } from "../core/process";
import { toolPath } from "../registry/install";
import { fenceTracker } from "../spec/parse";
import { docTools } from "./audit";

/**
 * GitHub's heading slug (github-slugger): the rendered text, lowercased, with
 * everything except letters, marks, numbers, `_`, `-`, and spaces removed, then
 * each space turned into `-` (so `Skills & Presets` becomes `skills--presets`).
 */
export function slugifyHeading(raw: string) {
  return (
    raw
      .replace(/`([^`]*)`/g, "$1")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "")
      // Underscore emphasis is markup, not text (`_Optional_ settings` renders as "Optional settings");
      // intraword underscores (`snake_case`) stay.
      .replace(
        /(^|[^\p{L}\p{N}_])(_{1,3})(?=\S)(.+?)(?<=\S)\2(?![\p{L}\p{N}_])/gu,
        "$1$3",
      )
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
      .replace(/ /g, "-")
  );
}
export function headingAnchors(content: string): Set<string> {
  const anchors = new Set<string>();
  const counts = new Map<string, number>();
  const fences = fenceTracker();
  for (const [i, line] of content.split("\n").entries()) {
    if (fences.step(line, i + 1)) continue;
    const hm = line.match(/^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*\r?$/);
    if (!hm) continue;
    const base = slugifyHeading(hm[1].trim());
    if (!base) continue;
    // Duplicates get -1, -2, ... skipping any suffix another heading already uses.
    let slug = base;
    while (anchors.has(slug)) {
      const n = (counts.get(base) ?? 0) + 1;
      counts.set(base, n);
      slug = `${base}-${n}`;
    }
    anchors.add(slug);
  }
  return anchors;
}
function stripInlineCode(line: string) {
  return line.replace(/(`+)[^`]*?\1/g, "");
}
function extractInlineTargets(line: string): string[] {
  const cleaned = stripInlineCode(line);
  const targets: string[] = [];
  let i = 0;
  while (i < cleaned.length) {
    const open = cleaned.indexOf("](", i);
    if (open < 0) break;
    const pos = open + 2;
    if (cleaned[pos] === "<") {
      const closeAngle = cleaned.indexOf(">", pos + 1);
      if (closeAngle > pos) {
        targets.push(cleaned.slice(pos + 1, closeAngle));
        i = closeAngle + 1;
        continue;
      }
    }
    let depth = 1;
    let end = pos;
    while (end < cleaned.length && depth > 0) {
      const ch = cleaned[end];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (/\s/.test(ch) && depth === 1) break;
      if (depth > 0) end++;
    }
    const raw = cleaned.slice(pos, end).trim();
    if (raw) targets.push(raw);
    i = end + 1;
  }
  return targets;
}
export function docs(
  root: string,
  cfg: Config,
  action: string,
  arg?: string,
  format = "html",
  limit = 30,
) {
  const paths = files(root, cfg.exclude),
    md = paths.filter((p) => /\.(?:md|mdx)$/i.test(p));
  if (action === "validate" || action === "audit") {
    const broken: { path: string; line: number; target: string }[] = [];
    const anchorCache = new Map<string, Set<string>>();
    const anchorsFor = (relPath: string) => {
      const hit = anchorCache.get(relPath);
      if (hit) return hit;
      const body = source(root, relPath) ?? "";
      const set = headingAnchors(body);
      anchorCache.set(relPath, set);
      return set;
    };
    let remote = 0;
    for (const f of md) {
      const fences = fenceTracker();
      const body = source(root, f) ?? "";
      const lines = body.split("\n");
      for (const [i, l] of lines.entries()) {
        if (fences.step(l, i + 1)) continue;
        const targets = extractInlineTargets(l);
        const refDef = l.match(
          /^\s*\[[^\]]+\]:\s*(<[^>]+>|[^\s]+)(?:\s+["'(].*)?$/,
        );
        if (refDef) targets.push(refDef[1].replace(/^<|>$/g, ""));
        for (const rawTarget of targets) {
          const [filePart, hashPart] = rawTarget.split("#");
          const cleanFile = filePart.split("?")[0];
          if (/^(?:https?:|mailto:|tel:)/i.test(rawTarget)) {
            remote++;
            continue;
          }
          if (!cleanFile && hashPart) {
            try {
              const anchor = decodeURIComponent(hashPart).toLowerCase();
              if (!anchorsFor(f).has(anchor))
                broken.push({ path: f, line: i + 1, target: rawTarget });
            } catch {
              broken.push({ path: f, line: i + 1, target: rawTarget });
            }
            continue;
          }
          if (!cleanFile) continue;
          try {
            const rel = posix.normalize(
              posix.join(posix.dirname(f), decodeURIComponent(cleanFile)),
            );
            if (!existsSync(scoped(root, rel))) throw Error();
            if (hashPart && /\.(?:md|mdx)$/i.test(rel)) {
              const anchor = decodeURIComponent(hashPart).toLowerCase();
              if (!anchorsFor(rel).has(anchor))
                broken.push({ path: f, line: i + 1, target: rawTarget });
            }
          } catch {
            broken.push({ path: f, line: i + 1, target: rawTarget });
          }
        }
      }
    }
    const checks = action === "audit" ? docTools(root, md) : [];
    return {
      checks,
      status:
        broken.length || checks.some((c) => c.status === "fail")
          ? "fail"
          : checks.some((c) => c.status === "unavailable")
            ? "unavailable"
            : "pass",
      gate: "local-links",
      documents: md.length,
      broken,
      remoteSkipped: remote,
    };
  }
  if (action === "index") {
    const entries = md.flatMap((path) => {
      const s = source(root, path);
      return s === null
        ? []
        : [
            {
              path,
              hash: digest(s),
              headings: s
                .split("\n")
                .filter((l) => /^#{1,6} /.test(l))
                .map((l) => l.slice(0, 150)),
            },
          ];
    });
    locked(root, () =>
      atomic(root, ".backstage/docs/index.json", json(entries)),
    );
    return { status: "pass", count: entries.length };
  }
  if (action === "search") {
    if (!arg) throw Error("Supply documentation search text");
    if (!Number.isInteger(limit) || limit < 1 || limit > 200)
      throw Error("Supply a limit between 1 and 200");
    const q = arg.toLowerCase();
    const hits: { path: string; line: number; evidence: string }[] = [];
    for (const path of md) {
      const lines = source(root, path)?.split("\n") ?? [];
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          hits.push({ path, line: i + 1, evidence: lines[i].slice(0, 200) });
          if (hits.length >= limit) return hits;
        }
      }
    }
    return hits;
  }
  if (action !== "export" && action !== "diagram")
    throw Error("Unknown docs action");
  if (!arg || !paths.includes(arg))
    throw Error("Choose an eligible project input");
  if (
    action === "export" &&
    (!md.includes(arg) || !["html", "docx", "pdf"].includes(format))
  )
    throw Error("Choose Markdown input and html, docx or pdf output");
  if (action === "diagram" && !arg.endsWith(".mmd"))
    throw Error("Choose a .mmd file");
  const input = source(root, arg);
  if (input === null) throw Error("Private or binary input excluded");
  const tmp = mkdtempSync(join(tmpdir(), "backstage-doc-"));
  try {
    let cmd: string[], name: string;
    const ext = action === "diagram" ? "svg" : format,
      output = join(tmp, `export.${ext}`);
    if (action === "diagram") {
      if (
        !/^\s*(flowchart|graph)\b/.test(input) ||
        /%%|click\s|https?:|<|@\{|href|image:/i.test(input)
      )
        throw Error("Only local, declarative flowcharts are supported");
      atomic(tmp, "diagram.mmd", input);
      name = "mmdc";
      cmd = ["-i", join(tmp, "diagram.mmd"), "-o", output];
    } else {
      atomic(tmp, "document.md", input);
      name = "pandoc";
      cmd = [
        "--sandbox",
        "--standalone",
        "--from=markdown-raw_html-raw_tex-raw_attribute-yaml_metadata_block",
        "--output",
        output,
        join(tmp, "document.md"),
      ];
      if (format === "docx") {
        // A non-embedded Pandoc distribution needs its installed DOCX template.
        // Give the writer a resource-free AST so it can load only its own assets.
        const ast = run(
          name,
          [cmd[0], cmd[2], "--to=json", join(tmp, "document.md")],
          tmp,
          15000,
        );
        if (ast.status !== "pass")
          return {
            status: ast.status,
            tool: name,
            code: ast.code,
            reason: "Sandboxed Markdown reader unavailable",
            detail: redact(ast.error).slice(0, 800) || undefined,
          };
        const document = JSON.parse(ast.out, (key, value) => {
          if (key === "meta") return {};
          if (value?.t === "Image")
            return { t: "Span", c: [["", [], []], value.c[1]] };
          return value;
        });
        atomic(tmp, "document.json", json(document));
        cmd = [
          "--from=json",
          "--to=docx",
          "--standalone",
          "--output",
          output,
          join(tmp, "document.json"),
        ];
      }
    }
    const path = name === "mmdc" ? toolPath(root, "mermaid") : null;
    const r = path
      ? runJsTool(path, cmd, tmp, 30000)
      : run(name, cmd, tmp, 30000);
    if (r.status !== "pass")
      return {
        status: r.status,
        tool: name,
        code: r.code,
        reason:
          "Check the renderer, supported options and PDF/browser prerequisites",
        detail: redact(r.error).slice(0, 800) || undefined,
      };
    const out = `.backstage/docs/${digest(input).slice(0, 20)}.${ext}`;
    locked(root, () => {
      mkdirSync(scoped(root, ".backstage/docs"), {
        recursive: true,
        mode: 0o700,
      });
      copyFileSync(output, scoped(root, out));
    });
    return { status: "pass", tool: name, artifact: out };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
