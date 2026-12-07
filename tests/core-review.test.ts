import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { desired } from "../src/agents/clients";
import {
  distinctCommunities,
  renderCommunitySkill,
} from "../src/agents/generated-skills";
import { settings } from "../src/core/config";
import { atomic, digest, json, locked, read } from "../src/core/io";
import { cmdShim } from "../src/core/process";
import { type Desired, managed, recover } from "../src/core/transaction";
import type { RepoCommunity } from "../src/intelligence/graph";
import { catalog, checkUpdates } from "../src/registry/catalog";
import {
  getMeta,
  openStore,
  STORE_SCHEMA_VERSION,
  setMeta,
} from "../src/storage/db";

const posix = process.platform !== "win32";
const privileged = posix && process.getuid?.() === 0;
const dirs: string[] = [];
function fixture(files: Record<string, string> = {}) {
  const p = mkdtempSync(join(tmpdir(), "backstage-review-"));
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) {
    try {
      chmodSync(p, 0o755);
    } catch {}
    rmSync(p, { recursive: true, force: true });
  }
});
const section = (text: string) =>
  `\n<!-- backstage:begin v1 -->\n${text}\n<!-- backstage:end -->\n`;
const server = (payload: unknown) => ({
  kind: "server" as const,
  serverKey: "mcpServers" as const,
  value: JSON.stringify(payload),
});
const mcp = { command: "backstage", args: ["mcp", "serve"] };
const tomlSection =
  '\n# backstage:begin v1\n[mcp_servers.backstage-local]\ncommand = "backstage"\nargs = ["mcp","serve"]\n# backstage:end\n';
function uninstall(root: string) {
  const p = managed(root, () => ({}), "uninstall", false);
  return managed(root, () => ({}), "uninstall", true, p.approval);
}
const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");
const big = (seed: string, bytes: number) => `${seed}\n${"x".repeat(bytes)}\n`;

// 1. Ledger and journal size
test("ledger stays small when managed content exceeds the 4 MB read limit", () => {
  const root = fixture();
  const files = ["a", "b", "c", "d"].map(
    (n) => `.claude/skills/big-${n}/SKILL.md`,
  );
  const build = (seed: string) => () =>
    Object.fromEntries(
      files.map((f) => [f, { kind: "file", value: big(seed + f, 1_500_000) }]),
    ) as Desired;
  managed(root, build("one"), "sync", true);
  managed(root, build("two"), "sync", true);
  const ledgerBytes = statSync(join(root, ".backstage/ownership.json")).size;
  expect(ledgerBytes).toBeLessThan(50_000);
  const rb = managed(root, build("two"), "rollback", false);
  managed(root, build("two"), "rollback", true, rb.approval);
  expect(read(root, files[0])).toStartWith(`one${files[0]}`);
  uninstall(root);
  for (const f of files) expect(read(root, f)).toBeNull();
});

test("legacy inline ledgers and journals larger than 4 MB are still readable", () => {
  const root = fixture();
  const a = ".claude/skills/legacy-a/SKILL.md";
  const b = ".claude/skills/legacy-b/SKILL.md";
  const va = big("a", 2_500_000);
  const vb = big("b", 2_500_000);
  atomic(root, a, va);
  atomic(root, b, vb);
  atomic(
    root,
    ".backstage/ownership.json",
    json({
      version: 1,
      owned: {
        [a]: { kind: "file", value: va, created: true },
        [b]: { kind: "file", value: vb, created: true },
      },
      previous: null,
    }),
  );
  uninstall(root);
  expect(read(root, a)).toBeNull();
  expect(read(root, b)).toBeNull();

  atomic(root, a, va);
  atomic(root, b, vb);
  atomic(
    root,
    ".backstage/pending.json",
    json({
      changes: [
        { path: a, before: null, after: va },
        { path: b, before: null, after: vb },
      ],
      old: { version: 1, owned: {}, previous: null },
    }),
  );
  expect(recover(root)).toEqual({ restored: 2 });
  expect(read(root, a)).toBeNull();
  expect(read(root, ".backstage/pending.json")).toBeNull();
});

