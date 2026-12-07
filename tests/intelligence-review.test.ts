import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Config, defaults } from "../src/core/config";
import { computeWorktreeOverlay } from "../src/core/worktree";
import { scan } from "../src/detection/scan";
import { smartContext } from "../src/intelligence/context";
import { extractFile, maskNonCode } from "../src/intelligence/extract";
import {
  discoverCommunities,
  indexDelta,
  indexFreshness,
  listIndexableFiles,
  MAX_INDEX_FILES,
  rebuildIndex,
  traceSymbol,
} from "../src/intelligence/graph";
import { hybridSearch } from "../src/intelligence/hybrid";
import {
  compare,
  HYPERFINE_MAX_MS,
  hyperfineCommand,
  hyperfineTimeoutMs,
  quoteShellWord,
  tCritical95,
  welchDf,
} from "../src/performance/measure";
import { search } from "../src/search/query";
import { openStore, withStoreReadOnly } from "../src/storage/db";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0)
    throw Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout.trim();
}
function write(root: string, tree: Record<string, string>) {
  for (const [path, body] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
}
/** Synthetic project; committed to a fresh Git repository unless `git` is false. */
function project(
  tree: Record<string, string>,
  options: { git?: boolean; untracked?: Record<string, string> } = {},
) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "backstage-review-")));
  tempDirs.push(dir);
  write(dir, tree);
  if (options.git !== false) {
    git(dir, ["init", "--quiet"]);
    git(dir, ["config", "user.email", "test@example.com"]);
    git(dir, ["config", "user.name", "Backstage Test"]);
    git(dir, ["config", "commit.gpgsign", "false"]);
    // Windows runners default to autocrlf=true, which rewrites worktree checkouts to CRLF.
    git(dir, ["config", "core.autocrlf", "false"]);
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "initial", "--quiet"]);
  }
  if (options.untracked) write(dir, options.untracked);
  return dir;
}
const cfgWith = (exclude: string[] = []): Config => ({ ...defaults, exclude });
const indexedPaths = (root: string) =>
  withStoreReadOnly(root, (db) =>
    (db.query("SELECT path FROM files").all() as { path: string }[]).map(
      (r) => r.path,
    ),
  ) ?? [];
const symbolFiles = (root: string) =>
  withStoreReadOnly(root, (db) =>
    (
      db.query("SELECT DISTINCT file_path FROM symbols").all() as {
        file_path: string;
      }[]
    ).map((r) => r.file_path),
  ) ?? [];
// Credential-shaped values are assembled at runtime and never printed.
const piece = (...parts: string[]) => parts.join("");
const pause = () => Bun.sleepSync(25);

