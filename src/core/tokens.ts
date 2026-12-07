import { digest } from "./io";

export interface BudgetOptions {
  maxTokens?: number;
  maxBytes?: number;
  cursor?: string;
}

export interface BudgetedPage<T> {
  items: T[];
  total: number;
  returned: number;
  truncated: boolean;
  nextCursor: string | null;
  estimatedTokens: number;
  bytes: number;
  etag: string;
}

/**
 * Fast, deterministic offline token estimate (~3.6 chars/token for code, ~4 for prose).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const words = text.split(/\s+/).filter(Boolean).length;
  const charEst = Math.ceil(text.length / 3.7);
  return Math.max(1, Math.round(charEst * 0.75 + words * 0.35));
}

export function computeEtag(payload: unknown): string {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  return `W/"${digest(raw).slice(0, 16)}"`;
}

export function isNotModified(
  etag: string,
  ifNoneMatch?: string | null,
): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.trim() === etag;
}

export function decodeCursor(cursor?: string): number {
  if (!cursor) return 0;
  const match = /^off:(\d+)$/.exec(cursor.trim());
  if (!match) throw Error(`Invalid pagination cursor: ${cursor}`);
  return Number(match[1]);
}

export function encodeCursor(offset: number): string {
  return `off:${offset}`;
}

/**
 * Budget a list of items by both maxTokens and maxBytes (whichever is tighter),
 * with deterministic cursor pagination and content ETag.
 */
export function budgetList<T>(
  all: T[],
  options: BudgetOptions = {},
): BudgetedPage<T> {
  const offset = decodeCursor(options.cursor);
  const maxTokens = options.maxTokens ?? 4000;
  const maxBytes = options.maxBytes ?? 24_000;
  const slice = all.slice(offset);
  const kept: T[] = [];
  let usedTokens = 0;
  let usedBytes = 2; // []

  for (const item of slice) {
    const serialized = JSON.stringify(item);
    const bytes = Buffer.byteLength(serialized, "utf8") + 1;
    const tokens = estimateTokens(serialized);
    if (
      kept.length > 0 &&
      (usedTokens + tokens > maxTokens || usedBytes + bytes > maxBytes)
    ) {
      break;
    }
    kept.push(item);
    usedTokens += tokens;
    usedBytes += bytes;
  }

  const nextOffset = offset + kept.length;
  const truncated = nextOffset < all.length;
  const etag = computeEtag({ offset, kept, total: all.length });
  return {
    items: kept,
    total: all.length,
    returned: kept.length,
    truncated,
    nextCursor: truncated ? encodeCursor(nextOffset) : null,
    estimatedTokens: usedTokens,
    bytes: usedBytes,
    etag,
  };
}

const SALIENT_LINE =
  /^\s*(?:export\s+|import\s+|function\s+|async\s+function|class\s+|interface\s+|type\s+|enum\s+|const\s+\w+\s*=|def\s+|func\s+|fn\s+|pub\s+|struct\s+|impl\s+|if\s*\(|else|for\s*\(|while\s*\(|switch\s*\(|try\b|catch\b|return\b|throw\b|@|\[)/;

/**
 * Salience-preserving source elision: retains declarations, control-flow skeletons,
 * head/tail context, and collapses low-salience interior runs into "… N lines elided …".
 */
export function elideSource(
  text: string,
  maxLines: number,
  startLine = 1,
): { text: string; elidedLines: number; truncated: boolean } {
  const lines = text.split("\n");
  if (lines.length <= maxLines) {
    return { text, elidedLines: 0, truncated: false };
  }
  const keep = new Set<number>();
  const headCount = Math.min(
    Math.max(4, Math.floor(maxLines * 0.45)),
    lines.length,
  );
  const tailCount = Math.min(
    Math.max(2, Math.floor(maxLines * 0.2)),
    lines.length,
  );

  for (let i = 0; i < headCount; i++) keep.add(i);
  for (let i = Math.max(0, lines.length - tailCount); i < lines.length; i++) {
    keep.add(i);
  }
  for (let i = headCount; i < lines.length - tailCount; i++) {
    if (keep.size >= maxLines - 1) break;
    if (SALIENT_LINE.test(lines[i])) keep.add(i);
  }

  const out: string[] = [];
  let elided = 0;
  let runStart = -1;

  const flushElided = (endIdx: number) => {
    if (runStart < 0) return;
    const count = endIdx - runStart;
    if (count > 0) {
      out.push(
        `… ${count} line${count === 1 ? "" : "s"} elided (L${startLine + runStart}–L${startLine + endIdx - 1}) …`,
      );
      elided += count;
    }
    runStart = -1;
  };

  for (let i = 0; i < lines.length; i++) {
    if (keep.has(i)) {
      flushElided(i);
      out.push(lines[i]);
    } else if (runStart < 0) {
      runStart = i;
    }
  }
  flushElided(lines.length);

  return { text: out.join("\n"), elidedLines: elided, truncated: elided > 0 };
}
