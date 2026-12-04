import { existsSync, readFileSync, unlinkSync, watch } from "node:fs";
import { createMcpSession, type McpNotification } from "../agents/mcp";
import { settings } from "../core/config";
import { atomic, json, scoped, VERSION } from "../core/io";
import { encodeBcx, type OutputFormat } from "../core/wire";
import { smartContext } from "../intelligence/context";
import { checkContracts } from "../intelligence/contracts";
import {
  analyzeTaintPaths,
  auditConcurrencyAndSafety,
  queryDataflowBetween,
} from "../intelligence/dataflow";
import {
  discoverCommunities,
  impactAnalysis,
  indexDelta,
  queryContracts,
  readIndexSummary,
  rebuildIndex,
  resolveStoreRoot,
  traceSymbol,
} from "../intelligence/graph";
import { reviewChanges } from "../intelligence/review";
import { type ShadowEdit, simulateEdits } from "../intelligence/simulate";
import { search } from "../search/query";
import { withStoreReadOnly } from "../storage/db";

const DAEMON_STATE_REL = ".backstage/daemon.json";

export interface DaemonInfo {
  pid: number;
  host: string;
  port: number;
  url: string;
  root: string;
  startedAt: string;
  watching: boolean;
  version: string;
}

export interface DaemonHandle {
  info: DaemonInfo;
  server: ReturnType<typeof Bun.serve>;
  stop(): Promise<void>;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Read-only check of whether a Backstage local daemon is running for `root`. */
export function readDaemonStatus(root: string): {
  running: boolean;
  info: DaemonInfo | null;
} {
  const path = scoped(root, DAEMON_STATE_REL);
  if (!existsSync(path)) return { running: false, info: null };
  try {
    const info = JSON.parse(readFileSync(path, "utf8")) as DaemonInfo;
    if (typeof info.pid === "number" && isProcessAlive(info.pid)) {
      return { running: true, info };
    }
    return { running: false, info };
  } catch {
    return { running: false, info: null };
  }
}

/** Stops a running local daemon recorded in `.backstage/daemon.json`. */
export function stopDaemon(root: string): {
  stopped: boolean;
  pid?: number;
  message: string;
} {
  const path = scoped(root, DAEMON_STATE_REL);
  const st = readDaemonStatus(root);
  if (!st.info) {
    return { stopped: false, message: "No local daemon is registered." };
  }
  if (!st.running) {
    try {
      unlinkSync(path);
    } catch {}
    return {
      stopped: false,
      pid: st.info.pid,
      message: `Removed stale daemon state for exited PID ${st.info.pid}.`,
    };
  }
  try {
    process.kill(st.info.pid, "SIGTERM");
  } catch {}
  try {
    unlinkSync(path);
  } catch {}
  return {
    stopped: true,
    pid: st.info.pid,
    message: `Sent SIGTERM to Backstage daemon (PID ${st.info.pid}).`,
  };
}

function buildGraphSnapshot(root: string, limit = 120) {
  const { storeRoot } = resolveStoreRoot(root);
  const summary = readIndexSummary(root);
  const communities = discoverCommunities(root).slice(0, 20);
  const contracts = checkContracts(root);

  const graph = withStoreReadOnly(storeRoot, (db) => {
    const hasScores = Boolean(
      db
        .query(
          "SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='symbol_scores'",
        )
        .get(),
    );
    const nodes = (
      hasScores
        ? db
            .query(
              `SELECT s.id, s.name, s.file_path, s.kind, s.complexity,
                      COALESCE(sc.authority, 0) AS authority,
                      COALESCE(sc.hub, 0) AS hub
               FROM symbols s
               LEFT JOIN symbol_scores sc ON sc.symbol_id = s.id
               WHERE s.is_test = 0
               ORDER BY (COALESCE(sc.authority, 0) + COALESCE(sc.hub, 0)) DESC, s.complexity DESC
               LIMIT ?`,
            )
            .all(limit)
        : db
            .query(
              `SELECT id, name, file_path, kind, complexity, 0 AS authority, 0 AS hub
               FROM symbols
               WHERE is_test = 0
               ORDER BY complexity DESC
               LIMIT ?`,
            )
            .all(limit)
    ) as {
      id: string;
      name: string;
      file_path: string;
      kind: string;
      complexity: number;
      authority: number;
      hub: number;
    }[];

    const idSet = new Set(nodes.map((n) => n.id));
    const rawEdges = db
      .query(
        "SELECT src_id, dst_id, kind, tier, confidence FROM edges WHERE dst_id IS NOT NULL LIMIT 4000",
      )
      .all() as {
      src_id: string;
      dst_id: string;
      kind: string;
      tier: string;
      confidence: number;
    }[];
    const edges = rawEdges
      .filter((e) => idSet.has(e.src_id) && idSet.has(e.dst_id))
      .slice(0, 400);
    return { nodes, edges };
  });

  return {
    summary,
    communities,
    contracts: {
      status: contracts.status,
      total: contracts.totalContracts,
      matched: contracts.matchedCount,
      mismatches: contracts.mismatches.length,
    },
    nodes: graph?.nodes ?? [],
    edges: graph?.edges ?? [],
  };
}

function respondFormatted(
  payload: unknown,
  format: OutputFormat,
  status = 200,
): Response {
  if (format === "bcx") {
    return new Response(encodeBcx(payload), {
      status,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "x-backstage-format": "bcx1",
      },
    });
  }
  return Response.json(payload, { status });
}

