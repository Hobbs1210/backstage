import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Config, defaults } from "../src/core/config";
import {
  detectIsolation,
  runCode,
  runPipeline,
  validatePipeline,
} from "../src/orchestration/codemode";
import {
  describeTool,
  executeTool,
  invalidateGatewayCache,
  listTools,
  toolHealth,
} from "../src/orchestration/gateway";

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "backstage-gateway-")));
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  spawnSync("git", ["init", "-q"], { cwd: p });
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) {
    invalidateGatewayCache(p);
    rmSync(p, { recursive: true, force: true });
  }
});
const project = () =>
  fixture({
    "package.json": JSON.stringify({ name: "gw-fixture", version: "1.0.0" }),
    "src/alpha.ts":
      "export function alpha(x: number) {\n  return beta(x) + 1;\n}\n",
    "src/beta.ts": "export function beta(x: number) {\n  return x * 2;\n}\n",
  });
const cfg = (orchestration?: Config["orchestration"]): Config => ({
  ...defaults,
  orchestration,
});
const READ = ["read:source", "read:project", "read:registry", "route"];

describe("gateway discovery", () => {
  test("listTools returns compact metadata without schemas", () => {
    const root = project();
    const all = listTools(root);
    expect(all.length).toBeGreaterThan(9);
    for (const t of all) expect(t).not.toHaveProperty("inputSchema");
    const found = listTools(root, { query: "search source" });
    expect(found.map((t) => t.name)).toContain("backstage.search");
    expect(found.every((t) => t.name !== "backstage.route")).toBe(true);
  });

  test("describeTool returns the full descriptor", () => {
    const d = describeTool("backstage.search");
    expect(d?.inputSchema).toMatchObject({
      type: "object",
      required: ["query"],
    });
    expect(d?.permissions).toEqual(["read:source"]);
    expect(d?.readOnly).toBe(true);
    expect(d?.source).toContain("src/search/query.ts");
    const cli = describeTool("cli.ripgrep.version");
    expect(cli?.permissions).toEqual(["exec:cli"]);
    expect(describeTool("cli.ripgrep.exec")).toBeNull();
    expect(describeTool("../x")).toBeNull();
  });

  test("toolHealth reports builtin and per-CLI providers", () => {
    const root = project();
    const health = toolHealth(root, { probe: false });
    expect(health[0]).toMatchObject({
      provider: "backstage",
      status: "available",
    });
    const rg = health.find((h) => h.provider === "ripgrep");
    expect(["available", "absent"]).toContain(rg?.status ?? "");
  });
});

