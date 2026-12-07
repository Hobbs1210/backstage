import { existsSync, lstatSync, readFileSync } from "node:fs";
import { basename, isAbsolute, posix } from "node:path";
import { accessibilityScan } from "../compliance/accessibility";
import { complianceScan } from "../compliance/report";
import type { Config } from "../core/config";
import { changedFiles, files, source } from "../core/files";
import { atomic, digest, json, local, locked, scoped } from "../core/io";
import { executable, redact, run } from "../core/process";
import { scan } from "../detection/scan";
import { docs } from "../docs/pipeline";
import { hygieneScan } from "../hygiene/report";
import { readmeScan } from "../readme/report";
import { securityScan } from "../security/scan";
import { specScan } from "../spec/report";
import { worktreeState } from "../workflows/tasks";
import { checkArchitecture } from "./architecture";

type PlannedGate = {
  id: string;
  command: string[];
  cwd: string;
  timeoutMs: number;
};
type Gate = {
  id: string;
  status: string;
  command?: string[];
  cwd?: string;
  code?: number | null;
  durationMs?: number;
  logPath?: string;
  summary?: string;
  reason?: string;
  timeoutMs?: number;
  timedOut?: boolean;
  evidence?: unknown;
};
type HistoryEntry = {
  at: string;
  status: string;
  scope: string;
  gates: { id: string; status: string; durationMs?: number }[];
};
const manifestPattern =
  /^(?:backstage\.yaml|package\.json|bun\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.toml|go\.mod|pyproject\.toml|requirements.*\.txt|pom\.xml|build\.gradle(?:\.kts)?|.*\.csproj|.*\.sln)$/i;
function manifestFingerprint(root: string, cfg: Config) {
  const entries: [string, string][] = [];
  for (const f of files(root, cfg.exclude)) {
    if (!manifestPattern.test(basename(f))) continue;
    const text = source(root, f);
    if (text !== null) entries.push([f, digest(text)]);
  }
  return digest(json(entries));
}
export { changedFiles };
function matchWorkspace(boundaryPath: string, ws: string) {
  const norm = ws.replace(/\/+$/, "");
  if (norm === ".") return true;
  return boundaryPath === norm || boundaryPath.startsWith(`${norm}/`);
}
const scriptFile =
  /\.(?:sh|bash|zsh|ps1|cmd|bat|[cm]?[jt]sx?|py|rb|pl|mk)$|^(?:Makefile|Justfile|Taskfile\.ya?ml)$/i;
/** Reads one package.json script body for a boundary, or undefined. */
function scriptBody(root: string, cwd: string, name: string) {
  try {
    const rel = cwd === "." ? "package.json" : `${cwd}/package.json`;
    const text = source(root, rel);
    if (text === null) return undefined;
    const scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> })
      .scripts;
    const body = scripts?.[name];
    return typeof body === "string" ? body : undefined;
  } catch {
    return undefined;
  }
}
/**
 * Content hashes of repo-local files a gate runs: path-like argv entries (for example
 * `sh ./ci.sh`) and files named in the package.json scripts it invokes, following
 * `run <script>` references a few levels deep. Files those programs load in turn
 * (imports, test files) are not followed.
 */
