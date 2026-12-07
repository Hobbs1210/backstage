import { openStore, type StoreDb, withStoreReadOnly } from "../storage/db";

/**
 * Offline engineering concept-equivalence clusters.
 * Bridges conceptual synonyms (e.g. `auth` ≈ `login` ≈ `jwt` ≈ `oauth` ≈ `session`)
 * into shared concept dimensions during zero-download dense embedding without
 * requiring an external model download or network access.
 */
const CONCEPT_CLUSTERS: Record<string, readonly string[]> = {
  auth: [
    "auth",
    "authn",
    "authz",
    "authentication",
    "authorize",
    "authorization",
    "login",
    "logout",
    "signin",
    "signout",
    "signup",
    "jwt",
    "oauth",
    "oidc",
    "sso",
    "token",
    "bearer",
    "session",
    "cookie",
    "credential",
    "password",
    "passwd",
    "rbac",
    "acl",
    "permission",
    "privilege",
    "principal",
    "identity",
  ],
  database: [
    "db",
    "database",
    "sql",
    "sqlite",
    "postgres",
    "postgresql",
    "mysql",
    "mssql",
    "mongo",
    "orm",
    "prisma",
    "drizzle",
    "knex",
    "typeorm",
    "gorm",
    "sqlalchemy",
    "migration",
    "migrate",
    "table",
    "column",
    "row",
    "record",
    "query",
    "select",
    "insert",
    "update",
    "delete",
    "transaction",
    "tx",
    "repo",
    "repository",
    "dao",
    "store",
    "persist",
    "persistence",
  ],
  http: [
    "http",
    "https",
    "rest",
    "api",
    "route",
    "router",
    "endpoint",
    "handler",
    "controller",
    "middleware",
    "request",
    "req",
    "response",
    "res",
    "header",
    "status",
    "fetch",
    "axios",
    "client",
    "server",
    "express",
    "fastify",
    "hono",
    "fastapi",
    "gin",
    "cors",
    "webhook",
    "proxy",
  ],
  rpc: [
    "grpc",
    "rpc",
    "proto",
    "protobuf",
    "graphql",
    "gql",
    "mutation",
    "resolver",
    "trpc",
    "jsonrpc",
    "mcp",
    "websocket",
    "ws",
    "sse",
    "socket",
  ],
  messaging: [
    "queue",
    "mq",
    "kafka",
    "rabbitmq",
    "amqp",
    "nats",
    "pubsub",
    "broker",
    "topic",
    "channel",
    "event",
    "emit",
    "emitter",
    "publish",
    "publisher",
    "subscribe",
    "subscriber",
    "consumer",
    "producer",
    "dispatch",
    "message",
    "bus",
    "stream",
  ],
  cache: [
    "cache",
    "cached",
    "caching",
    "memo",
    "memoize",
    "redis",
    "memcached",
    "ttl",
    "lru",
    "etag",
    "invalidate",
    "evict",
    "snapshot",
  ],
  error: [
    "error",
    "err",
    "exception",
    "fault",
    "failure",
    "fail",
    "panic",
    "crash",
    "recover",
    "recovery",
    "fallback",
    "retry",
    "backoff",
    "timeout",
    "circuit",
    "breaker",
    "throw",
    "catch",
  ],
  security: [
    "security",
    "secret",
    "redact",
    "mask",
    "sanitize",
    "escape",
    "xss",
    "csrf",
    "sqli",
    "injection",
    "taint",
    "encrypt",
    "decrypt",
    "cipher",
    "hash",
    "digest",
    "hmac",
    "sha",
    "sign",
    "signature",
    "verify",
    "cert",
    "tls",
    "ssl",
    "audit",
    "vuln",
    "vulnerability",
    "cwe",
    "owasp",
  ],
  privacy: [
    "privacy",
    "pii",
    "gdpr",
    "ccpa",
    "hipaa",
    "pci",
    "soc2",
    "compliance",
    "consent",
    "retention",
    "erasure",
    "anonymize",
    "pseudonymize",
    "subject",
    "breach",
    "policy",
  ],
  config: [
    "config",
    "configuration",
    "settings",
    "setting",
    "option",
    "options",
    "env",
    "dotenv",
    "flag",
    "feature",
    "toggle",
    "preference",
    "yaml",
    "toml",
    "manifest",
    "schema",
  ],
  search: [
    "search",
    "index",
    "indexer",
    "fts",
    "bm25",
    "vector",
    "embedding",
    "embed",
    "semantic",
    "hybrid",
    "rank",
    "rerank",
    "score",
    "retrieval",
    "lookup",
    "find",
    "match",
    "fuzzy",
    "trigram",
  ],
  graph: [
    "graph",
    "node",
    "edge",
    "caller",
    "callee",
    "trace",
    "impact",
    "blast",
    "radius",
    "reach",
    "dependency",
    "dependents",
    "community",
    "cluster",
    "dataflow",
    "callchain",
    "ast",
    "lsp",
    "symbol",
  ],
  billing: [
    "billing",
    "bill",
    "payment",
    "pay",
    "checkout",
    "charge",
    "invoice",
    "subscription",
    "plan",
    "price",
    "pricing",
    "stripe",
    "refund",
    "order",
    "cart",
    "ledger",
  ],
  user: [
    "user",
    "account",
    "profile",
    "member",
    "customer",
    "tenant",
    "org",
    "organization",
    "team",
    "role",
    "group",
    "owner",
  ],
  testing: [
    "test",
    "spec",
    "unit",
    "integration",
    "e2e",
    "mock",
    "stub",
    "fixture",
    "assert",
    "expect",
    "coverage",
    "benchmark",
    "perf",
    "load",
    "smoke",
  ],
  workflow: [
    "workflow",
    "task",
    "job",
    "worker",
    "queue",
    "pipeline",
    "stage",
    "step",
    "schedule",
    "cron",
    "temporal",
    "activity",
    "saga",
    "orchestrate",
    "approve",
    "approval",
    "review",
  ],
  ui: [
    "ui",
    "view",
    "page",
    "screen",
    "component",
    "widget",
    "render",
    "template",
    "layout",
    "style",
    "css",
    "theme",
    "modal",
    "dialog",
    "form",
    "button",
    "input",
    "table",
    "chart",
    "dashboard",
    "a11y",
    "accessibility",
    "wcag",
    "aria",
  ],
  infra: [
    "k8s",
    "kubernetes",
    "pod",
    "deployment",
    "ingress",
    "helm",
    "kustomize",
    "docker",
    "dockerfile",
    "container",
    "image",
    "terraform",
    "bicep",
    "iac",
    "cloud",
    "aws",
    "azure",
    "gcp",
    "ci",
    "cd",
    "deploy",
    "release",
  ],
  concurrency: [
    "async",
    "await",
    "promise",
    "thread",
    "goroutine",
    "spawn",
    "mutex",
    "lock",
    "rwlock",
    "semaphore",
    "atomic",
    "race",
    "deadlock",
    "parallel",
    "concurrent",
    "worker",
    "pool",
  ],
  io: [
    "file",
    "fs",
    "path",
    "dir",
    "directory",
    "read",
    "write",
    "rename",
    "atomic",
    "journal",
    "wal",
    "lockfile",
    "stream",
    "buffer",
    "socket",
    "pipe",
    "watch",
    "fsnotify",
  ],
  observability: [
    "log",
    "logger",
    "logging",
    "metric",
    "metrics",
    "trace",
    "tracing",
    "span",
    "otel",
    "opentelemetry",
    "prometheus",
    "health",
    "ready",
    "liveness",
    "monitor",
    "alert",
    "diagnostic",
  ],
  vcs: [
    "git",
    "commit",
    "branch",
    "worktree",
    "diff",
    "patch",
    "merge",
    "rebase",
    "blame",
    "churn",
    "cochange",
    "pr",
    "pull",
    "codeowners",
    "hook",
  ],
  docs: [
    "doc",
    "docs",
    "documentation",
    "readme",
    "markdown",
    "adr",
    "rfc",
    "prd",
    "guide",
    "manual",
    "runbook",
    "diagram",
    "mermaid",
    "badge",
    "changelog",
  ],
};