describe("gateway execution", () => {
  test("unknown and path-like tool names are rejected", async () => {
    const root = project();
    for (const name of [
      "backstage.nope",
      "../x",
      "backstage/../search",
      "cli.ripgrep..version",
    ]) {
      const r = await executeTool(root, cfg(), name, {}, { permissions: READ });
      expect(r.status).toBe("rejected");
      expect(r.untrusted).toBe(true);
    }
  });

  test("invalid args are rejected by the schema", async () => {
    const root = project();
    const bad = await executeTool(
      root,
      cfg(),
      "backstage.search",
      { query: "alpha", limit: 9999, extra: true },
      { permissions: READ },
    );
    expect(bad.status).toBe("invalid");
    expect(bad.error).toContain("limit");
    const argv = await executeTool(
      root,
      cfg(),
      "cli.ripgrep.version",
      { argv: ["-e", "x"] },
      { permissions: ["exec:cli"] },
    );
    expect(argv.status).toBe("invalid");
  });

  test("permission is enforced even though the descriptor claims readOnly", async () => {
    const root = project();
    expect(describeTool("backstage.search")?.readOnly).toBe(true);
    const r = await executeTool(
      root,
      cfg(),
      "backstage.search",
      { query: "alpha" },
      { permissions: ["read:project"] },
    );
    expect(r.status).toBe("denied");
    expect(r.missing).toEqual(["read:source"]);
    expect(r.output).toBeUndefined();
  });

  test("search runs over the fixture and output is untrusted data", async () => {
    const root = project();
    const r = await executeTool(
      root,
      cfg(),
      "backstage.search",
      { query: "beta", limit: 10 },
      { permissions: READ },
    );
    expect(r.status).toBe("ok");
    expect(r.untrusted).toBe(true);
    const hits = (r.output as { hits: { path: string }[] }).hits;
    expect(hits.map((h) => h.path)).toContain("src/beta.ts");
  });

  test("oversized output is truncated to an artifact reference", async () => {
    const root = project();
    const r = await executeTool(
      root,
      cfg({ gateway: { maxOutputBytes: 1024 } }),
      "backstage.registry-inspect",
      {},
      { permissions: READ },
    );
    expect(r.status).toBe("ok");
    expect(r.truncated).toBe(true);
    expect(r.artifact).toMatch(
      /^\.backstage\/gateway\/artifacts\/[0-9a-f]{64}\.json$/,
    );
    const full = JSON.parse(readFileSync(join(root, r.artifact ?? ""), "utf8"));
    expect(Array.isArray(full)).toBe(true);
    expect(JSON.stringify(r.output).length).toBeLessThan(4096);
  });

  test("secret-shaped output is redacted before it is returned", async () => {
    const root = project();
    // Built at runtime so no credential-shaped literal is stored in the repository.
    const fake = ["gh", "p_", "a".repeat(36)].join("");
    writeFileSync(join(root, "src/conf.ts"), `export const k = "${fake}";\n`);
    const r = await executeTool(
      root,
      cfg(),
      "backstage.search",
      { query: "export const k" },
      { permissions: READ },
    );
    expect(r.status).toBe("ok");
    expect(JSON.stringify(r.output)).not.toContain(fake);
  });

  test("redaction keeps structured output intact", async () => {
    const root = project();
    const r = await executeTool(
      root,
      cfg(),
      "backstage.route",
      { request: "add a settings page" },
      { permissions: READ },
    );
    // A numeric "tokens" budget must survive key-based redaction as a number.
    const budget = (r.output as { estimatedBudget: { tokens: unknown } })
      .estimatedBudget;
    expect(typeof budget.tokens).toBe("number");
  });

  test("every call appends a bounded trace event without raw args", async () => {
    const root = project();
    await executeTool(
      root,
      cfg(),
      "backstage.route",
      { request: "fix the login bug marker-xyz" },
      { permissions: READ },
    );
    await executeTool(root, cfg(), "../x", {}, { permissions: READ });
    const lines = readFileSync(
      join(root, ".backstage/gateway/trace.jsonl"),
      "utf8",
    )
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ tool: "backstage.route", status: "ok" });
    expect(lines[0].context).toBeUndefined();
    expect(lines[0].argsHash).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof lines[0].durationMs).toBe("number");
    expect(lines[0].bytes).toBeGreaterThan(0);
    expect(lines[1]).toMatchObject({ tool: "<invalid>", status: "rejected" });
    expect(JSON.stringify(lines)).not.toContain("marker-xyz");
  });

  test("reads are cached, then invalidated explicitly or by workspace change", async () => {
    const root = project();
    const call = () =>
      executeTool(
        root,
        cfg(),
        "backstage.search",
        { query: "alpha" },
        { permissions: READ },
      );
    expect((await call()).cached).toBeUndefined();
    expect((await call()).cached).toBe(true);
    // A different permission grant never shares a cache entry.
    const other = await executeTool(
      root,
      cfg(),
      "backstage.search",
      { query: "alpha" },
      { permissions: ["read:source"] },
    );
    expect(other.cached).toBeUndefined();
    invalidateGatewayCache(root);
    expect((await call()).cached).toBeUndefined();
    expect((await call()).cached).toBe(true);
    writeFileSync(join(root, "src/gamma.ts"), "export const alpha2 = 1;\n");
    const fresh = await call();
    expect(fresh.cached).toBeUndefined();
    expect(JSON.stringify(fresh.output)).toContain("src/gamma.ts");
  });

  test("mutating capability returns a pending-approval handle and never executes", async () => {
    const root = project();
    const denied = await executeTool(
      root,
      cfg(),
      "backstage.index-rebuild",
      {},
      { permissions: READ },
    );
    expect(denied.status).toBe("denied");
    const r = await executeTool(
      root,
      cfg(),
      "backstage.index-rebuild",
      {},
      { permissions: [...READ, "write:index"] },
    );
    expect(r.status).toBe("pending-approval");
    expect(r.handle).toMatch(/^[0-9a-f-]{36}$/);
    const record = JSON.parse(
      readFileSync(
        join(root, `.backstage/gateway/approvals/${r.handle}.json`),
        "utf8",
      ),
    );
    expect(record).toMatchObject({
      status: "pending",
      tool: "backstage.index-rebuild",
    });
  });

  test("an available registry CLI runs only its typed --version template", async () => {
    const root = project();
    const available = listTools(root).find(
      (t) =>
        t.namespace === "cli" && t.available && t.name.endsWith(".version"),
    );
    if (!available) return; // No registry CLI on PATH in this environment.
    const r = await executeTool(
      root,
      cfg(),
      available.name,
      {},
      { permissions: ["exec:cli"] },
    );
    expect(r.status).toBe("ok");
    expect((r.output as { argv: string[] }).argv).toEqual(["--version"]);
  });
});

