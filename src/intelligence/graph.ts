import { lstatSync } from "node:fs";
import { dirname, posix } from "node:path";
import type { Config } from "../core/config";
import {
  files as discoverFiles,
  hashFileCached,
  loadStatCache,
  type SkippedPath,
  type StatCache,
  source,
} from "../core/files";
import { atomic, digest, json, scoped } from "../core/io";
import { run } from "../core/process";
import {
  computeWorktreeOverlay,
  detectWorktreePrimary,
} from "../core/worktree";
import {
  getMeta,
  openStore,
  type StoreDb,
  setMeta,
  withStoreReadOnly,
} from "../storage/db";
import {
  type ContractKind,
  type EdgeTier,
  isDocPath,
  isGeneratedFile,
  isTestPath,
  packVector,
  splitIdentifierTokens,
} from "./extract";
import { computeHitsScores } from "./semantic";
import { extractFileSafely } from "./worker";

/** Same file budget as source discovery (`files()`); larger projects must narrow --project. */
export const MAX_INDEX_FILES = 20000;
/** SQLite bound-parameter ceiling per statement used when chunking `IN (...)` lists. */
const MAX_SQL_PARAMS = 500;
const BINARY_EXT_RE =
  /\.(png|jpe?g|gif|webp|ico|svg|pdf|zip|tar|gz|tgz|woff2?|ttf|eot|mp4|mov|mp3|wav|wasm|exe|dll|so|dylib|sqlite|db|lockb)$/i;
const STAT_CACHE_REL = ".backstage/index/stat-cache.json";

export interface IndexStats {
  /** "partial" when any eligible file failed to index; the store is then not fresh. */
  status: "fresh" | "partial";
  filesIndexed: number;
  filesUpdated: number;
  /** Rows deleted for files that disappeared, became ineligible, or became unindexable. */
  filesRemoved: number;
  /** Eligible files whose content cannot be indexed (binary or secret-bearing). */
  filesUnindexed: number;
  unindexedPaths: string[];
  filesFailed: number;
  failedPaths: string[];
  symbols: number;
  edges: number;
  reachEntries: number;
  contracts: number;
  artifacts: number;
  dataflowEdges?: number;
  merkleRoot?: string;
  incremental: boolean;
  indexedAt: string;
}

export interface TraceEdge {
  symbolId: string;
  symbolName: string;
  filePath: string;
  line: number;
  kind: string;
  tier: EdgeTier;
  confidence: number;
}

export interface TraceResult {
  query: string;
  definitions: {
    id: string;
    name: string;
    filePath: string;
    kind: string;
    startLine: number;
    endLine: number;
    signature: string;
  }[];
  callers: {
    lsp: TraceEdge[];
    ast: TraceEdge[];
    heuristic: TraceEdge[];
  };
  callees: {
    lsp: TraceEdge[];
    ast: TraceEdge[];
    heuristic: TraceEdge[];
  };
  nameOnlyCandidates: TraceEdge[];
  tierSummary: Record<EdgeTier, number>;
}

export interface ImpactResult {
  target: string;
  resolvedSymbols: {
    id: string;
    name: string;
    filePath: string;
    complexity: number;
  }[];
  blastRadius: {
    score: number;
    level: "low" | "medium" | "high" | "critical";
    directCallers: number;
    transitiveReach: number;
    affectedFiles: number;
    maxComplexity: number;
    coChangeScore: number;
  };
  affectedFiles: string[];
  testTargets: string[];
  untestedSymbols: { id: string; name: string; filePath: string }[];
  contracts: {
    kind: string;
    canonicalId: string;
    role: string;
    filePath: string;
    line: number;
  }[];
  artifacts: {
    path: string;
    kind: string;
    title: string;
  }[];
}

export interface RepoCommunity {
  id: string;
  name: string;
  rootPath: string;
  fileCount: number;
  symbolCount: number;
  files: string[];
  topSymbols: { name: string; filePath: string; kind: string }[];
  contracts: string[];
  keywords: string[];
}

/**
 * Files eligible for the native store: the same discovery as text search
 * (`files()`: privacy filter, gitignore and `exclude` globs, generated output,
 * size and count budgets; works outside Git), minus binary formats.
 */
export function listIndexableFiles(
  root: string,
  exclude: string[] = [],
  skipped?: SkippedPath[],
): string[] {
  return discoverFiles(root, exclude, MAX_INDEX_FILES, { skipped })
    .filter((p) => !BINARY_EXT_RE.test(p))
    .sort();
}

/**
 * Candidate terms for a symbol: the identifier subwords (camelCase, snake_case,
 * digits, plus the stems `splitIdentifierTokens` adds) of the same text its
 * vector is embedded from (`path name signature bodyPreview`, first 400
 * tokens), plus the whole canonical name for prefix matches on joined
 * identifiers. Hybrid search matches query subwords against these terms to pick
 * which symbol vectors to score on large stores.
 */
export function symbolTerms(s: {
  filePath: string;
  name: string;
  canonicalName: string;
  signature: string;
  bodyPreview: string;
}): string {
  const tokens = splitIdentifierTokens(
    `${s.filePath} ${s.name} ${s.signature} ${s.bodyPreview}`,
  ).slice(0, 400);
  const canonical = s.canonicalName.toLowerCase();
  if (canonical) tokens.push(canonical);
  return [...new Set(tokens)].join(" ");
}

/** Runs `fn` over `values` in chunks small enough for SQLite's parameter limit. */
export function chunked<T, R>(values: T[], fn: (chunk: T[]) => R[]): R[] {
  const out: R[] = [];
  for (let i = 0; i < values.length; i += MAX_SQL_PARAMS)
    out.push(...fn(values.slice(i, i + MAX_SQL_PARAMS)));
  return out;
}

export type IndexFreshness = "fresh" | "stale" | "missing";

export interface IndexDelta {
  status: IndexFreshness;
  storeRoot: string;
  isLinkedWorktree: boolean;
  indexedAt: string | null;
  indexed: number;
  /** Working-tree files that are eligible but not in the store. */
  added: string[];
  /** Files whose content hash differs from the store. */
  modified: string[];
  /** Store rows whose file is gone, ineligible, or no longer indexable. */
  deleted: string[];
  /** Files the last build could not index. */
  failed: string[];
}

export type StoreState = {
  hashes: Map<string, string>;
  indexedAt: string | null;
  failed: string[];
};

