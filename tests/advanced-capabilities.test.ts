import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clients, desired, syncUserMcp } from "../src/agents/clients";
import { createMcpSession } from "../src/agents/mcp";
import { ALL_CLIENTS, settings } from "../src/core/config";
import { kit, read } from "../src/core/io";
import { managed } from "../src/core/transaction";
import { decodeBcx, encodeBcx } from "../src/core/wire";
import {
  readDaemonStatus,
  startLocalDaemon,
  stopDaemon,
} from "../src/daemon/server";
import {
  checkContracts,
  normalizeContractKey,
} from "../src/intelligence/contracts";
import {
  analyzeTaintPaths,
  auditConcurrencyAndSafety,
  queryDataflowBetween,
} from "../src/intelligence/dataflow";
import { rebuildIndex } from "../src/intelligence/graph";
import {
  collectLspDiagnostics,
  enrichEdgesWithLsp,
  probeLspServers,
} from "../src/intelligence/lsp";
import { reviewChanges, verifyChange } from "../src/intelligence/review";
import { compareOverlays, simulateEdits } from "../src/intelligence/simulate";
import {
  openCodePluginInit,
  openCodePluginRollback,
} from "../src/workflows/agent-hooks";

const tempDirs: string[] = [];

function makeProject(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "backstage-adv-")));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("Advanced Backstage Engines, Wire Codec, Daemon & 16 Client Adapters", () => {
  test("BCX1 compact wire codec round-trips nested payloads losslessly", () => {
    const payload = {
      status: "ok",
      count: 42,
      active: true,
      note: "line1\nline2\twith\ttabs",
      empty: null,
      items: [
        { id: "a", score: 0.95, tags: ["auth", "core"] },
        { id: "b", score: 0.5, tags: [] },
      ],
    };
    const encoded = encodeBcx(payload);
    expect(encoded.startsWith("BCX1\n")).toBe(true);
    const decoded = decodeBcx(encoded);
    expect(decoded).toEqual(payload);
  });

  test("dataflow, taint, concurrency audit, and contract drift verification", () => {
    const root = makeProject({
      "src/server.ts": [
        `export function handleRequest(req: any) {`,
        `  const rawSql = req.query.filter;`,
        `  return runQuery(rawSql);`,
        `}`,
        `export function runQuery(sql: string) {`,
        `  return db.query(sql);`,
        `}`,
        `export function unsafeRun(cmd: string) {`,
        `  return eval(cmd);`,
        `}`,
        `app.get("/api/users/:id", handleRequest);`,
      ].join("\n"),
      "src/client.ts": [
        `export async function loadUser(id: string) {`,
        `  await fetch(\`/api/users/\${id}\`);`,
        `  return fetch("/api/missing-endpoint");`,
        `}`,
      ].join("\n"),
      "openapi.yaml": [
        "openapi: 3.0.0",
        "paths:",
        "  /api/users/{id}:",
        "    get:",
        "      summary: get user",
        "  /api/orphan:",
        "    post:",
        "      summary: undocumented route",
      ].join("\n"),
    });

    const cfg = settings(root);
    rebuildIndex(root, cfg, { full: true });

    const flow = queryDataflowBetween(root, "handleRequest", "runQuery");
    expect(flow.available).toBe(true);
    expect(flow.paths.length).toBeGreaterThan(0);

    const taint = analyzeTaintPaths(root);
    expect(taint.findings.length).toBeGreaterThan(0);

    const conc = auditConcurrencyAndSafety(root);
    expect(conc.findings.some((f) => f.category === "unsafe_patterns")).toBe(
      true,
    );

    expect(normalizeContractKey("http-route", "/api/users/:userId")).toBe(
      normalizeContractKey("http-route", "/api/users/{id}"),
    );
    const contracts = checkContracts(root);
    expect(contracts.matchedCount).toBeGreaterThan(0);
    expect(contracts.mismatches.length).toBeGreaterThan(0);
  });

  test("LSP router probes servers read-only and gates execution behind operator opt-in", async () => {
    const root = makeProject({ "src/a.ts": "export const x = 1;\n" });
    const servers = probeLspServers(root);
    expect(servers.length).toBeGreaterThanOrEqual(10);

    const prevEnv = process.env.BACKSTAGE_ALLOW_LOCAL_PROVIDERS;
    delete process.env.BACKSTAGE_ALLOW_LOCAL_PROVIDERS;
    try {
      const cfg = settings(root);
      const enrichRes = await enrichEdgesWithLsp(root, cfg);
      expect(enrichRes.status).toBe("unavailable");
      const diagRes = await collectLspDiagnostics(root, cfg, ["src/a.ts"]);
      expect(diagRes.status).toBe("unavailable");
    } finally {
      if (prevEnv !== undefined)
        process.env.BACKSTAGE_ALLOW_LOCAL_PROVIDERS = prevEnv;
    }
  });

  test("in-memory shadow edit simulation detects broken callers & compares overlays without mutating disk", () => {
    const root = makeProject({
      "src/math.ts": `export function addNumbers(a: number, b: number) { return a + b; }\n`,
      "src/app.ts": `import { addNumbers } from "./math";\nexport function run() { return addNumbers(1, 2); }\n`,
    });
    const cfg = settings(root);
    rebuildIndex(root, cfg, { full: true });

    const beforeContent = read(root, "src/math.ts");
    const simBreak = simulateEdits(
      root,
      [
        {
          path: "src/math.ts",
          content:
            "export function sumValues(a: number, b: number) { return a + b; }\n",
        },
      ],
      cfg,
    );
    expect(simBreak.brokenCallers.length).toBeGreaterThan(0);
    expect(simBreak.approvalDigest).toMatch(/^[a-f0-9]{64}$/);
    // Disk untouched
    expect(read(root, "src/math.ts")).toBe(beforeContent);

    const cmp = compareOverlays(
      root,
      [
        {
          label: "rename",
          edits: [
            {
              path: "src/math.ts",
              content:
                "export function sumValues(a: number, b: number) { return a + b; }\n",
            },
          ],
        },
        {
          label: "keep",
          edits: [
            {
              path: "src/math.ts",
              content:
                "export function addNumbers(a: number, b: number) { return a + b + 0; }\n",
            },
          ],
        },
      ],
      cfg,
    );
    expect(cmp.recommended).toBe("keep");
  });

  test("graph-grounded PR review and verifyChange work on synthetic git repository", () => {
    const root = makeProject({
      CODEOWNERS: "src/ @security-team\n",
      "src/core.ts": "export function stable() { return 1; }\n",
    });
    spawnSync("git", ["init", "-q"], { cwd: root });
    spawnSync("git", ["config", "user.email", "dev@example.com"], {
      cwd: root,
    });
    spawnSync("git", ["config", "user.name", "Dev"], { cwd: root });
    spawnSync("git", ["add", "."], { cwd: root });
    spawnSync("git", ["commit", "-qm", "init"], { cwd: root });

    writeFileSync(
      join(root, "src/core.ts"),
      "export function stable(x: string) { return eval(x); }\n",
      "utf8",
    );

    const cfg = settings(root);
    rebuildIndex(root, cfg, { full: true });

    const rev = reviewChanges(root, { cfg });
    expect(["approve", "comment", "request_changes"]).toContain(rev.verdict);
    expect(rev.owners.flatMap((o) => o.owners)).toContain("@security-team");
    expect(rev.changedFiles).toContain("src/core.ts");

    const ver = verifyChange(root, { cfg });
    expect(["pass", "warn", "fail"]).toContain(ver.status);
  });

  test("loopback daemon serves UI, REST (/v1/* + BCX1), Streamable HTTP /mcp, and rejects non-loopback", async () => {
    const root = makeProject({
      "src/hello.ts":
        "export function greetWorld(name: string) { return 'hi ' + name; }\n",
    });
    const cfg = settings(root);
    rebuildIndex(root, cfg, { full: true });

    expect(() =>
      startLocalDaemon(root, { host: "0.0.0.0", port: 0, persistState: false }),
    ).toThrow(/non-loopback/i);

    const handle = startLocalDaemon(root, {
      host: "127.0.0.1",
      port: 0,
      watch: false,
      persistState: true,
    });
    try {
      expect(readDaemonStatus(root).running).toBe(true);

      const uiRes = await fetch(`${handle.info.url}/`);
      expect(uiRes.status).toBe(200);
      expect(await uiRes.text()).toContain("Backstage Local Graph Explorer");

      const health = (await fetch(`${handle.info.url}/v1/health`).then((r) =>
        r.json(),
      )) as { status: string };
      expect(health.status).toBe("ok");

      const bcxResp = await fetch(
        `${handle.info.url}/v1/search?q=greetWorld&format=bcx`,
      );
      expect(bcxResp.headers.get("x-backstage-format")).toBe("bcx1");
      const bcxText = await bcxResp.text();
      expect(bcxText.startsWith("BCX1\n")).toBe(true);
      const parsed = decodeBcx(bcxText) as { hits?: unknown[] };
      expect(Array.isArray(parsed.hits)).toBe(true);

      // Streamable HTTP MCP endpoint
      const initRes = (await fetch(`${handle.info.url}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {},
        }),
      }).then((r) => r.json())) as { result?: { protocolVersion?: string } };
      expect(initRes.result?.protocolVersion).toBe("2025-03-26");

      const analyzeRes = (await fetch(`${handle.info.url}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "analyze",
            arguments: { op: "contracts", format: "bcx" },
          },
        }),
      }).then((r) => r.json())) as {
        result?: { content?: { text: string }[]; _meta?: { format?: string } };
      };
      expect(analyzeRes.result?._meta?.format).toBe("bcx");
      expect(analyzeRes.result?.content?.[0]?.text.startsWith("BCX1\n")).toBe(
        true,
      );
    } finally {
      await handle.stop();
    }
    expect(readDaemonStatus(root).running).toBe(false);
    expect(stopDaemon(root).stopped).toBe(false);
  });

  test("MCP session supports opt-in push notifications via notifications/subscribe", async () => {
    const root = makeProject({
      "src/a.ts": "export function alpha() { return 1; }\n",
    });
    const received: unknown[] = [];
    const session = createMcpSession(root, {
      autoInitialize: true,
      onNotification: (n) => received.push(n),
    });
    const subResp = await session.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "notifications/subscribe",
      params: { events: ["progress", "graph_invalidated"] },
    });
    expect(subResp?.result).toBeDefined();
    session.emitNotification("progress", { phase: "test" });
    expect(received.length).toBe(1);
  });

  test("all 16 client adapters sync, merge native MCP schemas, and roll back cleanly", () => {
    expect(ALL_CLIENTS.length).toBe(16);
    const root = makeProject({
      ".zed/settings.json":
        '{"context_servers":{"existing":{"command":{"path":"x"}}}}',
    });
    const cfg = settings(root, {
      localMcp: true,
      agents: [...ALL_CLIENTS],
    });
    const d = () => desired(root, cfg);
    managed(root, d, "sync", true);
    expect(managed(root, d, "sync", false).plan).toEqual([]);

    // Verify Zed context_servers merge preserved existing server
    const zedCfg = JSON.parse(read(root, ".zed/settings.json") ?? "{}");
    expect(zedCfg.context_servers["backstage-local"]).toEqual({
      command: { path: "backstage", args: ["mcp", "serve"] },
    });
    expect(zedCfg.context_servers.existing).toBeDefined();

    // Verify every client MCP file exists
    for (const id of ALL_CLIENTS) {
      expect(existsSync(join(root, clients[id].mcpFile))).toBe(true);
    }

    // Roll back cleanly
    const rb = managed(root, d, "rollback", false);
    managed(root, d, "rollback", true, rb.approval);
    const zedAfter = JSON.parse(read(root, ".zed/settings.json") ?? "{}");
    expect(zedAfter.context_servers["backstage-local"]).toBeUndefined();
    expect(zedAfter.context_servers.existing).toBeDefined();
  });

  test("user-scope MCP sync and OpenCode fail-open JS plugin preview, apply, and roll back safely", () => {
    const fakeHome = makeProject({});
    const preview = syncUserMcp(["claude", "zed", "codex"], {
      home: fakeHome,
      apply: false,
    });
    expect(preview.entries.length).toBe(3);
    expect(existsSync(join(fakeHome, ".claude.json"))).toBe(false);

    const applied = syncUserMcp(["claude", "zed", "codex"], {
      home: fakeHome,
      apply: true,
      approve: preview.approval,
    });
    expect(applied.status).toBe("applied");
    expect(existsSync(join(fakeHome, ".claude.json"))).toBe(true);
    expect(existsSync(join(fakeHome, ".config/zed/settings.json"))).toBe(true);
    expect(existsSync(join(fakeHome, ".codex/config.toml"))).toBe(true);

    // OpenCode fail-open plugin bridge
    const root = makeProject({});
    const cfg = settings(root);
    const ocPlan = openCodePluginInit(root, cfg, {
      mode: "enrich",
      apply: false,
    });
    expect(ocPlan.path).toBe(".opencode/plugins/backstage.js");
    openCodePluginInit(root, cfg, {
      mode: "enrich",
      apply: true,
      approve: ocPlan.approval,
    });
    const pluginContent = read(root, ".opencode/plugins/backstage.js") ?? "";
    expect(pluginContent).toContain("spawnSync");
    expect(pluginContent).toContain("tool.execute.before");

    const ocRb = openCodePluginRollback(root, { apply: false });
    openCodePluginRollback(root, { apply: true, approve: ocRb.approval });
    expect(existsSync(join(root, ".opencode/plugins/backstage.js"))).toBe(
      false,
    );
  });

  test("new read-only CLI commands never create .backstage/ when absent and support --format bcx", () => {
    const root = makeProject({
      "src/app.ts": "export function ping() { return 'pong'; }\n",
    });
    const cmds: { args: string[]; allowed: number[] }[] = [
      { args: ["daemon", "status"], allowed: [0] },
      { args: ["contracts", "check"], allowed: [0] },
      { args: ["taint"], allowed: [0] },
      { args: ["concurrency"], allowed: [0] },
      { args: ["diagnostics", "servers"], allowed: [0] },
      { args: ["feedback", "list"], allowed: [0] },
    ];
    for (const { args, allowed } of cmds) {
      const p = spawnSync(
        process.execPath,
        [
          join(kit, "src/cli.ts"),
          ...args,
          "--project",
          root,
          "--format",
          "bcx",
        ],
        { encoding: "utf8", timeout: 15_000 },
      );
      expect(allowed).toContain(p.status ?? -1);
      expect(p.stdout.startsWith("BCX1\n")).toBe(true);
      expect(existsSync(join(root, ".backstage"))).toBe(false);
    }
  });
});