describe("code mode pipeline", () => {
  const program = {
    steps: [
      { id: "scan", tool: "backstage.project-scan", args: {} },
      {
        id: "plan",
        tool: "backstage.route",
        parallel: "g",
        args: {
          request: "fix the crash bug in alpha",
          stack: { $ref: "scan.profiles" },
        },
        project: ["engines", "risk.level", "stack"],
      },
      {
        id: "find",
        tool: "backstage.search",
        parallel: "g",
        args: { query: "beta", limit: 20 },
        from: "hits",
        filter: { field: "path", contains: "alpha" },
        project: ["path", "line"],
        limit: 1,
      },
    ],
  };

  test("validatePipeline checks ids, refs, tools and groups", () => {
    expect(validatePipeline(program).ok).toBe(true);
    const bad = validatePipeline({
      steps: [
        {
          id: "a",
          tool: "backstage.route",
          args: { request: { $ref: "b.x" } },
        },
        { id: "a", tool: "backstage.nope" },
        { id: "c", tool: "../x" },
        {
          id: "d",
          tool: "backstage.search",
          parallel: "p",
          args: { query: "x" },
        },
        {
          id: "e",
          tool: "backstage.search",
          parallel: "p",
          args: { query: { $ref: "d.hits" } },
        },
      ],
    });
    expect(bad.ok).toBe(false);
    const errors = bad.ok ? [] : bad.errors.join("\n");
    expect(errors).toContain("must name an earlier step");
    expect(errors).toContain("duplicate id a");
    expect(errors).toContain("unknown tool backstage.nope");
    expect(errors).toContain("path separators");
    expect(errors).toContain("same parallel group");
  });

  test("$ref, a parallel group and project/filter/limit compose built-in tools", async () => {
    const root = project();
    const r = await runPipeline(root, cfg(), program, { permissions: READ });
    expect(r.status).toBe("complete");
    expect(r.untrusted).toBe(true);
    expect(r.toolCalls).toBe(3);
    const plan = r.results.plan.output as {
      engines: string[];
      risk: { level: string };
      stack: string[];
    };
    expect(plan.stack).toEqual(
      (r.results.scan.output as { profiles: string[] }).profiles,
    );
    expect(typeof plan.risk.level).toBe("string");
    expect(Object.keys(plan).sort()).toEqual(["engines", "risk", "stack"]);
    expect(r.results.find.output).toEqual([{ path: "src/alpha.ts", line: 2 }]);
    expect(r.trace).toMatch(/^\.backstage\/codemode\/runs\/[0-9a-f-]+\.json$/);
    const record = JSON.parse(readFileSync(join(root, r.trace ?? ""), "utf8"));
    expect(record.steps).toHaveLength(3);
    expect(record.status).toBe("complete");
  });

  test("each nested call is permission-checked", async () => {
    const root = project();
    const r = await runPipeline(root, cfg(), program, {
      permissions: ["read:project"],
    });
    expect(r.status).toBe("denied");
    expect(r.results.scan.status).toBe("ok");
    expect(r.results.plan.status).toBe("denied");
  });

  test("maxToolCalls stops the run with partial results", async () => {
    const root = project();
    const r = await runPipeline(
      root,
      cfg({ codeMode: { maxToolCalls: 2 } }),
      program,
      { permissions: READ },
    );
    expect(r.status).toBe("limit");
    expect(r.toolCalls).toBe(2);
    expect(r.results.scan.status).toBe("ok");
    expect(r.results.plan.status).toBe("ok");
    expect(r.results.find.status).toBe("skipped");
  });

  test("abort and timeout stop the run", async () => {
    const root = project();
    const controller = new AbortController();
    controller.abort();
    const cancelled = await runPipeline(root, cfg(), program, {
      permissions: READ,
      signal: controller.signal,
    });
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.toolCalls).toBe(0);
    const timedOut = await runPipeline(
      root,
      cfg({ codeMode: { timeoutSeconds: 0.001 } }),
      program,
      { permissions: READ },
    );
    expect(timedOut.status).toBe("timeout");
    expect(timedOut.results.find.status).toBe("skipped");
  });

  test("a write step returns pending-approval instead of executing", async () => {
    const root = project();
    const r = await runPipeline(
      root,
      cfg(),
      {
        steps: [
          { id: "scan", tool: "backstage.project-scan" },
          { id: "rebuild", tool: "backstage.index-rebuild" },
          { id: "after", tool: "backstage.project-scan" },
        ],
      },
      { permissions: [...READ, "write:index"] },
    );
    expect(r.status).toBe("pending-approval");
    expect(r.results.rebuild.status).toBe("pending-approval");
    expect(r.pendingApprovals).toEqual([r.results.rebuild.handle ?? ""]);
    expect(r.results.after.status).toBe("skipped");
    expect(existsSync(join(root, ".backstage/index"))).toBe(false);
  });

  test("disabled code mode refuses pipelines", async () => {
    const root = project();
    const r = await runPipeline(
      root,
      cfg({ codeMode: { enabled: false } }),
      program,
      { permissions: READ },
    );
    expect(r.status).toBe("disabled");
    expect(r.toolCalls).toBe(0);
  });
});

describe("code mode typescript runtime", () => {
  test("runCode fails closed without executing", () => {
    const root = project();
    const marker = join(root, "pwned");
    const r = runCode(
      root,
      cfg(),
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")`,
    );
    expect(r).toMatchObject({
      status: "refused",
      executed: false,
      reason:
        "no verified isolated runtime; use the pipeline runtime or direct tools",
    });
    expect(existsSync(marker)).toBe(false);
  });

  test("detectIsolation never reports a verified runtime", () => {
    const root = project();
    const iso = detectIsolation(root);
    expect(iso.verified).toBe(false);
    expect(iso.runtime).toBeNull();
    expect(iso.candidates.map((c) => c.id).sort()).toEqual([
      "bwrap",
      "docker",
      "podman",
      "sandbox-exec",
    ]);
    for (const c of iso.candidates)
      expect(["available, unverified", "absent"]).toContain(c.status);
    expect(readdirSync(root)).not.toContain("pwned");
  });
});