describe("native store discovery and privacy", () => {
  test("item 1: untracked credential files are never indexed or returned by hybrid search and context", () => {
    const root = project(
      { "src/app.ts": "export function quokkaHandler() { return 1; }\n" },
      {
        untracked: {
          ".env.local": "DB_HOST=localhost\nQUOKKA_MODE=quokkaHandler\n",
          "credentials.json": '{"host":"localhost","quokkaHandler":true}\n',
          "config/secrets.yaml": "quokkaHandler: on\n",
          // Code-named like a secret but holding a credential-shaped value.
          "src/leaky.ts": `export const quokkaToken = "${piece("gh", "p_")}${"a".repeat(36)}";\n`,
        },
      },
    );
    const cfg = cfgWith();
    const stats = rebuildIndex(root, cfg, { full: true });
    const paths = indexedPaths(root);
    expect(paths).toContain("src/app.ts");
    for (const p of [
      ".env.local",
      "credentials.json",
      "config/secrets.yaml",
      "src/leaky.ts",
    ])
      expect(paths).not.toContain(p);
    expect(stats.unindexedPaths).toContain("src/leaky.ts");

    const res = hybridSearch(root, "quokkaHandler quokka", { exclude: [] });
    const hitPaths = res.hits.map((h) => h.path);
    expect(hitPaths).toContain("src/app.ts");
    expect(hitPaths).not.toContain(".env.local");
    expect(hitPaths).not.toContain("credentials.json");
    expect(hitPaths).not.toContain("src/leaky.ts");
    expect(res.freshness).toBe("fresh");

    const ctx = smartContext(root, "quokkaToken quokkaHandler", {
      exclude: [],
    });
    const shown = [...ctx.focus.map((f) => f.path), ...ctx.outline];
    expect(JSON.stringify(shown)).not.toContain("leaky");
    expect(JSON.stringify(ctx.focus)).not.toContain(piece("gh", "p_"));
  });

  test("item 2: exclude uses the same gitignore glob semantics as text search", () => {
    const root = project({
      "src/keep.ts": "export function walrusKeep() { return 1; }\n",
      "src/private/hidden.ts": "export function walrusHidden() { return 2; }\n",
      "src/sample.fixture.ts":
        "export function walrusFixture() { return 3; }\n",
      "deep/a/b/private/x.ts": "export function walrusDeep() { return 4; }\n",
    });
    const exclude = ["src/private/**", "*.fixture.ts", "**/private/"];
    rebuildIndex(root, cfgWith(exclude), { full: true });
    expect(indexedPaths(root).sort()).toEqual(["src/keep.ts"]);
    expect(listIndexableFiles(root, exclude)).toEqual(["src/keep.ts"]);
    const res = hybridSearch(root, "walrus", { exclude });
    expect(res.hits.every((h) => h.path === "src/keep.ts")).toBe(true);
    expect(res.freshness).toBe("fresh");
  });

  test("item 12: workspace package named build is detected and code named like secrets is searchable", () => {
    const root = project({
      "package.json": JSON.stringify({
        name: "root",
        workspaces: ["packages/*"],
      }),
      "packages/build/package.json": JSON.stringify({
        name: "build",
        dependencies: { react: "^19.0.0" },
      }),
      "packages/build/src/index.ts": "export const ok = 1;\n",
      "src/credentials.ts":
        "export function narwhalCredentialStore() { return 'vault'; }\n",
      "src/secrets.py": "def narwhal_secret_rotation():\n    return 1\n",
    });
    const s = scan(root);
    const build = s.boundaries.find((b) => b.path === "packages/build");
    expect(build?.profiles).toContain("react");

    const text = search(root, cfgWith(), "narwhal", "text", 20) as {
      hits: { path: string }[];
    };
    const textPaths = text.hits.map((h) => h.path);
    expect(textPaths).toContain("src/credentials.ts");
    expect(textPaths).toContain("src/secrets.py");

    rebuildIndex(root, cfgWith(), { full: true });
    expect(indexedPaths(root)).toEqual(
      expect.arrayContaining([
        "packages/build/src/index.ts",
        "src/credentials.ts",
        "src/secrets.py",
      ]),
    );
    const hybrid = hybridSearch(root, "narwhalCredentialStore", {
      exclude: [],
    });
    expect(hybrid.hits[0]?.path).toBe("src/credentials.ts");
  });

  test("item 16: file budget matches discovery and community IN lists are chunked", () => {
    expect(MAX_INDEX_FILES).toBe(20000);
    const tree: Record<string, string> = {};
    for (let i = 0; i < 620; i++)
      tree[`src/bulk/f${i}.ts`] =
        `export function bulk${i}() { return ${i}; }\n`;
    tree["src/other/a.ts"] = "export const a = 1;\n";
    tree["src/other/b.ts"] = "export const b = 2;\n";
    const root = project(tree, { git: false });
    const stats = rebuildIndex(root, cfgWith(), { full: true });
    expect(stats.filesIndexed).toBe(622);
    const communities = discoverCommunities(root);
    const bulk = communities.find((c) => c.rootPath === "src/bulk");
    expect(bulk?.fileCount).toBe(620);
    expect(bulk?.topSymbols.length).toBe(12);
  });
});

