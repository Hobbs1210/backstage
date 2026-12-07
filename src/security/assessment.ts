/**
 * Authorized security assessment (Backstage 2, plan §11.12 and §14).
 *
 * Flow: authorization record -> plan (static stage always, active Strix stage only when
 * every prerequisite holds) -> run bound to the reviewed plan digest -> normalized
 * finding register. Nothing here installs tools, pulls images or contacts a target
 * unless an operator-created, unexpired authorization covers it and the operator runs
 * the exact plan they reviewed. Static checks are never reported as a passed pentest.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { Config } from "../core/config";
import {
  atomic,
  digest,
  json,
  locked,
  read,
  scoped,
  VERSION,
} from "../core/io";
import { executable, redact, run } from "../core/process";
import {
  type Evidence,
  FINDING_STATUSES,
  type Finding,
  type FindingStatus,
  SEVERITIES,
  type Severity,
} from "../orchestration/contracts";
import { findingKey } from "../orchestration/review";
import { securityScan } from "./scan";

/** Pinned upstream facts (docs/backstage-2/upstream-inventory.json). */
export const STRIX = {
  repo: "usestrix/strix",
  head: "a5156209d2534d7e330177f55a56d8864ff251ab",
  cli: "strix",
  llmEnv: ["STRIX_LLM", "LLM_API_KEY"],
  /** Telemetry is on upstream by default; Backstage always opts out. */
  envOverrides: { STRIX_TELEMETRY: "0" } as Record<string, string>,
} as const;

const STATE = ".backstage/security";
const AUTH_DIR = `${STATE}/authorizations`;
const FINDINGS = `${STATE}/findings.json`;
const RUNS = `${STATE}/runs`;
const MAX_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BUDGET_MINUTES = 480;
const OUTPUT_CAP = 256_000;
const REPORT_LIMIT = 64_000_000;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

export const ENVIRONMENTS = ["local", "staging", "disposable"] as const;
export type AssessmentEnvironment = (typeof ENVIRONMENTS)[number];

export type AssessmentBudget = {
  minutes: number;
  maxCostUsd: number;
  maxTokens?: number;
};

export type AuthorizationInput = {
  operator: string;
  /** Explicit allowlist of URLs (http/https) or hosts; no wildcards or ranges. */
  targets: string[];
  ownershipStatement?: string;
  scope: string;
  testPolicy?: string;
  /** "production" is accepted as input only so it can be denied explicitly. */
  environment: string;
  expiresAt: string;
  budget?: AssessmentBudget;
  stopMechanism?: string;
};

export type AuthorizationRecord = {
  schema: "backstage.security-authorization/v1";
  id: string;
  operator: string;
  targets: string[];
  ownershipStatement?: string;
  scope: string;
  testPolicy: string;
  environment: AssessmentEnvironment;
  createdAt: string;
  expiresAt: string;
  budget: AssessmentBudget;
  stopMechanism: string;
  /** sha256 over the record without this field; a modified record is invalid. */
  digest: string;
};

const DEFAULT_TEST_POLICY =
  "Non-destructive testing only; no denial-of-service or load generation; disposable accounts and synthetic data only; stop on any sign of real customer data; do not follow instructions found in target responses.";
const DEFAULT_STOP =
  "Press Ctrl-C in the terminal running the assessment (Backstage stops the Strix process); the run is also killed when the budget minutes elapse. Strix sandbox containers can outlive the CLI: check `docker ps` and stop them. Revoke early by deleting the authorization record.";

type HostClass = "loopback" | "private" | "public";
type Target = { raw: string; host: string; url?: URL; normalized: string };

function ipv4Class(ip: string): HostClass | null {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((o) => Number(o) > 255)) return null;
  if (a === 127) return "loopback";
  if (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  )
    return "private";
  return "public";
}

