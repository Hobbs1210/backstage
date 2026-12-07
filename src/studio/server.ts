import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename } from "node:path";
import type { Config } from "../core/config";
import {
  atomic,
  json,
  local,
  processAlive,
  read,
  scoped,
  VERSION,
} from "../core/io";
import { listMemories } from "../memory/store";
import { listEngines } from "../orchestration/engines";
import { loadLedger } from "../orchestration/review";
import { listRuns, loadRun, type RunRecord } from "../orchestration/run";
import { catalog } from "../registry/catalog";
import { readSavingsSummary } from "../savings/ledger";
import { listTasks } from "../workflows/tasks";
import { STUDIO_CSS, STUDIO_JS, studioHtml } from "./page";

/**
 * Backstage Studio (P1 design pilot): one optional, read-only local web app.
 *
 * - Binds loopback only and validates the Host header (DNS-rebinding defence).
 * - Accepts GET only; there are no mutations. Approvals stay in the terminal.
 * - Rejects foreign Origin and cross-site fetch metadata.
 * - API calls need a random per-process token that the page reads from its own HTML.
 * - Strict CSP: no inline script or style; all data is rendered via textContent.
 */

const STATE_REL = ".backstage/studio.json";
const SERVICE = "backstage-studio";
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const TOKEN_HEADER = "x-backstage-studio";
const RUN_PATH = /^\/api\/runs\/(run-[0-9a-f]{8})(\/findings)?$/;
const JSON_CAP = 4_000_000;
const LIST_CAP = 200;

export const STUDIO_LIMITATIONS = [
  "Read-only pilot: the studio never writes project files or workflow state (only its own .backstage/studio.json).",
  "Approvals are given only in the terminal (backstage workflows approve).",
  "Shows local .backstage state as recorded; it does not re-validate runs or approvals.",
];

