import {
  EXECUTION_PROFILES,
  type ExecutionProfile,
  LIFECYCLE_STAGES,
  type LifecycleStageId,
  type RouteDecision,
  type StageKind,
  type StageNode,
} from "./contracts";
import { engineById, findCycle } from "./engines";

/**
 * The shared lifecycle (shared-workflow-v2). Every engine inherits these stages;
 * profiles may skip a stage only through an explicit, logged rule below, and risk
 * or a required approval re-enables gates that a cheap profile would skip.
 */
type StageDef = {
  kind: StageKind;
  action: string;
  mutates: boolean;
  permissions: string[];
  completion: string;
  timeoutSeconds: number;
  maxRetries: number;
};

export const SHARED_STAGES: Record<LifecycleStageId, StageDef> = {
  intake: {
    kind: "deterministic",
    action: "lifecycle.intake",
    mutates: false,
    permissions: ["workspace.read"],
    completion: "route decision recorded",
    timeoutSeconds: 30,
    maxRetries: 2,
  },
  context: {
    kind: "deterministic",
    action: "lifecycle.context",
    mutates: false,
    permissions: ["workspace.read"],
    completion: "task-scoped context references recorded",
    timeoutSeconds: 120,
    maxRetries: 2,
  },
  requirements: {
    kind: "model",
    action: "lifecycle.requirements",
    mutates: false,
    permissions: ["workspace.read"],
    completion: "requirements artifact with acceptance criteria",
    timeoutSeconds: 1800,
    maxRetries: 0,
  },
  plan: {
    kind: "model",
    action: "lifecycle.plan",
    mutates: false,
    permissions: ["workspace.read"],
    completion: "plan artifact recorded by its hash",
    timeoutSeconds: 1800,
    maxRetries: 0,
  },
  simulation: {
    kind: "simulation",
    action: "simulation.run",
    mutates: false,
    permissions: ["simulation.run", "egress.approved-only"],
    completion: "simulation report labeled hypothetical, or a recorded skip",
    timeoutSeconds: 3600,
    maxRetries: 0,
  },
  "plan-review": {
    kind: "review",
    action: "egm.review.plan",
    mutates: false,
    permissions: ["workspace.read"],
    completion: "Goldfish findings recorded against the plan hash",
    timeoutSeconds: 1800,
    maxRetries: 0,
  },
  proposal: {
    kind: "model",
    action: "lifecycle.proposal",
    mutates: false,
    permissions: ["workspace.read", "preview.write"],
    completion: "proposal or preview artifact recorded by its hash",
    timeoutSeconds: 3600,
    maxRetries: 0,
  },
  approval: {
    kind: "approval",
    action: "lifecycle.approval",
    mutates: false,
    permissions: [],
    completion: "human approval bound to the artifact digest",
    timeoutSeconds: 0,
    maxRetries: 0,
  },
  implementation: {
    kind: "model",
    action: "lifecycle.implementation",
    mutates: true,
    permissions: ["workspace.write"],
    completion: "implementation diff recorded",
    timeoutSeconds: 7200,
    maxRetries: 0,
  },
  checks: {
    kind: "deterministic",
    action: "lifecycle.checks",
    mutates: false,
    permissions: ["workspace.read", "process.run"],
    completion: "check exit codes recorded as evidence",
    timeoutSeconds: 1800,
    maxRetries: 1,
  },
  "implementation-review": {
    kind: "review",
    action: "egm.review.implementation",
    mutates: false,
    permissions: ["workspace.read"],
    completion: "Goldfish findings recorded against the diff hash",
    timeoutSeconds: 1800,
    maxRetries: 0,
  },
  remediation: {
    kind: "model",
    action: "lifecycle.remediation",
    mutates: true,
    permissions: ["workspace.write"],
    completion:
      "every blocking finding fixed, rejected with reason, or escalated",
    timeoutSeconds: 3600,
    maxRetries: 0,
  },
  "final-evidence": {
    kind: "deterministic",
    action: "lifecycle.finalEvidence",
    mutates: false,
    permissions: ["workspace.read"],
    completion: "evidence bundle with machine-observed checks",
    timeoutSeconds: 120,
    maxRetries: 1,
  },
  "memory-update": {
    kind: "deterministic",
    action: "lifecycle.memoryUpdate",
    mutates: false,
    permissions: ["memory.write"],
    completion: "verified decisions stored with provenance",
    timeoutSeconds: 60,
    maxRetries: 1,
  },
};

