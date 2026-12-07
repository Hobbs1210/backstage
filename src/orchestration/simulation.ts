import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { Config } from "../core/config";
import {
  atomic,
  digest,
  json,
  local,
  locked,
  processAlive,
  scoped,
} from "../core/io";
import { executable, redact, SECRET_FORMATS } from "../core/process";
import {
  type Approval,
  POLICY_VERSION,
  type RouteDecision,
  type SimulationActivation,
} from "./contracts";

/**
 * Shared MiroFish simulation (Backstage 2, plan §8.1). Advisory only: every output is a
 * model-generated hypothesis, never evidence, and can never unlock a gate.
 *
 * Before launch: a digest-bound approval receipt for the exact (redacted) request, an
 * explicit run budget, synthetic personas, approved endpoints only, profile ceilings.
 * During the run: rounds/agents/time/token/cost limits stop the run early and record it
 * as truncated; a cancel marker stops it as cancelled; provider failures are recorded.
 * State lives per workspace under `.backstage/simulation/<runId>/`.
 */

export const SIMULATION_PROFILES = [
  "micro",
  "lightweight",
  "standard",
  "advanced",
] as const;
export type SimulationProfile = (typeof SIMULATION_PROFILES)[number];

/** Plan §8.1 ceilings. Configuration can lower them, never raise them. */
export const PROFILE_CEILINGS: Record<
  SimulationProfile,
  {
    minAgents: number;
    maxAgents: number;
    minRounds: number;
    maxRounds: number;
    requireApproval: boolean;
  }
> = {
  micro: {
    minAgents: 3,
    maxAgents: 5,
    minRounds: 2,
    maxRounds: 3,
    requireApproval: false,
  },
  lightweight: {
    minAgents: 5,
    maxAgents: 12,
    minRounds: 3,
    maxRounds: 5,
    requireApproval: false,
  },
  standard: {
    minAgents: 12,
    maxAgents: 30,
    minRounds: 5,
    maxRounds: 12,
    requireApproval: false,
  },
  advanced: {
    minAgents: 30,
    maxAgents: 100,
    minRounds: 10,
    maxRounds: 30,
    requireApproval: true,
  },
};

export const HYPOTHETICAL_LABEL =
  "HYPOTHETICAL: model-generated synthetic hypotheses from simulated personas. Not measured demand, not survey statistics, not calibrated probabilities. Validate with real users, analytics or tests.";

/** Every run must set every budget field explicitly. */
export const REQUIRE_EXPLICIT_RUN_BUDGET = true;
const BUDGET_KEYS = [
  "tokens",
  "costUsd",
  "wallSeconds",
  "concurrency",
  "memoryMb",
  "diskMb",
] as const;
const RUN_ID = /^sim-[0-9a-f]{8}$/;
const TERMINAL: SimulationRunStatus[] = [
  "completed",
  "truncated",
  "cancelled",
  "failed",
  "unavailable",
];

export type PersonaDefinition = {
  id: string;
  label: string;
  archetype: string;
  traits: string[];
  goals?: string[];
  provenance: {
    kind: "synthetic" | "aggregated-public-research";
    sources?: string[];
    notes?: string;
  };
};

export type SimulationEndpoint = { id: string; endpoint: string };

export type SimulationBudget = {
  tokens: number;
  costUsd: number;
  wallSeconds: number;
  concurrency: number;
  memoryMb: number;
  diskMb: number;
};

export type SimulationRequest = {
  schema?: "backstage.simulation-request/v1";
  taskId: string;
  /** Defaults to a digest of the project root; runs are isolated per workspace. */
  workspaceId?: string;
  question: string;
  alternatives: { id: string; summary: string }[];
  personas: PersonaDefinition[];
  assumptions: string[];
  researchRefs?: string[];
  scenarioVariables?: Record<string, string | number | boolean>;
  /** Scenario IDs and their variable overrides; defaults to one scenario. */
  scenarios?: {
    id: string;
    description: string;
    variables?: Record<string, string | number | boolean>;
  }[];
  providers?: { model?: SimulationEndpoint[]; graph?: SimulationEndpoint[] };
  seed?: number;
  profile: SimulationProfile;
  limits: { agents: number; rounds: number };
  budget: SimulationBudget;
  egress: { scope: "none" | "approved-endpoints" };
  approval?: Approval;
};

export type SimulationRunStatus =
  | "running"
  | "completed"
  | "truncated"
  | "cancelled"
  | "failed"
  | "unavailable";

export type SimulationRun = {
  schema: "backstage.simulation-run/v1";
  id: string;
  root: string;
  workspaceId: string;
  taskId: string;
  requestHash: string;
  profile: SimulationProfile;
  provider: string;
  providerVersion: string;
  effectiveModels: string[];
  graphHash: string | null;
  inputHash: string;
  scenarioIds: string[];
  actualAgents: number;
  actualRounds: number;
  status: SimulationRunStatus;
  seed: number | null;
  seedSupport: "supported" | "unsupported" | "unverified";
  startedAt: string;
  updatedAt: string;
  elapsedMs: number;
  usage: {
    tokens: number;
    costUsd: number;
    source: "provider-reported" | "estimate" | "none";
  };
  budgetEnforcement: Record<
    (typeof BUDGET_KEYS)[number] | "rounds" | "agents",
    "enforced" | "advisory"
  >;
  truncation: { truncated: boolean; reason?: string };
  cancellation: { cancelled: boolean; at?: string; by?: string };
  error?: string;
  runner?: { pid: number };
  limitations: string[];
  hypothetical: true;
};

export type SimulationTheme = {
  id: string;
  summary: string;
  perspectives: string[];
  alternatives: string[];
  /** Count of synthetic mentions in this run; not a demand or probability measure. */
  syntheticMentions: number;
};

export type SimulationReport = {
  schema: "backstage.simulation-report/v1";
  runId: string;
  hypothetical: true;
  label: string;
  question: string;
  status: SimulationRunStatus;
  themes: SimulationTheme[];
  contrastingPerspectives: {
    theme: string;
    receptive: string[];
    skeptical: string[];
  }[];
  adoptionBarriers: string[];
  scenarioComparisons: {
    scenarioId: string;
    alternativeId: string;
    topThemes: string[];
    note: string;
  }[];
  assumptionSensitivity: { assumption: string; note: string }[];
  uncertainties: string[];
  evidenceRefs: string[];
  rawArtifacts: string[];
  reviewState: "unreviewed" | "reviewed";
};

export type SimulationDecision = {
  schema: "backstage.simulation-decision/v1";
  taskId: string;
  runIds: string[];
  chosen: string[];
  rejected: string[];
  rationale: string;
  supportingEvidence: string[];
  simulationContribution: string;
  goldfishFindings: { id: string; resolution: string }[];
  residualUncertainty: string[];
  nextValidationSteps: string[];
  hypothetical: true;
};

