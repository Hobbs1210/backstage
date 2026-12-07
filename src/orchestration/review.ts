import { randomUUID } from "node:crypto";
import { atomic, digest, json, local, locked } from "../core/io";
import {
  type ExecutionProfile,
  FINDING_STATUSES,
  type Finding,
  type FindingStatus,
  type ReviewerProvenance,
  SEVERITIES,
  type Severity,
} from "./contracts";

/**
 * Elephant-Goldfish review resolution, inherited by every engine.
 *
 * The Elephant (the drafting agent) owns the artifact and resolutions; a Goldfish
 * reviewer receives immutable artifact versions and emits findings only. Independence
 * is claimed only when isolation was observed (a distinct reviewer session plus
 * isolation evidence); otherwise the review is labeled `independent_review_unavailable`
 * or `self-review`, never independent.
 */

export type ReviewLedger = {
  schema: "backstage.review-ledger/v1";
  runId: string;
  authorSession?: string;
  findings: Finding[];
  rounds: Record<
    string,
    {
      round: number;
      artifactHash: string;
      newFindings: number;
      reviewer: ReviewerProvenance;
      at: string;
    }[]
  >;
};

export const DEFAULT_MAX_ROUNDS = 3;
export const PROFILE_MAX_ROUNDS: Record<ExecutionProfile, number> = {
  micro: 1,
  quick: 2,
  standard: 3,
  advanced: 3,
  comprehensive: 3,
};

const ledgerPath = (runId: string) => `runs/${runId}.findings.json`;

export function loadLedger(root: string, runId: string): ReviewLedger {
  return local<ReviewLedger>(root, ledgerPath(runId), {
    schema: "backstage.review-ledger/v1",
    runId,
    findings: [],
    rounds: {},
  });
}

function saveLedger(root: string, ledger: ReviewLedger) {
  atomic(root, `.backstage/${ledgerPath(ledger.runId)}`, json(ledger));
}

/** Downgrades unverifiable independence claims. */
export function verifyIndependence(
  reviewer: ReviewerProvenance,
  authorSession?: string,
): ReviewerProvenance {
  if (reviewer.independence !== "independent") return reviewer;
  if (!reviewer.sessionId || !reviewer.isolationEvidence?.trim())
    return {
      ...reviewer,
      independence: "independent_review_unavailable",
      isolationEvidence:
        "no reviewer session id or isolation evidence was supplied; independence not verified",
    };
  if (authorSession && reviewer.sessionId === authorSession)
    return {
      ...reviewer,
      independence: "self-review",
      isolationEvidence: "reviewer session equals the author session",
    };
  return reviewer;
}

const norm = (s = "") =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
/** Equivalence key for deduplication: location plus normalized requirement/recommendation. */
export function findingKey(
  f: Pick<Finding, "location" | "requirement" | "recommendation" | "evidence">,
) {
  return digest(
    json([
      norm(f.location),
      norm(f.requirement),
      norm(f.recommendation).slice(0, 160),
    ]),
  ).slice(0, 16);
}

export type FindingInput = {
  location?: string;
  evidence: string;
  severity: Severity;
  confidence?: "high" | "medium" | "low";
  requirement?: string;
  recommendation: string;
  verification?: string;
  source?: Finding["source"];
};

function assertFinding(f: FindingInput, i: number) {
  if (!f || typeof f !== "object" || Array.isArray(f))
    throw Error(`finding ${i}: not an object`);
  if (!(SEVERITIES as readonly string[]).includes(f.severity))
    throw Error(
      `finding ${i}: severity must be one of ${SEVERITIES.join(", ")}`,
    );
  for (const k of ["evidence", "recommendation"] as const)
    if (typeof f[k] !== "string" || !f[k].trim())
      throw Error(`finding ${i}: ${k} is required (string)`);
  for (const k of ["location", "requirement", "verification"] as const)
    if (f[k] !== undefined && typeof f[k] !== "string")
      throw Error(`finding ${i}: ${k} must be a string`);
  if (
    f.confidence !== undefined &&
    !["high", "medium", "low"].includes(f.confidence)
  )
    throw Error(`finding ${i}: confidence must be high, medium, or low`);
  if (f.evidence.length > 8000 || f.recommendation.length > 8000)
    throw Error(
      `finding ${i}: evidence and recommendation are limited to 8000 characters`,
    );
}

/**
 * Records one review round for a stage. Equivalent findings are merged; findings
 * bound to an older artifact hash for the same stage become `stale` (never reused as
 * current); convergence is reported when a round adds no new findings.
 */
