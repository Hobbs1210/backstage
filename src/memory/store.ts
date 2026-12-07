import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomic, digest, json, locked, read, scoped } from "../core/io";
import { resolveStoreRoot } from "../intelligence/graph";
import { openStore, withStoreReadOnly } from "../storage/db";

export type MemoryKind =
  | "decision"
  | "invariant"
  | "gotcha"
  | "architecture"
  | "convention";

export const MEMORY_KINDS: MemoryKind[] = [
  "decision",
  "invariant",
  "gotcha",
  "architecture",
  "convention",
];
/** Rejects kinds outside the MemoryKind set (from flags, MCP input, or notebooks). */
export function assertMemoryKind(kind: unknown): MemoryKind {
  if (typeof kind !== "string" || !(MEMORY_KINDS as string[]).includes(kind))
    throw Error(
      `Invalid --kind '${String(kind)}'. Choose one of: ${MEMORY_KINDS.join(", ")}`,
    );
  return kind as MemoryKind;
}

export interface MemoryRecord {
  id: string;
  kind: MemoryKind;
  title: string;
  body: string;
  anchors: string[];
  importance: number;
  confidence: number;
  createdAt: string;
  updatedAt: string;
  source: "local-db" | "notebook";
  stale?: boolean;
}

export interface MemoryInput {
  id?: string;
  kind: MemoryKind;
  title: string;
  body: string;
  anchors?: string[];
  importance?: number;
  confidence?: number;
}

export function storeMemory(root: string, input: MemoryInput): MemoryRecord {
  assertMemoryKind(input.kind);
  const db = openStore(root);
  try {
    const now = new Date().toISOString();
    const id =
      input.id ??
      `mem-${digest(`${input.kind}:${input.title}:${now}`).slice(0, 12)}`;
    const anchors = [...new Set((input.anchors ?? []).filter(Boolean))];
    const importance = Math.max(
      1,
      Math.min(5, Math.round(input.importance ?? 3)),
    );
    const confidence = Math.max(0.1, Math.min(1, input.confidence ?? 0.9));

    const existing = db
      .query("SELECT created_at FROM memories WHERE id = ?")
      .get(id) as { created_at?: string } | null;
    const createdAt = existing?.created_at ?? now;

    db.query(
      `INSERT INTO memories(id, kind, title, body, anchors_json, importance, confidence, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind,
         title = excluded.title,
         body = excluded.body,
         anchors_json = excluded.anchors_json,
         importance = excluded.importance,
         confidence = excluded.confidence,
         updated_at = excluded.updated_at`,
    ).run(
      id,
      input.kind,
      input.title.trim(),
      input.body.trim(),
      JSON.stringify(anchors),
      importance,
      confidence,
      createdAt,
      now,
    );

    db.query("DELETE FROM memories_fts WHERE id = ?").run(id);
    db.query(
      "INSERT INTO memories_fts(id, title, body, anchors) VALUES (?, ?, ?, ?)",
    ).run(id, input.title.trim(), input.body.trim(), anchors.join(" "));

    return {
      id,
      kind: input.kind,
      title: input.title.trim(),
      body: input.body.trim(),
      anchors,
      importance,
      confidence,
      createdAt,
      updatedAt: now,
      source: "local-db",
    };
  } finally {
    db.close();
  }
}

export function deleteMemory(root: string, id: string): boolean {
  const db = openStore(root);
  try {
    const res = db.query("DELETE FROM memories WHERE id = ?").run(id);
    db.query("DELETE FROM memories_fts WHERE id = ?").run(id);
    return res.changes > 0;
  } finally {
    db.close();
  }
}

/**
 * Reads git-committed team notebook notes under `docs/notebook/*.md` (read-only).
 */
export function readNotebookEntries(root: string): MemoryRecord[] {
  const dir = scoped(root, "docs/notebook");
  if (!existsSync(dir)) return [];
  const entries: MemoryRecord[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".md")) continue;
    try {
      const text = readFileSync(join(dir, name), "utf8");
      const fm = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
      const meta = fm?.[1]
        ? (Bun.YAML.parse(fm[1]) as Record<string, unknown>)
        : {};
      const body = (fm?.[2] ?? text).trim();
      const title =
        (typeof meta.title === "string" && meta.title) ||
        body.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
        name.replace(/\.md$/, "");
      const anchors = Array.isArray(meta.anchors)
        ? meta.anchors.filter((a): a is string => typeof a === "string")
        : [];
      entries.push({
        id: `notebook:${name.replace(/\.md$/, "")}`,
        kind:
          typeof meta.kind === "string" &&
          (MEMORY_KINDS as string[]).includes(meta.kind)
            ? (meta.kind as MemoryKind)
            : "decision",
        title,
        body,
        anchors,
        importance: typeof meta.importance === "number" ? meta.importance : 4,
        confidence:
          typeof meta.confidence === "number" ? meta.confidence : 0.95,
        createdAt: typeof meta.createdAt === "string" ? meta.createdAt : "",
        updatedAt: typeof meta.updatedAt === "string" ? meta.updatedAt : "",
        source: "notebook",
      });
    } catch {}
  }
  return entries;
}