// ---------------------------------------------------------------------------
// Provider interface

export type SimulationCapabilities = {
  id: string;
  interview: boolean;
  replay: boolean;
  seeds: "supported" | "unsupported" | "unverified";
  network: "none" | "llm-and-graph" | "llm";
  needsGraphEndpoint: boolean;
  license: string;
  verification: "fixture" | "unverified";
};

export type ProviderContext = {
  runId: string;
  request: SimulationRequest;
  scenarios: {
    id: string;
    description: string;
    variables: Record<string, string | number | boolean>;
  }[];
  seed: number;
};

export type ProviderState = {
  state:
    | "prepared"
    | "running"
    | "completed"
    | "failed"
    | "cancelled"
    | "unavailable";
  round: number;
  usage: {
    tokens: number;
    costUsd: number;
    source: "provider-reported" | "estimate" | "none";
  };
  error?: string;
};

export type RawReaction = {
  round: number;
  scenarioId: string;
  alternativeId: string;
  personaId: string;
  personaLabel: string;
  theme: string;
  stance: "receptive" | "mixed" | "skeptical";
};

export interface SimulationProvider {
  id: string;
  version: string;
  capabilities(): SimulationCapabilities;
  installPlan(): { automatic: false; steps: string[]; warnings: string[] };
  health(root: string): {
    status: "available" | "unverified" | "unavailable";
    detail: string;
    prerequisites?: Record<string, boolean>;
  };
  prepare(
    ctx: ProviderContext,
  ):
    | { ok: true; graphHash: string; inputHash: string }
    | { ok: false; error: string };
  start(ctx: ProviderContext): ProviderState;
  /** In-process providers advance one round per call; external providers are polled with status(). */
  step?(runId: string): ProviderState;
  status(runId: string): ProviderState;
  cancel(runId: string): ProviderState;
  report(runId: string): { reactions: RawReaction[] };
  shutdown(): void;
}

// ---------------------------------------------------------------------------
// Fixture provider (deterministic, local, no network)

const FIXTURE_THEMES: { id: string; summary: string; barrier: boolean }[] = [
  {
    id: "onboarding-effort",
    summary: "setup effort before first value",
    barrier: true,
  },
  {
    id: "learning-curve",
    summary: "time needed to learn the new flow",
    barrier: true,
  },
  {
    id: "workflow-fit",
    summary: "fit with an existing daily workflow",
    barrier: false,
  },
  {
    id: "control-and-trust",
    summary: "wanting control over automated changes",
    barrier: true,
  },
  {
    id: "time-saved",
    summary: "expected time saved on repeated tasks",
    barrier: false,
  },
  {
    id: "cost-concern",
    summary: "uncertainty about ongoing cost",
    barrier: true,
  },
  {
    id: "discoverability",
    summary: "difficulty finding the feature",
    barrier: true,
  },
  {
    id: "clarity",
    summary: "clear explanation of what changes",
    barrier: false,
  },
];
const STANCES = ["receptive", "mixed", "skeptical"] as const;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic fixture provider: seeded, local and offline. It produces clearly synthetic
 * themes so lifecycle, limits, cancellation, failure and labeling can be tested.
 */
export function fixtureSimulationProvider(
  options: {
    /** Inject a provider failure at this round. */
    failAtRound?: number;
    /** Called after each round (tests use it to cancel mid-run). */
    onRound?: (round: number, runId: string) => void;
    /** Estimated tokens per agent per scenario per round (default 150). */
    tokensPerAgentRound?: number;
  } = {},
): SimulationProvider {
  const runs = new Map<
    string,
    {
      ctx: ProviderContext;
      rng: () => number;
      state: ProviderState;
      reactions: RawReaction[];
    }
  >();
  const get = (id: string) => {
    const r = runs.get(id);
    if (!r) throw Error(`fixture provider has no run ${id}`);
    return r;
  };
  const snapshot = (s: ProviderState): ProviderState => ({
    ...s,
    usage: { ...s.usage },
  });
  return {
    id: "fixture",
    version: "fixture-simulation/1",
    capabilities: () => ({
      id: "fixture",
      interview: false,
      replay: true,
      seeds: "supported",
      network: "none",
      needsGraphEndpoint: false,
      license: "MIT (part of Backstage)",
      verification: "fixture",
    }),
    installPlan: () => ({
      automatic: false,
      steps: [],
      warnings: ["Built in; no installation."],
    }),
    health: () => ({
      status: "available",
      detail: "deterministic local fixture; no network",
    }),
    prepare(ctx) {
      const graph = {
        personas: ctx.request.personas,
        scenarios: ctx.scenarios,
        alternatives: ctx.request.alternatives,
      };
      return {
        ok: true,
        graphHash: digest(stable(graph)),
        inputHash: digest(stable({ graph, seed: ctx.seed })),
      };
    },
    start(ctx) {
      const state: ProviderState = {
        state: "running",
        round: 0,
        usage: { tokens: 0, costUsd: 0, source: "estimate" },
      };
      runs.set(ctx.runId, {
        ctx,
        rng: mulberry32(ctx.seed),
        state,
        reactions: [],
      });
      return snapshot(state);
    },
    step(runId) {
      const r = get(runId);
      if (r.state.state !== "running") return snapshot(r.state);
      const round = r.state.round + 1;
      if (options.failAtRound === round) {
        r.state.state = "failed";
        r.state.error = `fixture provider failure injected at round ${round}`;
        return snapshot(r.state);
      }
      const { request, scenarios } = r.ctx;
      const agents = request.limits.agents;
      for (const sc of scenarios)
        for (const alt of request.alternatives)
          for (let a = 0; a < agents; a++) {
            const p = request.personas[a % request.personas.length];
            const theme =
              FIXTURE_THEMES[Math.floor(r.rng() * FIXTURE_THEMES.length)];
            const stance = STANCES[Math.floor(r.rng() * STANCES.length)];
            r.reactions.push({
              round,
              scenarioId: sc.id,
              alternativeId: alt.id,
              personaId: p.id,
              personaLabel: p.label,
              theme: theme.id,
              stance,
            });
          }
      r.state.round = round;
      r.state.usage.tokens +=
        (options.tokensPerAgentRound ?? 150) *
        agents *
        scenarios.length *
        request.alternatives.length;
      options.onRound?.(round, runId);
      return snapshot(r.state);
    },
    status: (runId) => snapshot(get(runId).state),
    cancel(runId) {
      const r = runs.get(runId);
      if (!r)
        return {
          state: "cancelled",
          round: 0,
          usage: { tokens: 0, costUsd: 0, source: "none" },
        };
      if (r.state.state === "running") r.state.state = "cancelled";
      return snapshot(r.state);
    },
    report: (runId) => ({ reactions: [...get(runId).reactions] }),
    shutdown: () => runs.clear(),
  };
}