// 2. Stale writer lock
test("a lock left by an exited process is reclaimed; live and foreign locks block", () => {
  const root = fixture();
  mkdirSync(join(root, ".backstage"));
  const lock = join(root, ".backstage/writer.lock");
  const dead = Bun.spawnSync([process.execPath, "-e", ""]).pid;
  writeFileSync(lock, json({ pid: dead, host: hostname(), token: "old" }));
  expect(locked(root, () => "ran")).toBe("ran");
  expect(read(root, ".backstage/writer.lock")).toBeNull();
  // Legacy lock records without host or token are judged by PID too.
  writeFileSync(lock, json({ pid: dead, time: "2020-01-01T00:00:00Z" }));
  expect(recover(root)).toEqual({ restored: 0 });

  writeFileSync(lock, json({ pid: process.pid, host: hostname(), token: "x" }));
  expect(() => locked(root, () => 1)).toThrow(/Another writer.*is running/);
  writeFileSync(lock, json({ pid: dead, host: "elsewhere.invalid" }));
  expect(() => locked(root, () => 1)).toThrow(/host elsewhere\.invalid/);
  rmSync(lock);
});

test("the writer lock is released only while it still carries this writer's token", () => {
  const root = fixture();
  const lock = join(root, ".backstage/writer.lock");
  locked(root, () => {
    expect(JSON.parse(readFileSync(lock, "utf8")).token).toBeString();
    writeFileSync(lock, json({ pid: process.pid, token: "someone-else" }));
  });
  expect(JSON.parse(readFileSync(lock, "utf8")).token).toBe("someone-else");
});

test.skipIf(!posix || privileged)(
  "a lock that cannot be written reports the real error",
  () => {
    const root = fixture();
    locked(root, () => undefined);
    chmodSync(join(root, ".backstage"), 0o500);
    try {
      expect(() => locked(root, () => 1)).toThrow(/Cannot create .*EACCES/);
    } finally {
      chmodSync(join(root, ".backstage"), 0o700);
    }
  },
);

// 3. CRLF checkouts
test("CRLF checkouts reuse matching files and uninstall cleanly", () => {
  const skill = ".claude/skills/backstage-demo/SKILL.md";
  const build = (): Desired => ({
    "AGENTS.md": { kind: "section", value: section("Rules") },
    "CLAUDE.md": { kind: "section", value: section("@AGENTS.md") },
    [skill]: { kind: "file", value: "---\nname: demo\n---\nBody\n" },
    "backstage.lock": { kind: "file", value: json({ version: 1 }) },
  });
  const origin = fixture({ "AGENTS.md": "Owner\n" });
  managed(origin, build, "sync", true);
  const files = ["AGENTS.md", "CLAUDE.md", skill, "backstage.lock"];
  const clone = fixture(
    Object.fromEntries(files.map((f) => [f, crlf(read(origin, f) ?? "")])),
  );
  const result = managed(clone, build, "sync", true);
  expect(result.reused.sort()).toEqual([...files].sort());
  expect(result.plan).toEqual([]);

  for (const f of files) atomic(origin, f, crlf(read(origin, f) ?? ""));
  expect(managed(origin, build, "sync", false).plan).toEqual([]);
  uninstall(origin);
  expect(read(origin, "AGENTS.md")).toBe("Owner\r\n");
  expect(read(origin, skill)).toBeNull();
});

test("a section appended to a CRLF file uses CRLF", () => {
  const root = fixture({ "AGENTS.md": "Line one\r\nLine two\r\n" });
  const build = (): Desired => ({
    "AGENTS.md": { kind: "section", value: section("Rules") },
  });
  managed(root, build, "sync", true);
  const text = read(root, "AGENTS.md") ?? "";
  expect(text).toContain("<!-- backstage:begin v1 -->\r\nRules\r\n");
  expect(/(^|[^\r])\n/.test(text)).toBe(false);
  uninstall(root);
  expect(read(root, "AGENTS.md")).toBe("Line one\r\nLine two\r\n");
});

