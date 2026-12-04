import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  watch,
} from "node:fs";
import { extname } from "node:path";
import workflows from "../../registry/workflows.json";
import type { Config } from "../core/config";
import { changedFiles, files } from "../core/files";
import { atomic, digest, json, kit, local, locked, scoped } from "../core/io";
import { run } from "../core/process";
import {
  type ApprovalPayload,
  type ApprovalSettings,
  approvalIgnore,
  approvalSettings,
  checkApprovalFile,
  signApproval,
  sshKeygen,
} from "./signing";
export { workflows };
type WorkflowEntry = (typeof workflows)[number] & { mode?: string };
/** Mandatory review mode: declared per workflow in the registry, or design for the design group. */
export function requiredMode(w: WorkflowEntry) {
  return w.mode ?? (w.group === "design" ? "design" : undefined);
}
export const workflow = (name: string) => {
  const item = workflows.find(
    (w) => w.id === name || w.id === `backstage-${name}`,
  );
  if (!item) throw Error(`Unknown workflow: ${name}`);
  return item;
};
function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function tree(root: string, base: string) {
  const paths: string[] = [];
  let count = 0;
  function walk(path: string) {
    for (const e of readdirSync(scoped(root, path), {
      withFileTypes: true,
    }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (++count > 1000) throw Error("Preview file budget exceeded");
      const f = `${path}/${e.name}`;
      if (e.isDirectory()) walk(f);
      else if (e.isFile()) paths.push(f);
      else throw Error("Unsupported preview entry");
    }
  }
  walk(base);
  return paths;
}
function variantHtml(
  template: "dashboard" | "component" | "landing",
  title: string,
) {
  const safe = escapeHtml(title);
  if (template === "dashboard") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safe} · Backstage Dashboard Preview</title>
  <link rel="stylesheet" href="./assets/review.css" />
  <style>
    .kpi-grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); margin: 1.5rem 0; }
    .kpi { border: 1px solid #d0d7de; border-radius: 8px; padding: 1rem; background: #fff; }
    .kpi strong { display: block; font-size: 1.6rem; margin-top: .25rem; }
    table { width: 100%; border-collapse: collapse; margin-top: 1rem; background: #fff; }
    th, td { text-align: left; padding: .6rem .75rem; border-bottom: 1px solid #d0d7de; }
  </style>
</head>
<body>
  <main style="max-width: 1040px; margin: 2rem auto; padding: 0 1rem;">
    <header>
      <p><strong>Backstage Standalone Preview · Dashboard</strong></p>
      <h1>${safe}</h1>
      <p>Synthetic operational overview. Review hierarchy, responsiveness, and keyboard navigation before editing application code.</p>
    </header>
    <section class="kpi-grid" aria-label="Key metrics">
      <article class="kpi"><span>Active workflows</span><strong>12</strong></article>
      <article class="kpi"><span>Passing gates</span><strong>98.4%</strong></article>
      <article class="kpi"><span>Median p95 latency</span><strong>42 ms</strong></article>
      <article class="kpi"><span>Open reviews</span><strong>3</strong></article>
    </section>
    <section aria-label="Recent activity">
      <h2>Recent Runs</h2>
      <table>
        <thead><tr><th>Check</th><th>Boundary</th><th>Status</th><th>Duration</th></tr></thead>
        <tbody>
          <tr><td>lint</td><td>.</td><td>Pass</td><td>120 ms</td></tr>
          <tr><td>typecheck</td><td>apps/web</td><td>Pass</td><td>840 ms</td></tr>
          <tr><td>unit-tests</td><td>packages/core</td><td>Pass</td><td>1.4 s</td></tr>
        </tbody>
      </table>
    </section>
  </main>
</body>
</html>
`;
  }
  if (template === "component") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safe} · Backstage Component Preview</title>
  <link rel="stylesheet" href="./assets/review.css" />
  <style>
    .gallery { display: grid; gap: 1.25rem; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); margin-top: 1.5rem; }
    .card { border: 1px solid #d0d7de; border-radius: 8px; padding: 1rem; background: #fff; }
    .row { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .75rem; }
    .btn { padding: .5rem .9rem; border-radius: 6px; border: 1px solid #1f2328; background: #1f2328; color: #fff; cursor: pointer; }
    .btn.secondary { background: #fff; color: #1f2328; }
    .btn:disabled { opacity: .45; cursor: not-allowed; }
    .btn:focus-visible, input:focus-visible { outline: 3px solid #0969da; outline-offset: 2px; }
  </style>
</head>
<body>
  <main style="max-width: 1040px; margin: 2rem auto; padding: 0 1rem;">
    <header>
      <p><strong>Backstage Standalone Preview · Component Gallery</strong></p>
      <h1>${safe}</h1>
      <p>Verify states, focus visibility, ARIA labels, and contrast across variants before integrating.</p>
    </header>
    <section class="gallery">
      <article class="card">
        <h2>Button States</h2>
        <div class="row">
          <button type="button" class="btn">Primary</button>
          <button type="button" class="btn secondary">Secondary</button>
          <button type="button" class="btn" disabled>Disabled</button>
        </div>
      </article>
      <article class="card">
        <h2>Field States</h2>
        <label for="sample-ok">Valid input</label>
        <input id="sample-ok" type="text" value="Ready" style="display:block;width:100%;margin:.4rem 0;padding:.45rem;" />
        <label for="sample-err">Error input</label>
        <input id="sample-err" type="text" aria-invalid="true" aria-describedby="err-msg" style="display:block;width:100%;margin:.4rem 0;padding:.45rem;border:1px solid #cf222e;" />
        <small id="err-msg" style="color:#cf222e;">Value is required.</small>
      </article>
      <article class="card">
        <h2>Status Feedback</h2>
        <p role="status">All validation checks passed.</p>
        <p role="alert" style="color:#cf222e;">Action requires explicit digest approval.</p>
      </article>
    </section>
  </main>
</body>
</html>
`;
  }
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safe} · Backstage Landing Preview</title>
  <link rel="stylesheet" href="./assets/review.css" />
  <style>
    .hero { padding: 3rem 1.5rem; border: 1px solid #d0d7de; border-radius: 12px; background: #fff; text-align: center; }
    .features { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); margin: 2rem 0; }
    .feature { border: 1px solid #d0d7de; border-radius: 8px; padding: 1rem; background: #fff; }
    .cta { display: inline-block; margin-top: 1rem; padding: .65rem 1.25rem; border-radius: 6px; background: #1f2328; color: #fff; text-decoration: none; }
  </style>
</head>
<body>
  <main style="max-width: 1040px; margin: 2rem auto; padding: 0 1rem;">
    <section class="hero">
      <p><strong>Backstage Standalone Preview · Landing</strong></p>
      <h1>${safe}</h1>
      <p>Clear value proposition, predictable responsive grid, and keyboard-accessible primary call to action.</p>
      <a class="cta" href="#features">Explore Capabilities</a>
    </section>
    <section id="features" class="features" aria-label="Highlights">
      <article class="feature"><h2>Local-first</h2><p>Runs locally with bounded subprocesses and zero hidden telemetry.</p></article>
      <article class="feature"><h2>Reversible</h2><p>Every working-tree write is previewed, journaled, and reversible.</p></article>
      <article class="feature"><h2>Multi-client</h2><p>Portable instructions, skills, and MCP wiring across 8 AI clients.</p></article>
    </section>
  </main>
</body>
</html>
`;
}
const allowedTemplates = ["form", "dashboard", "component", "landing"] as const;
export type PreviewOptions = {
  taskId?: string;
  title?: string;
  template?: string;
};
export function planPreview(
  root: string,
  cfg: Config,
  options: PreviewOptions = {},
) {
  const template = (options.template ??
    "form") as (typeof allowedTemplates)[number];
  if (!allowedTemplates.includes(template))
    throw Error(
      `Unsupported preview template. Choose one of: ${allowedTemplates.join(", ")}`,
    );
  const resolvedTaskId = options.taskId
    ? resolveTaskId(root, options.taskId)
    : undefined;
  const targetDir = resolvedTaskId
    ? `${cfg.preview}/${resolvedTaskId}`
    : cfg.preview;
  const title = options.title?.trim() || "Review a service request";
  return {
    directory: targetDir,
    entry: `${targetDir}/index.html`,
    template,
    title,
    taskId: resolvedTaskId,
  };
}
export function preview(
  root: string,
  cfg: Config,
  options: PreviewOptions = {},
) {
  const {
    directory: targetDir,
    template,
    title,
    taskId: resolvedTaskId,
  } = planPreview(root, cfg, options);
  return locked(root, () => {
    if (existsSync(scoped(root, targetDir)))
      throw Error(
        "Preview directory already exists. Inspect or use another preview path.",
      );
    let taskRecord: Task | null = null;
    if (resolvedTaskId) {
      taskRecord = local<Task | null>(
        root,
        `tasks/${resolvedTaskId}.json`,
        null,
      );
      if (!taskRecord || taskRecord.root !== root)
        throw Error("Task does not belong to this project");
    }
    const base = "templates/design-preview";
    if (template === "form") {
      for (const f of tree(kit, base)) {
        let body = readFileSync(scoped(kit, f), "utf8");
        if (options.title?.trim() && f.endsWith("index.html")) {
          const safe = escapeHtml(title);
          body = body
            .replace(
              "Review a service request · Backstage",
              `${safe} · Backstage`,
            )
            .replace("<h1>Review a service request</h1>", `<h1>${safe}</h1>`);
        }
        if (f.endsWith("review.md") && options.title?.trim()) {
          body = `${body.trimEnd()}\n\n## Variant metadata\n\n- Title: ${title}\n- Template: ${template}\n`;
        }
        atomic(root, targetDir + f.slice(base.length), body);
      }
    } else {
      atomic(
        root,
        `${targetDir}/assets/review.css`,
        readFileSync(scoped(kit, `${base}/assets/review.css`), "utf8"),
      );
      atomic(root, `${targetDir}/index.html`, variantHtml(template, title));
      atomic(
        root,
        `${targetDir}/review.md`,
        `# ${title}\n\n- Template: ${template}\n- Status: awaiting human review\n\n## Review checklist\n\n- [ ] Desktop (1280px+) and mobile (390px) viewports checked\n- [ ] Keyboard tab order and visible focus verified\n- [ ] Error and empty states reviewed\n`,
      );
    }
    if (taskRecord) {
      taskRecord.previewDir = targetDir;
      atomic(root, `.backstage/tasks/${taskRecord.id}.json`, json(taskRecord));
    }
    return {
      directory: targetDir,
      entry: `${targetDir}/index.html`,
      template,
      title,
      taskId: resolvedTaskId,
      state: "awaiting review",
      digest: previewHash(root, cfg, targetDir),
    };
  });
}
const mimeTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
};
const reloadScript = `(function(){const es=new EventSource('/__backstage_events');es.onmessage=function(){location.reload();};})();\n`;
const reloadTag = `<script src="/__backstage_reload.js"></script>`;
function injectLiveReload(html: string) {
  const withConnect = html.replace(
    /(<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=["'])([^"']+)(["'][^>]*>)/i,
    (_m, pre, policy: string, post) =>
      /\bconnect-src\b/i.test(policy)
        ? `${pre}${policy}${post}`
        : `${pre}${policy.replace(/;\s*$/, "")}; connect-src 'self'${post}`,
  );
  return withConnect.includes("</body>")
    ? withConnect.replace("</body>", `${reloadTag}</body>`)
    : withConnect + reloadTag;
}
export function servePreview(
  root: string,
  cfg: Config,
  options: { taskId?: string; port?: number } = {},
) {
  const resolvedTaskId = options.taskId
    ? resolveTaskId(root, options.taskId)
    : undefined;
  const dir = resolvedTaskId ? `${cfg.preview}/${resolvedTaskId}` : cfg.preview;
  const absDir = scoped(root, dir);
  if (!existsSync(absDir))
    throw Error(
      `Preview directory does not exist: ${dir}. Run backstage preview create --apply first.`,
    );
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onWatch = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      for (const ctrl of clients) {
        try {
          ctrl.enqueue(encoder.encode("data: reload\n\n"));
        } catch {
          clients.delete(ctrl);
        }
      }
    }, 120);
  };
  let watcher: ReturnType<typeof watch>;
  try {
    watcher = watch(absDir, { recursive: true }, onWatch);
  } catch {
    watcher = watch(absDir, onWatch);
  }
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/__backstage_reload.js") {
        return new Response(reloadScript, {
          headers: {
            "content-type": "application/javascript; charset=utf-8",
            "cache-control": "no-cache",
          },
        });
      }
      if (url.pathname === "/__backstage_events") {
        let controllerRef: ReadableStreamDefaultController<Uint8Array> | null =
          null;
        const stream = new ReadableStream<Uint8Array>({
          start(ctrl) {
            controllerRef = ctrl;
            clients.add(ctrl);
            ctrl.enqueue(encoder.encode(": connected\n\n"));
          },
          cancel() {
            if (controllerRef) clients.delete(controllerRef);
          },
        });
        return new Response(stream, {
          headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
          },
        });
      }
      const rel =
        url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
      try {
        const target = scoped(absDir, rel);
        const st = lstatSync(target, { throwIfNoEntry: false });
        if (!st || !st.isFile())
          return new Response("Not found", { status: 404 });
        const ext = extname(target).toLowerCase();
        const type = mimeTypes[ext] ?? "application/octet-stream";
        if (ext === ".html") {
          const html = readFileSync(target, "utf8");
          return new Response(injectLiveReload(html), {
            headers: { "content-type": type },
          });
        }
        return new Response(readFileSync(target), {
          headers: { "content-type": type },
        });
      } catch {
        return new Response("Forbidden", { status: 403 });
      }
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/`,
    port: server.port,
    directory: dir,
    stop() {
      if (timer) clearTimeout(timer);
      watcher.close();
      for (const ctrl of clients) {
        try {
          ctrl.close();
        } catch {
          // ignore closed stream
        }
      }
      clients.clear();
      server.stop(true);
    },
  };
}
export function previewHash(root: string, cfg: Config, dir = cfg.preview) {
  return digest(
    json(
      tree(root, dir).map((f) => [f, digest(readFileSync(scoped(root, f)))]),
    ),
  );
}
/** HEAD plus a content hash of every path `git status` reports (or of every eligible file outside Git). */
export type TreeState = {
  head: string;
  files: Record<string, string | null>;
};
/**
 * Captures the reviewable state of the working tree: the commit and the content of
 * every changed, staged, or untracked path. Outside a Git work tree every eligible
 * file is hashed instead, so an approval still binds to concrete content.
 */
export function worktreeState(root: string, cfg?: Config): TreeState {
  const inGit =
    run(
      "git",
      ["rev-parse", "--is-inside-work-tree"],
      root,
      10000,
    ).out.trim() === "true";
  const hashOf = (rel: string) => {
    try {
      const abs = scoped(root, rel);
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (!st) return null;
      return st.isFile() ? digest(readFileSync(abs)) : `entry:${st.mode}`;
    } catch {
      return "unreadable";
    }
  };
  const out: Record<string, string | null> = {};
  if (!inGit) {
    for (const f of files(root, cfg?.exclude ?? [], 20000, {
      includeSecretFiles: true,
    }))
      out[f] = hashOf(f);
    return { head: "no-git", files: out };
  }
  const head =
    run(
      "git",
      ["rev-parse", "--verify", "-q", "HEAD"],
      root,
      10000,
    ).out.trim() || "unborn";
  for (const f of changedFiles(root).sort()) out[f] = hashOf(f);
  return { head, files: out };
}
/** Whether `path` is ignored: an exact entry, or an entry ending in `/**` that is a directory prefix. */
const ignored = (path: string, ignore: string[]) =>
  ignore.includes(path) ||
  ignore.some((i) => i.endsWith("/**") && path.startsWith(i.slice(0, -2)));
