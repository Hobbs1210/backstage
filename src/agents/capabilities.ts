import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  type AgentHookMode,
  ALL_CLIENTS,
  type Client,
  type Config,
  DEFAULT_HOOK_MODE,
} from "../core/config";
import { kit, read, scoped, VERSION } from "../core/io";
import { run } from "../core/process";
import { managed } from "../core/transaction";
import { POLICY_VERSION } from "../orchestration/contracts";
import { validReceipt } from "../orchestration/receipts";
import {
  AGENT_HOOK_EVENTS,
  agentHooksInit,
  BLOCKING_HOOK_MODES,
  dispatchAgentHook,
  hasActiveWork,
  openCodePluginInit,
} from "../workflows/agent-hooks";
import { clients, desired } from "./clients";

/**
 * Adapter contract: what each client can do, as far as Backstage can honestly say.
 *
 * Every capability is `supported | unsupported | unknown` with a `source`:
 * `documented` (the client documents it and/or Backstage already implements the
 * integration), `observed` (seen at runtime by a check in this process) or
 * `unknown`. The static table never claims `observed`. Enforcement is `enforced`
 * only where Backstage installs a blocking hook; everything else is `advisory`
 * (cooperative instructions the agent may ignore).
 */

export const NOT_A_SANDBOX =
  "Managed instructions and agent hooks are not a sandbox: an unrestricted shell or a client without a blocking hook can bypass cooperative rules. Only installed blocking hooks are enforced; everything else is advisory.";

export type Support = "supported" | "unsupported" | "unknown";
export type CapabilitySource = "documented" | "observed" | "unknown";
export type Capability = {
  value: Support;
  source: CapabilitySource;
  note?: string;
};
export const CAPABILITY_FIELDS = [
  "skillInstallation",
  "mcpTransport",
  "lifecycleHooks",
  "permissionControls",
  "reviewerIsolation",
  "nativeToolDiscovery",
  "nativeCodeMode",
  "usageMetrics",
] as const;
export type CapabilityField = (typeof CAPABILITY_FIELDS)[number];
export type Enforcement = "enforced" | "advisory";
export type ClientCapabilities = {
  client: Client;
  exe: string;
  tier: "primary" | "secondary";
  capabilities: Record<CapabilityField, Capability>;
  /** Backstage can install a blocking lifecycle hook for this client. */
  enforceable: boolean;
  enforcement: Enforcement;
  enforcementNote: string;
};

/** Clients the plan tests first; the others keep their existing adapters. */
export const PRIMARY_CLIENTS: Client[] = ["claude", "codex", "antigravity"];
/** Clients for which Backstage installs lifecycle hooks (agent-hooks.ts). */
export const HOOK_CLIENTS: Client[] = ["claude", "opencode"];
/** Binary names probed for a client; the first one found wins. */
const EXES: Partial<Record<Client, string[]>> = {
  antigravity: ["agy", "antigravity"],
};
const MCP_STDIO: Client[] = [
  "claude",
  "codex",
  "antigravity",
  "copilot",
  "copilot-cli",
  "cursor",
  "windsurf",
  "opencode",
  "gemini",
  "zed",
  "cline",
  "continue",
  "kiro",
  "kilocode",
];

const documented = (note: string): Capability => ({
  value: "supported",
  source: "documented",
  note,
});
const unknown = (note?: string): Capability => ({
  value: "unknown",
  source: "unknown",
  ...(note ? { note } : {}),
});