describe("store freshness and failure accounting", () => {
  test("item 3: a deleted indexed file is skipped without dropping the FTS channel", () => {
    const root = project({
      "src/alpha.ts":
        "export function pelicanAlpha() { return 'pelican harbor'; }\n",
      "src/beta.ts":
        "export function pelicanBeta() { return 'pelican dock'; }\n",
      "docs/pelican.md": "# Pelican\n\nThe pelican harbor guide.\n",
    });
    rebuildIndex(root, cfgWith(), { full: true });
    rmSync(join(root, "src/alpha.ts"));
    const res = hybridSearch(root, "pelican harbor", { exclude: [] });
    // FTS file-level hits survive for the remaining files.
    expect(res.hits.some((h) => h.kind === "file" || h.kind === "doc")).toBe(
      true,
    );
    expect(res.hits.some((h) => h.path === "src/alpha.ts")).toBe(false);
    expect(res.freshness).toBe("stale");
    expect(indexDelta(root, cfgWith()).deleted).toEqual(["src/alpha.ts"]);
  });

  test("item 4: main checkout changes are overlaid live and labelled stale until refresh", () => {
    const root = project({
      "src/main.ts": "export function heronMain() { return 1; }\n",
    });
    const cfg = cfgWith();
    rebuildIndex(root, cfg, { full: true });
    expect(indexFreshness(root, cfg)).toBe("fresh");

    writeFileSync(
      join(root, "src/main.ts"),
      "export function heronMain() { return 1; }\nexport function heronFreshlyAdded() { return 2; }\n",
    );
    writeFileSync(
      join(root, "src/added.ts"),
      "export function heronUntracked() { return 3; }\n",
    );
    expect(indexFreshness(root, cfg)).toBe("stale");
    const res = hybridSearch(root, "heronFreshlyAdded", { exclude: [] });
    expect(res.freshness).toBe("stale");
    const hit = res.hits.find((h) => h.symbol === "heronFreshlyAdded");
    expect(hit?.path).toBe("src/main.ts");
    expect(hit?.fromOverlay).toBe(true);

    const viaCli = search(root, cfg, "heronUntracked", "hybrid", 5) as {
      engine: string;
      freshness?: string;
      hits: { path: string }[];
    };
    expect(viaCli.engine).toBe("sqlite-hybrid");
    expect(viaCli.freshness).toBe("stale");
    expect(viaCli.hits.some((h) => h.path === "src/added.ts")).toBe(true);

    rebuildIndex(root, cfg, { full: false });
    expect(indexFreshness(root, cfg)).toBe("fresh");
    expect(
      hybridSearch(root, "heronFreshlyAdded", { exclude: [] }).freshness,
    ).toBe("fresh");
  });

  test("item 5: a file that grows past 512 KB or gains a NUL byte loses its rows", () => {
    const root = project({
      "src/grow.ts": "export function ibisGrowing() { return 1; }\n",
      "src/binary.ts": "export function ibisBinary() { return 2; }\n",
      "src/keep.ts": "export function ibisKeep() { return 3; }\n",
    });
    const cfg = cfgWith();
    rebuildIndex(root, cfg, { full: true });
    expect(indexedPaths(root)).toHaveLength(3);

    writeFileSync(
      join(root, "src/grow.ts"),
      `export function ibisGrowing() { return 1; }\n// ${"x".repeat(600_000)}\n`,
    );
    writeFileSync(
      join(root, "src/binary.ts"),
      "export function ibisBinary() { return 2; }\n\u0000\n",
    );
    const stats = rebuildIndex(root, cfg, { full: false });
    expect(stats.filesRemoved).toBe(2);
    expect(stats.unindexedPaths).toEqual(["src/binary.ts"]);
    expect(indexedPaths(root)).toEqual(["src/keep.ts"]);
    expect(symbolFiles(root)).toEqual(["src/keep.ts"]);
    expect(traceSymbol(root, "ibisGrowing").definitions).toHaveLength(0);
    expect(indexFreshness(root, cfg)).toBe("fresh");
    expect(
      hybridSearch(root, "ibisBinary", { exclude: [] }).hits.some(
        (h) => h.path === "src/binary.ts",
      ),
    ).toBe(false);
  });

  test("item 6: a same-size edit with a restored mtime is detected via ctime", () => {
    const root = project({
      "src/same.ts": "export function lynxAlpha() { return 'aaaa'; }\n",
    });
    const cfg = cfgWith();
    const file = join(root, "src/same.ts");
    // A whole-second mtime survives utimes exactly, as cp -p or rsync -t would restore it.
    const stamp = 1_700_000_000;
    utimesSync(file, stamp, stamp);
    rebuildIndex(root, cfg, { full: true });
    const before = statSync(file);
    pause();
    writeFileSync(file, "export function lynxOmega() { return 'aaaa'; }\n");
    utimesSync(file, stamp, stamp);
    const after = statSync(file);
    expect(after.size).toBe(before.size);
    expect(after.mtimeMs).toBe(before.mtimeMs);

    expect(indexFreshness(root, cfg)).toBe("stale");
    const stats = rebuildIndex(root, cfg, { full: false });
    expect(stats.filesUpdated).toBe(1);
    expect(traceSymbol(root, "lynxOmega").definitions).toHaveLength(1);
    expect(traceSymbol(root, "lynxAlpha").definitions).toHaveLength(0);
    expect(indexFreshness(root, cfg)).toBe("fresh");
  });

  test("item 7: outside Git the store indexes files, and an empty store never reports fresh", () => {
    const root = project(
      { "lib/tool.ts": "export function osprayNoGit() { return 1; }\n" },
      { git: false },
    );
    const cfg = cfgWith();
    // A store created by another feature (no build yet) is "missing" and
    // hybrid search still answers from source.
    openStore(root).close();
    expect(indexFreshness(root, cfg)).toBe("missing");
    const unbuilt = hybridSearch(root, "osprayNoGit", { exclude: [] });
    expect(unbuilt.hits[0]?.path).toBe("lib/tool.ts");
    const viaCli = search(root, cfg, "osprayNoGit", "hybrid", 5) as {
      engine: string;
      fallback?: string;
      hits: { path: string }[];
    };
    expect(viaCli.engine).not.toBe("sqlite-hybrid");
    expect(viaCli.fallback).toContain("missing");
    expect(viaCli.hits[0]?.path).toBe("lib/tool.ts");

    const stats = rebuildIndex(root, cfg, { full: true });
    expect(stats.filesIndexed).toBe(1);
    expect(stats.status).toBe("fresh");
    expect(indexFreshness(root, cfg)).toBe("fresh");

    // An index built while the project was empty is stale once files appear.
    const empty = project({}, { git: false });
    expect(rebuildIndex(empty, cfg, { full: true }).filesIndexed).toBe(0);
    expect(indexFreshness(empty, cfg)).toBe("fresh");
    write(empty, { "a.ts": "export function osprayLate() { return 1; }\n" });
    expect(indexFreshness(empty, cfg)).toBe("stale");
    const late = hybridSearch(empty, "osprayLate", { exclude: [] });
    expect(late.hits[0]?.path).toBe("a.ts");
  });

  test("item 8: --path scope is applied before the hybrid limit", () => {
    const tree: Record<string, string> = {
      "lib/one.ts": "export function useGadgetry() { return 'gadgetry'; }\n",
    };
    for (let i = 0; i < 6; i++)
      tree[`src/g${i}.ts`] =
        `export function gadgetry${i}() { return 'gadgetry gadgetry gadgetry'; }\n`;
    const root = project(tree);
    const cfg = cfgWith();
    rebuildIndex(root, cfg, { full: true });
    const res = search(root, cfg, "gadgetry", "hybrid", 1, "lib") as {
      hits: { path: string }[];
    };
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0]?.path).toBe("lib/one.ts");
  });

  test("item 9: an unreadable focus hit does not end the focus tier", () => {
    const root = project({
      "src/tapir.ts": "",
      "docs/notes.md": "# Notes\n\nThe tapir migration plan lives here.\n",
    });
    rebuildIndex(root, cfgWith(), { full: true });
    const res = hybridSearch(root, "tapir", { exclude: [] });
    // Precondition: the empty (unreadable as context) file ranks first.
    expect(res.hits[0]?.path).toBe("src/tapir.ts");
    const ctx = smartContext(root, "tapir", { exclude: [] });
    expect(ctx.focus.map((f) => f.path)).toEqual(["docs/notes.md"]);
  });

  test("item 15: a file that fails to index is reported, its old rows dropped, and the store is not fresh", () => {
    const root = project({
      "src/explode.ts": "export function condorBefore() { return 1; }\n",
      "src/fine.ts": "export function condorFine() { return 2; }\n",
    });
    const cfg = cfgWith();
    rebuildIndex(root, cfg, { full: true });
    const db = openStore(root);
    try {
      db.exec(
        "CREATE TRIGGER review_boom BEFORE INSERT ON symbols WHEN NEW.file_path = 'src/explode.ts' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;",
      );
    } finally {
      db.close();
    }
    writeFileSync(
      join(root, "src/explode.ts"),
      "export function condorAfter() { return 3; }\n",
    );
    const stats = rebuildIndex(root, cfg, { full: false });
    expect(stats.status).toBe("partial");
    expect(stats.filesFailed).toBe(1);
    expect(stats.failedPaths).toEqual(["src/explode.ts"]);
    expect(indexedPaths(root)).toEqual(["src/fine.ts"]);
    expect(traceSymbol(root, "condorBefore").definitions).toHaveLength(0);
    expect(indexFreshness(root, cfg)).toBe("stale");

    const fix = openStore(root);
    try {
      fix.exec("DROP TRIGGER review_boom");
    } finally {
      fix.close();
    }
    expect(rebuildIndex(root, cfg, { full: false }).status).toBe("fresh");
    expect(traceSymbol(root, "condorAfter").definitions).toHaveLength(1);
    expect(indexFreshness(root, cfg)).toBe("fresh");
  });

  test("item 17: linked worktree overlay honours exclude", () => {
    const primary = project({
      "src/base.ts": "export function badgerBase() { return 1; }\n",
    });
    rebuildIndex(primary, cfgWith(), { full: true });
    const wt = realpathSync(
      mkdtempSync(join(tmpdir(), "backstage-review-wt-")),
    );
    tempDirs.push(wt);
    rmSync(wt, { recursive: true, force: true });
    git(primary, ["worktree", "add", "-b", "review-overlay", wt, "--quiet"]);
    try {
      write(wt, {
        "src/private/secretPlan.ts":
          "export function badgerExcluded() { return 1; }\n",
        "src/public.ts": "export function badgerIncluded() { return 2; }\n",
      });
      const exclude = ["src/private/**"];
      const hashes =
        withStoreReadOnly(primary, (db) => {
          const m = new Map<string, string>();
          for (const r of db.query("SELECT path, hash FROM files").all() as {
            path: string;
            hash: string;
          }[])
            m.set(r.path, r.hash);
          return m;
        }) ?? new Map<string, string>();
      const delta = computeWorktreeOverlay(wt, primary, hashes, exclude);
      expect(delta.added).toEqual(["src/public.ts"]);
      expect(delta.modified).toEqual([]);

      const res = hybridSearch(wt, "badgerExcluded badgerIncluded", {
        exclude,
      });
      expect(res.hits.some((h) => h.path.startsWith("src/private/"))).toBe(
        false,
      );
      expect(res.hits.some((h) => h.path === "src/public.ts")).toBe(true);
    } finally {
      git(primary, ["worktree", "remove", "--force", wt]);
    }
  });
});