/** Digest of a tree state, optionally ignoring paths (such as the evidence file being recorded). */
export function stateDigest(state: TreeState, ignore: string[] = []) {
  const entries = Object.entries(state.files)
    .filter(([p]) => !ignored(p, ignore))
    .sort(([a], [b]) => a.localeCompare(b));
  return digest(json([state.head, entries]));
}
function describeDrift(before: TreeState, after: TreeState, ignore: string[]) {
  if (before.head !== after.head)
    return `HEAD moved from ${before.head.slice(0, 12)} to ${after.head.slice(0, 12)}`;
  const paths = [
    ...new Set([...Object.keys(before.files), ...Object.keys(after.files)]),
  ]
    .filter((p) => !ignored(p, ignore))
    .filter((p) => before.files[p] !== after.files[p]);
  return `working tree changed (${paths.slice(0, 5).join(", ")}${paths.length > 5 ? ", …" : ""})`;
}
export type Task = {
  version: 1;
  id: string;
  root: string;
  workflow: string;
  mode: string;
  scope: string;
  /** HEAD when the task started (informational; approvals bind to `approvedState`). */
  revision: string;
  stage: string;
  created: string;
  evidence: string[];
  evidenceHashes?: Record<string, string>;
  qualityStatus?: string;
  quality?: { at: string; status: string; scope: string; reason?: string };
  previewDir?: string;
  approval?: string;
  approvedAt?: string;
  /** HEAD and working-tree content the approval was given for (non-design modes). */
  approvedState?: TreeState;
  /** HEAD when an architecture plan was approved (informational). */
  approvedHead?: string | null;
  /** Committed signed approval file (only when approvals.signing is ssh). */
  signedApproval?: string;
  /** Optional project-relative workspace the task covers (quality evidence must cover it). */
  workspace?: string;
  criteria: string;
  notes?: { at: string; text: string }[];
  adrs?: string[];
};
export const TASK_STAGES = [
  "planned",
  "approved",
  "complete",
  "cancelled",
] as const;
export const TASK_MODES = [
  "quick",
  "standard",
  "design",
  "architecture",
  "critical",
] as const;
const GATED_MODES = ["design", "critical", "architecture"];
type QualityReport = {
  status?: string;
  at?: string;
  scope?: string;
  workspace?: string;
  changed?: boolean;
  worktree?: TreeState;
};
/**
 * Decides whether the latest quality report is evidence for this task: it must be a
 * full (not `--changed`) run covering the task workspace, recorded after the approval
 * (or task start), against the same HEAD and working tree that was approved.
 */