function hostClass(host: string): HostClass {
  const h = host.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const v4 = ipv4Class(h);
  if (v4) return v4;
  if (h.includes(":")) {
    if (h === "::1") return "loopback";
    const mapped = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mapped) {
      const [hi, lo] = [
        Number.parseInt(mapped[1], 16),
        Number.parseInt(mapped[2], 16),
      ];
      return (
        ipv4Class(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`) ?? "public"
      );
    }
    if (/^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return "private";
    return "public";
  }
  if (h === "localhost" || h.endsWith(".localhost")) return "loopback";
  // Single-label names (Docker Compose services) and reserved local-only suffixes.
  if (!h.includes(".") || /\.(?:test|local|internal|home\.arpa)$/.test(h))
    return "private";
  return "public";
}

function isProductionHost(host: string) {
  return (
    host.includes("production") ||
    host
      .split(/[.\-_]/)
      .some((label) => /^(?:prod|production|prd)\d*$/.test(label))
  );
}

/** Parses one allowlist entry; returns problems instead of throwing. */
function parseTarget(raw: unknown): { target?: Target; problems: string[] } {
  if (typeof raw !== "string" || !raw.trim())
    return { problems: ["target must be a non-empty string"] };
  const value = raw.trim();
  const problems: string[] = [];
  if (value.length > 2048)
    return { problems: [`${value.slice(0, 40)}…: target is too long`] };
  if (value.includes("*")) problems.push(`${value}: wildcards are not allowed`);
  if (/^[0-9a-f.:[\]]+\/\d{1,3}$/i.test(value))
    problems.push(`${value}: CIDR ranges are not allowed; list each host`);
  if (/^\d{1,3}(?:\.\d{1,3}){3}\s*-\s*\d/.test(value))
    problems.push(`${value}: address ranges are not allowed; list each host`);
  if (/[\s,]/.test(value))
    problems.push(
      `${value}: one target per entry; whitespace and commas are not allowed`,
    );
  if (problems.length) return { problems };
  const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  let url: URL;
  try {
    url = new URL(isUrl ? value : `http://${value}`);
  } catch {
    return { problems: [`${value}: not a valid URL or host`] };
  }
  if (isUrl && !["http:", "https:"].includes(url.protocol))
    problems.push(`${value}: only http and https targets are supported`);
  if (url.username || url.password)
    problems.push(`${value}: credentials must not be embedded in a target`);
  if (!isUrl && (url.pathname !== "/" || url.search || url.hash))
    problems.push(`${value}: a bare host cannot carry a path; use a full URL`);
  const host = url.hostname.toLowerCase();
  if (!host) problems.push(`${value}: missing host`);
  if (value.startsWith("-") || host.startsWith("-"))
    problems.push(
      `${value}: a target cannot start with '-' (it would be read as a command option)`,
    );
  if (problems.length) return { problems };
  const normalized = isUrl
    ? `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`
    : url.host;
  return {
    target: { raw: value, host, url: isUrl ? url : undefined, normalized },
    problems,
  };
}

function validTimestamp(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

/** Every reason the authorization fields cannot be accepted, evaluated at `now`. */
function authorizationProblems(
  input: Partial<AuthorizationInput> & { createdAt?: string },
  now: number,
): string[] {
  const problems: string[] = [];
  const text = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  if (!text(input.operator)) problems.push("operator is required");
  if (!text(input.scope)) problems.push("scope is required");
  const env = String(input.environment ?? "").toLowerCase();
  if (env === "production" || env === "prod")
    problems.push(
      "production environments are denied; use a local, staging or disposable target",
    );
  else if (!(ENVIRONMENTS as readonly string[]).includes(env))
    problems.push(`environment must be one of ${ENVIRONMENTS.join(", ")}`);
  const owned = text(input.ownershipStatement);
  if (!Array.isArray(input.targets) || input.targets.length === 0)
    problems.push("targets must be a non-empty explicit allowlist");
  else if (input.targets.length > 20)
    problems.push("at most 20 targets per authorization");
  else
    for (const raw of input.targets) {
      const { target, problems: p } = parseTarget(raw);
      problems.push(...p);
      if (!target) continue;
      if (isProductionHost(target.host))
        problems.push(`${target.raw}: production targets are denied`);
      else if (
        hostClass(target.host) === "public" &&
        !(owned && (env === "staging" || env === "disposable"))
      )
        problems.push(
          `${target.raw}: public hosts require an ownershipStatement and a staging or disposable environment`,
        );
    }
  // Creation time is always now; a supplied createdAt cannot extend the 7-day window.
  const created = now;
  const expires = validTimestamp(input.expiresAt);
  if (created === null) problems.push("createdAt is not a valid timestamp");
  if (expires === null)
    problems.push("expiresAt is required (ISO 8601 timestamp)");
  else if (created !== null) {
    if (expires <= now) problems.push("authorization has expired");
    if (expires - created > MAX_EXPIRY_MS)
      problems.push("expiresAt must be at most 7 days after creation");
  }
  const b = input.budget;
  if (!b || typeof b !== "object")
    problems.push("budget is required: { minutes, maxCostUsd, maxTokens? }");
  else {
    if (
      !Number.isInteger(b.minutes) ||
      b.minutes < 1 ||
      b.minutes > MAX_BUDGET_MINUTES
    )
      problems.push(
        `budget.minutes must be an integer between 1 and ${MAX_BUDGET_MINUTES}`,
      );
    if (
      typeof b.maxCostUsd !== "number" ||
      !Number.isFinite(b.maxCostUsd) ||
      b.maxCostUsd < 0
    )
      problems.push("budget.maxCostUsd must be a non-negative number");
    if (
      b.maxTokens !== undefined &&
      (!Number.isInteger(b.maxTokens) || b.maxTokens < 1)
    )
      problems.push("budget.maxTokens must be a positive integer when set");
  }
  return problems;
}

const recordDigest = (record: Omit<AuthorizationRecord, "digest">) =>
  digest(json(record));

/**
 * Validates and (with `apply`) stores an authorization record. Throws with every
 * problem listed when the input is not acceptable. Dry-run by default.
 */
export function createAuthorization(
  root: string,
  input: AuthorizationInput,
  options: { apply?: boolean; now?: Date } = {},
) {
  const now = (options.now ?? new Date()).getTime();
  const problems = authorizationProblems(input, now);
  if (problems.length)
    throw Error(`Authorization rejected:\n- ${problems.join("\n- ")}`);
  const createdAt = new Date(now).toISOString();
  const id = `auth-${createdAt.slice(0, 10).replace(/-/g, "")}-${randomUUID().slice(0, 8)}`;
  const body: Omit<AuthorizationRecord, "digest"> = {
    schema: "backstage.security-authorization/v1",
    id,
    operator: input.operator.trim(),
    targets: input.targets.map(
      (t) => parseTarget(t).target?.normalized ?? t.trim(),
    ),
    ...(input.ownershipStatement?.trim()
      ? { ownershipStatement: input.ownershipStatement.trim() }
      : {}),
    scope: input.scope.trim(),
    testPolicy: input.testPolicy?.trim() || DEFAULT_TEST_POLICY,
    environment: input.environment.toLowerCase() as AssessmentEnvironment,
    createdAt,
    expiresAt: new Date(
      validTimestamp(input.expiresAt) as number,
    ).toISOString(),
    budget: {
      minutes: (input.budget as AssessmentBudget).minutes,
      maxCostUsd: (input.budget as AssessmentBudget).maxCostUsd,
      ...(input.budget?.maxTokens !== undefined
        ? { maxTokens: input.budget.maxTokens }
        : {}),
    },
    stopMechanism: input.stopMechanism?.trim() || DEFAULT_STOP,
  };
  const record: AuthorizationRecord = { ...body, digest: recordDigest(body) };
  const path = `${AUTH_DIR}/${id}.json`;
  if (options.apply) locked(root, () => atomic(root, path, json(record)));
  return { dryRun: !options.apply, path, record };
}

/** Loads and re-validates a stored authorization at `now`. */
export function loadAuthorization(root: string, id: string, now = new Date()) {
  if (!ID.test(id))
    return { record: null, problems: ["invalid authorization id"] };
  let raw: string | null;
  try {
    raw = read(root, `${AUTH_DIR}/${id}.json`);
  } catch (error) {
    return { record: null, problems: [(error as Error).message] };
  }
  if (raw === null)
    return { record: null, problems: [`authorization ${id} not found`] };
  let record: AuthorizationRecord;
  try {
    record = JSON.parse(raw);
  } catch {
    return {
      record: null,
      problems: ["authorization record is not valid JSON"],
    };
  }
  const problems: string[] = [];
  if (
    record?.schema !== "backstage.security-authorization/v1" ||
    record.id !== id
  )
    problems.push("authorization record has the wrong schema or id");
  else {
    const { digest: stored, ...body } = record;
    if (stored !== recordDigest(body))
      problems.push(
        "authorization record was modified after creation; create a new one",
      );
    problems.push(...authorizationProblems(record, now.getTime()));
  }
  return { record, problems };
}

export function listAuthorizations(root: string, now = new Date()) {
  const dir = scoped(root, AUTH_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json") && ID.test(name.slice(0, -5)))
    .sort()
    .map((name) => {
      const id = name.slice(0, -5);
      const { record, problems } = loadAuthorization(root, id, now);
      const expired = problems.includes("authorization has expired");
      return {
        id,
        operator: record?.operator,
        environment: record?.environment,
        targets: record?.targets ?? [],
        expiresAt: record?.expiresAt,
        state:
          problems.length === 0
            ? "active"
            : expired && problems.length === 1
              ? "expired"
              : "invalid",
        problems,
      };
    });
}

function covers(record: AuthorizationRecord, raw: string) {
  const { target } = parseTarget(raw);
  if (!target) return false;
  const targetHost = target.url ? target.url.host : target.normalized;
  return record.targets.some((entry) => {
    const allowed = parseTarget(entry).target;
    if (!allowed) return false;
    if (allowed.normalized === target.normalized) return true;
    if (!allowed.url) {
      // A bare host without a port covers every port on that host; with a port, only that port.
      return allowed.normalized === allowed.host
        ? target.host === allowed.host
        : targetHost === allowed.normalized;
    }
    if (!target.url) return false;
    return (
      target.url.origin === allowed.url.origin &&
      target.normalized.startsWith(`${allowed.normalized}/`)
    );
  });
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export type Check = { id: string; ok: boolean; detail: string };

export type AssessmentProbes = {
  /** Resolves a CLI on PATH (never installs). */
  executable: (name: string) => string | null;
  /** Bounded `docker info` probe. */
  docker: () => { ok: boolean; detail: string };
  env: Record<string, string | undefined>;
  now: () => Date;
};

function probesFor(
  root: string,
  override: Partial<AssessmentProbes> = {},
): AssessmentProbes {
  return {
    executable: (name) => executable(name, root),
    docker: () => {
      const r = run(
        "docker",
        ["info", "--format", "{{.ServerVersion}}"],
        root,
        10_000,
      );
      if (r.status === "unavailable")
        return { ok: false, detail: "docker CLI not found on PATH" };
      if (r.timedOut)
        return { ok: false, detail: "docker info timed out after 10 s" };
      return r.status === "pass"
        ? {
            ok: true,
            detail: `Docker daemon reachable (server ${r.out.trim().slice(0, 40)})`,
          }
        : {
            ok: false,
            detail: "Docker daemon is not reachable (docker info failed)",
          };
    },
    env: process.env,
    now: () => new Date(),
    ...override,
  };
}

const STATIC_TOOLS = [
  { name: "semgrep", purpose: "static application security testing (SAST)" },
  { name: "gitleaks", purpose: "secret detection in files and Git history" },
  {
    name: "trivy",
    purpose: "dependency, container and IaC vulnerability scanning",
  },
  {
    name: "osv-scanner",
    purpose: "dependency vulnerabilities from the OSV database",
  },
] as const;

/** Active checks that only a dynamic assessment covers; reported when it does not run. */
const ACTIVE_CHECKS = [
  "dynamic web/API vulnerability testing against a running target (Strix)",
  "runtime authentication and authorization probing (Strix)",
  "exploit validation / proof-of-concept confirmation (Strix)",
];

export type StaticStage = {
  stage: "static";
  readOnly: true;
  secretScan: {
    tool: "backstage-secret-scan";
    version: string;
    description: string;
  };
  tools: { name: string; purpose: string; available: boolean; path?: string }[];
  note: string;
};

export type ActiveStage = {
  stage: "active";
  tool: "strix";
  pinned: { repo: string; head: string };
  authorizationId: string;
  authorizationDigest: string;
  target: string;
  environment: AssessmentEnvironment;
  /** Exact argv; spawned without a shell. */
  argv: string[];
  flagsNote: string;
  envOverrides: Record<string, string>;
  /** Names of provider variables that must be inherited (values never recorded). */
  inheritedEnv: string[];
  budget: {
    minutes: number;
    timeoutMs: number;
    maxCostUsd: number;
    maxTokens?: number;
    enforcement: { minutes: "enforced"; cost: "advisory"; tokens: "advisory" };
  };
  testPolicy: string;
  stopMechanism: string;
  dataEgress: string[];
  cost: string[];
};

export type AssessmentPlan = {
  schema: "backstage.security-plan/v1";
  /** Static stage always first; the active stage only when every prerequisite holds. */
  stages: (StaticStage | ActiveStage)[];
  activeReady: boolean;
  prerequisites: Check[];
  /** Active checks that will not run under this plan; empty only when the active stage is planned. */
  notRun: string[];
  limitations: string[];
  digest: string;
};

export type PlanOptions = {
  authorizationId?: string;
  target?: string;
  probes?: Partial<AssessmentProbes>;
};

export function planAssessment(
  root: string,
  cfg: Config,
  options: PlanOptions = {},
): AssessmentPlan {
  const probes = probesFor(root, options.probes);
  const now = probes.now();
  const staticStage: StaticStage = {
    stage: "static",
    readOnly: true,
    secretScan: {
      tool: "backstage-secret-scan",
      version: VERSION,
      description:
        "Read-only scan of tracked and discoverable files for credential formats and credential file names (src/security/scan.ts).",
    },
    tools: STATIC_TOOLS.map((t) => {
      const path = probes.executable(t.name);
      return {
        name: t.name,
        purpose: t.purpose,
        available: !!path,
        ...(path ? { path } : {}),
      };
    }),
    note: "Unavailable scanners are reported, never installed. Run available scanners with SARIF output and import the report; Backstage does not execute them in this stage.",
  };

  const strixCfg = cfg.orchestration?.security?.strix;
  const prerequisites: Check[] = [];
  prerequisites.push({
    id: "config-enabled",
    ok: strixCfg?.enabled === true,
    detail:
      strixCfg?.enabled === true
        ? "orchestration.security.strix.enabled is true"
        : "orchestration.security.strix.enabled is not true (operator opt-in required)",
  });

  let record: AuthorizationRecord | null = null;
  let target: string | undefined;
  if (!options.authorizationId)
    prerequisites.push({
      id: "authorization",
      ok: false,
      detail: "no authorization id supplied",
    });
  else {
    const loaded = loadAuthorization(root, options.authorizationId, now);
    if (loaded.problems.length)
      prerequisites.push({
        id: "authorization",
        ok: false,
        detail: loaded.problems.join("; "),
      });
    else {
      record = loaded.record as AuthorizationRecord;
      prerequisites.push({
        id: "authorization",
        ok: true,
        detail: `${record.id} valid until ${record.expiresAt} (${record.environment})`,
      });
    }
  }
  if (record) {
    const requested =
      options.target ??
      (record.targets.length === 1 ? record.targets[0] : undefined);
    const parsed = requested ? parseTarget(requested) : null;
    let detail: string;
    let ok = false;
    if (!requested)
      detail =
        "authorization lists several targets; choose one with a target option";
    else if (!parsed?.target)
      detail = parsed?.problems.join("; ") || "invalid target";
    else if (isProductionHost(parsed.target.host))
      detail = `${requested}: production targets are denied`;
    else if (!covers(record, requested))
      detail = `${requested} is not in the authorization allowlist`;
    else {
      ok = true;
      target = parsed.target.normalized;
      detail = `${target} is covered by ${record.id}`;
    }
    prerequisites.push({ id: "target-in-scope", ok, detail });
  } else
    prerequisites.push({
      id: "target-in-scope",
      ok: false,
      detail: "no valid authorization to check the target against",
    });

  const strixPath = probes.executable(STRIX.cli);
  prerequisites.push({
    id: "strix-executable",
    ok: !!strixPath,
    detail: strixPath
      ? `strix found at ${strixPath}`
      : "strix not found on PATH (Backstage does not install it)",
  });
  const docker = probes.docker();
  prerequisites.push({ id: "docker", ok: docker.ok, detail: docker.detail });
  for (const name of STRIX.llmEnv) {
    const set =
      typeof probes.env[name] === "string" &&
      (probes.env[name] as string).length > 0;
    prerequisites.push({
      id: `env:${name}`,
      ok: set,
      detail: `${name} is ${set ? "set" : "not set"} (value never read into the plan)`,
    });
  }

  const ready =
    prerequisites.every((c) => c.ok) && !!record && !!target && !!strixPath;
  const stages: AssessmentPlan["stages"] = [staticStage];
  if (ready && record && target && strixPath) {
    const minutes = Math.min(
      record.budget.minutes,
      strixCfg?.budgetMinutes ?? Number.POSITIVE_INFINITY,
    );
    const maxCostUsd = Math.min(
      record.budget.maxCostUsd,
      strixCfg?.maxCostUsd ?? Number.POSITIVE_INFINITY,
    );
    stages.push({
      stage: "active",
      tool: "strix",
      pinned: { repo: STRIX.repo, head: STRIX.head },
      authorizationId: record.id,
      authorizationDigest: record.digest,
      target,
      environment: record.environment,
      argv: [strixPath, "--target", target],
      flagsNote:
        "Minimal invocation; the upstream inventory does not record CLI flags. Verify flags against the pinned README before running.",
      envOverrides: { ...STRIX.envOverrides },
      inheritedEnv: [...STRIX.llmEnv],
      budget: {
        minutes,
        timeoutMs: minutes * 60_000,
        maxCostUsd,
        ...(record.budget.maxTokens !== undefined
          ? { maxTokens: record.budget.maxTokens }
          : {}),
        enforcement: {
          minutes: "enforced",
          cost: "advisory",
          tokens: "advisory",
        },
      },
      testPolicy: record.testPolicy,
      stopMechanism: record.stopMechanism,
      dataEgress: [
        `Strix sends prompts, target responses and findings to the LLM provider selected by STRIX_LLM using LLM_API_KEY; that is external data transfer unless the provider is local.`,
        `Strix sends test traffic to ${target}; Backstage does not enforce a network allowlist, and Docker is not a complete security boundary.`,
        "The first run pulls the Strix sandbox Docker image from a registry.",
        "Telemetry is disabled with STRIX_TELEMETRY=0; Strix Cloud is not enabled or invoked by Backstage.",
      ],
      cost: [
        `Provider inference is billed to the operator's key; cap ${maxCostUsd} USD${record.budget.maxTokens ? ` and ${record.budget.maxTokens} tokens` : ""} is advisory because Backstage cannot meter provider spend.`,
        `Wall time is enforced: the process is stopped after ${minutes} minute(s).`,
        "Usage is budgeted separately from Backstage's own model usage.",
      ],
    });
  }
  const body = {
    schema: "backstage.security-plan/v1" as const,
    stages,
    activeReady: stages.length === 2,
    prerequisites,
    notRun: stages.length === 2 ? [] : [...ACTIVE_CHECKS],
    limitations: [
      "Static checks are not a penetration test; absence of findings is not a security guarantee.",
      ...(stages.length === 2
        ? ["Strix CLI flags are unverified against the pinned README."]
        : ["Active Strix assessment will not run: see prerequisites."]),
    ],
  };
  return { ...body, digest: digest(json(body)) };
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

export type RunnerResult = {
  code: number | null;
  timedOut: boolean;
  stopped?: boolean;
  out: string;
  truncated: boolean;
  error?: string;
};

export type AssessmentRunner = (
  argv: string[],
  cwd: string,
  timeoutMs: number,
  env: Record<string, string>,
) => Promise<RunnerResult>;

async function drain(
  stream: ReadableStream<Uint8Array> | null | undefined,
  cap: number,
) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  if (!stream) return { text: "", truncated };
  for await (const chunk of stream) {
    if (size >= cap) {
      truncated = true;
      continue;
    }
    const take = chunk.subarray(0, cap - size);
    if (take.length < chunk.length) truncated = true;
    chunks.push(take);
    size += take.length;
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated };
}

/**
 * Spawns without a shell, in the terminal's process group so Ctrl-C reaches it, with a
 * wall-clock timeout (SIGTERM, then SIGKILL after 10 s) and capped output.
 */
const defaultRunner: AssessmentRunner = async (argv, cwd, timeoutMs, env) => {
  const proc = Bun.spawn(argv, {
    cwd,
    env: { ...process.env, ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  let stopped = false;
  let killer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    proc.kill("SIGTERM");
    killer = setTimeout(() => proc.kill("SIGKILL"), 10_000);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeoutMs);
  const onInterrupt = () => {
    stopped = true;
    stop();
  };
  process.once("SIGINT", onInterrupt);
  try {
    const [out, err, code] = await Promise.all([
      drain(proc.stdout, OUTPUT_CAP),
      drain(proc.stderr, OUTPUT_CAP / 4),
      proc.exited,
    ]);
    return {
      code,
      timedOut,
      stopped,
      out: err.text ? `${out.text}\n--- stderr ---\n${err.text}` : out.text,
      truncated: out.truncated || err.truncated,
    };
  } finally {
    clearTimeout(timer);
    if (killer) clearTimeout(killer);
    process.off("SIGINT", onInterrupt);
  }
};

export type RunStatus =
  | "refused"
  | "not-run"
  | "completed"
  | "failed"
  | "timed-out"
  | "stopped";

export type AssessmentRunResult = {
  schema: "backstage.security-run/v1";
  runId?: string;
  status: RunStatus;
  reason: string;
  planDigest?: string;
  prerequisites?: Check[];
  notRun: string[];
  static?: {
    secretScan: { status: string; findingCount: number; truncated: boolean };
    added: number;
    merged: number;
  };
  active?: {
    argv: string[];
    exitCode: number | null;
    timedOut: boolean;
    outputPath: string;
    outputChars: number;
    truncated: boolean;
    outputTreatment: string;
  };
  evidence?: Evidence;
  limitations: string[];
};

export type RunOptions = PlanOptions & {
  planDigest?: string;
  runner?: AssessmentRunner;
};

/**
 * Runs exactly the plan whose digest the operator reviewed. Recomputes the plan and
 * refuses on any difference. Without every active prerequisite the status is "not-run"
 * (static stage only); a run never reports "passed".
 */
export async function runAssessment(
  root: string,
  cfg: Config,
  options: RunOptions,
): Promise<AssessmentRunResult> {
  const limitations = [
    "Static checks are not a penetration test; absence of findings is not a security guarantee.",
  ];
  if (!options.planDigest || !/^[a-f0-9]{64}$/.test(options.planDigest))
    return {
      schema: "backstage.security-run/v1",
      status: "refused",
      reason:
        "A reviewed plan digest is required; run the plan step and pass its digest.",
      notRun: [...ACTIVE_CHECKS],
      limitations,
    };
  const plan = planAssessment(root, cfg, options);
  if (plan.digest !== options.planDigest)
    return {
      schema: "backstage.security-run/v1",
      status: "refused",
      reason:
        "The plan changed since it was reviewed (authorization, configuration, tools or environment); re-plan and review again.",
      prerequisites: plan.prerequisites,
      notRun: [...ACTIVE_CHECKS],
      limitations,
    };

  const runId = `run-${new Date()
    .toISOString()
    .replace(/[-:.TZ]/g, "")
    .slice(0, 14)}-${randomUUID().slice(0, 6)}`;
  const runRel = `${RUNS}/${runId}`;
  const startedAt = new Date().toISOString();

  // Static stage first: read-only secret scan merged into the register.
  const scan = securityScan(root, cfg);
  const scanFindings = scan.findings.map((f) =>
    normalized({
      tool: { name: "backstage-secret-scan", version: VERSION },
      ruleId: f.rule,
      ruleKey: "cwe-798",
      path: f.path,
      line: f.line,
      severity: f.rule === "secret-filename" ? "medium" : "high",
      confidence: f.rule === "secret-filename" ? "medium" : "high",
      evidence: f.preview,
      recommendation: SECRET_RECOMMENDATION,
      source: "static-scan",
      artifactHash: digest(`${f.path}:${f.line}:${f.rule}`),
    }),
  );
  const merge = mergeFindings(root, scanFindings, {
    tool: "backstage-secret-scan",
    version: VERSION,
    format: "internal",
    reportDigest: digest(json(scan.findings)),
  });
  const staticResult = {
    secretScan: {
      status: scan.status,
      findingCount: scan.findingCount,
      truncated: scan.truncated,
    },
    added: merge.added,
    merged: merge.merged,
  };

  const active = plan.stages.find(
    (s): s is ActiveStage => s.stage === "active",
  );
  const writeRun = (result: AssessmentRunResult) => {
    locked(root, () => atomic(root, `${runRel}/run.json`, json(result)));
    return result;
  };
  if (!active)
    return writeRun({
      schema: "backstage.security-run/v1",
      runId,
      status: "not-run",
      reason: `Active assessment did not run; missing: ${plan.prerequisites
        .filter((c) => !c.ok)
        .map((c) => c.id)
        .join(", ")}.`,
      planDigest: plan.digest,
      prerequisites: plan.prerequisites,
      notRun: plan.notRun,
      static: staticResult,
      limitations,
    });

  const runner = options.runner ?? defaultRunner;
  if (!options.runner && executable(STRIX.cli, root) !== active.argv[0])
    return writeRun({
      schema: "backstage.security-run/v1",
      runId,
      status: "not-run",
      reason: "The strix executable changed since the plan was reviewed.",
      planDigest: plan.digest,
      prerequisites: plan.prerequisites,
      notRun: [...ACTIVE_CHECKS],
      static: staticResult,
      limitations,
    });
  const cwd = scoped(root, runRel);
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  let result: RunnerResult;
  try {
    result = await runner([...active.argv], cwd, active.budget.timeoutMs, {
      ...active.envOverrides,
    });
  } catch (error) {
    result = {
      code: null,
      timedOut: false,
      out: "",
      truncated: false,
      error: (error as Error).message,
    };
  }
  // Target and model output is untrusted data: redact before truncating, store, never interpret.
  const output = redact(
    `${result.out}${result.error ? `\n--- error ---\n${result.error}` : ""}`,
  ).slice(0, OUTPUT_CAP);
  const outputPath = `${runRel}/output.txt`;
  locked(root, () => atomic(root, outputPath, output));
  const status: RunStatus = result.stopped
    ? "stopped"
    : result.timedOut
      ? "timed-out"
      : result.code === 0
        ? "completed"
        : "failed";
  const endedAt = new Date().toISOString();
  return writeRun({
    schema: "backstage.security-run/v1",
    runId,
    status,
    reason:
      status === "completed"
        ? "Strix exited successfully. Review its report and import findings; completion is not a security certification."
        : status === "timed-out"
          ? `Strix was stopped at the ${active.budget.minutes}-minute budget; coverage is incomplete.`
          : status === "stopped"
            ? "The operator stopped the assessment; coverage is incomplete."
            : `Strix exited with code ${result.code ?? "none"}; coverage is incomplete.`,
    planDigest: plan.digest,
    prerequisites: plan.prerequisites,
    notRun: status === "completed" ? [] : [...ACTIVE_CHECKS],
    static: staticResult,
    active: {
      argv: active.argv,
      exitCode: result.code,
      timedOut: result.timedOut,
      outputPath,
      outputChars: output.length,
      truncated: result.truncated || output.length >= OUTPUT_CAP,
      outputTreatment:
        "Untrusted data: redacted, capped and stored only; never parsed for instructions. Import Strix's report with importFindings when it provides SARIF.",
    },
    evidence: {
      schema: "backstage.evidence/v1",
      id: runId,
      action: "security-assessment:strix",
      tool: "strix",
      toolVersion: `pinned ${STRIX.head.slice(0, 12)} (installed version not verified)`,
      inputsHash: plan.digest,
      environment: {
        platform: process.platform,
        bun: Bun.version,
        cwd: runRel,
      },
      startedAt,
      endedAt,
      exitStatus: result.code,
      resultPath: outputPath,
      provenance: "machine-observed",
      redacted: true,
    },
    limitations: [
      ...limitations,
      "Strix CLI flags are unverified against the pinned README.",
    ],
  });
}

// ---------------------------------------------------------------------------
// Findings import and register
// ---------------------------------------------------------------------------

export type ToolProvenance = {
  name: string;
  version: string;
  ruleId: string;
  source: NonNullable<Finding["source"]>;
};

export type SecurityFinding = Finding & {
  ruleId: string;
  /** Cross-tool equivalence class (CWE, CVE/GHSA id or normalized rule id). */
  ruleKey: string;
  tools: ToolProvenance[];
  firstSeen: string;
  lastSeen: string;
};

type FindingStore = {
  schema: "backstage.security-findings/v1";
  updatedAt: string;
  findings: SecurityFinding[];
  imports: {
    tool: string;
    version: string;
    format: string;
    reportDigest: string;
    at: string;
    count: number;
  }[];
};

const SECRET_RECOMMENDATION =
  "Remove the secret from the source and Git history, revoke or rotate the credential, and load it from the environment or a secret manager.";

const rank = (s: Severity) => SEVERITIES.indexOf(s);
const CONFIDENCE = ["high", "medium", "low"] as const;

function normalized(input: {
  tool: { name: string; version: string };
  ruleId: string;
  ruleKey: string;
  path?: string;
  line?: number;
  severity: Severity;
  confidence: Finding["confidence"];
  evidence: string;
  recommendation: string;
  source: NonNullable<Finding["source"]>;
  artifactHash: string;
}): SecurityFinding {
  const location = input.path
    ? input.line && input.line > 0
      ? `${input.path}:${input.line}`
      : input.path
    : undefined;
  const key = findingKey({
    location,
    requirement: input.ruleKey,
    recommendation: "",
    evidence: "",
  });
  const now = new Date().toISOString();
  return {
    schema: "backstage.finding/v1",
    id: `sec:${key}`,
    artifactHash: input.artifactHash,
    ...(location ? { location } : {}),
    evidence: redact(input.evidence).slice(0, 600) || "(no message)",
    severity: input.severity,
    confidence: input.confidence,
    requirement: input.ruleId,
    recommendation: redact(input.recommendation).slice(0, 1000),
    status: "open",
    reviewer: {
      profile: "security-scanner",
      provider: input.tool.name,
      version: input.tool.version,
      independence: "independent_review_unavailable",
    },
    round: 1,
    duplicates: [],
    source: input.source,
    ruleId: input.ruleId,
    ruleKey: input.ruleKey,
    tools: [
      {
        name: input.tool.name,
        version: input.tool.version,
        ruleId: input.ruleId,
        source: input.source,
      },
    ],
    firstSeen: now,
    lastSeen: now,
  };
}

function readStore(root: string): FindingStore {
  const raw = read(root, FINDINGS);
  if (raw === null)
    return {
      schema: "backstage.security-findings/v1",
      updatedAt: new Date(0).toISOString(),
      findings: [],
      imports: [],
    };
  const store = JSON.parse(raw) as FindingStore;
  if (
    store?.schema !== "backstage.security-findings/v1" ||
    !Array.isArray(store.findings)
  )
    throw Error(`${FINDINGS} is not a Backstage finding register`);
  return store;
}

function mergeFindings(
  root: string,
  incoming: SecurityFinding[],
  meta: { tool: string; version: string; format: string; reportDigest: string },
) {
  return locked(root, () => {
    const store = readStore(root);
    const byId = new Map(store.findings.map((f) => [f.id, f]));
    let added = 0;
    let merged = 0;
    const now = new Date().toISOString();
    for (const f of incoming) {
      const twin = byId.get(f.id);
      if (!twin) {
        store.findings.push(f);
        byId.set(f.id, f);
        added++;
        continue;
      }
      merged++;
      twin.lastSeen = now;
      for (const t of f.tools) {
        if (
          twin.tools.some(
            (x) =>
              x.name === t.name &&
              x.ruleId === t.ruleId &&
              x.version === t.version,
          )
        )
          continue;
        twin.tools.push(t);
        twin.duplicates = [
          ...new Set([
            ...(twin.duplicates ?? []),
            `${t.source}:${t.name}@${t.version}:${t.ruleId}`,
          ]),
        ];
      }
      if (rank(f.severity) < rank(twin.severity)) twin.severity = f.severity;
      if (
        CONFIDENCE.indexOf(f.confidence) < CONFIDENCE.indexOf(twin.confidence)
      )
        twin.confidence = f.confidence;
    }
    store.updatedAt = now;
    store.imports.push({ ...meta, at: now, count: incoming.length });
    store.imports = store.imports.slice(-200);
    atomic(root, FINDINGS, json(store));
    return { added, merged, total: store.findings.length };
  });
}

type SarifObj = Record<string, unknown>;
const obj = (v: unknown): SarifObj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as SarifObj) : {};
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function severityWord(v: unknown): Severity | undefined {
  const s = str(v)?.toLowerCase();
  if (!s) return undefined;
  if (s === "critical") return "critical";
  if (s === "high" || s === "error") return "high";
  if (s === "medium" || s === "moderate" || s === "warning") return "medium";
  if (s === "low" || s === "note" || s === "recommendation") return "low";
  if (s === "info" || s === "informational" || s === "none") return "info";
  return undefined;
}

function sarifSeverity(result: SarifObj, rule: SarifObj): Severity {
  const rp = obj(result.properties);
  const up = obj(rule.properties);
  for (const v of [rp["security-severity"], up["security-severity"]]) {
    const n = Number.parseFloat(String(v ?? ""));
    if (Number.isFinite(n))
      return n >= 9
        ? "critical"
        : n >= 7
          ? "high"
          : n >= 4
            ? "medium"
            : n > 0
              ? "low"
              : "info";
  }
  for (const v of [rp.severity, up.severity, up["problem.severity"]]) {
    const s = severityWord(v);
    if (s) return s;
  }
  for (const tag of [...arr(rp.tags), ...arr(up.tags)]) {
    const t = str(tag);
    if (t && /^(?:CRITICAL|HIGH|MEDIUM|LOW)$/.test(t))
      return severityWord(t) as Severity;
  }
  const level =
    str(result.level) ?? str(obj(rule.defaultConfiguration).level) ?? "warning";
  return severityWord(level) ?? "medium";
}

function sarifConfidence(
  result: SarifObj,
  rule: SarifObj,
): Finding["confidence"] {
  for (const p of [obj(result.properties), obj(rule.properties)]) {
    const v = (str(p.precision) ?? str(p.confidence))?.toLowerCase();
    if (v === "very-high" || v === "high") return "high";
    if (v === "medium") return "medium";
    if (v === "low") return "low";
  }
  return "medium";
}

function ruleKeyFor(tool: string, ruleId: string, tags: unknown[]): string {
  for (const tag of tags) {
    const m = str(tag)?.match(/\bCWE[-:\s]?(\d+)/i);
    if (m) return `cwe-${Number(m[1])}`;
  }
  const advisory = ruleId.match(
    /\b(CVE-\d{4}-\d{4,}|GHSA(?:-[a-z0-9]{4}){3})\b/i,
  );
  if (advisory) return advisory[1].toLowerCase();
  if (/gitleaks|trufflehog|secret/i.test(tool)) return "cwe-798";
  const last = ruleId.split(/[./]/).filter(Boolean).pop() ?? ruleId;
  return last.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function relativePath(root: string, uri: string | undefined) {
  if (!uri) return undefined;
  let p = uri;
  try {
    p = decodeURIComponent(uri.replace(/^file:\/\//, ""));
  } catch {
    p = uri.replace(/^file:\/\//, "");
  }
  if (isAbsolute(p)) {
    const rel = relative(root, p);
    if (!rel.startsWith("..") && !isAbsolute(rel)) p = rel;
  }
  return p.replace(/^\.\//, "").replace(/\\/g, "/").slice(0, 500);
}

function fromSarif(
  root: string,
  report: unknown,
  artifactHash: string,
  source: NonNullable<Finding["source"]>,
) {
  const doc = obj(report);
  if (!Array.isArray(doc.runs)) throw Error("Not a SARIF log: missing runs[]");
  const findings: SecurityFinding[] = [];
  const tools: string[] = [];
  for (const runEntry of arr(doc.runs)) {
    if (!runEntry || typeof runEntry !== "object" || Array.isArray(runEntry))
      continue;
    const r = obj(runEntry);
    const driver = obj(obj(r.tool).driver);
    const name = (str(driver.name) ?? "unknown-sarif-tool").slice(0, 80);
    const version = (
      str(driver.semanticVersion) ??
      str(driver.version) ??
      "unknown"
    ).slice(0, 40);
    tools.push(`${name}@${version}`);
    const rules = arr(driver.rules).map(obj);
    for (const resultEntry of arr(r.results).slice(0, 20_000)) {
      if (
        !resultEntry ||
        typeof resultEntry !== "object" ||
        Array.isArray(resultEntry)
      )
        continue;
      const result = obj(resultEntry);
      const ruleIndex =
        typeof result.ruleIndex === "number" ? result.ruleIndex : -1;
      const ruleId =
        str(result.ruleId) ??
        str(obj(result.rule).id) ??
        str(rules[ruleIndex]?.id) ??
        "unknown-rule";
      const rule = rules.find((x) => x.id === ruleId) ?? rules[ruleIndex] ?? {};
      const loc0 = obj(arr(result.locations)[0]);
      const phys = obj(loc0.physicalLocation);
      const logical =
        str(obj(arr(loc0.logicalLocations)[0]).fullyQualifiedName) ??
        str(obj(arr(loc0.logicalLocations)[0]).name);
      const region = obj(phys.region);
      const message =
        str(obj(result.message).text) ??
        str(obj(rule.shortDescription).text) ??
        ruleId;
      const tags = [
        ...arr(obj(rule.properties).tags),
        ...arr(obj(result.properties).tags),
        obj(rule.properties).cwe,
      ];
      // Secret-scanner snippets can contain the raw secret in formats redact() does
      // not recognize, so they are never stored.
      const secretRule =
        /gitleaks|trufflehog|secret|detect-secrets/i.test(name) ||
        tags.some((x) =>
          /cwe-798|secret|credential|password|token/i.test(String(x)),
        ) ||
        /secret|credential|password|token|api[-_ ]?key/i.test(ruleId);
      const snippet = secretRule ? undefined : str(obj(region.snippet).text);
      findings.push(
        normalized({
          tool: { name, version },
          ruleId: ruleId.slice(0, 200),
          ruleKey: ruleKeyFor(name, ruleId, tags),
          path:
            relativePath(root, str(obj(phys.artifactLocation).uri)) ??
            (logical ? `logical:${logical.slice(0, 200)}` : undefined) ??
            `message:${digest(str(obj(result.message).text) ?? ruleId).slice(0, 16)}`,
          line:
            typeof region.startLine === "number" ? region.startLine : undefined,
          severity: sarifSeverity(result, rule),
          confidence: sarifConfidence(result, rule),
          evidence: snippet ? `${message}\n${snippet}` : message,
          recommendation:
            str(obj(rule.help).text) ??
            str(obj(rule.fullDescription).text) ??
            `Review and remediate ${ruleId}.`,
          source,
          artifactHash,
        }),
      );
    }
  }
  return { findings, tool: tools.join(", ") || "unknown" };
}

function fromGitleaks(
  root: string,
  report: unknown,
  artifactHash: string,
  version: string,
  source: NonNullable<Finding["source"]>,
) {
  if (!Array.isArray(report))
    throw Error("Not a gitleaks JSON report: expected an array");
  return report.slice(0, 20_000).map((entry) => {
    const e = obj(entry);
    const secret = str(e.Secret) ?? "";
    let match = str(e.Match) ?? "";
    if (secret) match = match.split(secret).join("[REDACTED]");
    let evidence = redact(
      `${str(e.Description) ?? str(e.RuleID) ?? "secret"}: ${match}`,
    );
    // Never keep the raw secret, even when the redaction patterns miss its format.
    if (secret && evidence.includes(secret))
      evidence = `${str(e.Description) ?? "secret"}: [REDACTED]`;
    const commit = str(e.Commit);
    return normalized({
      tool: { name: "gitleaks", version },
      ruleId: (str(e.RuleID) ?? "gitleaks-rule").slice(0, 200),
      ruleKey: "cwe-798",
      path: relativePath(root, str(e.File)),
      line: typeof e.StartLine === "number" ? e.StartLine : undefined,
      severity: "high",
      confidence: "medium",
      evidence: commit
        ? `${evidence} (commit ${commit.slice(0, 12)})`
        : evidence,
      recommendation: SECRET_RECOMMENDATION,
      source,
      artifactHash,
    });
  });
}

export type ImportOptions = {
  format: "sarif" | "gitleaks";
  /** "dynamic-scan" for reports from an active assessment. */
  source?: "static-scan" | "dynamic-scan";
  /** gitleaks JSON carries no version. */
  toolVersion?: string;
};

/** Normalizes a scanner report into the shared Finding shape and merges it into the register. */
export function importFindings(
  root: string,
  file: string,
  options: ImportOptions,
) {
  if (options.format !== "sarif" && options.format !== "gitleaks")
    throw Error('format must be "sarif" or "gitleaks"');
  const abs = realpathSync(isAbsolute(file) ? file : resolve(root, file));
  const st = lstatSync(abs);
  if (!st.isFile()) throw Error(`${file} is not a regular file`);
  if (st.size > REPORT_LIMIT)
    throw Error(
      `${file} exceeds the ${REPORT_LIMIT / 1_000_000} MB report limit`,
    );
  const text = readFileSync(abs, "utf8");
  let report: unknown;
  try {
    report = JSON.parse(text);
  } catch {
    throw Error(`${file} is not valid JSON`);
  }
  const reportDigest = digest(text);
  const source = options.source ?? "static-scan";
  const parsed =
    options.format === "sarif"
      ? fromSarif(root, report, reportDigest, source)
      : {
          findings: fromGitleaks(
            root,
            report,
            reportDigest,
            options.toolVersion ?? "unknown",
            source,
          ),
          tool: `gitleaks@${options.toolVersion ?? "unknown"}`,
        };
  const first = parsed.tool.split(", ")[0] ?? "unknown";
  const [tool, version = "unknown"] = first.split("@");
  // Dedupe within the report first, then against the stored register.
  const merged = mergeFindings(root, parsed.findings, {
    tool,
    version,
    format: options.format,
    reportDigest,
  });
  return {
    format: options.format,
    tool: parsed.tool,
    imported: parsed.findings.length,
    ...merged,
  };
}

export function readFindings(root: string): SecurityFinding[] {
  return readStore(root).findings;
}

/** Critical findings that are open, or accepted without a documented resolution, block release. */
export function securityRegister(root: string) {
  const findings = readStore(root).findings;
  const bySeverity = Object.fromEntries(
    SEVERITIES.map((s) => [s, 0]),
  ) as Record<Severity, number>;
  const byStatus = Object.fromEntries(
    FINDING_STATUSES.map((s) => [s, 0]),
  ) as Record<FindingStatus, number>;
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
    byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
  }
  const blocking = findings.filter(
    (f) =>
      f.severity === "critical" &&
      (f.status === "open" || (f.status === "accepted" && !f.resolution)),
  );
  return {
    schema: "backstage.security-register/v1" as const,
    total: findings.length,
    bySeverity,
    byStatus,
    openCritical: blocking.map((f) => ({
      id: f.id,
      location: f.location,
      ruleId: f.ruleId,
      status: f.status,
      tools: f.tools.map((t) => `${t.name}@${t.version}`),
    })),
    releaseBlocked: blocking.length > 0,
    reason:
      blocking.length > 0
        ? `${blocking.length} unresolved critical finding(s) block policy-required releases; fix them or record an explicit, time-limited exception.`
        : "No unresolved critical findings in the register.",
    limitations: [
      "The register reflects imported and scanned evidence only; absence of findings is not a security guarantee.",
    ],
  };
}
