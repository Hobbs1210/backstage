import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import type { CustomBenchmark, CustomLoadTest } from "../core/config";
import { atomic, digest, json, kit, local, locked } from "../core/io";
import { executable, run } from "../core/process";

const fixture = join(kit, "templates/benchmark/workload.js");
function environment(root: string, name: string, workloadHash: string) {
  return {
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model,
    cores: cpus().length,
    memory: totalmem(),
    bun: Bun.version,
    tool: run(name, ["--version"], root).out.trim(),
    workload: workloadHash,
  };
}
type BenchmarkFailure = {
  status: "unavailable" | "fail";
  reason: string;
  timedOut?: boolean;
};
type Sample = {
  status: "pass";
  scenario: string;
  environment: ReturnType<typeof environment>;
  at: string;
  revision: string;
  mean: number;
  stddev: number;
  samples: number[];
  unit: "seconds";
  warmups: number;
};
/**
 * Wall-clock budget for one hyperfine invocation: a fixed allowance plus a
 * per-execution allowance for every warmup and measured run, bounded so a
 * runaway command still ends.
 */
export const HYPERFINE_BASE_MS = 30_000;
export const HYPERFINE_PER_RUN_MS = 20_000;
export const HYPERFINE_MAX_MS = 30 * 60_000;
export function hyperfineTimeoutMs(runs: number, warmups: number) {
  const executions = Math.max(1, runs) + Math.max(0, warmups);
  return Math.min(
    HYPERFINE_MAX_MS,
    HYPERFINE_BASE_MS + executions * HYPERFINE_PER_RUN_MS,
  );
}
/**
 * Quotes one argument for hyperfine's `--shell=none` parser (POSIX shell-word
 * splitting on every platform). Single quotes keep backslashes, double quotes,
 * `$` and spaces literal; an embedded single quote is closed, escaped and
 * reopened.
 */
export function quoteShellWord(arg: string) {
  if (arg && /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replaceAll("'", "'\\''")}'`;
}
export function hyperfineCommand(parts: string[]) {
  return parts.map(quoteShellWord).join(" ");
}
// Two-sided 95% Student's t critical values by degrees of freedom.
const T95: [number, number][] = [
  [1, 12.706],
  [2, 4.303],
  [3, 3.182],
  [4, 2.776],
  [5, 2.571],
  [6, 2.447],
  [7, 2.365],
  [8, 2.306],
  [9, 2.262],
  [10, 2.228],
  [11, 2.201],
  [12, 2.179],
  [13, 2.16],
  [14, 2.145],
  [15, 2.131],
  [16, 2.12],
  [17, 2.11],
  [18, 2.101],
  [19, 2.093],
  [20, 2.086],
  [21, 2.08],
  [22, 2.074],
  [23, 2.069],
  [24, 2.064],
  [25, 2.06],
  [26, 2.056],
  [27, 2.052],
  [28, 2.048],
  [29, 2.045],
  [30, 2.042],
  [40, 2.021],
  [60, 2.0],
  [120, 1.98],
];
/**
 * Two-sided 95% critical value of Student's t. Fractional (Welch) degrees of
 * freedom round down to the nearest tabulated value, which is conservative.
 */