function qualityEvidence(
  t: Task,
  report: QualityReport | null,
  current: TreeState | undefined,
  ignore: string[],
): { status: string; reason?: string } {
  if (!report?.status || !report.at)
    return { status: "unrecorded", reason: "No quality report recorded" };
  const since = t.approvedAt ?? t.created;
  if (Date.parse(report.at) <= Date.parse(since))
    return {
      status: "stale",
      reason: `Quality report (${report.at}) predates ${t.approvedAt ? "the approval" : "the task"} (${since}); run backstage quality run again`,
    };
  if (report.changed)
    return {
      status: "partial",
      reason:
        "Quality report covers only changed files (--changed); run a full quality run",
    };
  const rw = (report.workspace ?? ".").replace(/\/+$/, "") || ".";
  const tw = (t.workspace ?? ".").replace(/\/+$/, "") || ".";
  if (rw !== "." && rw !== tw && !tw.startsWith(`${rw}/`))
    return {
      status: "partial",
      reason: `Quality report covers workspace '${rw}', not the task workspace '${tw}'`,
    };
  const bound = t.approvedState ?? current;
  if (bound && report.worktree) {
    if (stateDigest(report.worktree, ignore) !== stateDigest(bound, ignore))
      return {
        status: "stale",
        reason: `Quality report ran against a different tree: ${describeDrift(bound, report.worktree, ignore)}`,
      };
  } else if (bound)
    return {
      status: "stale",
      reason: "Quality report does not record the tree it ran against",
    };
  return { status: report.status };
}
export function listTasks(root: string, stage?: string) {
  if (
    stage !== undefined &&
    !(TASK_STAGES as readonly string[]).includes(stage)
  )
    throw Error(
      `Invalid --stage '${stage}'. Choose one of: ${TASK_STAGES.join(", ")}`,
    );
  const dir = scoped(root, ".backstage/tasks");
  if (!existsSync(dir)) return [];
  const items: Task[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith(".json")) continue;
    try {
      const t = local<Task | null>(root, `tasks/${e.name}`, null);
      if (t && t.version === 1 && t.root === root) {
        if (!stage || t.stage === stage) items.push(t);
      }
    } catch {
      // Ignore unreadable task entries during listing.
    }
  }
  return items.sort((a, b) => b.created.localeCompare(a.created));
}
export function resolveTaskId(root: string, ref?: string): string {
  if (!ref) throw Error("Supply a task ID, short prefix, or @latest");
  if (/^[0-9a-f-]{36}$/.test(ref)) return ref;
  const all = listTasks(root);
  if (ref === "@latest") {
    if (!all.length) throw Error("No tasks found in this project");
    return all[0].id;
  }
  if (/^[0-9a-f-]{4,35}$/i.test(ref)) {
    const lower = ref.toLowerCase();
    const matches = all.filter((t) => t.id.startsWith(lower));
    if (matches.length === 1) return matches[0].id;
    if (matches.length > 1)
      throw Error(
        `Ambiguous task prefix '${ref}' matches ${matches.length} tasks: ${matches.map((m) => m.id.slice(0, 8)).join(", ")}`,
      );
    throw Error(`No task matches prefix '${ref}'`);
  }
  throw Error(
    "Supply a task ID returned by workflows start, a short prefix, or @latest",
  );
}
/**
 * Review digest: design tasks bind to the preview files; architecture and critical
 * tasks bind to the HEAD and working-tree content at review time.
 */
