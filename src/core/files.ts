import { lstatSync, readdirSync, readFileSync } from "node:fs";
import ignore from "ignore";
import { digest, local, scoped } from "./io";
import { run } from "./process";

// Directories that never hold project source: tool state, caches, installed
// dependencies, and private configuration. Skipped at any depth.
const skippedDir =
  /^(?:\.git|\.backstage|\.codex|\.claude|\.idea|\.vscode|\.docker|\.password-store|\.terraform|\.cocoindex_code|\.codebase-memory|\.aws|\.azure|\.ssh|\.gnupg|\.kube|\.config|node_modules|vendor|coverage|\.next|\.venv|__pycache__|\.cache)$/i;
// Files that commonly hold credentials. Excluded from discovery unless a caller
// (such as the secret scanner) asks for them.
const secretFile =
  /^(?:\.mcp\.json|mcp_config\.json|\.gitconfig|\.env.*|\.git-credentials|\.netrc|\.vault-token|auth\.json|service-account.*\.json|.*\.tfstate(?:\..*)?|\.npmrc|\.pypirc|id_(?:rsa|dsa|ed25519|ecdsa).*|credentials.*|secrets?(?:\..*)?|.*\.(?:pem|key|pfx|p12|kdbx|jks))$/i;
// Source files named like secrets (src/secrets.ts, credentials.py) are code.
const codeFile =
  /\.(?:[cm]?[jt]sx?|py|go|rs|rb|php|java|kt|kts|cs|fs|vb|swift|ex|exs|scala|vue|svelte|dart)$/i;
const dataFile = /(?:\.(?:sqlite|db)|\.min\.(?:js|css))$/i;
// Build output names. They are skipped only when they look generated, so a
// workspace package named `build` or a package's `bin/` scripts stay visible.
const outputDir = /^(?:bin|build|dist|target|obj)$/i;
const manifest =
  /^(?:package\.json|pyproject\.toml|setup\.py|setup\.cfg|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|build\.sbt|CMakeLists\.txt|composer\.json|mix\.exs|pubspec\.yaml|Gemfile|.*\.(?:csproj|fsproj|vbproj|sln))$/;
const dotnetProject =
  /\.(?:csproj|fsproj|vbproj|sln)$|^Directory\.Build\.props$/;
