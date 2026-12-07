#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { desired, portable, probe, syncUserMcp } from "./agents/clients";
import { serve } from "./agents/mcp";
import { listPlugins, plugin } from "./agents/plugins";
import { auditAgentConfig } from "./cli/audit";
import {
  commandHelp,
  generateCompletions,
  suggest,
  TOP_COMMANDS,
} from "./cli/completions";
import {
  checkGitignore,
  detectClients,
  ensureGitignore,
  writeDiagnosticsBundle,
} from "./cli/diagnostics";
import { formatHuman } from "./cli/format";
import { confirmAtTerminal, type HumanConfirm } from "./cli/human";
import { confirmDigest, runInitWizard } from "./cli/interactive";
import { NOT_HANDLED, orchestrationCommand } from "./cli/orchestration";
import {
  accessibilityCriteria,
  accessibilityScan,
} from "./compliance/accessibility";
import { frameworkIds } from "./compliance/frameworks";
import {
  complianceEvidence,
  complianceInventory,
  complianceRuleIds,
  complianceScan,
  frameworkSummaries,
  inspectFramework,
  resolveFrameworks,
} from "./compliance/report";
import type { WcagBaseline } from "./compliance/wcag";
import {
  type Client,
  type Config,
  projectConfigForSave,
  settings,
  validateLock,
} from "./core/config";
import {
  atomic,
  digest,
  json,
  kit,
  locked,
  project,
  read,
  scoped,
  VERSION,
} from "./core/io";
import { executable, run } from "./core/process";
import { managed, recover } from "./core/transaction";
import { encodeBcx } from "./core/wire";
import {
  readDaemonStatus,
  startLocalDaemon,
  stopDaemon,
} from "./daemon/server";
import {
  type SuggestionFacts,
  suggestPresets,
  unresolvedPresets,
} from "./detection/presets";
import { frameworks, scan } from "./detection/scan";
import { docs } from "./docs/pipeline";
import {
  hygieneEvidence,
  hygienePlan,
  hygieneRules,
  hygieneScan,
  hygieneTools,
  resolveChecks,
} from "./hygiene/report";
import { hygieneRuleIds } from "./hygiene/rules";
import { smartContext } from "./intelligence/context";
import { checkContracts } from "./intelligence/contracts";
import {
  analyzeTaintPaths,
  auditConcurrencyAndSafety,
  queryDataflowBetween,
} from "./intelligence/dataflow";
import type { ContractKind } from "./intelligence/extract";
import { queryContracts } from "./intelligence/graph";
import {
  collectLspDiagnostics,
  enrichEdgesWithLsp,
  probeLspServers,
} from "./intelligence/lsp";
import { reviewChanges, verifyChange } from "./intelligence/review";
import {
  listSearchFeedback,
  recordSearchFeedback,
} from "./intelligence/semantic";
import { type ShadowEdit, simulateEdits } from "./intelligence/simulate";
import {
  assertMemoryKind,
  deleteMemory,
  listMemories,
  queryMemories,
  readNotebookEntries,
  storeMemory,
  writeNotebookEntry,
} from "./memory/store";
import { loadTest, performance } from "./performance/measure";
import { checkArchitecture } from "./quality/architecture";
import { changedFiles, quality } from "./quality/gates";
import { readmeFacts } from "./readme/facts";
import {
  readmeBadges,
  readmeEvidence,
  readmeIcons,
  readmeNew,
  readmeRules,
  readmeScan,
  readmeSync,
  readmeToc,
  resolveReadmeChecks,
} from "./readme/report";
import { readmeRuleIds } from "./readme/rules";
import {
  bins,
  catalog,
  checkUpdates,
  entry,
  inspect,
  npmTools,
  profileCatalog,
  selected,
  skillPresets,
} from "./registry/catalog";
import { bundlePlan, bundles, installTool, toolPath } from "./registry/install";
import { verifySkillsInstall } from "./registry/skills-cli";
import { readSavingsSummary } from "./savings/ledger";
import { type Engine, index, watchIndex } from "./search/index";
import { search } from "./search/query";
import { securityScan } from "./security/scan";
import {
  resolveSpecChecks,
  specArchive,
  specConfigErrors,
  specEvidence,
  specInit,
  specNew,
  specRecover,
  specRules,
  specScan,
  specStatus,
} from "./spec/report";
import { specRuleIds } from "./spec/rules";
import { startStudio, stopStudio, studioStatus } from "./studio/server";
import { adrCreate, adrList } from "./workflows/adr";
import {
  agentHooksInit,
  agentHooksRollback,
  assertHookEvent,
  assertHookMode,
  dispatchAgentHook,
  openCodePluginInit,
  openCodePluginRollback,
  toClaudeHookOutput,
} from "./workflows/agent-hooks";
import { ciInit } from "./workflows/ci";
import { hooksInit } from "./workflows/hooks";
import { signingEnabled, sshKeygen } from "./workflows/signing";
import {
  listTasks,
  planPreview,
  preview,
  servePreview,
  task,
  verifyApprovals,
  workflow,
  workflows,
} from "./workflows/tasks";

const help = `Backstage ${VERSION} · local engineering workflows

  backstage scan [--workspace DIR] | doctor [--fix] [--bundle] | status | validate
  backstage init [--interactive] [--agent auto|CLIENT,...] [--preset NAME] [--apply]
  backstage sync | update | rollback | uninstall [--apply]
  backstage recover --apply
  backstage configure [--agent auto|codex,claude,antigravity,copilot,copilot-cli,cursor,windsurf,opencode,gemini,zed,cline,continue,kiro,kilocode,aider,kimi] [--profile docs] [--preset NAME] [--apply]
  backstage config show|diff|validate
  backstage registry list|inspect <id>|check-updates [id]
  backstage plugins list | plugins plan|install <id> --agent CLIENT [--apply --approve DIGEST]
  backstage install [id] [--apply] [--approve DIGEST]
  backstage dependencies stage <id> --skill NAME --from CHECKOUT [--apply --approve DIGEST]
  backstage skills list|presets|inspect|enable|disable|update [name] [--preset NAME]
  backstage profiles list|detect|inspect|enable|disable [name]
  backstage workflows list|list-tasks|inspect|start|resume|status|show|note|approve|complete|cancel
  backstage workflows verify-approvals [--task ID]
  backstage route <request> [--explain] [--apply (issue a consultation receipt)] [--session ID] [--engine ID] [--execution micro|quick|standard|advanced|comprehensive] [--path FILE]
  backstage engines list|inspect <id>|validate
  backstage workflows plan|run <request> [--engine ID] [--execution P] [--simulate] [--task ID] [--apply] | explain <engine> | runs
  backstage workflows status|show|resume|cancel run-ID | advance run-ID --stage S [--artifact F] [--evidence F] [--outcome start|verified|failed|blocked] [--confirm-write]
  backstage review record run-ID --stage S --artifact F [--findings F.json] [--reviewer-profile P] [--provider X] [--session ID --isolation TEXT] | resolve run-ID <finding> --resolution R --note T | findings|gate run-ID
  backstage skills status|explain|doctor|verify [origin:skill] | skills plan-install <origin:skill> [--from CHECKOUT]
  backstage benchmark routing
  backstage agents status|capabilities|doctor|verify [--all]|repair
  backstage tools list [query] | describe NAME | health | execute NAME [--args JSON] [--permissions read:source,...]
  backstage codemode run --file pipeline.json [--permissions ...] | isolation
  backstage research plan|run <question> [--provider agent-reach|fixture --file F] [--domains a,b] [--authenticated] | sources | cache clear
  backstage simulation providers | plan|run --file request.json [--provider ID] | status|cancel|report <id> | compare <id> <id>
  backstage studio serve|status|stop [--port 0]   (read-only local pilot on 127.0.0.1)
  backstage tasks list|show|note [--stage planned|approved|complete|cancelled]
  backstage preview create|serve [--task ID|@latest] [--title TITLE] [--template form|dashboard|component|landing] [--port 0] [--apply]
  backstage index build|refresh|status|doctor|watch|enrich|prune|clear [--engine native|semantic|graph] [--once] [--rounds N] [--all]
  backstage search <query> [--mode text|hybrid|docs|regex|structural|semantic|graph] [--path src] [--workspace DIR] [--limit 20] [--format json|bcx]
  backstage context <query> [--budget 2400] [--format json|bcx]
  backstage contracts [check] [--kind http-route|env-var|graphql|grpc|orm-table|k8s-resource|queue-topic|websocket|webhook|feature-flag|config-key] [--query FILTER] [--verify]
  backstage trace <symbol> | impact <symbol> | map architecture
  backstage flow <from> <to> | taint [--path FILE] | concurrency [--path FILE] | diagnostics [--path FILE]
  backstage simulate --file PATH --content TEXT | --edits FILE
  backstage review [--base REF] | verify-change [--base REF] [--symbol NAME]
  backstage feedback record --query Q --symbol ID [--vote 1|-1] | feedback list
  backstage daemon start|status|stop [--host 127.0.0.1] [--port 0] [--watch] [--dry-run]
  backstage architecture check | audit-config | savings
  backstage memory list|query|store|delete [query|id] [--kind decision] [--title T] [--body B] [--anchor A]
  backstage notebook list|write <slug> [--kind decision] [--title T] [--body B] [--anchor A] [--apply --approve DIGEST]
  backstage docs validate|audit|index|search|export|diagram [input] [--format html|docx|pdf] [--limit 30]
  backstage quality plan|run|report [--workspace DIR] [--changed] [--history] [--approve DIGEST]
  backstage security scan [--workspace DIR] [--limit 200]
  backstage security authorize --file auth.json [--apply] | authorizations | assess plan|run [--authorization ID] [--target URL] [--approve DIGEST] | import FILE --format sarif|gitleaks | register
  backstage compliance frameworks|inspect <id>|scan|inventory|evidence [--framework gdpr,ccpa] [--workspace DIR] [--changed]
  backstage accessibility scan|criteria [--standard wcag20|wcag21|wcag22] [--workspace DIR] [--changed]
  backstage hygiene scan|plan|rules|tools|evidence [--check dead-code,dependencies,duplicates,migrations,debt] [--workspace DIR] [--changed]
  backstage spec status|validate|analyze|rules|init|new|archive|recover|evidence [change] [--capability CAP] [--strict] [--apply --approve DIGEST]
  backstage readme scan|facts|rules|badges|icons|toc|new|sync|evidence [path] [--check structure,accuracy,badges,media,links,content] [--workspace DIR] [--template minimal|standard|full] [--style flat-square] [--apply --approve DIGEST]
  backstage adr list | adr new <title> [--task ID|@latest] [--apply]
  backstage hooks init|agent-init|agent-rollback [--hook pre-commit,pre-push] [--mode off|enrich|nudge|consult-unlock|workflow-required|strict|deny] [--apply --approve DIGEST]
  backstage hook-dispatch --event PreToolUse|PostToolUse|SessionStart|Stop [--mode off|enrich|nudge|consult-unlock|workflow-required|strict|deny]
  backstage performance plan|baseline|compare|report [--scenario NAME] [--approve DIGEST]
  backstage benchmark list|run [--scenario NAME] | load-test plan|run|report [--scenario NAME]
  backstage completions bash|zsh|fish|pwsh
  backstage mcp serve [--project DIR]
  backstage ci init [--ref COMMIT_SHA] [--apply]

Working-tree mutations show a plan unless --apply is present.
Short flags: -p (--project), -a (--agent), -j (--json), -n (--dry-run), -v (--verbose), -h (--help), -V (--version).
Run 'backstage <command> --help' for command-specific details.`;