function staticCapabilities(id: Client): Record<CapabilityField, Capability> {
  const a = clients[id];
  const caps = Object.fromEntries(
    CAPABILITY_FIELDS.map((f) => [f, unknown()]),
  ) as Record<CapabilityField, Capability>;
  caps.skillInstallation = ["claude", "codex", "antigravity"].includes(id)
    ? documented(
        `Client documents skills (${a.docs}); Backstage writes ${a.skills}/<name>/SKILL.md`,
      )
    : unknown(
        `Backstage writes ${a.skills}/<name>/SKILL.md; client discovery is not established here`,
      );
  caps.mcpTransport = MCP_STDIO.includes(id)
    ? documented(
        `stdio; Backstage registers backstage-local in ${a.mcpFile} (whether the client loads it is checked only in a client session)`,
      )
    : unknown(
        `Backstage writes ${a.mcpFile}; native MCP support for this client is not established here`,
      );
  caps.lifecycleHooks =
    id === "claude"
      ? documented(
          "Command hooks in .claude/settings.json (PreToolUse, PostToolUse, SessionStart, Stop) via backstage hooks agent-init",
        )
      : id === "opencode"
        ? documented(
            "Plugin hooks in .opencode/plugins/backstage.js via backstage hooks agent-init --client opencode",
          )
        : unknown("Backstage installs no lifecycle hooks for this client");
  if (id === "claude")
    caps.permissionControls = documented(
      "settings.json permissions (allow/ask/deny)",
    );
  if (id === "codex")
    caps.permissionControls = documented("approval policy and sandbox modes");
  if (id === "opencode")
    caps.permissionControls = documented(
      "permission configuration in opencode.json",
    );
  caps.reviewerIsolation =
    id === "claude"
      ? documented(
          "Subagents run in their own context window; Backstage renders .claude/agents/*.md. Fresh-context review is never marked verified without observation",
        )
      : id === "codex"
        ? unknown(
            "Backstage renders .codex/agents/*.toml; fresh-context isolation is not established",
          )
        : id === "copilot"
          ? unknown(
              "Backstage renders .github/agents/*.agent.md; fresh-context isolation is not established",
            )
          : unknown(
              "No supported isolation adapter; use cooperative review or an external isolation adapter",
            );
  if (id === "claude")
    caps.nativeToolDiscovery = documented(
      "MCP tool search defers tool schemas until needed",
    );
  if (id === "claude")
    caps.usageMetrics = documented(
      "OpenTelemetry usage metrics; Backstage does not ingest them",
    );
  return caps;
}

export type HookInstall = {
  client: Client;
  supported: boolean;
  installed: boolean;
  path?: string;
  mode?: string;
  events?: string[];
};

/** Reads (never writes) whether Backstage's hooks are installed for a client. */
export function hookInstall(root: string, id: Client): HookInstall {
  if (id === "claude") {
    const path = ".claude/settings.json";
    let raw: string | null = null;
    try {
      raw = read(root, path);
    } catch {}
    const events: string[] = [];
    let mode: string | undefined;
    try {
      const hooks = raw
        ? (JSON.parse(raw) as { hooks?: Record<string, unknown> }).hooks
        : undefined;
      for (const ev of AGENT_HOOK_EVENTS) {
        const groups =
          hooks && Array.isArray(hooks[ev]) ? (hooks[ev] as unknown[]) : [];
        for (const g of groups) {
          const inner = (g as { hooks?: unknown })?.hooks;
          for (const h of Array.isArray(inner) ? inner : []) {
            const cmd = (h as { command?: unknown })?.command;
            if (
              typeof cmd !== "string" ||
              !/(?:^|[\\/\s])backstage\s+hook-dispatch\b/.test(cmd)
            )
              continue;
            events.push(ev);
            mode ??= /--mode\s+'?([a-z-]+)/.exec(cmd)?.[1];
          }
        }
      }
    } catch {}
    return {
      client: id,
      supported: true,
      installed: events.includes("PreToolUse"),
      path,
      mode,
      events: [...new Set(events)],
    };
  }
  if (id === "opencode") {
    const path = ".opencode/plugins/backstage.js";
    let raw: string | null = null;
    try {
      raw = read(root, path);
    } catch {}
    const managedPlugin = !!raw && raw.includes("Managed by Backstage");
    return {
      client: id,
      supported: true,
      installed: managedPlugin,
      path,
      mode: managedPlugin
        ? /const MODE = "([a-z-]+)"/.exec(raw ?? "")?.[1]
        : undefined,
    };
  }
  return { client: id, supported: false, installed: false };
}

function hookMode(cfg: Config): AgentHookMode {
  return cfg.agentHooks?.mode ?? DEFAULT_HOOK_MODE;
}
/** Clients the configuration expects hooks for (explicit list, or hook-capable configured clients). */
function hooksExpected(cfg: Config, id: Client) {
  if (!HOOK_CLIENTS.includes(id) || !cfg.agentHooks) return false;
  return cfg.agentHooks.clients ? cfg.agentHooks.clients.includes(id) : true;
}