/** Explicit skip rules: profile -> stage -> rule (id and reason). */
export const SKIP_RULES: Partial<
  Record<ExecutionProfile, Partial<Record<LifecycleStageId, string>>>
> = {
  micro: {
    requirements: "R-MICRO-01 micro tasks state the outcome inline",
    "plan-review":
      "R-MICRO-02 no independent plan review for micro tasks unless risk demands",
    proposal: "R-MICRO-03 no proposal for micro tasks",
    approval: "R-MICRO-04 no approval unless a gate or risk requires it",
    "implementation-review": "R-MICRO-05 no extra reviewer unless risk demands",
    "memory-update": "R-MICRO-06 micro tasks rarely produce durable decisions",
  },
  quick: {
    requirements: "R-QUICK-01 quick tasks state the outcome inline",
    "plan-review": "R-QUICK-02 conditional reviewer: skipped at low risk",
    proposal:
      "R-QUICK-03 no proposal unless the engine requires a design approval",
    approval: "R-QUICK-04 no approval unless a gate or risk requires it",
    "implementation-review":
      "R-QUICK-05 conditional reviewer: skipped at low risk",
  },
  standard: {
    proposal:
      "R-STD-01 proposal only when an engine requires design or architecture approval",
    approval: "R-STD-02 approval only when a gate or risk requires it",
  },
};

/** Gates that risk or an engine approval re-enable regardless of profile rules. */
const RISK_PROTECTED: LifecycleStageId[] = [
  "approval",
  "implementation-review",
  "plan-review",
];

const rank = (p: ExecutionProfile) => EXECUTION_PROFILES.indexOf(p);

export type ComposeOptions = {
  /** Operator decision on an offered simulation. Default: not accepted. */
  simulationAccepted?: boolean;
  motion?: boolean;
};

export type ComposedPlan = {
  schema: "backstage.plan/v1";
  taskId: string;
  profile: ExecutionProfile;
  engines: string[];
  nodes: StageNode[];
  skipped: { id: string; rule: string; reason: string }[];
  deduplicated: { action: string; kept: string; dropped: string }[];
  valid: boolean;
  errors: string[];
};