// ---------------------------------------------------------------------------
// MiroFish adapters (probe and plan only)

/** Facts copied from docs/backstage-2/upstream-inventory.json (checked 2026-12-07). */
export const MIROFISH_PROVIDERS = {
  mirofish: {
    repo: "666ghj/MiroFish",
    pin: "7657031ac01184afe2cb220f5ee3545573b5e843",
    license: "AGPL-3.0",
    requirements:
      "Node 18+, Python 3.11-3.12, uv; or docker compose with an unpinned :latest image",
    external:
      "OpenAI-compatible LLM API required (default dashscope qwen-plus); Zep Cloud required (ZEP_API_KEY)",
    prerequisites: ["node", "python3", "uv"],
    needsGraphEndpoint: true,
    cautions: ["High consumption; try fewer than 40 rounds first"],
  },
  "mirofish-local": {
    repo: "tt-a1i/MiroFish-local",
    pin: "a4c47d3e3b3427b59fffe18781f84be45f346819",
    license: "AGPL-3.0",
    requirements:
      "Python 3.11+, Node 18+, uv; optional Docker Neo4j 5.26 + APOC",
    external:
      "LLM API required; Graphiti mode still calls remote LLM and embedding APIs by default",
    prerequisites: ["python3", "node", "uv", "docker"],
    needsGraphEndpoint: false,
    cautions: [
      "Default branch is a feature branch (feat/zep-localization-mvp); no main branch",
      "Inactive since 2026-03-17",
    ],
  },
  "go-mirofish": {
    repo: "go-mirofish/go-mirofish",
    pin: "320922acb0b104753695daa0eb0c12d985b45b90",
    license: "AGPL-3.0",
    requirements: "Docker, Node 18+",
    external:
      "LLM_API_KEY and ZEP_API_KEY for the default cloud path; Ollama documented for local LLMs",
    prerequisites: ["docker", "node"],
    needsGraphEndpoint: true,
    cautions: ["GitHub fork of MiroFish with a Go gateway"],
  },
} as const;
export type MiroFishProviderId = keyof typeof MIROFISH_PROVIDERS;

function miroFishAdapter(id: MiroFishProviderId): SimulationProvider {
  const info = MIROFISH_PROVIDERS[id];
  const refuse = (): ProviderState => ({
    state: "unavailable",
    round: 0,
    usage: { tokens: 0, costUsd: 0, source: "none" },
    error: `${id} adapter is unverified; Backstage does not install or start it`,
  });
  return {
    id,
    version: `${info.repo}@${info.pin.slice(0, 12)} (unverified)`,
    capabilities: () => ({
      id,
      interview: false,
      replay: false,
      seeds: "unverified",
      network: info.needsGraphEndpoint ? "llm-and-graph" : "llm",
      needsGraphEndpoint: info.needsGraphEndpoint,
      license: info.license,
      verification: "unverified",
    }),
    installPlan: () => ({
      automatic: false,
      steps: [
        `Review the ${info.license} obligations of ${info.repo} before deploying it.`,
        `git clone https://github.com/${info.repo} into a directory outside the project, then git checkout ${info.pin}`,
        `Install its prerequisites yourself: ${info.requirements}`,
        `Configure provider credentials in the environment, never in prompts: ${info.external}`,
        "Add each model/graph endpoint to the operator-level orchestration.simulation.approvedEndpoints",
      ],
      warnings: [
        "Plan only: Backstage never installs, starts or upgrades this provider automatically.",
        "No automatic external fallback; an unavailable provider means the workflow continues without simulation.",
        ...info.cautions,
      ],
    }),
    health: (root) => {
      const prerequisites = Object.fromEntries(
        info.prerequisites.map((n) => [n, !!executable(n, root)]),
      );
      return {
        status: "unverified",
        detail: `${info.repo} adapter is not verified against a pinned install; ${info.external}`,
        prerequisites,
      };
    },
    prepare: () => ({
      ok: false,
      error: `${id} adapter is unverified; Backstage does not install or start it`,
    }),
    start: refuse,
    status: refuse,
    cancel: refuse,
    report: () => ({ reactions: [] }),
    shutdown: () => {},
  };
}

// ---------------------------------------------------------------------------
// Helpers

/** Stable JSON (sorted keys) for hashing. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value as Record<string, unknown>)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}

const workspaceOf = (root: string) => digest(root).slice(0, 16);

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(?:\+?\d[\s().-]?){9,}\d/;
const NATIONAL_ID = /\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/;
const PROFILE_URL =
  /\b(?:linkedin\.com\/in|facebook\.com|instagram\.com|twitter\.com|x\.com)\/[A-Za-z0-9_.-]+/i;
const HANDLE = /(?:^|\s)@[A-Za-z0-9_]{2,}/;

function personaStrings(p: PersonaDefinition) {
  return [
    p.id,
    p.label,
    p.archetype,
    ...(p.traits ?? []),
    ...(p.goals ?? []),
    p.provenance?.notes ?? "",
    ...(p.provenance?.sources ?? []),
  ].map(String);
}

/** Rejects persona fields that look like real personal data; personas must be synthetic. */
const MAX_ALTERNATIVES = 12;
const MAX_SCENARIOS = 12;
/** Conservative per agent-round token estimate used to reject runs that cannot fit the budget. */
const EST_TOKENS_PER_AGENT_ROUND = 150;

export function screenPersonas(personas: PersonaDefinition[]): string[] {
  const reasons: string[] = [];
  for (const p of personas ?? []) {
    const name = String(p?.id ?? "?").slice(0, 40);
    if (
      !p?.provenance ||
      !["synthetic", "aggregated-public-research"].includes(p.provenance.kind)
    )
      reasons.push(
        `persona ${name}: provenance must be 'synthetic' or 'aggregated-public-research'`,
      );
    for (const s of personaStrings(p)) {
      const hit =
        (EMAIL.test(s) && "an email address") ||
        (PHONE.test(s) && "a phone number") ||
        (NATIONAL_ID.test(s) && "a national ID number") ||
        (PROFILE_URL.test(s) && "a personal social profile") ||
        (HANDLE.test(s) && "a social handle") ||
        ((redact(s) !== s ||
          SECRET_FORMATS.some((re) => new RegExp(re.source).test(s))) &&
          "a secret");
      if (hit) {
        reasons.push(
          `persona ${name}: contains what looks like ${hit}; personas must be synthetic`,
        );
        break;
      }
    }
  }
  return reasons;
}

