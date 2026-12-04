import { existsSync, statSync } from "node:fs";
import { scoped } from "../core/io";
import { estimateTokens } from "../core/tokens";
import { resolveStoreRoot } from "../intelligence/graph";
import { openStore, withStoreReadOnly } from "../storage/db";

const MAX_FILES_CREDITED_PER_CALL = 8;
const DEFAULT_USD_PER_MILLION_INPUT_TOKENS = 3.0;

/**
 * In-memory session deduplication so a file is credited at most once per MCP/CLI session.
 */
const creditedBySession = new Map<string, Set<string>>();

export interface SavingsRecordInput {
  sessionId: string;
  tool: string;
  returnedText: string;
  citedFiles: string[];
}

export interface SavingsSummary {
  today: SavingsBucket;
  last7Days: SavingsBucket;
  allTime: SavingsBucket;
  usdPerMillionTokens: number;
  methodology: string;
}

export interface SavingsBucket {
  calls: number;
  tokensReturned: number;
  baselineTokens: number;
  tokensSaved: number;
  savedPercent: number;
  estimatedUsdSaved: number;
}

function estimateFileBaselineTokens(root: string, relPath: string): number {
  try {
    const abs = scoped(root, relPath);
    if (!existsSync(abs)) return 0;
    const st = statSync(abs);
    if (!st.isFile()) return 0;
    return Math.max(1, Math.ceil(st.size / 4));
  } catch {
    return 0;
  }
}

/**
 * Records an honest, conservative token-savings observation:
 * - Each cited file is credited at most once per session
 * - At most 8 files are credited per call
 * - Savings are floored at 0 (never inflated above raw file read cost)
 */
export function recordSavings(
  root: string,
  input: SavingsRecordInput,
): { tokensReturned: number; baselineTokens: number; tokensSaved: number } {
  const tokensReturned = estimateTokens(input.returnedText);
  let sessionSet = creditedBySession.get(input.sessionId);
  if (!sessionSet) {
    sessionSet = new Set<string>();
    creditedBySession.set(input.sessionId, sessionSet);
  }

  let baselineTokens = 0;
  let filesCredited = 0;
  for (const rel of input.citedFiles) {
    if (filesCredited >= MAX_FILES_CREDITED_PER_CALL) break;
    if (!rel || sessionSet.has(rel)) continue;
    const fileTokens = estimateFileBaselineTokens(root, rel);
    if (fileTokens <= 0) continue;
    sessionSet.add(rel);
    baselineTokens += fileTokens;
    filesCredited++;
  }

  const tokensSaved = Math.max(0, baselineTokens - tokensReturned);
  const now = new Date().toISOString();

  try {
    const db = openStore(root);
    try {
      db.query(
        `INSERT INTO savings_events(session_id, tool, at, tokens_returned, baseline_tokens, tokens_saved, files_credited)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.sessionId,
        input.tool,
        now,
        tokensReturned,
        baselineTokens,
        tokensSaved,
        filesCredited,
      );
      db.query(
        `INSERT INTO savings_totals(scope, calls, tokens_returned, baseline_tokens, tokens_saved, first_seen, last_updated)
         VALUES ('all', 1, ?, ?, ?, ?, ?)
         ON CONFLICT(scope) DO UPDATE SET
           calls = calls + 1,
           tokens_returned = tokens_returned + excluded.tokens_returned,
           baseline_tokens = baseline_tokens + excluded.baseline_tokens,
           tokens_saved = tokens_saved + excluded.tokens_saved,
           last_updated = excluded.last_updated`,
      ).run(tokensReturned, baselineTokens, tokensSaved, now, now);
    } finally {
      db.close();
    }
  } catch {
    // Recording savings must never fail a read-only tool invocation
  }

  return { tokensReturned, baselineTokens, tokensSaved };
}

function toBucket(
  row: {
    calls?: number | null;
    tokens_returned?: number | null;
    baseline_tokens?: number | null;
    tokens_saved?: number | null;
  } | null,
  rate: number,
): SavingsBucket {
  const calls = Number(row?.calls ?? 0);
  const tokensReturned = Number(row?.tokens_returned ?? 0);
  const baselineTokens = Number(row?.baseline_tokens ?? 0);
  const tokensSaved = Number(row?.tokens_saved ?? 0);
  const savedPercent =
    baselineTokens > 0
      ? Math.round((tokensSaved / baselineTokens) * 1000) / 10
      : 0;
  const estimatedUsdSaved =
    Math.round((tokensSaved / 1_000_000) * rate * 10000) / 10000;
  return {
    calls,
    tokensReturned,
    baselineTokens,
    tokensSaved,
    savedPercent,
    estimatedUsdSaved,
  };
}

export function readSavingsSummary(
  root: string,
  usdPerMillionTokens = DEFAULT_USD_PER_MILLION_INPUT_TOKENS,
): SavingsSummary {
  const { storeRoot } = resolveStoreRoot(root);
  const emptyBucket = toBucket(null, usdPerMillionTokens);
  const methodology =
    "Conservative local accounting: each cited file is credited at most once per session (max 8 files/call), baseline = raw file bytes/4, saved = max(0, baseline - returned).";

  const result = withStoreReadOnly(storeRoot, (db) => {
    const todayPrefix = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
    const sevenDaysAgo = new Date(
      Date.now() - 7 * 24 * 60 * 60 * 1000,
    ).toISOString();

    const todayRow = db
      .query(
        `SELECT COUNT(*) AS calls, SUM(tokens_returned) AS tokens_returned,
                SUM(baseline_tokens) AS baseline_tokens, SUM(tokens_saved) AS tokens_saved
         FROM savings_events WHERE at >= ?`,
      )
      .get(todayPrefix) as Record<string, number | null> | null;

    const weekRow = db
      .query(
        `SELECT COUNT(*) AS calls, SUM(tokens_returned) AS tokens_returned,
                SUM(baseline_tokens) AS baseline_tokens, SUM(tokens_saved) AS tokens_saved
         FROM savings_events WHERE at >= ?`,
      )
      .get(sevenDaysAgo) as Record<string, number | null> | null;

    const allRow = db
      .query(
        `SELECT calls, tokens_returned, baseline_tokens, tokens_saved
         FROM savings_totals WHERE scope = 'all'`,
      )
      .get() as Record<string, number | null> | null;

    return {
      today: toBucket(todayRow, usdPerMillionTokens),
      last7Days: toBucket(weekRow, usdPerMillionTokens),
      allTime: toBucket(allRow, usdPerMillionTokens),
      usdPerMillionTokens,
      methodology,
    };
  });

  return (
    result ?? {
      today: emptyBucket,
      last7Days: emptyBucket,
      allTime: emptyBucket,
      usdPerMillionTokens,
      methodology,
    }
  );
}