describe("line-regex extractor", () => {
  const sample = `// function commentedOut() { realCall(); }
/* block: function alsoFake() { fakeCall(); } */
export function real(a: string) {
  const s = "}"; // closing brace in a string
  const t = \`template function fakeTpl() { \${helper(a)} }\`;
  const r = /[}]\\//g;
  return other(s, t, r);
}
export const typed = async (a: number): Promise<number> => {
  return real(String(a));
};
export class Service {
  private count = 0;
  constructor(private dep: Dep) {}
  async handle(req: Req): Promise<void> {
    this.count = compute(req);
    await this.flush();
  }
  flush = async (): Promise<void> => {
    persist(this.count);
  };
}
`;
  test("item 10: masking keeps offsets and template expressions", () => {
    const masked = maskNonCode(sample, "typescript");
    expect(masked).toHaveLength(sample.length);
    expect(masked.split("\n")).toHaveLength(sample.split("\n").length);
    expect(masked).not.toContain("commentedOut");
    expect(masked).not.toContain("fakeTpl");
    expect(masked).toContain(`\${helper(a)}`);
    expect(
      maskNonCode("x = 'a#b'  # note()\ny = 2", "python").split("\n")[0],
    ).not.toContain("note");
  });

  test("item 10: no symbols or calls from comments, strings, or templates; methods and typed async arrows extracted", () => {
    const ext = extractFile("src/svc.ts", sample);
    const byName = new Map(ext.symbols.map((s) => [s.name, s]));
    for (const fake of ["commentedOut", "alsoFake", "fakeTpl"])
      expect(byName.has(fake)).toBe(false);
    // The "}" inside a string no longer ends real() early.
    expect(byName.get("real")?.endLine).toBe(8);
    expect(byName.get("typed")?.kind).toBe("function");
    expect(byName.get("Service")?.kind).toBe("class");
    expect(byName.get("handle")?.kind).toBe("method");
    expect(byName.get("handle")?.qualifiedName).toBe(
      "src/svc.ts::Service.handle",
    );
    expect(byName.get("flush")?.kind).toBe("method");
    expect(byName.get("constructor")?.kind).toBe("method");

    const calls = ext.edges.filter((e) => e.kind === "call");
    const names = calls.map((e) => e.dstName);
    expect(names).not.toContain("realCall");
    expect(names).not.toContain("fakeCall");
    expect(names).not.toContain("fakeTpl");
    // Method declarations are not calls.
    expect(names).not.toContain("handle");
    expect(names).toContain("helper");
    expect(calls.find((e) => e.dstName === "compute")?.srcId).toBe(
      byName.get("handle")?.id,
    );
    expect(calls.find((e) => e.dstName === "persist")?.srcId).toBe(
      byName.get("flush")?.id,
    );
    expect(calls.find((e) => e.dstName === "real")?.srcId).toBe(
      byName.get("typed")?.id,
    );
  });

  test("item 10: python methods and docstrings", () => {
    const ext = extractFile(
      "pkg/a.py",
      `class Store:
    """Docs.
def not_real():
    """
    def save(self):
        return persist()  # audit()

def top():
    text = "def fake():"
    return Store()
`,
    );
    const kinds = Object.fromEntries(ext.symbols.map((s) => [s.name, s.kind]));
    expect(kinds).toEqual({ Store: "class", save: "method", top: "function" });
    const names = ext.edges
      .filter((e) => e.kind === "call")
      .map((e) => e.dstName);
    expect(names).toContain("persist");
    expect(names).not.toContain("audit");
  });
});