function enforcementFor(
  id: Client,
  install?: HookInstall,
): { enforcement: Enforcement; note: string } {
  if (!HOOK_CLIENTS.includes(id))
    return {
      enforcement: "advisory",
      note: "No Backstage hook for this client: managed instructions are cooperative only.",
    };
  if (!install)
    return {
      enforcement: "advisory",
      note: "Enforced only once Backstage hooks are installed with a blocking mode (see agents status).",
    };
  if (!install.installed)
    return {
      enforcement: "advisory",
      note: "Backstage hooks are not installed: instructions are cooperative only.",
    };
  if (install.mode && (BLOCKING_HOOK_MODES as string[]).includes(install.mode))
    return {
      enforcement: "enforced",
      note: `Blocking hook installed (${install.mode}); a shell outside the client can still bypass it.`,
    };
  return {
    enforcement: "advisory",
    note: `Hook installed in non-blocking mode (${install.mode ?? "unknown"}); only agent approval commands are blocked.`,
  };
}

/** Capability table for every client Backstage knows. With `root`, enforcement reflects installed hooks. */
export function agentsCapabilities(cfg: Config, root?: string) {
  return {
    schema: "backstage.agents-capabilities/v1" as const,
    note: NOT_A_SANDBOX,
    hookMode: hookMode(cfg),
    clients: ALL_CLIENTS.map(
      (id): ClientCapabilities & { configured: boolean } => {
        const e = enforcementFor(id, root ? hookInstall(root, id) : undefined);
        return {
          client: id,
          exe: clients[id].exe,
          tier: PRIMARY_CLIENTS.includes(id) ? "primary" : "secondary",
          configured: cfg.agents.includes(id),
          capabilities: staticCapabilities(id),
          enforceable: HOOK_CLIENTS.includes(id),
          enforcement: e.enforcement,
          enforcementNote: e.note,
        };
      },
    ),
  };
}

export type BinaryProbe = {
  exe: string;
  status: "installed" | "not installed" | "error";
  version?: string;
  detail?: string;
};

/** Bounded `--version` probe per binary (3 s each), cached per call. */
function probeBinaries(root: string, ids: Client[]) {
  const cache = new Map<string, BinaryProbe>();
  const out = new Map<Client, BinaryProbe>();
  for (const id of ids) {
    const names = EXES[id] ?? [clients[id].exe];
    let result: BinaryProbe | undefined;
    for (const exe of names) {
      let p = cache.get(exe);
      if (!p) {
        const r = run(exe, ["--version"], root, 3000);
        p =
          r.status === "unavailable"
            ? { exe, status: "not installed" }
            : r.status === "pass"
              ? {
                  exe,
                  status: "installed",
                  version: (r.out.trim().split("\n")[0] ?? "").slice(0, 120),
                }
              : {
                  exe,
                  status: "error",
                  detail: (r.error || `exit ${r.code}`).slice(0, 200),
                };
        cache.set(exe, p);
      }
      result = p;
      if (p.status !== "not installed") break;
    }
    out.set(id, result ?? { exe: clients[id].exe, status: "not installed" });
  }
  return out;
}

function safeRead(root: string, rel: string) {
  try {
    return read(root, rel);
  } catch {
    return null;
  }
}
/** Whether a client MCP config text contains the backstage-local server entry. */
export function mcpRegistered(text: string | null, id: Client) {
  if (text === null) return false;
  const a = clients[id];
  if (a.mcpFormat === "toml")
    return /^\s*\[mcp_servers\.(?:"backstage-local"|backstage-local)\]/m.test(
      text,
    );
  try {
    const bucket = (JSON.parse(text) as Record<string, unknown>)[
      a.serverKey ?? "mcpServers"
    ];
    return (
      !!bucket && typeof bucket === "object" && "backstage-local" in bucket
    );
  } catch {
    // JSONC or otherwise unparsable: fall back to a textual check.
    return /"backstage-local"\s*:/.test(text);
  }
}
function userMcpRegistered(id: Client, home: string): boolean | null {
  const rel = clients[id].userMcpRel;
  if (!rel) return null;
  const path = join(home, rel);
  try {
    if (!existsSync(path) || statSync(path).size > 4_000_000) return false;
    return mcpRegistered(readFileSync(path, "utf8"), id);
  } catch {
    return null;
  }
}