const stringOptions: Record<string, { type: "string"; short?: string }> = {
  project: { type: "string", short: "p" },
  agent: { type: "string", short: "a" },
  profile: { type: "string" },
  preset: { type: "string" },
  approve: { type: "string" },
  engine: { type: "string" },
  mode: { type: "string" },
  limit: { type: "string" },
  path: { type: "string" },
  workspace: { type: "string" },
  format: { type: "string" },
  scope: { type: "string" },
  criteria: { type: "string" },
  evidence: { type: "string" },
  skill: { type: "string" },
  from: { type: "string" },
  scenario: { type: "string" },
  task: { type: "string" },
  title: { type: "string" },
  template: { type: "string" },
  stage: { type: "string" },
  note: { type: "string" },
  port: { type: "string" },
  rounds: { type: "string" },
  debounce: { type: "string" },
  hook: { type: "string" },
  budget: { type: "string" },
  kind: { type: "string" },
  query: { type: "string" },
  body: { type: "string" },
  anchor: { type: "string" },
  importance: { type: "string" },
  event: { type: "string" },
  tool: { type: "string" },
  rate: { type: "string" },
  framework: { type: "string" },
  standard: { type: "string" },
  check: { type: "string" },
  capability: { type: "string" },
  ref: { type: "string" },
  style: { type: "string" },
  theme: { type: "string" },
  perline: { type: "string" },
  host: { type: "string" },
  base: { type: "string" },
  to: { type: "string" },
  file: { type: "string" },
  content: { type: "string" },
  edits: { type: "string" },
  symbol: { type: "string" },
  vote: { type: "string" },
  client: { type: "string" },
  execution: { type: "string" },
  outcome: { type: "string" },
  artifact: { type: "string" },
  findings: { type: "string" },
  "reviewer-profile": { type: "string" },
  provider: { type: "string" },
  session: { type: "string" },
  isolation: { type: "string" },
  "author-session": { type: "string" },
  resolution: { type: "string" },
  "idempotency-key": { type: "string" },
  domains: { type: "string" },
  authorization: { type: "string" },
  permissions: { type: "string" },
  runtime: { type: "string" },
  target: { type: "string" },
  args: { type: "string" },
};
const flagOptions: Record<string, { type: "boolean"; short?: string }> = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "V" },
  apply: { type: "boolean" },
  json: { type: "boolean", short: "j" },
  "dry-run": { type: "boolean", short: "n" },
  "non-interactive": { type: "boolean" },
  interactive: { type: "boolean" },
  verbose: { type: "boolean", short: "v" },
  all: { type: "boolean" },
  fix: { type: "boolean" },
  bundle: { type: "boolean" },
  changed: { type: "boolean" },
  history: { type: "boolean" },
  once: { type: "boolean" },
  strict: { type: "boolean" },
  watch: { type: "boolean" },
  verify: { type: "boolean" },
  explain: { type: "boolean" },
  simulate: { type: "boolean" },
  "confirm-write": { type: "boolean" },
  authenticated: { type: "boolean" },
  refresh: { type: "boolean" },
};
const cliOptions = {
  ...stringOptions,
  ...flagOptions,
};
function parseCliArgs(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: cliOptions,
  });
}
function parseIntOption(
  raw: string | undefined,
  name: string,
  min: number,
  max: number,
): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed))
    throw Error(
      `Invalid --${name} value '${raw}' (expected integer ${min}-${max})`,
    );
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < min || n > max)
    throw Error(
      `Invalid --${name} value '${raw}' (expected integer ${min}-${max})`,
    );
  return n;
}
const MCP_STREAM = Symbol("mcp-stream");

/** Flags every command accepts. */
const UNIVERSAL_FLAGS = [
  "project",
  "json",
  "format",
  "verbose",
  "help",
  "version",
  "dry-run",
  "non-interactive",
];
/** Accepted flags and positional arguments (after the subcommand) per command and subcommand. */
type Shape = { flags: string[]; args?: number };
const VARIADIC = Number.POSITIVE_INFINITY;
const SHAPES: Record<string, Record<string, Shape>> = {
  security: { scan: { flags: ["workspace", "path", "limit"] } },
  workflows: {
    list: { flags: [] },
    "list-tasks": { flags: ["stage"] },
    inspect: { flags: [], args: 1 },
    start: { flags: ["scope", "criteria", "mode", "workspace"], args: 1 },
    status: { flags: [], args: 1 },
    show: { flags: [], args: 1 },
    resume: { flags: [], args: 1 },
    note: { flags: ["note"], args: VARIADIC },
    approve: { flags: ["approve"], args: 1 },
    complete: { flags: ["evidence"], args: 1 },
    cancel: { flags: [], args: 1 },
    "verify-approvals": { flags: ["task"] },
  },
  tasks: {
    list: { flags: ["stage"] },
    show: { flags: [], args: 1 },
    note: { flags: ["note"], args: VARIADIC },
  },
  quality: {
    plan: { flags: ["workspace", "changed"] },
    run: { flags: ["workspace", "changed", "approve"] },
    report: { flags: ["history"] },
  },
  hooks: {
    init: { flags: ["hook", "apply", "approve"] },
    "agent-init": { flags: ["mode", "client", "apply", "approve"] },
    "agent-rollback": { flags: ["client", "apply", "approve"] },
  },
  "hook-dispatch": { "*": { flags: ["event", "mode", "tool", "query"] } },
  adr: {
    list: { flags: [] },
    new: { flags: ["task", "apply"], args: VARIADIC },
  },
  memory: {
    list: { flags: [] },
    query: { flags: ["query", "anchor", "limit"], args: 1 },
    store: {
      flags: ["kind", "title", "body", "anchor", "importance"],
      args: 1,
    },
    delete: { flags: [], args: 1 },
  },
  notebook: {
    list: { flags: [] },
    write: {
      flags: ["kind", "title", "body", "anchor", "apply", "approve"],
      args: 1,
    },
  },
  ci: { init: { flags: ["apply", "ref"] } },
  readme: {
    scan: { flags: ["workspace", "path", "changed", "limit", "check"] },
    facts: { flags: ["workspace", "path"] },
    rules: { flags: ["check"] },
    badges: { flags: ["workspace", "path", "style"] },
    icons: { flags: ["workspace", "path", "theme", "perline"] },
    toc: { flags: [], args: 1 },
    new: { flags: ["workspace", "path", "template", "style", "apply"] },
    sync: { flags: ["workspace", "path", "apply", "approve"], args: 1 },
    evidence: { flags: ["workspace", "path", "changed", "check"] },
  },
};
/**
 * Rejects flags a command does not use and positional arguments it would drop, so
 * `--scope harden auth` (unquoted) or `security scan --changed` fail instead of
 * silently doing something narrower than asked.
 */
