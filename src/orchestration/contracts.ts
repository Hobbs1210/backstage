/**
 * Shared orchestration contracts (Backstage 2 shared workflow SDK).
 *
 * These types are the narrow interfaces between routing, the shared lifecycle,
 * engines, review, research, simulation, the gateway and evidence. They are
 * persisted as JSON under `.backstage/` and versioned with `schema`.
 */

export const EXECUTION_PROFILES = [
  "micro",
  "quick",
  "standard",
  "advanced",
  "comprehensive",
] as const;
export type ExecutionProfile = (typeof EXECUTION_PROFILES)[number];

/** Risk flags are classified independently of task size. */
export const RISK_FLAGS = [
  "destructive",
  "external-network",
  "production",
  "sensitive-data",
  "public-api",
  "untrusted-dependency",
  "active-security-test",
  "prompt-injection",
] as const;
export type RiskFlag = (typeof RISK_FLAGS)[number];

export type RiskLevel = "low" | "medium" | "high" | "critical";

export type Risk = {
  level: RiskLevel;
  flags: RiskFlag[];
  /** Matched phrases per flag, for explanation. */
  signals: Partial<Record<RiskFlag, string[]>>;
};

export type IntentMatch = {
  engine: string;
  score: number;
  matched: string[];
};

export type SimulationActivation = {
  decision: "offer" | "skip";
  reason: string;
  /** Explicit request does not bypass egress, privacy, resource or cost policy. */
  requiresApproval: boolean;
};

export type ResearchActivation = {
  decision: "recommend" | "available" | "skip";
  reason: string;
};

export type RouteDecision = {
  schema: "backstage.route/v1";
  taskId: string;
  request: string;
  intents: IntentMatch[];
  confidence: number;
  explanation: string[];
  engines: string[];
  profile: ExecutionProfile;
  requiredSkills: string[];
  conditionalSkills: { skill: string; reason: string }[];
  gates: { evidence: string[]; approvals: string[] };
  capabilityRequirements: string[];
  risk: Risk;
  alternatives: { engine: string; score: number }[];
  missingInputs: string[];
  assumptions: string[];
  estimatedBudget: { tokens: number; reviewers: number; wallMinutes: number };
  simulation: SimulationActivation;
  research: ResearchActivation;
  /** Low-confidence intents never route into destructive execution. */
  executionAllowed: boolean;
  overrides: {
    field: string;
    value: string;
    accepted: boolean;
    reason?: string;
  }[];
  stack: string[];
  policyVersion: string;
};

/** Shared lifecycle stage IDs, in order. */
export const LIFECYCLE_STAGES = [
  "intake",
  "context",
  "requirements",
  "plan",
  "simulation",
  "plan-review",
  "proposal",
  "approval",
  "implementation",
  "checks",
  "implementation-review",
  "remediation",
  "final-evidence",
  "memory-update",
] as const;
export type LifecycleStageId = (typeof LIFECYCLE_STAGES)[number];

export const STAGE_STATES = [
  "pending",
  "running",
  "awaiting_input",
  "awaiting_approval",
  "blocked",
  "failed",
  "cancelled",
  "skipped",
  "verified",
  "completed_with_limitations",
] as const;
export type StageState = (typeof STAGE_STATES)[number];

export type StageKind =
  | "deterministic"
  | "model"
  | "review"
  | "approval"
  | "simulation";

export type FailurePolicy = "block" | "retry" | "continue-with-limitations";

export type StageNode = {
  id: string;
  /** Lifecycle stage this node belongs to (engine stages attach to a phase). */
  phase: LifecycleStageId;
  kind: StageKind;
  action: string;
  engine?: string;
  dependsOn: string[];
  idempotencyKey: string;
  timeoutSeconds: number;
  maxRetries: number;
  /** Whether the stage can mutate the working tree or external state. */
  mutates: boolean;
  requiredPermissions: string[];
  completion: string;
  failurePolicy: FailurePolicy;
  /** Present when a profile rule or condition removed the stage. */
  skipped?: { rule: string; reason: string };
  reviewProfiles?: string[];
};

export type Budget = {
  tokens?: number;
  wallSeconds?: number;
  concurrency?: number;
  outputBytes?: number;
  cpuSeconds?: number;
  memoryMb?: number;
  diskMb?: number;
  externalCostUsd?: number;
  /** Where the usage numbers come from. */
  usageSource: "provider-reported" | "estimate" | "none";
  enforcement: "enforced" | "advisory" | "unavailable";
};

export type Artifact = {
  schema: "backstage.artifact/v1";
  id: string;
  type: string;
  schemaVersion: number;
  contentHash: string;
  path: string;
  producingStage: string;
  sourceRevision: string;
  dependencies: string[];
  privacy: "public" | "internal" | "sensitive" | "restricted";
  createdAt: string;
  verification:
    | "unverified"
    | "machine-observed"
    | "model-judgment"
    | "human-approved";
  /** Model-generated hypotheses (simulation) are never evidence. */
  synthetic?: boolean;
};

export type Evidence = {
  schema: "backstage.evidence/v1";
  id: string;
  action: string;
  tool?: string;
  toolVersion?: string;
  inputsHash?: string;
  environment: { platform: string; bun: string; cwd: string };
  startedAt: string;
  endedAt: string;
  exitStatus: number | null;
  resultPath?: string;
  provenance: "machine-observed" | "model-judgment" | "human" | "synthetic";
  redacted: boolean;
};

export type Approval = {
  schema: "backstage.approval/v1";
  actor: string;
  scope: string;
  artifactHash: string;
  baseRevision: string;
  policyVersion: string;
  expiresAt: string;
  digest: string;
  invalidateWhen: string[];
  /** Linked Backstage task (human-terminal approval) that owns this approval. */
  taskId?: string;
};

export const SEVERITIES = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
] as const;
export type Severity = (typeof SEVERITIES)[number];

export const FINDING_STATUSES = [
  "open",
  "accepted",
  "fixed",
  "rejected",
  "verified",
  "stale",
] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export type Finding = {
  schema: "backstage.finding/v1";
  id: string;
  artifactHash: string;
  location?: string;
  evidence: string;
  severity: Severity;
  confidence: "high" | "medium" | "low";
  requirement?: string;
  recommendation: string;
  status: FindingStatus;
  verification?: string;
  reviewer: ReviewerProvenance;
  resolution?: { by: string; at: string; response: string };
  round: number;
  /** Ids of equivalent findings merged into this one. */
  duplicates?: string[];
  source?: "review" | "static-scan" | "dynamic-scan" | "simulation-review";
};

export type ReviewerProvenance = {
  profile: string;
  provider: string;
  version?: string;
  /** Session or subagent identifier observed by the client. */
  sessionId?: string;
  /** Independence is only claimed when isolation was observed. */
  independence:
    | "independent"
    | "independent_review_unavailable"
    | "self-review";
  isolationEvidence?: string;
};

export const POLICY_VERSION = "backstage-policy/2";