/**
 * Why a verified signed payload does not belong to the task record, or null. The
 * payload must name this task, its scope, criteria, mode, workflow and workspace, the
 * recorded approval digest and time, and (critical) the recorded approved tree, so
 * editing the local task file cannot re-point a signature at different work.
 */
function signedMismatch(
  t: Task,
  p: ApprovalPayload,
  s: ApprovalSettings,
): string | null {
  const expected: Record<string, unknown> = {
    taskId: t.id,
    mode: t.mode,
    workflow: t.workflow,
    scope: t.scope,
    criteria: t.criteria,
    workspace: t.workspace ?? ".",
    reviewDigest: t.approval ?? null,
    approvedAt: t.approvedAt ?? null,
  };
  for (const [k, v] of Object.entries(expected))
    if ((p as Record<string, unknown>)[k] !== v)
      return `the signed ${k} does not match the task record`;
  if (t.mode === "critical") {
    if (!t.approvedState) return "the task records no approved tree";
    if (
      p.artifactDigest !== stateDigest(t.approvedState, approvalIgnore(s)) ||
      p.approvedHead !== t.approvedState.head
    )
      return "the signed tree state does not match the task's approved state";
  }
  if (t.mode === "architecture" && p.approvedHead !== (t.approvedHead ?? null))
    return "the signed HEAD does not match the task's approved HEAD";
  return null;
}
/** Verifies the committed signed approval of a gated task: signature, principal, and payload. */
function signedApprovalProblem(root: string, s: ApprovalSettings, t: Task) {
  sshKeygen(root);
  const check = checkApprovalFile(root, s, t.id);
  return check.ok ? signedMismatch(t, check.approval.payload, s) : check.reason;
}
/**
 * Verifies every signed approval in the approvals directory (or one task's). Each must
 * be well formed and signed for its principal by a key in the allowed-signers file;
 * when the task exists locally the payload must also match the task record. Where the
 * task is not local (CI, another clone) the signature and principal are what is checked.
 */