export type SkillEntry = { dir: string; name: string | null };
/** Lists `<skillsDir>/<name>/SKILL.md` entries and their frontmatter `name`. */
export function discoverSkills(root: string, id: Client): SkillEntry[] {
  const rel = clients[id].skills;
  let dir: string;
  try {
    dir = scoped(root, rel);
  } catch {
    return [];
  }
  if (!existsSync(dir)) return [];
  const out: SkillEntry[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const text = safeRead(root, `${rel}/${e.name}/SKILL.md`);
    if (text === null) continue;
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
    const name = /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(fm)?.[1] ?? null;
    out.push({ dir: e.name, name });
  }
  return out.sort((a, b) => a.dir.localeCompare(b.dir));
}

/** Read-only status of configured clients, binaries, managed files, MCP, skills and hooks. */
export function agentsStatus(
  root: string,
  cfg: Config,
  options: { home?: string } = {},
) {
  const home = options.home ?? homedir();
  const bins = probeBinaries(root, cfg.agents);
  const agentsMd = safeRead(root, "AGENTS.md");
  return {
    schema: "backstage.agents-status/v1" as const,
    platform: `${process.platform}-${process.arch}`,
    backstageVersion: VERSION,
    configured: cfg.agents,
    hookMode: hookMode(cfg),
    note: NOT_A_SANDBOX,
    agentsMd: {
      present: agentsMd !== null,
      managed: !!agentsMd?.includes("<!-- backstage:begin"),
    },
    clients: cfg.agents.map((id) => {
      const a = clients[id];
      const rules = safeRead(root, a.rules);
      const install = hookInstall(root, id);
      const e = enforcementFor(id, install);
      const skills = discoverSkills(root, id);
      return {
        client: id,
        binary: bins.get(id),
        rules: {
          path: a.rules,
          present: rules !== null,
          managed: !!rules && /backstage:begin/.test(rules),
        },
        mcp: {
          enabled: cfg.localMcp,
          path: a.mcpFile,
          registered: mcpRegistered(safeRead(root, a.mcpFile), id),
          userRegistered: userMcpRegistered(id, home),
        },
        skills: { path: a.skills, count: skills.length },
        hooks: {
          supported: install.supported,
          expected: hooksExpected(cfg, id),
          installed: install.installed,
          ...(install.path ? { path: install.path } : {}),
          ...(install.mode ? { mode: install.mode } : {}),
        },
        enforcement: e.enforcement,
        enforcementNote: e.note,
      };
    }),
  };
}

export type CheckStatus = "pass" | "fail" | "unavailable" | "advisory";
export type DoctorCheck = {
  id: string;
  client?: Client;
  status: CheckStatus;
  detail: string;
  fix?: string;
  source?: CapabilitySource;
};
/**
 * Stages of the MCP self-test: `available` (server process can be spawned), `connected`
 * (initialize handshake answered), `selected` (each client's config registers it),
 * `executed` (the fixture tool call returned without error) and `verified` (its
 * payload had the expected shape).
 */
export type McpStages = {
  available: boolean;
  connected: boolean;
  selected: Partial<Record<Client, boolean>>;
  executed: boolean;
  verified: boolean;
};

const FIXTURE_TOOL = "project_scan";