describe("package detection", () => {
  test("item 11: workspace packages inherit the root package manager", () => {
    const bunRoot = project({
      "package.json": JSON.stringify({
        name: "mono",
        packageManager: "bun@1.3.14",
        workspaces: ["packages/*"],
      }),
      "bun.lock": "{}\n",
      "packages/web/package.json": JSON.stringify({
        name: "web",
        dependencies: { react: "^19.0.0" },
      }),
    });
    const web = scan(bunRoot).boundaries.find((b) => b.path === "packages/web");
    expect(web?.profiles).toContain("bun");
    expect(web?.profiles).not.toContain("node");

    // A lockfile alone (no packageManager field) also governs workspace packages.
    const lockOnly = project({
      "package.json": JSON.stringify({ name: "mono" }),
      "bun.lockb": "binary",
      "apps/site/package.json": JSON.stringify({ name: "site" }),
    });
    const site = scan(lockOnly).boundaries.find((b) => b.path === "apps/site");
    expect(site?.profiles).toContain("bun");
    expect(site?.profiles).not.toContain("node");

    const pnpmRoot = project({
      "package.json": JSON.stringify({ name: "mono" }),
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "packages/api/package.json": JSON.stringify({ name: "api" }),
    });
    const api = scan(pnpmRoot).boundaries.find(
      (b) => b.path === "packages/api",
    );
    expect(api?.profiles).toEqual(expect.arrayContaining(["node", "pnpm"]));

    // Scanning a package directly still walks up to the workspace root.
    const sub = scan(join(bunRoot, "packages/web"));
    expect(sub.boundaries.find((b) => b.path === ".")?.profiles).not.toContain(
      "node",
    );
  });

  test("item 13: every compose file spelling is detected", () => {
    const root = project({
      "a/compose.yaml": "services: {}\n",
      "b/compose.yml": "services: {}\n",
      "c/docker-compose.yaml": "services:\n  cache:\n    image: redis\n",
      "d/docker-compose.yml": "services: {}\n",
      "e/compose.override.yml": "services: {}\n",
      "f/docker-compose.override.yaml": "services: {}\n",
    });
    const s = scan(root);
    for (const dir of ["a", "b", "c", "d", "e", "f"])
      expect(s.boundaries.find((b) => b.path === dir)?.profiles).toContain(
        "compose",
      );
    expect(s.boundaries.find((b) => b.path === "c")?.profiles).toContain(
      "redis",
    );
  });
});