export function composePlan(
  decision: RouteDecision,
  options: ComposeOptions = {},
): ComposedPlan {
  const profile = decision.profile;
  const rules = SKIP_RULES[profile] ?? {};
  const gated = decision.gates.approvals.length > 0;
  const riskElevated = decision.risk.level !== "low";
  const needsDesignOrArch = decision.gates.approvals.some(
    (a) => a.startsWith("design:") || a.startsWith("architecture:"),
  );
  const skipped: ComposedPlan["skipped"] = [];
  const skipReason = (
    id: LifecycleStageId,
  ): { rule: string; reason: string } | null => {
    if (id === "simulation") {
      if (decision.simulation.decision !== "offer")
        return { rule: "R-SIM-01", reason: decision.simulation.reason };
      if (!options.simulationAccepted)
        return {
          rule: "R-SIM-02",
          reason: "simulation offered but not accepted by the operator",
        };
      return null;
    }
    if (id === "remediation") return null;
    const rule = rules[id];
    if (!rule) return null;
    if (
      RISK_PROTECTED.includes(id) &&
      (riskElevated || (id === "approval" && gated))
    )
      return null;
    if (id === "proposal" && needsDesignOrArch) return null;
    if (id === "approval" && needsDesignOrArch) return null;
    const [ruleId, ...rest] = rule.split(" ");
    return { rule: ruleId, reason: rest.join(" ") };
  };

  const nodes: StageNode[] = [];
  const active = new Map<LifecycleStageId, boolean>();
  for (const id of LIFECYCLE_STAGES) {
    const def = SHARED_STAGES[id];
    const skip = skipReason(id);
    active.set(id, !skip);
    const node: StageNode = {
      id,
      phase: id,
      kind: def.kind,
      action: def.action,
      dependsOn: [],
      idempotencyKey: `${decision.taskId}:${id}`,
      timeoutSeconds: def.timeoutSeconds,
      maxRetries: def.maxRetries,
      mutates: def.mutates,
      requiredPermissions: def.permissions,
      completion: def.completion,
      failurePolicy: def.mutates ? "block" : def.maxRetries ? "retry" : "block",
      ...(skip ? { skipped: skip } : {}),
      ...(def.kind === "review"
        ? {
            reviewProfiles: [
              ...new Set(
                decision.engines.flatMap((e) => engineById(e).reviewProfiles),
              ),
              ...(decision.risk.flags.includes("sensitive-data")
                ? ["security"]
                : []),
            ],
          }
        : {}),
    };
    if (skip) skipped.push({ id, ...skip });
    nodes.push(node);
  }

  // Engine stages, namespaced and deduplicated by action across engines.
  const deduplicated: ComposedPlan["deduplicated"] = [];
  const byAction = new Map<string, string>();
  const engineNodes: StageNode[] = [];
  for (const engineId of decision.engines) {
    const e = engineById(engineId);
    const localIds = new Map<string, string>();
    for (const s of e.stages) {
      const nodeId = `${e.id}.${s.id}`;
      const existing = byAction.get(s.action);
      if (existing) {
        deduplicated.push({
          action: s.action,
          kept: existing,
          dropped: nodeId,
        });
        localIds.set(s.id, existing);
        continue;
      }
      byAction.set(s.action, nodeId);
      localIds.set(s.id, nodeId);
      let skip: { rule: string; reason: string } | undefined;
      if (!active.get(s.phase))
        skip = {
          rule: "R-PHASE-01",
          reason: `phase '${s.phase}' is skipped for this profile`,
        };
      else if (
        s.when === "motion" &&
        !options.motion &&
        !decision.conditionalSkills.some((c) =>
          c.skill.startsWith("emil-skills:"),
        )
      )
        skip = { rule: "R-WHEN-01", reason: "no motion change in scope" };
      else if (
        s.when === "authorized-active-test" &&
        !decision.risk.flags.includes("active-security-test")
      )
        skip = {
          rule: "R-WHEN-02",
          reason:
            "no authorized active security test requested; static checks only",
        };
      const mutates = s.phase === "implementation";
      const node: StageNode = {
        id: nodeId,
        phase: s.phase,
        kind:
          s.phase === "checks" || s.phase === "context"
            ? "deterministic"
            : "model",
        action: s.action,
        engine: e.id,
        dependsOn: (s.dependsOn ?? []).map(
          (d) => localIds.get(d) ?? `${e.id}.${d}`,
        ),
        idempotencyKey: `${decision.taskId}:${nodeId}`,
        timeoutSeconds: 1800,
        maxRetries: mutates ? 0 : 1,
        mutates,
        requiredPermissions: e.permissions,
        completion: `${s.action} artifact recorded`,
        failurePolicy: "block",
        ...(skip ? { skipped: skip } : {}),
      };
      if (skip) skipped.push({ id: nodeId, ...skip });
      engineNodes.push(node);
    }
  }

  // Wire the chain: each active lifecycle node depends on the previous active one and
  // on every active engine node in its phase; engine nodes depend on the active
  // lifecycle node before their phase.
  const order = LIFECYCLE_STAGES as readonly LifecycleStageId[];
  const prevActive = (id: LifecycleStageId) => {
    for (let i = order.indexOf(id) - 1; i >= 0; i--)
      if (active.get(order[i])) return order[i];
    return null;
  };
  for (const n of nodes) {
    if (n.skipped) continue;
    const prev = prevActive(n.phase);
    if (prev) n.dependsOn.push(prev);
    for (const en of engineNodes)
      if (en.phase === n.phase && !en.skipped) n.dependsOn.push(en.id);
  }
  for (const en of engineNodes) {
    if (en.skipped) continue;
    const prev = prevActive(en.phase);
    if (prev) en.dependsOn.unshift(prev);
    en.dependsOn = [...new Set(en.dependsOn)];
  }
  // Engine dependencies on stages skipped by a logged rule inherit that stage's own
  // dependencies, so a skipped phase never leaves a dangling edge.
  const byId = new Map([...nodes, ...engineNodes].map((n) => [n.id, n]));
  const resolveDeps = (deps: string[], seen = new Set<string>()): string[] =>
    deps.flatMap((d) => {
      const dep = byId.get(d);
      if (!dep?.skipped || seen.has(d)) return [d];
      seen.add(d);
      return resolveDeps(dep.dependsOn, seen);
    });
  for (const en of engineNodes)
    if (!en.skipped) en.dependsOn = [...new Set(resolveDeps(en.dependsOn))];
  const all = [...nodes, ...engineNodes];
  const errors = validatePlanNodes(all);
  return {
    schema: "backstage.plan/v1",
    taskId: decision.taskId,
    profile,
    engines: decision.engines,
    nodes: all,
    skipped,
    deduplicated,
    valid: errors.length === 0,
    errors,
  };
}

