import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import type { Config } from "../core/config";
import { atomic, json, local, scoped } from "../core/io";
import {
  type ExecutionProfile,
  POLICY_VERSION,
  type RiskFlag,
  type RiskLevel,
  type RouteDecision,
} from "./contracts";

/**
 * Task-scoped consultation receipts.
 *
 * A receipt records that an agent consulted Backstage's router for a request: it
 * binds the workspace, the policy version, the routed intent/engines, the risk
 * level, an optional plan digest, the execution profile and an expiry. Receipts
 * live in private state under `.backstage/receipts/<id>.json`.
 *
 * Trust boundary: a receipt is only *enforced* at trusted boundaries — the agent
 * lifecycle hooks (`dispatchAgentHook`) that a client runs before a tool call. A
 * receipt is evidence of consultation, never an authorization: it does not replace
 * human approvals, quality gates or security policy, and a client without a
 * blocking hook (or an unrestricted shell) can ignore it entirely. Managed
 * instructions and hooks are not a sandbox.
 */

export type ConsultationReceipt = {
  schema: "backstage.receipt/v1";
  id: string;
  /** Client session that consulted, when known (a CLI-issued receipt has none). */
  sessionId?: string;
  /** Real path of the workspace root the receipt is valid for. */
  workspace: string;
  policyVersion: string;
  taskId: string;
  /** First 200 characters of the routed request (for display only). */
  request: string;
  intents: string[];
  engines: string[];
  risk: { level: RiskLevel; flags: RiskFlag[] };
  planDigest?: string;
  profile: ExecutionProfile;
  executionAllowed: boolean;
  issuedAt: string;
  expiresAt: string;
  invalidated?: { at: string; reason: string };
};

const DIR = ".backstage/receipts";
const ID = /^rcpt-[0-9a-f]{16}$/;
const KEEP = 50;
const RISK_ORDER: RiskLevel[] = ["low", "medium", "high", "critical"];

/** Receipt lifetime in minutes (`orchestration.consultationTtlMinutes`, default 120). */
export function receiptTtlMinutes(cfg: Config) {
  const ttl = cfg.orchestration?.consultationTtlMinutes;
  return typeof ttl === "number" && Number.isFinite(ttl) && ttl > 0
    ? Math.min(ttl, 1440)
    : 120;
}

function workspaceOf(root: string) {
  try {
    return realpathSync(root);
  } catch {
    return root;
  }
}

/** Reads every well-formed receipt file (newest first). Never throws. */
export function listReceipts(root: string): ConsultationReceipt[] {
  let dir: string;
  try {
    dir = scoped(root, DIR);
  } catch {
    return [];
  }
  if (!existsSync(dir)) return [];
  const out: ConsultationReceipt[] = [];
  for (const name of readdirSync(dir)) {
    const id = name.replace(/\.json$/, "");
    if (!name.endsWith(".json") || !ID.test(id)) continue;
    try {
      const r = local<ConsultationReceipt | null>(
        root,
        `receipts/${name}`,
        null,
      );
      if (r && r.schema === "backstage.receipt/v1" && r.id === id) out.push(r);
    } catch {
      // A corrupt receipt is simply not a receipt.
    }
  }
  return out.sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
}

/** Why a receipt is not valid right now, or null when it is valid. */
export function receiptProblem(
  root: string,
  cfg: Config,
  r: ConsultationReceipt,
  options: {
    sessionId?: string;
    riskLevel?: RiskLevel;
    planDigest?: string;
    now?: number;
  } = {},
): string | null {
  const now = options.now ?? Date.now();
  if (r.invalidated) return `invalidated: ${r.invalidated.reason}`;
  if (r.workspace !== workspaceOf(root)) return "issued for another workspace";
  if (r.policyVersion !== POLICY_VERSION) return "policy version changed";
  const issued = Date.parse(r.issuedAt);
  const expires = Date.parse(r.expiresAt);
  if (!Number.isFinite(issued) || !Number.isFinite(expires))
    return "malformed timestamps";
  if (issued > now + 60_000) return "issued in the future";
  // A shortened TTL in configuration also shortens receipts already issued.
  const limit = Math.min(expires, issued + receiptTtlMinutes(cfg) * 60_000);
  if (now >= limit) return "expired";
  if (options.sessionId && r.sessionId && r.sessionId !== options.sessionId)
    return "issued for another session";
  if (
    options.riskLevel &&
    RISK_ORDER.indexOf(options.riskLevel) > RISK_ORDER.indexOf(r.risk.level)
  )
    return `risk increased from ${r.risk.level} to ${options.riskLevel}`;
  if (options.planDigest && r.planDigest && options.planDigest !== r.planDigest)
    return "plan changed";
  return null;
}

/**
 * Issues a receipt for a routing decision. Writes only private state. Old receipts
 * beyond the newest 50 are pruned.
 */
export function issueReceipt(
  root: string,
  cfg: Config,
  args: { sessionId?: string; decision: RouteDecision; planDigest?: string },
): ConsultationReceipt {
  const d = args.decision;
  const now = Date.now();
  const receipt: ConsultationReceipt = {
    schema: "backstage.receipt/v1",
    id: `rcpt-${randomBytes(8).toString("hex")}`,
    ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    workspace: workspaceOf(root),
    policyVersion: POLICY_VERSION,
    taskId: d.taskId,
    request: d.request.slice(0, 200),
    intents: d.intents.map((i) => i.engine),
    engines: [...d.engines],
    risk: { level: d.risk.level, flags: [...d.risk.flags] },
    ...(args.planDigest ? { planDigest: args.planDigest } : {}),
    profile: d.profile,
    executionAllowed: d.executionAllowed,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + receiptTtlMinutes(cfg) * 60_000).toISOString(),
  };
  atomic(root, `${DIR}/${receipt.id}.json`, json(receipt));
  for (const old of listReceipts(root).slice(KEEP))
    atomic(root, `${DIR}/${old.id}.json`, null);
  return receipt;
}

/**
 * Returns the newest receipt that is unexpired, bound to this workspace and the
 * current policy version (and, when given, this session, a risk level no higher
 * than the receipt's, and the same plan digest); otherwise null.
 */
export function validReceipt(
  root: string,
  cfg: Config,
  sessionId?: string,
  expect: { riskLevel?: RiskLevel; planDigest?: string } = {},
): ConsultationReceipt | null {
  for (const r of listReceipts(root))
    if (receiptProblem(root, cfg, r, { sessionId, ...expect }) === null)
      return r;
  return null;
}

/**
 * Invalidates every live receipt (scope or risk changed). Receipts are kept with an
 * `invalidated` marker for audit rather than deleted. Returns how many changed.
 */
export function invalidateReceipts(root: string, reason: string): number {
  let count = 0;
  const at = new Date().toISOString();
  for (const r of listReceipts(root)) {
    if (r.invalidated) continue;
    r.invalidated = { at, reason: reason.slice(0, 200) };
    atomic(root, `${DIR}/${r.id}.json`, json(r));
    count++;
  }
  return count;
}
