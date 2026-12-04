import { settings } from "../core/config";
import { source } from "../core/files";
import { type StoreDb, withStoreReadOnly } from "../storage/db";
import {
  canonicalIdentifierKey,
  dotNormalized,
  embedText,
  extractFile,
  isDocPath,
  isGeneratedFile,
  isTestPath,
  splitIdentifierTokens,
  unpackVector,
} from "./extract";
import {
  computeIndexDelta,
  type IndexFreshness,
  readStoreState,
  resolveStoreRoot,
} from "./graph";
import { readFeedbackAdjustments } from "./semantic";

/**
 * Stores with at most this many symbols (within the `--path` scope) score every
 * symbol vector on each query, exactly as before the candidate index existed.
 */
export const FULL_SCAN_LIMIT = 50_000;
/**
 * Above {@link FULL_SCAN_LIMIT}, only this many symbols, picked from the
 * `symbol_terms` index by BM25 over the query's subwords, have their vectors
 * scored (plus exact `canonical_name` matches, which are always scored).
 */
export const CANDIDATE_LIMIT = 5_000;

/** How the symbol vector channel ran: every row, term-index candidates, or not at all. */
export type SymbolScanMode = "full" | "candidates" | "skipped";

export type SearchChannel = "all" | "code" | "docs";

export interface HybridHit {
  path: string;
  symbol?: string;
  kind: string;
  startLine: number;
  endLine: number;
  score: number;
  lexicalScore: number;
  semanticScore: number;
  alpha: number;
  snippet: string;
  channel: "code" | "docs";
  fromOverlay?: boolean;
}

export interface HybridSearchResult {
  query: string;
  channel: SearchChannel;
  alpha: number;
  hits: HybridHit[];
  overlayFilesApplied: number;
  /** Store freshness against the searched working tree (same check as `index status`). */
  freshness: IndexFreshness;
  /** Added, modified, and deleted files relative to the store. */
  staleFiles: number;
  /** More changed files than the live overlay evaluates; callers should fall back to source search. */
  overlayTruncated: boolean;
  /** Symbol vector channel mode: see {@link FULL_SCAN_LIMIT} and {@link CANDIDATE_LIMIT}. */
  symbolScan: SymbolScanMode;
  /** Stored symbol rows the scan stage read and scored (exact-name matches excluded). */
  symbolsScanned: number;
}

/**
 * Continuous query-shape alpha weighting in [0.18, 0.88]:
 * - Identifiers (camelCase, snake_case, file paths, ::, dots) get high lexical alpha (~0.8)
 * - Natural-language conceptual questions get lower lexical alpha (~0.28) favoring semantic vectors
 */
export function queryShapeAlpha(query: string): number {
  const q = query.trim();
  if (!q) return 0.5;
  const words = q.split(/\s+/).filter(Boolean);
  let lexicalSignal = 0.5;
  if (/[A-Z][a-z]+[A-Z]|_[a-zA-Z]|::|\/|\.[a-z]{1,4}\b/.test(q)) {
    lexicalSignal += 0.28;
  }
  if (words.length <= 2) {
    lexicalSignal += 0.1;
  } else if (words.length >= 5) {
    lexicalSignal -= 0.22;
  }
  if (/^(how|where|why|what|which|when|explain|find)\b/i.test(q)) {
    lexicalSignal -= 0.14;
  }
  return Math.max(0.18, Math.min(0.88, Math.round(lexicalSignal * 100) / 100));
}

const ftsPrefixTerm = (t: string) => `"${t.replace(/"/g, "")}"*`;

function buildFtsQuery(query: string): string {
  const tokens = [...new Set(splitIdentifierTokens(query))].slice(0, 10);
  if (tokens.length === 0) return "";
  return tokens.map(ftsPrefixTerm).join(" OR ");
}

/**
 * `symbol_terms` query: every query subword (and the joined canonical form) as
 * an OR-ed prefix term, so a symbol is a candidate when any of its subwords
 * starts with any query subword.
 */