const TOKEN_TO_CONCEPTS = new Map<string, string[]>();
for (const [concept, words] of Object.entries(CONCEPT_CLUSTERS)) {
  for (const w of words) {
    const existing = TOKEN_TO_CONCEPTS.get(w) ?? [];
    if (!existing.includes(concept)) existing.push(concept);
    TOKEN_TO_CONCEPTS.set(w, existing);
  }
}

/**
 * Returns deduplicated concept tags for a list of normalized identifier tokens,
 * enabling conceptual synonym matching without external embedding downloads.
 */
export function expandConceptTags(tokens: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const t of tokens) {
    const concepts = TOKEN_TO_CONCEPTS.get(t);
    if (!concepts) continue;
    for (const c of concepts) {
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  // Cap per-concept frequency so one concept does not overwhelm specific identifiers
  const out: string[] = [];
  for (const [concept, count] of counts) {
    const reps = Math.min(2, count);
    for (let i = 0; i < reps; i++) out.push(concept);
  }
  return out;
}

/**
 * Splits a large symbol body into overlapping structural windows (>80 lines)
 * so mid-body constructs remain represented in dense embeddings.
 */
export function buildChunkedPreview(
  bodyLines: readonly string[],
  maxChars = 1000,
): string {
  if (bodyLines.length <= 24) {
    return bodyLines.join("\n").slice(0, maxChars);
  }
  const head = bodyLines.slice(0, 12);
  const midStart = Math.floor(bodyLines.length / 2) - 4;
  const mid = bodyLines.slice(midStart, midStart + 8);
  const tail = bodyLines.slice(-6);
  return [...head, ...mid, ...tail].join("\n").slice(0, maxChars);
}

/**
 * Computes normalized HITS authority and hub scores over resolved call/import edges.
 * Authority = how heavily trusted/called a symbol is; Hub = how broadly it orchestrates.
 */
export function computeHitsScores(
  edges: readonly { src: string; dst: string }[],
  iterations = 8,
): Map<string, { authority: number; hub: number }> {
  const nodes = new Set<string>();
  const outAdj = new Map<string, string[]>();
  const inAdj = new Map<string, string[]>();

  for (const e of edges) {
    if (!e.src || !e.dst || e.src === e.dst) continue;
    nodes.add(e.src);
    nodes.add(e.dst);
    let out = outAdj.get(e.src);
    if (!out) {
      out = [];
      outAdj.set(e.src, out);
    }
    out.push(e.dst);
    let inc = inAdj.get(e.dst);
    if (!inc) {
      inc = [];
      inAdj.set(e.dst, inc);
    }
    inc.push(e.src);
  }

  if (nodes.size === 0) return new Map();

  let auth = new Map<string, number>();
  let hub = new Map<string, number>();
  for (const n of nodes) {
    auth.set(n, 1);
    hub.set(n, 1);
  }

  for (let iter = 0; iter < iterations; iter++) {
    const nextAuth = new Map<string, number>();
    let authNorm = 0;
    for (const n of nodes) {
      let sum = 0;
      for (const caller of inAdj.get(n) ?? []) {
        sum += hub.get(caller) ?? 0;
      }
      nextAuth.set(n, sum);
      authNorm += sum * sum;
    }
    const authInv = authNorm > 0 ? 1 / Math.sqrt(authNorm) : 0;
    for (const n of nodes) {
      nextAuth.set(n, (nextAuth.get(n) ?? 0) * authInv);
    }
    auth = nextAuth;

    const nextHub = new Map<string, number>();
    let hubNorm = 0;
    for (const n of nodes) {
      let sum = 0;
      for (const callee of outAdj.get(n) ?? []) {
        sum += auth.get(callee) ?? 0;
      }
      nextHub.set(n, sum);
      hubNorm += sum * sum;
    }
    const hubInv = hubNorm > 0 ? 1 / Math.sqrt(hubNorm) : 0;
    for (const n of nodes) {
      nextHub.set(n, (nextHub.get(n) ?? 0) * hubInv);
    }
    hub = nextHub;
  }

  // Scale into [0, 1] by max so scores are comparable across repo sizes
  let maxA = 0;
  let maxH = 0;
  for (const n of nodes) {
    const a = auth.get(n) ?? 0;
    const h = hub.get(n) ?? 0;
    if (a > maxA) maxA = a;
    if (h > maxH) maxH = h;
  }

  const out = new Map<string, { authority: number; hub: number }>();
  for (const n of nodes) {
    out.set(n, {
      authority:
        maxA > 0 ? Math.round(((auth.get(n) ?? 0) / maxA) * 1000) / 1000 : 0,
      hub: maxH > 0 ? Math.round(((hub.get(n) ?? 0) / maxH) * 1000) / 1000 : 0,
    });
  }
  return out;
}

export interface FeedbackEntry {
  queryKey: string;
  targetId: string;
  vote: 1 | -1;
  note: string;
  updatedAt: string;
}

export function normalizeFeedbackQuery(query: string): string {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");
}

/**
 * Records persistent search/context relevance feedback in the local SQLite store.
 * Feedback survives index schema rebuilds (stored in STATE_TABLES).
 */
export function recordSearchFeedback(
  root: string,
  input: {
    query: string;
    target: string;
    vote: "helpful" | "unhelpful";
    note?: string;
  },
): FeedbackEntry {
  const queryKey = normalizeFeedbackQuery(input.query);
  if (!queryKey) throw Error("Feedback query cannot be empty.");
  const targetId = input.target.trim();
  if (!targetId) throw Error("Feedback target cannot be empty.");
  const vote: 1 | -1 = input.vote === "helpful" ? 1 : -1;
  const note = (input.note ?? "").trim().slice(0, 240);
  const now = new Date().toISOString();

  const db = openStore(root);
  try {
    db.query(
      `INSERT INTO search_feedback(query_key, target_id, vote, note, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(query_key, target_id) DO UPDATE SET
         vote = excluded.vote,
         note = excluded.note,
         updated_at = excluded.updated_at`,
    ).run(queryKey, targetId, vote, note, now);
  } finally {
    db.close();
  }
  return { queryKey, targetId, vote, note, updatedAt: now };
}

/** Lists persisted relevance feedback entries (read-only; returns empty if no store). */
export function listSearchFeedback(
  root: string,
  query?: string,
  limit = 50,
): FeedbackEntry[] {
  const cap = Math.max(1, Math.min(200, limit));
  const res = withStoreReadOnly(root, (db) => {
    const hasTable = db
      .query(
        "SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='search_feedback'",
      )
      .get();
    if (!hasTable) return [] as FeedbackEntry[];
    const rows = query
      ? (db
          .query(
            "SELECT query_key, target_id, vote, note, updated_at FROM search_feedback WHERE query_key = ? ORDER BY updated_at DESC LIMIT ?",
          )
          .all(normalizeFeedbackQuery(query), cap) as {
          query_key: string;
          target_id: string;
          vote: number;
          note: string;
          updated_at: string;
        }[])
      : (db
          .query(
            "SELECT query_key, target_id, vote, note, updated_at FROM search_feedback ORDER BY updated_at DESC LIMIT ?",
          )
          .all(cap) as {
          query_key: string;
          target_id: string;
          vote: number;
          note: string;
          updated_at: string;
        }[]);
    return rows.map((r) => ({
      queryKey: r.query_key,
      targetId: r.target_id,
      vote: (r.vote >= 0 ? 1 : -1) as 1 | -1,
      note: r.note,
      updatedAt: r.updated_at,
    }));
  });
  return res ?? [];
}

/** Reads target -> score delta map for a query inside an already-open read-only store. */
export function readFeedbackAdjustments(
  db: StoreDb,
  query: string,
): Map<string, number> {
  const out = new Map<string, number>();
  const qk = normalizeFeedbackQuery(query);
  if (!qk) return out;
  try {
    const rows = db
      .query(
        "SELECT target_id, vote FROM search_feedback WHERE query_key = ? LIMIT 100",
      )
      .all(qk) as { target_id: string; vote: number }[];
    for (const r of rows) {
      out.set(r.target_id, r.vote >= 0 ? 0.18 : -0.25);
    }
  } catch {
    // Older v3 stores read-only before upgrade simply have no feedback table yet.
  }
  return out;
}
