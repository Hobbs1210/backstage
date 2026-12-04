import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defaults } from "../src/core/config";
import {
  canonicalIdentifierKey,
  splitIdentifierTokens,
} from "../src/intelligence/extract";
import { rebuildIndex, symbolTerms } from "../src/intelligence/graph";
import {
  CANDIDATE_LIMIT,
  FULL_SCAN_LIMIT,
  type HybridHit,
  hybridSearch,
} from "../src/intelligence/hybrid";
import {
  getMeta,
  openStore,
  STORE_SCHEMA_VERSION,
  withStoreReadOnly,
} from "../src/storage/db";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

function write(root: string, tree: Record<string, string>) {
  for (const [path, body] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
}
function project(tree: Record<string, string>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "backstage-bounded-")));
  tempDirs.push(dir);
  write(dir, tree);
  return dir;
}
const cfg = { ...defaults, exclude: [] };

const AREAS = ["auth", "billing", "orders", "search", "users", "reports"];
const VERBS = ["load", "save", "verify", "parse", "render", "sync", "build"];
const NOUNS = ["token", "invoice", "session", "config", "cursor", "ledger"];
/** ~250 symbols across 36 files with overlapping subwords and a few docs. */
function syntheticRepo(): Record<string, string> {
  const tree: Record<string, string> = {};
  for (const area of AREAS) {
    for (const [i, noun] of NOUNS.entries()) {
      const lines: string[] = [];
      for (const verb of VERBS) {
        const fn = `${verb}${noun[0]?.toUpperCase()}${noun.slice(1)}For${area[0]?.toUpperCase()}${area.slice(1)}`;
        lines.push(
          `export function ${fn}(input: ${noun}Input): ${noun}Result {`,
          `  // ${verb} the ${noun} for ${area} requests`,
          `  return ${verb}_${noun}_helper(input, "${area}");`,
          "}",
        );
      }
      lines.push(
        `export class ${area[0]?.toUpperCase()}${area.slice(1)}${noun[0]?.toUpperCase()}${noun.slice(1)}Store${i} {`,
        `  fetch_${noun}_by_id(id: string) { return lookup_${area}(id); }`,
        "}",
      );
      tree[`src/${area}/${noun}.ts`] = `${lines.join("\n")}\n`;
    }
  }
  tree["docs/auth.md"] = "# Auth\n\nHow tokens are verified for sessions.\n";
  tree["tests/auth/token.test.ts"] =
    "export function testVerifyTokenForAuth() { return verifyTokenForAuth(); }\n";
  return tree;
}

const QUERIES = [
  "verifyTokenForAuth",
  "verify_token_for_auth",
  "parse config",
  "SessionStore",
  "fetch_ledger_by_id",
  "how are billing invoices rendered",
  "sync cursor for search requests",
  "loadSess",
  "tests for verify token",
  "zzqx unmatched words",
];

type SymRow = {
  file_path: string;
  name: string;
  canonical_name: string;
  signature: string;
  body_preview: string;
  start_line: number;
};
/** Stored symbols keyed by `path:line:name`, with the terms the index holds. */
function storedSymbolTerms(root: string) {
  const rows =
    withStoreReadOnly(
      root,
      (db) =>
        db
          .query(
            "SELECT file_path, name, canonical_name, signature, body_preview, start_line FROM symbols",
          )
          .all() as SymRow[],
    ) ?? [];
  return new Map(
    rows.map((r) => [
      `${r.file_path}:${r.start_line}:${r.name}`,
      {
        canonical: r.canonical_name,
        terms: symbolTerms({
          filePath: r.file_path,
          name: r.name,
          canonicalName: r.canonical_name,
          signature: r.signature,
          bodyPreview: r.body_preview,
        }).split(" "),
      },
    ]),
  );
}

/**
 * Whether candidate mode can reach a symbol hit: its canonical name equals the
 * query's (exact lookup), or one of its terms starts with a query subword or the
 * query's canonical form (FTS5 prefix match).
 */
