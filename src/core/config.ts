import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import Ajv from "ajv";
import schema from "../../schemas/config.schema.json";
import lockSchema from "../../schemas/lock.schema.json";
import { gitArgs, gitEnv, read } from "./io";
import { run } from "./process";
export const ALL_CLIENTS = [
  "codex",
  "claude",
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
  "aider",
  "kimi",
] as const;
export type Client = (typeof ALL_CLIENTS)[number];
export interface CustomGate {
  id: string;
  command: string[];
  cwd?: string;
  timeoutMs?: number;
}
export interface CustomBenchmark {
  id: string;
  command: string[];
  runs?: number;
  warmups?: number;
  hypothesis?: string;
}
export interface CustomLoadTest {
  id: string;
  url: string;
  requests?: number;
  concurrency?: number;
  rate?: number;
}
export type AgentHookMode =
  | "off"
  | "enrich"
  | "nudge"
  | "consult-unlock"
  | "workflow-required"
  | "strict"
  | "deny";
/** Hook enforcement is on by default: edits need a consultation receipt or an active task. */
export const DEFAULT_HOOK_MODE: AgentHookMode = "workflow-required";
export interface ArchitectureLayerRule {
  name: string;
  paths: string[];
  allow?: string[];
  deny?: string[];
}
export interface DenyCallersOutsideRule {
  paths: string[];
  allowedCallers: string[];
}
export interface ArchitectureConfig {
  maxFanOut?: number;
  layers?: ArchitectureLayerRule[];
  denyCallersOutside?: DenyCallersOutsideRule[];
}
export interface ComplianceSuppression {
  rule: string;
  path?: string;
  reason: string;
  owner?: string;
  expires: string;
}
export interface ComplianceConfig {
  /** Frameworks confirmed as applicable (authoritative; scans never widen this silently). */
  frameworks?: string[];
  /** WCAG baseline for accessibility scans. */
  accessibility?: "wcag20" | "wcag21" | "wcag22";
  /** Add built-in privacy/accessibility quality gates. */
  gate?: boolean;
  /** Lowest severity that fails scans and gates (default high). */
  failOn?: "critical" | "high" | "medium" | "low";
  suppressions?: ComplianceSuppression[];
}
export interface HygieneConfig {
  /** Native checks to run (default: all). */
  checks?: (
    | "dead-code"
    | "dependencies"
    | "duplicates"
    | "migrations"
    | "debt"
  )[];
  /** Add a built-in hygiene quality gate. */
  gate?: boolean;
  /** Lowest severity that fails scans and gates (default high). */
  failOn?: "critical" | "high" | "medium" | "low";
  /** Extra JS/TS entry-point globs (merged with knip.json entries). */
  entries?: string[];
  /** Globs excluded from every hygiene check. */
  ignore?: string[];
  /** Dependencies never reported as unused. */
  ignoreDependencies?: string[];
  duplicates?: { minTokens?: number; minLines?: number; threshold?: number };
  migrations?: {
    dialect?: "postgres" | "mysql" | "sqlite" | "sqlserver";
    paths?: string[];
  };
  suppressions?: ComplianceSuppression[];
}
export interface SpecConfig {
  /** Force one layout; by default every detected layout (Backstage, OpenSpec, Spec Kit) is read in place. */
  layout?: "backstage" | "openspec" | "spec-kit";
  /** Root of the Backstage layout (default specs). */
  root?: string;
  /** Checks to run (default: structure and consistency). */
  checks?: ("structure" | "consistency")[];
  /** Add a built-in spec quality gate. */
  gate?: boolean;
  /** Lowest severity that fails scans and gates (default high). */
  failOn?: "critical" | "high" | "medium" | "low";
  /** Fail on medium findings too (OpenSpec --strict equivalent). */
  strict?: boolean;
  /** Extra unmeasurable terms flagged in requirements. */
  vagueTerms?: string[];
  suppressions?: ComplianceSuppression[];
}
export interface ReadmeConfig {
  /** Checks to run (default: all). */
  checks?: (
    | "structure"
    | "accuracy"
    | "badges"
    | "media"
    | "links"
    | "content"
  )[];
  /** Add a built-in README quality gate. */
  gate?: boolean;
  /** Lowest severity that fails scans and gates (default high). */
  failOn?: "critical" | "high" | "medium" | "low";
  /** Extra README paths audited alongside the root and workspace READMEs. */
  files?: string[];
  /** Audit workspace package READMEs (default true). */
  workspaces?: boolean;
  /** Most informative badges before badge-noise fires (default 8). */
  maxBadges?: number;
  /** README line count before too-long fires (default 600). */
  maxLines?: number;
  /** Section headings every README must contain. */
  requiredSections?: string[];
  /** shields.io style for generated badges (default flat). */
  badgeStyle?: "flat" | "flat-square" | "plastic" | "for-the-badge" | "social";
  /** Template for backstage readme new (default standard). */
  style?: "minimal" | "standard" | "full";
  /** How readme new and sync render the tech stack (default icons). */
  stack?: "icons" | "badges" | "none";
  suppressions?: ComplianceSuppression[];
}
export interface ExternalProvidersConfig {
  allowLocal?: boolean;
  graphEngine?: "native" | "codebase-memory";
}
export interface SimulationProfileLimits {
  maxAgents?: number;
  maxRounds?: number;
  requireApproval?: boolean;
}
/** Backstage 2 orchestration (routing, shared lifecycle, providers). `enabled` means available, never auto-run. */
export interface OrchestrationConfig {
  enabled?: boolean;
  routing?: "adaptive" | "off";
  autoActivateSkills?: boolean;
  progressiveDisclosure?: boolean;
  /** Lifetime of a task-scoped consultation receipt (default 120). */
  consultationTtlMinutes?: number;
  elephantGoldfish?: {
    maxRounds?: number;
    freshContext?: "required" | "preferred";
    isolationUnavailable?: "report-and-block-when-required" | "report";
    incrementalReview?: boolean;
  };
  research?: {
    provider?: "agent-reach" | "none";
    activation?: "adaptive" | "off";
    /** Operator-only: repository config cannot opt in to authenticated sources. */
    authenticatedSources?: "deny" | "opt-in";
    allowedDomains?: string[];
    cacheHours?: number;
    maxResults?: number;
  };
  simulation?: {
    enabled?: boolean;
    provider?: "mirofish" | "mirofish-local" | "go-mirofish" | "fixture";
    activation?: "adaptive" | "off";
    externalFallback?: "require-approval" | "deny";
    /** Operator-only: model/graph endpoints simulation may contact. */
    approvedEndpoints?: string[];
    idleTimeoutSeconds?: number;
    profiles?: Partial<
      Record<
        "micro" | "lightweight" | "standard" | "advanced",
        SimulationProfileLimits
      >
    >;
    budget?: {
      maxTokens?: number;
      maxCostUsd?: number;
      maxWallSeconds?: number;
      maxConcurrency?: number;
      maxMemoryMb?: number;
      maxDiskMb?: number;
    };
  };
  gateway?: {
    enabled?: boolean;
    idleTimeoutSeconds?: number;
    maxOutputBytes?: number;
  };
  codeMode?: {
    enabled?: boolean;
    runtime?: "isolated" | "off";
    timeoutSeconds?: number;
    memoryLimitMb?: number;
    maxParallelOperations?: number;
    maxToolCalls?: number;
    maxOutputBytes?: number;
  };
  context?: {
    bootstrapTokens?: number;
    discoveryTokens?: number;
    toolResponseTokens?: number;
  };
  security?: {
    strix?: { enabled?: boolean; budgetMinutes?: number; maxCostUsd?: number };
  };
  design?: {
    motion?: { activation?: "adaptive" | "off"; reducedMotion?: "required" };
  };
  game?: { defaultEngine?: "godot"; targetFps?: number };
  creativeMedia?: { provider?: "lemo-opuscar" | "none" };
  studio?: { enabled?: boolean; port?: number };
}
export interface Config {
  version: 1;
  localMcp: boolean;
  localMcpWrite?: boolean;
  generatedSkills?: boolean;
  subagents?: boolean;
  agentHooks?: {
    mode?: AgentHookMode;
    clients?: Client[];
  };
  architecture?: ArchitectureConfig;
  artifacts?: {
    paths?: string[];
  };
  externalProviders?: ExternalProvidersConfig;
  compliance?: ComplianceConfig;
  hygiene?: HygieneConfig;
  spec?: SpecConfig;
  readme?: ReadmeConfig;
  orchestration?: OrchestrationConfig;
  /** Preset suggestions from scan and init; nothing is enabled automatically. */
  suggestions?: { ignorePresets?: string[] };
  agents: Client[];
  profiles: string[];
  disableProfiles: string[];
  skills: string[];
  disableSkills: string[];
  exclude: string[];
  dependencies: string[];
  preview: string;
  mandatoryGates: string[];
  gates: CustomGate[];
  benchmarks: CustomBenchmark[];
  loadTests: CustomLoadTest[];
  regressionPercent: number;
  snapshotRetention: number;
  model: Partial<Record<Client, string>>;
}
export const defaults: Config = {
  version: 1,
  localMcp: false,
  agentHooks: { mode: DEFAULT_HOOK_MODE },
  agents: ["codex"],
  profiles: [],
  disableProfiles: [],
  skills: ["backstage-task"],
  disableSkills: [],
  exclude: [],
  dependencies: [],
  preview: "design-preview",
  mandatoryGates: ["local-links"],
  gates: [],
  benchmarks: [],
  loadTests: [],
  regressionPercent: 10,
  snapshotRetention: 2,
  model: {},
};
const ajv = new Ajv({ allErrors: true });
const valid = ajv.compile(schema);
const validLock = ajv.compile(lockSchema);
export function validateLock(raw: string) {
  try {
    const obj = JSON.parse(raw);
    return validLock(obj)
      ? { valid: true as const, errors: [] as unknown[], data: obj }
      : { valid: false as const, errors: validLock.errors ?? [], data: obj };
  } catch (error) {
    return {
      valid: false as const,
      errors: [error instanceof Error ? error.message : String(error)],
      data: null,
    };
  }
}
export function readProjectConfig(root: string): Partial<Config> | null {
  const raw = read(root, "backstage.yaml");
  if (raw === null) return null;
  const obj = Bun.YAML.parse(raw);
  if (!valid(obj))
    throw Error(`Invalid backstage.yaml: ${JSON.stringify(valid.errors)}`);
  return obj as Partial<Config>;
}
/** Merges plain objects recursively; arrays and scalars from the layer replace. */
function deepMerge(base: object, layer: object): object {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(layer)) {
    const prev = out[k];
    out[k] =
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      prev &&
      typeof prev === "object" &&
      !Array.isArray(prev)
        ? deepMerge(prev as object, v as object)
        : v;
  }
  return out;
}
export function mergeConfig(base: Config, layer: Partial<Config>): Config {
  const next: Config = {
    ...base,
    ...layer,
    model: { ...base.model, ...(layer.model ?? {}) },
  };
  if (base.orchestration || layer.orchestration)
    next.orchestration = deepMerge(
      base.orchestration ?? {},
      layer.orchestration ?? {},
    ) as OrchestrationConfig;
  next.exclude = [...new Set([...base.exclude, ...(layer.exclude ?? [])])];
  next.mandatoryGates = [
    ...new Set([...base.mandatoryGates, ...(layer.mandatoryGates ?? [])]),
  ];
  return next;
}
export function projectConfigForSave(
  root: string,
  override: Partial<Config> = {},
): Config {
  const localCfg = readProjectConfig(root);
  const base = localCfg ? mergeConfig(defaults, localCfg) : { ...defaults };
  const merged = mergeConfig(base, override);
  if (!valid(merged))
    throw Error(`Invalid configuration: ${JSON.stringify(valid.errors)}`);
  return merged;
}
export function isLocalProviderAllowed(cfg?: Config): boolean {
  if (process.env.BACKSTAGE_ALLOW_LOCAL_PROVIDERS === "1") return true;
  if (process.env.BACKSTAGE_ALLOW_LOCAL_PROVIDERS === "0") return false;
  return Boolean(cfg?.externalProviders?.allowLocal);
}
export function isMcpWriteAllowed(cfg?: Config): boolean {
  if (process.env.BACKSTAGE_ALLOW_MCP_WRITES === "1") return true;
  if (process.env.BACKSTAGE_ALLOW_MCP_WRITES === "0") return false;
  return Boolean(cfg?.localMcpWrite);
}
export function settings(root: string, override: Partial<Config> = {}): Config {
  const pref =
    process.env.BACKSTAGE_PREFERENCES ??
    join(homedir(), ".config", "backstage", "preferences.yaml");
  const repo = run(
    "git",
    [...gitArgs, "rev-parse", "--show-toplevel"],
    root,
    15000,
    undefined,
    gitEnv,
  ).out.trim();
  const operatorRaw = existsSync(pref) ? readFileSync(pref, "utf8") : null;
  const repoLayers = [
    repo && isAbsolute(repo) && realpathSync(repo) !== root
      ? read(repo, "backstage.yaml")
      : null,
    read(root, "backstage.yaml"),
  ];
  let cfg = { ...defaults };
  let operatorAllowLocal = false;
  let operatorAllowWrite = false;
  let operatorOrchestration: OrchestrationConfig | undefined;
  if (operatorRaw !== null) {
    const obj = Bun.YAML.parse(operatorRaw);
    if (!valid(obj))
      throw Error(
        `Invalid backstage.yaml or preferences: ${JSON.stringify(valid.errors)}`,
      );
    const parsed = obj as Partial<Config>;
    operatorAllowLocal = Boolean(parsed.externalProviders?.allowLocal);
    operatorAllowWrite = Boolean(parsed.localMcpWrite);
    operatorOrchestration = parsed.orchestration;
    cfg = mergeConfig(cfg, parsed);
  }
  for (const raw of repoLayers) {
    if (raw === null) continue;
    const obj = Bun.YAML.parse(raw);
    if (!valid(obj))
      throw Error(
        `Invalid backstage.yaml or preferences: ${JSON.stringify(valid.errors)}`,
      );
    const parsed = { ...(obj as Partial<Config>) };
    // Trust boundary: a cloned repository cannot unilaterally enable local external
    // providers or MCP write escalation without operator opt-in.
    if (
      parsed.externalProviders?.allowLocal &&
      !operatorAllowLocal &&
      process.env.BACKSTAGE_ALLOW_LOCAL_PROVIDERS !== "1"
    ) {
      parsed.externalProviders = {
        ...parsed.externalProviders,
        allowLocal: false,
      };
    }
    // Trust boundary: egress scopes (authenticated research, simulation endpoints)
    // are operator decisions; a repository layer can only narrow them.
    if (parsed.orchestration) {
      const o = { ...parsed.orchestration };
      if (o.research?.authenticatedSources === "opt-in") {
        const { authenticatedSources: _drop, ...rest } = o.research;
        o.research = rest;
      }
      if (o.simulation?.approvedEndpoints) {
        const { approvedEndpoints: _drop, ...rest } = o.simulation;
        o.simulation = rest;
      }
      parsed.orchestration = o;
    }
    if (
      parsed.localMcpWrite &&
      !operatorAllowWrite &&
      process.env.BACKSTAGE_ALLOW_MCP_WRITES !== "1"
    ) {
      parsed.localMcpWrite = false;
    }
    cfg = mergeConfig(cfg, parsed);
  }
  if (operatorOrchestration && cfg.orchestration)
    cfg.orchestration = narrowToOperator(
      operatorOrchestration,
      cfg.orchestration,
    );
  cfg = mergeConfig(cfg, override);
  if (!valid(cfg))
    throw Error(`Invalid overrides: ${JSON.stringify(valid.errors)}`);
  return cfg;
}