function normEndpoint(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (
      (u.protocol !== "https:" && u.protocol !== "http:") ||
      u.username ||
      u.password
    )
      return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** Redacts sensitive data from every free-text input before it is stored or sent. */
function redactRequest(req: SimulationRequest) {
  let count = 0;
  const r = (s: string) => {
    const out = redact(String(s));
    if (out !== s) count++;
    return out;
  };
  const vars = (v?: Record<string, string | number | boolean>) =>
    v &&
    Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? r(x) : x]),
    );
  const { approval: _a, ...rest } = req;
  const out: Omit<SimulationRequest, "approval"> = {
    ...rest,
    schema: "backstage.simulation-request/v1",
    question: r(req.question),
    alternatives: (req.alternatives ?? []).map((a) => ({
      id: a.id,
      summary: r(a.summary),
    })),
    assumptions: (req.assumptions ?? []).map(r),
    researchRefs: (req.researchRefs ?? []).map(r),
    scenarioVariables: vars(req.scenarioVariables),
    scenarios: req.scenarios?.map((s) => ({
      id: s.id,
      description: r(s.description),
      variables: vars(s.variables),
    })),
  };
  return { request: out, redactions: count };
}

export function simulationRequestHash(req: SimulationRequest) {
  return digest(stable(redactRequest(req).request));
}

const approvalDigest = (
  a: Pick<
    Approval,
    "actor" | "scope" | "artifactHash" | "policyVersion" | "expiresAt"
  >,
) =>
  digest(
    json([a.actor, a.scope, a.artifactHash, a.policyVersion, a.expiresAt]),
  );

/**
 * Mints an approval receipt bound to one request hash and profile. Call it only from a
 * human approval path (for example the terminal); the receipt is integrity-bound, not signed.
 */
export function simulationApproval(
  requestHash: string,
  profile: SimulationProfile,
  actor: string,
  ttlMinutes = 60,
): Approval {
  const base = {
    actor,
    scope: `simulation:${profile}`,
    artifactHash: requestHash,
    policyVersion: POLICY_VERSION,
    expiresAt: new Date(Date.now() + ttlMinutes * 60_000).toISOString(),
  };
  return {
    schema: "backstage.approval/v1",
    ...base,
    baseRevision: "not-applicable",
    digest: approvalDigest(base),
    invalidateWhen: [
      "request changes",
      "profile changes",
      "policy version changes",
      "expiry",
    ],
  };
}

function approvalProblems(
  a: Approval | undefined,
  requestHash: string,
  profile: SimulationProfile,
) {
  const fix = `approve request ${requestHash.slice(0, 12)} for scope simulation:${profile}`;
  if (!a) return [`an approval receipt is required (${fix})`];
  const out: string[] = [];
  if (a.schema !== "backstage.approval/v1")
    out.push("approval receipt has the wrong schema");
  if (!a.actor) out.push("approval receipt has no actor");
  if (a.scope !== `simulation:${profile}`)
    out.push(
      `approval scope '${a.scope}' does not cover profile ${profile}${profile === "advanced" ? " (advanced needs explicit approval)" : ""}`,
    );
  if (a.artifactHash !== requestHash)
    out.push(`approval was given for a different request (${fix})`);
  if (a.policyVersion !== POLICY_VERSION)
    out.push("approval was given under a different policy version");
  if (!(Date.parse(a.expiresAt) > Date.now()))
    out.push("approval receipt expired");
  if (a.digest !== approvalDigest(a))
    out.push("approval receipt digest does not match its contents");
  return out;
}

export function effectiveProfile(cfg: Config, profile: SimulationProfile) {
  const ceiling = PROFILE_CEILINGS[profile];
  const o = cfg.orchestration?.simulation?.profiles?.[profile] ?? {};
  const clamp = (v: number | undefined, max: number) =>
    v === undefined || !Number.isFinite(v) || v <= 0
      ? max
      : Math.min(Math.floor(v), max);
  return {
    profile,
    maxAgents: clamp(o.maxAgents, ceiling.maxAgents),
    maxRounds: clamp(o.maxRounds, ceiling.maxRounds),
    // Configuration can add an approval requirement but never remove advanced's.
    requireApproval: ceiling.requireApproval || o.requireApproval === true,
    ceiling,
  };
}

function scenariosOf(req: SimulationRequest) {
  const base = req.scenarioVariables ?? {};
  const list = req.scenarios?.length
    ? req.scenarios
    : [{ id: "baseline", description: "baseline scenario", variables: {} }];
  return list.map((s) => ({
    id: s.id,
    description: s.description,
    variables: { ...base, ...(s.variables ?? {}) },
  }));
}

// ---------------------------------------------------------------------------
// Providers and plan

export function resolveSimulationProvider(
  id: string | undefined,
): SimulationProvider | null {
  if (id === "fixture") return fixtureSimulationProvider();
  if (id && id in MIROFISH_PROVIDERS)
    return miroFishAdapter(id as MiroFishProviderId);
  return null;
}

/** Provider capabilities, health and install plans. Probes only; nothing is installed or started. */
export function simulationProviders(root: string, cfg: Config) {
  const sc = cfg.orchestration?.simulation ?? {};
  const providers = (
    ["mirofish", "mirofish-local", "go-mirofish", "fixture"] as const
  ).map((id) => {
    const p = resolveSimulationProvider(id) as SimulationProvider;
    return {
      id,
      version: p.version,
      capabilities: p.capabilities(),
      health: p.health(root),
      installPlan: p.installPlan(),
      ...(id === "fixture"
        ? {}
        : {
            repo: MIROFISH_PROVIDERS[id].repo,
            pin: MIROFISH_PROVIDERS[id].pin,
          }),
    };
  });
  return {
    schema: "backstage.simulation-providers/v1" as const,
    enabled: sc.enabled === true,
    activation: sc.activation ?? "adaptive",
    selected: sc.provider ?? null,
    verifiedDefault: null,
    note: "No MiroFish provider is verified; the fixture provider exists for tests and demos only. Simulation is advisory and never a gate.",
    approvedEndpoints: (sc.approvedEndpoints ?? [])
      .map(normEndpoint)
      .filter(Boolean),
    externalFallback: "none (never automatic)",
    providers,
  };
}

export type SimulationPlan = {
  schema: "backstage.simulation-plan/v1";
  decision: "ready" | "needs-approval" | "denied";
  reasons: string[];
  requestHash: string;
  approvalScope: string;
  provider: string | null;
  profile: ReturnType<typeof effectiveProfile>;
  egress: {
    scope: "none" | "approved-endpoints";
    endpoints: string[];
    unapproved: string[];
  };
  redactions: number;
  scenarioIds: string[];
  budget: Partial<SimulationBudget>;
  hypothetical: true;
};