export function readStoreState(db: StoreDb): StoreState {
  const hashes = new Map<string, string>();
  for (const r of db.query("SELECT path, hash FROM files").all() as {
    path: string;
    hash: string;
  }[])
    hashes.set(r.path, r.hash);
  let failed: string[] = [];
  try {
    const raw = getMeta(db, "index_failed");
    failed = raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    failed = [];
  }
  return { hashes, indexedAt: getMeta(db, "indexed_at"), failed };
}

/**
 * Compares the working tree at `root` with the store it reads from, using the
 * same content hashes (via the mtime + ctime + size stat cache) that index
 * builds use to skip unchanged files. Read-only.
 */
export function computeIndexDelta(
  root: string,
  state: StoreState | null,
  storeRoot: string,
  isLinkedWorktree: boolean,
  exclude: string[] = [],
): IndexDelta {
  const base = {
    storeRoot,
    isLinkedWorktree,
    indexedAt: state?.indexedAt ?? null,
    indexed: state?.hashes.size ?? 0,
    failed: state?.failed ?? [],
  };
  const delta = computeWorktreeOverlay(
    root,
    storeRoot,
    state?.hashes ?? new Map(),
    exclude,
    listIndexableFiles(root, exclude),
  );
  const status: IndexFreshness =
    !state || !state.indexedAt
      ? "missing"
      : delta.overlayCount > 0 || state.failed.length > 0
        ? "stale"
        : "fresh";
  return {
    ...base,
    status,
    added: delta.added,
    modified: delta.modified,
    deleted: delta.deleted,
  };
}

/** Detailed freshness of the native store for `root` (see {@link indexFreshness}). */
export function indexDelta(
  root: string,
  cfg?: Pick<Config, "exclude">,
): IndexDelta {
  const { storeRoot, isLinkedWorktree } = resolveStoreRoot(root);
  const state = withStoreReadOnly(storeRoot, readStoreState);
  return computeIndexDelta(
    root,
    state,
    storeRoot,
    isLinkedWorktree,
    cfg?.exclude ?? [],
  );
}

/**
 * Whether the native store matches the working tree: "missing" when never
 * built, "stale" when any eligible file was added, changed, or removed (or the
 * last build failed on a file), otherwise "fresh". Read-only.
 */
export function indexFreshness(
  root: string,
  cfg?: Pick<Config, "exclude">,
): IndexFreshness {
  return indexDelta(root, cfg).status;
}