/** Spawns `backstage mcp serve` for the project and runs a bounded handshake + fixture call. */
export function mcpHandshake(root: string, timeoutMs = 20_000) {
  const script = join(kit, "src/cli.ts");
  const viaBun =
    /^bun(?:\.exe)?$/i.test(basename(process.execPath)) && existsSync(script);
  const cmd = viaBun
    ? [process.execPath, script, "mcp", "serve", "--project", root]
    : [process.execPath, "mcp", "serve", "--project", root];
  const requests = [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "backstage-doctor", version: VERSION },
      },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: FIXTURE_TOOL, arguments: {} },
    },
  ];
  const started = Date.now();
  const stages: Omit<McpStages, "selected"> = {
    available: false,
    connected: false,
    executed: false,
    verified: false,
  };
  let detail = "";
  let protocolVersion: string | undefined;
  let serverVersion: string | undefined;
  let tools = 0;
  try {
    const r = Bun.spawnSync(cmd, {
      cwd: root,
      stdin: new TextEncoder().encode(
        `${requests.map((q) => JSON.stringify(q)).join("\n")}\n`,
      ),
      stdout: "pipe",
      stderr: "pipe",
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      maxBuffer: 8_000_000,
      env: { ...process.env, BACKSTAGE_ALLOW_MCP_WRITES: "" },
    });
    stages.available = true;
    if (r.exitedDueToTimeout)
      detail = `MCP server did not finish within ${timeoutMs} ms`;
    const byId = new Map<number, Record<string, unknown>>();
    for (const line of (r.stdout?.toString() ?? "").split("\n")) {
      try {
        const msg = JSON.parse(line) as Record<string, unknown>;
        if (typeof msg.id === "number") byId.set(msg.id, msg);
      } catch {}
    }
    const init = byId.get(1)?.result as
      | {
          protocolVersion?: string;
          serverInfo?: { name?: string; version?: string };
        }
      | undefined;
    if (init?.serverInfo?.name === "backstage-local") {
      stages.connected = true;
      protocolVersion = init.protocolVersion;
      serverVersion = init.serverInfo.version;
    }
    const list =
      (byId.get(2)?.result as { tools?: { name: string }[] } | undefined)
        ?.tools ?? [];
    tools = list.length;
    const call = byId.get(3) as
      | {
          result?: {
            isError?: boolean;
            content?: { type: string; text: string }[];
          };
          error?: { message?: string };
        }
      | undefined;
    if (call?.result && !call.result.isError) {
      stages.executed = true;
      try {
        const payload = JSON.parse(call.result.content?.[0]?.text ?? "") as {
          boundaries?: unknown;
          truncated?: boolean;
        };
        stages.verified =
          list.some((t) => t.name === FIXTURE_TOOL) &&
          (Array.isArray(payload.boundaries) || payload.truncated === true);
      } catch {}
    }
    if (!detail)
      detail = !stages.connected
        ? `No initialize response (exit ${r.exitCode}): ${(r.stderr?.toString() ?? "").slice(0, 300)}`
        : !stages.executed
          ? `Fixture tool ${FIXTURE_TOOL} failed: ${call?.error?.message ?? "error result"}`
          : `initialize, tools/list (${tools} tools) and ${FIXTURE_TOOL} succeeded`;
  } catch (error) {
    detail = `Could not spawn the MCP server: ${(error as Error).message}`;
  }
  return {
    command: cmd.slice(viaBun ? 2 : 1).join(" "),
    ...stages,
    protocolVersion,
    serverVersion,
    tools,
    fixtureTool: FIXTURE_TOOL,
    durationMs: Date.now() - started,
    detail,
  };
}

/** Expected hook decision for the synthetic self-test payloads under a mode. */
function expectedDecision(
  mode: AgentHookMode,
  probe: "grep" | "edit",
  receipt: boolean,
  active: boolean,
) {
  if (mode === "deny") return probe === "grep" ? "deny" : "allow";
  if (mode === "consult-unlock") return receipt ? "allow" : "deny";
  const editOk = receipt || active;
  if (mode === "workflow-required")
    return probe === "grep" || editOk ? "allow" : "deny";
  if (mode === "strict")
    return (probe === "grep" ? receipt : editOk) ? "allow" : "deny";
  return "allow";
}