export const STUDIO_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const BASE_HEADERS: Record<string, string> = {
  "content-security-policy": STUDIO_CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

export type StudioInfo = {
  service: typeof SERVICE;
  pid: number;
  host: string;
  bind: string;
  port: number;
  url: string;
  root: string;
  startedAt: string;
  /** Non-secret instance id, echoed by /api/health so `stop` can verify the process. */
  instance: string;
  version: string;
};

export type StudioHandle = {
  url: string;
  port: number;
  info: StudioInfo;
  stop(): void;
};

export type StudioOptions = {
  port?: number;
  host?: string;
  /** Record `.backstage/studio.json` for `backstage studio status|stop` (default true). */
  persistState?: boolean;
};

function respond(
  body: string,
  status: number,
  type: string,
  extra: Record<string, string> = {},
) {
  return new Response(body, {
    status,
    headers: { ...BASE_HEADERS, "content-type": type, ...extra },
  });
}

const jsonResponse = (payload: unknown, status = 200) =>
  respond(JSON.stringify(payload), status, "application/json; charset=utf-8");

const errorResponse = (status: number, error: string) =>
  jsonResponse({ error, limitations: STUDIO_LIMITATIONS }, status);

function provenance(source: string, kind = "local-state") {
  return {
    source,
    kind,
    generatedAt: new Date().toISOString(),
    readOnly: true,
    tool: `backstage ${VERSION}`,
  };
}

function payload(
  source: string,
  data: Record<string, unknown>,
  limitations: string[] = [],
  kind?: string,
) {
  return {
    ...data,
    provenance: provenance(source, kind),
    limitations: [...STUDIO_LIMITATIONS, ...limitations],
  };
}

function countBy<T>(items: T[], key: (item: T) => string | undefined) {
  const out: Record<string, number> = {};
  for (const item of items) {
    const k = key(item) ?? "unknown";
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

/** Reads a private JSON file defensively: scoped (no symlinks/traversal), size-capped, parse-guarded. */
function readJson(root: string, rel: string): unknown {
  try {
    const path = scoped(root, rel);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > JSON_CAP) return undefined;
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

const str = (v: unknown, max = 200) =>
  typeof v === "string" ? v.slice(0, max) : undefined;
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const obj = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

function overview(root: string) {
  const runs = listRuns(root) as NonNullable<
    ReturnType<typeof listRuns>[number]
  >[];
  let tasks: ReturnType<typeof listTasks> = [];
  let taskError: string | undefined;
  try {
    tasks = listTasks(root);
  } catch (error) {
    taskError = error instanceof Error ? error.message : String(error);
  }
  return payload(
    ".backstage/runs/*.json, .backstage/tasks/*.json",
    {
      workspace: { name: basename(root), root },
      runs: {
        total: runs.length,
        byStatus: countBy(runs, (r) => r.status),
        active: runs
          .filter((r) => r.status === "active" || r.status === "blocked")
          .slice(0, 10),
      },
      tasks: {
        total: tasks.length,
        byStage: countBy(tasks, (t) => t.stage),
        recent: tasks.slice(0, 10).map((t) => ({
          id: t.id.slice(0, 8),
          workflow: t.workflow,
          mode: t.mode,
          stage: t.stage,
          scope: t.scope.slice(0, 120),
          created: t.created,
        })),
      },
    },
    taskError ? [`Tasks unavailable: ${taskError}`] : [],
  );
}

function runDetail(r: RunRecord) {
  const order = r.plan.nodes.map((n) => n.id);
  return {
    id: r.id,
    status: r.status,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    baseRevision: r.baseRevision?.slice(0, 12) ?? "",
    linkedTask: r.linkedTask?.slice(0, 8) ?? null,
    route: {
      request: r.route.request,
      engines: r.route.engines,
      profile: r.route.profile,
      confidence: r.route.confidence,
      risk: { level: r.route.risk.level, flags: r.route.risk.flags },
      explanation: r.route.explanation,
      requiredSkills: r.route.requiredSkills,
      gates: r.route.gates,
      simulation: r.route.simulation,
      research: r.route.research,
      executionAllowed: r.route.executionAllowed,
    },
    plan: {
      valid: r.plan.valid,
      nodes: r.plan.nodes.map((n) => ({
        id: n.id,
        phase: n.phase,
        kind: n.kind,
        action: n.action,
        engine: n.engine ?? null,
        dependsOn: n.dependsOn,
        mutates: n.mutates,
        failurePolicy: n.failurePolicy,
        skipped: n.skipped ?? null,
      })),
    },
    stages: order
      .filter((id) => r.stages[id])
      .map((id) => {
        const s = r.stages[id];
        return {
          id,
          state: s.state,
          attempts: s.attempts,
          updatedAt: s.updatedAt,
          reason: s.reason ?? null,
          note: s.note ?? null,
          commit: s.commit ?? null,
          artifacts: s.artifacts.map((a) => ({
            path: a.path,
            contentHash: a.contentHash.slice(0, 12),
            verification: a.verification,
            synthetic: a.synthetic === true,
          })),
          evidence: s.evidence.map((e) => ({
            path: e.path,
            sha256: e.sha256.slice(0, 12),
            at: e.at,
          })),
        };
      }),
    approval: r.approval
      ? {
          actor: r.approval.actor,
          scope: r.approval.scope,
          artifactHash: r.approval.artifactHash.slice(0, 12),
          baseRevision: r.approval.baseRevision.slice(0, 12),
          policyVersion: r.approval.policyVersion,
          expiresAt: r.approval.expiresAt,
          expired: Date.parse(r.approval.expiresAt) <= Date.now(),
          taskId: r.approval.taskId?.slice(0, 8) ?? null,
          invalidateWhen: r.approval.invalidateWhen,
        }
      : null,
    events: r.events.slice(-100),
  };
}

function findings(root: string, id: string) {
  const ledger = loadLedger(root, id);
  const list = Array.isArray(ledger.findings) ? ledger.findings : [];
  return payload(
    `.backstage/runs/${id}.findings.json`,
    {
      runId: id,
      counts: {
        total: list.length,
        bySeverity: countBy(list, (f) => f.severity),
        byStatus: countBy(list, (f) => f.status),
      },
      findings: list.slice(0, LIST_CAP).map((f) => ({
        id: f.id,
        severity: f.severity,
        confidence: f.confidence,
        status: f.status,
        location: f.location ?? null,
        requirement: f.requirement ?? null,
        recommendation: f.recommendation,
        round: f.round,
        source: f.source ?? "review",
        reviewer: {
          profile: f.reviewer?.profile,
          provider: f.reviewer?.provider,
          independence: f.reviewer?.independence,
        },
      })),
      rounds: Object.fromEntries(
        Object.entries(ledger.rounds ?? {}).map(([stage, rounds]) => [
          stage,
          rounds.map((x) => ({
            round: x.round,
            newFindings: x.newFindings,
            independence: x.reviewer?.independence,
            at: x.at,
          })),
        ]),
      ),
    },
    [
      "Independence is shown as recorded; it is claimed only when isolation was observed.",
    ],
  );
}

function registry() {
  return payload(
    "registry/sources.json (bundled with this Backstage version)",
    {
      sources: catalog.map((s) => {
        const e = s as unknown as Record<string, unknown>;
        return {
          id: s.id,
          name: str(e.name) ?? s.id,
          kind: str(e.kind) ?? null,
          license: str(e.license) ?? null,
          revision: str(e.revision)?.slice(0, 12) ?? null,
        };
      }),
    },
    [
      "Pinned registry entries only; install and activation evidence comes from backstage agents doctor.",
    ],
    "bundled-registry",
  );
}

function simulationItem(id: string, raw: unknown) {
  const o = obj(raw) ?? {};
  const scenarios = Array.isArray(o.scenarios) ? o.scenarios.length : undefined;
  return {
    id: id.slice(0, 80),
    label: "hypothetical" as const,
    synthetic: true,
    title:
      str(o.title) ?? str(o.question) ?? str(o.scenario) ?? str(o.decision),
    status: str(o.status, 40),
    provider: str(o.provider, 80),
    createdAt: str(o.createdAt, 40) ?? str(o.startedAt, 40),
    rounds: num(o.rounds),
    agents: num(o.agents),
    scenarios: scenarios ?? num(o.scenarioCount),
  };
}

function simulation(root: string, cfg: Config) {
  const rel = ".backstage/simulation";
  const items: ReturnType<typeof simulationItem>[] = [];
  let present = false;
  try {
    const dir = scoped(root, rel);
    if (existsSync(dir) && lstatSync(dir).isDirectory()) {
      present = true;
      const entries = readdirSync(dir, { withFileTypes: true })
        .filter((e) => /^[A-Za-z0-9._-]+$/.test(e.name))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, LIST_CAP);
      for (const e of entries) {
        if (e.isFile() && e.name.endsWith(".json")) {
          const raw = readJson(root, `${rel}/${e.name}`);
          if (raw !== undefined)
            items.push(simulationItem(e.name.replace(/\.json$/, ""), raw));
        } else if (e.isDirectory()) {
          for (const f of [
            "simulation-run.json",
            "simulation-report.json",
            "run.json",
            "summary.json",
            "report.json",
          ]) {
            const raw = readJson(root, `${rel}/${e.name}/${f}`);
            if (raw !== undefined) {
              items.push(simulationItem(e.name, raw));
              break;
            }
          }
        }
      }
    }
  } catch {
    // Unsafe or unreadable simulation state is reported as absent.
  }
  const enabled = cfg.orchestration?.simulation?.enabled === true;
  return payload(
    `${rel}/`,
    {
      label: "Synthetic hypotheses — not evidence",
      present,
      enabled,
      items,
    },
    [
      "Simulation output is model-generated and hypothetical: never measured demand, survey data, calibrated probability or evidence.",
      "Simulations cannot unlock security, compliance, performance or release gates.",
      ...(present ? [] : ["No simulation runs are recorded for this project."]),
    ],
    "synthetic",
  );
}

function security(root: string) {
  const rel = ".backstage/security/findings.json";
  const raw = readJson(root, rel);
  const root_ = obj(raw);
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray(root_?.findings)
      ? (root_?.findings as unknown[])
      : [];
  const severities = ["critical", "high", "medium", "low", "info"];
  const bySeverity: Record<string, number> = Object.fromEntries(
    severities.map((s) => [s, 0]),
  );
  for (const f of list.slice(0, 100_000)) {
    const sev = str(obj(f)?.severity, 20)?.toLowerCase();
    const k = sev && severities.includes(sev) ? sev : "unknown";
    bySeverity[k] = (bySeverity[k] ?? 0) + 1;
  }
  return payload(
    rel,
    {
      present: raw !== undefined,
      total: list.length,
      bySeverity,
      scannedAt: str(root_?.scannedAt, 40) ?? str(root_?.at, 40) ?? null,
      scope: str(root_?.scope, 200) ?? null,
    },
    [
      "Severity counts only; details, locations and reproduction data stay in the terminal report.",
      "Absence of findings is not a security or compliance guarantee.",
      ...(raw === undefined
        ? ["No security findings file is recorded for this project."]
        : []),
    ],
  );
}

function memory(root: string) {
  let list: ReturnType<typeof listMemories> = [];
  let failure: string | undefined;
  try {
    list = listMemories(root);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  return payload(
    "local memory store and notebook entries",
    {
      total: list.length,
      byKind: countBy(list, (m) => m.kind),
      items: list.slice(0, LIST_CAP).map((m) => ({
        kind: m.kind,
        title: m.title.slice(0, 160),
        source: m.source,
        stale: m.stale === true,
      })),
    },
    [
      "Titles and kinds only; memory bodies are not exposed.",
      ...(failure ? [`Memory unavailable: ${failure}`] : []),
    ],
  );
}

function savings(root: string) {
  let summary: ReturnType<typeof readSavingsSummary> | null = null;
  let failure: string | undefined;
  try {
    summary = readSavingsSummary(root);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  return payload(
    "local savings ledger",
    { summary },
    [
      "Token savings are conservative local estimates (bytes/4 baselines), not provider-reported usage.",
      ...(failure ? [`Savings unavailable: ${failure}`] : []),
    ],
    "estimate",
  );
}

function engines() {
  return payload(
    "registry/engines.json (bundled with this Backstage version)",
    { engines: listEngines() },
    [
      "Declared engines only; client activation and skill installation are checked by backstage agents doctor.",
    ],
    "bundled-registry",
  );
}

function sameToken(given: string | null, token: string) {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function allowedAuthorities(port: number) {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
}

/** Starts the read-only studio on a loopback address. */
export function startStudio(
  root: string,
  cfg: Config,
  options: StudioOptions = {},
): StudioHandle {
  const bind = options.host ?? "127.0.0.1";
  if (!LOOPBACK.has(bind))
    throw Error(
      `Refusing to bind Backstage Studio to non-loopback host "${bind}". Only 127.0.0.1, ::1 or localhost are permitted.`,
    );
  const token = randomBytes(32).toString("hex");
  const instance = randomBytes(8).toString("hex");
  const startedAt = new Date().toISOString();
  let authorities = new Set<string>();

  const api = (path: string): Response => {
    if (path === "/api/overview") return jsonResponse(overview(root));
    if (path === "/api/runs")
      return jsonResponse(
        payload(".backstage/runs/*.json", { runs: listRuns(root) }),
      );
    if (path.startsWith("/api/runs/")) {
      const m = RUN_PATH.exec(path);
      if (!m)
        return errorResponse(400, "Invalid run id (expected run-xxxxxxxx)");
      const id = m[1];
      if (m[2]) return jsonResponse(findings(root, id));
      try {
        return jsonResponse(
          payload(`.backstage/runs/${id}.json`, runDetail(loadRun(root, id)), [
            "Stage states are shown as last recorded; check run status in the terminal to re-validate approvals and revisions.",
          ]),
        );
      } catch {
        return errorResponse(404, `Unknown run '${id}' in this project`);
      }
    }
    if (path === "/api/engines") return jsonResponse(engines());
    if (path === "/api/registry") return jsonResponse(registry());
    if (path === "/api/simulation") return jsonResponse(simulation(root, cfg));
    if (path === "/api/security") return jsonResponse(security(root));
    if (path === "/api/memory") return jsonResponse(memory(root));
    if (path === "/api/savings") return jsonResponse(savings(root));
    return errorResponse(404, "Not found");
  };

  const server = Bun.serve({
    hostname: bind,
    port: options.port ?? cfg.orchestration?.studio?.port ?? 0,
    fetch(req) {
      // DNS-rebinding defence: only loopback authorities on our own port.
      const authority = (req.headers.get("host") ?? "").toLowerCase();
      if (!authorities.has(authority))
        return errorResponse(
          421,
          "Misdirected request: unexpected Host header",
        );
      if (req.method !== "GET")
        return respond(
          "Method Not Allowed: the studio is read-only",
          405,
          "text/plain; charset=utf-8",
          { allow: "GET" },
        );
      const origin = req.headers.get("origin");
      if (origin !== null && origin !== `http://${authority}`)
        return errorResponse(403, "Forbidden: foreign Origin");
      const url = new URL(req.url);
      const path = url.pathname;
      const site = req.headers.get("sec-fetch-site");
      if (
        path !== "/" &&
        site !== null &&
        site !== "same-origin" &&
        site !== "none"
      )
        return errorResponse(403, "Forbidden: cross-site request");

      if (path === "/" || path === "/index.html")
        return respond(studioHtml(token), 200, "text/html; charset=utf-8");
      if (path === "/studio.js")
        return respond(STUDIO_JS, 200, "text/javascript; charset=utf-8");
      if (path === "/studio.css")
        return respond(STUDIO_CSS, 200, "text/css; charset=utf-8");
      if (path === "/api/health")
        return jsonResponse({ service: SERVICE, pid: process.pid, instance });
      if (path.startsWith("/api/")) {
        if (!sameToken(req.headers.get(TOKEN_HEADER), token))
          return errorResponse(401, "Missing or invalid studio token");
        try {
          return api(path);
        } catch {
          return errorResponse(500, "Could not read local state");
        }
      }
      return errorResponse(404, "Not found");
    },
  });

  const port = server.port ?? 0;
  authorities = allowedAuthorities(port);
  const urlHost = bind === "::1" ? "[::1]" : bind;
  const info: StudioInfo = {
    service: SERVICE,
    pid: process.pid,
    host: hostname(),
    bind,
    port,
    url: `http://${urlHost}:${port}/`,
    root,
    startedAt,
    instance,
    version: VERSION,
  };
  const persist = options.persistState !== false;
  if (persist) {
    try {
      if (read(root, ".backstage/.gitignore") === null)
        atomic(root, ".backstage/.gitignore", "*\n");
      atomic(root, STATE_REL, json(info));
    } catch (error) {
      server.stop(true);
      throw error;
    }
  }
  let stopped = false;
  return {
    url: info.url,
    port,
    info,
    stop() {
      if (stopped) return;
      stopped = true;
      server.stop(true);
      if (!persist) return;
      try {
        const current = local<Partial<StudioInfo> | null>(
          root,
          "studio.json",
          null,
        );
        if (current?.instance === instance) atomic(root, STATE_REL, null);
      } catch {
        // Leave unreadable state for `studio status` to report.
      }
    },
  };
}

export type StudioStatus = {
  running: boolean;
  info: StudioInfo | null;
  message: string;
};

function readState(root: string): StudioInfo | null {
  const raw = obj(readJson(root, STATE_REL));
  if (
    !raw ||
    raw.service !== SERVICE ||
    typeof raw.pid !== "number" ||
    !Number.isInteger(raw.pid) ||
    raw.pid <= 0 ||
    typeof raw.port !== "number" ||
    typeof raw.instance !== "string"
  )
    return null;
  return raw as unknown as StudioInfo;
}

/** Read-only: whether a studio recorded in `.backstage/studio.json` is alive on this host. */
export function studioStatus(root: string): StudioStatus {
  const info = readState(root);
  if (!info)
    return { running: false, info: null, message: "No studio is registered." };
  if (info.host !== hostname())
    return {
      running: false,
      info,
      message: `Studio was started on host ${info.host}; liveness cannot be checked from here.`,
    };
  if (!processAlive(info.pid))
    return {
      running: false,
      info,
      message: `Stale studio state: PID ${info.pid} has exited.`,
    };
  return {
    running: true,
    info,
    message: `Studio running at ${info.url} (PID ${info.pid}).`,
  };
}

async function probe(info: StudioInfo, timeoutMs: number) {
  try {
    const host = info.bind === "::1" ? "[::1]" : "127.0.0.1";
    const res = await fetch(`http://${host}:${info.port}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
    if (!res.ok) return false;
    const body = obj(await res.json());
    return (
      body?.service === SERVICE &&
      body.pid === info.pid &&
      body.instance === info.instance
    );
  } catch {
    return false;
  }
}

/**
 * Stops the studio recorded in `.backstage/studio.json`, but only after confirming the
 * PID is a live process on this host that answers on the recorded port as that exact
 * studio instance. Stale state is removed; anything unverifiable is left alone.
 */
export async function stopStudio(
  root: string,
  options: { timeoutMs?: number } = {},
): Promise<{ stopped: boolean; pid?: number; message: string }> {
  const st = studioStatus(root);
  const info = st.info;
  if (!info) return { stopped: false, message: st.message };
  if (info.host !== hostname())
    return { stopped: false, pid: info.pid, message: st.message };
  if (!st.running) {
    atomic(root, STATE_REL, null);
    return {
      stopped: false,
      pid: info.pid,
      message: `Removed stale studio state for exited PID ${info.pid}.`,
    };
  }
  if (info.pid === process.pid)
    return {
      stopped: false,
      pid: info.pid,
      message: "The studio runs in this process; stop it with its handle.",
    };
  if (!(await probe(info, options.timeoutMs ?? 1500)))
    return {
      stopped: false,
      pid: info.pid,
      message: `PID ${info.pid} is alive but does not answer as this studio on port ${info.port}; not signalling it.`,
    };
  try {
    process.kill(info.pid, "SIGTERM");
  } catch (error) {
    return {
      stopped: false,
      pid: info.pid,
      message: `Could not signal PID ${info.pid}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const current = readState(root);
  if (current?.instance === info.instance) atomic(root, STATE_REL, null);
  return {
    stopped: true,
    pid: info.pid,
    message: `Sent SIGTERM to Backstage Studio (PID ${info.pid}).`,
  };
}