function reachable(
  hit: HybridHit,
  query: string,
  stored: ReturnType<typeof storedSymbolTerms>,
) {
  if (!hit.symbol) return true;
  const sym = stored.get(`${hit.path}:${hit.startLine}:${hit.symbol}`);
  if (!sym) throw Error(`hit not in store: ${hit.path}#${hit.symbol}`);
  const canonical = canonicalIdentifierKey(query);
  if (canonical && sym.canonical === canonical) return true;
  const prefixes = [...new Set(splitIdentifierTokens(query))];
  if (canonical.length >= 2) prefixes.push(canonical);
  return sym.terms.some((t) => prefixes.some((p) => t.startsWith(p)));
}

const termRowCounts = (root: string) =>
  withStoreReadOnly(root, (db) => {
    const count = (sql: string) => (db.query(sql).get() as { c: number }).c;
    return {
      symbols: count("SELECT COUNT(*) AS c FROM symbols"),
      terms: count("SELECT COUNT(*) AS c FROM symbol_terms"),
      dangling: count(
        "SELECT COUNT(*) AS c FROM symbol_terms st LEFT JOIN symbols s ON s.rid = st.rowid WHERE s.rid IS NULL",
      ),
    };
  });
const termMatches = (root: string, term: string) =>
  withStoreReadOnly(root, (db) =>
    (
      db
        .query(
          "SELECT s.file_path AS path FROM symbol_terms JOIN symbols s ON s.rid = symbol_terms.rowid WHERE symbol_terms MATCH ?",
        )
        .all(`"${term}"`) as { path: string }[]
    ).map((r) => r.path),
  ) ?? [];