export function verifyApprovals(
  root: string,
  cfg: Config,
  options: { task?: string } = {},
) {
  const s = approvalSettings(cfg);
  sshKeygen(root);
  let ids: string[];
  if (options.task) ids = [resolveTaskId(root, options.task)];
  else {
    const dir = scoped(root, s.directory);
    ids = existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isFile() && e.name.endsWith(".json"))
          .map((e) => e.name.slice(0, -5))
          .sort()
      : [];
  }
  type Checked = {
    file: string;
    taskId: string;
    principal?: string;
    result: "verified" | "failed";
    /** Whether the payload was also matched against a local task record. */
    task?: "local" | "not local";
    reason?: string;
  };
  const approvals = ids.map((id): Checked => {
    const check = checkApprovalFile(root, s, id);
    const principal = check.approval?.principal;
    const base = {
      file: check.file,
      taskId: id,
      ...(principal ? { principal } : {}),
    };
    if (!check.ok) return { ...base, result: "failed", reason: check.reason };
    let t: Task | null = null;
    try {
      t = local<Task | null>(root, `tasks/${id}.json`, null);
    } catch {
      t = null;
    }
    if (!t || t.root !== root || t.version !== 1 || t.id !== id)
      return { ...base, result: "verified", task: "not local" };
    const mismatch = signedMismatch(t, check.approval.payload, s);
    return mismatch
      ? { ...base, result: "failed", task: "local", reason: mismatch }
      : { ...base, result: "verified", task: "local" };
  });
  const failed = approvals.filter((a) => a.result === "failed").length;
  return {
    status: failed ? ("fail" as const) : ("pass" as const),
    signing: s.signing,
    directory: s.directory,
    allowedSigners: s.allowedSigners,
    verified: approvals.length - failed,
    failed,
    approvals,
  };
}
function token(root: string, cfg: Config, t: Task, state?: TreeState) {
  const dir = t.previewDir ?? cfg.preview;
  return digest(
    json([
      t.id,
      t.scope,
      t.criteria,
      t.mode,
      t.workflow,
      t.workspace ?? ".",
      // Design approves the preview, critical approves the finished tree, and
      // architecture approves the plan (scope and criteria) before implementation.
      t.mode === "design"
        ? previewHash(root, cfg, dir)
        : t.mode === "critical"
          ? stateDigest(state ?? worktreeState(root, cfg))
          : null,
    ]),
  );
}
export function task(
  root: string,
  cfg: Config,
  action: string,
  args: {
    id?: string;
    name?: string;
    scope?: string;
    criteria?: string;
    approve?: string;
    mode?: string;
    evidence?: string;
    note?: string;
    workspace?: string;
    /**
     * The caller has verified a human at the controlling terminal (the CLI does this
     * with a terminal challenge). Required to approve design, architecture, and
     * critical tasks.
     */
    interactive?: boolean;
    dryRun?: boolean;
  },
) {
  if (action === "start") {
    const w = workflow(args.name ?? "task");
    if (!args.scope?.trim() || !args.criteria?.trim())
      throw Error("Provide --scope and --criteria");
    const mandatory = requiredMode(w);
    const mode = args.mode ?? mandatory ?? "standard";
    if (!(TASK_MODES as readonly string[]).includes(mode))
      throw Error(
        `Invalid workflow mode '${mode}'. Choose one of: ${TASK_MODES.join(", ")}`,
      );
    if (mandatory !== undefined && mode !== mandatory)
      throw Error(
        `Invalid workflow mode: ${w.id} requires mode '${mandatory}'`,
      );
    let workspace: string | undefined;
    if (args.workspace !== undefined) {
      workspace = args.workspace.replace(/\/+$/, "") || ".";
      if (workspace !== ".") {
        const st = lstatSync(scoped(root, workspace), {
          throwIfNoEntry: false,
        });
        if (!st?.isDirectory())
          throw Error(`Unknown workspace '${args.workspace}'`);
      }
    }
    const t: Task = {
      version: 1,
      id: randomUUID(),
      root,
      workflow: w.id,
      mode,
      scope: args.scope,
      criteria: args.criteria,
      revision: run("git", ["rev-parse", "HEAD"], root).out.trim(),
      stage: "planned",
      created: new Date().toISOString(),
      evidence: [],
      ...(workspace && workspace !== "." ? { workspace } : {}),
    };
    if (args.dryRun) return { ...t, dryRun: true };
    return locked(root, () => {
      atomic(root, `.backstage/tasks/${t.id}.json`, json(t));
      return t;
    });
  }
  const id = resolveTaskId(root, args.id);
  const path = `tasks/${id}.json`;
  const load = () => {
    const t = local<Task | null>(root, path, null);
    if (!t || t.root !== root || t.version !== 1 || t.id !== id)
      throw Error("Task does not belong to this project");
    return t;
  };
  function perform() {
    const t = load(),
      gated = GATED_MODES.includes(t.mode),
      design = t.mode === "design",
      previewDir = t.previewDir ?? cfg.preview;
    const exists = !design || existsSync(scoped(root, previewDir));
    const critical = t.mode === "critical";
    const state = critical ? worktreeState(root, cfg) : undefined;
    const hash = gated && exists ? token(root, cfg, t, state) : undefined;
    const signing = approvalSettings(cfg);
    const signed = gated && signing.signing === "ssh";
    // The committed approvals directory changes when an approval is signed, so it is
    // never part of the reviewed tree.
    const baseIgnore = signed ? approvalIgnore(signing) : [];
    /** Whether the recorded approval still matches what is on disk. */
    const approvalHolds = (ignore: string[] = []) => {
      if (!t.approval || !hash) return false;
      if (!critical) return hash === t.approval;
      if (!t.approvedState || !state) return false;
      return (
        stateDigest(t.approvedState, ignore) === stateDigest(state, ignore)
      );
    };
    if (action === "status" || action === "resume" || action === "show")
      return {
        ...t,
        approvalRequired: gated && !approvalHolds(baseIgnore),
        reviewDigest: hash,
        ...(state
          ? { reviewedHead: state.head, changedPaths: Object.keys(state.files) }
          : {}),
        preview: design ? `${previewDir}/index.html` : undefined,
      };
    if (action === "note") {
      const text = args.note?.trim();
      if (!text) throw Error("Provide a non-empty note text");
      const entry = { at: new Date().toISOString(), text };
      if (args.dryRun)
        return { ...t, notes: [...(t.notes ?? []), entry], dryRun: true };
      t.notes = [...(t.notes ?? []), entry];
      atomic(root, `.backstage/${path}`, json(t));
      return t;
    }
    if (["complete", "cancelled"].includes(t.stage))
      throw Error("Task is closed");
    if (action === "approve") {
      if (!gated)
        throw Error(
          `Task mode '${t.mode}' does not require approval; complete it with --evidence`,
        );
      if (!args.interactive)
        throw Error(
          "Interactive approval by a human at the terminal is required for design, architecture, and critical tasks",
        );
      if (!hash || args.approve !== hash)
        throw Error(
          `Interactive approval requires the current reviewed digest${hash ? ` (${hash})` : ""}`,
        );
      if (signed) sshKeygen(root);
      const at = new Date().toISOString();
      if (args.dryRun)
        return { ...t, stage: "approved", approval: hash, dryRun: true };
      t.approval = hash;
      t.approvedAt = at;
      if (state) t.approvedState = state;
      else if (!design) t.approvedHead = worktreeState(root, cfg).head;
      if (signed) {
        const file = signApproval(root, signing, {
          version: 1,
          taskId: t.id,
          mode: t.mode,
          workflow: t.workflow,
          scope: t.scope,
          criteria: t.criteria,
          workspace: t.workspace ?? ".",
          reviewDigest: hash,
          artifactDigest: state
            ? stateDigest(state, baseIgnore)
            : design
              ? previewHash(root, cfg, previewDir)
              : null,
          approvedHead: state
            ? state.head
            : design
              ? run(
                  "git",
                  ["rev-parse", "--verify", "-q", "HEAD"],
                  root,
                  10000,
                ).out.trim() || null
              : (t.approvedHead ?? null),
          approvedAt: at,
        });
        atomic(root, file.path, file.content);
        t.signedApproval = file.path;
      }
      t.stage = "approved";
    } else if (action === "cancel") {
      if (args.dryRun) return { ...t, stage: "cancelled", dryRun: true };
      t.stage = "cancelled";
    } else if (action === "complete") {
      if (!args.evidence)
        throw Error("Supply --evidence with a project-relative evidence file");
      const evidencePath = args.evidence.replace(/^\.\//, "");
      const ignore = [evidencePath, ...baseIgnore];
      if (gated && !t.approval)
        throw Error("The current scope and artifact require explicit approval");
      if (gated && !approvalHolds(ignore))
        throw Error(
          design
            ? "The current scope and artifact require explicit approval (the preview changed since approval)"
            : !critical
              ? "The current scope and criteria require explicit approval (they changed since approval)"
              : `The current scope and artifact require explicit approval: ${
                  t.approvedState && state
                    ? describeDrift(t.approvedState, state, ignore)
                    : "no recorded approval state"
                } since approval. Review and re-approve with backstage workflows approve.`,
        );
      if (signed) {
        const problem = signedApprovalProblem(root, signing, t);
        if (problem)
          throw Error(
            `The owner's signed approval does not hold: ${problem}. Only the owner can sign it, with backstage workflows approve.`,
          );
      }
      const rawEvidence = readFileSync(scoped(root, evidencePath));
      if (!rawEvidence.toString("utf8").trim().length)
        throw Error("Evidence file is empty");
      const report = local<QualityReport | null>(
        root,
        "quality/report.json",
        null,
      );
      const quality = qualityEvidence(
        t,
        report,
        state ?? (gated ? undefined : worktreeState(root, cfg)),
        ignore,
      );
      if (t.mode === "critical" && quality.status !== "pass")
        throw Error(
          `Critical tasks require a passing quality report recorded after approval and covering the task scope (${quality.reason ?? `latest status: ${quality.status}`}). Run backstage quality run${t.workspace ? ` --workspace ${t.workspace}` : ""} --approve DIGEST, then complete.`,
        );
      const evidenceHash = digest(rawEvidence);
      const qualityRecord = {
        at: report?.at ?? "",
        status: quality.status,
        scope: report?.scope ?? "",
        ...(quality.reason ? { reason: quality.reason } : {}),
      };
      if (args.dryRun)
        return {
          ...t,
          stage: "complete",
          evidence: [...t.evidence, evidencePath],
          evidenceHashes: {
            ...(t.evidenceHashes ?? {}),
            [evidencePath]: evidenceHash,
          },
          qualityStatus: quality.status,
          quality: qualityRecord,
          dryRun: true,
        };
      t.evidence.push(evidencePath);
      t.evidenceHashes = {
        ...(t.evidenceHashes ?? {}),
        [evidencePath]: evidenceHash,
      };
      t.qualityStatus = quality.status;
      t.quality = qualityRecord;
      t.stage = "complete";
    } else throw Error("Unknown task action");
    atomic(root, `.backstage/${path}`, json(t));
    return t;
  }
  return ["status", "resume", "show"].includes(action) || args.dryRun
    ? perform()
    : locked(root, perform);
}