/** Checks duplicate IDs, missing dependencies, edges into skipped nodes, and cycles. */
export function validatePlanNodes(nodes: StageNode[]) {
  const errors: string[] = [];
  const ids = new Map<string, StageNode>();
  for (const n of nodes) {
    if (ids.has(n.id)) errors.push(`duplicate stage '${n.id}'`);
    ids.set(n.id, n);
  }
  for (const n of nodes) {
    if (n.skipped) continue;
    for (const d of n.dependsOn) {
      const dep = ids.get(d);
      if (!dep) errors.push(`stage '${n.id}' depends on missing '${d}'`);
      else if (dep.skipped)
        errors.push(`stage '${n.id}' depends on skipped '${d}'`);
    }
  }
  const cycle = findCycle(
    nodes
      .filter((n) => !n.skipped)
      .map((n) => ({ id: n.id, dependsOn: n.dependsOn })),
  );
  if (cycle) errors.push(`cycle: ${cycle.join(" -> ")}`);
  return errors;
}

/** Topological order of active nodes (dependencies first). */
export function topoOrder(nodes: StageNode[]): string[] {
  const active = nodes.filter((n) => !n.skipped);
  const deps = new Map(active.map((n) => [n.id, n.dependsOn]));
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const d of deps.get(id) ?? []) if (deps.has(d)) visit(d);
    out.push(id);
  };
  for (const n of active) visit(n.id);
  return out;
}

/** Explains how an engine composes with the shared lifecycle for each profile. */
export function explainEngine(id: string) {
  const e = engineById(id);
  const profiles = Object.fromEntries(
    EXECUTION_PROFILES.map((p) => {
      const fake: RouteDecision = {
        schema: "backstage.route/v1",
        taskId: `explain-${id}-${p}`,
        request: "",
        intents: [{ engine: id, score: 1, matched: [] }],
        confidence: 1,
        explanation: [],
        engines: [id],
        profile: p,
        requiredSkills: e.skills.required,
        conditionalSkills: [],
        gates: {
          evidence: e.qualityGates,
          approvals: e.approval ? [`${e.approval}:${id}`] : [],
        },
        capabilityRequirements: [],
        risk: { level: "low", flags: [], signals: {} },
        alternatives: [],
        missingInputs: [],
        assumptions: [],
        estimatedBudget: { tokens: 0, reviewers: 0, wallMinutes: 0 },
        simulation: {
          decision: "skip",
          reason: "explain",
          requiresApproval: false,
        },
        research: { decision: "available", reason: "explain" },
        executionAllowed: true,
        overrides: [],
        stack: [],
        policyVersion: "",
      };
      const plan = composePlan(fake);
      return [
        p,
        {
          active: topoOrder(plan.nodes),
          skipped: plan.skipped,
          valid: plan.valid,
        },
      ];
    }),
  );
  return {
    engine: e,
    lifecycle: [...LIFECYCLE_STAGES],
    profiles,
    note:
      rank("micro") === 0
        ? "Stages are skipped only by the logged rules shown; risk and required approvals re-enable review and approval gates."
        : "",
  };
}