function markStale(root: string, record: MemoryRecord): MemoryRecord {
  const pathAnchors = record.anchors.filter((a) => a.includes("/"));
  if (pathAnchors.length === 0) return record;
  const anyMissing = pathAnchors.some((p) => {
    try {
      return !existsSync(scoped(root, p));
    } catch {
      return true;
    }
  });
  return { ...record, stale: anyMissing };
}

export function listMemories(root: string): MemoryRecord[] {
  const { storeRoot } = resolveStoreRoot(root);
  const local =
    withStoreReadOnly(storeRoot, (db) => {
      const rows = db
        .query(
          "SELECT id, kind, title, body, anchors_json, importance, confidence, created_at, updated_at FROM memories ORDER BY importance DESC, updated_at DESC",
        )
        .all() as {
        id: string;
        kind: MemoryKind;
        title: string;
        body: string;
        anchors_json: string;
        importance: number;
        confidence: number;
        created_at: string;
        updated_at: string;
      }[];
      return rows.map((r) =>
        markStale(root, {
          id: r.id,
          kind: r.kind,
          title: r.title,
          body: r.body,
          anchors: JSON.parse(r.anchors_json) as string[],
          importance: r.importance,
          confidence: r.confidence,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          source: "local-db",
        }),
      );
    }) ?? [];

  const notebook = readNotebookEntries(root).map((e) => markStale(root, e));
  return [...local, ...notebook];
}

export function queryMemories(
  root: string,
  options: { query?: string; anchor?: string; limit?: number } = {},
): MemoryRecord[] {
  const all = listMemories(root);
  const q = options.query?.trim().toLowerCase() ?? "";
  const anchor = options.anchor?.trim().toLowerCase() ?? "";
  const terms = q.split(/[^a-z0-9_./-]+/i).filter((t) => t.length >= 2);

  const scored = all
    .map((m) => {
      let score = 0;
      const hay = `${m.title} ${m.body} ${m.anchors.join(" ")}`.toLowerCase();
      if (anchor) {
        if (m.anchors.some((a) => a.toLowerCase() === anchor)) score += 10;
        else if (m.anchors.some((a) => a.toLowerCase().includes(anchor)))
          score += 5;
        else if (hay.includes(anchor)) score += 2;
      }
      if (q) {
        if (m.title.toLowerCase().includes(q)) score += 8;
        if (hay.includes(q)) score += 4;
        for (const t of terms) {
          if (hay.includes(t)) score += 1.5;
        }
      }
      if (!q && !anchor) score = m.importance;
      score += m.importance * 0.4;
      if (m.stale) score *= 0.6;
      return { record: m, score };
    })
    .filter((x) => x.score > (q || anchor ? 2.1 : 0))
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, options.limit ?? 12).map((x) => x.record);
}

/**
 * Surfaces memories anchored to a set of file paths or symbol names.
 */
export function surfaceMemoriesFor(
  root: string,
  anchors: string[],
  limit = 6,
): MemoryRecord[] {
  const set = new Set(anchors.map((a) => a.toLowerCase()));
  if (set.size === 0) return [];
  const all = listMemories(root);
  return all
    .filter((m) =>
      m.anchors.some((a) => {
        const lower = a.toLowerCase();
        return (
          set.has(lower) ||
          [...set].some((s) => s.includes(lower) || lower.includes(s))
        );
      }),
    )
    .sort((a, b) => b.importance - a.importance)
    .slice(0, limit);
}

/**
 * Plans or applies a git-committed team notebook entry under `docs/notebook/<slug>.md`
 * with plan-first `--apply --approve` digest verification.
 */
export function writeNotebookEntry(
  root: string,
  input: {
    slug: string;
    kind: MemoryKind;
    title: string;
    body: string;
    anchors?: string[];
    apply?: boolean;
    approve?: string;
  },
) {
  const safeSlug = input.slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!safeSlug)
    throw Error("Notebook slug must contain alphanumeric characters");
  const kind = assertMemoryKind(input.kind);
  const rel = `docs/notebook/${safeSlug}.md`;
  const anchors = [...new Set((input.anchors ?? []).filter(Boolean))];
  const render = (updatedAt: string) =>
    [
      "---",
      `title: ${JSON.stringify(input.title.trim())}`,
      `kind: ${kind}`,
      `anchors: ${JSON.stringify(anchors)}`,
      `updatedAt: ${JSON.stringify(updatedAt)}`,
      "---",
      "",
      `# ${input.title.trim()}`,
      "",
      input.body.trim(),
      "",
    ].join("\n");
  // The digest covers the stable content (not the write timestamp) and the file's
  // prior content, so the reviewed plan matches at apply time and a concurrent edit
  // invalidates it.
  const plan = () => {
    const before = read(root, rel);
    const action = before === null ? "create" : "modify";
    const approval = digest(
      json([
        rel,
        action,
        before === null ? null : digest(before),
        digest(render("")),
      ]),
    );
    return { action, approval };
  };
  let { action, approval } = plan();
  if (input.apply) {
    ({ action, approval } = locked(root, () => {
      const fresh = plan();
      if (input.approve !== fresh.approval)
        throw Error(
          `Preview notebook change first, then supply --approve ${fresh.approval}`,
        );
      atomic(root, rel, render(new Date().toISOString()));
      return fresh;
    }));
  }
  return {
    status: input.apply ? "applied" : "preview",
    path: rel,
    action,
    applied: Boolean(input.apply),
    approval,
  };
}