/** Checks that need no MCP process: managed-file drift, registration, hooks, binaries, lock. */
function driftChecks(
  root: string,
  cfg: Config,
  ids: Client[],
  bins: Map<Client, BinaryProbe>,
) {
  const checks: DoctorCheck[] = [];
  try {
    const plan = managed(root, () => desired(root, cfg), "sync", false);
    checks.push(
      plan.plan.length === 0
        ? {
            id: "managed-files",
            status: "pass",
            detail:
              "Managed instructions, skills and MCP entries match the configuration",
          }
        : {
            id: "managed-files",
            status: "fail",
            detail: `${plan.plan.length} managed file(s) differ: ${plan.plan
              .slice(0, 6)
              .map((p) => `${p.path} (${p.action})`)
              .join(", ")}${plan.plan.length > 6 ? ", …" : ""}`,
            fix: "Review with `backstage sync`, then run `backstage sync --apply`",
          },
    );
  } catch (error) {
    const message = (error as Error).message;
    checks.push({
      id: "managed-files",
      status: "fail",
      detail: message,
      fix: /Interrupted write/.test(message)
        ? "Run `backstage recover --apply`"
        : /Unmanaged MCP entry|Modified managed/.test(message)
          ? "Remove or reconcile the hand-edited backstage-local entry, then run `backstage sync --apply`"
          : "Fix the reported problem, then run `backstage sync`",
    });
  }
  const lock = safeRead(root, "backstage.lock");
  if (lock !== null) {
    let kitVersion: unknown;
    try {
      kitVersion = (JSON.parse(lock) as { kit?: unknown }).kit;
    } catch {}
    checks.push(
      kitVersion === VERSION
        ? {
            id: "kit-version",
            status: "pass",
            detail: `backstage.lock matches Backstage ${VERSION}`,
          }
        : {
            id: "kit-version",
            status: "advisory",
            detail: `backstage.lock was written by Backstage ${String(kitVersion)}; running ${VERSION}`,
            fix: "Run `backstage update --apply`",
          },
    );
  } else if (ids.length)
    checks.push({
      id: "kit-version",
      status: "advisory",
      detail: "No backstage.lock: managed files were never synced",
      fix: "Run `backstage sync --apply`",
    });
  for (const id of ids) {
    const a = clients[id];
    const bin = bins.get(id);
    checks.push(
      bin?.status === "installed"
        ? {
            id: "binary",
            client: id,
            status: "pass",
            detail: `${bin.exe} ${bin.version ?? ""}`.trim(),
            source: "observed",
          }
        : bin?.status === "error"
          ? {
              id: "binary",
              client: id,
              status: "advisory",
              detail: `${bin.exe} --version failed: ${bin.detail ?? ""}`,
              source: "observed",
            }
          : {
              id: "binary",
              client: id,
              status: "unavailable",
              detail: `${(EXES[id] ?? [a.exe]).join(" / ")} not installed on PATH (not a Backstage failure)`,
              fix: `Install the ${id} client, or remove ${id} from agents in backstage.yaml`,
            },
    );
    if (cfg.localMcp) {
      const ok = mcpRegistered(safeRead(root, a.mcpFile), id);
      checks.push(
        ok
          ? {
              id: "mcp-registration",
              client: id,
              status: "pass",
              detail: `backstage-local registered in ${a.mcpFile}`,
            }
          : {
              id: "mcp-registration",
              client: id,
              status: "fail",
              detail: `backstage-local is not registered in ${a.mcpFile}`,
              fix: "Run `backstage sync --apply`",
            },
      );
    } else
      checks.push({
        id: "mcp-registration",
        client: id,
        status: "advisory",
        detail: "localMcp is disabled in configuration",
      });
    const install = hookInstall(root, id);
    const mode = hookMode(cfg);
    if (!install.supported)
      checks.push({
        id: "hook-installed",
        client: id,
        status: "advisory",
        detail:
          "Backstage installs no hooks for this client: instructions are advisory",
      });
    else if (!hooksExpected(cfg, id))
      checks.push({
        id: "hook-installed",
        client: id,
        status: "advisory",
        detail: install.installed
          ? `Hook installed (${install.mode ?? "unknown mode"}) but agentHooks does not select this client`
          : "Hooks not configured: instructions are advisory",
      });
    else if (!install.installed || install.mode !== mode) {
      let approval = "DIGEST";
      try {
        approval = (
          id === "opencode"
            ? openCodePluginInit(root, cfg, { mode })
            : agentHooksInit(root, cfg, { mode })
        ).approval;
      } catch {}
      checks.push({
        id: "hook-installed",
        client: id,
        status: "fail",
        detail: install.installed
          ? `Installed hook mode ${install.mode ?? "unknown"} differs from configured ${mode}`
          : `agentHooks expects hooks for ${id} but ${install.path} has none`,
        fix: `Review \`backstage hooks agent-init${id === "opencode" ? " --client opencode" : ""} --mode ${mode}\`, then run it with \`--apply --approve ${approval}\``,
      });
    } else
      checks.push({
        id: "hook-installed",
        client: id,
        status: "pass",
        detail: `Hooks installed in ${install.path} (${install.mode})`,
        source: "observed",
      });
  }
  return checks;
}