export function recordReview(
  root: string,
  runId: string,
  stage: string,
  artifactHash: string,
  reviewer: ReviewerProvenance,
  inputs: FindingInput[],
  options: { maxRounds?: number; authorSession?: string } = {},
) {
  if (!/^[0-9a-f]{64}$/.test(artifactHash))
    throw Error("Review must name the immutable artifact by its SHA-256 hash");
  inputs.forEach(assertFinding);
  return locked(root, () => {
    const ledger = loadLedger(root, runId);
    // The author session is fixed by the first round; later rounds cannot rewrite it.
    if (options.authorSession && !ledger.authorSession)
      ledger.authorSession = options.authorSession;
    const checked = verifyIndependence(reviewer, ledger.authorSession);
    const rounds = ledger.rounds[stage] ?? [];
    const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;
    const round = rounds.length + 1;
    if (round > maxRounds)
      throw Error(
        `Stage '${stage}' reached its review round limit (${maxRounds}); escalate unresolved findings to the user instead of re-reviewing`,
      );
    for (const f of ledger.findings)
      if (
        f.round > 0 &&
        stageOf(f) === stage &&
        f.artifactHash !== artifactHash &&
        f.status === "open"
      )
        f.status = "stale";
    let added = 0;
    for (const input of inputs) {
      const key = findingKey(input);
      const twin = ledger.findings.find(
        (f) =>
          stageOf(f) === stage && f.id.endsWith(key) && f.status !== "stale",
      );
      if (twin) {
        twin.duplicates = [
          ...new Set([...(twin.duplicates ?? []), `${stage}:r${round}`]),
        ];
        if (rankSeverity(input.severity) < rankSeverity(twin.severity))
          twin.severity = input.severity;
        continue;
      }
      added++;
      ledger.findings.push({
        schema: "backstage.finding/v1",
        id: `${stage}:${randomUUID().slice(0, 4)}:${key}`,
        artifactHash,
        ...(input.location ? { location: input.location } : {}),
        evidence: input.evidence,
        severity: input.severity,
        confidence: input.confidence ?? "medium",
        ...(input.requirement ? { requirement: input.requirement } : {}),
        recommendation: input.recommendation,
        status: "open",
        ...(input.verification ? { verification: input.verification } : {}),
        reviewer: checked,
        round,
        source: input.source ?? "review",
      });
    }
    rounds.push({
      round,
      artifactHash,
      newFindings: added,
      reviewer: checked,
      at: new Date().toISOString(),
    });
    ledger.rounds[stage] = rounds;
    saveLedger(root, ledger);
    return {
      stage,
      round,
      added,
      converged: round > 1 && added === 0,
      independence: checked.independence,
      blocking: blockingFindings(ledger, stage).map((f) => f.id),
    };
  });
}

function stageOf(f: Finding) {
  return f.id.split(":")[0];
}
const rankSeverity = (s: Severity) => SEVERITIES.indexOf(s);

/** Open or accepted critical/high findings block protected work. */
export function blockingFindings(ledger: ReviewLedger, stage?: string) {
  return ledger.findings.filter(
    (f) =>
      (stage === undefined || stageOf(f) === stage) &&
      (f.status === "open" || f.status === "accepted") &&
      (f.severity === "critical" || f.severity === "high"),
  );
}

/**
 * Resolves a finding. Rejection needs a reason (traceability); `verified` needs a
 * verification method; status never moves backward from verified.
 */
export function resolveFinding(
  root: string,
  runId: string,
  id: string,
  status: FindingStatus,
  response: string,
  by = "elephant",
) {
  if (
    !(FINDING_STATUSES as readonly string[]).includes(status) ||
    status === "open" ||
    status === "stale"
  )
    throw Error("Resolve to accepted, fixed, rejected, or verified");
  if (!response?.trim())
    throw Error("A resolution must record a response or reason");
  return locked(root, () => {
    const ledger = loadLedger(root, runId);
    const exact = ledger.findings.find((x) => x.id === id);
    const suffix = ledger.findings.filter((x) => x.id.endsWith(`:${id}`));
    if (!exact && suffix.length > 1)
      throw Error(`Ambiguous finding '${id}'; use the full id`);
    const f = exact ?? suffix[0];
    if (!f) throw Error(`Unknown finding '${id}'`);
    if (f.status === "verified") throw Error("Finding is already verified");
    if (f.status === "stale")
      throw Error(
        "Finding is stale (its artifact changed); re-review the current artifact instead",
      );
    if (
      f.severity === "critical" &&
      status === "rejected" &&
      response.trim().length < 20
    )
      throw Error(
        "Rejecting a critical finding needs a reasoned response (at least 20 characters)",
      );
    f.status = status;
    f.resolution = {
      by,
      at: new Date().toISOString(),
      response: response.trim(),
    };
    saveLedger(root, ledger);
    return f;
  });
}

/** Summary used by the lifecycle gate for a review stage. */
export function reviewGate(
  root: string,
  runId: string,
  stage: string,
  options: { requireIndependent: boolean; currentArtifactHash?: string },
) {
  const ledger = loadLedger(root, runId);
  const rounds = ledger.rounds[stage] ?? [];
  const last = rounds.at(-1);
  const blocking = blockingFindings(ledger, stage);
  const reasons: string[] = [];
  if (!last) reasons.push("no review round recorded");
  if (
    last &&
    options.currentArtifactHash &&
    last.artifactHash !== options.currentArtifactHash
  )
    reasons.push(
      "the artifact changed after the last review; re-review the changed artifact",
    );
  if (
    last &&
    options.requireIndependent &&
    last.reviewer.independence !== "independent"
  )
    reasons.push(
      `independent review required but the last review is '${last.reviewer.independence}'`,
    );
  if (blocking.length)
    reasons.push(`${blocking.length} unresolved critical/high finding(s)`);
  return {
    stage,
    rounds: rounds.length,
    independence:
      last?.reviewer.independence ?? "independent_review_unavailable",
    blocking: blocking.map((f) => f.id),
    passed: reasons.length === 0,
    limited:
      reasons.length === 0 && last?.reviewer.independence !== "independent",
    reasons,
  };
}
