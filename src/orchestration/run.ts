import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { Config } from "../core/config";
import { atomic, digest, json, local, locked, scoped } from "../core/io";
import { run as exec } from "../core/process";
import { scan } from "../detection/scan";
import { signingEnabled } from "../workflows/signing";
import { verifyApprovals } from "../workflows/tasks";
import {
  type Approval,
  type Artifact,
  EXECUTION_PROFILES,
  POLICY_VERSION,
  type RouteDecision,
  type StageNode,
  type StageState,
} from "./contracts";
import { type ComposedPlan, composePlan, topoOrder } from "./lifecycle";
import { PROFILE_MAX_ROUNDS, reviewGate } from "./review";
import { route } from "./router";

/**
 * Durable workflow runs: a routed request composed with the shared lifecycle,
 * checkpointed under `.backstage/runs/<id>.json` after every transition.
 *
 * - Stages advance only when their dependencies are verified (or skipped).
 * - Idempotency keys make replays of a recorded transition a no-op.
 * - A mutating stage left `running` by an interruption becomes `blocked`
 *   (unknown mutation): it is never retried blindly.
 * - Approval stages reuse the existing human-terminal task approval and bind to the
 *   proposal artifact hash, base revision, policy version and an expiry; a changed
 *   artifact, revision or expired approval invalidates them.
 * - Review stages pass only through the Elephant-Goldfish review gate.
 */

export type StageRecord = {
  state: StageState;
  attempts: number;
  idempotencyKey: string;
  updatedAt: string;
  artifacts: Artifact[];
  evidence: { path: string; sha256: string; at: string }[];
  /** Mutating stages: prepared before work, committed after evidence. */
  commit?: "prepared" | "committed" | "unknown";
  note?: string;
  reason?: string;
  /** Incremented whenever the stage is reset or fails, so retries get fresh idempotency keys. */
  generation?: number;
};

export type RunRecord = {
  schema: "backstage.run/v1";
  id: string;
  root: string;
  createdAt: string;
  updatedAt: string;
  baseRevision: string;
  status:
    | "active"
    | "blocked"
    | "cancelled"
    | "verified"
    | "completed_with_limitations";
  route: RouteDecision;
  plan: ComposedPlan;
  stages: Record<string, StageRecord>;
  approval?: Approval;
  linkedTask?: string;
  appliedKeys: string[];
  events: {
    at: string;
    correlationId: string;
    type: string;
    stage?: string;
    detail?: string;
  }[];
};

const RUN_ID = /^run-[0-9a-f]{8}$/;
const DONE: StageState[] = [
  "verified",
  "skipped",
  "completed_with_limitations",
];
const APPROVAL_TTL_MS = 24 * 3600 * 1000;
const MAX_EVENTS = 500;

const head = (root: string) =>
  exec("git", ["rev-parse", "--verify", "-q", "HEAD"], root, 10000).out.trim();

const runPath = (id: string) => `runs/${id}.json`;

export function isRunId(id: string | undefined): id is string {
  return typeof id === "string" && RUN_ID.test(id);
}

export function loadRun(root: string, id: string): RunRecord {
  if (!isRunId(id))
    throw Error(`Invalid run id '${id}' (expected run-xxxxxxxx)`);
  const r = local<RunRecord | null>(root, runPath(id), null);
  if (!r || r.id !== id || r.root !== root)
    throw Error(`Unknown run '${id}' in this project`);
  return r;
}

function save(root: string, r: RunRecord) {
  r.updatedAt = new Date().toISOString();
  if (r.events.length > MAX_EVENTS) r.events = r.events.slice(-MAX_EVENTS);
  atomic(root, `.backstage/${runPath(r.id)}`, json(r));
}

function event(r: RunRecord, type: string, stage?: string, detail?: string) {
  r.events.push({
    at: new Date().toISOString(),
    correlationId: `${r.id}:${r.events.length + 1}`,
    type,
    ...(stage ? { stage } : {}),
    ...(detail ? { detail } : {}),
  });
}