/**
 * Real, bounded checks: MCP handshake + fixture call, skill discovery, hook self-test,
 * isolation capability (documented/unknown only) and version/path/config drift.
 * Only private savings accounting inside the spawned server may write (when an index exists).
 */
export function agentsDoctor(
  root: string,
  cfg: Config,
  options: { clients?: Client[]; timeoutMs?: number } = {},
) {
  const ids = options.clients ?? cfg.agents;
  const bins = probeBinaries(root, ids);
  const checks: DoctorCheck[] = [];
  const hs = mcpHandshake(root, options.timeoutMs);
  const selected: Partial<Record<Client, boolean>> = {};
  for (const id of ids)
    selected[id] =
      cfg.localMcp && mcpRegistered(safeRead(root, clients[id].mcpFile), id);
  checks.push({
    id: "mcp-handshake",
    status: hs.verified ? "pass" : hs.available ? "fail" : "unavailable",
    detail: hs.detail,
    ...(hs.verified
      ? { source: "observed" as const }
      : {
          fix: "Run `backstage mcp serve --project .` manually and check its stderr",
        }),
  });
  const portableSkills = [...new Set(cfg.skills)].filter(
    (s) => !cfg.disableSkills.includes(s),
  );
  for (const id of ids) {
    const found = discoverSkills(root, id);
    const missingName = found.filter((s) => !s.name);
    const missing = portableSkills.filter(
      (s) => !found.some((f) => f.dir === s),
    );
    checks.push(
      missingName.length || missing.length
        ? {
            id: "skill-discovery",
            client: id,
            status: "fail",
            detail: [
              missing.length ? `missing: ${missing.join(", ")}` : "",
              missingName.length
                ? `no frontmatter name: ${missingName.map((s) => s.dir).join(", ")}`
                : "",
            ]
              .filter(Boolean)
              .join("; "),
            fix: "Run `backstage sync --apply`",
          }
        : found.length
          ? {
              id: "skill-discovery",
              client: id,
              status: "pass",
              detail: `${found.length} SKILL.md file(s) with frontmatter names in ${clients[id].skills}`,
              source: "observed",
            }
          : {
              id: "skill-discovery",
              client: id,
              status: "advisory",
              detail: `No skills in ${clients[id].skills}`,
            },
    );
  }
  // Hook self-test: synthetic payloads under the configured mode, never a real tool call.
  const mode = hookMode(cfg);
  const session = `backstage-doctor-${randomBytes(4).toString("hex")}`;
  const receipt = validReceipt(root, cfg, session) !== null;
  const active = hasActiveWork(root);
  const probes = [
    {
      probe: "grep" as const,
      payload: {
        session_id: session,
        tool_name: "Grep",
        tool_input: { pattern: "backstage-doctor-probe" },
      },
    },
    {
      probe: "edit" as const,
      payload: {
        session_id: session,
        tool_name: "Edit",
        tool_input: { file_path: "backstage-doctor-probe.txt" },
      },
    },
  ];
  const outcomes: string[] = [];
  let hookOk = true;
  try {
    for (const p of probes) {
      const d = dispatchAgentHook(root, cfg, "PreToolUse", p.payload, mode);
      const want = expectedDecision(mode, p.probe, receipt, active);
      outcomes.push(
        `${p.payload.tool_name}: ${d.decision}${d.decision === want ? "" : ` (expected ${want})`}`,
      );
      if (d.decision !== want) hookOk = false;
    }
    const approve = dispatchAgentHook(
      root,
      cfg,
      "PreToolUse",
      {
        session_id: session,
        tool_name: "Bash",
        tool_input: { command: "backstage workflows approve probe" },
      },
      mode,
    );
    outcomes.push(`approval command: ${approve.decision}`);
    if (approve.decision !== "deny") hookOk = false;
    checks.push({
      id: "hook-self-test",
      status: hookOk ? "pass" : "fail",
      detail: `mode ${mode}${receipt ? " (valid receipt present)" : ""}: ${outcomes.join("; ")}. Exercises dispatch logic only; installation is checked per client.`,
      source: "observed",
    });
  } catch (error) {
    checks.push({
      id: "hook-self-test",
      status: "fail",
      detail: (error as Error).message,
      fix: "Fix agentHooks.mode in backstage.yaml",
    });
  }
  const caps = new Map(
    agentsCapabilities(cfg).clients.map((c) => [c.client, c]),
  );
  for (const id of ids) {
    const iso = caps.get(id)?.capabilities.reviewerIsolation;
    checks.push({
      id: "reviewer-isolation",
      client: id,
      status: iso?.value === "supported" ? "advisory" : "unavailable",
      detail: `${iso?.value ?? "unknown"} (${iso?.source ?? "unknown"}): ${iso?.note ?? "no note"}. Not verified by this check.`,
      source: iso?.source ?? "unknown",
    });
  }
  checks.push(...driftChecks(root, cfg, ids, bins));
  const summary = { pass: 0, fail: 0, unavailable: 0, advisory: 0 };
  for (const c of checks) summary[c.status]++;
  return {
    schema: "backstage.agents-doctor/v1" as const,
    platform: `${process.platform}-${process.arch}`,
    backstageVersion: VERSION,
    policyVersion: POLICY_VERSION,
    hookMode: mode,
    clients: ids,
    mcp: { ...hs, selected },
    checks,
    summary,
    status: summary.fail
      ? ("fail" as const)
      : summary.unavailable || summary.advisory
        ? ("partial" as const)
        : ("pass" as const),
    note: NOT_A_SANDBOX,
  };
}