/** Read-only pre-launch validation. Returns the request hash a human must approve. */
export function planSimulation(
  _root: string,
  cfg: Config,
  req: SimulationRequest,
  options: { provider?: string | SimulationProvider } = {},
): SimulationPlan {
  const sc = cfg.orchestration?.simulation ?? {};
  const reasons: string[] = [];
  const policy: string[] = [];
  const provider =
    options.provider && typeof options.provider !== "string"
      ? options.provider
      : resolveSimulationProvider(options.provider ?? sc.provider);
  const providerName =
    (typeof options.provider === "string"
      ? options.provider
      : options.provider?.id) ??
    sc.provider ??
    null;
  if (sc.enabled !== true)
    policy.push(
      "simulation is disabled in configuration (orchestration.simulation.enabled)",
    );
  if (!SIMULATION_PROFILES.includes(req?.profile))
    policy.push(`unknown simulation profile '${req?.profile}'`);
  const profile = effectiveProfile(
    cfg,
    SIMULATION_PROFILES.includes(req?.profile) ? req.profile : "micro",
  );
  if (!req.taskId?.trim()) reasons.push("taskId is required");
  if (!req.question?.trim()) reasons.push("decision question is required");
  if (!req.alternatives?.length)
    reasons.push("at least one alternative is required");
  if (!req.personas?.length)
    reasons.push("at least one synthetic persona is required");
  if ((req.alternatives?.length ?? 0) > MAX_ALTERNATIVES)
    reasons.push(`at most ${MAX_ALTERNATIVES} alternatives per run`);
  if ((req.scenarios?.length ?? 0) > MAX_SCENARIOS)
    reasons.push(`at most ${MAX_SCENARIOS} scenarios per run`);
  if ((req.personas?.length ?? 0) > 100)
    reasons.push("at most 100 personas per run");
  const agents = req.limits?.agents;
  const rounds = req.limits?.rounds;
  if (!Number.isInteger(agents) || agents <= 0)
    reasons.push("limits.agents must be a positive integer");
  else if (agents > profile.maxAgents)
    reasons.push(
      `limits.agents ${agents} exceeds the ${profile.profile} ceiling of ${profile.maxAgents}`,
    );
  if (!Number.isInteger(rounds) || rounds <= 0)
    reasons.push("limits.rounds must be a positive integer");
  else if (rounds > profile.maxRounds)
    reasons.push(
      `limits.rounds ${rounds} exceeds the ${profile.profile} ceiling of ${profile.maxRounds}`,
    );
  if (
    Number.isInteger(agents) &&
    Number.isInteger(rounds) &&
    req.budget?.tokens !== undefined
  ) {
    const perRound =
      EST_TOKENS_PER_AGENT_ROUND *
      agents *
      Math.max(1, req.scenarios?.length ?? 1) *
      Math.max(1, req.alternatives?.length ?? 1);
    if (perRound > req.budget.tokens)
      reasons.push(
        `projected usage of one round (~${perRound} tokens, estimate) exceeds budget.tokens ${req.budget.tokens}; reduce agents, scenarios or alternatives`,
      );
  }
  if (
    req.personas?.length &&
    Number.isInteger(agents) &&
    req.personas.length > agents
  )
    reasons.push(
      `${req.personas.length} personas exceed limits.agents ${agents}`,
    );
  reasons.push(...screenPersonas(req.personas ?? []));
  // Budget: every field explicit and within operator maxima.
  const max = sc.budget ?? {};
  const maxima: Record<(typeof BUDGET_KEYS)[number], number | undefined> = {
    tokens: max.maxTokens,
    costUsd: max.maxCostUsd,
    wallSeconds: max.maxWallSeconds,
    concurrency: max.maxConcurrency,
    memoryMb: max.maxMemoryMb,
    diskMb: max.maxDiskMb,
  };
  for (const k of BUDGET_KEYS) {
    const v = req.budget?.[k];
    if (
      typeof v !== "number" ||
      !Number.isFinite(v) ||
      v < 0 ||
      (k !== "costUsd" && v === 0)
    ) {
      if (REQUIRE_EXPLICIT_RUN_BUDGET)
        reasons.push(`budget.${k} must be set explicitly`);
    } else if (maxima[k] !== undefined && v > (maxima[k] as number))
      reasons.push(
        `budget.${k} ${v} exceeds the operator maximum ${maxima[k]}`,
      );
  }
  // Egress: every endpoint must be operator-approved; no automatic fallback.
  const approved = new Set(
    (sc.approvedEndpoints ?? []).map(normEndpoint).filter(Boolean) as string[],
  );
  const listed = [
    ...(req.providers?.model ?? []),
    ...(req.providers?.graph ?? []),
  ];
  const endpoints: string[] = [];
  const unapproved: string[] = [];
  for (const e of listed) {
    const n = normEndpoint(e.endpoint);
    if (!n) {
      unapproved.push(redact(String(e.endpoint)).slice(0, 120));
      reasons.push(
        `endpoint ${e.id} is not a valid http(s) URL without credentials`,
      );
    } else if (!approved.has(n)) {
      unapproved.push(n);
      reasons.push(
        `endpoint ${n} (${e.id}) is not in the operator's approvedEndpoints; egress denied`,
      );
    } else endpoints.push(n);
  }
  const scope = req.egress?.scope;
  if (scope !== "none" && scope !== "approved-endpoints")
    reasons.push("egress.scope must be 'none' or 'approved-endpoints'");
  if (scope === "none" && listed.length)
    reasons.push("egress scope 'none' cannot list model or graph endpoints");
  if (provider) {
    const caps = provider.capabilities();
    if (caps.network !== "none") {
      if (scope !== "approved-endpoints")
        reasons.push(
          `${caps.id} needs network egress; set egress.scope to approved-endpoints`,
        );
      if (!req.providers?.model?.length)
        reasons.push(`${caps.id} needs an approved model endpoint`);
      if (caps.needsGraphEndpoint && !req.providers?.graph?.length)
        reasons.push(`${caps.id} needs an approved graph endpoint`);
    }
  }
  const ids = new Set<string>();
  for (const s of scenariosOf(req)) {
    if (ids.has(s.id)) reasons.push(`duplicate scenario id ${s.id}`);
    ids.add(s.id);
  }
  const { redactions } = redactRequest(req);
  const requestHash = simulationRequestHash(req);
  const all = [...policy, ...reasons];
  const approval = all.length
    ? []
    : approvalProblems(req.approval, requestHash, profile.profile);
  return {
    schema: "backstage.simulation-plan/v1",
    decision: all.length
      ? "denied"
      : approval.length
        ? "needs-approval"
        : "ready",
    reasons: [...all, ...approval],
    requestHash,
    approvalScope: `simulation:${profile.profile}`,
    provider: providerName,
    profile,
    egress: { scope: scope ?? "none", endpoints, unapproved },
    redactions,
    scenarioIds: [...ids],
    budget: { ...req.budget },
    hypothetical: true,
  };
}

