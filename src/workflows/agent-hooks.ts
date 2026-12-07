import { existsSync } from "node:fs";
import {
  type AgentHookMode,
  type Config,
  DEFAULT_HOOK_MODE,
} from "../core/config";
import { atomic, digest, json, local, locked, read, scoped } from "../core/io";
import { smartContext } from "../intelligence/context";
import {
  impactAnalysis,
  readIndexSummary,
  rebuildIndex,
} from "../intelligence/graph";
import { queryMemories } from "../memory/store";
import { validReceipt } from "../orchestration/receipts";
import { listRuns } from "../orchestration/run";
import { checkArchitecture } from "../quality/architecture";
import { listTasks } from "./tasks";

export type AgentHookEvent =
  | "PreToolUse"
  | "PostToolUse"
  | "SessionStart"
  | "Stop";
export const AGENT_HOOK_EVENTS: AgentHookEvent[] = [
  "PreToolUse",
  "PostToolUse",
  "SessionStart",
  "Stop",
];
export const AGENT_HOOK_MODES: AgentHookMode[] = [
  "off",
  "enrich",
  "nudge",
  "consult-unlock",
  "workflow-required",
  "strict",
  "deny",
];
/** Modes whose PreToolUse decision can block tools other than human-approval commands. */
export const BLOCKING_HOOK_MODES: AgentHookMode[] = [
  "consult-unlock",
  "workflow-required",
  "strict",
  "deny",
];
/** Rejects any mode outside the AgentHookMode enum (from flags or configuration). */
export function assertHookMode(
  mode: unknown,
  source = "--mode",
): AgentHookMode {
  if (
    typeof mode !== "string" ||
    !(AGENT_HOOK_MODES as string[]).includes(mode)
  )
    throw Error(
      `Invalid ${source} '${String(mode)}'. Choose one of: ${AGENT_HOOK_MODES.join(", ")}`,
    );
  return mode as AgentHookMode;
}
/** Single-quotes a POSIX shell word unless it is made only of safe characters. */
export function shellQuote(word: string) {
  return /^[A-Za-z0-9_./=:@%+-]+$/.test(word)
    ? word
    : `'${word.replaceAll("'", `'"'"'`)}'`;
}

export interface HookPayload {
  session_id?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  source?: string;
}

export interface HookDecision {
  event: AgentHookEvent;
  mode: AgentHookMode;
  decision: "allow" | "deny";
  reason?: string;
  additionalContext?: string;
}

type ConsultState = {
  sessions: Record<string, string>;
};

const CONSULT_REL = "hook-consult.json";

function hasConsulted(root: string, sessionId: string): boolean {
  const state = local<ConsultState>(root, CONSULT_REL, { sessions: {} });
  return Boolean(state.sessions[sessionId]);
}

export function markConsulted(root: string, sessionId: string): void {
  try {
    if (!existsSync(scoped(root, ".backstage"))) return;
    const state = local<ConsultState>(root, CONSULT_REL, { sessions: {} });
    delete state.sessions[sessionId];
    state.sessions[sessionId] = new Date().toISOString();
    // Keep only the 40 most recent sessions.
    const entries = Object.entries(state.sessions).slice(-40);
    atomic(
      root,
      `.backstage/${CONSULT_REL}`,
      json({ sessions: Object.fromEntries(entries) }),
    );
  } catch {}
}

