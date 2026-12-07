import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaults } from "../src/core/config";
import { atomic, json } from "../src/core/io";
import { composePlan } from "../src/orchestration/lifecycle";
import { route } from "../src/orchestration/router";
import type { RunRecord } from "../src/orchestration/run";
import {
  STUDIO_CSP,
  type StudioHandle,
  startStudio,
  stopStudio,
  studioStatus,
} from "../src/studio/server";

const RUN_ID = "run-abcdef12";
let root = "";
let studio: StudioHandle;
let token = "";

function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "backstage-studio-")));
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "user.name", "Fixture");
  atomic(dir, "README.md", "# Fixture\n");
  git("add", ".");
  git("commit", "-q", "-m", "fixture");
  const decision = route({
    request: "fix the login bug in the parser",
    stack: [],
  });
  const plan = composePlan(decision);
  const now = new Date().toISOString();
  const stages: RunRecord["stages"] = {};
  for (const n of plan.nodes)
    stages[n.id] = {
      state: n.skipped ? "skipped" : "pending",
      attempts: 0,
      idempotencyKey: n.idempotencyKey,
      updatedAt: now,
      artifacts: [],
      evidence: [],
      ...(n.skipped
        ? { reason: `${n.skipped.rule}: ${n.skipped.reason}` }
        : {}),
    };
  const first = plan.nodes.find((n) => !n.skipped);
  if (first) stages[first.id].state = "verified";
  const run: RunRecord = {
    schema: "backstage.run/v1",
    id: RUN_ID,
    root: dir,
    createdAt: now,
    updatedAt: now,
    baseRevision: "0123456789abcdef0123456789abcdef01234567",
    status: "active",
    route: decision,
    plan,
    stages,
    appliedKeys: [],
    events: [{ at: now, correlationId: `${RUN_ID}:1`, type: "run.created" }],
  };
  atomic(dir, `.backstage/runs/${RUN_ID}.json`, json(run));
  atomic(
    dir,
    `.backstage/runs/${RUN_ID}.findings.json`,
    json({
      schema: "backstage.review-ledger/v1",
      runId: RUN_ID,
      findings: [
        {
          schema: "backstage.finding/v1",
          id: "f-1",
          artifactHash: "abc",
          evidence: "<img src=x onerror=alert(1)>",
          severity: "high",
          confidence: "medium",
          recommendation: "Validate input",
          status: "open",
          round: 1,
          reviewer: {
            profile: "goldfish",
            provider: "test",
            independence: "self-review",
          },
        },
      ],
      rounds: {},
    }),
  );
  atomic(
    dir,
    ".backstage/simulation/sim-1.json",
    json({ title: "Onboarding friction", status: "completed", score: 0.9 }),
  );
  atomic(
    dir,
    ".backstage/security/findings.json",
    json({
      findings: [
        { severity: "high", reproduction: "curl secret-payload" },
        { severity: "low", location: "src/a.ts" },
        { severity: "HIGH" },
      ],
    }),
  );
  return dir;
}