// 4. Codex TOML
test("Codex TOML with inline or dotted mcp_servers is refused, other forms stay valid", () => {
  const build = (): Desired => ({
    ".codex/config.toml": { kind: "section", value: tomlSection },
  });
  for (const [body, message] of [
    ['mcp_servers = { other = { command = "x" } }\n', /inline table/],
    ['model = "m"\nmcp_servers.other.command = "x"\n', /dotted keys/],
  ] as const) {
    const root = fixture({ ".codex/config.toml": body });
    expect(() => managed(root, build, "sync", true)).toThrow(message);
    expect(read(root, ".codex/config.toml")).toBe(body);
  }
  const root = fixture({
    ".codex/config.toml": 'model = "m"\n[mcp_servers.other]\ncommand = "x"\n',
  });
  managed(root, build, "sync", true);
  const parsed = Bun.TOML.parse(read(root, ".codex/config.toml") ?? "") as {
    mcp_servers: Record<string, unknown>;
  };
  expect(parsed.mcp_servers["backstage-local"]).toEqual(mcp);
  expect(parsed.mcp_servers.other).toEqual({ command: "x" });
});

// 5. JSON / JSONC settings
test("MCP install and uninstall preserve JSONC bytes, comments and number spellings", () => {
  const original = [
    "{",
    "  // user comment",
    '  "mcpServers": {',
    '    "mine": { "command": "keep", "timeout": 1.0, },',
    "  },",
    '  "big": 12345678901234567890,',
    "}",
    "",
  ].join("\n");
  const root = fixture({ ".mcp.json": original });
  const build = (): Desired => ({ ".mcp.json": server(mcp) });
  managed(root, build, "sync", true);
  const installed = read(root, ".mcp.json") ?? "";
  expect(installed).toStartWith(
    '{\n  // user comment\n  "mcpServers": {\n    "mine": { "command": "keep", "timeout": 1.0, },\n    "backstage-local": {',
  );
  expect(installed).toContain('"big": 12345678901234567890,');
  expect(managed(root, build, "sync", false).plan).toEqual([]);
  uninstall(root);
  expect(read(root, ".mcp.json")).toBe(original);
});

test("MCP round trips restore exact bytes for compact, empty and missing containers", () => {
  for (const original of [
    '{"mcpServers":{"mine":{"command":"keep"}},"hooks":["before"]}',
    '{"mcpServers":{}}',
    "{}\n",
    '{\n\t"other": 1\n}\n',
    '{\r\n  "mcpServers": {\r\n    "a": {}\r\n  }\r\n}\r\n',
  ]) {
    const root = fixture({ ".mcp.json": original });
    managed(root, () => ({ ".mcp.json": server(mcp) }), "sync", true);
    const text = read(root, ".mcp.json") ?? "";
    expect(JSON.parse(text).mcpServers["backstage-local"]).toEqual(mcp);
    if (original.includes("\r\n")) expect(/(^|[^\r])\n/.test(text)).toBe(false);
    uninstall(root);
    expect(read(root, ".mcp.json")).toBe(original);
  }
  const created = fixture();
  managed(created, () => ({ ".mcp.json": server(mcp) }), "sync", true);
  uninstall(created);
  expect(read(created, ".mcp.json")).toBeNull();
});

test("an unparseable MCP config fails with a clear message", () => {
  const root = fixture({ ".vscode/mcp.json": '{ "servers": { nope } }' });
  expect(() =>
    managed(
      root,
      () => ({ ".vscode/mcp.json": { ...server(mcp), serverKey: "servers" } }),
      "sync",
      true,
    ),
  ).toThrow(/not valid JSON or JSONC/);
});

// 6. Recovery progress and error reporting
test("recovery reverts only written files and keeps edits to files never written", () => {
  const root = fixture({ "AGENTS.md": "a1", "CLAUDE.md": "user edit" });
  const blob = (v: string) => {
    atomic(root, `.backstage/blobs/${digest(v)}`, v);
    return digest(v);
  };
  atomic(
    root,
    ".backstage/pending.json",
    json({
      version: 2,
      changes: [
        { path: "AGENTS.md", before: blob("a0"), after: blob("a1") },
        { path: "CLAUDE.md", before: blob("c0"), after: blob("c1") },
      ],
      old: { version: 2, owned: {}, previous: null },
      written: 1,
    }),
  );
  expect(recover(root)).toEqual({ restored: 2, preserved: ["CLAUDE.md"] });
  expect(read(root, "AGENTS.md")).toBe("a0");
  expect(read(root, "CLAUDE.md")).toBe("user edit");
  expect(read(root, ".backstage/pending.json")).toBeNull();
});