// ---------------------------------------------------------------------------
// Run state

const dirOf = (id: string) => `.backstage/simulation/${id}`;

function save(root: string, run: SimulationRun) {
  run.updatedAt = new Date().toISOString();
  locked(root, () =>
    atomic(root, `${dirOf(run.id)}/simulation-run.json`, json(run)),
  );
}

function writeArtifact(root: string, id: string, name: string, body: string) {
  locked(root, () => atomic(root, `${dirOf(id)}/${name}`, body));
  return `${dirOf(id)}/${name}`;
}

export function loadSimulation(root: string, id: string): SimulationRun {
  if (!RUN_ID.test(id ?? ""))
    throw Error(`Invalid simulation id '${id}' (expected sim-xxxxxxxx)`);
  const run = local<SimulationRun | null>(
    root,
    `simulation/${id}/simulation-run.json`,
    null,
  );
  if (
    !run ||
    run.id !== id ||
    run.root !== root ||
    run.workspaceId !== workspaceOf(root)
  )
    throw Error(`Unknown simulation '${id}' in this workspace`);
  return run;
}

const cancelRequested = (root: string, id: string) =>
  existsSync(scoped(root, `${dirOf(id)}/cancel.json`));

export function simulationStatus(root: string, id: string) {
  const run = loadSimulation(root, id);
  return { ...run, cancelRequested: cancelRequested(root, id) };
}

/** Requests cancellation. A run whose runner has exited is marked cancelled directly. */
export function cancelSimulation(root: string, id: string, by = "operator") {
  const run = loadSimulation(root, id);
  if (TERMINAL.includes(run.status))
    return {
      id,
      cancelled: false,
      status: run.status,
      reason: "run already finished",
    };
  const at = new Date().toISOString();
  writeArtifact(root, id, "cancel.json", json({ at, by }));
  if (!run.runner || !processAlive(run.runner.pid)) {
    run.status = "cancelled";
    run.cancellation = { cancelled: true, at, by };
    run.limitations.push(
      "cancelled after its runner exited; results are incomplete",
    );
    save(root, run);
  }
  return { id, cancelled: true, status: run.status, requestedAt: at };
}

// ---------------------------------------------------------------------------
// Report

function buildReport(
  run: SimulationRun,
  req: Omit<SimulationRequest, "approval">,
  reactions: RawReaction[],
  artifacts: string[],
): SimulationReport {
  const byTheme = new Map<string, RawReaction[]>();
  for (const r of reactions)
    byTheme.set(r.theme, [...(byTheme.get(r.theme) ?? []), r]);
  const summary = (id: string) =>
    FIXTURE_THEMES.find((t) => t.id === id)?.summary ?? id;
  const themes: SimulationTheme[] = [...byTheme.entries()]
    .map(([id, rs]) => ({
      id,
      summary: `Synthetic theme: ${summary(id)}`,
      perspectives: [...new Set(rs.map((r) => r.personaLabel))].sort(),
      alternatives: [...new Set(rs.map((r) => r.alternativeId))].sort(),
      syntheticMentions: rs.length,
    }))
    .sort(
      (a, b) =>
        b.syntheticMentions - a.syntheticMentions || a.id.localeCompare(b.id),
    );
  const contrasting = themes
    .map((t) => {
      const rs = byTheme.get(t.id) ?? [];
      const pick = (s: RawReaction["stance"]) =>
        [
          ...new Set(
            rs.filter((r) => r.stance === s).map((r) => r.personaLabel),
          ),
        ].sort();
      return {
        theme: t.id,
        receptive: pick("receptive"),
        skeptical: pick("skeptical"),
      };
    })
    .filter((c) => c.receptive.length && c.skeptical.length);
  const barriers = themes
    .filter((t) => FIXTURE_THEMES.find((f) => f.id === t.id)?.barrier)
    .map((t) => `Synthetic barrier: ${summary(t.id)}`);
  const comparisons: SimulationReport["scenarioComparisons"] = [];
  for (const sc of run.scenarioIds)
    for (const alt of req.alternatives) {
      const counts = new Map<string, number>();
      for (const r of reactions)
        if (r.scenarioId === sc && r.alternativeId === alt.id)
          counts.set(r.theme, (counts.get(r.theme) ?? 0) + 1);
      comparisons.push({
        scenarioId: sc,
        alternativeId: alt.id,
        topThemes: [...counts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 3)
          .map(([t]) => t),
        note: "Most frequent synthetic themes in this run; not a ranking of real preference.",
      });
    }
  const uncertainties = [
    "Personas are synthetic; their reactions are not attributable to real people.",
    "Theme frequencies reflect the simulation design and model behavior, not measured demand.",
  ];
  if (run.seedSupport !== "supported")
    uncertainties.push(
      "Seeds are not supported or unverified; results are nondeterministic. Compare repeated runs.",
    );
  if (run.truncation.truncated)
    uncertainties.push(
      `Run truncated: ${run.truncation.reason}. Results are partial.`,
    );
  if (run.cancellation.cancelled)
    uncertainties.push("Run was cancelled; results are partial.");
  if (run.status === "failed")
    uncertainties.push(`Provider failed: ${run.error}. Results are partial.`);
  if (run.provider === "fixture")
    uncertainties.push(
      "Generated by the deterministic fixture provider; themes come from a fixed synthetic bank.",
    );
  return {
    schema: "backstage.simulation-report/v1",
    runId: run.id,
    hypothetical: true,
    label: HYPOTHETICAL_LABEL,
    question: req.question,
    status: run.status,
    themes,
    contrastingPerspectives: contrasting,
    adoptionBarriers: barriers,
    scenarioComparisons: comparisons,
    assumptionSensitivity: (req.assumptions ?? []).map((a) => ({
      assumption: a,
      note: "Held constant in this run; sensitivity unknown. Vary it in a separate scenario to test it.",
    })),
    uncertainties,
    evidenceRefs: [...(req.researchRefs ?? [])],
    rawArtifacts: artifacts,
    reviewState: "unreviewed",
  };
}

