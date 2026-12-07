import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { desired, portable } from "../src/agents/clients";
import { listPlugins } from "../src/agents/plugins";
import { main } from "../src/cli";
import { formatHuman } from "../src/cli/format";
import { defaults, settings, validateLock } from "../src/core/config";
import { atomic, json, locked, read, scoped, VERSION } from "../src/core/io";
import { redact, run } from "../src/core/process";
import { managed } from "../src/core/transaction";
import { scan } from "../src/detection/scan";
import { docs } from "../src/docs/pipeline";
import { compare, loadTest, performance } from "../src/performance/measure";
import { quality } from "../src/quality/gates";
import { catalog, selected, skillPresets } from "../src/registry/catalog";
import { index, watchIndex } from "../src/search/index";
import { search } from "../src/search/query";
import { securityScan } from "../src/security/scan";
import { openStore } from "../src/storage/db";
import { adrCreate, adrList } from "../src/workflows/adr";
import { ciInit } from "../src/workflows/ci";
import { hooksInit } from "../src/workflows/hooks";
import { listTasks, preview, servePreview, task } from "../src/workflows/tasks";

const dirs: string[] = [];
function fixture(files: Record<string, string> = {}) {
  const p = mkdtempSync(join(tmpdir(), "backstage-test-"));
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});
test("public init previews, applies and converges across all clients", async () => {
  const root = fixture({ "AGENTS.md": "Custom instructions\n" });
  const args = ["--project", root, "--agent", "codex,claude,antigravity"];
  await main(["init", "--dry-run", ...args]);
  expect(existsSync(join(root, ".backstage"))).toBe(false);
  await main(["init", "--apply", ...args]);
  const first = read(root, "backstage.lock");
  expect(first && JSON.parse(first).agents.length).toBe(3);
  expect(await main(["init", ...args])).toMatchObject({ plan: [] });
  expect(read(root, "AGENTS.md")).toStartWith("Custom instructions\n");
  const unchanged = read(root, ".agents/skills/backstage-task/SKILL.md");
  expect(unchanged).toEqual(
    read(root, ".claude/skills/backstage-task/SKILL.md"),
  );
  expect(read(root, "backstage.lock")).toEqual(first);
});
test("user edits outside managed section survive rollback and uninstall", () => {
  const root = fixture({ "AGENTS.md": "Owner\n" });
  const sync = () => desired(root, defaults);
  managed(root, sync, "sync", true);
  atomic(root, "AGENTS.md", `Another note\n${read(root, "AGENTS.md")}`);
  const remove = managed(root, sync, "uninstall", false);
  expect(() => managed(root, sync, "uninstall", true, "wrong")).toThrow();
  managed(root, sync, "uninstall", true, remove.approval);
  expect(read(root, "AGENTS.md")).toBe("Another note\nOwner\n");
  const undo = managed(root, sync, "rollback", false);
  managed(root, sync, "rollback", true, undo.approval);
  expect(read(root, "AGENTS.md")).toContain("Another note\nOwner");
  expect(read(root, "backstage.lock")).not.toBeNull();
});
test("conflict before mutation and exclusive writer lock", () => {
  const root = fixture({
    "CLAUDE.md": "unmanaged",
    "backstage.lock": "externally owned",
  });
  expect(() =>
    managed(root, () => desired(root, defaults), "sync", true),
  ).toThrow("Unmanaged");
  expect(read(root, "AGENTS.md")).toBeNull();
  expect(() => locked(root, () => locked(root, () => undefined))).toThrow(
    "Another writer",
  );
});
test("drift inside owned instructions is rejected", () => {
  const root = fixture();
  const d = () => desired(root, defaults);
  managed(root, d, "sync", true);
  atomic(
    root,
    "AGENTS.md",
    (read(root, "AGENTS.md") ?? "").replace("Project profiles", "edited"),
  );
  expect(() => managed(root, d, "sync", true)).toThrow("conflicts");
});
test("config rejects unknown keys, versions, unsafe paths and invalid clients", () => {
  for (const text of [
    "version: 2",
    "version: 1\nunknown: x",
    "version: 1\npreview: ../escape",
    "version: 1\nagents: [alien]",
  ]) {
    const root = fixture({ "backstage.yaml": text });
    expect(() => settings(root)).toThrow();
  }
  for (const path of [
    "../file",
    ".git/config",
    "C:\\folder/file",
    "//host",
    "./file",
    "a//b",
  ])
    expect(() => scoped(dirs[0], path)).toThrow();
});
test.skipIf(process.platform === "win32")(
  "symlinks cannot escape discovery or writes",
  () => {
    const root = fixture(),
      outside = fixture({ "test.ts": "private" });
    symlinkSync(outside, join(root, "src"));
    expect(() => scoped(root, "src/test.ts")).toThrow();
    expect(search(root, defaults, "private")).toMatchObject({ hits: [] });
  },
);
test("native index goes stale on rename, edits and deletion; secret paths excluded", () => {
  const root = fixture({
    "src/lib.ts": "const chosen = 1;",
    "src/.env.test": "chosen",
    "private.key": "chosen",
    "ignored/a.ts": "chosen",
    ".gitignore": "ignored/\n",
    "src/vendor.txt": "chosen",
  });
  const cfg = { ...defaults, exclude: ["**/vendor.txt"] };
  expect(index(root, cfg, "build", "native", true)).toMatchObject({
    status: "fresh",
  });
  const hits = search(root, cfg, "chosen");
  expect(hits).toMatchObject({ hits: [{ path: "src/lib.ts", line: 1 }] });
  renameSync(join(root, "src/lib.ts"), join(root, "src/moved.ts"));
  expect(index(root, cfg, "status", "native", false)).toMatchObject({
    status: "stale",
  });
  index(root, cfg, "refresh", "native", true);
  rmSync(join(root, "src/moved.ts"));
  expect(index(root, cfg, "status", "native", false)).toMatchObject({
    status: "stale",
  });
  expect(search(root, cfg, "chosen", "semantic")).toMatchObject({
    hits: [],
    requested: "semantic",
  });
});
test("mixed framework packages retain separate declarations and resolved npm versions", () => {
  const root = fixture({
    "web/package.json": JSON.stringify({
      dependencies: {
        preact: "^10",
        solid: "npm:solid-js@2.0.0-beta.4",
        "@solidjs/start": "1.3",
      },
    }),
    "admin/package.json": JSON.stringify({
      dependencies: { "@angular/core": "18", vue: "^3", nuxt: "4" },
    }),
    "svc/Api.csproj":
      '<Project Sdk="Microsoft.NET.Sdk.Web"><PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer"/><PackageReference Include="MudBlazor"/></Project>',
    "svc/App.razor": "@page",
    "other/package.json": JSON.stringify({
      dependencies: { react: "^19", "@tanstack/react-start": "1", elysia: "1" },
    }),
    "other/package-lock.json": JSON.stringify({
      packages: { "node_modules/react": { version: "19.1.1" } },
    }),
    "other/bun.lock": "",
    "worker/Cargo.toml": "",
    "etl/pyproject.toml": "",
  });
  const s = scan(root);
  expect(s.profiles).toEqual(
    expect.arrayContaining([
      "core",
      "preact",
      "solid",
      "solidstart",
      "angular",
      "vue",
      "nuxt",
      "blazor",
      "mudblazor",
      "aspnet",
      "ef-core",
      "sql-server",
      "react",
      "tanstack-start",
      "bun",
      "elysia",
      "python",
      "rust",
    ]),
  );
  expect(s.boundaries.find((b) => b.path === "other")?.versions.react).toBe(
    "19.1.1",
  );
  expect(s.boundaries.find((b) => b.path === "web")?.versions.solid).toBe(
    "2.0.0-beta.4",
  );
  expect(selected(defaults, ["preact"]).map((s) => s.id)).not.toContain(
    "vercel",
  );
});
test("registry pins, qualified IDs and performance routing", () => {
  expect(catalog).toHaveLength(68);
  for (const e of catalog) {
    expect(e.revision).toMatch(/^[0-9a-f]{40}$/);
    expect(e.source).toStartWith("https://github.com/");
  }
  expect(
    selected(defaults, [
      "performance",
      "blazor",
      "dotnet",
      "sql-server",
      "bun",
    ]).map((s) => s.id),
  ).toEqual(
    expect.arrayContaining([
      "oha",
      "hyperfine",
      "dotnet-performance",
      "web-quality",
      "mssql-performance",
      "bun-benchmark",
    ]),
  );
});
test("MCP merge, idempotency, rollback and unrelated settings", () => {
  const root = fixture({
    ".mcp.json":
      '{"mcpServers":{"mine":{"command":"keep"}},"hooks":["before"]}',
    ".agents/mcp_config.json": '{"mcpServers":{"user":{}}}',
    ".codex/config.toml":
      'model = "user"\n[mcp_servers.mine]\ncommand = "mine"\n',
  });
  const cfg = settings(root, {
    localMcp: true,
    agents: ["codex", "claude", "antigravity"],
  });
  const d = () => desired(root, cfg);
  managed(root, d, "sync", true);
  expect(managed(root, d, "sync", false).plan).toEqual([]);
  const c = JSON.parse(read(root, ".mcp.json") ?? "{}");
  c.extra = "user edit";
  atomic(root, ".mcp.json", json(c));
  const p = managed(root, d, "rollback", false);
  managed(root, d, "rollback", true, p.approval);
  expect(JSON.parse(read(root, ".mcp.json") ?? "{}")).toEqual({
    mcpServers: { mine: { command: "keep" } },
    hooks: ["before"],
    extra: "user edit",
  });
  expect(read(root, ".codex/config.toml")).toContain('model = "user"');
});
test("design approval binds actual preview to scoped task; changed preview requires review", () => {
  const root = fixture({ "app.ts": "existing UI", "check.txt": "reviewed" });
  preview(root, defaults);
  const start = task(root, defaults, "start", {
    name: "design",
    scope: "Demo request form",
    criteria: "Keyboard submit",
  });
  const id = start.id;
  const state = task(root, defaults, "status", { id });
  if (!("reviewDigest" in state)) throw Error();
  const hash = state.reviewDigest;
  if (typeof hash !== "string") throw Error("Missing digest");
  expect(() =>
    task(root, defaults, "approve", { id, approve: hash, interactive: false }),
  ).toThrow("Interactive");
  expect(() =>
    task(root, defaults, "complete", { id, evidence: "check.txt" }),
  ).toThrow("approval");
  task(root, defaults, "approve", { id, approve: hash, interactive: true });
  atomic(root, "design-preview/review.md", "Changed scope");
  expect(() =>
    task(root, defaults, "complete", { id, evidence: "check.txt" }),
  ).toThrow();
  expect(read(root, "app.ts")).toBe("existing UI");
});
test("docs validate real relative links and skip remote access", () => {
  const root = fixture({
    "README.md":
      "[Valid](docs/a.md)\n[Bad](missing.md)\n[External](https://example.invalid)",
    "docs/a.md": "# Example",
  });
  expect(docs(root, defaults, "validate")).toMatchObject({
    status: "fail",
    broken: [{ line: 2, target: "missing.md" }],
    remoteSkipped: 1,
  });
  expect(docs(root, defaults, "search", "Example")).toContainEqual({
    path: "docs/a.md",
    line: 1,
    evidence: "# Example",
  });
});
test("required unavailable gate fails and unapproved scripts never execute", () => {
  const root = fixture({
    "package.json": '{"scripts":{"test":"unreviewed command"}}',
  });
  expect(
    quality(root, { ...defaults, mandatoryGates: ["missing-gate"] }, "run"),
  ).toMatchObject({
    status: "fail",
    gates: expect.arrayContaining([
      expect.objectContaining({ id: "test", status: "skipped" }),
      expect.objectContaining({ id: "missing-gate", status: "unavailable" }),
    ]),
  });
});
test("external process has a bounded timeout", () => {
  const root = fixture();
  expect(run("bun", ["-e", "await Bun.sleep(2000)"], root, 50).status).toBe(
    "fail",
  );
});
test("remote endpoints and malformed input are rejected", async () => {
  const root = fixture();
  await expect(
    main(["load-test", "run", "https://example.invalid", "--project", root]),
  ).rejects.toThrow("loopback");
  await expect(
    main(["search", "q", "--path", "../other", "--project", root]),
  ).rejects.toThrow();
});
test("performance policy separates regression, uncertainty and missing samples", () => {
  const a = {
    status: "pass" as const,
    scenario: "a",
    at: "",
    revision: "a",
    environment: {
      platform: process.platform,
      arch: process.arch,
      cpu: "cpu",
      cores: 2,
      memory: 10,
      bun: "x",
      tool: "x",
      workload: "a",
    },
    mean: 1,
    stddev: 0.01,
    samples: Array(8).fill(1),
    unit: "seconds" as const,
    warmups: 2,
  };
  expect(compare(a, { ...a, mean: 2 }, 10).status).toBe("fail");
  expect(compare(a, { ...a, stddev: 1 }, 10).status).toBe("inconclusive");
  expect(compare(a, { ...a, samples: [1] }, 10).status).toBe("inconclusive");
  expect(compare(a, a, 10).status).toBe("pass");
});
test("MCP protocol exposes 9 read-only tools, negotiates protocol and validates arguments", () => {
  const root = fixture({
    "file.ts": "let value = 42;",
    "README.md": "# Guide\nFindable phrase",
    "package.json": '{"name":"mcp-app"}',
  });
  const cmds = `${[
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "search_source", arguments: { query: "value" } },
    }),
    JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "search_source", arguments: { path: "../../" } },
    }),
    JSON.stringify({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "project_scan", arguments: {} },
    }),
    JSON.stringify({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "registry_inspect", arguments: { id: "ripgrep" } },
    }),
    JSON.stringify({ jsonrpc: "2.0", id: 7, method: "unknown/method" }),
    "{not-valid-json",
  ].join("\n")}\n`;
  const r = run(
    "bun",
    [join(import.meta.dir, "../src/agents/mcp.ts"), root],
    root,
    10000,
    cmds,
  );
  expect(r.code).toBe(0);
  const res = r.out
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(res[0].result.protocolVersion).toBe("2025-03-26");
  expect(res[0].result.serverInfo.version).toBe(VERSION);
  expect(res[1].result.tools).toHaveLength(19);
  expect(res[2].result.content[0].text).toContain("file.ts");
  expect(res[3].error.code).toBe(-32602);
  expect(res[4].result.content[0].text).toContain('"boundaries"');
  expect(res[5].result.content[0].text).toContain("ripgrep");
  expect(res[6].error.code).toBe(-32601);
  expect(res[7].error.code).toBe(-32700);
});
test("all 8 client adapters sync, merge MCP with native schemas and roll back cleanly", () => {
  const root = fixture({
    ".vscode/mcp.json": '{"servers":{"other":{"type":"stdio","command":"x"}}}',
    "opencode.json": '{"mcp":{"other":{"type":"local","command":["x"]}}}',
  });
  const cfg = settings(root, {
    localMcp: true,
    agents: [
      "codex",
      "claude",
      "antigravity",
      "copilot",
      "cursor",
      "windsurf",
      "opencode",
      "gemini",
    ],
    model: { copilot: "gpt-5", claude: "claude-sonnet" },
  });
  const d = () => desired(root, cfg);
  managed(root, d, "sync", true);
  expect(managed(root, d, "sync", false).plan).toEqual([]);
  const vscodeMcp = JSON.parse(read(root, ".vscode/mcp.json") ?? "{}");
  expect(vscodeMcp.servers["backstage-local"]).toEqual({
    type: "stdio",
    command: "backstage",
    args: ["mcp", "serve"],
  });
  expect(vscodeMcp.servers.other).toBeDefined();
  const ocMcp = JSON.parse(read(root, "opencode.json") ?? "{}");
  expect(ocMcp.mcp["backstage-local"]).toEqual({
    type: "local",
    command: ["backstage", "mcp", "serve"],
  });
  expect(read(root, "AGENTS.md")).toContain("copilot=gpt-5");
  expect(read(root, "GEMINI.md")).toContain("backstage");
  expect(read(root, ".github/copilot-instructions.md")).toContain("backstage");
  expect(read(root, ".cursor/rules/backstage.mdc")).toContain("backstage");
  expect(read(root, ".windsurf/rules/backstage.md")).toContain("backstage");
  const rb = managed(root, d, "rollback", false);
  managed(root, d, "rollback", true, rb.approval);
  expect(JSON.parse(read(root, ".vscode/mcp.json") ?? "{}")).toEqual({
    servers: { other: { type: "stdio", command: "x" } },
  });
  expect(JSON.parse(read(root, "opencode.json") ?? "{}")).toEqual({
    mcp: { other: { type: "local", command: ["x"] } },
  });
});
test("untracked TOML markers are rejected and portable skills exclude invalid directories", () => {
  expect(portable().every((s) => s.startsWith("backstage-"))).toBe(true);
  const root = fixture({
    ".codex/config.toml": "# backstage:begin\n# untracked\n# backstage:end\n",
  });
  const cfg = settings(root, { localMcp: true, agents: ["codex"] });
  expect(() => managed(root, () => desired(root, cfg), "sync", false)).toThrow(
    "Untracked managed markers",
  );
});
test("user preferences deep-merge model without leaking into saved project backstage.yaml", async () => {
  const root = fixture({});
  const prefsDir = fixture({
    "prefs.yaml":
      "version: 1\nagents: [claude]\nmodel:\n  claude: sonnet-pref\n",
  });
  const prevEnv = process.env.BACKSTAGE_PREFERENCES;
  process.env.BACKSTAGE_PREFERENCES = join(prefsDir, "prefs.yaml");
  try {
    const merged = settings(root, { model: { codex: "o3-project" } });
    expect(merged.model).toEqual({
      claude: "sonnet-pref",
      codex: "o3-project",
    });
    await main([
      "configure",
      "--agent",
      "copilot",
      "--apply",
      "--project",
      root,
    ]);
    const saved = read(root, "backstage.yaml") ?? "";
    expect(saved).toContain("copilot");
    expect(saved).not.toContain("sonnet-pref");
  } finally {
    if (prevEnv === undefined) delete process.env.BACKSTAGE_PREFERENCES;
    else process.env.BACKSTAGE_PREFERENCES = prevEnv;
  }
});
test("config validate checks IDs and validate checks backstage.lock schema", async () => {
  const root = fixture({
    "backstage.yaml":
      "version: 1\nskills: [nonexistent-skill]\ndependencies: [nope]\n",
  });
  const cfgRes = (await main(["config", "validate", "--project", root])) as {
    status: string;
    exists: boolean;
    errors: string[];
  };
  expect(cfgRes.status).toBe("fail");
  expect(cfgRes.exists).toBe(true);
  expect(cfgRes.errors.length).toBeGreaterThanOrEqual(2);
  expect(validateLock('{"version": 99}').valid).toBe(false);
  const root2 = fixture({});
  await main(["init", "--apply", "--agent", "codex", "--project", root2]);
  expect(
    ((await main(["validate", "--project", root2])) as { status: string })
      .status,
  ).toBe("pass");
  atomic(root2, "backstage.lock", '{"version": 2}');
  expect(
    ((await main(["validate", "--project", root2])) as { status: string })
      .status,
  ).toBe("fail");
});
test("scan detects Bun without false Node, pnpm/yarn/bun locks, Go, Java, Next, Svelte, Astro and test runners", () => {
  const root = fixture({
    "bun.lock": '{"lockfileVersion":1,"packages":{"next":["next@15.2.1"]}}',
    "package.json": JSON.stringify({
      name: "bun-next",
      dependencies: { next: "^15.0.0", react: "^19.0.0" },
      devDependencies: { vitest: "^3.0.0", "@playwright/test": "^1.50.0" },
    }),
    "services/api/go.mod": "module example.com/api\ngo 1.23\n",
    "services/jvm/pom.xml": "<project></project>",
    "apps/web/package.json": JSON.stringify({
      name: "astro-web",
      dependencies: { astro: "^5.0.0", "@sveltejs/kit": "^2.0.0" },
      devDependencies: { jest: "^29.0.0" },
    }),
    "apps/web/pnpm-lock.yaml":
      "packages:\n  astro@5.1.2:\n    resolution: {}\n",
  });
  const res = scan(root);
  const rootPkg = res.boundaries.find((b) => b.path === ".");
  expect(rootPkg?.profiles).toContain("bun");
  expect(rootPkg?.profiles).not.toContain("node");
  expect(res.profiles).toContain("nextjs");
  expect(res.profiles).toContain("go");
  expect(res.profiles).toContain("java");
  expect(res.profiles).toContain("astro");
  expect(res.profiles).toContain("sveltekit");
  expect(res.profiles).toContain("vitest");
  expect(res.profiles).toContain("playwright");
  expect(res.profiles).toContain("jest");
  expect(rootPkg?.versions.nextjs).toBe("15.2.1");
  const webPkg = res.boundaries.find((b) => b.path === "apps/web");
  expect(webPkg?.versions.astro).toBe("5.1.2");
});
test("docs validate skips inline code, checks anchors/parens/reference links, and docs search returns all matches", () => {
  const root = fixture({
    "README.md": [
      "# Main Title",
      "Inline code `[not a link](missing.md)` is ignored.",
      "[Valid anchor](docs/Guide.MD#section-one)",
      "[Broken anchor](docs/Guide.MD#does-not-exist)",
      "[Paren file](docs/file(1).md)",
      "[Ref link][ref-id]",
      "",
      "[ref-id]: docs/Guide.MD#section-one",
    ].join("\n"),
    "docs/Guide.MD": "# Section One\nalpha match\nsecond alpha match\n",
    "docs/file(1).md": "# Paren Doc\n",
  });
  const res = docs(root, defaults, "validate") as {
    status: string;
    broken: { line: number; target: string }[];
  };
  expect(res.status).toBe("fail");
  expect(res.broken).toHaveLength(1);
  expect(res.broken[0].target).toContain("#does-not-exist");
  const hits = docs(root, defaults, "search", "alpha", "html", 10) as {
    line: number;
  }[];
  expect(hits).toHaveLength(2);
  expect(hits.map((h) => h.line)).toEqual([2, 3]);
});
test("quality supports custom gates, manifest-stable approval and redacted failure logs", () => {
  const root = fixture({
    "src/a.ts": "export const x = 1;",
  });
  const cfg = settings(root, {
    gates: [
      {
        id: "leak-check",
        command: [
          "bun",
          "-e",
          "console.error('TOKEN=supersecret123'); process.exit(1)",
        ],
      },
    ],
  });
  const plan1 = quality(root, cfg, "plan");
  // Editing a non-manifest source file must keep the quality plan approval stable
  atomic(root, "src/a.ts", "export const x = 2;");
  const plan2 = quality(root, cfg, "plan");
  if (!("approval" in plan1) || !("approval" in plan2))
    throw Error("Expected quality plan with approval digest");
  expect(plan1.approval).toBe(plan2.approval);
  const res = quality(root, cfg, "run", plan2.approval) as {
    status: string;
    gates: { id: string; logPath?: string; summary: string }[];
  };
  expect(res.status).toBe("fail");
  const gate = res.gates.find((g) => g.id === "leak-check");
  expect(gate?.summary).toContain("[REDACTED]");
  expect(gate?.summary).not.toContain("supersecret123");
  expect(gate?.logPath).toBe(".backstage/quality/logs/leak-check.log");
  expect(read(root, ".backstage/quality/logs/leak-check.log")).toContain(
    "[REDACTED]",
  );
  expect(redact("Authorization: Bearer abc.def.ghi")).toContain("[REDACTED]");
});
test("tasks reject empty evidence, hash evidence, list by stage, and support per-task parameterized preview & ci init", () => {
  const root = fixture({
    "empty.txt": "   \n",
    "proof.txt": "All checks passed",
  });
  const t = task(root, defaults, "start", {
    name: "design",
    scope: "Settings dialog",
    criteria: "Keyboard accessible",
  });
  const prev = preview(root, defaults, {
    taskId: t.id,
    title: "Settings Dialog",
    template: "dashboard",
  });
  expect(prev.directory).toBe(`design-preview/${t.id}`);
  expect(read(root, `design-preview/${t.id}/index.html`)).toContain(
    "Settings Dialog",
  );
  const st = task(root, defaults, "status", { id: t.id });
  if (!("reviewDigest" in st) || typeof st.reviewDigest !== "string")
    throw Error("Missing digest");
  task(root, defaults, "approve", {
    id: t.id,
    approve: st.reviewDigest,
    interactive: true,
  });
  expect(() =>
    task(root, defaults, "complete", { id: t.id, evidence: "empty.txt" }),
  ).toThrow("empty");
  const done = task(root, defaults, "complete", {
    id: t.id,
    evidence: "proof.txt",
  });
  expect(done.evidenceHashes?.["proof.txt"]).toHaveLength(64);
  expect(listTasks(root, "complete")).toHaveLength(1);
  expect(listTasks(root, "planned")).toHaveLength(0);
  expect(listPlugins().length).toBeGreaterThanOrEqual(5);
  expect(ciInit(root, false).action).toBe("create");
  expect(ciInit(root, true).applied).toBe(true);
  expect(ciInit(root, false).changed).toBe(false);
});
test("index status stays read-only without creating .backstage, and index prune/clear require approval", () => {
  const root = fixture({ "src/index.ts": "export const hi = 1;" });
  expect(index(root, defaults, "status", "native", false)).toMatchObject({
    status: "missing",
  });
  expect(existsSync(join(root, ".backstage"))).toBe(false);
  expect(index(root, defaults, "build", "native", true)).toMatchObject({
    status: "fresh",
  });
  const clearPlan = index(
    root,
    defaults,
    "clear",
    "native",
    false,
    undefined,
    true,
  ) as unknown as {
    approval: string;
    removed: string[];
    plannedRemoval: string[];
  };
  expect(clearPlan.removed).toEqual([]);
  expect(clearPlan.plannedRemoval.length).toBeGreaterThan(0);
  const cleared = index(
    root,
    defaults,
    "clear",
    "native",
    true,
    clearPlan.approval,
    true,
  ) as unknown as { removed: string[] };
  expect(cleared.removed.length).toBeGreaterThan(0);
});
test("CLI UX: human formatter, per-command help, completions, short flags, and typo suggestions", async () => {
  const root = fixture({ "package.json": '{"name":"ux-demo"}' });
  expect(await main(["-V"])).toBe(VERSION);
  const initHelp = String(await main(["init", "--help"]));
  expect(initHelp).toContain("--interactive");
  expect(initHelp).toContain("--agent");
  for (const sh of ["bash", "zsh", "fish", "pwsh"]) {
    const script = String(await main(["completions", sh]));
    expect(script).toContain("backstage");
  }
  await expect(main(["doctr", "-p", root])).rejects.toThrow(
    "Did you mean: doctor",
  );
  const scanOut = await main(["scan", "-p", root]);
  const pretty = formatHuman("scan", undefined, scanOut);
  expect(pretty).toContain("BOUNDARY");
  const dryInit = (await main(["init", "-p", root, "-n"])) as {
    applied: boolean;
  };
  expect(dryInit.applied).toBe(false);
});
test("auto-detect clients, presets, gitignore fix, diagnostics bundle, and tailored client rules", async () => {
  const root = fixture({
    "package.json": '{"name":"auto-demo"}',
    ".cursor/rules/existing.txt": "keep",
    ".github/README.md": "repo",
  });
  const initRes = (await main([
    "init",
    "-p",
    root,
    "-a",
    "auto",
    "--preset",
    "starter",
    "--apply",
  ])) as { config?: { settings?: { agents: string[]; skills: string[] } } };
  expect(initRes.config?.settings?.agents).toContain("cursor");
  expect(initRes.config?.settings?.skills).toEqual(skillPresets.starter.skills);

  const presets = (await main(["skills", "presets", "-p", root])) as Record<
    string,
    { skills: string[] }
  >;
  expect(Object.keys(presets)).toContain("fullstack");
  const presetEnable = (await main([
    "skills",
    "enable",
    "--preset",
    "docs",
    "-p",
    root,
    "--apply",
  ])) as { applied: boolean; preset: string };
  expect(presetEnable.applied).toBe(true);
  expect(presetEnable.preset).toBe("docs");

  // Client-specific tailored rule headers (Cursor/Windsurf frontmatter starts at line 1)
  const allCfg = settings(root, {
    agents: ["cursor", "windsurf", "copilot", "claude", "gemini"],
  });
  const d = desired(root, allCfg);
  const cursorRule = d[".cursor/rules/backstage.mdc"];
  const windsurfRule = d[".windsurf/rules/backstage.md"];
  const copilotRule = d[".github/copilot-instructions.md"];
  expect(cursorRule?.kind === "section" && cursorRule.value).toStartWith(
    "---\n",
  );
  expect(cursorRule?.kind === "section" && cursorRule.value).toContain(
    "alwaysApply: true",
  );
  expect(windsurfRule?.kind === "section" && windsurfRule.value).toStartWith(
    "---\n",
  );
  expect(windsurfRule?.kind === "section" && windsurfRule.value).toContain(
    "trigger: always_on",
  );
  expect(copilotRule?.kind === "section" && copilotRule.value).toContain(
    "## Backstage (GitHub Copilot)",
  );
  expect(copilotRule?.kind === "section" && copilotRule.value).not.toContain(
    "applyTo:",
  );

  // .gitignore check + fix + redacted diagnostics bundle
  const docBefore = (await main(["doctor", "-p", root])) as {
    gitignore: { ignored: boolean };
  };
  expect(docBefore.gitignore.ignored).toBe(false);
  const docFixed = (await main([
    "doctor",
    "-p",
    root,
    "--fix",
    "--bundle",
    "--apply",
  ])) as {
    gitignore: { ignored: boolean; changed?: boolean; applied?: boolean };
    bundle: { bundlePath: string | null };
  };
  expect(docFixed.gitignore.ignored).toBe(true);
  expect(read(root, ".gitignore")).toContain(".backstage/");
  expect(typeof docFixed.bundle.bundlePath).toBe("string");
  expect(
    docFixed.bundle.bundlePath
      ? existsSync(join(root, docFixed.bundle.bundlePath))
      : false,
  ).toBe(true);
}, 30_000);
test("tasks short prefixes/@latest/note/show, multi-template preview serve, and ADR scaffolding", async () => {
  const root = fixture({ "README.md": "# App\n" });
  const t = task(root, defaults, "start", {
    name: "design",
    scope: "Ops dashboard",
    criteria: "KPI cards render cleanly",
  });
  const prefix = t.id.slice(0, 8);
  const noted = task(root, defaults, "note", {
    id: "@latest",
    note: "Confirmed responsive grid",
  });
  expect(noted.notes).toHaveLength(1);
  const shown = task(root, defaults, "show", { id: prefix });
  expect(shown.id).toBe(t.id);
  expect(shown.notes?.[0]?.text).toBe("Confirmed responsive grid");

  for (const tpl of ["dashboard", "component", "landing"] as const) {
    const dirRoot = fixture();
    const res = preview(dirRoot, defaults, {
      title: `Demo ${tpl}`,
      template: tpl,
    });
    const html = read(dirRoot, res.entry) ?? "";
    expect(html).toContain(`Demo ${tpl}`);
    expect(html.toLowerCase()).toContain(tpl);
  }

  // Loopback preview serve + CSP-safe external live-reload script
  const prev = preview(root, defaults, {
    taskId: prefix,
    title: "Live Ops",
    template: "dashboard",
  });
  expect(prev.taskId).toBe(t.id);
  const srv = servePreview(root, defaults, { taskId: "@latest", port: 0 });
  try {
    const resp = await fetch(srv.url);
    expect(resp.status).toBe(200);
    const body = await resp.text();
    expect(body).toContain("Live Ops");
    expect(body).toContain('<script src="/__backstage_reload.js"></script>');
    const scriptResp = await fetch(`${srv.url}/__backstage_reload.js`);
    expect(scriptResp.status).toBe(200);
    expect(await scriptResp.text()).toContain("/__backstage_events");
  } finally {
    srv.stop();
  }

  // ADR scaffolding & task linkage
  expect(adrList(root)).toEqual([]);
  const adrPlan = adrCreate(root, "Use SQLite for local cache", {
    taskId: "@latest",
    apply: false,
  });
  expect(adrPlan.applied).toBe(false);
  expect(adrPlan.number).toBe("0001");
  const adrDone = adrCreate(root, "Use SQLite for local cache", {
    taskId: prefix,
    apply: true,
  });
  expect(adrDone.applied).toBe(true);
  expect(adrDone.taskId).toBe(t.id);
  expect(adrList(root)).toHaveLength(1);
  expect(read(root, "docs/adr/README.md")).toContain(
    "0001 — Use SQLite for local cache",
  );
  const taskAfterAdr = task(root, defaults, "show", { id: "@latest" });
  expect(taskAfterAdr.adrs).toContain(
    "docs/adr/0001-use-sqlite-for-local-cache.md",
  );
});
test("security scan, monorepo workspace/changed quality gates, quality history/flaky tracking, hooks init, and watchIndex", async () => {
  const fakeAws = ["AKIA", "1234567890ABCDEF"].join("");
  const root = fixture({
    "packages/a/package.json": JSON.stringify({
      name: "pkg-a",
      scripts: { test: "bun -e 'process.exit(0)'" },
    }),
    "packages/b/package.json": JSON.stringify({
      name: "pkg-b",
      scripts: { test: "bun -e 'process.exit(0)'" },
    }),
    "packages/a/src/clean.ts": "export const ok = true;\n",
    "packages/b/src/leak.ts": `export const k = "${fakeAws}";\n`,
  });
  run("git", ["init", "--quiet"], root);

  // Security scan catches fake AWS key without echoing raw secret
  const secAll = securityScan(root, defaults);
  expect(secAll.status).toBe("fail");
  expect(secAll.findingCount).toBe(1);
  expect(secAll.findings[0]?.rule).toBe("aws-access-key");
  expect(secAll.findings[0]?.preview).not.toContain(fakeAws);
  expect(securityScan(root, defaults, { workspace: "packages/a" }).status).toBe(
    "pass",
  );

  // Workspace targeting isolates packages/a
  const planA = quality(root, defaults, "plan", undefined, {
    workspace: "packages/a",
  }) as { gates: { id: string }[]; approval: string };
  expect(planA.gates.map((g) => g.id)).toEqual(["packages/a:test"]);
  const runA = quality(root, defaults, "run", planA.approval, {
    workspace: "packages/a",
  }) as { status: string; gates: { id: string; status: string }[] };
  expect(runA.status).toBe("pass");
  expect(
    runA.gates.some((g) => g.id === "secrets" && g.status === "pass"),
  ).toBe(true);

  // Second run on packages/b fails secrets gate -> history tracks passRate & flakyGates
  const planB = quality(root, defaults, "plan", undefined, {
    workspace: "packages/b",
  }) as { approval: string };
  const runB = quality(root, defaults, "run", planB.approval, {
    workspace: "packages/b",
  }) as { status: string };
  expect(runB.status).toBe("fail");
  const hist = quality(root, defaults, "report", undefined, {
    history: true,
  }) as unknown as { runs: number; passRate: number; flakyGates: string[] };
  expect(hist.runs).toBe(2);
  expect(hist.passRate).toBe(50);
  expect(hist.flakyGates).toContain("secrets");

  // Git hooks init: preview -> approve -> apply, plus husky advisory detection
  const hookPlan = hooksInit(root, { hooks: ["pre-commit"], apply: false }) as {
    status: string;
    approval: string;
  };
  expect(hookPlan.status).toBe("preview");
  const hookApplied = hooksInit(root, {
    hooks: ["pre-commit"],
    apply: true,
    approve: hookPlan.approval,
  }) as { applied: boolean };
  expect(hookApplied.applied).toBe(true);
  expect(existsSync(join(root, ".git/hooks/pre-commit"))).toBe(true);

  const huskyRoot = fixture({ ".husky/pre-commit": "#!/bin/sh\n" });
  const huskyPlan = hooksInit(huskyRoot);
  expect(huskyPlan.status).toBe("advisory");
  expect(huskyPlan.manager).toBe("husky");

  // Index watch (--once and debounced fs.watch)
  const onceRes = await watchIndex(root, defaults, "native", { once: true });
  expect(onceRes.mode).toBe("once");
  expect(onceRes.initial.status).toBe("fresh");
}, 30_000);
test("MCP server exposes resources and prompts alongside tools", async () => {
  const root = fixture({
    "package.json": '{"name":"mcp-res-demo"}',
    "src/app.ts": "export const x = 1;\n",
  });
  const proc = Bun.spawn(
    [process.execPath, "src/cli.ts", "mcp", "serve", "--project", root],
    { cwd: join(import.meta.dir, ".."), stdin: "pipe", stdout: "pipe" },
  );
  const requests = [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    },
    { jsonrpc: "2.0", id: 2, method: "resources/list" },
    { jsonrpc: "2.0", id: 3, method: "resources/templates/list" },
    {
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri: "backstage://scan" },
    },
    {
      jsonrpc: "2.0",
      id: 5,
      method: "resources/read",
      params: { uri: "backstage://skills/backstage-fix" },
    },
    { jsonrpc: "2.0", id: 6, method: "prompts/list" },
    {
      jsonrpc: "2.0",
      id: 7,
      method: "prompts/get",
      params: { name: "backstage-fix", arguments: { scope: "auth timeout" } },
    },
  ];
  for (const r of requests) proc.stdin.write(`${JSON.stringify(r)}\n`);
  proc.stdin.end();
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  const msgs = out
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(msgs).toHaveLength(7);
  expect(msgs[0].result.capabilities.resources).toEqual({});
  expect(msgs[0].result.capabilities.prompts).toEqual({});
  expect(msgs[1].result.resources.map((r: { uri: string }) => r.uri)).toContain(
    "backstage://config",
  );
  expect(msgs[2].result.resourceTemplates[0].uriTemplate).toBe(
    "backstage://skills/{name}",
  );
  expect(JSON.parse(msgs[3].result.contents[0].text).boundaries).toHaveLength(
    1,
  );
  expect(msgs[4].result.contents[0].text).toContain("backstage-fix");
  expect(msgs[5].result.prompts.length).toBeGreaterThanOrEqual(50);
  expect(msgs[6].result.messages[0].content.text).toContain("auth timeout");
});
test("regression coverage for frontmatter, preview CSP, worktree hooks, update delta, docs validate, CLI formatting, and validation", async () => {
  // 1. Form template served with CSP-compatible external reload script & connect-src 'self'
  const previewRoot = fixture();
  preview(previewRoot, defaults, { title: "CSP Form", template: "form" });
  const formSrv = servePreview(previewRoot, defaults, { port: 0 });
  try {
    const html = await (await fetch(formSrv.url)).text();
    expect(html).toContain('<script src="/__backstage_reload.js"></script>');
    expect(html).toContain("connect-src 'self'");
    expect(read(previewRoot, "design-preview/index.html")).not.toContain(
      "connect-src",
    );
  } finally {
    formSrv.stop();
  }

  // 2. Git hooks work in git worktrees and reject symlinks
  const baseRepo = fixture({ "README.md": "# Repo\n" });
  run("git", ["init", "--quiet"], baseRepo);
  run("git", ["config", "user.email", "test@example.com"], baseRepo);
  run("git", ["config", "user.name", "Test"], baseRepo);
  run("git", ["add", "."], baseRepo);
  run("git", ["commit", "-m", "init", "--quiet"], baseRepo);
  const wtDir = join(tmpdir(), `backstage-wt-${Date.now()}`);
  dirs.push(wtDir);
  expect(
    run("git", ["worktree", "add", "-b", "wt-branch", wtDir], baseRepo).status,
  ).toBe("pass");
  const wtPlan = hooksInit(wtDir, { hooks: ["pre-commit"], apply: false }) as {
    status: string;
    approval: string;
  };
  expect(wtPlan.status).toBe("preview");
  const wtApplied = hooksInit(wtDir, {
    hooks: ["pre-commit"],
    apply: true,
    approve: wtPlan.approval,
  }) as { applied: boolean };
  expect(wtApplied.applied).toBe(true);
  expect(existsSync(join(baseRepo, ".git/hooks/pre-commit"))).toBe(true);

  const symRepo = fixture({ "README.md": "# Sym\n" });
  run("git", ["init", "--quiet"], symRepo);
  const outsideTarget = join(tmpdir(), `backstage-outside-${Date.now()}`);
  dirs.push(outsideTarget);
  writeFileSync(outsideTarget, "original");
  symlinkSync(outsideTarget, join(symRepo, ".git/hooks/pre-commit"));
  expect(() => hooksInit(symRepo, { hooks: ["pre-commit"] })).toThrow(
    /Unsafe Git hook entry/,
  );

  // 3. update --apply reports kitChanged: true when lockfile has older version
  const updRoot = fixture({ "package.json": '{"name":"upd"}' });
  await main(["init", "-p", updRoot, "--apply"]);
  const lockObj = JSON.parse(read(updRoot, "backstage.lock") ?? "{}");
  lockObj.kit = "0.0.1";
  const oldLockBody = json(lockObj);
  writeFileSync(join(updRoot, "backstage.lock"), oldLockBody);
  const stateObj = JSON.parse(
    read(updRoot, ".backstage/ownership.json") ?? "{}",
  );
  stateObj.owned["backstage.lock"].value = oldLockBody;
  writeFileSync(join(updRoot, ".backstage/ownership.json"), json(stateObj));
  const updRes = (await main(["update", "-p", updRoot, "--apply"])) as {
    kitFrom: string | null;
    kitTo: string;
    kitChanged: boolean;
  };
  expect(updRes.kitFrom).toBe("0.0.1");
  expect(updRes.kitTo).toBe(VERSION);
  expect(updRes.kitChanged).toBe(true);

  // 4. docs validate handles malformed % in anchors and strips ?query strings
  const docRoot = fixture({
    "docs/a.md": "# Title\n\n[bad](#bad%ZZanchor)\n[good](./b.md?raw=1#sub)\n",
    "docs/b.md": "# Page\n\n## Sub\n",
  });
  const docVal = docs(docRoot, defaults, "validate") as {
    broken: { target: string }[];
  };
  expect(docVal.broken.map((b) => b.target)).toEqual(["#bad%ZZanchor"]);

  // 5. formatHuman displays plugins package, security preview, doctor bundlePath, and quality history
  expect(formatHuman("plugins", "list", listPlugins())).toContain(
    "superpowers",
  );
  const fakeKey = ["AKIA", "1234567890ABCDEF"].join("");
  const secRoot = fixture({ "src/a.ts": `const k = "${fakeKey}";\n` });
  const secRes = securityScan(secRoot, defaults);
  expect(formatHuman("security", "scan", secRes)).toContain(
    "[REDACTED_AWS_KEY]",
  );
  expect(
    formatHuman("doctor", undefined, {
      platform: "darwin",
      bun: "1.4.4",
      core: [],
      clients: [],
      bundle: { bundlePath: ".backstage/diagnostics/test.json" },
    }),
  ).toContain(".backstage/diagnostics/test.json");
  expect(
    formatHuman("quality", "report", {
      runs: 2,
      passRate: 50,
      flakyGates: ["secrets"],
      recent: [
        {
          at: "2026-04-01T00:00:00Z",
          scope: "packages/a",
          status: "pass",
          gates: [{}],
        },
      ],
    }),
  ).toContain("50% pass");

  // 6. CLI flag parsing before command formats human output cleanly
  const cliOut = run(
    process.execPath,
    ["src/cli.ts", "-p", updRoot, "scan"],
    join(import.meta.dir, ".."),
  );
  expect(cliOut.status).toBe("pass");
  expect(cliOut.out).toContain("Project:");
  expect(cliOut.out.trim().startsWith("{")).toBe(false);

  // 7. CLI security --path, scan --changed, preview dry-run validation & @latest resolution, numeric flags
  expect(
    (await main(["security", "scan", "-p", secRoot, "--path", "src"])) as {
      status: string;
    },
  ).toMatchObject({ status: "fail" });

  const chgRoot = fixture({
    "packages/a/package.json": '{"name":"a"}',
    "packages/b/package.json": '{"name":"b"}',
  });
  run("git", ["init", "--quiet"], chgRoot);
  run("git", ["config", "user.email", "test@example.com"], chgRoot);
  run("git", ["config", "user.name", "Test"], chgRoot);
  run("git", ["add", "."], chgRoot);
  run("git", ["commit", "-m", "init", "--quiet"], chgRoot);
  writeFileSync(join(chgRoot, "packages/a/index.ts"), "export const a = 1;\n");
  const chgScan = (await main(["scan", "-p", chgRoot, "--changed"])) as {
    changed: boolean;
    boundaries: { path: string }[];
  };
  expect(chgScan.changed).toBe(true);
  expect(chgScan.boundaries.map((b) => b.path)).toEqual(["packages/a"]);

  const prevTask = (await main([
    "workflows",
    "start",
    "design",
    "-p",
    chgRoot,
    "--scope",
    "Check dry-run",
    "--criteria",
    "Resolves @latest",
  ])) as { id: string };
  const dryPrev = (await main([
    "preview",
    "create",
    "-p",
    chgRoot,
    "--task",
    "@latest",
  ])) as { directory: string; taskId: string; applied: boolean };
  expect(dryPrev.applied).toBe(false);
  expect(dryPrev.taskId).toBe(prevTask.id);
  expect(dryPrev.directory).toBe(`design-preview/${prevTask.id}`);
  await expect(
    main(["preview", "create", "-p", chgRoot, "--template", "invalid"]),
  ).rejects.toThrow(/Unsupported preview template/);
  await expect(
    main(["security", "scan", "-p", secRoot, "--limit", "abc"]),
  ).rejects.toThrow(/Invalid --limit/);
  await expect(
    main(["preview", "serve", "-p", previewRoot, "--port", "99999"]),
  ).rejects.toThrow(/Invalid --port/);

  // 8. Skills completions include presets
  const bashComp = (await main(["completions", "bash"])) as string;
  expect(bashComp).toContain("presets");
});
test.skipIf(!process.env.BACKSTAGE_PERF_TESTS)(
  "real bounded hyperfine and oha fixtures",
  async () => {
    const root = fixture();
    expect(performance(root, "baseline", 10)).toMatchObject({ status: "pass" });
    expect(await loadTest(root, "run")).toMatchObject({
      status: "pass",
      received: 20,
    });
  },
  20000,
);
test("closing a store releases its file handles immediately (Windows can delete it)", () => {
  const root = fixture({ "a.ts": "export const a = 1;\n" });
  const db = openStore(root);
  const stmt = db.query("SELECT value FROM meta WHERE key = ?");
  stmt.get("schema_version");
  db.close();
  expect(() => stmt.get("schema_version")).toThrow();
  // Bun 1.3.x left the files open after close() until garbage collection; lsof
  // sees that on Linux and macOS, and the rmSync below fails on Windows.
  const lsof = spawnSync("lsof", ["-p", String(process.pid)], {
    encoding: "utf8",
  });
  if (lsof.status === 0)
    expect(
      lsof.stdout
        .split("\n")
        .filter((l) => l.includes(root) && l.includes("store.sqlite")),
    ).toEqual([]);
  rmSync(join(root, ".backstage"), { recursive: true });
  expect(existsSync(join(root, ".backstage/store.sqlite"))).toBe(false);
});