export function tCritical95(df: number) {
  if (!Number.isFinite(df)) return 1.96;
  if (df < 1) return T95[0][1];
  let value = 1.96;
  for (const [d, t] of T95) if (d <= df) value = t;
  return df >= 1000 ? 1.96 : value;
}
/** Welch–Satterthwaite degrees of freedom for two samples. */
export function welchDf(
  sa: number,
  na: number,
  sb: number,
  nb: number,
): number {
  const va = sa ** 2 / na,
    vb = sb ** 2 / nb;
  const den = va ** 2 / (na - 1) + vb ** 2 / (nb - 1);
  return den > 0 ? (va + vb) ** 2 / den : na + nb - 2;
}
function runHyperfine(
  root: string,
  scenario: string,
  commandParts: string[],
  cwd: string,
  runs: number,
  warmups: number,
  workloadHash: string,
): Sample | BenchmarkFailure {
  const scratch = mkdtempSync(join(tmpdir(), "backstage-bench-"));
  try {
    if (!executable("hyperfine", root))
      return { status: "unavailable", reason: "Install hyperfine and retry." };
    const output = join(scratch, "result.json");
    const cmd = hyperfineCommand(commandParts);
    const timeout = hyperfineTimeoutMs(runs, warmups);
    const r = run(
      "hyperfine",
      [
        "--shell=none",
        "--warmup",
        String(warmups),
        "--runs",
        String(runs),
        "--export-json",
        output,
        cmd,
      ],
      cwd,
      timeout,
    );
    if (r.timedOut)
      return {
        status: "fail",
        timedOut: true,
        reason: `hyperfine did not finish ${warmups} warmup(s) and ${runs} run(s) within ${Math.round(timeout / 1000)} s; reduce runs or warmups, or shorten the command.`,
      };
    if (r.status !== "pass")
      return {
        status: r.status,
        reason: `hyperfine failed${r.code === null ? "" : ` (exit ${r.code})`}: ${r.error.trim().slice(0, 300) || "no diagnostic output"}`,
      };
    const row = JSON.parse(readFileSync(output, "utf8")).results[0];
    if (Array.isArray(row.measurements)) {
      const m = row.measurements as {
        time_wall_clock?: { value: number; unit: string };
        exit_code: number;
      }[];
      if (
        m.some((x) => x.time_wall_clock?.unit !== "second" || x.exit_code !== 0)
      )
        return {
          status: "fail",
          reason: "Unexpected measurement units or failed command",
        };
      row.times = m.map((x) => x.time_wall_clock?.value);
      row.exit_codes = m.map((x) => x.exit_code);
      row.mean =
        row.times.reduce((a: number, b: number) => a + b, 0) / row.times.length;
      row.stddev = Math.sqrt(
        row.times.reduce((a: number, b: number) => a + (b - row.mean) ** 2, 0) /
          (row.times.length - 1),
      );
    }
    if (
      row.times?.length !== runs ||
      row.exit_codes?.some((v: number) => v !== 0) ||
      !Number.isFinite(row.mean) ||
      !Number.isFinite(row.stddev)
    )
      return { status: "fail", reason: "Incomplete or invalid samples" };
    return {
      status: "pass",
      scenario,
      at: new Date().toISOString(),
      environment: environment(root, "hyperfine", workloadHash),
      revision: run("git", ["rev-parse", "HEAD"], root).out.trim(),
      mean: row.mean,
      stddev: row.stddev,
      samples: row.times,
      unit: "seconds",
      warmups,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
export function benchmark(
  root: string,
  custom?: CustomBenchmark,
): Sample | BenchmarkFailure {
  if (custom) {
    const bin = executable(custom.command[0], root);
    if (!bin)
      return {
        status: "unavailable",
        reason: `${custom.command[0]} is unavailable on PATH`,
      };
    return runHyperfine(
      root,
      custom.id,
      [bin, ...custom.command.slice(1)],
      root,
      custom.runs ?? 8,
      custom.warmups ?? 2,
      digest(json(custom)),
    );
  }
  const scratch = mkdtempSync(join(tmpdir(), "backstage-bench-check-"));
  try {
    if (!executable("hyperfine", root))
      return { status: "unavailable", reason: "Install hyperfine and retry." };
    const version = run("bun", [fixture], scratch);
    if (version.out.trim() !== "4800114" || version.code !== 0)
      return {
        status: "fail",
        reason: "Synthetic checksum mismatch or Bun unavailable.",
      };
    return runHyperfine(
      root,
      "synthetic-startup",
      [process.execPath, fixture],
      scratch,
      8,
      2,
      digest(readFileSync(fixture)),
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
export function compare(a: Sample, b: Sample, budget: number) {
  if (
    a.scenario !== b.scenario ||
    json(a.environment) !== json(b.environment) ||
    Math.min(a.samples.length, b.samples.length) < 5
  )
    return {
      status: "inconclusive",
      reason: "Environment, workload or sample count differs",
    };
  const delta = b.mean - a.mean,
    percent = (100 * delta) / a.mean;
  // Welch's t interval: small samples need Student's t, not the normal 1.96.
  const na = a.samples.length,
    nb = b.samples.length;
  const df = welchDf(a.stddev, na, b.stddev, nb);
  const critical = tCritical95(df);
  const uncertainty =
    critical * Math.sqrt(a.stddev ** 2 / na + b.stddev ** 2 / nb);
  const margin = (a.mean * budget) / 100;
  return {
    status:
      delta - uncertainty > margin
        ? "fail"
        : delta + uncertainty <= margin
          ? "pass"
          : "inconclusive",
    delta,
    percent,
    unit: "seconds",
    uncertainty,
    confidence: { level: 0.95, df, critical },
    budget,
  };
}
export function performance(
  root: string,
  action: string,
  budget: number,
  benchmarks: CustomBenchmark[] = [],
  scenarioName?: string,
  approve?: string,
) {
  const custom =
    scenarioName && scenarioName !== "synthetic-startup"
      ? benchmarks.find((b) => b.id === scenarioName)
      : undefined;
  if (scenarioName && scenarioName !== "synthetic-startup" && !custom)
    throw Error(`Unknown benchmark scenario: ${scenarioName}`);
  const scenarioId = custom?.id ?? "synthetic-startup";
  const baseKey =
    scenarioId === "synthetic-startup"
      ? "performance/baseline.json"
      : `performance/${scenarioId}-baseline.json`;
  const reportKey =
    scenarioId === "synthetic-startup"
      ? "performance/report.json"
      : `performance/${scenarioId}-report.json`;
  const approval = custom ? digest(json([root, custom])) : undefined;
  if (action === "plan" || action === "list")
    return {
      scenario: scenarioId,
      hypothesis:
        custom?.hypothesis ?? "Compare CLI runtime under equivalent settings",
      correctness: custom
        ? "zero exit status across all runs"
        : "deterministic integer checksum",
      runner: "hyperfine --shell=none",
      runs: custom?.runs ?? 8,
      warmups: custom?.warmups ?? 2,
      budget,
      unit: "seconds",
      approval,
      scenarios: [
        { id: "synthetic-startup", builtin: true },
        ...benchmarks.map((b) => ({
          id: b.id,
          builtin: false,
          command: b.command,
          approval: digest(json([root, b])),
        })),
      ],
    };
  if (action === "report")
    return local(root, reportKey, {
      status: "unavailable",
      reason: "No recorded comparison",
    });
  if (action === "compare" && !local(root, baseKey, null))
    throw Error("Record a baseline first");
  if (!["run", "baseline", "compare"].includes(action))
    throw Error("Unknown benchmark action");
  if (custom && approve !== approval)
    throw Error(`Review benchmark plan and supply --approve ${approval}`);
  const candidate = benchmark(root, custom);
  if (candidate.status !== "pass" || action === "run") return candidate;
  return locked(root, () => {
    if (action === "baseline") {
      atomic(root, `.backstage/${baseKey}`, json(candidate));
      return candidate;
    }
    const baseline = local<Sample | null>(root, baseKey, null);
    if (!baseline) throw Error("Missing baseline");
    const result = {
      ...compare(baseline, candidate, budget),
      baseline,
      candidate,
    };
    atomic(root, `.backstage/${reportKey}`, json(result));
    return result;
  });
}
export async function loadTest(
  root: string,
  action: string,
  scenarios: CustomLoadTest[] = [],
  scenarioName?: string,
  approve?: string,
) {
  const custom =
    scenarioName && scenarioName !== "loopback-fixture"
      ? scenarios.find((s) => s.id === scenarioName)
      : undefined;
  if (scenarioName && scenarioName !== "loopback-fixture" && !custom)
    throw Error(`Unknown load-test scenario: ${scenarioName}`);
  const scenarioId = custom?.id ?? "loopback-fixture";
  const reportKey =
    scenarioId === "loopback-fixture"
      ? "performance/http.json"
      : `performance/http-${scenarioId}.json`;
  const approval = custom ? digest(json([root, custom])) : undefined;
  if (action === "plan" || action === "list")
    return {
      scenario: scenarioId,
      requests: custom?.requests ?? 20,
      concurrency: custom?.concurrency ?? 2,
      rate: custom?.rate ?? 10,
      approval,
      scenarios: [
        { id: "loopback-fixture", builtin: true },
        ...scenarios.map((s) => ({
          id: s.id,
          builtin: false,
          url: s.url,
          approval: digest(json([root, s])),
        })),
      ],
    };
  if (action === "report")
    return local(root, reportKey, {
      status: "unavailable",
      reason: "No local run",
    });
  if (action !== "run") throw Error("Unknown load-test action");
  const oha = executable("oha", root);
  if (!oha)
    return {
      status: "unavailable",
      reason: "Install oha with JSON output support",
    };
  if (custom) {
    const parsed = new URL(custom.url);
    if (
      parsed.protocol !== "http:" ||
      !["127.0.0.1", "localhost"].includes(parsed.hostname)
    )
      throw Error("Only loopback HTTP endpoints are permitted");
    if (approve !== approval)
      throw Error(`Review load-test plan and supply --approve ${approval}`);
    const requests = custom.requests ?? 20;
    const concurrency = custom.concurrency ?? 2;
    const rate = custom.rate ?? 10;
    const args = [
      "--no-tui",
      "--output-format",
      "json",
      "-n",
      String(requests),
      "-c",
      String(concurrency),
      "-q",
      String(rate),
      "-r",
      "0",
      "-t",
      "5s",
      custom.url,
    ];
    const child = Bun.spawn([oha, ...args], {
      cwd: tmpdir(),
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
    try {
      const [code, body] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
      ]);
      if (code !== 0) return { status: "fail", reason: "oha failed", code };
      const metrics = JSON.parse(body);
      const result = {
        status: "pass",
        scenario: scenarioId,
        url: custom.url,
        requests,
        concurrency,
        rate,
        redirects: 0,
        code,
        at: new Date().toISOString(),
        metrics,
      };
      locked(root, () => atomic(root, `.backstage/${reportKey}`, json(result)));
      return result;
    } finally {
      clearTimeout(timer);
      child.kill();
    }
  }
  let received = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (new URL(req.url).pathname !== "/fixture")
        return new Response(null, { status: 404 });
      received++;
      return new Response("backstage-fixture");
    },
  });
  try {
    const url = `http://127.0.0.1:${server.port}/fixture`;
    const args = [
      "--no-tui",
      "--output-format",
      "json",
      "-n",
      "20",
      "-c",
      "2",
      "-q",
      "10",
      "-r",
      "0",
      "-t",
      "2s",
      url,
    ];
    const child = Bun.spawn([oha, ...args], {
      cwd: tmpdir(),
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
    try {
      const [code, body] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
      ]);
      if (code !== 0) return { status: "fail", reason: "oha failed", code };
      const metrics = JSON.parse(body);
      const success =
        received === 20 && metrics.statusCodeDistribution?.["200"] === 20;
      const result = {
        status: success ? "pass" : "fail",
        scenario: "loopback-fixture",
        received,
        requests: 20,
        concurrency: 2,
        rate: 10,
        redirects: 0,
        code,
        at: new Date().toISOString(),
        metrics,
      };
      locked(root, () => atomic(root, `.backstage/${reportKey}`, json(result)));
      return result;
    } finally {
      clearTimeout(timer);
      child.kill();
    }
  } finally {
    server.stop(true);
  }
}