function reportMarkdown(r: SimulationReport, run: SimulationRun) {
  const list = (xs: string[]) =>
    xs.length ? xs.map((x) => `- ${x}`).join("\n") : "- none";
  return `# Simulation report (hypothetical)

> ${r.label}

- Run: ${r.runId} (${r.status}); provider ${run.provider} ${run.providerVersion}
- Profile: ${run.profile}; agents ${run.actualAgents}; rounds ${run.actualRounds}; seed ${run.seed ?? "none"} (${run.seedSupport})
- Usage (${run.usage.source}): ${run.usage.tokens} tokens, $${run.usage.costUsd}
- Review state: ${r.reviewState} (needs fresh-context Goldfish review before use)

## Question

${r.question}

## Synthetic themes

${list(r.themes.map((t) => `${t.summary} (${t.syntheticMentions} synthetic mentions; perspectives: ${t.perspectives.join(", ")})`))}

## Contrasting perspectives

${list(r.contrastingPerspectives.map((c) => `${c.theme}: receptive ${c.receptive.join(", ")}; skeptical ${c.skeptical.join(", ")}`))}

## Potential adoption barriers

${list(r.adoptionBarriers)}

## Scenario comparisons

${list(r.scenarioComparisons.map((c) => `${c.scenarioId} / ${c.alternativeId}: ${c.topThemes.join(", ") || "no themes"}`))}

## Assumption sensitivity

${list(r.assumptionSensitivity.map((a) => `${a.assumption}: ${a.note}`))}

## Uncertainties and limitations

${list([...r.uncertainties, ...run.limitations])}

## Evidence references

${list(r.evidenceRefs)}

## Raw artifacts

${list(r.rawArtifacts)}
`;
}

// ---------------------------------------------------------------------------
// Running

export type SimulationOutcome = {
  status: "denied" | "needs-approval" | SimulationRunStatus;
  reasons: string[];
  plan: SimulationPlan;
  run?: SimulationRun;
  report?: SimulationReport;
  artifacts: string[];
};

/**
 * Validates, then runs a bounded simulation. Limits are enforced before launch and after
 * every round; the provider is shut down when the run ends for any reason.
 */