/** Backstage commands that count as consulting its code intelligence or router. */
const consultCommand =
  /(?:^|[\s;&|(])(?:(?:bunx?|npx)\s+(?:x\s+)?)?(?:\S*\/)?backstage\s+(?:context|search|impact|trace|map|contracts|memory|route|docs\s+search)\b/;
/** Approval must come from a human at their own terminal, never from an agent tool call. */
const approvalCommand =
  /\bbackstage\b[^\n;&|]*?\s(?:workflows|tasks)\s+approve\b/;
/**
 * Approval attempts hidden by quoting, escaping, variables or piping: after removing
 * quotes and backslashes, any command that mentions backstage (or expands a variable
 * or pipes into xargs) and contains an `approve` token is refused. Approvals are
 * given by a human in their own terminal, never through an agent tool call.
 */
function looksLikeApproval(command: string) {
  if (approvalCommand.test(command)) return true;
  const flat = command.replace(/\\(.)/g, "$1").replace(/['"]/g, "");
  if (!/\bapprove\b/i.test(flat)) return false;
  return /backstage|\$\{?[A-Za-z_]|\bxargs\b|\beval\b/i.test(flat);
}
/** Shell commands that are raw code discovery (gated in deny and consult-unlock modes). */
const rawShellDiscovery =
  /^\s*(?:sudo\s+)?(?:rg|grep|egrep|fgrep|ag|ack|find|fd|git\s+grep|cat|head|tail|less|more|sed\s+-n)\b/;

/** A shell segment that runs Backstage itself (always allowed: it has its own gates). */
const backstageSegment =
  /^(?:(?:bunx?|npx)\s+(?:x\s+)?)?(?:\S*\/)?backstage(?:\s|$)/;
/** Leading programs that change files, the repository, or installed dependencies. */
const mutatingHead =
  /^(?:rm|rmdir|mv|cp|mkdir|touch|chmod|chown|chgrp|ln|unlink|truncate|shred|dd|tee|patch|install|rsync)$/;
const mutatingGit =
  /^git\s+(?:(?:-C\s+\S+|-c\s+\S+|--git-dir(?:=|\s+)\S+|--work-tree(?:=|\s+)\S+|--no-pager|--bare|--literal-pathspecs)\s+)*(?:add|am|apply|checkout|cherry-pick|clean|commit|merge|mv|pull|push|rebase|reset|restore|revert|rm|stash|switch|tag|worktree|submodule|init|clone|fetch|gc|prune|update-ref|config)\b/;
const mutatingPackage =
  /^(?:npm|pnpm|yarn|bun|pip3?|uv|cargo|go|gem|composer|dotnet)\s+(?:i|ci|add|install|uninstall|remove|rm|update|upgrade|link|unlink|publish|get|mod\s+tidy)\b/;

/** Removes quoted strings so `->` or `>` inside literals is not read as a redirect. */
function unquote(command: string) {
  return command.replace(/'[^']*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
}
/**
 * Splits a shell command into simple-command segments with leading `sudo`, `env`
 * and variable assignments removed. Heuristic, not a shell parser.
 */
function shellSegments(command: string) {
  return unquote(command)
    .split(/&&|\|\||[;|\n]|\$\(|`/)
    .map((s) =>
      s
        .trim()
        .replace(/^\(+\s*/, "")
        .replace(/^(?:(?:sudo|env|command|exec|nohup|time)\s+)+/, "")
        .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "")
        .trim(),
    )
    .filter(Boolean);
}
/**
 * True when a shell command appears to modify files, the repository or installed
 * dependencies. Read-only commands (`git status/diff/log`, `ls`, `cat`, test runners)
 * and Backstage's own commands are not mutating. This is a cooperative heuristic:
 * an unrestricted shell can always bypass it (eval, scripts, interpreters).
 */
export function isMutatingShell(command: string) {
  const flat = unquote(command)
    .replace(/\d?>{1,2}\s*\/dev\/null/g, "")
    .replace(/&>\s*\/dev\/null/g, "")
    .replace(/\d?>&\d/g, "");
  if (/>/.test(flat.replace(/<<-?\s*\S+/g, ""))) return true;
  for (const seg of shellSegments(command)) {
    if (backstageSegment.test(seg)) continue;
    const head = seg.split(/\s+/)[0] ?? "";
    if (mutatingHead.test(head)) return true;
    if (/^(?:sed|perl)$/.test(head) && /\s-[a-zA-Z]*i/.test(seg)) return true;
    if (mutatingGit.test(seg) || mutatingPackage.test(seg)) return true;
    // find -delete / -exec rm, and formatters or fixers that rewrite files in place.
    if (
      head === "find" &&
      /\s-(?:delete|exec\s+(?:rm|mv|sed\s+-i))\b/.test(seg)
    )
      return true;
    if (
      /\s(?:--write|--fix|-w)\b/.test(seg) &&
      /^(?:npx|bunx|pnpm|yarn|prettier|eslint|biome|black|ruff|gofmt|rustfmt|dotnet)$/.test(
        head,
      )
    )
      return true;
  }
  return false;
}

/** Whether a planned/approved Backstage task or an active run exists. Never throws. */
export function hasActiveWork(root: string) {
  try {
    if (
      listTasks(root).some(
        (t) => t.stage === "planned" || t.stage === "approved",
      )
    )
      return true;
  } catch {}
  try {
    if (listRuns(root).some((r) => r?.status === "active")) return true;
  } catch {}
  return false;
}
function hasReceipt(root: string, cfg: Config, sessionId: string) {
  try {
    return validReceipt(root, cfg, sessionId) !== null;
  } catch {
    return false;
  }
}

const EDIT_TOOL =
  /^(?:Edit|Write|MultiEdit|NotebookEdit|edit|write|multiedit|patch|apply_patch)$/;
const DISCOVERY_TOOL = /^(?:Grep|Glob|Read|Search|grep|glob|read_file|list)$/i;

/**
 * PreToolUse policy for `workflow-required` and `strict`. Edits and mutating shell
 * commands need a valid consultation receipt, a planned/approved Backstage task, or an
 * active run. `strict` additionally gates raw discovery behind a receipt or a prior
 * consultation in this session. Backstage commands, `git status/diff/log` and other
 * read-only commands always stay available so recovery is never blocked. Receipts are
 * enforced here, at the hook boundary, and only for clients that run this hook.
 */
function workflowDecision(
  root: string,
  cfg: Config,
  mode: "workflow-required" | "strict",
  sessionId: string,
  toolName: string,
  command: string,
): HookDecision {
  const event: AgentHookEvent = "PreToolUse";
  const isMcp = toolName.startsWith("mcp__backstage");
  // Consultation is recorded first, but a consult chained with a mutation
  // (`backstage route … && rm …`) is still judged as a mutation below.
  if (isMcp || (command !== "" && consultCommand.test(command)))
    markConsulted(root, sessionId);
  if (isMcp) return { event, mode, decision: "allow" };
  const mutating =
    EDIT_TOOL.test(toolName) || (command !== "" && isMutatingShell(command));
  if (mutating) {
    if (hasReceipt(root, cfg, sessionId) || hasActiveWork(root))
      return { event, mode, decision: "allow" };
    return {
      event,
      mode,
      decision: "deny",
      reason: `Backstage ${mode} mode: edits and mutating shell commands need a consultation first. Run \`backstage route "<what you are about to do>" --apply\` to issue a task-scoped receipt (or start a Backstage task with \`backstage workflows start <name>\`), then retry. Read-only commands, git status/diff/log and backstage commands stay available.`,
    };
  }
  const discovery =
    DISCOVERY_TOOL.test(toolName) ||
    (command !== "" &&
      rawShellDiscovery.test(command) &&
      !consultCommand.test(command));
  if (
    mode === "strict" &&
    discovery &&
    !hasReceipt(root, cfg, sessionId) &&
    !hasConsulted(root, sessionId)
  )
    return {
      event,
      mode,
      decision: "deny",
      reason:
        'Backstage strict mode: consult Backstage before raw discovery. Run `backstage route "<request>" --apply`, `backstage context <query>`, or MCP `smart_context`, then retry.',
    };
  return { event, mode, decision: "allow" };
}

export function dispatchAgentHook(
  root: string,
  cfg: Config,
  event: AgentHookEvent,
  payload: HookPayload = {},
  modeOverride?: AgentHookMode,
): HookDecision {
  const mode: AgentHookMode =
    modeOverride !== undefined
      ? assertHookMode(modeOverride)
      : assertHookMode(
          cfg.agentHooks?.mode ?? DEFAULT_HOOK_MODE,
          "agentHooks.mode",
        );
  const sessionId = payload.session_id ?? "default";
  const toolName = payload.tool_name ?? "";
  const input = payload.tool_input ?? {};

  if (event === "PreToolUse") {
    const command =
      toolName === "Bash" && typeof input.command === "string"
        ? input.command
        : "";
    // Case-insensitive shell detection (OpenCode names its tool `bash`) is used for
    // the approval block and the newer modes; older modes keep their exact matching.
    const anyCommand =
      /^bash$/i.test(toolName) && typeof input.command === "string"
        ? input.command
        : "";
    if (anyCommand && looksLikeApproval(anyCommand))
      return {
        event,
        mode,
        decision: "deny",
        reason:
          "Backstage approvals must be given by a human in their own terminal. Ask the user to run `backstage workflows approve <id>` themselves.",
      };
    // `off`: no gating and no enrichment (the approval block above still applies).
    if (mode === "off") return { event, mode, decision: "allow" };
    if (mode === "workflow-required" || mode === "strict")
      return workflowDecision(root, cfg, mode, sessionId, toolName, anyCommand);
    const isBackstageTool =
      toolName.startsWith("mcp__backstage") ||
      (command !== "" && consultCommand.test(command));

    if (isBackstageTool) {
      markConsulted(root, sessionId);
      return { event, mode, decision: "allow" };
    }

    const isRawDiscovery =
      /^(Grep|Glob|Read|Search|grep|glob|read_file)$/i.test(toolName) ||
      (command !== "" && rawShellDiscovery.test(command));
    const isEdit = /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(toolName);

    if (mode === "consult-unlock" && (isRawDiscovery || isEdit)) {
      // A valid task-scoped consultation receipt also counts as consulting.
      if (!hasConsulted(root, sessionId) && !hasReceipt(root, cfg, sessionId))
        return {
          event,
          mode,
          decision: "deny",
          reason:
            "Consult Backstage once in this session (`backstage context <query>` or MCP `smart_context`) to unlock raw search, read, and edit tools.",
        };
      return { event, mode, decision: "allow" };
    }
    if (!isRawDiscovery) return { event, mode, decision: "allow" };

    const rawQuery = String(
      input.pattern ??
        input.query ??
        input.file_path ??
        input.path ??
        (command || ""),
    ).trim();

    if (mode === "deny" && rawQuery) {
      return {
        event,
        mode,
        decision: "deny",
        reason: `Use Backstage code intelligence first: run \`backstage context ${JSON.stringify(rawQuery.slice(0, 120))}\` or \`backstage search ${JSON.stringify(rawQuery.slice(0, 120))} --mode hybrid\`.`,
      };
    }

    if (mode === "nudge") {
      return {
        event,
        mode,
        decision: "allow",
        additionalContext:
          "Tip: Backstage SQLite hybrid search and `smart_context` assemble graded context with blast-radius and memories in fewer tokens.",
      };
    }

    // "enrich" (no longer the default): never block, attach concise graded context when indexed
    const summary = readIndexSummary(root);
    if (summary.indexed && rawQuery && !command) {
      const ctx = smartContext(root, rawQuery, { tokenBudget: 650 });
      const lines = [
        `Backstage enrichment for "${rawQuery}" (blast: ${ctx.blastRadius?.level ?? "low"}):`,
        ...ctx.focus
          .slice(0, 2)
          .map((f) => `- ${f.path}:${f.startLine} (${f.symbol ?? "file"})`),
        ...ctx.testTargets.slice(0, 3).map((t) => `- test target: ${t}`),
        ...ctx.memories
          .slice(0, 2)
          .map((m) => `- memory [${m.kind}]: ${m.title}`),
      ];
      return {
        event,
        mode,
        decision: "allow",
        additionalContext: lines.join("\n"),
      };
    }
    return { event, mode, decision: "allow" };
  }

  if (mode === "off") return { event, mode, decision: "allow" };

  if (event === "PostToolUse") {
    const editedPath = String(input.file_path ?? input.path ?? "").trim();
    const summary = readIndexSummary(root);
    const notes: string[] = [];
    if (summary.indexed && editedPath) {
      try {
        rebuildIndex(root, cfg, { full: false });
        const impact = impactAnalysis(root, editedPath);
        if (impact.testTargets.length > 0) {
          notes.push(
            `Suggested tests for ${editedPath}: ${impact.testTargets.slice(0, 5).join(", ")}`,
          );
        }
        if (
          impact.blastRadius.level === "high" ||
          impact.blastRadius.level === "critical"
        ) {
          notes.push(
            `High blast radius (${impact.blastRadius.score}/100, ${impact.blastRadius.affectedFiles} affected files).`,
          );
        }
      } catch {}
    }
    return {
      event,
      mode,
      decision: "allow",
      additionalContext: notes.length > 0 ? notes.join("\n") : undefined,
    };
  }

  if (event === "SessionStart") {
    const summary = readIndexSummary(root);
    const topMemories = queryMemories(root, { limit: 4 });
    const lines = [
      payload.source === "compact"
        ? "Backstage post-compaction recovery:"
        : "Backstage session context:",
      summary.indexed
        ? `- SQLite index ready: ${summary.files} files, ${summary.symbols} symbols, ${summary.contracts} contracts.`
        : "- Run `backstage index build --apply` to enable hybrid search and impact tracing.",
      ...topMemories.map(
        (m) =>
          `- [${m.kind}] ${m.title}${m.anchors.length ? ` (${m.anchors.join(", ")})` : ""}`,
      ),
    ];
    return {
      event,
      mode,
      decision: "allow",
      additionalContext: lines.join("\n"),
    };
  }

  // Stop hook: fast read-only architecture sanity summary
  const arch = checkArchitecture(root, cfg);
  if (arch.status === "fail") {
    return {
      event,
      mode,
      decision: "allow",
      additionalContext: `Backstage architecture check found ${arch.violations.length} violation(s): ${arch.violations
        .slice(0, 3)
        .map((v) => v.detail)
        .join("; ")}`,
    };
  }
  return { event, mode, decision: "allow" };
}

/** What a Claude Code command hook prints and how it exits for a decision. */
export type HookOutput = { stdout: string; stderr: string; exitCode: number };

/**
 * Translates a decision into Claude Code's hook contract. A deny exits 2 with the
 * reason on stderr, which blocks the tool call and shows the reason to the model on
 * every Claude Code version. Context is returned as `hookSpecificOutput.additionalContext`
 * (PreToolUse, PostToolUse, SessionStart); Stop has no context channel, so its note
 * becomes a `systemMessage` shown to the user. An allow never emits
 * `permissionDecision: "allow"`, because that would bypass the user's permission prompts.
 */
export function toClaudeHookOutput(decision: HookDecision): HookOutput {
  // PreToolUse denies use the documented permissionDecision so the model sees a
  // denial with its reason (exit 2 would surface it as a "hook error").
  if (decision.decision === "deny" && decision.event === "PreToolUse")
    return {
      stdout: `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason:
            decision.reason ?? "Blocked by Backstage agent hook",
        },
      })}\n`,
      stderr: "",
      exitCode: 0,
    };
  if (decision.decision === "deny")
    return {
      stdout: "",
      stderr: `${decision.reason ?? "Blocked by Backstage agent hook"}\n`,
      exitCode: 2,
    };
  if (!decision.additionalContext)
    return { stdout: "", stderr: "", exitCode: 0 };
  if (decision.event === "Stop")
    return {
      stdout: `${JSON.stringify({ systemMessage: decision.additionalContext })}\n`,
      stderr: "",
      exitCode: 0,
    };
  return {
    stdout: `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: decision.event,
        additionalContext: decision.additionalContext,
      },
    })}\n`,
    stderr: "",
    exitCode: 0,
  };
}

const SETTINGS_REL = ".claude/settings.json";
const JOURNAL_REL = ".backstage/agent-hooks/journal.json";
type HooksJournal = {
  version: 1;
  path: string;
  at: string;
  before: string | null;
  after: string;
};
/** Matches only hook entries Backstage wrote; anything else in a group is user-owned. */
function isBackstageHook(entry: unknown) {
  return (
    !!entry &&
    typeof entry === "object" &&
    typeof (entry as { command?: unknown }).command === "string" &&
    /^\s*(?:\S*[\\/])?backstage\s+hook-dispatch\b/.test(
      (entry as { command: string }).command,
    )
  );
}
/** Per-hook limit in seconds; Claude Code's default for command hooks is 600. */
export const HOOK_TIMEOUT_SECONDS = 30;
export const HOOK_MATCHERS: Record<AgentHookEvent, string> = {
  // Raw discovery, shell, and edit tools are gated; Backstage MCP calls record consultation.
  // Anchored: any character beyond letters, digits, `_`, `-`, `|` makes Claude Code
  // treat a matcher as an unanchored regex, so `Read` would also match
  // `ReadMcpResourceTool` and `Bash` would match `BashOutput`.
  PreToolUse:
    "^(?:Grep|Glob|Read|Bash|Edit|Write|MultiEdit|NotebookEdit|mcp__backstage-local__.*)$",
  PostToolUse: "Edit|Write|MultiEdit",
  SessionStart: "compact|startup",
  Stop: "",
};
export function hookCommand(event: AgentHookEvent, mode: AgentHookMode) {
  return [
    "backstage",
    "hook-dispatch",
    "--event",
    assertHookEvent(event),
    "--mode",
    assertHookMode(mode),
  ]
    .map(shellQuote)
    .join(" ");
}
export function assertHookEvent(event: unknown): AgentHookEvent {
  if (!(AGENT_HOOK_EVENTS as unknown[]).includes(event))
    throw Error(
      `Invalid hook event '${String(event)}'. Choose one of: ${AGENT_HOOK_EVENTS.join(", ")}`,
    );
  return event as AgentHookEvent;
}

function planSettings(raw: string | null, mode: AgentHookMode) {
  let existing: Record<string, unknown> = {};
  if (raw !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw Error(
        `${SETTINGS_REL} is not valid JSON. Fix it before installing hooks.`,
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw Error(`${SETTINGS_REL} must contain a JSON object.`);
    existing = parsed as Record<string, unknown>;
  }
  if (
    existing.hooks !== undefined &&
    (!existing.hooks ||
      typeof existing.hooks !== "object" ||
      Array.isArray(existing.hooks))
  )
    throw Error(`${SETTINGS_REL} has a non-object "hooks" entry.`);
  const hooks = { ...((existing.hooks as Record<string, unknown>) ?? {}) };
  const commands: Record<string, { matcher?: string; command: string }> = {};
  for (const ev of AGENT_HOOK_EVENTS) {
    const current = Array.isArray(hooks[ev]) ? (hooks[ev] as unknown[]) : [];
    const kept: unknown[] = [];
    for (const group of current) {
      const inner =
        group && typeof group === "object"
          ? (group as { hooks?: unknown }).hooks
          : undefined;
      if (!Array.isArray(inner) || !inner.some(isBackstageHook)) {
        kept.push(group);
        continue;
      }
      const rest = inner.filter((h) => !isBackstageHook(h));
      if (rest.length) kept.push({ ...(group as object), hooks: rest });
    }
    const matcher = HOOK_MATCHERS[ev];
    const command = hookCommand(ev, mode);
    kept.push({
      ...(matcher ? { matcher } : {}),
      hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_SECONDS }],
    });
    hooks[ev] = kept;
    commands[ev] = { ...(matcher ? { matcher } : {}), command };
  }
  return { next: json({ ...existing, hooks }), commands };
}

const OPENCODE_PLUGIN_REL = ".opencode/plugins/backstage.js";
const OPENCODE_JOURNAL_REL = ".backstage/agent-hooks/opencode-journal.json";

/**
 * Renders a zero-dependency fail-open OpenCode ESM plugin that bridges OpenCode
 * lifecycle hooks to `backstage hook-dispatch`. Bounded timeout + try/catch ensure
 * OpenCode never blocks or crashes if Backstage is unavailable.
 */
export function renderOpenCodePlugin(mode: AgentHookMode): string {
  const safeMode = assertHookMode(mode);
  return `// Managed by Backstage — fail-open OpenCode hook bridge
import { spawnSync } from "node:child_process";

const MODE = ${JSON.stringify(safeMode)};

function dispatch(event, payload) {
  try {
    const res = spawnSync(
      "backstage",
      ["hook-dispatch", "--event", event, "--mode", MODE],
      {
        input: JSON.stringify(payload ?? {}),
        encoding: "utf8",
        timeout: 1500,
      },
    );
    if (res.error || !res.stdout) return null;
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
}

export const BackstagePlugin = async () => ({
  "tool.execute.before": async (input, output) => {
    const decision = dispatch("PreToolUse", {
      session_id: input?.sessionID ?? "opencode",
      tool_name: input?.tool ?? "",
      tool_input: output?.args ?? {},
    });
    const hookOut = decision?.hookSpecificOutput;
    if (hookOut?.permissionDecision === "deny") {
      throw new Error(hookOut.permissionDecisionReason ?? "Blocked by Backstage");
    }
  },
  "tool.execute.after": async (input, output) => {
    dispatch("PostToolUse", {
      session_id: input?.sessionID ?? "opencode",
      tool_name: input?.tool ?? "",
      tool_input: output?.args ?? {},
    });
  },
  "experimental.session.compacting": async (input, output) => {
    const decision = dispatch("SessionStart", {
      session_id: input?.sessionID ?? "opencode",
      source: "compact",
    });
    const note = decision?.hookSpecificOutput?.additionalContext;
    if (note && Array.isArray(output?.context)) {
      output.context.push(note);
    }
  },
});

export default BackstagePlugin;
`;
}

export function openCodePluginInit(
  root: string,
  cfg: Config,
  options: { mode?: AgentHookMode; apply?: boolean; approve?: string } = {},
) {
  const mode: AgentHookMode =
    options.mode !== undefined
      ? assertHookMode(options.mode)
      : assertHookMode(
          cfg.agentHooks?.mode ?? DEFAULT_HOOK_MODE,
          "agentHooks.mode",
        );
  const compute = () => {
    const raw = read(root, OPENCODE_PLUGIN_REL);
    const next = renderOpenCodePlugin(mode);
    const approval = digest(
      json([
        OPENCODE_PLUGIN_REL,
        mode,
        raw === null ? null : digest(raw),
        digest(next),
      ]),
    );
    return { raw, next, approval };
  };
  let plan = compute();
  if (options.apply) {
    plan = locked(root, () => {
      const fresh = compute();
      if (options.approve !== fresh.approval) {
        throw Error(
          `Review OpenCode plugin plan and supply --approve ${fresh.approval}`,
        );
      }
      if (fresh.raw !== fresh.next) {
        const journal: HooksJournal = {
          version: 1,
          path: OPENCODE_PLUGIN_REL,
          at: new Date().toISOString(),
          before: fresh.raw,
          after: fresh.next,
        };
        atomic(root, OPENCODE_JOURNAL_REL, json(journal));
        atomic(root, OPENCODE_PLUGIN_REL, fresh.next);
      }
      return fresh;
    });
  }
  return {
    status: options.apply ? "applied" : "preview",
    client: "opencode" as const,
    path: OPENCODE_PLUGIN_REL,
    mode,
    action:
      plan.raw === null
        ? "create"
        : plan.raw === plan.next
          ? "unchanged"
          : "modify",
    applied: Boolean(options.apply),
    approval: plan.approval,
    rollback: "backstage hooks agent-rollback --client opencode",
  };
}

export function openCodePluginRollback(
  root: string,
  options: { apply?: boolean; approve?: string } = {},
) {
  const run = () => {
    const journal = local<HooksJournal | null>(
      root,
      "agent-hooks/opencode-journal.json",
      null,
    );
    if (
      !journal ||
      journal.version !== 1 ||
      journal.path !== OPENCODE_PLUGIN_REL
    ) {
      throw Error("No OpenCode plugin change is recorded to roll back.");
    }
    const current = read(root, OPENCODE_PLUGIN_REL);
    if (current !== journal.after) {
      throw Error(
        `${OPENCODE_PLUGIN_REL} changed after Backstage wrote it; restore it manually from ${OPENCODE_JOURNAL_REL}.`,
      );
    }
    const approval = digest(
      json([
        OPENCODE_PLUGIN_REL,
        "rollback",
        digest(journal.after),
        journal.before === null ? null : digest(journal.before),
      ]),
    );
    if (options.apply) {
      if (options.approve !== approval) {
        throw Error(
          `Review OpenCode plugin rollback and supply --approve ${approval}`,
        );
      }
      atomic(root, OPENCODE_PLUGIN_REL, journal.before);
      atomic(root, OPENCODE_JOURNAL_REL, null);
    }
    return {
      status: options.apply ? "applied" : "preview",
      client: "opencode" as const,
      path: OPENCODE_PLUGIN_REL,
      action: journal.before === null ? "remove" : "restore",
      applied: Boolean(options.apply),
      approval,
    };
  };
  return options.apply ? locked(root, run) : run();
}

/**
 * Generates and optionally merges Claude Code lifecycle hooks into `.claude/settings.json`.
 * Only Backstage's own `backstage hook-dispatch` entries are replaced; user hooks in the
 * same groups are kept. The write re-reads the file under the writer lock, refuses if it
 * changed since the reviewed plan, and journals the previous content under
 * `.backstage/agent-hooks/` so `backstage hooks agent-rollback` can restore it.
 */
export function agentHooksInit(
  root: string,
  cfg: Config,
  options: { mode?: AgentHookMode; apply?: boolean; approve?: string } = {},
) {
  const mode: AgentHookMode =
    options.mode !== undefined
      ? assertHookMode(options.mode)
      : assertHookMode(
          cfg.agentHooks?.mode ?? DEFAULT_HOOK_MODE,
          "agentHooks.mode",
        );
  const compute = () => {
    const raw = read(root, SETTINGS_REL);
    const { next, commands } = planSettings(raw, mode);
    const approval = digest(
      json([
        SETTINGS_REL,
        mode,
        raw === null ? null : digest(raw),
        digest(next),
      ]),
    );
    return { raw, next, commands, approval };
  };
  let plan = compute();
  if (options.apply) {
    plan = locked(root, () => {
      const fresh = compute();
      if (options.approve !== fresh.approval)
        throw Error(
          `Review agent hooks plan and supply --approve ${fresh.approval}`,
        );
      if (fresh.raw !== fresh.next) {
        const journal: HooksJournal = {
          version: 1,
          path: SETTINGS_REL,
          at: new Date().toISOString(),
          before: fresh.raw,
          after: fresh.next,
        };
        if (fresh.raw !== null)
          atomic(
            root,
            `.backstage/agent-hooks/backup-${digest(fresh.raw).slice(0, 16)}.json`,
            fresh.raw,
          );
        atomic(root, JOURNAL_REL, json(journal));
        atomic(root, SETTINGS_REL, fresh.next);
      }
      return fresh;
    });
  }
  return {
    status: options.apply ? "applied" : "preview",
    path: SETTINGS_REL,
    mode,
    events: AGENT_HOOK_EVENTS,
    hooks: plan.commands,
    action:
      plan.raw === null
        ? "create"
        : plan.raw === plan.next
          ? "unchanged"
          : "modify",
    applied: Boolean(options.apply),
    approval: plan.approval,
    rollback: "backstage hooks agent-rollback",
  };
}

/** Restores `.claude/settings.json` to its content before the last agent-init write. */
export function agentHooksRollback(
  root: string,
  options: { apply?: boolean; approve?: string } = {},
) {
  const run = () => {
    const journal = local<HooksJournal | null>(
      root,
      "agent-hooks/journal.json",
      null,
    );
    if (!journal || journal.version !== 1 || journal.path !== SETTINGS_REL)
      throw Error("No agent hooks change is recorded to roll back.");
    const current = read(root, SETTINGS_REL);
    if (current !== journal.after)
      throw Error(
        `${SETTINGS_REL} changed after Backstage wrote it; restore it manually from ${JOURNAL_REL}.`,
      );
    const approval = digest(
      json([
        SETTINGS_REL,
        "rollback",
        digest(journal.after),
        journal.before === null ? null : digest(journal.before),
      ]),
    );
    if (options.apply) {
      if (options.approve !== approval)
        throw Error(
          `Review agent hooks rollback and supply --approve ${approval}`,
        );
      atomic(root, SETTINGS_REL, journal.before);
      atomic(root, JOURNAL_REL, null);
    }
    return {
      status: options.apply ? "applied" : "preview",
      path: SETTINGS_REL,
      action: journal.before === null ? "remove" : "restore",
      applied: Boolean(options.apply),
      approval,
    };
  };
  return options.apply ? locked(root, run) : run();
}