/**
 * Doctor across clients with an overall status. `all` covers every configured client;
 * otherwise the configured primary clients (or every configured client when none is primary).
 * `partial` means nothing failed but some checks were unavailable or advisory.
 */
export function agentsVerify(
  root: string,
  cfg: Config,
  options: { all?: boolean; timeoutMs?: number } = {},
) {
  const primary = cfg.agents.filter((id) => PRIMARY_CLIENTS.includes(id));
  const ids = options.all || !primary.length ? cfg.agents : primary;
  const report = agentsDoctor(root, cfg, {
    clients: ids,
    timeoutMs: options.timeoutMs,
  });
  const perClient = Object.fromEntries(
    ids.map((id) => {
      const mine = report.checks.filter(
        (c) => c.client === id || c.client === undefined,
      );
      return [
        id,
        mine.some((c) => c.status === "fail")
          ? "fail"
          : mine.some((c) => c.status !== "pass")
            ? "partial"
            : "pass",
      ];
    }),
  ) as Record<Client, "pass" | "fail" | "partial">;
  return {
    ...report,
    scope: options.all ? ("all" as const) : ("primary" as const),
    perClient,
    overall: report.status,
  };
}

/**
 * Plan-only repair: maps drift to the existing reviewed commands that fix it. Never
 * writes; the listed commands keep their own preview/approval transactions.
 */
export function agentsRepairPlan(root: string, cfg: Config) {
  const bins = probeBinaries(root, cfg.agents);
  const failing = driftChecks(root, cfg, cfg.agents, bins).filter(
    (c) => c.status !== "pass" && c.fix,
  );
  const steps: {
    issue: string;
    client?: Client;
    command: string;
    approval: "none" | "required" | "manual";
  }[] = [];
  const seen = new Set<string>();
  for (const c of failing) {
    const command = c.fix as string;
    if (seen.has(command)) continue;
    seen.add(command);
    steps.push({
      issue: `${c.id}${c.client ? ` (${c.client})` : ""}: ${c.detail}`,
      ...(c.client ? { client: c.client } : {}),
      command,
      approval: /--approve/.test(command)
        ? "required"
        : /^Install|Remove|Fix/.test(command)
          ? "manual"
          : "none",
    });
  }
  return {
    schema: "backstage.agents-repair/v1" as const,
    status: "plan" as const,
    writes: false,
    steps,
    note: steps.length
      ? "Run the listed commands yourself; each keeps its own preview and approval."
      : "No drift found.",
  };
}