function resolveImportPath(
  srcFile: string,
  hint: string,
  allFiles: Set<string>,
): string | null {
  if (!hint) return null;
  if (allFiles.has(hint)) return hint;
  if (hint.startsWith(".")) {
    const base = posix.normalize(posix.join(dirname(srcFile), hint));
    const candidates = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.jsx`,
      `${base}.mjs`,
      `${base}.py`,
      `${base}/index.ts`,
      `${base}/index.tsx`,
      `${base}/index.js`,
      `${base}/__init__.py`,
    ];
    for (const c of candidates) {
      if (allFiles.has(c)) return c;
    }
  }
  return null;
}

const TIER_RANK: Record<EdgeTier, number> = {
  lsp: 3,
  ast: 2,
  heuristic: 1,
};

function minTier(a: EdgeTier, b: EdgeTier): EdgeTier {
  return TIER_RANK[a] <= TIER_RANK[b] ? a : b;
}

function precomputeCoChangeCounts(root: string): Map<string, number> {
  const res = run(
    "git",
    ["log", "-n", "200", "--name-only", "--pretty=format:---"],
    root,
    6_000,
  );
  const partners = new Map<string, Set<string>>();
  if (res.status !== "pass") return new Map();

  let commitFiles: string[] = [];
  const flush = () => {
    // Skip giant bulk commits (e.g. formatting/lockfile sweeps) that add noise
    if (commitFiles.length > 1 && commitFiles.length <= 40) {
      for (let i = 0; i < commitFiles.length; i++) {
        const a = commitFiles[i];
        if (!a) continue;
        let set = partners.get(a);
        if (!set) {
          set = new Set<string>();
          partners.set(a, set);
        }
        for (let j = 0; j < commitFiles.length; j++) {
          if (i === j) continue;
          const b = commitFiles[j];
          if (b) set.add(b);
        }
      }
    }
    commitFiles = [];
  };

  for (const raw of res.out.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "---") {
      flush();
    } else if (line) {
      commitFiles.push(line.replace(/\\/g, "/"));
    }
  }
  flush();

  const counts = new Map<string, number>();
  for (const [file, set] of partners) {
    counts.set(file, set.size);
  }
  return counts;
}

function resolveSingleEdge(
  e: {
    src_file: string;
    dst_name: string;
    dst_file: string | null;
    kind: string;
    tier: EdgeTier;
    confidence: number;
  },
  allFiles: Set<string>,
  byFileAndName: Map<string, string>,
  byName: Map<string, { id: string; file: string; exported: boolean }[]>,
  reExportLookup?: Map<
    string,
    { targetFile: string; exportedName: string; targetName: string }[]
  >,
  importLookup?: Map<string, string>,
): {
  dstId: string | null;
  dstFile: string | null;
  tier: EdgeTier;
  confidence: number;
} {
  let dstId: string | null = null;
  let dstFile: string | null = e.dst_file;
  let tier: EdgeTier = e.tier;
  let confidence = e.confidence;

  if (!dstFile && e.kind === "call" && importLookup) {
    const importedFrom = importLookup.get(`${e.src_file}::${e.dst_name}`);
    if (importedFrom) dstFile = importedFrom;
  }

  if (dstFile) {
    const resolvedFile = resolveImportPath(e.src_file, dstFile, allFiles);
    if (resolvedFile) {
      dstFile = resolvedFile;
      dstId = byFileAndName.get(`${resolvedFile}::${e.dst_name}`) ?? null;
      // Follow barrel re-exports up to 2 hops (e.g. index.ts -> sub/index.ts -> mod.ts)
      // BEFORE falling back to a file-level import edge
      if (!dstId && reExportLookup) {
        let curFile = resolvedFile;
        let curName = e.dst_name;
        for (let hop = 0; hop < 2; hop++) {
          const hops = reExportLookup.get(curFile) ?? [];
          const hit =
            hops.find((h) => h.exportedName === curName) ??
            hops.find((h) => h.exportedName === "*");
          if (!hit) break;
          curFile = hit.targetFile;
          if (hit.targetName !== "*") curName = hit.targetName;
          const nextId = byFileAndName.get(`${curFile}::${curName}`);
          if (nextId) {
            dstId = nextId;
            dstFile = curFile;
            tier = "ast";
            confidence = Math.max(confidence, 0.9);
            break;
          }
        }
      }
      if (!dstId && e.kind === "import") {
        dstId = `file:${resolvedFile}`;
      }
      if (dstId) {
        tier = tier === "lsp" ? "lsp" : "ast";
        confidence = Math.max(confidence, 0.9);
      }
    }
  }

  if (!dstId) {
    const candidates = byName.get(e.dst_name) ?? [];
    const sameFile = candidates.find((c) => c.file === e.src_file);
    if (sameFile) {
      dstId = sameFile.id;
      dstFile = sameFile.file;
      tier = "ast";
      confidence = 0.88;
    } else if (candidates.length === 1 && candidates[0]) {
      dstId = candidates[0].id;
      dstFile = candidates[0].file;
      tier = "heuristic";
      confidence = 0.65;
    } else if (candidates.length > 1) {
      const exp = candidates.filter((c) => c.exported);
      const pick = exp.length === 1 ? exp[0] : candidates[0];
      if (pick) {
        dstId = pick.id;
        dstFile = pick.file;
        tier = "heuristic";
        confidence = 0.45;
      }
    }
  }

  return { dstId, dstFile, tier, confidence };
}

function recomputeResolutionAndReach(
  db: StoreDb,
  dirty?: {
    files: Set<string>;
    symbolNames: Set<string>;
    full: boolean;
  },
): {
  edges: number;
  reachEntries: number;
} {
  const filesRows = db.query("SELECT path FROM files").all() as {
    path: string;
  }[];
  const allFiles = new Set(filesRows.map((r) => r.path));
  const symRows = db
    .query("SELECT id, file_path, name, is_exported FROM symbols")
    .all() as {
    id: string;
    file_path: string;
    name: string;
    is_exported: number;
  }[];

  const byFileAndName = new Map<string, string>();
  const byName = new Map<
    string,
    { id: string; file: string; exported: boolean }[]
  >();
  for (const s of symRows) {
    byFileAndName.set(`${s.file_path}::${s.name}`, s.id);
    const list = byName.get(s.name) ?? [];
    list.push({ id: s.id, file: s.file_path, exported: s.is_exported === 1 });
    byName.set(s.name, list);
  }

  const incrementalMode =
    Boolean(dirty) &&
    !dirty?.full &&
    (dirty?.files.size ?? 0) > 0 &&
    (dirty?.files.size ?? 0) < Math.max(8, Math.floor(allFiles.size / 2));

  const edgeRows = db
    .query(
      "SELECT id, src_id, dst_id, dst_name, src_file, dst_file, kind, tier, confidence, alias FROM edges",
    )
    .all() as {
    id: number;
    src_id: string;
    dst_id: string | null;
    dst_name: string;
    src_file: string;
    dst_file: string | null;
    kind: string;
    tier: EdgeTier;
    confidence: number;
    alias: string | null;
  }[];

  // Build barrel re-export index and file-local import lookup so imports and calls
  // through index.ts (including aliased re-exports) resolve to defining modules
  const reExportLookup = new Map<
    string,
    { targetFile: string; exportedName: string; targetName: string }[]
  >();
  const importLookup = new Map<string, string>();
  for (const e of edgeRows) {
    if (e.kind === "import" && e.dst_file) {
      const localName = e.alias || e.dst_name;
      if (localName && localName !== "*") {
        importLookup.set(`${e.src_file}::${localName}`, e.dst_file);
      }
      continue;
    }
    if (e.kind !== "re_export" || !e.dst_file) continue;
    const targetFile = resolveImportPath(e.src_file, e.dst_file, allFiles);
    if (!targetFile) continue;
    const list = reExportLookup.get(e.src_file) ?? [];
    list.push({
      targetFile,
      exportedName: e.alias || e.dst_name,
      targetName: e.dst_name,
    });
    reExportLookup.set(e.src_file, list);
  }

  const updateEdge = db.query(
    "UPDATE edges SET dst_id = ?, dst_file = ?, tier = ?, confidence = ? WHERE id = ?",
  );

  // Adjacency for reverse reachability: target_id -> callers
  const reverseAdj = new Map<
    string,
    { callerId: string; callerFile: string; tier: EdgeTier }[]
  >();
  // Forward adjacency (caller_id -> targets) to find which targets are affected by dirty callers
  const forwardAdj = new Map<string, Set<string>>();
  const dirtyTargets = new Set<string>();

  db.exec("BEGIN");
  try {
    for (const e of edgeRows) {
      const needsResolve =
        !incrementalMode ||
        e.dst_id === null ||
        dirty?.files.has(e.src_file) ||
        (e.dst_file !== null && dirty?.files.has(e.dst_file)) ||
        dirty?.symbolNames.has(e.dst_name);

      let dstId = e.dst_id;
      let dstFile = e.dst_file;
      let tier = e.tier;
      let confidence = e.confidence;

      if (needsResolve) {
        const prevDstId = e.dst_id;
        const resolved = resolveSingleEdge(
          e,
          allFiles,
          byFileAndName,
          byName,
          reExportLookup,
          importLookup,
        );
        dstId = resolved.dstId;
        dstFile = resolved.dstFile;
        tier = resolved.tier;
        confidence = resolved.confidence;
        if (
          dstId !== prevDstId ||
          dstFile !== e.dst_file ||
          tier !== e.tier ||
          confidence !== e.confidence
        ) {
          updateEdge.run(dstId, dstFile, tier, confidence, e.id);
        }
        if (incrementalMode) {
          if (prevDstId) dirtyTargets.add(prevDstId);
          if (dstId) dirtyTargets.add(dstId);
          dirtyTargets.add(e.src_id);
        }
      }

      if (dstId && e.src_id !== dstId) {
        const list = reverseAdj.get(dstId) ?? [];
        list.push({ callerId: e.src_id, callerFile: e.src_file, tier });
        reverseAdj.set(dstId, list);

        if (incrementalMode) {
          let fwd = forwardAdj.get(e.src_id);
          if (!fwd) {
            fwd = new Set<string>();
            forwardAdj.set(e.src_id, fwd);
          }
          fwd.add(dstId);
        }
      }
    }

    const insertReach = db.query(
      "INSERT OR IGNORE INTO reach(target_id, caller_id, caller_file, depth, min_tier) VALUES (?, ?, ?, ?, ?)",
    );

    // Determine which targets need depth-3 BFS recomputation
    let targetsToCompute: Iterable<string>;
    if (incrementalMode && dirty) {
      // Expand dirtyTargets up to 3 hops forward so any target whose indirect callers changed is refreshed
      const affectedTargets = new Set<string>(dirtyTargets);
      const expandQueue: { id: string; depth: number }[] = [];
      for (const t of dirtyTargets) expandQueue.push({ id: t, depth: 0 });
      while (expandQueue.length > 0) {
        const cur = expandQueue.shift();
        if (!cur || cur.depth >= 3) continue;
        const nextTargets = forwardAdj.get(cur.id);
        if (!nextTargets) continue;
        for (const nt of nextTargets) {
          if (!affectedTargets.has(nt)) {
            affectedTargets.add(nt);
            expandQueue.push({ id: nt, depth: cur.depth + 1 });
          }
        }
      }

      // Also include any target that previously had a caller in a dirty/deleted file
      const delReachByCallerFile = db.query(
        "DELETE FROM reach WHERE caller_file = ?",
      );
      const delReachByTarget = db.query(
        "DELETE FROM reach WHERE target_id = ?",
      );
      const findTargetsByCallerFile = db.query(
        "SELECT DISTINCT target_id FROM reach WHERE caller_file = ?",
      );
      for (const f of dirty.files) {
        for (const row of findTargetsByCallerFile.all(f) as {
          target_id: string;
        }[]) {
          affectedTargets.add(row.target_id);
        }
        delReachByCallerFile.run(f);
      }
      for (const tid of affectedTargets) {
        delReachByTarget.run(tid);
      }
      targetsToCompute = affectedTargets;
    } else {
      db.exec("DELETE FROM reach");
      targetsToCompute = reverseAdj.keys();
    }

    let reachCount = 0;
    for (const targetId of targetsToCompute) {
      const direct = reverseAdj.get(targetId);
      if (!direct || direct.length === 0) continue;

      const visited = new Map<string, { depth: number; tier: EdgeTier }>();
      const queue: {
        callerId: string;
        callerFile: string;
        depth: number;
        tier: EdgeTier;
      }[] = [];

      for (const d of direct) {
        if (!visited.has(d.callerId)) {
          visited.set(d.callerId, { depth: 1, tier: d.tier });
          queue.push({ ...d, depth: 1 });
        }
      }

      while (queue.length > 0) {
        const cur = queue.shift();
        if (!cur) break;
        insertReach.run(
          targetId,
          cur.callerId,
          cur.callerFile,
          cur.depth,
          cur.tier,
        );
        reachCount++;
        if (cur.depth >= 3) continue;
        const nexts = reverseAdj.get(cur.callerId) ?? [];
        for (const n of nexts) {
          if (n.callerId === targetId || visited.has(n.callerId)) continue;
          const nextTier = minTier(cur.tier, n.tier);
          visited.set(n.callerId, { depth: cur.depth + 1, tier: nextTier });
          queue.push({
            callerId: n.callerId,
            callerFile: n.callerFile,
            depth: cur.depth + 1,
            tier: nextTier,
          });
        }
      }
    }
    db.exec("COMMIT");
    return { edges: edgeRows.length, reachEntries: reachCount };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function rebuildIndex(
  root: string,
  cfg?: Pick<Config, "exclude" | "artifacts">,
  options: { full?: boolean } = {},
): IndexStats {
  const db = openStore(root);
  try {
    const files = listIndexableFiles(root, cfg?.exclude ?? []);
    const fileSet = new Set(files);
    const artifactPaths = cfg?.artifacts?.paths ?? [];

    const existing = new Map<string, { id: number; hash: string }>();
    if (!options.full) {
      const rows = db.query("SELECT id, path, hash FROM files").all() as {
        id: number;
        path: string;
        hash: string;
      }[];
      for (const r of rows) existing.set(r.path, { id: r.id, hash: r.hash });
    } else {
      db.exec(
        "DELETE FROM files_fts; DELETE FROM files; DELETE FROM symbol_terms; DELETE FROM symbols; DELETE FROM edges; DELETE FROM reach; DELETE FROM contracts; DELETE FROM artifacts; DELETE FROM dataflow_edges; DELETE FROM symbol_scores;",
      );
    }

    const removed: string[] = [];
    for (const oldPath of existing.keys()) {
      if (!fileSet.has(oldPath)) removed.push(oldPath);
    }

    const getSymNamesForFile = db.query(
      "SELECT name FROM symbols WHERE file_path = ?",
    );
    const delFile = db.query("DELETE FROM files WHERE path = ?");
    const delFtsByRowId = db.query("DELETE FROM files_fts WHERE rowid = ?");
    // Term rows go first: they are found through the file's symbol rows.
    const delSymTerms = db.query(
      "DELETE FROM symbol_terms WHERE rowid IN (SELECT rid FROM symbols WHERE file_path = ?)",
    );
    const delSym = db.query("DELETE FROM symbols WHERE file_path = ?");
    const delEdge = db.query("DELETE FROM edges WHERE src_file = ?");
    const delContract = db.query("DELETE FROM contracts WHERE file_path = ?");
    const delArtifact = db.query("DELETE FROM artifacts WHERE path = ?");
    const delDataflow = db.query(
      "DELETE FROM dataflow_edges WHERE file_path = ?",
    );

    const insFile = db.query(
      `INSERT INTO files(path, hash, mtime_ms, size, language, is_test, is_generated, is_doc, line_count, cochange_count, vector)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id`,
    );
    const insFts = db.query(
      "INSERT INTO files_fts(rowid, path, title, body) VALUES (?, ?, ?, ?)",
    );
    const insSym = db.query(
      `INSERT OR REPLACE INTO symbols(id, file_path, name, canonical_name, qualified_name, kind, start_line, end_line, signature, body_preview, is_test, is_exported, complexity, vector)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING rid`,
    );
    const insSymTerms = db.query(
      "INSERT INTO symbol_terms(rowid, terms) VALUES (?, ?)",
    );
    const insEdge = db.query(
      `INSERT INTO edges(src_id, dst_id, dst_name, src_file, dst_file, kind, tier, confidence, line, alias)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insContract = db.query(
      `INSERT OR REPLACE INTO contracts(id, kind, canonical_id, role, file_path, line, symbol_id, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insArtifact = db.query(
      `INSERT OR REPLACE INTO artifacts(id, path, kind, title, linked_paths_json, linked_symbols_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const insDataflow = db.query(
      `INSERT INTO dataflow_edges(src_id, src_var, dst_var, dst_symbol, file_path, kind, line)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );

    const dirtyFiles = new Set<string>();
    const dirtySymbolNames = new Set<string>();
    /** Deletes every row for a file so stale content is never served. */
    const dropFile = (rel: string) => {
      dirtyFiles.add(rel);
      for (const r of getSymNamesForFile.all(rel) as { name: string }[]) {
        dirtySymbolNames.add(r.name);
      }
      const prev = existing.get(rel);
      if (prev) delFtsByRowId.run(prev.id);
      delFile.run(rel);
      delSymTerms.run(rel);
      delSym.run(rel);
      delEdge.run(rel);
      delContract.run(rel);
      delArtifact.run(rel);
      delDataflow.run(rel);
    };

    // Skip decisions use the same content hash as freshness checks: the stat
    // cache (mtime + ctime + size) answers for untouched files, and any stat
    // change forces a re-read and hash.
    const prevCache = loadStatCache(root);
    const nextCache: StatCache = Object.create(null);
    const unindexed: string[] = [];
    const failed: string[] = [];
    let updated = 0;
    let dropped = 0;
    db.exec("BEGIN");
    try {
      for (const rel of removed) dropFile(rel);

      for (const rel of files) {
        db.exec("SAVEPOINT index_file");
        try {
          const prev = existing.get(rel);
          const cachedHash = hashFileCached(root, rel, prevCache, nextCache);
          if (prev && cachedHash !== null && prev.hash === cachedHash) {
            db.exec("RELEASE index_file");
            continue;
          }
          // source() rejects binary (NUL) and secret-bearing content.
          const content = cachedHash === null ? null : source(root, rel);
          if (content === null) {
            if (prev) {
              dropFile(rel);
              dropped++;
            }
            unindexed.push(rel);
            db.exec("RELEASE index_file");
            continue;
          }
          const hash = digest(content);
          if (prev && prev.hash === hash) {
            db.exec("RELEASE index_file");
            continue;
          }
          const st = lstatSync(scoped(root, rel));
          if (prev) dropFile(rel);
          else dirtyFiles.add(rel);

          const safe = extractFileSafely(rel, content, artifactPaths);
          if (!safe.extraction) {
            unindexed.push(rel);
            db.exec("RELEASE index_file");
            continue;
          }
          const ext = safe.extraction;
          const inserted = insFile.get(
            rel,
            hash,
            st.mtimeMs,
            st.size,
            ext.language,
            ext.isTest ? 1 : 0,
            ext.isGenerated ? 1 : 0,
            ext.isDoc ? 1 : 0,
            ext.lineCount,
            0,
            packVector(ext.fileVector),
          ) as { id: number };

          const title = ext.artifact?.title ?? rel.split("/").pop() ?? rel;
          insFts.run(inserted.id, rel, title, content);

          for (const s of ext.symbols) {
            dirtySymbolNames.add(s.name);
            const sym = insSym.get(
              s.id,
              s.filePath,
              s.name,
              s.canonicalName,
              s.qualifiedName,
              s.kind,
              s.startLine,
              s.endLine,
              s.signature,
              s.bodyPreview,
              s.isTest ? 1 : 0,
              s.isExported ? 1 : 0,
              s.complexity,
              packVector(s.vector),
            ) as { rid: number };
            insSymTerms.run(sym.rid, symbolTerms(s));
          }
          for (const e of ext.edges) {
            insEdge.run(
              e.srcId,
              e.dstName,
              e.srcFile,
              e.dstHint,
              e.kind,
              e.tier,
              e.confidence,
              e.line,
              e.alias ?? null,
            );
          }
          for (const df of ext.dataflow) {
            insDataflow.run(
              df.srcId,
              df.srcVar,
              df.dstVar,
              df.dstSymbol,
              df.filePath,
              df.kind,
              df.line,
            );
          }
          for (const c of ext.contracts) {
            insContract.run(
              c.id,
              c.kind,
              c.canonicalId,
              c.role,
              c.filePath,
              c.line,
              c.symbolId,
              c.detail,
            );
          }
          if (ext.artifact) {
            insArtifact.run(
              ext.artifact.id,
              ext.artifact.path,
              ext.artifact.kind,
              ext.artifact.title,
              JSON.stringify(ext.artifact.linkedPaths),
              JSON.stringify(ext.artifact.linkedSymbols),
            );
          }
          db.exec("RELEASE index_file");
          updated++;
        } catch {
          // Undo this file's partial writes, then drop its old rows so stale
          // content is never served; the failure is reported and keeps the
          // store from reporting fresh.
          db.exec("ROLLBACK TO index_file");
          db.exec("RELEASE index_file");
          if (existing.has(rel)) {
            dropFile(rel);
            dropped++;
          }
          delete nextCache[rel];
          failed.push(rel);
        }
      }
      setMeta(db, "index_failed", JSON.stringify(failed.slice(0, 200)));
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    const removedCount = removed.length + dropped;
    if (updated > 0 || removedCount > 0 || options.full) {
      recomputeResolutionAndReach(db, {
        files: dirtyFiles,
        symbolNames: dirtySymbolNames,
        full: Boolean(options.full),
      });

      // Single-pass git co-change precomputation (eliminates subprocesses at impact query time)
      const cochange = precomputeCoChangeCounts(root);
      if (cochange.size > 0) {
        const updCochange = db.query(
          "UPDATE files SET cochange_count = ? WHERE path = ?",
        );
        db.exec("BEGIN");
        try {
          for (const [path, count] of cochange) {
            updCochange.run(count, path);
          }
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      }

      // Compute HITS authority/hub centrality scores over resolved symbol edges
      const resolvedEdges = db
        .query(
          "SELECT src_id AS src, dst_id AS dst FROM edges WHERE dst_id IS NOT NULL",
        )
        .all() as { src: string; dst: string }[];
      const hits = computeHitsScores(resolvedEdges);
      const insScore = db.query(
        "INSERT OR REPLACE INTO symbol_scores(symbol_id, authority, hub, churn) VALUES (?, ?, ?, ?)",
      );
      db.exec("BEGIN");
      try {
        db.exec("DELETE FROM symbol_scores");
        for (const [symId, sc] of hits) {
          const fPath = symId.split("#")[0] ?? "";
          const churn = cochange.get(fPath) ?? 0;
          insScore.run(symId, sc.authority, sc.hub, churn);
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    }

    // Deterministic Merkle root hash over sorted (path, hash) pairs for O(1) change detection
    const hashRows = db
      .query("SELECT path, hash FROM files ORDER BY path ASC")
      .all() as { path: string; hash: string }[];
    const merkleRoot = digest(
      hashRows.map((r) => `${r.path}:${r.hash}`).join("\n"),
    );
    setMeta(db, "merkle_root", merkleRoot);

    const indexedAt = new Date().toISOString();
    setMeta(db, "indexed_at", indexedAt);

    // Share the stat cache with freshness checks so unchanged files are not re-read.
    const cache: StatCache = Object.assign(
      Object.create(null),
      prevCache,
      nextCache,
    );
    for (const rel of [...removed, ...failed]) delete cache[rel];
    atomic(root, STAT_CACHE_REL, json(cache));

    const count = (table: string) =>
      (
        db.query(`SELECT COUNT(*) AS c FROM ${table}`).get() as {
          c?: number;
        } | null
      )?.c ?? 0;

    return {
      status: failed.length > 0 ? "partial" : "fresh",
      filesIndexed: count("files"),
      filesUpdated: updated,
      filesRemoved: removedCount,
      filesUnindexed: unindexed.length,
      unindexedPaths: unindexed.slice(0, 50),
      filesFailed: failed.length,
      failedPaths: failed.slice(0, 50),
      symbols: count("symbols"),
      edges: count("edges"),
      reachEntries: count("reach"),
      contracts: count("contracts"),
      artifacts: count("artifacts"),
      dataflowEdges: count("dataflow_edges"),
      merkleRoot,
      incremental: !options.full && existing.size > 0,
      indexedAt,
    };
  } finally {
    db.close();
  }
}

export function resolveStoreRoot(root: string): {
  storeRoot: string;
  isLinkedWorktree: boolean;
} {
  const wt = detectWorktreePrimary(root);
  if (wt.isLinkedWorktree && wt.primaryRoot) {
    // Prefer local worktree store if explicitly indexed, otherwise share primary checkout store
    const hasLocal = withStoreReadOnly(root, () => true) === true;
    if (!hasLocal) {
      return { storeRoot: wt.primaryRoot, isLinkedWorktree: true };
    }
  }
  return { storeRoot: root, isLinkedWorktree: wt.isLinkedWorktree };
}

export function readIndexSummary(root: string) {
  const { storeRoot, isLinkedWorktree } = resolveStoreRoot(root);
  const summary = withStoreReadOnly(storeRoot, (db) => {
    const count = (table: string) =>
      (
        db.query(`SELECT COUNT(*) AS c FROM ${table}`).get() as {
          c?: number;
        } | null
      )?.c ?? 0;
    return {
      indexed: true,
      storeRoot,
      isLinkedWorktree,
      indexedAt: getMeta(db, "indexed_at"),
      merkleRoot: getMeta(db, "merkle_root"),
      files: count("files"),
      symbols: count("symbols"),
      edges: count("edges"),
      reach: count("reach"),
      contracts: count("contracts"),
      artifacts: count("artifacts"),
    };
  });
  return (
    summary ?? {
      indexed: false,
      storeRoot,
      isLinkedWorktree,
      indexedAt: null,
      merkleRoot: null,
      files: 0,
      symbols: 0,
      edges: 0,
      reach: 0,
      contracts: 0,
      artifacts: 0,
    }
  );
}

export function traceSymbol(
  root: string,
  symbolQuery: string,
  limit = 40,
): TraceResult {
  const { storeRoot } = resolveStoreRoot(root);
  const empty: TraceResult = {
    query: symbolQuery,
    definitions: [],
    callers: { lsp: [], ast: [], heuristic: [] },
    callees: { lsp: [], ast: [], heuristic: [] },
    nameOnlyCandidates: [],
    tierSummary: { lsp: 0, ast: 0, heuristic: 0 },
  };

  return (
    withStoreReadOnly(storeRoot, (db) => {
      const defs = db
        .query(
          `SELECT id, name, file_path, kind, start_line, end_line, signature
           FROM symbols
           WHERE name = ? OR qualified_name = ? OR id = ? OR name LIKE ?
           ORDER BY CASE WHEN name = ? THEN 0 ELSE 1 END, is_test ASC
           LIMIT 12`,
        )
        .all(
          symbolQuery,
          symbolQuery,
          symbolQuery,
          `%${symbolQuery}%`,
          symbolQuery,
        ) as {
        id: string;
        name: string;
        file_path: string;
        kind: string;
        start_line: number;
        end_line: number;
        signature: string;
      }[];

      const defIds = new Set(defs.map((d) => d.id));
      const defNames = new Set(defs.map((d) => d.name));
      if (defNames.size === 0) defNames.add(symbolQuery);

      const symLookup = new Map<string, { name: string; filePath: string }>();
      for (const s of db
        .query("SELECT id, name, file_path FROM symbols")
        .all() as { id: string; name: string; file_path: string }[]) {
        symLookup.set(s.id, { name: s.name, filePath: s.file_path });
      }

      const callers: TraceResult["callers"] = {
        lsp: [],
        ast: [],
        heuristic: [],
      };
      const callees: TraceResult["callees"] = {
        lsp: [],
        ast: [],
        heuristic: [],
      };
      const nameOnlyCandidates: TraceEdge[] = [];
      const tierSummary: Record<EdgeTier, number> = {
        lsp: 0,
        ast: 0,
        heuristic: 0,
      };

      const seenIn = new Set<string>();
      const pushIncoming = (r: {
        src_id: string;
        dst_id: string | null;
        dst_name: string;
        src_file: string;
        kind: string;
        tier: EdgeTier;
        confidence: number;
        line: number;
      }) => {
        const key = `${r.src_id}|${r.dst_id ?? r.dst_name}|${r.kind}|${r.line}`;
        if (seenIn.has(key)) return;
        seenIn.add(key);
        const srcMeta = symLookup.get(r.src_id);
        const edge: TraceEdge = {
          symbolId: r.src_id,
          symbolName: srcMeta?.name ?? r.src_id,
          filePath: r.src_file,
          line: r.line,
          kind: r.kind,
          tier: r.tier,
          confidence: r.confidence,
        };
        if (r.tier === "heuristic" && (!r.dst_id || !defIds.has(r.dst_id))) {
          nameOnlyCandidates.push(edge);
        } else {
          callers[r.tier].push(edge);
        }
        tierSummary[r.tier]++;
      };

      for (const id of defIds) {
        const byIdRows = db
          .query(
            `SELECT src_id, dst_id, dst_name, src_file, kind, tier, confidence, line
             FROM edges
             WHERE dst_id = ?
             ORDER BY confidence DESC
             LIMIT ?`,
          )
          .all(id, limit) as {
          src_id: string;
          dst_id: string | null;
          dst_name: string;
          src_file: string;
          kind: string;
          tier: EdgeTier;
          confidence: number;
          line: number;
        }[];
        for (const r of byIdRows) pushIncoming(r);
      }

      for (const name of defNames) {
        const inRows = db
          .query(
            `SELECT src_id, dst_id, dst_name, src_file, kind, tier, confidence, line
             FROM edges
             WHERE dst_name = ?
             ORDER BY confidence DESC
             LIMIT ?`,
          )
          .all(name, limit) as {
          src_id: string;
          dst_id: string | null;
          dst_name: string;
          src_file: string;
          kind: string;
          tier: EdgeTier;
          confidence: number;
          line: number;
        }[];
        for (const r of inRows) pushIncoming(r);
      }

      for (const id of defIds) {
        const outRows = db
          .query(
            `SELECT dst_id, dst_name, dst_file, kind, tier, confidence, line
             FROM edges
             WHERE src_id = ?
             ORDER BY confidence DESC
             LIMIT ?`,
          )
          .all(id, limit) as {
          dst_id: string | null;
          dst_name: string;
          dst_file: string | null;
          kind: string;
          tier: EdgeTier;
          confidence: number;
          line: number;
        }[];
        for (const r of outRows) {
          const edge: TraceEdge = {
            symbolId: r.dst_id ?? r.dst_name,
            symbolName: r.dst_name,
            filePath: r.dst_file ?? "",
            line: r.line,
            kind: r.kind,
            tier: r.tier,
            confidence: r.confidence,
          };
          callees[r.tier].push(edge);
          tierSummary[r.tier]++;
        }
      }

      return {
        query: symbolQuery,
        definitions: defs.map((d) => ({
          id: d.id,
          name: d.name,
          filePath: d.file_path,
          kind: d.kind,
          startLine: d.start_line,
          endLine: d.end_line,
          signature: d.signature,
        })),
        callers,
        callees,
        nameOnlyCandidates,
        tierSummary,
      };
    }) ?? empty
  );
}

export function impactAnalysis(root: string, target: string): ImpactResult {
  const { storeRoot } = resolveStoreRoot(root);
  const empty: ImpactResult = {
    target,
    resolvedSymbols: [],
    blastRadius: {
      score: 0,
      level: "low",
      directCallers: 0,
      transitiveReach: 0,
      affectedFiles: 0,
      maxComplexity: 0,
      coChangeScore: 0,
    },
    affectedFiles: [],
    testTargets: [],
    untestedSymbols: [],
    contracts: [],
    artifacts: [],
  };

  return (
    withStoreReadOnly(storeRoot, (db) => {
      const syms = db
        .query(
          `SELECT id, name, file_path, complexity, is_test
           FROM symbols
           WHERE file_path = ? OR name = ? OR id = ? OR qualified_name = ?
           ORDER BY is_test ASC
           LIMIT 30`,
        )
        .all(target, target, target, target) as {
        id: string;
        name: string;
        file_path: string;
        complexity: number;
        is_test: number;
      }[];

      const affected = new Set<string>();
      const testTargets = new Set<string>();
      const untestedSymbols: { id: string; name: string; filePath: string }[] =
        [];
      let directCallers = 0;
      let transitiveReach = 0;
      let maxComplexity = 0;

      const targetFiles = new Set<string>(syms.map((s) => s.file_path));
      if (target.includes("/") || target.includes(".")) targetFiles.add(target);

      for (const s of syms) {
        affected.add(s.file_path);
        maxComplexity = Math.max(maxComplexity, s.complexity);

        const reachRows = db
          .query(
            "SELECT caller_id, caller_file, depth FROM reach WHERE target_id = ?",
          )
          .all(s.id) as {
          caller_id: string;
          caller_file: string;
          depth: number;
        }[];

        let hasTest = s.is_test === 1;
        for (const r of reachRows) {
          transitiveReach++;
          if (r.depth === 1) directCallers++;
          affected.add(r.caller_file);
          if (isTestPath(r.caller_file)) {
            testTargets.add(r.caller_file);
            hasTest = true;
          }
        }
        if (!hasTest && s.is_test === 0) {
          untestedSymbols.push({
            id: s.id,
            name: s.name,
            filePath: s.file_path,
          });
        }
      }

      // Also include file-level importers for file targets
      for (const tf of targetFiles) {
        const importers = db
          .query("SELECT DISTINCT src_file FROM edges WHERE dst_file = ?")
          .all(tf) as { src_file: string }[];
        for (const imp of importers) {
          affected.add(imp.src_file);
          if (isTestPath(imp.src_file)) testTargets.add(imp.src_file);
        }
      }

      const primaryFile = [...targetFiles][0] ?? "";
      const coChangeScore = primaryFile
        ? ((
            db
              .query("SELECT cochange_count FROM files WHERE path = ?")
              .get(primaryFile) as { cochange_count?: number } | null
          )?.cochange_count ?? 0)
        : 0;

      // Composite blast-radius score (0-100): fan-in, reach, file spread, complexity, git co-change
      const score = Math.min(
        100,
        Math.round(
          Math.min(30, directCallers * 4) +
            Math.min(25, transitiveReach * 2) +
            Math.min(20, affected.size * 3) +
            Math.min(15, maxComplexity) +
            Math.min(10, coChangeScore),
        ),
      );
      const level =
        score >= 70
          ? "critical"
          : score >= 45
            ? "high"
            : score >= 20
              ? "medium"
              : "low";

      // Contracts touching target files
      const contracts: ImpactResult["contracts"] = [];
      for (const tf of targetFiles) {
        const rows = db
          .query(
            "SELECT kind, canonical_id, role, file_path, line FROM contracts WHERE file_path = ?",
          )
          .all(tf) as {
          kind: string;
          canonical_id: string;
          role: string;
          file_path: string;
          line: number;
        }[];
        for (const r of rows) {
          contracts.push({
            kind: r.kind,
            canonicalId: r.canonical_id,
            role: r.role,
            filePath: r.file_path,
            line: r.line,
          });
        }
      }

      // Artifacts linked to target files or symbols
      const allArtifacts = db
        .query(
          "SELECT path, kind, title, linked_paths_json, linked_symbols_json FROM artifacts",
        )
        .all() as {
        path: string;
        kind: string;
        title: string;
        linked_paths_json: string;
        linked_symbols_json: string;
      }[];
      const symNames = new Set(syms.map((s) => s.name));
      const artifacts = allArtifacts
        .filter((a) => {
          const paths = JSON.parse(a.linked_paths_json) as string[];
          const names = JSON.parse(a.linked_symbols_json) as string[];
          return (
            paths.some((p) => targetFiles.has(p)) ||
            names.some((n) => symNames.has(n))
          );
        })
        .map((a) => ({ path: a.path, kind: a.kind, title: a.title }));

      return {
        target,
        resolvedSymbols: syms.map((s) => ({
          id: s.id,
          name: s.name,
          filePath: s.file_path,
          complexity: s.complexity,
        })),
        blastRadius: {
          score,
          level,
          directCallers,
          transitiveReach,
          affectedFiles: affected.size,
          maxComplexity,
          coChangeScore,
        },
        affectedFiles: [...affected].sort(),
        testTargets: [...testTargets].sort(),
        untestedSymbols: untestedSymbols.slice(0, 20),
        contracts,
        artifacts,
      };
    }) ?? empty
  );
}

export function queryContracts(
  root: string,
  options: { kind?: ContractKind; query?: string; limit?: number } = {},
) {
  const { storeRoot } = resolveStoreRoot(root);
  return (
    withStoreReadOnly(storeRoot, (db) => {
      const rows = db
        .query(
          "SELECT id, kind, canonical_id, role, file_path, line, symbol_id, detail FROM contracts ORDER BY canonical_id, role, file_path",
        )
        .all() as {
        id: string;
        kind: ContractKind;
        canonical_id: string;
        role: string;
        file_path: string;
        line: number;
        symbol_id: string | null;
        detail: string;
      }[];
      const q = options.query?.toLowerCase() ?? "";
      return rows
        .filter((r) => !options.kind || r.kind === options.kind)
        .filter(
          (r) =>
            !q ||
            r.canonical_id.toLowerCase().includes(q) ||
            r.file_path.toLowerCase().includes(q) ||
            r.detail.toLowerCase().includes(q),
        )
        .slice(0, options.limit ?? 100);
    }) ?? []
  );
}

export function discoverCommunities(root: string): RepoCommunity[] {
  const { storeRoot } = resolveStoreRoot(root);
  return (
    withStoreReadOnly(storeRoot, (db) => {
      const files = db
        .query(
          "SELECT path, is_test, is_generated, is_doc FROM files WHERE is_test = 0 AND is_generated = 0 AND is_doc = 0 ORDER BY path",
        )
        .all() as {
        path: string;
        is_test: number;
        is_generated: number;
        is_doc: number;
      }[];

      const groups = new Map<string, string[]>();
      for (const f of files) {
        const parts = f.path.split("/");
        const key =
          parts.length >= 3 &&
          [
            "src",
            "packages",
            "apps",
            "services",
            "internal",
            "cmd",
            "lib",
          ].includes(parts[0] ?? "")
            ? `${parts[0]}/${parts[1]}`
            : parts.length >= 2
              ? (parts[0] ?? "root")
              : "root";
        const list = groups.get(key) ?? [];
        list.push(f.path);
        groups.set(key, list);
      }

      const communities: RepoCommunity[] = [];
      for (const [rootPath, groupFiles] of groups) {
        if (groupFiles.length < 2 && rootPath === "root") continue;
        const slug = rootPath
          .replace(/^src\//, "")
          .replace(/[^a-zA-Z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .toLowerCase();
        if (!slug) continue;

        // Chunked so a large group never exceeds SQLite's bound-parameter limit.
        type SymPick = {
          name: string;
          file_path: string;
          kind: string;
          is_exported: number;
          complexity: number;
        };
        const syms = chunked(groupFiles, (part) =>
          db
            .query(
              `SELECT name, file_path, kind, is_exported, complexity FROM symbols
               WHERE file_path IN (${part.map(() => "?").join(",")}) AND is_test = 0
               ORDER BY is_exported DESC, complexity DESC
               LIMIT 12`,
            )
            .all(...part),
        )
          .map((r) => r as SymPick)
          .sort(
            (a, b) =>
              b.is_exported - a.is_exported || b.complexity - a.complexity,
          )
          .slice(0, 12);

        const contracts = [
          ...new Set(
            chunked(groupFiles, (part) =>
              (
                db
                  .query(
                    `SELECT DISTINCT canonical_id FROM contracts WHERE file_path IN (${part.map(() => "?").join(",")}) LIMIT 10`,
                  )
                  .all(...part) as { canonical_id: string }[]
              ).map((c) => c.canonical_id),
            ),
          ),
        ]
          .slice(0, 10)
          .map((canonical_id) => ({ canonical_id }));

        const keywords = new Set<string>([slug]);
        for (const f of groupFiles.slice(0, 8)) {
          const base = f
            .split("/")
            .pop()
            ?.replace(/\.[^.]+$/, "");
          if (base && base !== "index") keywords.add(base.toLowerCase());
        }
        for (const s of syms.slice(0, 6)) keywords.add(s.name.toLowerCase());

        communities.push({
          id: `repo-${slug}`,
          name: slug,
          rootPath,
          fileCount: groupFiles.length,
          symbolCount: syms.length,
          files: groupFiles.slice(0, 20),
          topSymbols: syms.map((s) => ({
            name: s.name,
            filePath: s.file_path,
            kind: s.kind,
          })),
          contracts: contracts.map((c) => c.canonical_id),
          keywords: [...keywords].slice(0, 12),
        });
      }

      return communities
        .sort((a, b) => b.fileCount - a.fileCount || a.id.localeCompare(b.id))
        .slice(0, 12);
    }) ?? []
  );
}

export function isNonDocCodeFile(path: string, head = ""): boolean {
  return !isDocPath(path) && !isGeneratedFile(path, head);
}
