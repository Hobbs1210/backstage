import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  agentsCapabilities,
  agentsDoctor,
  agentsRepairPlan,
  agentsStatus,
  agentsVerify,
  CAPABILITY_FIELDS,
} from "../src/agents/capabilities";
import { bootstrapTokens, desired } from "../src/agents/clients";
import {
  type AgentHookMode,
  ALL_CLIENTS,
  type Client,
  type Config,
  defaults,
} from "../src/core/config";
import { json } from "../src/core/io";
import { run } from "../src/core/process";
import { managed } from "../src/core/transaction";
import {
  invalidateReceipts,
  issueReceipt,
  listReceipts,
  validReceipt,
} from "../src/orchestration/receipts";
import { route } from "../src/orchestration/router";
import {
  AGENT_HOOK_MODES,
  agentHooksInit,
  assertHookMode,
  dispatchAgentHook,
  isMutatingShell,
  renderOpenCodePlugin,
} from "../src/workflows/agent-hooks";
import { task } from "../src/workflows/tasks";

const dirs: string[] = [];
function fixture(files: Record<string, string> = {}) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "backstage-agents-")));
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  return p;
}
function git(root: string, ...args: string[]) {
  const r = run("git", args, root, 20000);
  if (r.status !== "pass") throw Error(`git ${args.join(" ")}: ${r.error}`);
}
/** A committed synthetic Git project. */
function repo(files: Record<string, string> = {}) {
  const root = fixture({
    "README.md": "# Demo\n",
    "package.json": '{"name":"agents-demo","scripts":{"test":"bun test"}}',
    "src/app.ts": "export const x = 1;\n",
    ...files,
  });
  git(root, "init", "--quiet");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "add", "-A");
  git(root, "commit", "-m", "init", "--quiet");
  return root;
}
/** Every file under root (except .git) with a content hash, for no-write assertions. */
function snapshot(root: string) {
  const out: Record<string, string> = {};
  const walk = (dir: string, rel: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === ".git") continue;
      const abs = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(abs, r);
      else
        out[r] =
          `${statSync(abs).size}:${createHash("sha256").update(readFileSync(abs)).digest("hex")}`;
    }
  };
  walk(root, "");
  return out;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});

const cfgFor = (agents: Client[], extra: Partial<Config> = {}): Config => ({
  ...defaults,
  localMcp: true,
  agents,
  ...extra,
});

describe("adapter capabilities", () => {
  test("cover every client, never claim observed, and stay advisory without hooks", () => {
    const caps = agentsCapabilities(cfgFor(["claude"]));
    expect(caps.clients.map((c) => c.client)).toEqual([...ALL_CLIENTS]);
    expect(caps.note).toContain("not a sandbox");
    for (const c of caps.clients) {
      expect(Object.keys(c.capabilities).sort()).toEqual(
        [...CAPABILITY_FIELDS].sort(),
      );
      for (const cap of Object.values(c.capabilities)) {
        expect(cap.source).not.toBe("observed");
        expect(["supported", "unsupported", "unknown"]).toContain(cap.value);
        if (cap.value === "supported") expect(cap.source).toBe("documented");
        if (cap.value === "unknown") expect(cap.source).toBe("unknown");
      }
      expect(c.enforcement).toBe("advisory");
      expect(c.enforceable).toBe(
        c.client === "claude" || c.client === "opencode",
      );
    }
    const claude = caps.clients.find((c) => c.client === "claude");
    expect(claude?.capabilities.lifecycleHooks.value).toBe("supported");
    expect(claude?.tier).toBe("primary");
    const aider = caps.clients.find((c) => c.client === "aider");
    expect(aider?.capabilities.mcpTransport.value).toBe("unknown");
    for (const c of caps.clients)
      expect(c.capabilities.nativeCodeMode.value).toBe("unknown");
  });

  test("enforcement is 'enforced' only where a blocking hook is installed", () => {
    const root = repo();
    for (const [mode, expected] of [
      ["nudge", "advisory"],
      ["deny", "enforced"],
    ] as const) {
      const plan = agentHooksInit(root, defaults, { mode });
      agentHooksInit(root, defaults, {
        mode,
        apply: true,
        approve: plan.approval,
      });
      const caps = agentsCapabilities(cfgFor(["claude", "codex"]), root);
      expect(caps.clients.find((c) => c.client === "claude")?.enforcement).toBe(
        expected,
      );
      expect(caps.clients.find((c) => c.client === "codex")?.enforcement).toBe(
        "advisory",
      );
    }
  });
});

