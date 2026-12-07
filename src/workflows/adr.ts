import { existsSync, readdirSync } from "node:fs";
import { atomic, digest, json, locked, read, scoped } from "../core/io";
import { resolveTaskId } from "./tasks";

export type AdrEntry = {
  number: string;
  title: string;
  path: string;
};

function slugify(title: string) {
  const s = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!s) throw Error("ADR title must contain alphanumeric characters");
  return s;
}

export function adrList(root: string): AdrEntry[] {
  const dir = scoped(root, "docs/adr");
  if (!existsSync(dir)) return [];
  const items: AdrEntry[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile()) continue;
    const m = e.name.match(/^(\d{4})-(.+)\.md$/);
    if (!m) continue;
    const rel = `docs/adr/${e.name}`;
    const body = read(root, rel) ?? "";
    const heading = body.match(/^#\s+(?:\d{4}\s*[—:-]\s*)?(.+)$/m)?.[1]?.trim();
    items.push({
      number: m[1],
      title: heading || m[2].replace(/-/g, " "),
      path: rel,
    });
  }
  return items.sort((a, b) => a.number.localeCompare(b.number));
}

const INDEX_REL = "docs/adr/README.md";
const INDEX_BEGIN = "<!-- backstage:adr-index:begin -->";
const INDEX_END = "<!-- backstage:adr-index:end -->";
/** The README layout earlier Backstage versions generated (no markers, nothing hand-written). */
const legacyIndex =
  /^# Architecture Decision Records\n\n(?:- \[\d{4} — [^\n]*\]\(\.\/\d{4}-[^)\n]+\.md\)\n)*$/;

function indexList(entries: AdrEntry[]) {
  return entries
    .map(
      (a) =>
        `- [${a.number} — ${a.title}](./${a.path.slice("docs/adr/".length)})`,
    )
    .join("\n");
}
/**
 * Plans the README index update. Backstage manages only the section between its
 * markers; a README without markers is left alone (reported) unless it is exactly the
 * unmarked list older versions generated.
 */
function planIndex(
  current: string | null,
  entries: AdrEntry[],
): { body: string | null; status: string; reason?: string } {
  const section = `${INDEX_BEGIN}\n${indexList(entries)}\n${INDEX_END}`;
  if (current === null)
    return {
      body: `# Architecture Decision Records\n\n${section}\n`,
      status: "create",
    };
  const begin = current.indexOf(INDEX_BEGIN);
  const end = current.indexOf(INDEX_END);
  if (begin !== -1 && end > begin) {
    const body =
      current.slice(0, begin) + section + current.slice(end + INDEX_END.length);
    return { body, status: body === current ? "unchanged" : "update" };
  }
  if (legacyIndex.test(current))
    return {
      body: `# Architecture Decision Records\n\n${section}\n`,
      status: "update",
    };
  return {
    body: null,
    status: "skipped",
    reason: `${INDEX_REL} has hand-written content and no ${INDEX_BEGIN} / ${INDEX_END} markers; add the markers where Backstage may maintain the ADR list.`,
  };
}

function render(number: string, title: string, taskId?: string) {
  const date = new Date().toISOString().slice(0, 10);
  return `# ${number} — ${title}

- **Date**: ${date}
- **Status**: Proposed
- **Independent review**: Unreviewed${taskId ? `\n- **Task**: \`${taskId}\`` : ""}

## Context

Describe the problem, constraints, and why a decision is needed now.

## Decision

State the adopted architecture, contract, or boundary change clearly.

## Alternatives considered

1. **Option A** — summary and trade-offs.
2. **Option B** — summary and trade-offs.

## Consequences

- **Positive**: expected benefits.
- **Negative / Risks**: migration cost, operational impact, or trade-offs.

## Reversal conditions

Describe what evidence would trigger a reversal and how to roll back safely.
`;
}

function loadOpenTask(root: string, taskId: string) {
  const taskPath = `.backstage/tasks/${taskId}.json`;
  const raw = read(root, taskPath);
  if (!raw) throw Error(`Task ${taskId} was not found`);
  const parsed = JSON.parse(raw) as {
    root?: string;
    stage?: string;
    adrs?: string[];
    notes?: { at: string; text: string }[];
  };
  if (parsed.root !== root) throw Error("Task does not belong to this project");
  if (parsed.stage === "complete" || parsed.stage === "cancelled")
    throw Error(
      `Task ${taskId} is ${parsed.stage}; link the ADR to an open task instead`,
    );
  return { taskPath, parsed };
}

export function adrCreate(
  root: string,
  title: string,
  options: { taskId?: string; apply: boolean } = { apply: false },
) {
  const cleanTitle = title.trim();
  if (!cleanTitle) throw Error("Provide an ADR title");
  const slug = slugify(cleanTitle);
  const linkedTaskId = options.taskId
    ? resolveTaskId(root, options.taskId)
    : undefined;
  // Number, path, and index are computed from what is on disk; when applying, the
  // plan is recomputed under the writer lock so concurrent ADRs never share a number.
  const plan = () => {
    const existing = adrList(root);
    const nextNum = String(
      existing.reduce((max, item) => Math.max(max, Number(item.number)), 0) + 1,
    ).padStart(4, "0");
    const path = `docs/adr/${nextNum}-${slug}.md`;
    const content = render(nextNum, cleanTitle, linkedTaskId);
    const index = planIndex(read(root, INDEX_REL), [
      ...existing,
      { number: nextNum, title: cleanTitle, path },
    ]);
    if (linkedTaskId) loadOpenTask(root, linkedTaskId);
    return { nextNum, path, content, index };
  };
  let result = plan();
  if (options.apply) {
    result = locked(root, () => {
      const fresh = plan();
      if (existsSync(scoped(root, fresh.path)))
        throw Error(`ADR already exists: ${fresh.path}`);
      atomic(root, fresh.path, fresh.content);
      if (fresh.index.body !== null && fresh.index.status !== "unchanged")
        atomic(root, INDEX_REL, fresh.index.body);
      if (linkedTaskId) {
        const { taskPath, parsed } = loadOpenTask(root, linkedTaskId);
        parsed.adrs = [...new Set([...(parsed.adrs ?? []), fresh.path])];
        parsed.notes = [
          ...(parsed.notes ?? []),
          { at: new Date().toISOString(), text: `Linked ADR: ${fresh.path}` },
        ];
        atomic(root, taskPath, json(parsed));
      }
      return fresh;
    });
  }

  return {
    number: result.nextNum,
    title: cleanTitle,
    path: result.path,
    index: INDEX_REL,
    indexStatus: result.index.status,
    ...(result.index.reason ? { indexReason: result.index.reason } : {}),
    taskId: linkedTaskId,
    digest: digest(result.content),
    applied: options.apply,
  };
}