describe("bounded hybrid symbol scoring", () => {
  test("limits are named constants and small stores keep the full scan", () => {
    expect(FULL_SCAN_LIMIT).toBe(50_000);
    expect(CANDIDATE_LIMIT).toBe(5_000);
    const root = project(syntheticRepo());
    rebuildIndex(root, cfg, { full: true });
    const counts = termRowCounts(root);
    const auto = hybridSearch(root, "verifyTokenForAuth", { exclude: [] });
    expect(auto.symbolScan).toBe("full");
    expect(auto.symbolsScanned).toBe(counts?.symbols ?? -1);
    const docs = hybridSearch(root, "verify tokens", {
      exclude: [],
      channel: "docs",
    });
    expect(docs.symbolScan).toBe("skipped");
    expect(docs.symbolsScanned).toBe(0);
  });

  test("candidate mode returns the full-scan top-k minus only hash-collision hits", () => {
    const root = project(syntheticRepo());
    rebuildIndex(root, cfg, { full: true });
    const stored = storedSymbolTerms(root);
    expect(stored.size).toBeGreaterThan(200);
    const k = 15;
    let identical = 0;
    let collisionOnly = 0;
    for (const query of QUERIES) {
      for (const path of [undefined, "src/auth"]) {
        const base = { exclude: [], path };
        const full = hybridSearch(root, query, {
          ...base,
          symbolScan: "full",
          limit: 100,
        });
        const cand = hybridSearch(root, query, {
          ...base,
          symbolScan: "candidates",
          limit: k,
        });
        expect(full.symbolScan).toBe("full");
        expect(cand.symbolScan).toBe("candidates");
        expect(cand.symbolsScanned).toBeLessThanOrEqual(CANDIDATE_LIMIT);
        // Symbols sharing no subword prefix with the query can only score
        // through 64-dimension feature-hash collisions or character trigrams;
        // candidate mode does not read them. Everything else is identical,
        // score for score and in the same order.
        const expected = full.hits
          .filter((h) => reachable(h, query, stored))
          .slice(0, k);
        expect(cand.hits).toEqual(expected);
        const dropped = full.hits
          .slice(0, k)
          .filter((h) => !reachable(h, query, stored));
        // What candidate mode drops never had a lexical match: pure vector noise.
        for (const h of dropped) expect(h.lexicalScore).toBe(0);
        collisionOnly += dropped.length;
        if (dropped.length === 0) {
          expect(cand.hits).toEqual(full.hits.slice(0, k));
          identical++;
        }
        // Candidate mode never reads more rows than the full scan.
        expect(cand.symbolsScanned).toBeLessThanOrEqual(full.symbolsScanned);
      }
    }
    // 17 of 20 query/scope pairs give the exact full-scan top-k; the rest differ
    // only by vector-noise hits (one in "how are billing invoices rendered" under
    // src/auth, and every hit of the no-overlap query "zzqx unmatched words").
    expect(identical).toBe(QUERIES.length * 2 - 3);
    expect(collisionOnly).toBe(34);
    const unscoped = hybridSearch(root, "verifyTokenForAuth", {
      exclude: [],
      symbolScan: "candidates",
    });
    expect(unscoped.symbolsScanned).toBeLessThan(stored.size / 2);
    // Exact identifier hits survive candidate mode at the top.
    const exact = hybridSearch(root, "verify_token_for_auth", {
      exclude: [],
      symbolScan: "candidates",
    });
    expect(exact.hits[0]?.symbol).toBe("verifyTokenForAuth");
  });

  test("candidate mode never reads more than the candidate cap", () => {
    const root = project(syntheticRepo());
    rebuildIndex(root, cfg, { full: true });
    for (const query of ["token", "verify token session", "auth"]) {
      const capped = hybridSearch(root, query, {
        exclude: [],
        symbolScan: "candidates",
        candidateLimit: 7,
      });
      expect(capped.symbolScan).toBe("candidates");
      expect(capped.symbolsScanned).toBeGreaterThan(0);
      expect(capped.symbolsScanned).toBeLessThanOrEqual(7);
    }
    // A cap above CANDIDATE_LIMIT is clamped to it.
    const clamped = hybridSearch(root, "token", {
      exclude: [],
      symbolScan: "candidates",
      candidateLimit: CANDIDATE_LIMIT * 10,
    });
    expect(clamped.symbolsScanned).toBeLessThanOrEqual(CANDIDATE_LIMIT);
    // Scope applies inside the candidate query, before the cap.
    const scoped = hybridSearch(root, "token", {
      exclude: [],
      symbolScan: "candidates",
      candidateLimit: 5,
      path: "src/users",
    });
    expect(scoped.symbolsScanned).toBe(5);
    expect(scoped.hits.length).toBeGreaterThan(0);
    expect(scoped.hits.every((h) => h.path.startsWith("src/users/"))).toBe(
      true,
    );
  });

  test("refresh and deletion keep symbol_terms in sync", () => {
    const root = project({
      "src/keep.ts": "export function marmotKeep() { return 1; }\n",
      "src/edit.ts": "export function marmotBefore() { return 2; }\n",
      "src/gone.ts": "export function marmotGone() { return 3; }\n",
      "src/grow.ts": "export function marmotGrow() { return 4; }\n",
      "src/binary.ts": "export function marmotBinary() { return 5; }\n",
    });
    rebuildIndex(root, cfg, { full: true });
    let counts = termRowCounts(root);
    expect(counts?.terms).toBe(counts?.symbols ?? -1);
    expect(counts?.symbols).toBeGreaterThanOrEqual(5);
    expect(termMatches(root, "gone")).toEqual(["src/gone.ts"]);

    Bun.sleepSync(25);
    write(root, {
      "src/edit.ts": "export function marmotAfter() { return 2; }\n",
      "src/grow.ts": `export function marmotGrow() { return 4; }\n// ${"x".repeat(600_000)}\n`,
      "src/binary.ts": "export function marmotBinary() { return 5; }\n\u0000\n",
    });
    unlinkSync(join(root, "src/gone.ts"));
    const stats = rebuildIndex(root, cfg, { full: false });
    expect(stats.incremental).toBe(true);

    counts = termRowCounts(root);
    expect(counts?.terms).toBe(counts?.symbols ?? -1);
    expect(counts?.dangling).toBe(0);
    for (const t of ["gone", "before", "grow", "binary"])
      expect(termMatches(root, t)).toEqual([]);
    expect(termMatches(root, "after")).toEqual(["src/edit.ts"]);
    expect(termMatches(root, "keep")).toEqual(["src/keep.ts"]);

    const res = hybridSearch(root, "marmotAfter", {
      exclude: [],
      symbolScan: "candidates",
    });
    expect(res.hits[0]?.symbol).toBe("marmotAfter");
    expect(
      res.hits.some((h) =>
        /marmot(Before|Gone|Grow|Binary)/.test(h.symbol ?? ""),
      ),
    ).toBe(false);

    // A full rebuild empties and refills the term index.
    rebuildIndex(root, cfg, { full: true });
    counts = termRowCounts(root);
    expect(counts?.terms).toBe(counts?.symbols ?? -1);
    expect(counts?.dangling).toBe(0);
  });

  test("a v2 store is read with a full scan, then rebuilt as v3 keeping memories", () => {
    const root = project({
      "src/otter.ts": "export function otterLegacy() { return 1; }\n",
    });
    rebuildIndex(root, cfg, { full: true });
    // Recreate the v2 shape: symbols keyed by TEXT id without `rid`, no term index.
    const raw = new Database(join(root, ".backstage/store.sqlite"));
    try {
      raw.exec(`
        DROP TABLE symbol_terms;
        CREATE TABLE symbols_v2 (
          id TEXT PRIMARY KEY, file_path TEXT NOT NULL, name TEXT NOT NULL,
          canonical_name TEXT NOT NULL, qualified_name TEXT NOT NULL, kind TEXT NOT NULL,
          start_line INTEGER NOT NULL, end_line INTEGER NOT NULL, signature TEXT NOT NULL,
          body_preview TEXT NOT NULL, is_test INTEGER NOT NULL DEFAULT 0,
          is_exported INTEGER NOT NULL DEFAULT 0, complexity INTEGER NOT NULL DEFAULT 1,
          vector BLOB NOT NULL);
        INSERT INTO symbols_v2 SELECT id, file_path, name, canonical_name, qualified_name,
          kind, start_line, end_line, signature, body_preview, is_test, is_exported,
          complexity, vector FROM symbols;
        DROP TABLE symbols;
        ALTER TABLE symbols_v2 RENAME TO symbols;
        UPDATE meta SET value = '2' WHERE key = 'schema_version';
        INSERT INTO memories(id, kind, title, body, anchors_json, created_at, updated_at)
          VALUES ('m1', 'note', 'Kept across v3', 'body', '[]', 'now', 'now');
      `);
    } finally {
      raw.close();
    }

    // Read-only search never migrates; it falls back to the exact full scan.
    const legacy = hybridSearch(root, "otterLegacy", {
      exclude: [],
      symbolScan: "candidates",
    });
    expect(legacy.symbolScan).toBe("full");
    expect(legacy.hits[0]?.symbol).toBe("otterLegacy");

    const db = openStore(root);
    try {
      expect(getMeta(db, "schema_version")).toBe(String(STORE_SCHEMA_VERSION));
      expect(STORE_SCHEMA_VERSION).toBe(4);
      const cols = (
        db.query("PRAGMA table_info(symbols)").all() as { name: string }[]
      ).map((c) => c.name);
      expect(cols[0]).toBe("rid");
      expect(db.query("SELECT title FROM memories").get()).toEqual({
        title: "Kept across v3",
      });
    } finally {
      db.close();
    }
    rebuildIndex(root, cfg, { full: false });
    const counts = termRowCounts(root);
    expect(counts?.symbols).toBeGreaterThan(0);
    expect(counts?.terms).toBe(counts?.symbols ?? -1);
    const upgraded = hybridSearch(root, "otterLegacy", {
      exclude: [],
      symbolScan: "candidates",
    });
    expect(upgraded.symbolScan).toBe("candidates");
    expect(upgraded.hits[0]?.symbol).toBe("otterLegacy");
  });
});