describe("agents doctor, status, verify and repair", () => {
  test("doctor performs a real MCP handshake and fixture call against a git fixture", () => {
    const root = repo();
    const cfg = cfgFor(["claude", "codex"]);
    managed(root, () => desired(root, cfg), "sync", true);
    const report = agentsDoctor(root, cfg);
    expect(report.mcp.available).toBe(true);
    expect(report.mcp.connected).toBe(true);
    expect(report.mcp.executed).toBe(true);
    expect(report.mcp.verified).toBe(true);
    expect(report.mcp.tools).toBeGreaterThan(5);
    expect(report.mcp.selected).toEqual({ claude: true, codex: true });
    const byId = (id: string, client?: Client) =>
      report.checks.find((c) => c.id === id && c.client === client);
    expect(byId("mcp-handshake")?.status).toBe("pass");
    expect(byId("skill-discovery", "claude")?.status).toBe("pass");
    expect(byId("mcp-registration", "codex")?.status).toBe("pass");
    expect(byId("managed-files")?.status).toBe("pass");
    expect(byId("hook-self-test")?.status).toBe("pass");
    // Isolation is never reported as a verified pass.
    for (const c of report.checks.filter(
      (c) => c.id === "reviewer-isolation",
    )) {
      expect(c.status).not.toBe("pass");
      expect(c.source).not.toBe("observed");
    }
    // Hook enforcement is on by default, so an unsynced hook is the only failure and
    // it carries an approval-gated fix instead of installing anything silently.
    const failed = report.checks.filter((c) => c.status === "fail");
    expect(failed.length).toBe(report.summary.fail);
    expect(failed.every((c) => c.id === "hook-installed")).toBe(true);
    expect(failed[0]?.fix).toContain("--approve");
    expect(report.note).toContain("not a sandbox");
  });

  test("hook enforcement defaults to workflow-required", () => {
    expect(defaults.agentHooks?.mode).toBe("workflow-required");
    const root = repo();
    const { agentHooks: _omit, ...bare } = defaults;
    const decision = dispatchAgentHook(root, bare as Config, "PreToolUse", {
      tool_name: "Write",
      tool_input: { file_path: "x.ts" },
    });
    expect(decision.mode).toBe("workflow-required");
    expect(decision.decision).toBe("deny");
  });

  test("a missing client binary is 'not installed'/unavailable, not a Backstage failure", () => {
    const root = repo();
    const cfg = cfgFor(["codex", "antigravity"]);
    managed(root, () => desired(root, cfg), "sync", true);
    const emptyBin = fixture();
    const saved = process.env.PATH;
    process.env.PATH = emptyBin;
    try {
      const status = agentsStatus(root, cfg, { home: fixture() });
      for (const c of status.clients) {
        expect(c.binary?.status).toBe("not installed");
        expect(c.mcp.registered).toBe(true);
        expect(c.mcp.userRegistered).toBe(false);
        expect(c.skills.count).toBe(1);
        expect(c.enforcement).toBe("advisory");
      }
      const report = agentsDoctor(root, cfg);
      const bins = report.checks.filter((c) => c.id === "binary");
      expect(bins.map((c) => c.status)).toEqual(["unavailable", "unavailable"]);
      expect(bins[0].detail).toContain("not a Backstage failure");
      expect(report.checks.find((c) => c.id === "mcp-handshake")?.status).toBe(
        "pass",
      );
      expect(report.status).toBe("partial");
      const verify = agentsVerify(root, cfg, { all: true });
      expect(verify.overall).toBe("partial");
      expect(verify.perClient.codex).toBe("partial");
    } finally {
      process.env.PATH = saved;
    }
  });

  test("doctor reports drift and hook mismatch; the repair plan writes nothing", () => {
    const root = repo({ "AGENTS.md": "Owner notes\n" });
    const cfg = cfgFor(["claude"], { agentHooks: { mode: "strict" } });
    const before = snapshot(root);
    const plan = agentsRepairPlan(root, cfg);
    expect(snapshot(root)).toEqual(before);
    expect(plan.writes).toBe(false);
    const commands = plan.steps.map((s) => s.command).join("\n");
    expect(commands).toContain("backstage sync --apply");
    expect(commands).toMatch(
      /backstage hooks agent-init --mode strict`, then run it with `--apply --approve [0-9a-f]{64}/,
    );
    expect(
      plan.steps.find((s) => s.command.includes("agent-init"))?.approval,
    ).toBe("required");
    const report = agentsDoctor(root, cfg);
    expect(report.checks.find((c) => c.id === "managed-files")?.status).toBe(
      "fail",
    );
    expect(
      report.checks.find(
        (c) => c.id === "hook-installed" && c.client === "claude",
      )?.status,
    ).toBe("fail");
    expect(report.status).toBe("fail");
  });
});

