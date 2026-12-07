/**
 * Static Studio assets, served from memory. The HTML carries only the per-process
 * token (hex) in a meta tag; every data value is rendered by studio.js through
 * text nodes, never innerHTML. No inline script or style (CSP: 'self' only).
 */

export const TABS = [
  ["overview", "Overview"],
  ["workflow", "Workflow"],
  ["agents", "Agents & Skills"],
  ["simulation", "Simulation"],
  ["security", "Security"],
  ["memory", "Memory & Analytics"],
] as const;

export function studioHtml(token: string): string {
  if (!/^[0-9a-f]{64}$/.test(token)) throw Error("Invalid studio token");
  const tabs = TABS.map(
    ([id, label], i) =>
      `<button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${label.replace("&", "&amp;")}</button>`,
  ).join("\n        ");
  const panels = TABS.map(
    ([id], i) =>
      `<section role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}" tabindex="0"${i === 0 ? "" : " hidden"}></section>`,
  ).join("\n    ");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="backstage-studio-token" content="${token}">
  <title>Backstage Studio (read-only pilot)</title>
  <link rel="stylesheet" href="/studio.css">
  <script src="/studio.js" defer></script>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="top">
    <div>
      <h1>Backstage Studio</h1>
      <p class="pilot" role="note"><strong>Read-only pilot.</strong> Approvals are given only in the terminal.</p>
    </div>
    <button type="button" id="refresh" class="secondary">Refresh</button>
  </header>
  <nav aria-label="Studio modules">
    <div role="tablist" aria-label="Studio modules" id="tabs">
        ${tabs}
    </div>
  </nav>
  <main id="main" tabindex="-1">
    ${panels}
  </main>
  <p id="status" class="sr-only" role="status" aria-live="polite"></p>
  <noscript><p class="pilot">The studio needs JavaScript. The Backstage CLI remains fully usable without it.</p></noscript>
</body>
</html>
`;
}

export const STUDIO_CSS = `:root {
  color-scheme: light dark;
  --bg: #f7f8fa; --panel: #ffffff; --border: #d0d7de; --text: #1f2328; --muted: #57606a;
  --accent: #0b5cad; --focus: #0b5cad;
  --ok-bg: #dafbe1; --ok: #116329; --warn-bg: #fff1c2; --warn: #7a4d00;
  --bad-bg: #ffebe9; --bad: #a40e26; --idle-bg: #eaeef2; --idle: #424a53;
  --synthetic-bg: #f3e8ff; --synthetic: #5b2a86;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117; --panel: #161b22; --border: #30363d; --text: #e6edf3; --muted: #9ea7b3;
    --accent: #6cb6ff; --focus: #6cb6ff;
    --ok-bg: #12361f; --ok: #7ee2a8; --warn-bg: #3a2a05; --warn: #f2cc60;
    --bad-bg: #42131a; --bad: #ffa198; --idle-bg: #21262d; --idle: #c9d1d9;
    --synthetic-bg: #2e1a47; --synthetic: #d2a8ff;
  }
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); }
.skip { position: absolute; left: -9999px; top: 8px; background: var(--panel); color: var(--text); padding: 8px 12px; border: 2px solid var(--focus); border-radius: 6px; z-index: 10; }
.skip:focus { left: 8px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.top { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 16px 24px; background: var(--panel); border-bottom: 1px solid var(--border); flex-wrap: wrap; }
h1 { font-size: 1.25rem; margin: 0; }
h2 { font-size: 1.1rem; margin: 0 0 8px; }
h3 { font-size: 1rem; margin: 16px 0 8px; }
.pilot { margin: 4px 0 0; padding: 4px 10px; display: inline-block; border-radius: 6px; background: var(--warn-bg); color: var(--warn); font-size: 0.9rem; }
nav { background: var(--panel); border-bottom: 1px solid var(--border); padding: 0 16px; overflow-x: auto; }
[role="tablist"] { display: flex; gap: 4px; }
[role="tab"] { appearance: none; background: none; border: 0; border-bottom: 3px solid transparent; color: var(--muted); padding: 12px 14px; font: inherit; cursor: pointer; white-space: nowrap; }
[role="tab"][aria-selected="true"] { color: var(--text); border-bottom-color: var(--accent); font-weight: 600; }
[role="tab"]:hover { color: var(--text); }
main { padding: 24px; max-width: 1200px; margin: 0 auto; }
[role="tabpanel"] { outline-offset: 4px; }
:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
button { font: inherit; border-radius: 6px; padding: 6px 12px; cursor: pointer; border: 1px solid var(--border); background: var(--panel); color: var(--text); }
button:hover { border-color: var(--accent); }
button[aria-pressed="true"] { border-color: var(--accent); font-weight: 600; }
.card { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 16px; margin-bottom: 16px; }
.grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
.stat { font-size: 1.75rem; font-weight: 600; margin: 0; }
.muted { color: var(--muted); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85rem; overflow-wrap: anywhere; }
table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
caption { text-align: left; font-weight: 600; padding: 4px 0 8px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); vertical-align: top; overflow-wrap: anywhere; }
th { color: var(--muted); font-weight: 600; }
.table-wrap { overflow-x: auto; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
dt { color: var(--muted); }
dd { margin: 0; overflow-wrap: anywhere; }
ul.plain { margin: 0; padding-left: 20px; }
.badge { display: inline-block; white-space: nowrap; padding: 1px 8px; border-radius: 999px; font-size: 0.8rem; font-weight: 600; background: var(--idle-bg); color: var(--idle); }
.badge.ok { background: var(--ok-bg); color: var(--ok); }
.badge.warn { background: var(--warn-bg); color: var(--warn); }
.badge.bad { background: var(--bad-bg); color: var(--bad); }
.badge.synthetic { background: var(--synthetic-bg); color: var(--synthetic); }
.banner { padding: 10px 14px; border-radius: 8px; margin-bottom: 16px; font-weight: 600; }
.banner.synthetic { background: var(--synthetic-bg); color: var(--synthetic); }
.banner.info { background: var(--idle-bg); color: var(--idle); }
.error { background: var(--bad-bg); color: var(--bad); padding: 10px 14px; border-radius: 8px; }
.meta { font-size: 0.85rem; color: var(--muted); border-top: 1px solid var(--border); margin-top: 16px; padding-top: 8px; }
.meta ul { margin: 4px 0 0; padding-left: 20px; }
.run-list { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
details > summary { cursor: pointer; }
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
@media (max-width: 600px) {
  main { padding: 12px; }
  .top { padding: 12px; }
}
`;

export const STUDIO_JS = `(() => {
  "use strict";
  const meta = document.querySelector('meta[name="backstage-studio-token"]');
  const token = meta ? meta.getAttribute("content") || "" : "";
  const statusEl = document.getElementById("status");
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const loaded = new Set();
  const SAFE_ATTR = /^(class|id|role|type|tabindex|scope|colspan|aria-[a-z]+|data-[a-z-]+)$/;

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (!SAFE_ATTR.test(k)) continue;
      el.setAttribute(k, String(v));
    }
    append(el, children);
    return el;
  }
  function append(el, children) {
    for (const c of children) {
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) append(el, c);
      else if (c instanceof Node) el.appendChild(c);
      else el.appendChild(document.createTextNode(String(c)));
    }
  }
  function announce(text) { statusEl.textContent = text; }

  async function api(path) {
    const res = await fetch(path, {
      headers: { "x-backstage-studio": token },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
    let body = {};
    try { body = await res.json(); } catch (_) { body = {}; }
    if (!res.ok) throw new Error(body.error || "HTTP " + res.status);
    return body;
  }

  const STATE_CLASS = {
    verified: "ok", completed_with_limitations: "warn", running: "warn",
    awaiting_input: "warn", awaiting_approval: "warn", active: "warn",
    blocked: "bad", failed: "bad", critical: "bad", high: "bad",
    medium: "warn", hypothetical: "synthetic",
  };
  function badge(value) {
    const v = String(value == null ? "unknown" : value);
    return h("span", { class: "badge " + (STATE_CLASS[v] || "") }, v.replace(/_/g, " "));
  }
  function table(caption, columns, rows, empty) {
    if (!rows.length) return h("p", { class: "muted" }, empty || "Nothing recorded.");
    return h("div", { class: "table-wrap" },
      h("table", {},
        h("caption", {}, caption),
        h("thead", {}, h("tr", {}, columns.map((c) => h("th", { scope: "col" }, c[0])))),
        h("tbody", {}, rows.map((r) => h("tr", {}, columns.map((c) => h("td", {}, c[1](r))))))));
  }
  function counts(caption, map, label) {
    const rows = Object.entries(map || {}).map(([k, n]) => ({ k, n }));
    return table(caption, [[label, (r) => badge(r.k)], ["Count", (r) => r.n]], rows);
  }
  function dl(pairs) {
    return h("dl", {}, pairs.filter((p) => p[1] !== undefined).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v == null || v === "" ? "—" : v)]));
  }
  function card(title, ...children) {
    return h("div", { class: "card" }, title ? h("h2", {}, title) : null, children);
  }
  function metaFor(...payloads) {
    const lim = new Set();
    const src = [];
    for (const p of payloads) {
      if (!p) continue;
      if (p.provenance) src.push(p.provenance.source + " (" + p.provenance.kind + ", " + p.provenance.generatedAt + ")");
      for (const l of p.limitations || []) lim.add(l);
    }
    return h("div", { class: "meta" },
      h("p", {}, h("strong", {}, "Provenance: "), src.join("; ")),
      h("p", {}, h("strong", {}, "Limitations:")),
      h("ul", {}, Array.from(lim).map((l) => h("li", {}, l))));
  }
  const short = (s, n) => { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

  const loaders = {
    async overview(panel) {
      const o = await api("/api/overview");
      panel.replaceChildren(
        h("h2", { class: "sr-only" }, "Overview"),
        card("Workspace", dl([["Name", o.workspace.name], ["Root", h("span", { class: "mono" }, o.workspace.root)]])),
        h("div", { class: "grid" },
          card("Runs", h("p", { class: "stat" }, o.runs.total), counts("Runs by status", o.runs.byStatus, "Status")),
          card("Tasks", h("p", { class: "stat" }, o.tasks.total), counts("Tasks by stage", o.tasks.byStage, "Stage"))),
        card("Active and blocked runs", table("Active and blocked runs", [
          ["Run", (r) => h("span", { class: "mono" }, r.id)], ["Status", (r) => badge(r.status)],
          ["Request", (r) => r.request], ["Engines", (r) => (r.engines || []).join(", ") || "backstage-task"], ["Profile", (r) => r.profile],
        ], o.runs.active, "No active or blocked runs.")),
        card("Recent tasks", table("Recent tasks", [
          ["Task", (t) => h("span", { class: "mono" }, t.id)], ["Workflow", (t) => t.workflow], ["Mode", (t) => t.mode],
          ["Stage", (t) => badge(t.stage)], ["Scope", (t) => t.scope],
        ], o.tasks.recent, "No tasks recorded.")),
        metaFor(o));
    },

    async workflow(panel) {
      const list = await api("/api/runs");
      const detail = h("div", { id: "run-detail", "aria-live": "polite" });
      const buttons = list.runs.map((r) => {
        const b = h("button", { type: "button", "aria-pressed": "false", "data-run": r.id }, r.id + " · " + r.status);
        b.addEventListener("click", () => {
          for (const x of buttons) x.setAttribute("aria-pressed", String(x === b));
          showRun(r.id, detail);
        });
        return b;
      });
      panel.replaceChildren(
        h("h2", {}, "Workflow runs"),
        buttons.length ? h("div", { class: "run-list", role: "group", "aria-label": "Runs" }, buttons)
          : h("p", { class: "muted" }, "No workflow runs recorded for this project."),
        detail, metaFor(list));
      if (buttons.length) buttons[0].click();
    },

    async agents(panel) {
      const [eng, reg] = await Promise.all([api("/api/engines"), api("/api/registry")]);
      panel.replaceChildren(
        h("div", { class: "banner info", role: "note" },
          "Client capability matrix, install and activation evidence are not shown in this pilot. Run ",
          h("code", {}, "backstage agents doctor"), " in the terminal."),
        card("Declared engines (bundled registry, not activation evidence)", table("Declared engines", [
          ["Engine", (e) => e.title], ["Id", (e) => h("span", { class: "mono" }, e.id)], ["Priority", (e) => e.priority],
          ["Status", (e) => e.status], ["Approval", (e) => e.approval || "—"], ["Simulation", (e) => e.simulation],
          ["Required skills", (e) => (e.skills || []).join(", ") || "—"],
        ], eng.engines)),
        card("Pinned sources", table("Pinned registry sources", [
          ["Id", (s) => h("span", { class: "mono" }, s.id)], ["Kind", (s) => s.kind || "—"],
          ["License", (s) => s.license || "—"], ["Revision", (s) => h("span", { class: "mono" }, s.revision || "—")],
        ], reg.sources)),
        metaFor(eng, reg));
    },

    async simulation(panel) {
      const s = await api("/api/simulation");
      panel.replaceChildren(
        h("div", { class: "banner synthetic", role: "note" }, "Synthetic hypotheses — not evidence"),
        card("Simulation runs", table("Simulation runs (hypothetical)", [
          ["Label", (i) => badge(i.label)], ["Id", (i) => h("span", { class: "mono" }, i.id)], ["Title", (i) => i.title || "—"],
          ["Status", (i) => i.status || "—"], ["Provider", (i) => i.provider || "—"], ["Created", (i) => i.createdAt || "—"],
        ], s.items, s.present ? "No readable simulation runs." : "No simulation runs recorded for this project."),
          h("p", { class: "muted" }, "Simulation is " + (s.enabled ? "available (never auto-run)" : "disabled") + " in this project's configuration.")),
        metaFor(s));
    },

    async security(panel) {
      const s = await api("/api/security");
      panel.replaceChildren(
        card("Security findings by severity",
          s.present ? h("p", {}, "Total findings: ", h("strong", {}, s.total), s.scannedAt ? " · recorded " + s.scannedAt : "")
            : h("p", { class: "muted" }, "No security findings file recorded. Run the security scan from the terminal."),
          counts("Findings by severity", s.bySeverity, "Severity")),
        metaFor(s));
    },

    async memory(panel) {
      const [m, sv] = await Promise.all([api("/api/memory"), api("/api/savings")]);
      const sum = sv.summary;
      const buckets = sum ? [["Today", sum.today], ["Last 7 days", sum.last7Days], ["All time", sum.allTime]].map(([k, b]) => ({ k, b })) : [];
      panel.replaceChildren(
        h("div", { class: "grid" },
          card("Project memory", h("p", { class: "stat" }, m.total), counts("Memories by kind", m.byKind, "Kind")),
          card("Token savings (estimate)", table("Token savings", [
            ["Window", (r) => r.k], ["Calls", (r) => r.b.calls], ["Tokens saved", (r) => r.b.tokensSaved], ["Saved %", (r) => r.b.savedPercent + "%"],
          ], buckets, "No savings recorded."))),
        card("Memory titles", table("Memory titles", [
          ["Kind", (i) => badge(i.kind)], ["Title", (i) => i.title], ["Source", (i) => i.source], ["Stale", (i) => (i.stale ? "yes" : "no")],
        ], m.items, "No memories recorded.")),
        sum ? h("p", { class: "muted" }, sum.methodology) : null,
        metaFor(m, sv));
    },
  };

  async function showRun(id, target) {
    target.replaceChildren(h("p", { class: "muted" }, "Loading " + id + "…"));
    try {
      const [r, f] = await Promise.all([api("/api/runs/" + encodeURIComponent(id)), api("/api/runs/" + encodeURIComponent(id) + "/findings")]);
      const nodes = new Map(r.plan.nodes.map((n) => [n.id, n]));
      const a = r.approval;
      target.replaceChildren(
        card("Run " + r.id, dl([
          ["Status", badge(r.status)], ["Request", r.route.request],
          ["Engines", (r.route.engines || []).join(", ") || "backstage-task"], ["Profile", r.route.profile],
          ["Risk", r.route.risk.level + (r.route.risk.flags.length ? " (" + r.route.risk.flags.join(", ") + ")" : "")],
          ["Confidence", String(r.route.confidence)], ["Base revision", h("span", { class: "mono" }, r.baseRevision || "—")],
          ["Linked task", r.linkedTask || "—"],
        ])),
        card("Approval",
          a ? dl([["Actor", a.actor], ["Scope", a.scope], ["Artifact", h("span", { class: "mono" }, a.artifactHash)],
            ["Expires", a.expiresAt + (a.expired ? " (expired)" : "")], ["Policy", a.policyVersion], ["Task", a.taskId || "—"]])
            : h("p", { class: "muted" }, "No approval recorded."),
          h("p", { class: "muted" }, "Approvals are given only in the terminal; this view cannot approve.")),
        card("Stages (plan order)", table("Stages", [
          ["Stage", (s) => h("span", { class: "mono" }, s.id)],
          ["Phase / kind", (s) => { const n = nodes.get(s.id) || {}; return (n.phase || "") + " / " + (n.kind || "") + (n.mutates ? " · mutates" : ""); }],
          ["Depends on", (s) => ((nodes.get(s.id) || {}).dependsOn || []).join(", ") || "—"],
          ["State", (s) => badge(s.state)],
          ["Reason", (s) => { const n = nodes.get(s.id) || {}; return s.reason || (n.skipped ? n.skipped.rule + ": " + n.skipped.reason : "") || "—"; }],
          ["Artifacts", (s) => s.artifacts.map((x) => x.path + (x.synthetic ? " (synthetic)" : "")).join(", ") || "—"],
        ], r.stages)),
        card("Reviewer findings",
          h("p", {}, "Total: ", h("strong", {}, f.counts.total)),
          f.counts.total ? counts("Findings by severity", f.counts.bySeverity, "Severity") : null,
          table("Findings", [
            ["Severity", (x) => badge(x.severity)], ["Status", (x) => badge(x.status)], ["Location", (x) => x.location || "—"],
            ["Recommendation", (x) => short(x.recommendation, 240)], ["Reviewer", (x) => (x.reviewer.profile || "") + " · " + (x.reviewer.independence || "")],
          ], f.findings, "No reviewer findings recorded.")),
        card("Events", h("details", {}, h("summary", {}, r.events.length + " recent events"),
          table("Events", [["At", (e) => e.at], ["Type", (e) => e.type], ["Stage", (e) => e.stage || "—"], ["Detail", (e) => e.detail || "—"]], r.events))),
        metaFor(r, f));
      announce("Loaded " + r.id);
    } catch (err) {
      target.replaceChildren(h("p", { class: "error", role: "alert" }, "Could not load run: " + err.message));
    }
  }

  async function load(id, force) {
    const panel = document.getElementById("panel-" + id);
    if (!panel || (loaded.has(id) && !force)) return;
    loaded.add(id);
    panel.setAttribute("aria-busy", "true");
    panel.replaceChildren(h("p", { class: "muted" }, "Loading…"));
    try {
      await loaders[id](panel);
      announce("Loaded " + document.getElementById("tab-" + id).textContent);
    } catch (err) {
      loaded.delete(id);
      panel.replaceChildren(h("p", { class: "error", role: "alert" }, "Could not load: " + err.message));
    } finally {
      panel.removeAttribute("aria-busy");
    }
  }

  function select(tab, focus) {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    }
    if (focus) tab.focus();
    load(tab.id.replace(/^tab-/, ""), false);
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(tab, false));
    tab.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
      else if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === "Home") next = tabs[0];
      else if (e.key === "End") next = tabs[tabs.length - 1];
      if (next) { e.preventDefault(); select(next, true); }
    });
  });
  document.getElementById("refresh").addEventListener("click", () => {
    const current = tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0];
    load(current.id.replace(/^tab-/, ""), true);
  });
  select(tabs[0], false);
})();
`;