const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${studio.port}${path}`, { headers });
const api = (path: string) => get(path, { "x-backstage-studio": token });

/** Sends a raw request so the client cannot normalize the path or Host. */
async function raw(request: string): Promise<string> {
  let out = "";
  const { promise, resolve } = Promise.withResolvers<string>();
  const sock = await Bun.connect({
    hostname: "127.0.0.1",
    port: studio.port,
    socket: {
      data(_s, chunk) {
        out += chunk.toString();
      },
      close() {
        resolve(out);
      },
      error() {
        resolve(out);
      },
    },
  });
  sock.write(request);
  sock.flush();
  setTimeout(() => sock.end(), 500);
  return promise;
}

beforeAll(async () => {
  root = fixture();
  studio = startStudio(root, defaults);
  const html = await (await get("/")).text();
  token = /name="backstage-studio-token" content="([0-9a-f]{64})"/.exec(
    html,
  )?.[1] as string;
});

afterAll(() => {
  studio?.stop();
  rmSync(root, { recursive: true, force: true });
});

describe("studio binding and request validation", () => {
  test("refuses non-loopback hosts and binds loopback", () => {
    expect(() =>
      startStudio(root, defaults, { host: "0.0.0.0", persistState: false }),
    ).toThrow("non-loopback");
    expect(() =>
      startStudio(root, defaults, {
        host: "192.168.1.10",
        persistState: false,
      }),
    ).toThrow("non-loopback");
    expect(studio.url).toBe(`http://127.0.0.1:${studio.port}/`);
    expect(studio.info.bind).toBe("127.0.0.1");
  });

  test("wrong Host header is rejected (DNS rebinding)", async () => {
    const res = await raw(
      `GET /api/health HTTP/1.1\r\nHost: evil.example:${studio.port}\r\nConnection: close\r\n\r\n`,
    );
    expect(res).toStartWith("HTTP/1.1 421");
    const otherPort = await raw(
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:1\r\nConnection: close\r\n\r\n`,
    );
    expect(otherPort).toStartWith("HTTP/1.1 421");
    const ok = await raw(
      `GET /api/health HTTP/1.1\r\nHost: localhost:${studio.port}\r\nConnection: close\r\n\r\n`,
    );
    expect(ok).toStartWith("HTTP/1.1 200");
  });

  test("foreign Origin and cross-site fetch metadata are rejected", async () => {
    const foreign = await api("/api/runs").then(() =>
      fetch(`http://127.0.0.1:${studio.port}/api/runs`, {
        headers: {
          "x-backstage-studio": token,
          origin: "https://evil.example",
        },
      }),
    );
    expect(foreign.status).toBe(403);
    const same = await fetch(`http://127.0.0.1:${studio.port}/api/runs`, {
      headers: {
        "x-backstage-studio": token,
        origin: `http://127.0.0.1:${studio.port}`,
      },
    });
    expect(same.status).toBe(200);
    const crossSite = await get("/api/runs", {
      "x-backstage-studio": token,
      "sec-fetch-site": "cross-site",
    });
    expect(crossSite.status).toBe(403);
  });

  test("non-GET methods are rejected with 405", async () => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const res = await fetch(`http://127.0.0.1:${studio.port}/api/runs`, {
        method,
        headers: { "x-backstage-studio": token },
        body: method === "DELETE" ? undefined : "{}",
      });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("GET");
    }
  });

  test("API requires the per-process token", async () => {
    expect((await get("/api/overview")).status).toBe(401);
    expect(
      (await get("/api/overview", { "x-backstage-studio": "0".repeat(64) }))
        .status,
    ).toBe(401);
    expect((await api("/api/overview")).status).toBe(200);
  });

  test("run id traversal is rejected", async () => {
    const traversal = await raw(
      `GET /api/runs/../x HTTP/1.1\r\nHost: 127.0.0.1:${studio.port}\r\nx-backstage-studio: ${token}\r\nConnection: close\r\n\r\n`,
    );
    expect(traversal).toMatch(/^HTTP\/1.1 4\d\d/);
    for (const path of [
      "/api/runs/..%2F..%2Fconfig",
      "/api/runs/run-abcdef12%2F..%2F..%2Fx",
      "/api/runs/run-ABCDEF12",
      "/api/runs/run-abcdef123",
    ]) {
      const res = await api(path);
      expect([400, 404]).toContain(res.status);
    }
    expect((await api("/api/runs/run-00000000")).status).toBe(404);
  });
});

describe("studio page", () => {
  test("HTML has strict headers, no inline script and a read-only label", async () => {
    const res = await get("/");
    expect(res.headers.get("content-security-policy")).toBe(STUDIO_CSP);
    expect(STUDIO_CSP).toContain("script-src 'self'");
    expect(STUDIO_CSP).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html = await res.text();
    const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? [];
    expect(scripts.length).toBe(1);
    for (const s of scripts)
      expect(s).toMatch(/^<script src="\/studio\.js"[^>]*><\/script>$/);
    expect(html).not.toMatch(/<style|style=|\son[a-z]+=/i);
    expect(html).toContain("Read-only pilot.");
    expect(html).toContain("Approvals are given only in the terminal.");
    expect(html).toContain('role="tablist"');
    const js = await (await get("/studio.js")).text();
    expect(js).not.toContain("innerHTML");
    expect(js).toContain("x-backstage-studio");
    expect((await get("/studio.css")).headers.get("content-type")).toContain(
      "text/css",
    );
  });
});