export function runSimulation(
  root: string,
  cfg: Config,
  req: SimulationRequest,
  options: { provider?: string | SimulationProvider } = {},
): SimulationOutcome {
  const plan = planSimulation(root, cfg, req, options);
  if (plan.decision !== "ready")
    return {
      status: plan.decision,
      reasons: plan.reasons,
      plan,
      artifacts: [],
    };
  const provider =
    options.provider && typeof options.provider !== "string"
      ? options.provider
      : resolveSimulationProvider(plan.provider ?? undefined);
  const { request } = redactRequest(req);
  const id = `sim-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const scenarios = scenariosOf(request as SimulationRequest);
  const caps = provider?.capabilities();
  const seed =
    req.seed !== undefined && Number.isInteger(req.seed)
      ? req.seed
      : Number.parseInt(plan.requestHash.slice(0, 8), 16);
  const now = new Date().toISOString();
  const run: SimulationRun = {
    schema: "backstage.simulation-run/v1",
    id,
    root,
    workspaceId: workspaceOf(root),
    taskId: req.taskId,
    requestHash: plan.requestHash,
    profile: req.profile,
    provider: provider?.id ?? plan.provider ?? "none",
    providerVersion: provider?.version ?? "none",
    effectiveModels: (req.providers?.model ?? []).map((m) => m.id),
    graphHash: null,
    inputHash: digest(stable(request)),
    scenarioIds: scenarios.map((s) => s.id),
    actualAgents: 0,
    actualRounds: 0,
    status: "running",
    seed: caps?.seeds === "supported" ? seed : null,
    seedSupport: caps?.seeds ?? "unverified",
    startedAt: now,
    updatedAt: now,
    elapsedMs: 0,
    usage: { tokens: 0, costUsd: 0, source: "none" },
    budgetEnforcement: {
      tokens: "enforced",
      costUsd: "enforced",
      wallSeconds: "enforced",
      rounds: "enforced",
      agents: "enforced",
      concurrency: "advisory",
      memoryMb: "advisory",
      diskMb: "advisory",
    },
    truncation: { truncated: false },
    cancellation: { cancelled: false },
    runner: { pid: process.pid },
    limitations: [
      "Memory, disk and concurrency budgets are recorded but not enforced for in-process providers.",
      ...(caps?.seeds === "supported"
        ? []
        : ["Seeds unsupported or unverified: this run is nondeterministic."]),
    ],
    hypothetical: true,
  };
  const artifacts = [
    writeArtifact(
      root,
      id,
      "simulation-request.json",
      json({
        ...request,
        approval: req.approval,
        requestHash: plan.requestHash,
        redactions: plan.redactions,
      }),
    ),
    writeArtifact(
      root,
      id,
      "persona-manifest.json",
      json({
        schema: "backstage.persona-manifest/v1",
        synthetic: true,
        personas: request.personas.map((p) => ({ ...p, synthetic: true })),
        assumptions: request.assumptions,
        coverageGaps: [
          "Personas are synthetic archetypes and do not represent any real person or population sample.",
        ],
      }),
    ),
    writeArtifact(
      root,
      id,
      "scenario-plan.json",
      json({
        schema: "backstage.scenario-plan/v1",
        question: request.question,
        alternatives: request.alternatives,
        scenarios,
        profile: plan.profile,
        limits: req.limits,
        budget: req.budget,
        egress: plan.egress,
        seed: run.seed,
      }),
    ),
  ];
  const finish = (reactions: RawReaction[]) => {
    run.runner = undefined;
    save(root, run);
    artifacts.push(`${dirOf(id)}/simulation-run.json`);
    if (run.status === "unavailable")
      return {
        status: run.status,
        reasons: [run.error ?? "unavailable"],
        plan,
        run,
        artifacts,
      };
    const report = buildReport(run, request, reactions, [
      ...artifacts,
      `${dirOf(id)}/simulation-report.md`,
    ]);
    writeArtifact(root, id, "simulation-report.json", json(report));
    artifacts.push(
      writeArtifact(
        root,
        id,
        "simulation-report.md",
        reportMarkdown(report, run),
      ),
    );
    return {
      status: run.status,
      reasons: run.error ? [run.error] : [],
      plan,
      run,
      report,
      artifacts,
    };
  };
  if (!provider) {
    run.status = "unavailable";
    run.error = `simulation provider '${plan.provider ?? "none"}' is not available; continuing without simulation`;
    return finish([]);
  }
  save(root, run);
  const started = Date.now();
  const ctx: ProviderContext = {
    runId: id,
    request: request as SimulationRequest,
    scenarios,
    seed,
  };
  try {
    const prepared = provider.prepare(ctx);
    if (!prepared.ok) {
      run.status = "unavailable";
      run.error = prepared.error;
      return finish([]);
    }
    run.graphHash = prepared.graphHash;
    run.inputHash = prepared.inputHash;
    let st = provider.start(ctx);
    run.actualAgents = req.limits.agents;
    const stop = (status: SimulationRunStatus, reason: string) => {
      st = provider.cancel(id);
      run.status = status;
      if (status === "truncated") run.truncation = { truncated: true, reason };
      if (status === "cancelled") {
        const marker = local<{ at?: string; by?: string }>(
          root,
          `simulation/${id}/cancel.json`,
          {},
        );
        run.cancellation = {
          cancelled: true,
          at: marker.at ?? new Date().toISOString(),
          by: marker.by ?? "operator",
        };
      }
    };
    while (run.status === "running") {
      run.elapsedMs = Date.now() - started;
      run.usage = { ...st.usage };
      run.actualRounds = st.round;
      if (st.state === "failed") {
        run.status = "failed";
        run.error = redact(st.error ?? "provider failed");
        break;
      }
      if (st.state === "unavailable") {
        run.status = "unavailable";
        run.error = redact(st.error ?? "provider unavailable");
        break;
      }
      if (st.state === "cancelled") {
        stop("cancelled", "provider reported cancellation");
        break;
      }
      // Projection: stop before a round whose average usage would cross the budget.
      const next = (used: number) =>
        st.round > 0 ? used + used / st.round : used;
      if (cancelRequested(root, id)) stop("cancelled", "cancel requested");
      else if (st.usage.tokens > req.budget.tokens)
        stop(
          "truncated",
          `token budget exceeded (${st.usage.tokens} > ${req.budget.tokens})`,
        );
      else if (st.usage.costUsd > req.budget.costUsd)
        stop(
          "truncated",
          `cost budget exceeded ($${st.usage.costUsd} > $${req.budget.costUsd})`,
        );
      else if (run.elapsedMs > req.budget.wallSeconds * 1000)
        stop(
          "truncated",
          `wall-time budget exceeded (${run.elapsedMs} ms > ${req.budget.wallSeconds} s)`,
        );
      else if (st.state === "completed" || st.round >= req.limits.rounds)
        run.status = "completed";
      else if (next(st.usage.tokens) > req.budget.tokens)
        stop(
          "truncated",
          `next round would exceed the token budget (projected ${next(st.usage.tokens)} > ${req.budget.tokens})`,
        );
      else if (next(st.usage.costUsd) > req.budget.costUsd)
        stop(
          "truncated",
          `next round would exceed the cost budget (projected $${next(st.usage.costUsd)} > $${req.budget.costUsd})`,
        );
      else st = provider.step ? provider.step(id) : provider.status(id);
    }
    if (run.truncation.truncated)
      run.limitations.push(
        "The run stopped early at a budget limit; later rounds were not run.",
      );
    return finish(provider.report(id).reactions);
  } catch (error) {
    run.status = "failed";
    run.error = redact((error as Error).message).slice(0, 500);
    run.elapsedMs = Date.now() - started;
    let reactions: RawReaction[] = [];
    try {
      reactions = provider.report(id).reactions;
    } catch {
      // Nothing recoverable from the provider.
    }
    return finish(reactions);
  } finally {
    try {
      provider.shutdown();
    } catch {
      // Shutdown is best effort; the run record already holds the outcome.
    }
  }
}

export function simulationReport(root: string, id: string) {
  const run = loadSimulation(root, id);
  const report = local<SimulationReport | null>(
    root,
    `simulation/${id}/simulation-report.json`,
    null,
  );
  if (!report)
    throw Error(`Simulation ${id} has no report (status ${run.status})`);
  return { run, report, markdown: `${dirOf(id)}/simulation-report.md` };
}

/**
 * Compares scenarios within and across runs of this workspace. Runs are comparable only
 * under equivalent assumptions and profile; otherwise the comparison says so.
 */
export function compareScenarios(root: string, ids: string[]) {
  if (!ids.length)
    throw Error("compareScenarios needs at least one simulation id");
  const loaded = ids.map((id) => {
    const { run, report } = simulationReport(root, id);
    const req = local<{ assumptions?: string[] }>(
      root,
      `simulation/${id}/simulation-request.json`,
      {},
    );
    return {
      run,
      report,
      assumptionsHash: digest(stable([...(req.assumptions ?? [])].sort())),
    };
  });
  const issues: string[] = [];
  if (new Set(loaded.map((l) => l.assumptionsHash)).size > 1)
    issues.push(
      "runs use different assumptions; they are not comparable as equivalent scenarios",
    );
  if (new Set(loaded.map((l) => l.run.profile)).size > 1)
    issues.push("runs use different profiles");
  if (new Set(loaded.map((l) => l.run.provider)).size > 1)
    issues.push("runs use different providers");
  for (const l of loaded)
    if (l.run.status !== "completed")
      issues.push(`${l.run.id} is ${l.run.status}; its results are partial`);
  const comparison = {
    schema: "backstage.scenario-comparison/v1",
    hypothetical: true,
    label: HYPOTHETICAL_LABEL,
    comparable: issues.length === 0,
    issues,
    runs: loaded.map((l) => ({
      id: l.run.id,
      status: l.run.status,
      profile: l.run.profile,
      seed: l.run.seed,
      scenarios: l.report.scenarioComparisons,
    })),
    generatedAt: new Date().toISOString(),
  };
  const path = writeArtifact(
    root,
    ids[0],
    "scenario-comparison.json",
    json(comparison),
  );
  return { ...comparison, path };
}

/**
 * Whether to offer simulation for a routed task. Respects configuration and never
 * activates for routine work; an offer always requires approval.
 */
export function shouldOfferSimulation(
  route: RouteDecision,
  cfg: Config,
): SimulationActivation {
  const sc = cfg.orchestration?.simulation ?? {};
  if (sc.enabled !== true)
    return {
      decision: "skip",
      reason: "simulation is disabled in configuration",
      requiresApproval: false,
    };
  if (sc.activation === "off")
    return {
      decision: "skip",
      reason: "simulation activation is off in configuration",
      requiresApproval: false,
    };
  if (route.simulation?.decision !== "offer")
    return {
      decision: "skip",
      reason: route.simulation?.reason ?? "the route does not offer simulation",
      requiresApproval: false,
    };
  if (route.profile === "micro" || route.profile === "quick")
    return {
      decision: "skip",
      reason: `routine ${route.profile} work does not use simulation`,
      requiresApproval: false,
    };
  return {
    decision: "offer",
    reason: `${route.simulation.reason}; advisory only and subject to egress, privacy, resource and cost policy`,
    requiresApproval: true,
  };
}