test.skipIf(!posix || privileged)(
  "a failed write is rolled back, and a failed rollback reports both errors",
  () => {
    const root = fixture({ "AGENTS.md": "Owner\n" });
    const skill = ".claude/skills/backstage-demo/SKILL.md";
    const build =
      (value: string): (() => Desired) =>
      () => ({
        [skill]: { kind: "file", value },
        "AGENTS.md": { kind: "section", value: section("Rules") },
      });
    mkdirSync(join(root, ".claude/skills/backstage-demo"), { recursive: true });
    mkdirSync(join(root, ".backstage"));
    chmodSync(root, 0o555);
    try {
      expect(() => managed(root, build("small\n"), "sync", true)).toThrow(
        /EACCES/,
      );
      expect(read(root, skill)).toBeNull();
      expect(read(root, ".backstage/pending.json")).toBeNull();
      // A desired file over the read limit makes the automatic restore fail too.
      let error: unknown;
      try {
        managed(root, build(big("huge", 4_100_000)), "sync", true);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(AggregateError);
      expect((error as Error).message).toMatch(
        /EACCES.*Automatic restore also failed: Managed file exceeds size limit/,
      );
    } finally {
      chmodSync(root, 0o755);
    }
  },
);

// 7. Store schema guard, legacy migration and permissions
test("a newer store is refused and a v1 store without meta rows is rebuilt", () => {
  const root = fixture();
  const db = openStore(root);
  setMeta(db, "schema_version", "99");
  db.close();
  expect(() => openStore(root)).toThrow(/newer than this Backstage release/);
  const raw = new Database(join(root, ".backstage/store.sqlite"));
  expect(getMeta(raw, "schema_version")).toBe("99");
  raw.close();

  const legacy = fixture();
  mkdirSync(join(legacy, ".backstage"));
  const old = new Database(join(legacy, ".backstage/store.sqlite"));
  old.exec("CREATE TABLE files (id INTEGER PRIMARY KEY, path TEXT);");
  old.exec(
    "CREATE TABLE memories (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, anchors_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);",
  );
  old.exec(
    "INSERT INTO memories VALUES ('m1', 'note', 'Kept', 'body', '[\"src\"]', 'now', 'now');",
  );
  old.close();
  const upgraded = openStore(legacy);
  try {
    const cols = (
      upgraded.query("PRAGMA table_info(files)").all() as { name: string }[]
    ).map((c) => c.name);
    expect(cols).toContain("vector");
    expect(
      upgraded.query("SELECT title, importance FROM memories").get(),
    ).toEqual({ title: "Kept", importance: 3 });
    expect(getMeta(upgraded, "schema_version")).toBe(
      String(STORE_SCHEMA_VERSION),
    );
  } finally {
    upgraded.close();
  }
});

test.skipIf(!posix)("the store database is created owner-only", () => {
  const root = fixture();
  openStore(root).close();
  expect(statSync(join(root, ".backstage/store.sqlite")).mode & 0o777).toBe(
    0o600,
  );
});

// 8. git ls-remote runs outside the project's Git configuration
test("registry update checks ignore the project's .git/config", () => {
  const source = catalog[0];
  const upstream = fixture();
  Bun.spawnSync(["git", "init", "--quiet", "--bare", upstream]);
  const work = fixture({ "f.txt": "x" });
  const git = (cwd: string, ...args: string[]) =>
    Bun.spawnSync(
      [
        "git",
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.invalid",
        ...args,
      ],
      { cwd },
    );
  git(work, "init", "--quiet");
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "x");
  git(work, "push", "--quiet", upstream, "HEAD:refs/heads/main");
  Bun.spawnSync(["git", "symbolic-ref", "HEAD", "refs/heads/main"], {
    cwd: upstream,
  });
  const localHead = git(work, "rev-parse", "HEAD").stdout.toString().trim();
  const root = fixture({ "README.md": "x" });
  git(root, "init", "--quiet");
  git(
    root,
    "config",
    `url.${pathToFileURL(upstream).href}.insteadOf`,
    source.source,
  );
  const previous = process.env.GIT_ALLOW_PROTOCOL;
  process.env.GIT_ALLOW_PROTOCOL = "file";
  try {
    const result = checkUpdates(root, source.id).results[0];
    expect(result.upstreamHead).not.toBe(localHead);
  } finally {
    if (previous === undefined) delete process.env.GIT_ALLOW_PROTOCOL;
    else process.env.GIT_ALLOW_PROTOCOL = previous;
  }
});