export function planRun(
  root: string,
  cfg: Config,
  request: string,
  options: {
    engine?: string;
    profile?: string;
    simulationAccepted?: boolean;
    paths?: string[];
  } = {},
) {
  const stack = scan(root, cfg.exclude, cfg.spec, cfg.preview).profiles;
  const decision = route({
    request,
    stack,
    paths: options.paths,
    overrides: { engine: options.engine, profile: options.profile },
    simulationPolicy: {
      enabled: cfg.orchestration?.simulation?.enabled === true,
    },
  });
  const plan = composePlan(decision, {
    simulationAccepted: options.simulationAccepted,
  });
  return { decision, plan };
}

export function startRun(
  root: string,
  cfg: Config,
  request: string,
  options: Parameters<typeof planRun>[3] & {
    task?: string;
    apply?: boolean;
  } = {},
) {
  const { decision, plan } = planRun(root, cfg, request, options);
  if (!plan.valid)
    throw Error(`Composed plan is invalid: ${plan.errors.join("; ")}`);
  if (!decision.executionAllowed)
    throw Error(
      `Route does not allow execution: ${decision.explanation.filter((e) => e.startsWith("execution:")).join(" ")}`,
    );
  const now = new Date().toISOString();
  const stages: Record<string, StageRecord> = {};
  for (const n of plan.nodes)
    stages[n.id] = {
      state: n.skipped ? "skipped" : "pending",
      attempts: 0,
      idempotencyKey: n.idempotencyKey,
      updatedAt: now,
      artifacts: [],
      evidence: [],
      ...(n.skipped
        ? { reason: `${n.skipped.rule}: ${n.skipped.reason}` }
        : {}),
    };
  const r: RunRecord = {
    schema: "backstage.run/v1",
    id: `run-${randomUUID().slice(0, 8)}`,
    root,
    createdAt: now,
    updatedAt: now,
    baseRevision: head(root),
    status: "active",
    route: decision,
    plan,
    stages,
    ...(options.task ? { linkedTask: options.task } : {}),
    appliedKeys: [],
    events: [],
  };
  event(
    r,
    "run.created",
    undefined,
    `${decision.engines.join(",") || "backstage-task"} / ${decision.profile}`,
  );
  for (const s of plan.skipped)
    event(r, "stage.skipped", s.id, `${s.rule}: ${s.reason}`);
  if (!options.apply) return { ...r, dryRun: true };
  return locked(root, () => {
    save(root, r);
    return r;
  });
}

function node(r: RunRecord, id: string): StageNode {
  const n = r.plan.nodes.find((x) => x.id === id);
  if (!n) throw Error(`Run ${r.id} has no stage '${id}'`);
  return n;
}

export function readyStages(r: RunRecord) {
  return topoOrder(r.plan.nodes).filter((id) => {
    const s = r.stages[id];
    if (
      !["pending", "awaiting_input", "awaiting_approval", "failed"].includes(
        s.state,
      )
    )
      return false;
    return node(r, id).dependsOn.every((d) =>
      DONE.includes(r.stages[d]?.state),
    );
  });
}

/** Re-validates time- and revision-bound state; called on status, resume and advance. */
function revalidate(root: string, cfg: Config, r: RunRecord, resuming = false) {
  const changes: string[] = [];
  // Unknown mutations: on resume, a mutating stage still running was interrupted.
  for (const n of resuming ? r.plan.nodes : []) {
    const s = r.stages[n.id];
    if (n.mutates && s.state === "running" && s.commit === "prepared") {
      s.state = "blocked";
      s.commit = "unknown";
      s.reason =
        "interrupted mid-mutation: the write may or may not have happened; inspect the working tree and record the outcome explicitly";
      changes.push(`${n.id}: unknown mutation -> blocked`);
      event(r, "stage.blocked", n.id, "unknown mutation");
    }
  }
  const a = r.approval;
  if (a) {
    const reasons: string[] = [];
    if (Date.parse(a.expiresAt) <= Date.now()) reasons.push("approval expired");
    if (a.policyVersion !== POLICY_VERSION)
      reasons.push("policy version changed");
    const approved = approvedArtifact(r);
    if (!approved || approved.contentHash !== a.artifactHash)
      reasons.push("approved artifact changed");
    else {
      // Re-hash the file on disk: editing the approved artifact invalidates approval.
      let current: string | null = null;
      try {
        current = digest(readFileSync(scoped(root, approved.path)));
      } catch {
        current = null;
      }
      if (current !== a.artifactHash)
        reasons.push("approved artifact file changed or is missing on disk");
    }
    const implementationStarted = [
      "running",
      "blocked",
      "verified",
      "completed_with_limitations",
    ].includes(r.stages.implementation?.state ?? "");
    if (!implementationStarted && head(root) !== a.baseRevision)
      reasons.push("base revision changed before implementation");
    if (a.digest !== approvalDigest(r, a.artifactHash, a.baseRevision))
      reasons.push("approval digest does not match this run");
    const signed = signedTaskProblem(root, cfg, r);
    if (signed) reasons.push(signed);
    if (reasons.length) {
      delete r.approval;
      invalidateFrom(r, "approval", reasons.join("; "));
      changes.push(`approval invalidated: ${reasons.join("; ")}`);
    }
  }
  return changes;
}