describe("studio API", () => {
  test("overview and runs carry provenance and limitations", async () => {
    const o = await (await api("/api/overview")).json();
    expect(o.provenance.readOnly).toBe(true);
    expect(o.limitations.join(" ")).toContain("terminal");
    expect(o.runs.total).toBe(1);
    expect(o.runs.byStatus.active).toBe(1);
    const runs = await (await api("/api/runs")).json();
    expect(runs.runs[0].id).toBe(RUN_ID);
    expect(runs.provenance).toBeDefined();
  });

  test("run detail returns route, plan nodes, stage states and events", async () => {
    const r = await (await api(`/api/runs/${RUN_ID}`)).json();
    expect(r.id).toBe(RUN_ID);
    expect(r.route.request).toContain("login bug");
    expect(r.plan.nodes.length).toBeGreaterThan(0);
    expect(r.stages.length).toBe(r.plan.nodes.length);
    expect(
      r.stages.some((s: { state: string }) => s.state === "verified"),
    ).toBe(true);
    const skipped = r.stages.filter(
      (s: { state: string }) => s.state === "skipped",
    );
    for (const s of skipped) expect(s.reason).toBeTruthy();
    expect(r.approval).toBeNull();
    expect(r.events[0].type).toBe("run.created");
    expect(r.provenance.source).toContain(RUN_ID);
    const f = await (await api(`/api/runs/${RUN_ID}/findings`)).json();
    expect(f.counts.total).toBe(1);
    expect(f.counts.bySeverity.high).toBe(1);
    expect(f.findings[0].reviewer.independence).toBe("self-review");
    expect(JSON.stringify(f)).not.toContain("onerror");
  });

  test("simulation items are labeled hypothetical", async () => {
    const s = await (await api("/api/simulation")).json();
    expect(s.label).toBe("Synthetic hypotheses — not evidence");
    expect(s.items.length).toBe(1);
    for (const item of s.items) {
      expect(item.label).toBe("hypothetical");
      expect(item.synthetic).toBe(true);
    }
    expect(s.items[0].title).toBe("Onboarding friction");
    expect(s.items[0].score).toBeUndefined();
    expect(s.provenance.kind).toBe("synthetic");
  });

  test("security shows severity counts only", async () => {
    const s = await (await api("/api/security")).json();
    expect(s.total).toBe(3);
    expect(s.bySeverity.high).toBe(2);
    expect(s.bySeverity.low).toBe(1);
    const text = JSON.stringify(s);
    expect(text).not.toContain("secret-payload");
    expect(text).not.toContain("src/a.ts");
  });

  test("engines, registry, memory and savings respond with provenance", async () => {
    for (const path of [
      "/api/engines",
      "/api/registry",
      "/api/memory",
      "/api/savings",
    ]) {
      const res = await api(path);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.provenance).toBeDefined();
      expect(Array.isArray(body.limitations)).toBe(true);
    }
    const reg = await (await api("/api/registry")).json();
    expect(reg.sources.length).toBeGreaterThan(0);
    for (const s of reg.sources)
      if (s.revision) expect(s.revision.length).toBeLessThanOrEqual(12);
  });
});

describe("studio lifecycle", () => {
  test("status reads the state file; stop refuses its own process", async () => {
    const st = studioStatus(root);
    expect(st.running).toBe(true);
    expect(st.info?.pid).toBe(process.pid);
    expect(st.info?.port).toBe(studio.port);
    const res = await stopStudio(root);
    expect(res.stopped).toBe(false);
    expect(res.message).toContain("this process");
  });

  test("stale state from an exited PID is removed without signalling", async () => {
    const dir = fixture();
    try {
      const child = Bun.spawnSync(["true"]);
      expect(child.exitCode).toBe(0);
      const handle = startStudio(dir, defaults);
      const info = { ...handle.info, pid: child.pid };
      handle.stop();
      atomic(dir, ".backstage/studio.json", json(info));
      expect(studioStatus(dir).running).toBe(false);
      const res = await stopStudio(dir);
      expect(res.stopped).toBe(false);
      expect(res.message).toContain("stale");
      expect(existsSync(join(dir, ".backstage/studio.json"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("server stops cleanly and removes its state", async () => {
    const dir = fixture();
    try {
      const handle = startStudio(dir, defaults);
      expect(existsSync(join(dir, ".backstage/studio.json"))).toBe(true);
      expect((await fetch(`${handle.url}api/health`)).status).toBe(200);
      handle.stop();
      handle.stop();
      expect(existsSync(join(dir, ".backstage/studio.json"))).toBe(false);
      expect(studioStatus(dir).running).toBe(false);
      await expect(fetch(`${handle.url}api/health`)).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