function looksGenerated(dir: string, name: string, siblings: string[]) {
  let inside: string[] = [];
  try {
    inside = readdirSync(dir);
  } catch {
    return true;
  }
  if (inside.some((n) => manifest.test(n))) return false;
  const lower = name.toLowerCase();
  if (lower === "target")
    return (
      inside.includes("CACHEDIR.TAG") ||
      inside.includes(".rustc_info.json") ||
      siblings.some((n) =>
        /^(?:Cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|build\.sbt)$/.test(n),
      )
    );
  if (lower === "bin" || lower === "obj")
    return (
      inside.includes("project.assets.json") ||
      inside.includes("Debug") ||
      inside.includes("Release") ||
      siblings.some(
        (n) => dotnetProject.test(n) || /^build\.gradle(?:\.kts)?$/.test(n),
      )
    );
  // build/ and dist/ next to a project manifest are that project's output.
  return siblings.some((n) => manifest.test(n));
}
export type SkippedPath = {
  path: string;
  reason: "private" | "secret-name" | "generated" | "data" | "size";
};
export type FilesOptions = {
  /** Include credential-named files (for secret scanning only). */
  includeSecretFiles?: boolean;
  /** Receives paths left out for a reason other than ignore rules. */
  skipped?: SkippedPath[];
};
export function files(
  root: string,
  exclusions: string[] = [],
  max = 20000,
  options: FilesOptions = {},
) {
  const output: string[] = [];
  let count = 0,
    total = 0;
  const global = ignore().add(exclusions);
  const skip = (path: string, reason: SkippedPath["reason"]) => {
    if (options.skipped && options.skipped.length < 5000)
      options.skipped.push({ path, reason });
  };
  type Rule = { base: string; rule: ReturnType<typeof ignore> };
  function walk(base: string, rules: Rule[]) {
    const dir = base ? scoped(root, base) : root;
    const ig = base ? `${base}/.gitignore` : ".gitignore";
    const info = lstatSync(`${dir}/.gitignore`, { throwIfNoEntry: false });
    if (info?.isFile() && info.size < 100000)
      rules = [
        ...rules,
        { base, rule: ignore().add(readFileSync(scoped(root, ig), "utf8")) },
      ];
    const items = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const siblings = items.map((i) => i.name);
    for (const item of items) {
      if (++count > max * 5)
        throw Error("Discovery entry budget exceeded. Narrow --project.");
      if (item.isSymbolicLink() || (!item.isFile() && !item.isDirectory()))
        continue;
      const path = base ? `${base}/${item.name}` : item.name,
        candidate = path + (item.isDirectory() ? "/" : "");
      if (global.ignores(candidate)) continue;
      let omit = false;
      for (const r of rules) {
        const s = r.rule.test(
          r.base ? candidate.slice(r.base.length + 1) : candidate,
        );
        if (s.ignored) omit = true;
        if (s.unignored) omit = false;
      }
      if (omit) continue;
      // Matched for files too: a linked worktree's `.git` is a file.
      if (skippedDir.test(item.name)) {
        if (!/^(?:\.git|\.backstage|node_modules)$/.test(item.name))
          skip(path, "private");
        continue;
      }
      if (item.isDirectory()) {
        if (
          outputDir.test(item.name) &&
          looksGenerated(scoped(root, path), item.name, siblings)
        ) {
          skip(path, "generated");
          continue;
        }
        walk(path, rules);
        continue;
      }
      if (
        secretFile.test(item.name) &&
        !codeFile.test(item.name) &&
        !options.includeSecretFiles
      ) {
        skip(path, "secret-name");
        continue;
      }
      if (dataFile.test(item.name)) {
        skip(path, "data");
        continue;
      }
      const size = lstatSync(scoped(root, path)).size;
      if (size > 512000) {
        skip(path, "size");
        continue;
      }
      total += size;
      if (output.length >= max || total > 128_000_000)
        throw Error(
          "Discovery budget exceeded. Narrow --project or configure exclusions.",
        );
      output.push(path);
    }
  }
  walk("", []);
  if (
    output.length &&
    run("git", ["rev-parse", "--is-inside-work-tree"], root).out.trim() ===
      "true"
  ) {
    const ignored = run(
      "git",
      [
        "-c",
        "core.fsmonitor=false",
        "check-ignore",
        "--no-index",
        "--stdin",
        "-z",
      ],
      root,
      10000,
      `${output.join("\0")}\0`,
    );
    if (ignored.code !== 0 && ignored.code !== 1)
      throw Error("Git ignore policy could not be evaluated");
    const blocked = new Set(ignored.out.split("\0"));
    return output.filter((f) => !blocked.has(f));
  }
  return output;
}
/** Working-tree paths reported by `git status` (staged, unstaged, and untracked). */
export function changedFiles(root: string): string[] {
  // -z keeps paths verbatim (no octal quoting of non-ASCII names).
  const r = run("git", ["status", "--porcelain", "-uall", "-z"], root, 10000);
  if (r.status !== "pass") return [];
  const out: string[] = [];
  const parts = r.out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    out.push(entry.slice(3));
    // A rename or copy is followed by its original path, which is not a change.
    if (entry[0] === "R" || entry[0] === "C") i++;
  }
  return out;
}
const secretPattern =
  /-----BEGIN [^\n]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[a-zA-Z0-9]{30,}/;
export function hasSecret(s: string) {
  return secretPattern.test(s);
}
export function source(root: string, path: string) {
  const b = readFileSync(scoped(root, path));
  if (b.includes(0)) return null;
  const s = b.toString("utf8");
  return secretPattern.test(s) ? null : s;
}
export type StatEntry = {
  mtimeMs: number;
  /** Change time: unlike mtime it cannot be set back by touch -r, cp -p or rsync -t. */
  ctimeMs?: number;
  size: number;
  hash: string | null;
};
export type StatCache = Record<string, StatEntry>;
export function loadStatCache(root: string): StatCache {
  try {
    const raw = local<unknown>(root, "index/stat-cache.json", null);
    if (raw && typeof raw === "object" && !Array.isArray(raw))
      return raw as StatCache;
  } catch {
    // Ignore corrupt cache and rebuild lazily.
  }
  return Object.create(null);
}
export function hashFileCached(
  root: string,
  path: string,
  prev: StatCache,
  next: StatCache,
): string | null {
  const st = lstatSync(scoped(root, path));
  const hit = prev[path];
  if (
    hit &&
    hit.mtimeMs === st.mtimeMs &&
    hit.ctimeMs === st.ctimeMs &&
    hit.size === st.size
  ) {
    next[path] = hit;
    return hit.hash;
  }
  const text = source(root, path);
  const hash = text === null ? null : digest(text);
  next[path] = {
    mtimeMs: st.mtimeMs,
    ctimeMs: st.ctimeMs,
    size: st.size,
    hash,
  };
  return hash;
}