function enforceShape(
  cmd: string,
  sub: string | undefined,
  positionals: string[],
  values: Record<string, unknown>,
) {
  const table = SHAPES[cmd];
  if (!table) return;
  const shape = table["*"] ?? (sub ? table[sub] : undefined);
  if (!shape) return;
  const label = table["*"] ? cmd : `${cmd} ${sub}`;
  const rest = positionals.slice(2);
  const allowed = shape.args ?? 0;
  if (rest.length > allowed) {
    const unexpected = rest.slice(allowed);
    throw Error(
      `Unexpected argument${unexpected.length > 1 ? "s" : ""} ${unexpected.map((a) => `'${a}'`).join(", ")} for '${label}'. Quote multi-word values, for example --scope 'harden auth'.`,
    );
  }
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === false) continue;
    if (UNIVERSAL_FLAGS.includes(key) || shape.flags.includes(key)) continue;
    throw Error(
      `Option --${key} is not supported by '${label}'.${shape.flags.length ? ` Supported: ${shape.flags.map((f) => `--${f}`).join(", ")}.` : ""}`,
    );
  }
}

export type MainIO = {
  /** Human confirmation for gated approvals (defaults to the controlling-terminal challenge). */
  confirmHuman?: HumanConfirm;
};

export async function main(argv: string[], io: MainIO = {}): Promise<unknown> {
  const { values, positionals } = parseCliArgs(argv);
  const v = (k: string) =>
    typeof values[k] === "string" ? String(values[k]) : undefined;
  const [cmd, sub, arg, ...extra] = positionals;
  if (values.version) return VERSION;
  if (cmd === "help") {
    if (sub) return commandHelp(sub) ?? help;
    return help;
  }
  if (values.help) {
    if (cmd) {
      const specific = commandHelp(cmd);
      if (specific) return specific;
    }
    return help;
  }
  if (!cmd) return help;
  if (
    ![
      "adr",
      "tasks",
      "workflows",
      "route",
      "review",
      "research",
      "simulation",
    ].includes(cmd) &&
    extra.length
  )
    throw Error("Too many positional arguments");
  enforceShape(cmd, sub, positionals, values as Record<string, unknown>);

  if (cmd === "completions") {
    if (!sub)
      throw Error("Specify a shell: backstage completions bash|zsh|fish|pwsh");
    const knownProfiles = [
      ...new Set([
        ...Object.keys(profileCatalog),
        ...Object.values(frameworks),
      ]),
    ].sort();
    return generateCompletions(sub, {
      skills: portable(),
      profiles: knownProfiles,
      registry: catalog.map((s) => s.id),
      frameworks: frameworkIds(),
    });
  }

  const root = project(resolve(v("project") ?? ".")),
    dry = !!values["dry-run"],
    apply = !!values.apply && !dry,
    verbose = !!values.verbose,
    canPrompt =
      !!process.stdin.isTTY && !values["non-interactive"] && !values.json;
  let approval = v("approve");
  const maybeConfirm = async (summary: string, digestValue?: string) => {
    if (approval || !digestValue || !canPrompt) return approval;
    return await confirmDigest(summary, digestValue, canPrompt);
  };

  const overrides: Partial<Config> = {};
  const agentArg = v("agent");
  if (agentArg !== undefined) {
    if (agentArg.trim() === "auto") {
      const det = detectClients(root);
      overrides.agents = det.detected.length ? det.detected : ["codex"];
    } else {
      const parsed = agentArg
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!parsed.length) throw Error("Supply at least one client in --agent");
      overrides.agents = parsed as Client[];
    }
  }
  const profileArg = v("profile");
  if (profileArg !== undefined) {
    const parsed = profileArg
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parsed.length) throw Error("Supply at least one profile in --profile");
    overrides.profiles = parsed;
  }
  const presetArg = v("preset");
  if (presetArg !== undefined) {
    const preset = skillPresets[presetArg];
    if (!preset) {
      const hint = suggest(presetArg, Object.keys(skillPresets));
      throw Error(
        `Unknown preset '${presetArg}'.${hint ? ` Did you mean: ${hint}?` : ""} Run backstage skills presets.`,
      );
    }
    overrides.skills = [...preset.skills];
  }

  const cfg = settings(root, overrides),
    engine = (v("engine") ?? "native") as Engine;
  const requireSub = () => {
    if (!sub) throw Error("Missing command argument");
    return sub;
  };
  const plan = (
    mode: "sync" | "uninstall" | "rollback",
    write = apply,
    tok = approval,
  ) => managed(root, () => desired(root, cfg), mode, write, tok);
  const effectiveProfiles = () =>
    [
      ...new Set([
        ...scan(root, cfg.exclude, cfg.spec, cfg.preview).profiles,
        ...cfg.profiles,
      ]),
    ].filter((p) => !cfg.disableProfiles.includes(p));
  const allKnownProfiles = () =>
    [
      ...new Set([
        ...Object.keys(profileCatalog),
        ...Object.values(frameworks),
        ...effectiveProfiles(),
      ]),
    ].sort();
  function saveConfig(next: Config, write: boolean) {
    const current = read(root, "backstage.yaml");
    const body = `${Bun.YAML.stringify(next, null, 2)}\n`;
    const before = current === null ? null : digest(current),
      after = digest(body);
    if (write && current !== body)
      locked(root, () => {
        if (read(root, "backstage.yaml") !== current)
          throw Error("Configuration changed. Retry.");
        if (current !== null)
          atomic(root, `.backstage/config-backup/${before}.yaml`, current);
        atomic(root, "backstage.yaml", body);
      });
    return {
      path: "backstage.yaml",
      changed: current !== body,
      before,
      after,
      settings: next,
      applied: write && current !== body,
    };
  }
  const orchestrated = orchestrationCommand({
    root,
    cfg,
    cmd,
    sub,
    positionals,
    v,
    flag: (k) => Boolean(values[k]),
    apply,
    dry,
    confirm: canPrompt ? (io.confirmHuman ?? confirmAtTerminal) : undefined,
    nonInteractive: !canPrompt,
  });
  if (orchestrated !== NOT_HANDLED) return orchestrated;
  switch (cmd) {
    case "mcp":
      if (sub === "serve") {
        serve(root);
        return MCP_STREAM;
      }
      break;
    case "studio": {
      if (sub === "status") return studioStatus(root);
      if (sub === "stop") return await stopStudio(root);
      if (sub === "serve") {
        const port =
          parseIntOption(v("port"), "port", 0, 65535) ??
          cfg.orchestration?.studio?.port ??
          0;
        const handle = startStudio(root, cfg, {
          port,
          host: v("host") ?? "127.0.0.1",
          persistState: !dry,
        });
        if (dry) {
          const info = { url: handle.url, port: handle.port, dryRun: true };
          handle.stop();
          return info;
        }
        console.log(
          values.json
            ? JSON.stringify({ url: handle.url, port: handle.port })
            : `Backstage Studio (read-only pilot) at ${handle.url}\nApprovals happen only in the terminal. Press Ctrl+C to stop.`,
        );
        await new Promise<void>((res) => {
          const stop = () => {
            handle.stop();
            res();
          };
          process.once("SIGINT", stop);
          process.once("SIGTERM", stop);
        });
        return MCP_STREAM;
      }
      throw Error("Usage: backstage studio serve|status|stop [--port N]");
    }
    case "ci":
      if (sub === "init")
        return ciInit(root, apply, {
          ref: v("ref"),
          verifyApprovals: signingEnabled(cfg),
          readmeGate: Boolean(cfg.readme?.gate),
        });
      break;
    case "hooks":
      if (sub === "init") {
        const hookList = v("hook")
          ?.split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const previewPlan = hooksInit(root, {
          hooks: hookList,
          apply: false,
        });
        if (apply && "approval" in previewPlan && previewPlan.approval) {
          approval = await maybeConfirm(
            `Install Git hooks (${previewPlan.hooks.map((h) => h.hook).join(", ")})`,
            previewPlan.approval,
          );
        }
        return hooksInit(root, {
          hooks: hookList,
          apply,
          approve: approval,
        });
      }
      if (sub === "agent-rollback") {
        const hookClient = v("client") ?? "claude";
        if (hookClient === "opencode") {
          const previewPlan = openCodePluginRollback(root);
          if (apply && !approval)
            approval = await maybeConfirm(
              `Restore ${previewPlan.path} to its content before backstage hooks agent-init`,
              previewPlan.approval,
            );
          return apply
            ? openCodePluginRollback(root, { apply, approve: approval })
            : previewPlan;
        }
        const previewPlan = agentHooksRollback(root);
        if (apply && !approval)
          approval = await maybeConfirm(
            `Restore ${previewPlan.path} to its content before backstage hooks agent-init`,
            previewPlan.approval,
          );
        return apply
          ? agentHooksRollback(root, { apply, approve: approval })
          : previewPlan;
      }
      if (sub === "agent-init") {
        const rawMode = v("mode");
        const hookMode =
          rawMode === undefined ? undefined : assertHookMode(rawMode);
        const hookClient = v("client") ?? "claude";
        if (hookClient === "opencode") {
          const previewPlan = openCodePluginInit(root, cfg, {
            mode: hookMode,
            apply: false,
          });
          if (apply && previewPlan.approval) {
            approval = await maybeConfirm(
              `Install OpenCode hook plugin (${previewPlan.mode}) into ${previewPlan.path}`,
              previewPlan.approval,
            );
          }
          return openCodePluginInit(root, cfg, {
            mode: hookMode,
            apply,
            approve: approval,
          });
        }
        const previewPlan = agentHooksInit(root, cfg, {
          mode: hookMode,
          apply: false,
        });
        if (apply && previewPlan.approval) {
          approval = await maybeConfirm(
            `Install agent lifecycle hooks (${previewPlan.mode}) into ${previewPlan.path}`,
            previewPlan.approval,
          );
        }
        return agentHooksInit(root, cfg, {
          mode: hookMode,
          apply,
          approve: approval,
        });
      }
      break;
    case "hook-dispatch": {
      const ev = assertHookEvent(v("event") ?? sub ?? "PreToolUse");
      const rawMode = v("mode");
      const hookMode =
        rawMode === undefined ? undefined : assertHookMode(rawMode);
      let payload: Record<string, unknown> = {};
      if (!process.stdin.isTTY) {
        try {
          const stdinText = (await Bun.stdin.text()).trim();
          if (stdinText)
            payload = JSON.parse(stdinText) as Record<string, unknown>;
        } catch {}
      }
      if (v("tool")) payload.tool_name = v("tool");
      if (v("query")) {
        payload.tool_input = {
          ...(typeof payload.tool_input === "object" && payload.tool_input
            ? (payload.tool_input as Record<string, unknown>)
            : {}),
          query: v("query"),
        };
      }
      const decision = dispatchAgentHook(root, cfg, ev, payload, hookMode);
      return { ...decision, hookOutput: toClaudeHookOutput(decision) };
    }
    case "context": {
      const q = requireSub();
      const budget = parseIntOption(v("budget"), "budget", 400, 16000) ?? 2400;
      return smartContext(root, q, { tokenBudget: budget });
    }
    case "contracts":
      if (sub === "check" || values.verify) {
        return checkContracts(root);
      }
      return queryContracts(root, {
        kind: v("kind") as ContractKind | undefined,
        query: v("query") ?? (sub === "list" ? arg : sub),
        limit: parseIntOption(v("limit"), "limit", 1, 500) ?? 100,
      });
    case "flow": {
      const fromSym = v("from") ?? sub;
      const toSym = v("to") ?? arg;
      if (!fromSym || !toSym) {
        throw Error("Supply <from> <to> or --from <sym> --to <sym>");
      }
      return queryDataflowBetween(root, fromSym, toSym);
    }
    case "taint":
      return analyzeTaintPaths(root, {
        file: v("path") ?? sub,
        limit: parseIntOption(v("limit"), "limit", 1, 200) ?? 50,
      });
    case "concurrency":
      return auditConcurrencyAndSafety(root, {
        file: v("path") ?? sub,
        limit: parseIntOption(v("limit"), "limit", 1, 200) ?? 100,
      });
    case "diagnostics": {
      const targetPath = v("path") ?? sub;
      if (sub === "servers") return probeLspServers(root);
      return await collectLspDiagnostics(
        root,
        cfg,
        targetPath ? [targetPath] : [],
      );
    }
    case "simulate": {
      let edits: ShadowEdit[] = [];
      const editsPath = v("edits");
      if (editsPath) {
        const raw = readFileSync(resolve(root, editsPath), "utf8");
        const parsedEdits = JSON.parse(raw);
        edits = Array.isArray(parsedEdits)
          ? (parsedEdits as ShadowEdit[])
          : Array.isArray(parsedEdits?.edits)
            ? (parsedEdits.edits as ShadowEdit[])
            : [];
      } else if (v("file") && v("content") !== undefined) {
        edits = [{ path: v("file") ?? "", content: v("content") ?? "" }];
      }
      if (edits.length === 0) {
        throw Error(
          "Supply --file <relPath> --content <text> or --edits <json-file>",
        );
      }
      return simulateEdits(root, edits, cfg);
    }
    case "review":
      return reviewChanges(root, {
        baseRef: v("base"),
        cfg,
      });
    case "verify-change": {
      const targetFile = v("path") ?? sub;
      return verifyChange(root, {
        baseRef: v("base"),
        files: targetFile ? [targetFile] : undefined,
        cfg,
      });
    }
    case "feedback": {
      if (sub === "list" || (!sub && !v("query"))) {
        return {
          entries: listSearchFeedback(root, v("query")),
        };
      }
      const q = v("query") ?? arg;
      const symId = v("symbol");
      if (!q || !symId) {
        throw Error("Supply --query <text> --symbol <symbolId> [--vote 1|-1]");
      }
      const voteRaw = Number(v("vote") ?? 1);
      return recordSearchFeedback(root, {
        query: q,
        target: symId,
        vote: voteRaw < 0 ? "unhelpful" : "helpful",
        note: v("note"),
      });
    }
    case "daemon": {
      if (sub === "status") return readDaemonStatus(root);
      if (sub === "stop") return stopDaemon(root);
      if (sub === "start") {
        const host = v("host") ?? "127.0.0.1";
        const port = parseIntOption(v("port"), "port", 0, 65535) ?? 0;
        const handle = startLocalDaemon(root, {
          host,
          port,
          watch: Boolean(values.watch),
          persistState: !dry,
        });
        if (dry) {
          const info = { ...handle.info, dryRun: true };
          await handle.stop();
          return info;
        }
        console.log(
          values.json
            ? JSON.stringify(handle.info)
            : `Backstage local daemon listening at ${handle.info.url} (MCP: ${handle.info.url}/mcp)\nPress Ctrl+C to stop.`,
        );
        await new Promise<void>((res) => {
          const shutdown = () => {
            void handle.stop().then(() => res());
          };
          process.once("SIGINT", shutdown);
          process.once("SIGTERM", shutdown);
        });
        return MCP_STREAM;
      }
      break;
    }
    case "architecture":
      if (sub === "check") return checkArchitecture(root, cfg);
      break;
    case "audit-config":
      return auditAgentConfig(root);
    case "savings": {
      const rate = v("rate") ? Number(v("rate")) : 3.0;
      if (!Number.isFinite(rate) || rate <= 0)
        throw Error("Invalid --rate (positive USD per million tokens)");
      return readSavingsSummary(root, rate);
    }
    case "memory":
      if (sub === "list") return listMemories(root);
      if (sub === "query")
        return queryMemories(root, {
          query: arg ?? v("query"),
          anchor: v("anchor"),
          limit: parseIntOption(v("limit"), "limit", 1, 100) ?? 12,
        });
      if (sub === "store") {
        const title = v("title");
        const body = v("body");
        if (!title || !body)
          throw Error("Supply --title and --body to store a memory");
        const anchors = v("anchor")
          ?.split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        return storeMemory(root, {
          id: arg,
          kind: assertMemoryKind(v("kind") ?? "decision"),
          title,
          body,
          anchors,
          importance: parseIntOption(v("importance"), "importance", 1, 5) ?? 3,
        });
      }
      if (sub === "delete" && arg)
        return { id: arg, deleted: deleteMemory(root, arg) };
      break;
    case "notebook":
      if (sub === "list") return readNotebookEntries(root);
      if (sub === "write" && arg) {
        const title = v("title");
        const body = v("body");
        if (!title || !body)
          throw Error("Supply --title and --body for notebook write");
        const anchors = v("anchor")
          ?.split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const kind = assertMemoryKind(v("kind") ?? "decision");
        const previewPlan = writeNotebookEntry(root, {
          slug: arg,
          kind,
          title,
          body,
          anchors,
          apply: false,
        });
        if (apply && previewPlan.approval) {
          approval = await maybeConfirm(
            `Write team notebook note ${previewPlan.path}`,
            previewPlan.approval,
          );
        }
        return writeNotebookEntry(root, {
          slug: arg,
          kind,
          title,
          body,
          anchors,
          apply,
          approve: approval,
        });
      }
      break;
    case "adr":
      if (sub === "list") return adrList(root);
      if (sub === "new") {
        const title = [arg, ...extra].filter(Boolean).join(" ").trim();
        if (!title)
          throw Error("Provide an ADR title: backstage adr new <title>");
        return adrCreate(root, title, { taskId: v("task"), apply });
      }
      break;
    case "security":
      if (sub === "scan")
        return securityScan(root, cfg, {
          workspace: v("workspace") ?? v("path"),
          limit: parseIntOption(v("limit"), "limit", 1, 10000) ?? 200,
        });
      break;
    case "compliance": {
      const scanOpts = {
        workspace: v("workspace") ?? v("path"),
        limit: parseIntOption(v("limit"), "limit", 1, 10000),
        changed: !!values.changed,
        frameworks: v("framework")?.split(","),
      };
      if (sub === "frameworks") return frameworkSummaries();
      if (sub === "inspect") {
        if (!arg) {
          const hint =
            "Supply a framework ID: backstage compliance inspect gdpr";
          throw Error(hint);
        }
        if (!frameworkIds().includes(arg)) {
          const hint = suggest(arg, frameworkIds());
          throw Error(
            `Unknown compliance framework '${arg}'.${hint ? ` Did you mean: ${hint}?` : ""} Run backstage compliance frameworks.`,
          );
        }
        return inspectFramework(arg);
      }
      if (sub === "scan") return complianceScan(root, cfg, scanOpts);
      if (sub === "inventory") return complianceInventory(root, cfg, scanOpts);
      if (sub === "evidence") {
        if (dry)
          return {
            action: "evidence",
            directory: ".backstage/compliance/",
            frameworks: resolveFrameworks(cfg, scanOpts.frameworks),
            dryRun: true,
          };
        return complianceEvidence(root, cfg, scanOpts);
      }
      break;
    }
    case "accessibility": {
      const standard = v("standard") as WcagBaseline | undefined;
      if (sub === "criteria") return accessibilityCriteria(standard);
      if (sub === "scan")
        return accessibilityScan(root, cfg, {
          workspace: v("workspace") ?? v("path"),
          limit: parseIntOption(v("limit"), "limit", 1, 10000),
          changed: !!values.changed,
          standard,
        });
      break;
    }
    case "hygiene": {
      const hygieneOpts = {
        workspace: v("workspace") ?? v("path"),
        limit: parseIntOption(v("limit"), "limit", 1, 10000),
        changed: !!values.changed,
        checks: v("check")?.split(","),
      };
      if (sub === "scan") return hygieneScan(root, cfg, hygieneOpts);
      if (sub === "plan") return hygienePlan(root, cfg, hygieneOpts);
      if (sub === "rules") return hygieneRules(v("check"));
      if (sub === "tools") return { tools: hygieneTools(root) };
      if (sub === "evidence") {
        if (dry)
          return {
            action: "evidence",
            directory: ".backstage/hygiene/",
            checks: resolveChecks(cfg, hygieneOpts.checks),
            dryRun: true,
          };
        return hygieneEvidence(root, cfg, hygieneOpts);
      }
      break;
    }
    case "spec": {
      const specOpts = {
        change: arg,
        strict: !!values.strict,
        limit: parseIntOption(v("limit"), "limit", 1, 10000),
        checks: v("check")?.split(","),
      };
      if (sub === "status") return specStatus(root, cfg, specOpts);
      if (sub === "validate")
        return specScan(root, cfg, { ...specOpts, checks: ["structure"] });
      if (sub === "analyze")
        return specScan(root, cfg, {
          ...specOpts,
          checks: specOpts.checks ?? ["consistency"],
        });
      if (sub === "rules") return specRules(v("check"));
      if (sub === "init") return specInit(root, cfg, { apply });
      if (sub === "recover") return specRecover(root, { apply }, cfg);
      if (sub === "new") {
        if (!arg)
          throw Error("Provide a change ID: backstage spec new add-export-csv");
        return specNew(root, cfg, arg, {
          capability: v("capability"),
          title: v("title"),
          apply,
        });
      }
      if (sub === "archive") {
        if (!arg)
          throw Error("Provide a change ID: backstage spec archive <change>");
        const preview = specArchive(root, cfg, arg);
        if (apply && preview.approval)
          approval = await maybeConfirm(
            `Archive spec change ${arg} into ${preview.destination}`,
            preview.approval,
          );
        return apply
          ? specArchive(root, cfg, arg, { apply, approve: approval })
          : preview;
      }
      if (sub === "evidence") {
        if (dry)
          return {
            action: "evidence",
            directory: ".backstage/spec/",
            checks: resolveSpecChecks(cfg, specOpts.checks),
            dryRun: true,
          };
        return specEvidence(root, cfg, specOpts);
      }
      break;
    }
    case "readme": {
      const workspace = v("workspace") ?? v("path");
      const readmeOpts = {
        workspace,
        limit: parseIntOption(v("limit"), "limit", 1, 10000),
        changed: !!values.changed,
        checks: v("check")?.split(","),
      };
      if (sub === "scan") return readmeScan(root, cfg, readmeOpts);
      if (sub === "facts") return readmeFacts(root, cfg, workspace);
      if (sub === "rules") return readmeRules(v("check"));
      if (sub === "badges")
        return readmeBadges(root, cfg, { workspace, style: v("style") });
      if (sub === "icons")
        return readmeIcons(root, cfg, {
          workspace,
          theme: v("theme"),
          perline: parseIntOption(v("perline"), "perline", 1, 50),
        });
      if (sub === "toc") return readmeToc(root, cfg, arg);
      if (sub === "new")
        return readmeNew(root, cfg, {
          workspace,
          style: v("template"),
          badgeStyle: v("style"),
          apply,
        });
      if (sub === "sync") {
        const preview = readmeSync(root, cfg, { path: arg, workspace });
        if (apply && preview.approval)
          approval = await maybeConfirm(
            `Update ${preview.pending} managed block(s) in ${preview.path}`,
            preview.approval,
          );
        return apply
          ? readmeSync(root, cfg, {
              path: arg,
              workspace,
              apply,
              approve: approval,
            })
          : preview;
      }
      if (sub === "evidence") {
        if (dry)
          return {
            action: "evidence",
            directory: ".backstage/readme/",
            checks: resolveReadmeChecks(cfg, readmeOpts.checks),
            dryRun: true,
          };
        return readmeEvidence(root, cfg, readmeOpts);
      }
      break;
    }
    case "scan": {
      const withPresets = <T extends SuggestionFacts>(r: T) => ({
        ...r,
        suggestedPresets: suggestPresets(
          r,
          cfg.skills,
          cfg.suggestions?.ignorePresets,
        ),
      });
      const facts = scan(root, cfg.exclude, cfg.spec, cfg.preview);
      const ws = v("workspace")?.replace(/\/+$/, "");
      let boundaries = facts.boundaries;
      if (ws && ws !== ".") {
        scoped(root, ws);
        boundaries = boundaries.filter(
          (b) => b.path === ws || b.path.startsWith(`${ws}/`),
        );
      }
      if (values.changed) {
        const dirty = changedFiles(root);
        boundaries = dirty.length
          ? boundaries.filter((b) =>
              b.path === "."
                ? dirty.some((f) => !f.includes("/") || boundaries.length === 1)
                : dirty.some((f) => f === b.path || f.startsWith(`${b.path}/`)),
            )
          : [];
        const profiles = [
          ...new Set(boundaries.flatMap((b) => b.profiles)),
        ].sort();
        return withPresets({
          ...facts,
          ...(ws && ws !== "." ? { workspace: ws } : {}),
          changed: true,
          changedFiles: dirty,
          boundaries,
          profiles,
        });
      }
      if (ws && ws !== ".") {
        const profiles = [
          ...new Set(boundaries.flatMap((b) => b.profiles)),
        ].sort();
        return withPresets({ ...facts, workspace: ws, boundaries, profiles });
      }
      return withPresets(facts);
    }
    case "doctor": {
      const coreTools = [
        { id: "bun", bin: "bun", version: Bun.version },
        {
          id: "git",
          bin: "git",
          version: run("git", ["--version"], root, 3000).out.trim() || null,
        },
        {
          id: "node",
          bin: "node",
          version: run("node", ["--version"], root, 3000).out.trim() || null,
        },
        {
          id: "npm",
          bin: "npm",
          version: run("npm", ["--version"], root, 3000).out.trim() || null,
        },
      ].map((t) => ({
        ...t,
        executable: t.id === "bun" ? process.execPath : executable(t.bin, root),
        status:
          t.id === "bun" || executable(t.bin, root) ? "pass" : "unavailable",
      }));
      const clientProbes = cfg.agents.map((id) => probe(root, id, cfg));
      const detected = detectClients(root);
      const gitignore = values.fix
        ? ensureGitignore(root, apply)
        : checkGitignore(root);
      const toolChecks = Object.entries(bins).map(([id, bin]) => {
        const found = toolPath(root, id);
        return {
          id,
          bin,
          executable: found,
          status: found ? "pass" : "unavailable",
          managedRecipe: npmTools.includes(id),
        };
      });
      const deps = selected(cfg, effectiveProfiles()).map((s) => ({
        id: s.id,
        status: inspect(root, s.id).availability,
      }));
      const remediation: string[] = [];
      const openPresets = unresolvedPresets(
        scan(root, cfg.exclude, cfg.spec, cfg.preview),
        cfg.skills,
        cfg.suggestions?.ignorePresets,
      );
      if (values.fix) {
        for (const p of openPresets) remediation.push(p.command);
        if (!gitignore.ignored && !apply)
          remediation.push(
            "Add .backstage/ to .gitignore with: backstage doctor --fix --apply",
          );
        for (const t of toolChecks) {
          if (t.status !== "pass" && t.managedRecipe)
            remediation.push(`backstage install ${t.id} --apply`);
        }
        for (const c of clientProbes) {
          if (c.cli !== "pass")
            remediation.push(
              `Install ${c.client} CLI (${c.exe}) — see ${c.docs}`,
            );
        }
        if (!executable("npm", root))
          remediation.push(
            "Install npm (via Node.js) if you plan to use isolated npm tool recipes",
          );
      }
      const payload = {
        platform: process.platform,
        bun: Bun.version,
        core: coreTools,
        clients: clientProbes,
        detectedClients: detected.detected,
        gitignore,
        configAudit: auditAgentConfig(root),
        tools: verbose
          ? toolChecks
          : toolChecks.filter((t) => t.status === "pass" || t.managedRecipe),
        dependencies: deps,
        unresolvedPresets: openPresets,
        ...(values.fix ? { remediation } : {}),
      };
      if (values.bundle) {
        const bundle = writeDiagnosticsBundle(root, payload, apply);
        return { ...payload, bundle };
      }
      return payload;
    }
    case "status":
      return {
        managed: plan("sync", false),
        dependencies: selected(cfg, effectiveProfiles()).map((s) => ({
          id: s.id,
          executable: toolPath(root, s.id),
          activation: "unverified",
        })),
        tasks: listTasks(root).map((t) => ({
          id: t.id,
          workflow: t.workflow,
          stage: t.stage,
          scope: t.scope,
        })),
      };
    case "validate": {
      const lockRaw = read(root, "backstage.lock");
      const lockCheck =
        lockRaw === null
          ? { valid: false, errors: ["backstage.lock is missing"] }
          : validateLock(lockRaw);
      if (lockRaw !== null && !lockCheck.valid)
        return {
          status: "fail",
          schema: 1,
          lock: { valid: false, errors: lockCheck.errors },
        };
      const pending = plan("sync", false);
      const ok = pending.plan.length === 0 && lockCheck.valid;
      return {
        status: ok ? "pass" : "fail",
        schema: 1,
        lock: { valid: lockCheck.valid, errors: lockCheck.errors },
        managed: pending,
      };
    }
    case "configure":
      return saveConfig(projectConfigForSave(root, overrides), apply);
    case "config":
      if (sub === "show") return cfg;
      if (sub === "validate") {
        const exists = read(root, "backstage.yaml") !== null;
        const errors: string[] = [];
        const availableSkills = portable();
        for (const s of [...cfg.skills, ...cfg.disableSkills])
          if (!availableSkills.includes(s))
            errors.push(`Unknown Backstage skill: ${s}`);
        for (const d of cfg.dependencies) {
          try {
            entry(d);
          } catch {
            errors.push(`Unknown registry dependency: ${d}`);
          }
        }
        const known = allKnownProfiles();
        for (const p of [...cfg.profiles, ...cfg.disableProfiles])
          if (!known.includes(p)) errors.push(`Unknown profile: ${p}`);
        const knownFrameworks = frameworkIds();
        for (const f of cfg.compliance?.frameworks ?? [])
          if (!knownFrameworks.includes(f))
            errors.push(`Unknown compliance framework: ${f}`);
        const knownRules = complianceRuleIds();
        for (const s of cfg.compliance?.suppressions ?? [])
          if (!knownRules.includes(s.rule))
            errors.push(`Unknown compliance suppression rule: ${s.rule}`);
        const hygieneRulesKnown = hygieneRuleIds();
        for (const s of cfg.hygiene?.suppressions ?? [])
          if (!hygieneRulesKnown.includes(s.rule))
            errors.push(`Unknown hygiene suppression rule: ${s.rule}`);
        const specRulesKnown = specRuleIds();
        errors.push(...specConfigErrors(cfg));
        for (const s of cfg.spec?.suppressions ?? [])
          if (!specRulesKnown.includes(s.rule))
            errors.push(`Unknown spec suppression rule: ${s.rule}`);
        const readmeRulesKnown = readmeRuleIds();
        for (const s of cfg.readme?.suppressions ?? [])
          if (!readmeRulesKnown.includes(s.rule))
            errors.push(`Unknown README suppression rule: ${s.rule}`);
        return {
          status: errors.length ? "fail" : "pass",
          exists,
          schema: 1,
          errors,
        };
      }
      if (sub === "diff") return plan("sync", false);
      break;
    case "init":
    case "sync":
    case "update": {
      if (cmd === "sync" && v("scope") === "user") {
        const prev = syncUserMcp(cfg.agents, { apply: false });
        if (apply && !approval) {
          approval = await maybeConfirm(
            `Sync user-scope MCP configs (${prev.entries.length} client(s))`,
            prev.approval,
          );
        }
        return syncUserMcp(cfg.agents, { apply, approve: approval });
      }
      let effectiveOverrides = overrides;
      let applyInit = apply;
      let fixGitignore = false;
      if (cmd === "init" && values.interactive) {
        const wiz = await runInitWizard(
          root,
          projectConfigForSave(root, overrides),
        );
        effectiveOverrides = {
          ...overrides,
          ...wiz.overrides,
        };
        applyInit = wiz.apply && !dry;
        fixGitignore = true;
      }
      const existingRaw = read(root, "backstage.yaml");
      const first = existingRaw === null;
      const hasOverrides = Object.keys(effectiveOverrides).length > 0;
      const shouldWriteConfig = cmd === "init" && (first || hasOverrides);
      const nextProjectCfg = shouldWriteConfig
        ? projectConfigForSave(root, effectiveOverrides)
        : null;
      const effectiveForRun =
        nextProjectCfg && cmd === "init"
          ? settings(root, effectiveOverrides)
          : cfg;
      let result: ReturnType<typeof managed>;
      let configResult: ReturnType<typeof saveConfig> | undefined;
      if (shouldWriteConfig && nextProjectCfg) {
        const nextBody = `${Bun.YAML.stringify(nextProjectCfg, null, 2)}\n`;
        const beforeHash = existingRaw === null ? null : digest(existingRaw);
        const afterHash = digest(nextBody);
        const changed = existingRaw !== nextBody;
        if (applyInit) {
          result = managed(
            root,
            () => desired(root, effectiveForRun),
            "sync",
            true,
            approval,
          );
          if (changed) {
            try {
              locked(root, () => {
                if (read(root, "backstage.yaml") !== existingRaw)
                  throw Error("Configuration changed. Retry.");
                if (existingRaw !== null)
                  atomic(
                    root,
                    `.backstage/config-backup/${beforeHash}.yaml`,
                    existingRaw,
                  );
                atomic(root, "backstage.yaml", nextBody);
              });
            } catch (err) {
              if (result.applied) {
                const rb = managed(
                  root,
                  () => desired(root, effectiveForRun),
                  "rollback",
                  false,
                );
                managed(
                  root,
                  () => desired(root, effectiveForRun),
                  "rollback",
                  true,
                  rb.approval,
                );
              }
              throw err;
            }
          }
          if (fixGitignore) ensureGitignore(root, true);
        } else {
          result = managed(
            root,
            () => desired(root, effectiveForRun),
            "sync",
            false,
            approval,
          );
        }
        configResult = {
          path: "backstage.yaml",
          changed,
          before: beforeHash,
          after: afterHash,
          settings: nextProjectCfg,
          applied: applyInit && changed,
        };
      } else {
        const prevLockRaw =
          cmd === "update" ? read(root, "backstage.lock") : null;
        const prevLock = prevLockRaw ? validateLock(prevLockRaw).data : null;
        result = plan("sync");
        if (cmd === "update") {
          return {
            ...result,
            kitFrom: prevLock?.kit ?? null,
            kitTo: VERSION,
            kitChanged: prevLock ? prevLock.kit !== VERSION : false,
          };
        }
      }
      if (cmd === "init" && !result.applied) {
        // Preview only: point at presets the detected stack calls for.
        const suggestedPresets = suggestPresets(
          scan(
            root,
            effectiveForRun.exclude,
            effectiveForRun.spec,
            effectiveForRun.preview,
          ),
          effectiveForRun.skills,
          effectiveForRun.suggestions?.ignorePresets,
        );
        return { ...result, config: configResult, suggestedPresets };
      }
      return { ...result, config: configResult };
    }
    case "rollback":
    case "uninstall": {
      if (apply && !approval) {
        const prev = plan(cmd, false);
        approval = await maybeConfirm(
          `Apply ${cmd} (${prev.plan.length} change(s))`,
          prev.approval,
        );
      }
      return plan(cmd, apply, approval);
    }
    case "recover": {
      if (!apply)
        return {
          journal: read(root, ".backstage/pending.json") !== null,
          specArchive: specRecover(root, {}, cfg),
          action: "recover interrupted writes",
        };
      const managedResult =
        read(root, ".backstage/pending.json") !== null
          ? recover(root)
          : { restored: 0 };
      return {
        ...managedResult,
        specArchive: specRecover(root, { apply }, cfg),
      };
    }
    case "install": {
      if (!sub) return plan("sync");
      if (apply && !approval) {
        const prev = installTool(root, sub, false);
        if ("approval" in prev && typeof prev.approval === "string") {
          approval = await maybeConfirm(
            `Install managed tool '${sub}'`,
            prev.approval,
          );
        }
      }
      return installTool(root, sub, apply, approval);
    }
    case "plugins":
      if (sub === "list") return listPlugins();
      if (
        !arg ||
        !["plan", "install"].includes(sub ?? "") ||
        cfg.agents.length !== 1
      )
        throw Error(
          "Use plugins list, or choose one --agent and plugins plan|install <id>",
        );
      return plugin(
        root,
        arg,
        cfg.agents[0],
        apply && sub === "install",
        approval,
      );
    case "registry":
      if (sub === "list")
        return catalog.map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.kind,
          revision: s.revision,
        }));
      if (sub === "inspect" && arg) return inspect(root, arg);
      if (sub === "check-updates") return checkUpdates(root, arg);
      break;
    case "dependencies":
      if (sub === "stage" && arg && v("from") && v("skill")) {
        const { bundle, approval: token } = bundlePlan(
          root,
          arg,
          v("skill") ?? "",
          project(resolve(v("from") ?? ".")),
        );
        if (apply) {
          approval = await maybeConfirm(
            `Stage upstream skill '${bundle.name}' from ${arg}`,
            token,
          );
          if (approval !== token)
            throw Error(`Review bundle and supply --approve ${token}`);
          verifySkillsInstall(root, bundle);
          locked(root, () => {
            const list = bundles(root).filter(
              (b) => !(b.name === bundle.name && b.id === bundle.id),
            );
            if (list.some((b) => b.name === bundle.name))
              throw Error("Duplicate upstream skill name");
            atomic(root, ".backstage/bundles.json", json([...list, bundle]));
          });
        }
        return {
          source: arg,
          revision: bundle.revision,
          skill: bundle.name,
          files: Object.keys(bundle.files),
          approval: token,
          applied: apply,
          next: "Include source ID in backstage.yaml dependencies and sync --apply",
        };
      }
      break;
    case "skills":
    case "profiles": {
      const isSkill = cmd === "skills";
      const names = isSkill ? portable() : allKnownProfiles();
      if (sub === "list") return names;
      if (sub === "presets" && isSkill) return skillPresets;
      if (sub === "detect" && !isSkill)
        return scan(root, cfg.exclude, cfg.spec, cfg.preview);
      if (sub === "update" && isSkill) return plan("sync");
      if (isSkill && sub === "enable" && presetArg) {
        const preset = skillPresets[presetArg];
        const baseCfg = projectConfigForSave(root);
        const merged = [...new Set([...baseCfg.skills, ...preset.skills])];
        const next: Config = {
          ...baseCfg,
          skills: merged,
          disableSkills: baseCfg.disableSkills.filter(
            (s) => !preset.skills.includes(s),
          ),
        };
        return {
          preset: presetArg,
          skills: preset.skills,
          ...saveConfig(next, apply),
        };
      }
      if (!arg || !names.includes(arg)) {
        const hint = arg ? suggest(arg, names) : null;
        throw Error(
          `Unknown ${cmd} name${arg ? ` '${arg}'` : ""}.${hint ? ` Did you mean: ${hint}?` : ""} See ${cmd} list.`,
        );
      }
      if (sub === "inspect")
        return isSkill
          ? readFileSync(join(kit, "skills", arg, "SKILL.md"), "utf8")
          : {
              id: arg,
              description: profileCatalog[arg]?.description,
              dependencies: selected(cfg, [arg]).map((s) => s.id),
            };
      if (sub === "enable" || sub === "disable") {
        const baseCfg = projectConfigForSave(root);
        const key = isSkill ? "skills" : "profiles",
          off = isSkill ? "disableSkills" : "disableProfiles";
        const next: Config = {
          ...baseCfg,
          [key]: baseCfg[key].filter((p) => p !== arg),
          [off]: baseCfg[off].filter((p) => p !== arg),
        };
        next[sub === "enable" ? key : off].push(arg);
        return saveConfig(next, apply);
      }
      break;
    }
    case "tasks":
      if (sub === "list") return listTasks(root, v("stage"));
      if (sub === "show")
        return task(root, cfg, "show", { id: arg ?? "@latest" });
      if (sub === "note") {
        const noteText = v("note") ?? extra.join(" ").trim();
        return task(root, cfg, "note", {
          id: arg,
          note: noteText,
          dryRun: dry,
        });
      }
      break;
    case "workflows":
      if (sub === "list") return workflows;
      if (sub === "list-tasks") return listTasks(root, v("stage"));
      if (sub === "verify-approvals")
        return verifyApprovals(root, cfg, { task: v("task") });
      if (sub === "inspect") {
        const w = workflow(arg ?? "task");
        return readFileSync(join(kit, "skills", w.id, "SKILL.md"), "utf8");
      }
      if (sub === "approve") {
        // Gated approvals need a human: never stdin, never --non-interactive, never
        // under an AI client's environment. The human types a phrase containing a
        // one-time code shown only on the controlling terminal.
        const current = task(root, cfg, "status", { id: arg }) as {
          id: string;
          mode: string;
          scope?: string;
          reviewDigest?: string;
        };
        if (!["design", "architecture", "critical"].includes(current.mode))
          return task(root, cfg, "approve", {
            id: arg,
            approve: approval,
            dryRun: dry,
          });
        if (!current.reviewDigest)
          throw Error(
            "Nothing to review yet (create the design preview first); run backstage workflows status",
          );
        if (approval && approval !== current.reviewDigest)
          throw Error(
            `--approve does not match the current review digest ${current.reviewDigest}; the task's tree or preview changed. Review it again.`,
          );
        if (dry)
          return {
            ...current,
            dryRun: true,
            next: "Run without --dry-run in your own terminal to approve",
          };
        if (values["non-interactive"] || values.json)
          throw Error(
            `Approving a ${current.mode} task needs a human at the controlling terminal; --non-interactive and --json cannot approve it.`,
          );
        // With signed approvals on, fail before prompting when ssh-keygen is missing.
        if (signingEnabled(cfg)) sshKeygen(root);
        const confirm = io.confirmHuman ?? confirmAtTerminal;
        if (
          !confirm(
            `Approve ${current.mode} task '${current.scope ?? current.id}' (${current.id})`,
            current.reviewDigest,
          )
        )
          throw Error("Approval was not confirmed at the terminal");
        return task(root, cfg, "approve", {
          id: current.id,
          approve: current.reviewDigest,
          interactive: true,
        });
      }
      return task(root, cfg, requireSub(), {
        id: arg,
        name: arg,
        scope: v("scope"),
        criteria: v("criteria"),
        mode: v("mode"),
        evidence: v("evidence"),
        workspace: v("workspace"),
        note:
          v("note") ?? (sub === "note" ? extra.join(" ").trim() : undefined),
        dryRun: dry,
      });
    case "preview":
      if (sub === "create") {
        const opts = {
          taskId: v("task"),
          title: v("title"),
          template: v("template"),
        };
        if (!apply)
          return {
            ...planPreview(root, cfg, opts),
            applied: false,
            next: "Run again with --apply to create the preview files",
          };
        return preview(root, cfg, opts);
      }
      if (sub === "serve") {
        const port = parseIntOption(v("port"), "port", 0, 65535) ?? 0;
        const srv = servePreview(root, cfg, { taskId: v("task"), port });
        if (dry) {
          const info = {
            url: srv.url,
            port: srv.port,
            directory: srv.directory,
            dryRun: true,
          };
          srv.stop();
          return info;
        }
        console.log(
          values.json
            ? JSON.stringify({
                url: srv.url,
                port: srv.port,
                directory: srv.directory,
              })
            : `Preview server listening at ${srv.url} (${srv.directory})\nPress Ctrl+C to stop.`,
        );
        await new Promise<void>((res) => {
          const stop = () => {
            srv.stop();
            res();
          };
          process.once("SIGINT", stop);
          process.once("SIGTERM", stop);
        });
        return MCP_STREAM;
      }
      break;
    case "index":
      if (sub === "enrich") {
        return await enrichEdgesWithLsp(root, cfg, {
          force: Boolean(values.all),
        });
      }
      if (sub === "watch") {
        const debounceMs =
          parseIntOption(v("debounce"), "debounce", 50, 60000) ?? 400;
        const maxRounds = parseIntOption(v("rounds"), "rounds", 1, 100000);
        const once = !!values.once;
        if (dry)
          return {
            engine,
            mode: once ? "once" : "watch",
            debounceMs,
            maxRounds: maxRounds ?? null,
            dryRun: true,
          };
        return await watchIndex(root, cfg, engine, {
          debounceMs,
          maxRounds,
          once,
        });
      }
      if (apply && !approval && (sub === "clear" || sub === "prune")) {
        const prev = index(
          root,
          cfg,
          sub,
          engine,
          false,
          undefined,
          !!values.all,
        );
        if ("approval" in prev && typeof prev.approval === "string") {
          approval = await maybeConfirm(
            `Index ${sub} (${engine})`,
            prev.approval,
          );
        }
      }
      return index(
        root,
        cfg,
        requireSub(),
        engine,
        sub === "clear" || sub === "prune" ? apply : !dry,
        approval,
        !!values.all,
      );
    case "search":
    case "trace":
    case "impact":
    case "map": {
      if (cmd === "map" && sub !== "architecture")
        throw Error("Use map architecture");
      const scopePath = v("path") ?? v("workspace");
      const result = search(
        root,
        cfg,
        requireSub(),
        cmd === "search" ? v("mode") : "graph",
        parseIntOption(v("limit"), "limit", 1, 200) ?? 20,
        scopePath,
        cmd,
      );
      if (cmd === "map" && "hits" in result)
        return {
          ...result,
          boundaries: scan(root, cfg.exclude, cfg.spec, cfg.preview).boundaries,
        };
      return result;
    }
    case "docs":
      return dry && ["index", "export", "diagram"].includes(sub ?? "")
        ? { action: sub, input: arg, dryRun: true }
        : docs(
            root,
            cfg,
            requireSub(),
            arg,
            v("format"),
            parseIntOption(v("limit"), "limit", 1, 200) ?? 30,
          );
    case "quality": {
      const qOpts = {
        workspace: v("workspace"),
        changed: !!values.changed,
        history: !!values.history,
      };
      const action = dry && sub === "run" ? "plan" : requireSub();
      if (action === "run" && !approval && canPrompt) {
        const planned = quality(root, cfg, "plan", undefined, qOpts) as {
          commands?: string[][];
          approval?: string;
        };
        if (planned.commands?.length && planned.approval) {
          approval = await maybeConfirm(
            `Run ${planned.commands.length} project quality gate(s)`,
            planned.approval,
          );
        }
      }
      return quality(root, cfg, action, approval, qOpts);
    }
    case "performance":
    case "benchmark":
      return performance(
        root,
        dry ? "plan" : requireSub(),
        cfg.regressionPercent,
        cfg.benchmarks,
        v("scenario"),
        approval,
      );
    case "load-test":
      if (arg)
        throw Error(
          "Only an internally created loopback fixture or configured loopback scenario is supported.",
        );
      return loadTest(
        root,
        dry ? "plan" : requireSub(),
        cfg.loadTests,
        v("scenario"),
        approval,
      );
  }
  const suggestion = !TOP_COMMANDS.includes(
    cmd as (typeof TOP_COMMANDS)[number],
  )
    ? suggest(cmd, TOP_COMMANDS)
    : null;
  throw Error(
    suggestion
      ? `Unknown command '${cmd}'. Did you mean: ${suggestion}? Run backstage --help.`
      : "Unknown command or subcommand. Run backstage --help.",
  );
}
if (import.meta.main) {
  const argv = Bun.argv.slice(2);
  let parsed: ReturnType<typeof parseCliArgs> | null = null;
  try {
    parsed = parseCliArgs(argv);
  } catch {
    parsed = null;
  }
  const wantBcx =
    parsed?.values.format === "bcx" && parsed?.positionals[0] !== "docs";
  const wantJson =
    Boolean(parsed?.values.json) ||
    argv.includes("--json") ||
    argv.includes("-j");
  const wantVerbose =
    Boolean(parsed?.values.verbose) ||
    argv.includes("--verbose") ||
    argv.includes("-v");
  const isHookDispatch = parsed?.positionals[0] === "hook-dispatch";
  try {
    const result = await main(argv);
    if (
      isHookDispatch &&
      result &&
      typeof result === "object" &&
      "hookOutput" in result
    ) {
      // Claude Code hook contract: JSON on stdout, or exit 2 with the reason on stderr.
      const out = (
        result as { hookOutput: ReturnType<typeof toClaudeHookOutput> }
      ).hookOutput;
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      process.exitCode = out.exitCode;
    } else if (result === MCP_STREAM) {
      // MCP or preview server owns lifecycle until closed.
    } else if (wantBcx) {
      console.log(encodeBcx(result));
    } else if (typeof result === "string" && !wantJson) {
      console.log(result);
    } else if (!wantJson) {
      const pos = parsed?.positionals ?? [];
      console.log(formatHuman(pos[0], pos[1], result));
    } else {
      console.log(JSON.stringify(result));
    }
    if (result && typeof result === "object" && "status" in result) {
      if (result.status === "fail" || result.status === "gap")
        process.exitCode = 1;
      if (
        result.status === "unavailable" ||
        result.status === "inconclusive" ||
        result.status === "skipped"
      )
        process.exitCode = 3;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      wantJson
        ? JSON.stringify({
            status: "error",
            message,
            ...(wantVerbose && error instanceof Error && error.stack
              ? { stack: error.stack }
              : {}),
          })
        : wantVerbose && error instanceof Error && error.stack
          ? `Backstage: ${message}\n${error.stack}`
          : `Backstage: ${message}`,
    );
    // A failing hook must not read as Claude Code's "block" exit code (2); exit 1 is a
    // visible, non-blocking hook error.
    process.exitCode = isHookDispatch ? 1 : 2;
  }
}