function renderGraphUiHtml(root: string): string {
  const safeRoot = root
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Backstage Local Graph Explorer</title>
<style>
  :root { color-scheme: dark; --bg: #0f1117; --panel: #161b26; --border: #263044; --text: #e6edf3; --muted: #8b949e; --accent: #58a6ff; --ok: #3fb950; --warn: #d29922; --bad: #f85149; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); display: grid; grid-template-columns: 320px 1fr; height: 100vh; }
  aside { background: var(--panel); border-right: 1px solid var(--border); padding: 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
  main { display: flex; flex-direction: column; height: 100vh; }
  header { padding: 12px 16px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; gap: 12px; background: var(--panel); }
  h1 { font-size: 15px; margin: 0; font-weight: 600; }
  .muted { color: var(--muted); font-size: 12px; }
  input { width: 100%; background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; font-size: 13px; }
  button { background: #1f6feb; color: #fff; border: 0; border-radius: 6px; padding: 7px 12px; font-size: 12px; cursor: pointer; }
  button.secondary { background: #21262d; border: 1px solid var(--border); color: var(--text); }
  .card { background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 10px; font-size: 12px; }
  .stat-row { display: flex; justify-content: space-between; margin: 4px 0; }
  #canvas { flex: 1; width: 100%; background: radial-gradient(circle at center, #141a28, #0b0e14); }
  #results { max-height: 220px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
  .hit { padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; cursor: pointer; background: var(--bg); }
  .hit:hover { border-color: var(--accent); }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 11px; background: #21262d; color: var(--accent); }
  pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-size: 11px; color: var(--muted); }
</style>
</head>
<body>
  <aside>
    <div>
      <h1>Backstage Local</h1>
      <div class="muted">${safeRoot}</div>
    </div>
    <div class="card" id="stats">Loading index summary…</div>
    <div>
      <input id="q" placeholder="Search symbols, concepts, or files…" />
      <div style="display:flex;gap:6px;margin-top:6px;">
        <button id="btnSearch">Hybrid Search</button>
        <button class="secondary" id="btnReview">PR Review</button>
        <button class="secondary" id="btnContracts">Contracts</button>
      </div>
    </div>
    <div id="results"></div>
    <div class="card">
      <div style="font-weight:600;margin-bottom:4px;">Inspector</div>
      <pre id="inspector">Click any node or search hit to inspect callers &amp; blast radius.</pre>
    </div>
  </aside>
  <main>
    <header>
      <span class="muted">Offline Interactive Symbol &amp; Dependency Graph (127.0.0.1 loopback only)</span>
      <span id="liveStatus" class="badge">SSE connecting…</span>
    </header>
    <canvas id="canvas"></canvas>
  </main>
<script>
const statsEl = document.getElementById('stats');
const resultsEl = document.getElementById('results');
const inspectorEl = document.getElementById('inspector');
const liveEl = document.getElementById('liveStatus');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
let graphNodes = [], graphEdges = [];

function resize() {
  canvas.width = canvas.clientWidth * devicePixelRatio;
  canvas.height = canvas.clientHeight * devicePixelRatio;
  draw();
}
window.addEventListener('resize', resize);

function layout(nodes) {
  const cx = canvas.width / 2, cy = canvas.height / 2;
  const r = Math.min(cx, cy) * 0.72;
  return nodes.map((n, i) => {
    const a = (i / Math.max(1, nodes.length)) * Math.PI * 2;
    const ring = 0.45 + 0.55 * (1 - Math.min(1, (n.authority || 0) + (n.hub || 0) * 0.5));
    return { ...n, x: cx + Math.cos(a) * r * ring, y: cy + Math.sin(a) * r * ring };
  });
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const byId = new Map(graphNodes.map(n => [n.id, n]));
  ctx.strokeStyle = 'rgba(88,166,255,0.22)';
  ctx.lineWidth = devicePixelRatio;
  for (const e of graphEdges) {
    const s = byId.get(e.src_id), d = byId.get(e.dst_id);
    if (!s || !d) continue;
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(d.x, d.y); ctx.stroke();
  }
  for (const n of graphNodes) {
    const rad = (4 + Math.min(8, (n.authority || 0) * 10 + (n.hub || 0) * 4)) * devicePixelRatio;
    ctx.fillStyle = n.kind === 'class' ? '#a371f7' : n.kind === 'interface' ? '#3fb950' : '#58a6ff';
    ctx.beginPath(); ctx.arc(n.x, n.y, rad, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c9d1d9';
    ctx.font = (10 * devicePixelRatio) + 'px ui-monospace, monospace';
    ctx.fillText(n.name.slice(0, 22), n.x + rad + 4, n.y + 3 * devicePixelRatio);
  }
}

canvas.addEventListener('click', async (ev) => {
  const rect = canvas.getBoundingClientRect();
  const mx = (ev.clientX - rect.left) * devicePixelRatio;
  const my = (ev.clientY - rect.top) * devicePixelRatio;
  const hit = graphNodes.find(n => Math.hypot(n.x - mx, n.y - my) < 16 * devicePixelRatio);
  if (!hit) return;
  inspectorEl.textContent = 'Loading impact for ' + hit.name + '…';
  const res = await fetch('/v1/impact?symbol=' + encodeURIComponent(hit.name)).then(r => r.json());
  inspectorEl.textContent = JSON.stringify(res, null, 2).slice(0, 2000);
});

async function loadGraph() {
  const data = await fetch('/v1/graph').then(r => r.json());
  statsEl.innerHTML =
    '<div class="stat-row"><span>Files</span><b>' + (data.summary.files || 0) + '</b></div>' +
    '<div class="stat-row"><span>Symbols</span><b>' + (data.summary.symbols || 0) + '</b></div>' +
    '<div class="stat-row"><span>Edges</span><b>' + (data.summary.edges || 0) + '</b></div>' +
    '<div class="stat-row"><span>Contracts</span><b>' + data.contracts.total + ' (' + data.contracts.mismatches + ' issues)</b></div>';
  graphNodes = layout(data.nodes || []);
  graphEdges = data.edges || [];
  draw();
}

document.getElementById('btnSearch').onclick = async () => {
  const q = document.getElementById('q').value.trim();
  if (!q) return;
  const res = await fetch('/v1/search?mode=hybrid&q=' + encodeURIComponent(q)).then(r => r.json());
  resultsEl.innerHTML = '';
  for (const h of (res.hits || []).slice(0, 12)) {
    const el = document.createElement('div');
    el.className = 'hit';
    el.innerHTML = '<b>' + (h.symbol || h.path) + '</b> <span class="badge">' + h.score + '</span><div class="muted">' + h.path + ':' + h.startLine + '</div>';
    el.onclick = () => { inspectorEl.textContent = JSON.stringify(h, null, 2); };
    resultsEl.appendChild(el);
  }
};
document.getElementById('btnReview').onclick = async () => {
  const res = await fetch('/v1/review').then(r => r.json());
  inspectorEl.textContent = JSON.stringify(res, null, 2).slice(0, 2500);
};
document.getElementById('btnContracts').onclick = async () => {
  const res = await fetch('/v1/contracts?check=1').then(r => r.json());
  inspectorEl.textContent = JSON.stringify(res, null, 2).slice(0, 2500);
};

const sse = new EventSource('/v1/events');
sse.onopen = () => { liveEl.textContent = 'SSE live'; };
sse.onmessage = (e) => {
  liveEl.textContent = 'Event: ' + (JSON.parse(e.data).event || 'update');
  loadGraph();
};
sse.onerror = () => { liveEl.textContent = 'SSE reconnecting…'; };

resize();
loadGraph();
</script>
</body>
</html>`;
}

/**
 * Starts the strictly loopback-only (`127.0.0.1`) Backstage local daemon:
 * - Streamable HTTP MCP endpoint (`POST /mcp`, `GET /mcp` SSE)
 * - JSON / BCX1 REST API (`/v1/*`)
 * - Offline interactive Graph Explorer Web UI (`GET /`)
 * - Optional debounced `fs.watch` incremental index refresh + SSE invalidation
 */
export function startLocalDaemon(
  root: string,
  options: {
    host?: string;
    port?: number;
    watch?: boolean;
    persistState?: boolean;
  } = {},
): DaemonHandle {
  const host = options.host ?? "127.0.0.1";
  if (!LOOPBACK_HOSTS.has(host)) {
    throw Error(
      `Refusing to bind Backstage daemon to non-loopback host "${host}". Only 127.0.0.1, localhost, or ::1 are permitted.`,
    );
  }
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const sseClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();

  const broadcastSse = (payload: Record<string, unknown>) => {
    const chunk = encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
    for (const ctrl of sseClients) {
      try {
        ctrl.enqueue(chunk);
      } catch {
        sseClients.delete(ctrl);
      }
    }
  };

  const mcpSession = createMcpSession(root, {
    autoInitialize: false,
    onNotification: (note: McpNotification) => {
      broadcastSse({
        type: "mcp_notification",
        event: note.params.data.event,
        detail: note.params.data.detail,
        at: note.params.data.at,
      });
    },
  });

  // Optional debounced fs.watch for live incremental re-indexing
  let watcher: ReturnType<typeof watch> | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  if (options.watch) {
    try {
      watcher = watch(root, { recursive: true }, (_eventType, filename) => {
        if (!filename) return;
        const rel = filename.replace(/\\/g, "/");
        if (
          rel.startsWith(".git/") ||
          rel.startsWith(".backstage/") ||
          rel.startsWith("node_modules/") ||
          rel.startsWith("dist/")
        ) {
          return;
        }
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          try {
            const cfg = settings(root);
            const stats = rebuildIndex(root, cfg);
            broadcastSse({
              event: "graph_invalidated",
              filesUpdated: stats.filesUpdated,
              merkleRoot: stats.merkleRoot,
              at: new Date().toISOString(),
            });
          } catch {}
        }, 450);
      });
    } catch {
      // Recursive fs.watch may be unsupported on some filesystems; daemon still serves cleanly
    }
  }

  const server = Bun.serve({
    hostname: host,
    port: options.port ?? 0,
    fetch: async (req) => {
      const url = new URL(req.url);
      const format = (
        url.searchParams.get("format") === "bcx" ? "bcx" : "json"
      ) as OutputFormat;

      if (url.pathname === "/" && req.method === "GET") {
        return new Response(renderGraphUiHtml(root), {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }

      // Streamable HTTP MCP transport
      if (url.pathname === "/mcp") {
        if (req.method === "POST") {
          try {
            const body = (await req.json()) as Record<string, unknown>;
            const resp = await mcpSession.handleMessage(body);
            if (!resp) return new Response(null, { status: 202 });
            return Response.json(resp);
          } catch {
            return Response.json(
              {
                jsonrpc: "2.0",
                id: null,
                error: { code: -32700, message: "Parse error" },
              },
              { status: 400 },
            );
          }
        }
        if (req.method === "GET") {
          return createSseResponse(sseClients, encoder);
        }
        return new Response("Method Not Allowed", { status: 405 });
      }

      if (url.pathname === "/v1/events" && req.method === "GET") {
        return createSseResponse(sseClients, encoder);
      }

      const cfg = settings(root);

      if (url.pathname === "/v1/health" && req.method === "GET") {
        const delta = indexDelta(root, cfg);
        return respondFormatted(
          {
            status: "ok",
            version: VERSION,
            pid: process.pid,
            root,
            startedAt,
            uptimeMs: Date.now() - startedMs,
            watching: Boolean(watcher),
            index: readIndexSummary(root),
            freshness: delta.status,
          },
          format,
        );
      }

      if (url.pathname === "/v1/graph" && req.method === "GET") {
        const lim = Number(url.searchParams.get("limit") ?? 120);
        return respondFormatted(
          buildGraphSnapshot(root, Number.isFinite(lim) ? lim : 120),
          format,
        );
      }

      if (url.pathname === "/v1/search" && req.method === "GET") {
        const q = url.searchParams.get("q") ?? "";
        if (!q) return Response.json({ error: "Missing q" }, { status: 400 });
        const mode = url.searchParams.get("mode") ?? "hybrid";
        const limit = Number(url.searchParams.get("limit") ?? 20);
        const path = url.searchParams.get("path") ?? undefined;
        return respondFormatted(
          search(root, cfg, q, mode, Number.isFinite(limit) ? limit : 20, path),
          format,
        );
      }

      if (url.pathname === "/v1/context" && req.method === "GET") {
        const q = url.searchParams.get("q") ?? "";
        if (!q) return Response.json({ error: "Missing q" }, { status: 400 });
        const maxTokens = Number(url.searchParams.get("max_tokens") ?? 2400);
        return respondFormatted(
          smartContext(root, q, {
            tokenBudget: Number.isFinite(maxTokens) ? maxTokens : 2400,
          }),
          format,
        );
      }

      if (url.pathname === "/v1/trace" && req.method === "GET") {
        const sym = url.searchParams.get("symbol") ?? "";
        if (!sym)
          return Response.json({ error: "Missing symbol" }, { status: 400 });
        return respondFormatted(traceSymbol(root, sym), format);
      }

      if (url.pathname === "/v1/impact" && req.method === "GET") {
        const sym = url.searchParams.get("symbol") ?? "";
        if (!sym)
          return Response.json({ error: "Missing symbol" }, { status: 400 });
        return respondFormatted(impactAnalysis(root, sym), format);
      }

      if (url.pathname === "/v1/flow" && req.method === "GET") {
        const from = url.searchParams.get("from") ?? "";
        const to = url.searchParams.get("to") ?? "";
        if (!from || !to) {
          return Response.json(
            { error: "Missing from or to parameter" },
            { status: 400 },
          );
        }
        return respondFormatted(queryDataflowBetween(root, from, to), format);
      }

      if (url.pathname === "/v1/taint" && req.method === "GET") {
        const file = url.searchParams.get("path") ?? undefined;
        return respondFormatted(analyzeTaintPaths(root, { file }), format);
      }

      if (url.pathname === "/v1/concurrency" && req.method === "GET") {
        const file = url.searchParams.get("path") ?? undefined;
        return respondFormatted(
          auditConcurrencyAndSafety(root, { file }),
          format,
        );
      }

      if (url.pathname === "/v1/contracts" && req.method === "GET") {
        const check = url.searchParams.get("check") === "1";
        return respondFormatted(
          check ? checkContracts(root) : queryContracts(root),
          format,
        );
      }

      if (url.pathname === "/v1/review" && req.method === "GET") {
        const baseRef = url.searchParams.get("base") ?? undefined;
        return respondFormatted(reviewChanges(root, { baseRef, cfg }), format);
      }

      if (url.pathname === "/v1/simulate" && req.method === "POST") {
        try {
          const body = (await req.json()) as { edits?: ShadowEdit[] };
          if (!Array.isArray(body?.edits) || body.edits.length === 0) {
            return Response.json(
              { error: "edits array is required" },
              { status: 400 },
            );
          }
          return respondFormatted(simulateEdits(root, body.edits, cfg), format);
        } catch (err) {
          return Response.json(
            { error: err instanceof Error ? err.message : String(err) },
            { status: 400 },
          );
        }
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    },
  });

  const info: DaemonInfo = {
    pid: process.pid,
    host,
    port: server.port ?? options.port ?? 0,
    url: `http://${host}:${server.port}`,
    root,
    startedAt,
    watching: Boolean(watcher),
    version: VERSION,
  };

  if (options.persistState !== false) {
    atomic(root, DAEMON_STATE_REL, json(info));
  }

  return {
    info,
    server,
    async stop() {
      if (debounceTimer) clearTimeout(debounceTimer);
      try {
        watcher?.close();
      } catch {}
      for (const ctrl of sseClients) {
        try {
          ctrl.close();
        } catch {}
      }
      sseClients.clear();
      server.stop(true);
      if (options.persistState !== false) {
        const statePath = scoped(root, DAEMON_STATE_REL);
        try {
          if (existsSync(statePath)) unlinkSync(statePath);
        } catch {}
      }
    },
  };
}

function createSseResponse(
  clients: Set<ReadableStreamDefaultController<Uint8Array>>,
  encoder: TextEncoder,
): Response {
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      controllerRef = ctrl;
      clients.add(ctrl);
      ctrl.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ event: "connected", at: new Date().toISOString() })}\n\n`,
        ),
      );
    },
    cancel() {
      if (controllerRef) clients.delete(controllerRef);
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}