describe("consultation receipts", () => {
  const decision = () => route({ request: "fix the login bug in src/app.ts" });

  test("issue, validate, session binding, risk change and invalidation", () => {
    const root = repo();
    expect(validReceipt(root, defaults)).toBeNull();
    const r = issueReceipt(root, defaults, {
      sessionId: "s1",
      decision: decision(),
      planDigest: "a".repeat(64),
    });
    expect(r.id).toMatch(/^rcpt-[0-9a-f]{16}$/);
    expect(r.workspace).toBe(root);
    expect(r.policyVersion).toBe(decision().policyVersion);
    expect(Date.parse(r.expiresAt) - Date.parse(r.issuedAt)).toBe(120 * 60_000);
    expect(
      readFileSync(join(root, `.backstage/receipts/${r.id}.json`), "utf8"),
    ).toContain(r.taskId);
    expect(validReceipt(root, defaults, "s1")?.id).toBe(r.id);
    expect(validReceipt(root, defaults)?.id).toBe(r.id);
    expect(validReceipt(root, defaults, "other-session")).toBeNull();
    expect(
      validReceipt(root, defaults, "s1", { riskLevel: "critical" }),
    ).toBeNull();
    expect(
      validReceipt(root, defaults, "s1", { planDigest: "b".repeat(64) }),
    ).toBeNull();
    expect(invalidateReceipts(root, "scope changed")).toBe(1);
    expect(validReceipt(root, defaults, "s1")).toBeNull();
    expect(listReceipts(root)[0].invalidated?.reason).toBe("scope changed");
  });

  test("expiry, configured TTL, policy-version and workspace mismatch invalidate", () => {
    const root = repo();
    const short = { ...defaults, orchestration: { consultationTtlMinutes: 5 } };
    const r = issueReceipt(root, short, { decision: decision() });
    expect(Date.parse(r.expiresAt) - Date.parse(r.issuedAt)).toBe(5 * 60_000);
    const file = join(root, `.backstage/receipts/${r.id}.json`);
    const edit = (patch: Record<string, unknown>) =>
      writeFileSync(file, json({ ...r, ...patch }));

    edit({
      issuedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(validReceipt(root, short)).toBeNull();

    // A shortened TTL in configuration also shortens a receipt already issued.
    const long = {
      ...defaults,
      orchestration: { consultationTtlMinutes: 120 },
    };
    edit({
      issuedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 90 * 60_000).toISOString(),
    });
    expect(validReceipt(root, long)?.id).toBe(r.id);
    expect(validReceipt(root, short)).toBeNull();

    edit({ policyVersion: "backstage-policy/1" });
    expect(validReceipt(root, defaults)).toBeNull();

    edit({});
    expect(validReceipt(root, defaults)?.id).toBe(r.id);
    const other = repo();
    mkdirSync(join(other, ".backstage/receipts"), { recursive: true });
    writeFileSync(
      join(other, `.backstage/receipts/${r.id}.json`),
      readFileSync(file, "utf8"),
    );
    expect(listReceipts(other)).toHaveLength(1);
    expect(validReceipt(other, defaults)).toBeNull();
  });
});

describe("agent hook policy modes", () => {
  const hook = (
    root: string,
    mode: AgentHookMode,
    tool: string,
    input: Record<string, unknown>,
    session = "s1",
  ) =>
    dispatchAgentHook(
      root,
      defaults,
      "PreToolUse",
      { session_id: session, tool_name: tool, tool_input: input },
      mode,
    );
  const approval = {
    command: "script -q /dev/null backstage workflows approve abcd",
  };

  test("mode list and validation include the new modes", () => {
    expect(AGENT_HOOK_MODES).toEqual([
      "off",
      "enrich",
      "nudge",
      "consult-unlock",
      "workflow-required",
      "strict",
      "deny",
    ]);
    for (const m of AGENT_HOOK_MODES) expect(assertHookMode(m)).toBe(m);
    expect(() => assertHookMode("bogus")).toThrow(
      "Choose one of: off, enrich, nudge, consult-unlock, workflow-required, strict, deny",
    );
    expect(renderOpenCodePlugin("strict")).toContain('const MODE = "strict";');
  });

  test("off allows everything without enrichment but still denies agent approvals", () => {
    const root = repo();
    for (const [tool, input] of [
      ["Grep", { pattern: "login" }],
      ["Edit", { file_path: "src/app.ts" }],
      ["Bash", { command: "rm -rf src" }],
    ] as const) {
      const d = hook(root, "off", tool, input);
      expect(d.decision).toBe("allow");
      expect(d.additionalContext).toBeUndefined();
    }
    expect(hook(root, "off", "Bash", approval).decision).toBe("deny");
    expect(hook(root, "off", "bash", approval).decision).toBe("deny");
    const session = dispatchAgentHook(
      root,
      defaults,
      "SessionStart",
      {},
      "off",
    );
    expect(session.additionalContext).toBeUndefined();
    for (const mode of AGENT_HOOK_MODES)
      expect(hook(root, mode, "Bash", approval).decision).toBe("deny");
  });

  test("workflow-required allows discovery and recovery, gates edits and mutations", () => {
    const root = repo();
    mkdirSync(join(root, ".backstage"), { recursive: true });
    const wf = (tool: string, input: Record<string, unknown>) =>
      hook(root, "workflow-required", tool, input);
    for (const [tool, input] of [
      ["Grep", { pattern: "login" }],
      ["Read", { file_path: "src/app.ts" }],
      ["Glob", { pattern: "**/*.ts" }],
      ["Bash", { command: "git status" }],
      ["Bash", { command: "git diff HEAD~1 -- src" }],
      ["Bash", { command: "git log --oneline -5" }],
      ["Bash", { command: "cat src/app.ts 2>/dev/null" }],
      ["Bash", { command: "bun test > /dev/null 2>&1" }],
      ["Bash", { command: "backstage tasks list" }],
      ["WebFetch", { url: "https://example.com" }],
    ] as const)
      expect(wf(tool, input).decision).toBe("allow");
    const denied = wf("Edit", { file_path: "src/app.ts" });
    expect(denied.decision).toBe("deny");
    expect(denied.reason).toContain(
      'backstage route "<what you are about to do>" --apply',
    );
    for (const command of [
      "rm -rf src",
      "echo hi > notes.txt",
      "sed -i '' s/a/b/ src/app.ts",
      "git commit -am wip",
      "npm install left-pad",
      "backstage route 'fix' && rm src/app.ts",
    ])
      expect(wf("Bash", { command }).decision).toBe("deny");
    expect(wf("write", { filePath: "src/app.ts" }).decision).toBe("deny");
    // A route command is a consultation and stays allowed.
    expect(
      wf("Bash", { command: 'backstage route "fix login" --apply' }).decision,
    ).toBe("allow");
    // A valid receipt unlocks edits and mutations.
    issueReceipt(root, defaults, {
      decision: route({ request: "fix the login bug" }),
    });
    expect(wf("Edit", { file_path: "src/app.ts" }).decision).toBe("allow");
    expect(wf("Bash", { command: "rm src/app.ts" }).decision).toBe("allow");
    invalidateReceipts(root, "risk changed");
    expect(wf("Edit", { file_path: "src/app.ts" }).decision).toBe("deny");
  });

  test("workflow-required accepts an active Backstage task instead of a receipt", () => {
    const root = repo();
    expect(
      hook(root, "workflow-required", "Edit", { file_path: "src/app.ts" })
        .decision,
    ).toBe("deny");
    task(root, defaults, "start", {
      name: "architecture",
      scope: "Split store",
      criteria: "Reviewed",
    });
    expect(
      hook(root, "workflow-required", "Edit", { file_path: "src/app.ts" })
        .decision,
    ).toBe("allow");
  });

  test("strict also gates raw discovery behind a consultation or receipt", () => {
    const root = repo();
    mkdirSync(join(root, ".backstage"), { recursive: true });
    const st = (tool: string, input: Record<string, unknown>, session = "s1") =>
      hook(root, "strict", tool, input, session);
    const g = st("Grep", { pattern: "login" });
    expect(g.decision).toBe("deny");
    expect(g.reason).toContain("backstage route");
    expect(st("Bash", { command: "cat src/app.ts" }).decision).toBe("deny");
    expect(st("Bash", { command: "git status" }).decision).toBe("allow");
    expect(st("Bash", { command: "backstage context login" }).decision).toBe(
      "allow",
    );
    expect(st("Grep", { pattern: "login" }).decision).toBe("allow");
    // Consultation unlocks discovery, not edits.
    expect(st("Edit", { file_path: "src/app.ts" }).decision).toBe("deny");
    expect(st("Grep", { pattern: "login" }, "s2").decision).toBe("deny");
    issueReceipt(root, defaults, {
      decision: route({ request: "fix the login bug" }),
    });
    expect(st("Grep", { pattern: "login" }, "s2").decision).toBe("allow");
    expect(st("Edit", { file_path: "src/app.ts" }, "s2").decision).toBe(
      "allow",
    );
  });

  test("deny and consult-unlock keep their semantics; a receipt also unlocks consult-unlock", () => {
    const root = repo();
    mkdirSync(join(root, ".backstage"), { recursive: true });
    expect(hook(root, "deny", "Grep", { pattern: "login" }).decision).toBe(
      "deny",
    );
    expect(hook(root, "deny", "Edit", { file_path: "a.ts" }).decision).toBe(
      "allow",
    );
    expect(hook(root, "deny", "Bash", { command: "rm -rf src" }).decision).toBe(
      "allow",
    );
    expect(
      hook(root, "consult-unlock", "Edit", { file_path: "a.ts" }).decision,
    ).toBe("deny");
    expect(
      hook(root, "consult-unlock", "Bash", { command: "rm -rf src" }).decision,
    ).toBe("allow");
    expect(
      hook(root, "consult-unlock", "Bash", { command: "backstage route fix" })
        .decision,
    ).toBe("allow");
    expect(
      hook(root, "consult-unlock", "Edit", { file_path: "a.ts" }).decision,
    ).toBe("allow");
    expect(
      hook(root, "consult-unlock", "Edit", { file_path: "a.ts" }, "s9")
        .decision,
    ).toBe("deny");
    issueReceipt(root, defaults, {
      decision: route({ request: "fix the login bug" }),
    });
    expect(
      hook(root, "consult-unlock", "Edit", { file_path: "a.ts" }, "s9")
        .decision,
    ).toBe("allow");
  });

  test("isMutatingShell separates mutations from read-only commands", () => {
    for (const c of [
      "git status",
      "git diff --stat",
      "git log -3",
      "ls -la",
      "cat a.ts | grep x",
      "rg 'a > b' src",
      "bun test 2>&1",
      "backstage sync --apply",
      "echo '->'",
    ])
      expect(isMutatingShell(c)).toBe(false);
    for (const c of [
      "rm a",
      "mv a b",
      "cat > a <<EOF",
      "printf x >> log",
      "perl -pi -e s/a/b/ f",
      "sudo chmod +x f",
      "FOO=1 git push origin main",
      "git -C sub reset --hard",
      "bun add zod",
      "ls && touch x",
    ])
      expect(isMutatingShell(c)).toBe(true);
  });
});

describe("managed bootstrap", () => {
  test("AGENTS.md names the routing entrypoint and bootstrapTokens returns estimates", () => {
    const root = repo();
    const cfg = cfgFor(["claude", "codex", "antigravity"]);
    const agentsMd = desired(root, cfg)["AGENTS.md"]?.value ?? "";
    expect(agentsMd).toContain(
      'run backstage route "<request>" (or MCP route_task)',
    );
    const t = bootstrapTokens(root, cfg);
    expect(t.source).toBe("estimate");
    expect(t.target).toBe(500);
    expect(t.clients.map((c) => c.client)).toEqual([
      "claude",
      "codex",
      "antigravity",
    ]);
    for (const c of t.clients) {
      expect(typeof c.tokens).toBe("number");
      expect(c.tokens).toBeGreaterThan(50);
      expect(c.files).toContain("AGENTS.md");
      expect(c.source).toBe("estimate");
    }
  });
});