describe("benchmark helpers", () => {
  /** POSIX shell-word splitting as hyperfine --shell=none performs it. */
  function shellWords(line: string): string[] {
    const out: string[] = [];
    let cur = "";
    let started = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i] as string;
      if (c === "'") {
        const end = line.indexOf("'", i + 1);
        if (end < 0) throw Error("unterminated single quote");
        cur += line.slice(i + 1, end);
        i = end;
        started = true;
      } else if (c === '"') {
        let j = i + 1;
        for (; j < line.length && line[j] !== '"'; j++) {
          if (line[j] === "\\" && /["\\$`\n]/.test(line[j + 1] ?? "")) j++;
          cur += line[j];
        }
        if (j >= line.length) throw Error("unterminated double quote");
        i = j;
        started = true;
      } else if (c === "\\") {
        cur += line[++i] ?? "";
        started = true;
      } else if (/\s/.test(c)) {
        if (started) out.push(cur);
        cur = "";
        started = false;
      } else {
        cur += c;
        started = true;
      }
    }
    if (started) out.push(cur);
    return out;
  }

  test("item 14: commands are quoted losslessly, including a trailing backslash", () => {
    const parts = [
      "C:\\Program Files\\Tool\\tool.exe",
      "--out",
      "dir\\",
      "it's",
      'say "hi"',
      "$HOME",
      "",
      "plain-arg",
    ];
    const cmd = hyperfineCommand(parts);
    expect(shellWords(cmd)).toEqual(parts);
    expect(quoteShellWord("plain-arg")).toBe("plain-arg");
    expect(quoteShellWord("dir\\")).toBe("'dir\\'");
    if (process.platform !== "win32") {
      const r = spawnSync("sh", ["-c", `printf '%s\\n' ${cmd}`], {
        encoding: "utf8",
      });
      expect(r.stdout.split("\n").slice(0, -1)).toEqual(parts);
    }
  });

  test("item 14: hyperfine timeout scales with runs and warmups and stays bounded", () => {
    expect(hyperfineTimeoutMs(8, 2)).toBeGreaterThan(90_000);
    expect(hyperfineTimeoutMs(50, 20)).toBeGreaterThan(
      hyperfineTimeoutMs(8, 2),
    );
    expect(hyperfineTimeoutMs(50, 20)).toBeLessThanOrEqual(HYPERFINE_MAX_MS);
    expect(hyperfineTimeoutMs(10_000, 10_000)).toBe(HYPERFINE_MAX_MS);
  });

  test("item 14: compare uses Student's t with Welch degrees of freedom", () => {
    expect(tCritical95(1)).toBe(12.706);
    expect(tCritical95(4)).toBe(2.776);
    expect(tCritical95(7.9)).toBe(2.365);
    expect(tCritical95(35)).toBe(2.042);
    expect(tCritical95(Number.POSITIVE_INFINITY)).toBe(1.96);
    expect(welchDf(1, 5, 1, 5)).toBeCloseTo(8, 6);
    expect(welchDf(0, 5, 0, 7)).toBe(10);

    const env = {
      platform: process.platform,
      arch: process.arch,
      cpu: "cpu",
      cores: 2,
      memory: 10,
      bun: "x",
      tool: "x",
      workload: "a",
    };
    const sample = (mean: number, stddev: number) => ({
      status: "pass" as const,
      scenario: "s",
      at: "",
      revision: "r",
      environment: env,
      mean,
      stddev,
      samples: Array(5).fill(mean),
      unit: "seconds" as const,
      warmups: 0,
    });
    const a = sample(1, 0.05),
      b = sample(1.12, 0.05);
    const r = compare(a, b, 5) as {
      status: string;
      uncertainty: number;
      confidence: { df: number; critical: number };
    };
    const se = Math.sqrt((0.05 ** 2 / 5) * 2);
    expect(r.confidence.df).toBeCloseTo(8, 6);
    expect(r.confidence.critical).toBe(2.306);
    expect(r.uncertainty).toBeCloseTo(2.306 * se, 9);
    // With z = 1.96 this regression would be declared; t keeps it inconclusive.
    expect(0.12 - 1.96 * se).toBeGreaterThan(0.05);
    expect(0.12 - 2.306 * se).toBeLessThan(0.05);
    expect(r.status).toBe("inconclusive");
  });
});

describe("docs", () => {
  test("item 18: retrieval docs state the configured snapshotRetention default", () => {
    const doc = readFileSync(
      join(import.meta.dir, "../docs/retrieval.md"),
      "utf8",
    );
    const m = doc.match(/`snapshotRetention` snapshots \(default `(\d+)`/);
    expect(Number(m?.[1])).toBe(defaults.snapshotRetention);
  });
});
