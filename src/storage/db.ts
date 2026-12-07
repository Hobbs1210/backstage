import { Database } from "bun:sqlite";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { atomic, read, scoped } from "../core/io";

/**
 * Index schema version. v4 adds `dataflow_edges`, `symbol_scores` (HITS
 * authority/hub + churn), `edges.alias`, and the persistent `search_feedback`
 * state table; older stores have only their index tables rebuilt (memories,
 * feedback, and savings history are preserved), newer ones are refused.
 */
export const STORE_SCHEMA_VERSION = 4;
export const STORE_REL = ".backstage/store.sqlite";

const INDEX_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT UNIQUE NOT NULL,
  hash TEXT NOT NULL,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL,
  language TEXT NOT NULL,
  is_test INTEGER NOT NULL DEFAULT 0,
  is_generated INTEGER NOT NULL DEFAULT 0,
  is_doc INTEGER NOT NULL DEFAULT 0,
  line_count INTEGER NOT NULL DEFAULT 0,
  cochange_count INTEGER NOT NULL DEFAULT 0,
  vector BLOB NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS files_fts USING fts5(
  path,
  title,
  body,
  content='',
  contentless_delete=1,
  tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS symbols (
  rid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  file_path TEXT NOT NULL,
  name TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  qualified_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  signature TEXT NOT NULL,
  body_preview TEXT NOT NULL,
  is_test INTEGER NOT NULL DEFAULT 0,
  is_exported INTEGER NOT NULL DEFAULT 0,
  complexity INTEGER NOT NULL DEFAULT 1,
  vector BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_symbols_file ON symbols(file_path);
CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(name);
CREATE INDEX IF NOT EXISTS idx_symbols_canon ON symbols(canonical_name);

-- Candidate index for the symbol vector channel: one row per symbol (rowid =
-- symbols.rid) holding the identifier subwords its vector is built from.
CREATE VIRTUAL TABLE IF NOT EXISTS symbol_terms USING fts5(
  terms,
  content='',
  contentless_delete=1,
  tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  src_id TEXT NOT NULL,
  dst_id TEXT,
  dst_name TEXT NOT NULL,
  src_file TEXT NOT NULL,
  dst_file TEXT,
  kind TEXT NOT NULL,
  tier TEXT NOT NULL,
  confidence REAL NOT NULL,
  line INTEGER NOT NULL,
  alias TEXT
);
CREATE INDEX IF NOT EXISTS idx_edges_src ON edges(src_id);
CREATE INDEX IF NOT EXISTS idx_edges_dst ON edges(dst_id);
CREATE INDEX IF NOT EXISTS idx_edges_dst_name ON edges(dst_name);
CREATE INDEX IF NOT EXISTS idx_edges_src_file ON edges(src_file);
CREATE INDEX IF NOT EXISTS idx_edges_dst_file ON edges(dst_file);

CREATE TABLE IF NOT EXISTS dataflow_edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  src_id TEXT NOT NULL,
  src_var TEXT NOT NULL,
  dst_var TEXT NOT NULL,
  dst_symbol TEXT,
  file_path TEXT NOT NULL,
  kind TEXT NOT NULL,
  line INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dataflow_file ON dataflow_edges(file_path);
CREATE INDEX IF NOT EXISTS idx_dataflow_src ON dataflow_edges(src_id);
CREATE INDEX IF NOT EXISTS idx_dataflow_kind ON dataflow_edges(kind);

CREATE TABLE IF NOT EXISTS symbol_scores (
  symbol_id TEXT PRIMARY KEY,
  authority REAL NOT NULL DEFAULT 0,
  hub REAL NOT NULL DEFAULT 0,
  churn REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reach (
  target_id TEXT NOT NULL,
  caller_id TEXT NOT NULL,
  caller_file TEXT NOT NULL,
  depth INTEGER NOT NULL,
  min_tier TEXT NOT NULL,
  PRIMARY KEY (target_id, caller_id)
);
CREATE INDEX IF NOT EXISTS idx_reach_target ON reach(target_id);
CREATE INDEX IF NOT EXISTS idx_reach_caller_file ON reach(caller_file);

CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  canonical_id TEXT NOT NULL,
  role TEXT NOT NULL,
  file_path TEXT NOT NULL,
  line INTEGER NOT NULL,
  symbol_id TEXT,
  detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contracts_canonical ON contracts(canonical_id);
CREATE INDEX IF NOT EXISTS idx_contracts_file ON contracts(file_path);

CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  linked_paths_json TEXT NOT NULL,
  linked_symbols_json TEXT NOT NULL
);
`;

const STATE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS savings_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  at TEXT NOT NULL,
  tokens_returned INTEGER NOT NULL,
  baseline_tokens INTEGER NOT NULL,
  tokens_saved INTEGER NOT NULL,
  files_credited INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_savings_at ON savings_events(at);

CREATE TABLE IF NOT EXISTS savings_totals (
  scope TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0,
  tokens_returned INTEGER NOT NULL DEFAULT 0,
  baseline_tokens INTEGER NOT NULL DEFAULT 0,
  tokens_saved INTEGER NOT NULL DEFAULT 0,
  first_seen TEXT NOT NULL,
  last_updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  anchors_json TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 3,
  confidence REAL NOT NULL DEFAULT 0.9,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  id UNINDEXED,
  title,
  body,
  anchors,
  tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS search_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query_key TEXT NOT NULL,
  target_id TEXT NOT NULL,
  vote INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(query_key, target_id)
);
CREATE INDEX IF NOT EXISTS idx_feedback_query ON search_feedback(query_key);
`;

const RESET_INDEX_TABLES_SQL = `
DROP TABLE IF EXISTS files_fts;
DROP TABLE IF EXISTS files;
DROP TABLE IF EXISTS symbol_terms;
DROP TABLE IF EXISTS symbols;
DROP TABLE IF EXISTS edges;
DROP TABLE IF EXISTS dataflow_edges;
DROP TABLE IF EXISTS symbol_scores;
DROP TABLE IF EXISTS reach;
DROP TABLE IF EXISTS contracts;
DROP TABLE IF EXISTS artifacts;
`;

export type StoreDb = Database;

function ensurePrivateRoot(root: string) {
  const dir = scoped(root, ".backstage");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (read(root, ".backstage/.gitignore") === null) {
    atomic(root, ".backstage/.gitignore", "*\n");
  }
}

export function storeExists(root: string): boolean {
  try {
    return existsSync(scoped(root, STORE_REL));
  } catch {
    return false;
  }
}

/**
 * Makes `close()` release the file handles immediately. Bun's `close()` calls
 * `sqlite3_close_v2`, which keeps a "zombie" connection, with the database, WAL,
 * and shared-memory files open, until every prepared statement is finalized;
 * Bun 1.3.x does not finalize statements cached by `db.query()`, so the handles
 * lived until garbage collection. Windows cannot delete open files, which broke
 * `index clear` and temporary-directory cleanup there. Every statement a store
 * connection prepares is tracked and finalized before closing.
 */
function releasing(db: Database): StoreDb {
  const statements = new Set<{ finalize(): void }>();
  const query = db.query.bind(db);
  const prepare = db.prepare.bind(db);
  const close = db.close.bind(db);
  db.query = ((sql: string) => {
    const stmt = query(sql);
    statements.add(stmt);
    return stmt;
  }) as typeof db.query;
  db.prepare = ((...args: Parameters<typeof db.prepare>) => {
    const stmt = prepare(...args);
    statements.add(stmt);
    return stmt;
  }) as typeof db.prepare;
  db.close = (throwOnError?: boolean) => {
    for (const stmt of statements) {
      try {
        stmt.finalize();
      } catch {
        // already finalized
      }
    }
    statements.clear();
    close(throwOnError);
  };
  return db;
}

type Column = {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
};
const INDEX_TABLES = [
  "files",
  "files_fts",
  "symbols",
  "symbol_terms",
  "edges",
  "dataflow_edges",
  "symbol_scores",
  "reach",
  "contracts",
  "artifacts",
];
const STATE_TABLES = [
  "meta",
  "savings_events",
  "savings_totals",
  "memories",
  "search_feedback",
];
let expectedShapes: Map<string, Column[]> | null = null;
/** Column lists of the current schema, read from a scratch in-memory database. */
function shapes() {
  if (expectedShapes) return expectedShapes;
  const mem = new Database(":memory:");
  try {
    mem.exec(STATE_SCHEMA_SQL);
    mem.exec(INDEX_SCHEMA_SQL);
    expectedShapes = new Map(
      [...INDEX_TABLES, ...STATE_TABLES, "memories_fts"].map((t) => [
        t,
        columns(mem, t),
      ]),
    );
  } finally {
    mem.close();
  }
  return expectedShapes;
}
function columns(db: Database, table: string): Column[] {
  const stmt = db.prepare(`PRAGMA table_info(${JSON.stringify(table)})`);
  try {
    return stmt.all() as Column[];
  } finally {
    stmt.finalize();
  }
}
const sameShape = (a: Column[], b: Column[]) =>
  a.map((c) => c.name).join(",") === b.map((c) => c.name).join(",");
function hasTable(db: Database, name: string) {
  return Boolean(
    db.query("SELECT 1 AS present FROM sqlite_master WHERE name = ?").get(name),
  );
}
/** Store files hold indexed source and memories, so they are owner-only like other state. */
function restrictStoreFiles(path: string) {
  if (!existsSync(path)) closeSync(openSync(path, "a", 0o600));
  if (process.platform === "win32") return;
  for (const file of [path, `${path}-wal`, `${path}-shm`])
    try {
      if (existsSync(file)) chmodSync(file, 0o600);
    } catch {
      // Best effort: a read-only mount keeps its modes.
    }
}
/** Adds columns a stored state table lacks and rebuilds the memory search index if stale. */
function migrateState(db: Database) {
  const expected = shapes();
  for (const table of STATE_TABLES) {
    const have = new Set(columns(db, table).map((c) => c.name));
    for (const col of expected.get(table) ?? []) {
      if (have.has(col.name)) continue;
      const fallback = /INT|REAL/i.test(col.type) ? "0" : "''";
      db.exec(
        `ALTER TABLE ${table} ADD COLUMN ${col.name} ${col.type}${col.notnull ? " NOT NULL" : ""} DEFAULT ${col.dflt_value ?? fallback}`,
      );
    }
  }
  if (
    !sameShape(columns(db, "memories_fts"), expected.get("memories_fts") ?? [])
  ) {
    db.exec("DROP TABLE IF EXISTS memories_fts;");
    db.exec(STATE_SCHEMA_SQL);
    const rows = db
      .query("SELECT id, title, body, anchors_json FROM memories")
      .all() as {
      id: string;
      title: string;
      body: string;
      anchors_json: string;
    }[];
    const insert = db.query(
      "INSERT INTO memories_fts(id, title, body, anchors) VALUES (?, ?, ?, ?)",
    );
    for (const r of rows) {
      let anchors = "";
      try {
        const parsed = JSON.parse(r.anchors_json);
        anchors = Array.isArray(parsed) ? parsed.join(" ") : "";
      } catch {
        // Malformed anchors stay unsearchable rather than blocking the store.
      }
      insert.run(r.id, r.title, r.body, anchors);
    }
  }
}

export function openStore(root: string): StoreDb {
  ensurePrivateRoot(root);
  const path = scoped(root, STORE_REL);
  restrictStoreFiles(path);
  const db = releasing(new Database(path, { create: true }));
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    // Refuse a store written by a newer release before changing anything in it.
    const stored = hasTable(db, "meta") ? getMeta(db, "schema_version") : null;
    const currentVersion = Number(stored ?? "0");
    if (currentVersion > STORE_SCHEMA_VERSION)
      throw Error(
        `${STORE_REL} uses schema version ${currentVersion}, newer than this Backstage release supports (${STORE_SCHEMA_VERSION}). Upgrade Backstage, or delete ${STORE_REL} to rebuild the local index (this also discards local memories and savings history).`,
      );
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
    db.exec(STATE_SCHEMA_SQL);
    migrateState(db);
    // A store without a version row predates versioning (v1) when index tables exist.
    const expected = shapes();
    const staleIndex =
      currentVersion < STORE_SCHEMA_VERSION ||
      INDEX_TABLES.some(
        (t) =>
          hasTable(db, t) && !sameShape(columns(db, t), expected.get(t) ?? []),
      );
    if (staleIndex) {
      // Rebuild only index tables; memories and savings state are preserved.
      db.exec(RESET_INDEX_TABLES_SQL);
    }
    db.exec(INDEX_SCHEMA_SQL);
    setMeta(db, "schema_version", String(STORE_SCHEMA_VERSION));
  } catch (error) {
    db.close();
    throw error;
  }
  restrictStoreFiles(path);
  return db;
}

export function openStoreReadOnly(root: string): StoreDb | null {
  if (!storeExists(root)) return null;
  const path = scoped(root, STORE_REL);
  try {
    const db = releasing(new Database(path, { readonly: true }));
    db.exec("PRAGMA busy_timeout = 3000;");
    return db;
  } catch {
    return null;
  }
}

export function withStore<T>(root: string, fn: (db: StoreDb) => T): T {
  const db = openStore(root);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

export function withStoreReadOnly<T>(
  root: string,
  fn: (db: StoreDb) => T,
): T | null {
  const db = openStoreReadOnly(root);
  if (!db) return null;
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

export function getMeta(db: StoreDb, key: string): string | null {
  const row = db.query("SELECT value FROM meta WHERE key = ?").get(key) as {
    value?: string;
  } | null;
  return row?.value ?? null;
}

export function setMeta(db: StoreDb, key: string, value: string): void {
  db.query(
    "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}
