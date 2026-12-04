import { source } from "../core/files";
import {
  computeEtag,
  elideSource,
  estimateTokens,
  isNotModified,
} from "../core/tokens";
import { surfaceMemoriesFor } from "../memory/store";
import { withStoreReadOnly } from "../storage/db";
import { impactAnalysis, resolveStoreRoot, traceSymbol } from "./graph";
import { hybridSearch } from "./hybrid";

export interface SmartContextOptions {
  tokenBudget?: number;
  ifNoneMatch?: string;
  /** `exclude` globs; defaults to the project's configured `exclude`. */
  exclude?: string[];
}

export interface SmartContextResult {
  query: string;
  etag: string;
  notModified: boolean;
  tokenBudget: number;
  tokensUsed: number;
  focus: {
    path: string;
    symbol?: string;
    startLine: number;
    endLine: number;
    source: string;
    elided: boolean;
  }[];
  neighbors: {
    relation: "caller" | "callee";
    symbol: string;
    filePath: string;
    line: number;
    tier: string;
    signature: string;
  }[];
  outline: {
    path: string;
    symbol?: string;
    kind: string;
    score: number;
  }[];
  blastRadius?: ReturnType<typeof impactAnalysis>["blastRadius"];
  testTargets: string[];
  contracts: {
    kind: string;
    canonicalId: string;
    role: string;
    filePath: string;
  }[];
  artifacts: { path: string; kind: string; title: string }[];
  memories: {
    id: string;
    kind: string;
    title: string;
    body: string;
    stale?: boolean;
  }[];
}

function readSlice(
  root: string,
  relPath: string,
  startLine: number,
  endLine: number,
): string {
  try {
    // source() rejects binary and secret-bearing files, like search does.
    const text = source(root, relPath);
    if (text === null) return "";
    const lines = text.split(/\r?\n/);
    return lines
      .slice(Math.max(0, startLine - 1), Math.min(lines.length, endLine))
      .join("\n");
  } catch {
    return "";
  }
}

/**
 * Graded-fidelity context assembler under one token budget:
 * - Tier 1 (Focus): full or salience-elided source for the primary match(es)
 * - Tier 2 (1-hop neighbors): compact signatures for callers & callees
 * - Tier 3 (Distant outline): path + symbol overview for secondary matches
 * Plus blast radius, test targets, contracts, linked ADRs, and durable memories.
 */
export function smartContext(
  root: string,
  query: string,
  options: SmartContextOptions = {},
): SmartContextResult {
  const tokenBudget = Math.max(
    400,
    Math.min(16_000, options.tokenBudget ?? 2400),
  );
  const search = hybridSearch(root, query, {
    channel: "all",
    limit: 15,
    exclude: options.exclude,
  });
  const primary = search.hits[0];
  const { storeRoot } = resolveStoreRoot(root);

  const focusBudget = Math.floor(tokenBudget * 0.55);
  const neighborBudget = Math.floor(tokenBudget * 0.22);
  let tokensUsed = 0;

  const focus: SmartContextResult["focus"] = [];
  const seenFocusKeys = new Set<string>();

  for (const hit of search.hits) {
    if (focus.length >= 3) break;
    const key = `${hit.path}:${hit.startLine}`;
    if (seenFocusKeys.has(key)) continue;
    seenFocusKeys.add(key);

    const raw = readSlice(
      root,
      hit.path,
      hit.startLine,
      Math.max(hit.endLine, hit.startLine + 35),
    );
    const remaining = focusBudget - tokensUsed;
    if (remaining < 60) break;
    // An unreadable or withheld hit must not end the focus tier early.
    if (!raw) continue;
    const elided = elideSource(raw, remaining);
    focus.push({
      path: hit.path,
      symbol: hit.symbol,
      startLine: hit.startLine,
      endLine: hit.endLine,
      source: elided.text,
      elided: elided.truncated,
    });
    tokensUsed += estimateTokens(elided.text);
  }

  const target = primary?.symbol ?? primary?.path ?? query;
  const trace = traceSymbol(root, target, 16);
  const impact = impactAnalysis(root, target);

  const sigLookup = new Map<string, string>();
  withStoreReadOnly(storeRoot, (db) => {
    for (const r of db.query("SELECT id, signature FROM symbols").all() as {
      id: string;
      signature: string;
    }[]) {
      sigLookup.set(r.id, r.signature);
    }
  });

  const neighbors: SmartContextResult["neighbors"] = [];
  let neighborTokens = 0;
  const allCallers = [
    ...trace.callers.lsp,
    ...trace.callers.ast,
    ...trace.callers.heuristic.slice(0, 3),
  ];
  const allCallees = [
    ...trace.callees.lsp,
    ...trace.callees.ast,
    ...trace.callees.heuristic.slice(0, 3),
  ];

  for (const [relation, list] of [
    ["caller", allCallers] as const,
    ["callee", allCallees] as const,
  ]) {
    for (const edge of list) {
      const signature = sigLookup.get(edge.symbolId) ?? edge.symbolName;
      const cost = estimateTokens(`${edge.filePath}:${edge.line} ${signature}`);
      if (neighborTokens + cost > neighborBudget) break;
      neighbors.push({
        relation,
        symbol: edge.symbolName,
        filePath: edge.filePath,
        line: edge.line,
        tier: edge.tier,
        signature,
      });
      neighborTokens += cost;
    }
  }
  tokensUsed += neighborTokens;

  const outline = search.hits.slice(focus.length, 12).map((h) => ({
    path: h.path,
    symbol: h.symbol,
    kind: h.kind,
    score: h.score,
  }));

  const anchorSet = [
    ...focus.map((f) => f.path),
    ...focus.map((f) => f.symbol).filter((s): s is string => Boolean(s)),
  ];
  const memories = surfaceMemoriesFor(root, anchorSet, 4).map((m) => ({
    id: m.id,
    kind: m.kind,
    title: m.title,
    body: m.body.slice(0, 260),
    stale: m.stale,
  }));

  const payload = {
    query,
    tokenBudget,
    focus,
    neighbors,
    outline,
    blastRadius: impact.blastRadius,
    testTargets: impact.testTargets.slice(0, 10),
    contracts: impact.contracts.slice(0, 10),
    artifacts: impact.artifacts.slice(0, 6),
    memories,
  };
  const etag = computeEtag(payload);
  if (isNotModified(etag, options.ifNoneMatch)) {
    return {
      query,
      etag,
      notModified: true,
      tokenBudget,
      tokensUsed: 0,
      focus: [],
      neighbors: [],
      outline: [],
      testTargets: [],
      contracts: [],
      artifacts: [],
      memories: [],
    };
  }

  tokensUsed = estimateTokens(JSON.stringify(payload));
  return {
    ...payload,
    etag,
    notModified: false,
    tokensUsed,
  };
}