// 9. File modes
test.skipIf(!posix)(
  "project files follow the umask, state stays private, executable bundle files keep x",
  () => {
    const root = fixture();
    const mask = process.umask();
    const build = (): Desired => ({
      "AGENTS.md": { kind: "section", value: section("Rules") },
      ".claude/skills/demo/scripts/run.sh": {
        kind: "file",
        value: "#!/bin/sh\necho hi\n",
        executable: true,
      },
    });
    managed(root, build, "sync", true);
    const mode = (p: string) => statSync(join(root, p)).mode & 0o777;
    expect(mode("AGENTS.md")).toBe(0o666 & ~mask);
    expect(mode(".claude/skills/demo")).toBe(0o777 & ~mask);
    expect(mode(".claude/skills/demo/scripts/run.sh")).toBe(0o777 & ~mask);
    expect(mode(".backstage")).toBe(0o700);
    expect(mode(".backstage/ownership.json")).toBe(0o600);
  },
);

test("upstream bundle files recorded as executable are marked in desired entries", () => {
  const root = fixture();
  const dep = catalog.find((s) => s.id === "ripgrep") ?? catalog[0];
  atomic(
    root,
    ".backstage/bundles.json",
    json([
      {
        id: dep.id,
        name: "demo-bundle",
        revision: "r",
        files: { "SKILL.md": "# Demo\n", "scripts/run.sh": "#!/bin/sh\n" },
        executable: ["scripts/run.sh"],
      },
    ]),
  );
  const cfg = settings(root, { agents: ["claude"], dependencies: [dep.id] });
  const d = desired(root, cfg);
  expect(d[".claude/skills/demo-bundle/scripts/run.sh"].executable).toBe(true);
  expect(d[".claude/skills/demo-bundle/SKILL.md"].executable).toBeUndefined();
});

// 10. Generated skill IDs and frontmatter
test("colliding community slugs get distinct deterministic IDs and safe YAML", () => {
  const community = (rootPath: string): RepoCommunity => ({
    id: "repo-foo-bar",
    name: "foo-bar",
    rootPath,
    fileCount: 2,
    symbolCount: 0,
    files: [],
    topSymbols: [],
    contracts: [],
    keywords: ["foo-bar"],
  });
  const a = community("src/foo_bar");
  const b = community('src/Foo-"Bar"\nx');
  const one = distinctCommunities([a, b]).map((c) => c.id);
  const two = distinctCommunities([b, a]).map((c) => c.id);
  expect(new Set(one).size).toBe(2);
  expect(two.toReversed()).toEqual(one);
  for (const id of one) expect(id).toMatch(/^repo-foo-bar-[a-f0-9]{8}$/);
  const unique = community("src/other");
  expect(distinctCommunities([unique])[0].id).toBe("repo-foo-bar");

  const skill = renderCommunitySkill(distinctCommunities([a, b])[1]);
  const front = skill.split("---\n")[1];
  const meta = Bun.YAML.parse(front) as { name: string; description: string };
  expect(meta.name).toBe(one[1]);
  expect(meta.description).toContain('src/Foo-"Bar" x');
});

// 11. Windows .cmd shims
test("cmd shims run through cmd.exe with escaped arguments", () => {
  const cmd = cmdShim("C:\\Tools\\codex.cmd", ["a b", 'q"x', "&calc"]);
  expect(cmd?.slice(1, 4)).toEqual(["/d", "/s", "/c"]);
  expect(cmd?.[4]).toBe(
    '"C:\\Tools\\codex.cmd ^"a^ b^" ^"q\\^"x^" ^"^&calc^""',
  );
  const npm = cmdShim("C:\\p\\node_modules\\.bin\\skills.cmd", ["a&b"]);
  expect(npm?.[4]).toContain("^^^&");
  expect(cmdShim("C:\\x.cmd", ["two\nlines"])).toBeNull();
});