function latestArtifactHash(r: RunRecord, stage: string) {
  return r.stages[stage]?.artifacts.at(-1)?.contentHash;
}

/** The artifact a human approves: the latest proposal, else the latest plan. */
function approvedArtifact(r: RunRecord) {
  return r.stages.proposal?.artifacts.at(-1) ?? r.stages.plan?.artifacts.at(-1);
}

/** Digest a human approves: run, request, artifact, base revision and policy. */
export function approvalDigest(
  r: RunRecord,
  artifactHash: string,
  baseRevision: string,
) {
  return digest(
    json([r.id, r.route.request, artifactHash, baseRevision, POLICY_VERSION]),
  );
}

/**
 * With SSH-signed approvals configured, a run's approval also needs a linked task
 * whose committed signed approval verifies (local run state alone is forgeable).
 */
function signedTaskProblem(
  root: string,
  cfg: Config,
  r: RunRecord,
): string | null {
  if (!signingEnabled(cfg)) return null;
  if (!r.linkedTask)
    return "signed approvals are configured: link a signed, approved task with --task";
  try {
    const v = verifyApprovals(root, cfg, { task: r.linkedTask });
    return v.status === "pass" && v.verified > 0
      ? null
      : `linked task's signed approval does not verify`;
  } catch (error) {
    return `linked task's signed approval does not verify: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Current approval request for a human: what will be approved and its digest. */
export function pendingApproval(root: string, r: RunRecord) {
  const art = approvedArtifact(r);
  if (!art) return null;
  const base = head(root);
  return {
    artifact: art.path,
    artifactHash: art.contentHash,
    baseRevision: base,
    digest: approvalDigest(r, art.contentHash, base),
  };
}

/**
 * Records a human approval of a run. Callers must have confirmed a human at the
 * controlling terminal (the CLI uses the same challenge as task approval).
 */
export function approveRun(
  root: string,
  cfg: Config,
  id: string,
  args: { approve?: string; interactive?: boolean },
) {
  return locked(root, () => {
    const r = loadRun(root, id);
    if (r.status === "cancelled") throw Error("Run is cancelled");
    revalidate(root, cfg, r);
    const s = r.stages.approval;
    if (!s || s.state === "skipped")
      throw Error("This run has no approval stage");
    if (!args.interactive)
      throw Error(
        "Run approval needs a human at the controlling terminal: backstage workflows approve run-ID",
      );
    const pending = pendingApproval(root, r);
    if (!pending)
      throw Error(
        "Nothing to approve yet: record a plan or proposal artifact first",
      );
    const waits = node(r, "approval").dependsOn.filter(
      (d) => !DONE.includes(r.stages[d]?.state),
    );
    if (waits.length) throw Error(`Approval waits for: ${waits.join(", ")}`);
    if (args.approve !== pending.digest)
      throw Error(`Approval requires the current digest ${pending.digest}`);
    // The file must still hold the reviewed content.
    if (
      digest(readFileSync(scoped(root, pending.artifact))) !==
      pending.artifactHash
    )
      throw Error(
        "The artifact on disk differs from the recorded version; record it again before approval",
      );
    const signed = signedTaskProblem(root, cfg, r);
    if (signed) throw Error(signed);
    r.approval = {
      schema: "backstage.approval/v1",
      actor: "human-terminal",
      scope: r.route.request,
      artifactHash: pending.artifactHash,
      baseRevision: pending.baseRevision,
      policyVersion: POLICY_VERSION,
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS).toISOString(),
      digest: pending.digest,
      invalidateWhen: [
        "artifact hash or file content changes",
        "base revision changes before implementation",
        "policy version changes",
        "expiry",
        ...(signingEnabled(cfg)
          ? ["linked signed task approval no longer verifies"]
          : []),
      ],
      ...(r.linkedTask ? { taskId: r.linkedTask } : {}),
    };
    s.state = "verified";
    s.updatedAt = new Date().toISOString();
    event(r, "approval.granted", "approval", pending.digest.slice(0, 12));
    r.status = summarize(r);
    save(root, r);
    return { id: r.id, approval: r.approval, next: readyStages(r) };
  });
}

/** Resets a stage and every stage downstream of it (never confirmed writes' keys). */
function invalidateFrom(r: RunRecord, stage: string, reason: string) {
  const downstream = new Set<string>([stage]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of r.plan.nodes)
      if (!downstream.has(n.id) && n.dependsOn.some((d) => downstream.has(d))) {
        downstream.add(n.id);
        grew = true;
      }
  }
  for (const id of downstream) {
    const s = r.stages[id];
    if (!s || s.state === "skipped") continue;
    s.generation = (s.generation ?? 0) + 1;
    if (
      s.commit === "unknown" ||
      (s.state === "running" && s.commit === "prepared")
    ) {
      // An unresolved mutation stays blocked until a human records its outcome.
      s.state = "blocked";
      s.commit = "unknown";
      s.reason = `unknown mutation state; upstream change (${reason}) also requires re-approval`;
      continue;
    }
    if (s.commit === "committed") {
      // Confirmed writes are not re-run; they are flagged for re-review instead.
      s.state = "awaiting_input";
      s.reason = `upstream change (${reason}); confirmed write kept, re-verify against the new approval`;
    } else {
      s.state = "pending";
      s.reason = `reset: ${reason}`;
    }
  }
  if (
    downstream.has("approval") &&
    r.stages.approval &&
    r.stages.approval.state !== "skipped"
  )
    r.stages.approval.state = "awaiting_approval";
  event(
    r,
    downstream.has("approval") ? "approval.invalidated" : "stages.reset",
    stage,
    reason,
  );
}

export type AdvanceArgs = {
  stage: string;
  outcome?:
    | "start"
    | "verified"
    | "failed"
    | "completed_with_limitations"
    | "blocked";
  artifact?: string;
  evidence?: string;
  note?: string;
  idempotencyKey?: string;
  /** Mutating stages: confirm the write happened (after an unknown-mutation block). */
  confirmWrite?: boolean;
};

function fileRecord(root: string, rel: string) {
  const clean = rel.replace(/^\.\//, "");
  const buf = readFileSync(scoped(root, clean));
  if (!buf.length) throw Error(`${clean} is empty`);
  return { path: clean, sha256: digest(buf) };
}

/** Resets every stage downstream of `stage` (not the stage itself). */
function invalidateDownstream(r: RunRecord, stage: string, reason: string) {
  const reach = new Set<string>();
  let frontier = [stage];
  while (frontier.length) {
    const next = r.plan.nodes
      .filter(
        (n) =>
          n.dependsOn.some((d) => frontier.includes(d)) && !reach.has(n.id),
      )
      .map((n) => n.id);
    for (const id of next) reach.add(id);
    frontier = next;
  }
  if (reach.has("approval")) delete r.approval;
  for (const n of r.plan.nodes.filter((x) => x.dependsOn.includes(stage)))
    invalidateFrom(r, n.id, reason);
}

export function advanceRun(
  root: string,
  cfg: Config,
  id: string,
  args: AdvanceArgs,
) {
  return locked(root, () => {
    const r = loadRun(root, id);
    if (r.status === "cancelled") throw Error("Run is cancelled");
    revalidate(root, cfg, r);
    const n = node(r, args.stage);
    const s = r.stages[n.id];
    const key =
      args.idempotencyKey ??
      `${s.idempotencyKey}:g${s.generation ?? 0}:a${s.attempts}:${args.outcome ?? "verified"}:${args.artifact ?? ""}:${args.evidence ?? ""}`;
    if (r.appliedKeys.includes(key))
      return { run: r, replay: true, stage: n.id, state: s.state };
    if (s.state === "skipped")
      throw Error(
        `Stage '${n.id}' was skipped (${s.reason}); it cannot be advanced`,
      );
    if (DONE.includes(s.state) && args.outcome !== "start")
      throw Error(`Stage '${n.id}' is already ${s.state}`);
    const blockedDeps = n.dependsOn.filter(
      (d) => !DONE.includes(r.stages[d]?.state),
    );
    if (blockedDeps.length)
      throw Error(`Stage '${n.id}' waits for: ${blockedDeps.join(", ")}`);
    if (
      s.state === "blocked" &&
      s.commit === "unknown" &&
      !args.confirmWrite &&
      args.outcome !== "failed"
    )
      throw Error(
        `Stage '${n.id}' has an unknown mutation state. Inspect the working tree, then re-run with --confirm-write (the write happened) or --outcome failed (it did not).`,
      );
    const now = new Date().toISOString();
    const outcome = args.outcome ?? "verified";
    if (n.kind === "approval")
      throw Error(
        "Approval stages complete only when a human runs backstage workflows approve run-ID at the terminal",
      );
    if (outcome === "start") {
      if (DONE.includes(s.state))
        // Re-running a completed stage invalidates everything that depended on it.
        invalidateDownstream(r, n.id, `stage '${n.id}' was re-run`);
      s.state = "running";
      s.attempts++;
      if (n.mutates) s.commit = "prepared";
      event(r, "stage.started", n.id);
    } else if (outcome === "failed" || outcome === "blocked") {
      s.state = outcome;
      s.generation = (s.generation ?? 0) + 1;
      if (n.mutates && s.commit !== "committed") s.commit = undefined;
      s.reason = args.note ?? outcome;
      event(r, `stage.${outcome}`, n.id, args.note);
    } else {
      const done = completeStage(root, r, n, args);
      s.state =
        done.limited && outcome === "verified"
          ? "completed_with_limitations"
          : outcome;
      if (done.reason) s.reason = done.reason;
      if (n.mutates) s.commit = "committed";
      event(r, "stage.completed", n.id, s.state);
    }
    if (args.note) s.note = args.note;
    s.updatedAt = now;
    r.appliedKeys.push(key);
    r.status = summarize(r);
    save(root, r);
    return {
      run: r,
      replay: false,
      stage: n.id,
      state: s.state,
      next: readyStages(r),
    };
  });
}

function completeStage(
  root: string,
  r: RunRecord,
  n: StageNode,
  args: AdvanceArgs,
) {
  const s = r.stages[n.id];
  let limited = false;
  let reason: string | undefined;
  if (args.artifact) {
    const f = fileRecord(root, args.artifact);
    s.artifacts.push({
      schema: "backstage.artifact/v1",
      id: `${n.id}:${f.sha256.slice(0, 12)}`,
      type: n.id,
      schemaVersion: 1,
      contentHash: f.sha256,
      path: f.path,
      producingStage: n.id,
      sourceRevision: head(root),
      dependencies: n.dependsOn,
      privacy: "internal",
      createdAt: new Date().toISOString(),
      verification:
        n.kind === "deterministic" ? "machine-observed" : "model-judgment",
      ...(n.kind === "simulation" ? { synthetic: true } : {}),
    });
  }
  if (args.evidence)
    s.evidence.push({
      ...fileRecord(root, args.evidence),
      at: new Date().toISOString(),
    });

  if (n.kind === "review") {
    const reviewed = reviewedArtifactHash(r, n.id);
    if (!reviewed)
      throw Error(
        `Review stage '${n.id}' needs the reviewed artifact recorded first (${n.id === "plan-review" ? "plan" : "implementation"})`,
      );
    const profileRank = EXECUTION_PROFILES.indexOf(r.route.profile);
    const requireIndependent =
      profileRank >= EXECUTION_PROFILES.indexOf("advanced") ||
      ["high", "critical"].includes(r.route.risk.level);
    const gate = reviewGate(root, r.id, n.id, {
      requireIndependent,
      currentArtifactHash: reviewed,
    });
    if (!gate.passed)
      throw Error(
        `Review gate for '${n.id}' did not pass: ${gate.reasons.join("; ")}. Record findings with backstage review record and resolve them.`,
      );
    if (gate.limited) {
      limited = true;
      reason = `review recorded as '${gate.independence}', not independent (max ${PROFILE_MAX_ROUNDS[r.route.profile]} rounds)`;
    }
  } else if (n.kind === "simulation") {
    limited = true;
    reason =
      "simulation output is a model-generated hypothesis, never evidence";
  } else if (n.kind === "deterministic") {
    if (n.phase === "checks" && !args.evidence)
      throw Error(
        "Checks need --evidence: a file with the commands run and their exit codes",
      );
  } else if (n.kind === "model" && !args.artifact && !args.evidence) {
    throw Error(`Stage '${n.id}' needs --artifact or --evidence`);
  }
  if (n.id === "final-evidence") {
    const unresolved = Object.entries(r.stages)
      .filter(([, x]) => x.state === "completed_with_limitations")
      .map(([k]) => k);
    if (unresolved.length) {
      limited = true;
      reason = `limitations carried from: ${unresolved.join(", ")}`;
    }
  }
  return { limited, reason };
}

/** The artifact a review stage must be bound to. */
export function reviewedArtifactHash(r: RunRecord, stage: string) {
  if (stage === "plan-review") return latestArtifactHash(r, "plan");
  if (stage === "implementation-review")
    return (
      latestArtifactHash(r, "remediation") ??
      latestArtifactHash(r, "implementation")
    );
  return undefined;
}

function summarize(r: RunRecord): RunRecord["status"] {
  const states = Object.values(r.stages).map((s) => s.state);
  if (states.some((s) => s === "blocked" || s === "failed")) return "blocked";
  if (states.every((s) => DONE.includes(s)))
    return states.includes("completed_with_limitations")
      ? "completed_with_limitations"
      : "verified";
  return "active";
}

export function runStatus(
  root: string,
  cfg: Config,
  id: string,
  persist = false,
) {
  const work = () => {
    const r = loadRun(root, id);
    const changes = revalidate(root, cfg, r, persist);
    r.status = r.status === "cancelled" ? r.status : summarize(r);
    if (persist && changes.length) save(root, r);
    return {
      id: r.id,
      status: r.status,
      request: r.route.request,
      engines: r.route.engines,
      profile: r.route.profile,
      risk: r.route.risk.level,
      ready: readyStages(r),
      stages: Object.fromEntries(
        Object.entries(r.stages).map(([k, v]) => [
          k,
          { state: v.state, ...(v.reason ? { reason: v.reason } : {}) },
        ]),
      ),
      approval: r.approval ?? null,
      pendingApproval:
        r.stages.approval &&
        r.stages.approval.state !== "skipped" &&
        !r.approval
          ? pendingApproval(root, r)
          : null,
      changes,
    };
  };
  return persist ? locked(root, work) : work();
}

/**
 * Resume after an interruption: re-validates revision, scope and approvals, marks
 * mutating stages left running as unknown mutations (blocked), and returns the next
 * stages. Only call this when the previous process is gone.
 */
export const resumeRun = (root: string, cfg: Config, id: string) =>
  runStatus(root, cfg, id, true);

export function cancelRun(root: string, id: string) {
  return locked(root, () => {
    const r = loadRun(root, id);
    for (const s of Object.values(r.stages))
      if (
        ["pending", "awaiting_input", "awaiting_approval", "running"].includes(
          s.state,
        )
      ) {
        if (s.state === "running" && s.commit === "prepared")
          s.commit = "unknown";
        s.state = "cancelled";
      }
    r.status = "cancelled";
    event(r, "run.cancelled");
    save(root, r);
    return { id: r.id, status: r.status };
  });
}

export function listRuns(root: string) {
  const dir = scoped(root, ".backstage/runs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^run-[0-9a-f]{8}\.json$/.test(f))
    .map((f) => {
      try {
        const r = local<RunRecord>(
          root,
          `runs/${f}`,
          null as unknown as RunRecord,
        );
        return {
          id: r.id,
          status: r.status,
          createdAt: r.createdAt,
          request: r.route.request.slice(0, 80),
          engines: r.route.engines,
          profile: r.route.profile,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b?.createdAt).localeCompare(String(a?.createdAt)));
}