function buildSymbolTermsQuery(terms: string[], canonicalQuery: string) {
  const all = [...terms.slice(0, 32)];
  if (canonicalQuery.length >= 2) all.push(canonicalQuery);
  return [...new Set(all)]
    .filter((t) => /[\p{L}\p{N}]/u.test(t))
    .map(ftsPrefixTerm)
    .join(" OR ");
}

/**
 * Keyword-soup defense: penalizes files where matched terms only appear thinly spread
 * across a very large document or inside dense keyword lists without local proximity.
 */
function proximityFactor(content: string, terms: string[]): number {
  if (terms.length <= 1) return 1;
  const lower = content.toLowerCase();
  const positions: number[] = [];
  for (const t of terms.slice(0, 6)) {
    const idx = lower.indexOf(t);
    if (idx >= 0) positions.push(idx);
  }
  if (positions.length <= 1) return 0.72;
  const span = Math.max(...positions) - Math.min(...positions);
  if (span < 400) return 1.15;
  if (span < 2000) return 1.0;
  return 0.78;
}

/**
 * Zero-split snippet extractor: locates the earliest matched term with native `indexOf`,
 * counts newlines only up to that byte offset, and slices ±2 surrounding lines.
 */
function snippetAround(
  content: string,
  terms: string[],
): { line: number; text: string } {
  const lower = content.toLowerCase();
  let matchPos = -1;
  for (const t of terms) {
    if (!t) continue;
    const pos = lower.indexOf(t);
    if (pos >= 0 && (matchPos < 0 || pos < matchPos)) {
      matchPos = pos;
    }
  }

  if (matchPos < 0) {
    const end = nthNewlineAfter(content, 0, 4);
    return { line: 1, text: content.slice(0, end).slice(0, 320) };
  }

  // Walk back 1 line from matchPos for context and compute 1-based start line
  const matchLineStart = content.lastIndexOf("\n", matchPos) + 1;
  const ctxStart =
    matchLineStart > 0 ? content.lastIndexOf("\n", matchLineStart - 2) + 1 : 0;
  let line = 1;
  for (let i = 0; i < ctxStart; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  const ctxEnd = nthNewlineAfter(content, matchLineStart, 4);
  return {
    line,
    text: content.slice(ctxStart, ctxEnd).slice(0, 320),
  };
}

function nthNewlineAfter(text: string, from: number, count: number): number {
  let idx = from;
  for (let k = 0; k < count; k++) {
    const next = text.indexOf("\n", idx);
    if (next < 0) return text.length;
    idx = next + 1;
  }
  return idx;
}

/** Changed files evaluated live on top of the store; beyond this, callers fall back to source search. */
export const MAX_OVERLAY_FILES = 2000;
/** Changed files that also get symbol-level extraction during a query. */
const MAX_OVERLAY_SYMBOL_FILES = 64;

function configuredExclude(root: string): string[] {
  try {
    return settings(root).exclude;
  } catch {
    return [];
  }
}

function normalizeScope(path?: string): string | undefined {
  if (!path) return undefined;
  const p = path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  return p && p !== "." ? p : undefined;
}

export function hybridSearch(
  root: string,
  query: string,
  options: {
    channel?: SearchChannel;
    limit?: number;
    /** `exclude` globs; defaults to the project's configured `exclude`. */
    exclude?: string[];
    /** Restrict hits to this project-relative file or directory before limiting. */
    path?: string;
    /**
     * Symbol vector channel mode. `auto` (default) scans every symbol when the
     * scope holds at most {@link FULL_SCAN_LIMIT}, otherwise term-index
     * candidates. Forcing a mode is for diagnostics and tests.
     */
    symbolScan?: "auto" | "full" | "candidates";
    /** Lowers the candidate cap below {@link CANDIDATE_LIMIT} (tests, diagnostics). */
    candidateLimit?: number;
  } = {},
): HybridSearchResult {
  const channel: SearchChannel = options.channel ?? "all";
  const limit = Math.max(1, Math.min(100, options.limit ?? 20));
  const alpha = queryShapeAlpha(query);
  const queryVec = embedText(query);
  const terms = [...new Set(splitIdentifierTokens(query))];
  const canonicalQuery = canonicalIdentifierKey(query);
  const wantsTests = /\b(test|tests|spec|mock|fixture)\b/i.test(query);
  const scope = normalizeScope(options.path);
  const scopePrefix = scope ? `${scope}/` : "";
  const inScope = (p: string) =>
    !scope || p === scope || p.startsWith(scopePrefix);
  const exclude = options.exclude ?? configuredExclude(root);

  // Freshness: compare the working tree with the store (same check as
  // `index status`) and evaluate added or changed files live. Works in the
  // main checkout and in linked worktrees that share the primary store.
  const { storeRoot, isLinkedWorktree } = resolveStoreRoot(root);
  const state = withStoreReadOnly(storeRoot, readStoreState);
  const delta = computeIndexDelta(
    root,
    state,
    storeRoot,
    isLinkedWorktree,
    exclude,
  );
  const deletedSet = new Set<string>(delta.deleted);
  for (const f of delta.failed) deletedSet.add(f);
  const changed = [...delta.added, ...delta.modified].filter(inScope);
  const overlayTruncated = changed.length > MAX_OVERLAY_FILES;
  const overlayMap = new Map<string, string>();
  for (const rel of changed.slice(0, MAX_OVERLAY_FILES)) {
    try {
      const txt = source(root, rel);
      if (txt !== null) overlayMap.set(rel, txt);
      else deletedSet.add(rel);
    } catch {
      deletedSet.add(rel); // removed since discovery
    }
  }
  // Store rows for changed files are superseded by the live overlay.
  for (const rel of delta.modified) deletedSet.add(rel);
  const live = (p: string) => !deletedSet.has(p) && inScope(p);

  const candidates = new Map<string, HybridHit>();

  type SymRow = {
    id: string;
    file_path: string;
    name: string;
    canonical_name: string;
    kind: string;
    start_line: number;
    end_line: number;
    signature: string;
    is_test: number;
    vector: Uint8Array | Float32Array;
  };
  const scoreSymbol = (s: SymRow, exactCanon: boolean, fromOverlay = false) => {
    const sem = Math.max(
      0,
      dotNormalized(
        queryVec,
        s.vector instanceof Float32Array ? s.vector : unpackVector(s.vector),
      ),
    );

    let lex = 0;
    if (exactCanon || (canonicalQuery && s.canonical_name === canonicalQuery)) {
      lex = 1.0;
    } else if (canonicalQuery && s.canonical_name.includes(canonicalQuery)) {
      lex = 0.78;
    } else if (terms.length > 0) {
      const hay = `${s.file_path} ${s.name} ${s.signature}`.toLowerCase();
      let hits = 0;
      for (const t of terms) {
        if (hay.includes(t)) hits++;
      }
      lex = hits / terms.length;
    }

    if (lex === 0 && sem < 0.22) return;
    let combined = alpha * lex + (1 - alpha) * sem;
    if (s.is_test === 1 && !wantsTests) combined *= 0.78;
    else if (s.is_test === 0) combined *= 1.18;

    candidates.set(s.id, {
      path: s.file_path,
      symbol: s.name,
      kind: s.kind,
      startLine: s.start_line,
      endLine: s.end_line,
      score: Math.round(combined * 1000) / 1000,
      lexicalScore: Math.round(lex * 1000) / 1000,
      semanticScore: Math.round(sem * 1000) / 1000,
      alpha,
      snippet: s.signature,
      channel: "code",
      ...(fromOverlay ? { fromOverlay: true } : {}),
    });
  };

  const scopeSql = scope ? " AND (%c = ? OR substr(%c, 1, ?) = ?)" : "";
  const scopeArgs = scope ? [scope, scopePrefix.length, scopePrefix] : [];

  // Symbol queries express the scope as a `file_path` range so the
  // `idx_symbols_file` index serves it ("dir/" <= p < "dir0", since "0"
  // follows "/"); same rows as the substr() form under BINARY collation.
  const symScopeSql = (c: string) =>
    scope ? ` AND (${c} = ? OR (${c} >= ? AND ${c} < ?))` : "";
  const symScopeArgs = scope ? [scope, scopePrefix, `${scope}0`] : [];
  const candidateLimit = Math.max(
    1,
    Math.min(
      CANDIDATE_LIMIT,
      Math.floor(options.candidateLimit ?? CANDIDATE_LIMIT),
    ),
  );
  let symbolScan: SymbolScanMode = "skipped";
  let symbolsScanned = 0;
  const hitsBoosts = new Map<string, { authority: number; hub: number }>();
  let feedbackBoosts = new Map<string, number>();

  withStoreReadOnly(storeRoot, (db) => {
    feedbackBoosts = readFeedbackAdjustments(db, query);
    try {
      const hasScores = db
        .query(
          "SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='symbol_scores'",
        )
        .get();
      if (hasScores) {
        for (const r of db
          .query(
            "SELECT symbol_id, authority, hub FROM symbol_scores WHERE authority > 0.05 OR hub > 0.05",
          )
          .all() as { symbol_id: string; authority: number; hub: number }[]) {
          hitsBoosts.set(r.symbol_id, { authority: r.authority, hub: r.hub });
        }
      }
    } catch {
      // Older v3 stores read-only have no symbol_scores table yet
    }
    // 1. Lexical contentless FTS5 BM25 + precomputed Float32 BLOB channel
    const ftsQuery = buildFtsQuery(query);
    if (ftsQuery) {
      type FtsRow = {
        path: string;
        is_test: number;
        is_generated: number;
        is_doc: number;
        line_count: number;
        vector: Uint8Array;
        rank: number;
      };
      let ftsRows: FtsRow[] = [];
      try {
        ftsRows = db
          .query(
            `SELECT f.path, f.is_test, f.is_generated, f.is_doc, f.line_count, f.vector,
                    bm25(files_fts, 4.0, 2.5, 1.0) AS rank
             FROM files_fts
             JOIN files f ON f.id = files_fts.rowid
             WHERE files_fts MATCH ?${scopeSql.replaceAll("%c", "f.path")}
             ORDER BY rank ASC
             LIMIT 60`,
          )
          .all(ftsQuery, ...scopeArgs) as FtsRow[];
      } catch {
        // Malformed FTS query falls through safely to semantic + symbol channel
      }

      // Pre-rank using BM25 + zero-copy packed Float32 vector, then lazily read disk ONLY for top winners
      const scoredFiles: {
        row: FtsRow;
        isDoc: boolean;
        rawLex: number;
        sem: number;
        preScore: number;
      }[] = [];

      for (const row of ftsRows) {
        if (!live(row.path) || overlayMap.has(row.path)) continue;
        const isDoc = row.is_doc === 1;
        if (channel === "code" && isDoc) continue;
        if (channel === "docs" && !isDoc) continue;

        const rawLex = Math.min(1, 1 / (1 + Math.exp(row.rank * 0.25)));
        const sem = Math.max(
          0,
          dotNormalized(queryVec, unpackVector(row.vector)),
        );
        let preScore = alpha * rawLex + (1 - alpha) * sem;
        if (row.is_generated === 1) preScore *= 0.4;
        if (row.is_test === 1 && !wantsTests) preScore *= 0.78;
        else if (row.is_test === 0 && !isDoc) preScore *= 1.15;

        scoredFiles.push({ row, isDoc, rawLex, sem, preScore });
      }

      scoredFiles.sort((a, b) => b.preScore - a.preScore);
      const topK = scoredFiles.slice(0, Math.min(24, Math.max(limit * 2, 12)));

      for (const item of topK) {
        const { row, isDoc, rawLex, sem } = item;
        // Read from the checkout being searched; a file that vanished or now
        // holds a secret is skipped on its own instead of dropping the channel.
        let content: string | null;
        try {
          content = source(root, row.path);
        } catch {
          continue;
        }
        if (content === null) continue;
        const prox = content ? proximityFactor(content, terms) : 1;
        const lex = Math.min(1, rawLex * prox);
        let combined = alpha * lex + (1 - alpha) * sem;
        if (row.is_generated === 1) combined *= 0.4;
        if (row.is_test === 1 && !wantsTests) combined *= 0.78;
        else if (row.is_test === 0 && !isDoc) combined *= 1.15;

        const snip = content
          ? snippetAround(content, terms)
          : { line: 1, text: row.path };
        candidates.set(`file:${row.path}`, {
          path: row.path,
          kind: isDoc ? "doc" : "file",
          startLine: snip.line,
          endLine: Math.min(row.line_count, snip.line + 4),
          score: Math.round(combined * 1000) / 1000,
          lexicalScore: Math.round(lex * 1000) / 1000,
          semanticScore: Math.round(sem * 1000) / 1000,
          alpha,
          snippet: snip.text,
          channel: isDoc ? "docs" : "code",
        });
      }
    }

    // 2. Symbol equivalence-class (indexed canonical_name) + packed Float32 BLOB vector channel
    if (channel !== "docs") {
      const symCols =
        "s.id, s.file_path, s.name, s.canonical_name, s.kind, s.start_line, s.end_line, s.signature, s.is_test, s.vector";
      // O(log N) B-tree fast path for exact identifier equivalence matches
      const exactSeen = new Set<string>();
      if (canonicalQuery) {
        const exactRows = db
          .query(
            `SELECT ${symCols} FROM symbols s
             WHERE s.canonical_name = ?${symScopeSql("s.file_path")}`,
          )
          .all(canonicalQuery, ...symScopeArgs) as SymRow[];
        for (const s of exactRows) {
          exactSeen.add(s.id);
          if (live(s.file_path)) scoreSymbol(s, true);
        }
      }

      const scoreRows = (rows: Iterable<unknown>) => {
        for (const row of rows) {
          const s = row as SymRow;
          symbolsScanned++;
          if (exactSeen.has(s.id) || !live(s.file_path)) continue;
          scoreSymbol(s, false);
        }
      };

      symbolScan = chooseSymbolScan(
        db,
        options.symbolScan ?? "auto",
        symScopeSql("file_path"),
        symScopeArgs,
      );
      if (symbolScan === "candidates") {
        // Bounded: only symbols sharing a subword prefix with the query, best
        // BM25 first, have their vectors read and scored.
        const match = buildSymbolTermsQuery(terms, canonicalQuery);
        if (match) {
          const picked = scope
            ? `SELECT symbol_terms.rowid FROM symbol_terms
               JOIN symbols f ON f.rid = symbol_terms.rowid
               WHERE symbol_terms MATCH ?${symScopeSql("f.file_path")}
               ORDER BY bm25(symbol_terms) LIMIT ?`
            : `SELECT rowid FROM symbol_terms WHERE symbol_terms MATCH ?
               ORDER BY bm25(symbol_terms) LIMIT ?`;
          let rows: unknown[] | null = null;
          try {
            rows = db
              .query(
                `SELECT ${symCols} FROM symbols s WHERE s.rid IN (${picked})`,
              )
              .all(match, ...symScopeArgs, candidateLimit);
          } catch {
            // An unusable term query falls back to the exact full scan below.
            symbolScan = "full";
          }
          if (rows) scoreRows(rows);
        }
      }
      if (symbolScan === "full") {
        // Streamed packed Float32 BLOB semantic scan: rows are scored one at a
        // time instead of materializing every symbol vector at once.
        const scan = db.query(
          `SELECT ${symCols} FROM symbols s WHERE 1 = 1${symScopeSql("s.file_path")}`,
        );
        scoreRows(scan.iterate(...symScopeArgs));
      }
    }
  });

  // 3. Added or changed files (dirty checkout, linked worktree, or a store
  // that was never built) evaluated fresh on the fly.
  const extractSymbols = overlayMap.size <= MAX_OVERLAY_SYMBOL_FILES;
  for (const [relPath, content] of overlayMap) {
    const isDoc = isDocPath(relPath);
    const isTest = isTestPath(relPath);
    const isGenerated = isGeneratedFile(relPath, content);
    if (extractSymbols && channel !== "docs" && !isDoc) {
      for (const s of extractFile(relPath, content).symbols) {
        scoreSymbol(
          {
            id: `overlay:${s.id}`,
            file_path: s.filePath,
            name: s.name,
            canonical_name: s.canonicalName,
            kind: s.kind,
            start_line: s.startLine,
            end_line: s.endLine,
            signature: s.signature,
            is_test: s.isTest ? 1 : 0,
            vector: s.vector,
          },
          false,
          true,
        );
      }
    }
    if (channel === "code" && isDoc) continue;
    if (channel === "docs" && !isDoc) continue;

    const hay = `${relPath} ${content}`.toLowerCase();
    const hits = terms.filter((t) => hay.includes(t)).length;
    const lex =
      terms.length > 0
        ? Math.min(1, (hits / terms.length) * proximityFactor(content, terms))
        : 0;
    const sem = Math.max(
      0,
      dotNormalized(
        queryVec,
        embedText(`${relPath} ${content.slice(0, 1200)}`),
      ),
    );
    if (lex === 0 && sem < 0.25) continue;
    let combined = alpha * lex + (1 - alpha) * sem;
    if (isGenerated) combined *= 0.4;
    if (isTest && !wantsTests) combined *= 0.78;
    else if (!isTest && !isDoc) combined *= 1.18;

    const snip = snippetAround(content, terms);
    let lineCount = 1;
    for (let i = 0; i < content.length; i++)
      if (content.charCodeAt(i) === 10) lineCount++;
    candidates.set(`overlay:${relPath}`, {
      path: relPath,
      kind: isDoc ? "doc" : "file",
      startLine: snip.line,
      endLine: Math.min(lineCount, snip.line + 4),
      score: Math.round(combined * 1000) / 1000,
      lexicalScore: Math.round(lex * 1000) / 1000,
      semanticScore: Math.round(sem * 1000) / 1000,
      alpha,
      snippet: snip.text,
      channel: isDoc ? "docs" : "code",
      fromOverlay: true,
    });
  }

  const hits = [...candidates.entries()]
    .map(([key, h]) => {
      let adjusted = h.score;
      const hb = hitsBoosts.get(key);
      if (hb) {
        adjusted += hb.authority * 0.08 + hb.hub * 0.04;
      }
      const fb =
        feedbackBoosts.get(key) ??
        (h.symbol ? feedbackBoosts.get(h.symbol) : undefined) ??
        feedbackBoosts.get(h.path);
      if (fb) adjusted += fb;
      return adjusted !== h.score
        ? { ...h, score: Math.max(0, Math.round(adjusted * 1000) / 1000) }
        : h;
    })
    .filter((h) => inScope(h.path))
    // Full ordering (path, line, symbol, kind break score ties) so results do
    // not depend on the order rows were scanned in.
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.path.localeCompare(b.path) ||
        a.startLine - b.startLine ||
        (a.symbol ?? "").localeCompare(b.symbol ?? "") ||
        a.kind.localeCompare(b.kind),
    )
    .slice(0, limit);

  return {
    query,
    channel,
    alpha,
    hits,
    overlayFilesApplied: overlayMap.size + delta.deleted.length,
    freshness: delta.status,
    staleFiles:
      delta.added.length + delta.modified.length + delta.deleted.length,
    overlayTruncated,
    symbolScan,
    symbolsScanned,
  };
}

/**
 * Picks the symbol scan mode. `auto` counts in-scope symbols only up to
 * FULL_SCAN_LIMIT + 1; stores without `symbol_terms` (built before schema v3
 * and opened read-only) always scan in full.
 */
function chooseSymbolScan(
  db: StoreDb,
  requested: "auto" | "full" | "candidates",
  scopeSql: string,
  scopeArgs: (string | number)[],
): "full" | "candidates" {
  if (requested === "full") return "full";
  const hasTermIndex = Boolean(
    db
      .query(
        "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'symbol_terms'",
      )
      .get(),
  );
  if (!hasTermIndex) return "full";
  if (requested === "candidates") return "candidates";
  const row = db
    .query(
      `SELECT COUNT(*) AS c FROM (SELECT 1 FROM symbols WHERE 1 = 1${scopeSql} LIMIT ?)`,
    )
    .get(...scopeArgs, FULL_SCAN_LIMIT + 1) as { c: number } | null;
  return (row?.c ?? 0) > FULL_SCAN_LIMIT ? "candidates" : "full";
}