const minDefined = (a?: number, b?: number) =>
  a === undefined ? b : b === undefined ? a : Math.min(a, b);

/**
 * Repository layers may narrow, never widen, operator-owned orchestration limits:
 * research domain allowlists intersect, budget ceilings take the minimum, and a
 * capability the operator disabled stays disabled.
 */
export function narrowToOperator(
  op: OrchestrationConfig,
  merged: OrchestrationConfig,
): OrchestrationConfig {
  const out: OrchestrationConfig = { ...merged };
  const opDomains = op.research?.allowedDomains;
  if (opDomains && out.research) {
    const repo = out.research.allowedDomains ?? opDomains;
    out.research = {
      ...out.research,
      allowedDomains: repo.filter((d) => opDomains.includes(d)),
    };
  }
  if (out.simulation) {
    const sim = { ...out.simulation };
    if (op.simulation?.enabled === false) sim.enabled = false;
    if (op.simulation?.budget && sim.budget) {
      const b = { ...sim.budget };
      for (const k of Object.keys(op.simulation.budget) as (keyof typeof b)[])
        b[k] = minDefined(op.simulation.budget[k], b[k]);
      sim.budget = b;
    }
    if (op.simulation?.profiles && sim.profiles) {
      const profiles = { ...sim.profiles };
      for (const [name, lim] of Object.entries(op.simulation.profiles)) {
        const key = name as keyof typeof profiles;
        const cur = profiles[key];
        if (!lim || !cur) continue;
        profiles[key] = {
          ...cur,
          maxAgents: minDefined(lim.maxAgents, cur.maxAgents),
          maxRounds: minDefined(lim.maxRounds, cur.maxRounds),
          requireApproval: Boolean(lim.requireApproval || cur.requireApproval),
        };
      }
      sim.profiles = profiles;
    }
    out.simulation = sim;
  }
  const opStrix = op.security?.strix;
  if (opStrix && out.security?.strix) {
    out.security = {
      ...out.security,
      strix: {
        ...out.security.strix,
        ...(opStrix.enabled === false ? { enabled: false } : {}),
        budgetMinutes: minDefined(
          opStrix.budgetMinutes,
          out.security.strix.budgetMinutes,
        ),
        maxCostUsd: minDefined(
          opStrix.maxCostUsd,
          out.security.strix.maxCostUsd,
        ),
      },
    };
  }
  if (op.codeMode && out.codeMode) {
    out.codeMode = {
      ...out.codeMode,
      timeoutSeconds: minDefined(
        op.codeMode.timeoutSeconds,
        out.codeMode.timeoutSeconds,
      ),
      maxToolCalls: minDefined(
        op.codeMode.maxToolCalls,
        out.codeMode.maxToolCalls,
      ),
    };
  }
  return out;
}