export function referencedFiles(root: string, gate: PlannedGate) {
  const out: Record<string, string> = {};
  const seenScripts = new Set<string>();
  const consider = (token: string) => {
    const t = token.replace(/^['"]|['"]$/g, "");
    if (!t || t.startsWith("-") || t.includes("://") || t.includes("$")) return;
    if (isAbsolute(t) || /^[A-Za-z]:[\\/]/.test(t)) return;
    if (!t.includes("/") && !scriptFile.test(t)) return;
    const rel = posix.normalize(gate.cwd === "." ? t : `${gate.cwd}/${t}`);
    if (rel.startsWith("..") || rel === ".") return;
    try {
      const abs = scoped(root, rel);
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (st?.isFile() && st.size <= 4_000_000)
        out[rel] = digest(readFileSync(abs));
    } catch {
      // Unsafe or unreadable paths are not hashed (scoped() rejects escapes).
    }
  };
  const expand = (body: string, depth: number) => {
    const tokens = body.split(/[\s;&|()<>`=]+/).filter(Boolean);
    tokens.forEach((tok, i) => {
      consider(tok);
      if (
        depth < 3 &&
        tok === "run" &&
        tokens[i + 1] &&
        !seenScripts.has(tokens[i + 1])
      ) {
        seenScripts.add(tokens[i + 1]);
        const nested = scriptBody(root, gate.cwd, tokens[i + 1]);
        if (nested) expand(nested, depth + 1);
      }
    });
  };
  gate.command.forEach(consider);
  if (gate.command[1] === "run" && gate.command[2]) {
    seenScripts.add(gate.command[2]);
    const body = scriptBody(root, gate.cwd, gate.command[2]);
    if (body) expand(body, 1);
  }
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => a.localeCompare(b)),
  );
}
function discoverGates(
  root: string,
  cfg: Config,
  options: { workspace?: string; changed?: boolean } = {},
): { planned: PlannedGate[]; note?: string } {
  const facts = scan(root, cfg.exclude, cfg.spec, cfg.preview);
  let boundaries = facts.boundaries;
  let customs = cfg.gates;
  let note: string | undefined;
  for (const custom of customs)
    if (custom.cwd && custom.cwd !== ".") scoped(root, custom.cwd);
  if (options.workspace) {
    const ws = options.workspace.replace(/\/+$/, "") || ".";
    if (ws !== ".") {
      const st = lstatSync(scoped(root, ws), { throwIfNoEntry: false });
      if (!st?.isDirectory())
        throw Error(`Unknown workspace '${ws}': no such directory`);
    }
    boundaries = boundaries.filter((b) => matchWorkspace(b.path, ws));
    customs = customs.filter((g) => matchWorkspace(g.cwd ?? ".", ws));
    if (!boundaries.length && !customs.length)
      throw Error(
        `Unknown workspace '${ws}': no package boundary or custom gate is at or below it. Boundaries: ${facts.boundaries.map((b) => b.path).join(", ") || "none"}`,
      );
  }
  if (options.changed) {
    const dirty = changedFiles(root);
    if (dirty.length) {
      const matched = boundaries.filter((b) =>
        b.path === "."
          ? dirty.some(
              (f) =>
                !f.includes("/") ||
                !boundaries.some(
                  (o) => o.path !== "." && f.startsWith(`${o.path}/`),
                ),
            )
          : dirty.some((f) => f === b.path || f.startsWith(`${b.path}/`)),
      );
      boundaries = matched;
      customs = customs.filter((g) => {
        const cwd = (g.cwd ?? ".").replace(/\/+$/, "");
        return (
          cwd === "." || dirty.some((f) => f === cwd || f.startsWith(`${cwd}/`))
        );
      });
    } else {
      boundaries = [];
      customs = [];
      note =
        "No changed files: --changed planned no file-scoped gates (built-in read-only gates still run)";
    }
  }
  const planned: PlannedGate[] = [];
  const seen = new Set<string>();
  const add = (g: PlannedGate) => {
    if (seen.has(g.id)) return;
    seen.add(g.id);
    planned.push(g);
  };
  for (const b of boundaries) {
    const prefix = b.path === "." ? "" : `${b.path}:`;
    if (b.scripts.length) {
      const pm =
        b.packageManager?.split("@")[0] ??
        ["bun", "pnpm", "yarn", "npm"].find((p) => b.profiles.includes(p)) ??
        "npm";
      if (!["bun", "pnpm", "yarn", "npm"].includes(pm))
        throw Error("Unsupported package manager");
      for (const s of b.scripts) {
        if (["build", "typecheck", "test", "lint", "test:e2e"].includes(s))
          add({
            id: `${prefix}${s}`,
            command: [pm, "run", s],
            cwd: b.path,
            timeoutMs: 120000,
          });
      }
    }
    if (b.profiles.includes("dotnet")) {
      add({
        id: `${prefix}dotnet:build`,
        command: ["dotnet", "build", "--nologo"],
        cwd: b.path,
        timeoutMs: 180000,
      });
      add({
        id: `${prefix}dotnet:test`,
        command: ["dotnet", "test", "--nologo"],
        cwd: b.path,
        timeoutMs: 180000,
      });
    }
    if (b.profiles.includes("rust")) {
      add({
        id: `${prefix}cargo:check`,
        command: ["cargo", "check"],
        cwd: b.path,
        timeoutMs: 180000,
      });
      add({
        id: `${prefix}cargo:test`,
        command: ["cargo", "test"],
        cwd: b.path,
        timeoutMs: 180000,
      });
    }
    if (b.profiles.includes("go")) {
      add({
        id: `${prefix}go:vet`,
        command: ["go", "vet", "./..."],
        cwd: b.path,
        timeoutMs: 120000,
      });
      add({
        id: `${prefix}go:test`,
        command: ["go", "test", "./..."],
        cwd: b.path,
        timeoutMs: 180000,
      });
    }
    if (b.profiles.includes("python")) {
      if (executable("ruff", root))
        add({
          id: `${prefix}ruff`,
          command: ["ruff", "check", "."],
          cwd: b.path,
          timeoutMs: 120000,
        });
      if (executable("pytest", root))
        add({
          id: `${prefix}pytest`,
          command: ["pytest"],
          cwd: b.path,
          timeoutMs: 180000,
        });
    }
  }
  for (const custom of customs) {
    add({
      id: custom.id,
      command: custom.command,
      cwd: custom.cwd ?? ".",
      timeoutMs: custom.timeoutMs ?? 120000,
    });
  }
  return { planned, note };
}
function readHistory(root: string): HistoryEntry[] {
  const path = scoped(root, ".backstage/quality/history.jsonl");
  if (!existsSync(path)) return [];
  const entries: HistoryEntry[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line) as HistoryEntry);
    } catch {
      // ignore malformed history line
    }
  }
  return entries;
}
export function qualityHistory(root: string) {
  const entries = readHistory(root);
  const runs = entries.length;
  const passed = entries.filter((e) => e.status === "pass").length;
  const stats = new Map<
    string,
    { pass: number; fail: number; durations: number[] }
  >();
  for (const e of entries) {
    for (const g of e.gates) {
      const s = stats.get(g.id) ?? { pass: 0, fail: 0, durations: [] };
      if (g.status === "pass") s.pass++;
      else if (g.status === "fail") s.fail++;
      if (typeof g.durationMs === "number") s.durations.push(g.durationMs);
      stats.set(g.id, s);
    }
  }
  const flakyGates: string[] = [];
  const gateStats: Record<
    string,
    { pass: number; fail: number; avgDurationMs?: number }
  > = {};
  for (const [id, s] of stats) {
    if (s.pass > 0 && s.fail > 0) flakyGates.push(id);
    gateStats[id] = {
      pass: s.pass,
      fail: s.fail,
      avgDurationMs: s.durations.length
        ? Math.round(
            s.durations.reduce((a, b) => a + b, 0) / s.durations.length,
          )
        : undefined,
    };
  }
  return {
    runs,
    passRate: runs ? Math.round((passed / runs) * 100) : 0,
    flakyGates,
    gateStats,
    recent: entries.slice(-10),
  };
}
export function quality(
  root: string,
  cfg: Config,
  action: string,
  approve?: string,
  options: { workspace?: string; changed?: boolean; history?: boolean } = {},
) {
  if (action === "report") {
    const latest = local(root, "quality/report.json", {
      status: "unavailable",
      reason: "No recorded run",
    });
    if (options.history) {
      const trend = qualityHistory(root);
      return { ...latest, ...trend };
    }
    return latest;
  }
  if (!["plan", "run"].includes(action)) throw Error("Unknown quality action");
  const { planned, note } = discoverGates(root, cfg, options);
  const commands = planned.map((g) => g.command);
  const workspace = options.workspace?.replace(/\/+$/, "") || ".";
  const qualifiers = [
    ...(workspace !== "." ? [workspace] : []),
    ...(options.changed ? ["changed"] : []),
  ];
  const scopeLabel = qualifiers.length
    ? `${root} (${qualifiers.join(", ")})`
    : root;
  const references = Object.fromEntries(
    planned.map((g) => [g.id, referencedFiles(root, g)]),
  );
  const approval = digest(
    json([scopeLabel, manifestFingerprint(root, cfg), planned, references]),
  );
  if (action === "plan")
    return {
      commands,
      gates: planned,
      referencedFiles: references,
      scope: scopeLabel,
      workspace: options.workspace,
      changed: Boolean(options.changed),
      ...(note ? { note } : {}),
      approval,
      mandatory: cfg.mandatoryGates,
    };
  const worktree = worktreeState(root, cfg);
  const link = docs(root, cfg, "validate") as { status: string };
  const sec = securityScan(root, cfg, { workspace: options.workspace });
  const arch = checkArchitecture(root, cfg);
  const complianceGates: Gate[] = [];
  if (cfg.compliance?.gate) {
    const scope = { workspace: options.workspace, changed: options.changed };
    const privacy = complianceScan(root, cfg, scope);
    complianceGates.push({
      id: "privacy",
      status: privacy.status === "gap" ? "fail" : "pass",
      evidence: {
        scannedFiles: privacy.scannedFiles,
        findingCount: privacy.findingCount,
        summary: privacy.summary,
        frameworks: privacy.frameworks.selected,
      },
      reason:
        privacy.findingCount > 0
          ? `Detected ${privacy.findingCount} compliance finding(s) (fails at ${privacy.failOn} or above); run backstage compliance scan`
          : undefined,
    });
    const wantsA11y =
      Boolean(cfg.compliance.accessibility) ||
      (cfg.compliance.frameworks ?? []).some((f) =>
        ["wcag22", "section508", "en301549", "ada", "eaa"].includes(f),
      );
    if (wantsA11y) {
      const a11y = accessibilityScan(root, cfg, scope);
      complianceGates.push({
        id: "accessibility",
        status: a11y.status === "gap" ? "fail" : "pass",
        evidence: {
          standard: a11y.standard,
          scannedFiles: a11y.scannedFiles,
          findingCount: a11y.findingCount,
          summary: a11y.summary,
        },
        reason:
          a11y.findingCount > 0
            ? `Detected ${a11y.findingCount} automated accessibility finding(s); run backstage accessibility scan and record manual tests`
            : undefined,
      });
    }
  }
  if (cfg.hygiene?.gate) {
    const hygiene = hygieneScan(root, cfg, {
      workspace: options.workspace,
      changed: options.changed,
    });
    complianceGates.push({
      id: "hygiene",
      status: hygiene.status === "fail" ? "fail" : "pass",
      evidence: {
        scannedFiles: hygiene.scannedFiles,
        findingCount: hygiene.findingCount,
        summary: hygiene.summary,
        byCheck: hygiene.byCheck,
      },
      reason:
        hygiene.status === "fail"
          ? `Detected hygiene finding(s) at or above ${hygiene.failOn}; run backstage hygiene scan`
          : undefined,
    });
  }
  if (cfg.spec?.gate) {
    const spec = specScan(root, cfg);
    complianceGates.push({
      id: "spec",
      status: spec.status === "fail" ? "fail" : "pass",
      evidence: {
        layouts: spec.layouts,
        findingCount: spec.findingCount,
        summary: spec.summary,
        byCheck: spec.byCheck,
      },
      reason:
        spec.status === "fail"
          ? `Detected spec finding(s) at or above ${spec.failOn}; run backstage spec validate and backstage spec analyze`
          : undefined,
    });
  }
  if (cfg.readme?.gate) {
    const readme = readmeScan(root, cfg, {
      workspace: options.workspace,
      changed: options.changed,
    });
    complianceGates.push({
      id: "readme",
      status: readme.status === "fail" ? "fail" : "pass",
      evidence: {
        score: readme.score,
        files: readme.files.map((f) => ({ path: f.path, score: f.score })),
        findingCount: readme.findingCount,
        summary: readme.summary,
        byCheck: readme.byCheck,
      },
      reason:
        readme.status === "fail"
          ? `Detected README finding(s) at or above ${readme.failOn}; run backstage readme scan`
          : undefined,
    });
  }
  const gates: Gate[] = [
    { id: "local-links", status: link.status, evidence: link },
    {
      id: "secrets",
      status: sec.status,
      evidence: {
        scannedFiles: sec.scannedFiles,
        findingCount: sec.findingCount,
      },
      reason:
        sec.findingCount > 0
          ? `Detected ${sec.findingCount} potential secret finding(s); run backstage security scan`
          : undefined,
    },
    ...(arch.rulesEvaluated > 0
      ? [
          {
            id: "architecture",
            status: arch.status,
            evidence: {
              rulesEvaluated: arch.rulesEvaluated,
              violationCount: arch.violations.length,
              violations: arch.violations.slice(0, 20),
            },
            reason:
              arch.violations.length > 0
                ? `Detected ${arch.violations.length} architecture violation(s); run backstage architecture check`
                : undefined,
          },
        ]
      : []),
    ...complianceGates,
  ];
  const logsToWrite: { rel: string; body: string }[] = [];
  for (const item of planned) {
    if (approve !== approval) {
      gates.push({
        id: item.id,
        command: item.command,
        cwd: item.cwd,
        status: "skipped",
        reason: "Review quality plan before running project scripts",
      });
      continue;
    }
    const cwd = item.cwd === "." ? root : scoped(root, item.cwd);
    const started = performance.now();
    const r = run(item.command[0], item.command.slice(1), cwd, item.timeoutMs);
    const durationMs = Math.round(performance.now() - started);
    if (r.status === "pass") {
      gates.push({
        id: item.id,
        command: item.command,
        cwd: item.cwd,
        status: "pass",
        code: r.code,
        durationMs,
        timeoutMs: item.timeoutMs,
      });
    } else {
      const safeName = item.id.replace(/[^a-zA-Z0-9._-]/g, "_");
      const logPath = `.backstage/quality/logs/${safeName}.log`;
      const combined = redact([r.out, r.error].filter(Boolean).join("\n---\n"));
      const tail = combined.slice(-4000);
      logsToWrite.push({ rel: logPath, body: `${tail}\n` });
      gates.push({
        id: item.id,
        command: item.command,
        cwd: item.cwd,
        status: r.status,
        code: r.code,
        durationMs,
        timeoutMs: item.timeoutMs,
        logPath,
        summary: tail.slice(-400) || undefined,
        ...(r.timedOut ? { timedOut: true } : {}),
        reason:
          r.status === "unavailable"
            ? `${item.command[0]} is unavailable on PATH`
            : r.timedOut
              ? `Gate timed out after ${item.timeoutMs} ms (process tree stopped). Inspect redacted log at ${logPath}.`
              : `Gate failed (exit ${r.code}). Inspect redacted log at ${logPath}.`,
      });
    }
  }
  for (const id of cfg.mandatoryGates)
    if (!gates.some((g) => g.id === id))
      gates.push({
        id,
        status: "unavailable",
        reason: "Required gate has no detected command",
      });
  const blocked = gates.some(
    (g) => cfg.mandatoryGates.includes(g.id) && g.status !== "pass",
  );
  const report = {
    status:
      blocked || gates.some((g) => g.status === "fail")
        ? "fail"
        : gates.some((g) => g.status !== "pass")
          ? "skipped"
          : "pass",
    scope: scopeLabel,
    workspace,
    changed: Boolean(options.changed),
    at: new Date().toISOString(),
    /** HEAD and changed-file content the gates ran against (task completion checks this). */
    worktree,
    ...(note ? { note } : {}),
    gates,
  };
  locked(root, () => {
    for (const log of logsToWrite) atomic(root, log.rel, log.body);
    atomic(root, ".backstage/quality/report.json", json(report));
    const prev = readHistory(root);
    const nextEntry: HistoryEntry = {
      at: report.at,
      status: report.status,
      scope: report.scope,
      gates: gates.map((g) => ({
        id: g.id,
        status: g.status,
        durationMs: g.durationMs,
      })),
    };
    const merged = [...prev, nextEntry].slice(-200);
    atomic(
      root,
      ".backstage/quality/history.jsonl",
      `${merged.map((e) => JSON.stringify(e)).join("\n")}\n`,
    );
  });
  return report;
}
