import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Config, settings } from "../core/config";
import { run } from "../core/process";
import { checkArchitecture } from "../quality/architecture";
import { withStoreReadOnly } from "../storage/db";
import { checkContracts } from "./contracts";
import { analyzeTaintPaths, auditConcurrencyAndSafety } from "./dataflow";
import { resolveStoreRoot } from "./graph";

export interface ReviewFinding {
  rule:
    | "untested_high_fan_in"
    | "high_complexity"
    | "taint_risk"
    | "concurrency_risk"
    | "contract_drift"
    | "architecture_boundary"
    | "cochange_missing"
    | "dead_export";
  severity: "critical" | "high" | "medium" | "low";
  filePath: string;
  line?: number;
  symbol?: string;
  message: string;
  suggestion: string;
}

export interface ReviewReport {
  baseRef: string | null;
  verdict: "approve" | "comment" | "request_changes";
  riskScore: number;
  changedFiles: string[];
  owners: { pattern: string; owners: string[]; matchedFiles: string[] }[];
  metrics: {
    filesChanged: number;
    symbolsChanged: number;
    affectedCallers: number;
    highChurnFiles: string[];
    missingCoChangePartners: {
      file: string;
      partner: string;
      commits: number;
    }[];
  };
  findings: ReviewFinding[];
}

export interface VerifyChangeReport {
  status: "pass" | "warn" | "fail";
  changedFiles: string[];
  riskScore: number;
  findings: ReviewFinding[];
  summary: string;
}

function discoverChangedFiles(root: string, baseRef?: string): string[] {
  const args = baseRef
    ? ["diff", "--name-only", `${baseRef}...HEAD`]
    : ["status", "--porcelain"];
  const res = run("git", args, root, 4_000);
  if (res.status !== "pass") return [];
  const out = new Set<string>();
  for (const raw of res.out.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const file = baseRef
      ? raw.trim()
      : (raw.slice(3).trim().split(" -> ").pop() ?? "");
    if (file && !file.startsWith(".backstage/")) {
      out.add(file.replace(/\\/g, "/"));
    }
  }
  return [...out].sort();
}

function parseCodeowners(
  root: string,
  changedFiles: string[],
): ReviewReport["owners"] {
  const candidates = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"];
  let content = "";
  for (const rel of candidates) {
    const abs = resolve(root, rel);
    if (existsSync(abs)) {
      try {
        content = readFileSync(abs, "utf8");
        break;
      } catch {}
    }
  }
  if (!content) return [];

  const rules: { pattern: string; re: RegExp; owners: string[] }[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    const pattern = parts[0];
    const owners = parts
      .slice(1)
      .filter((o) => o.startsWith("@") || o.includes("@"));
    if (!pattern || owners.length === 0) continue;
    const norm = pattern.replace(/^\//, "");
    const regexStr = norm
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, ".*")
      .replace(/\*/g, "[^/]*");
    const re = norm.endsWith("/")
      ? new RegExp(`^${regexStr}`)
      : new RegExp(`(?:^|/)${regexStr}$`);
    rules.push({ pattern, re, owners });
  }

  const matched = new Map<string, { owners: string[]; files: Set<string> }>();
  for (const file of changedFiles) {
    // Last matching CODEOWNERS rule wins (GitHub semantics)
    let winner: (typeof rules)[number] | null = null;
    for (const r of rules) {
      if (r.re.test(file)) winner = r;
    }
    if (winner) {
      const entry = matched.get(winner.pattern) ?? {
        owners: winner.owners,
        files: new Set<string>(),
      };
      entry.files.add(file);
      matched.set(winner.pattern, entry);
    }
  }

  return [...matched.entries()].map(([pattern, v]) => ({
    pattern,
    owners: v.owners,
    matchedFiles: [...v.files].sort(),
  }));
}

function findMissingCoChangePartners(
  root: string,
  changedFiles: string[],
): { file: string; partner: string; commits: number }[] {
  if (changedFiles.length === 0) return [];
  const changedSet = new Set(changedFiles);
  const res = run(
    "git",
    ["log", "-n", "120", "--name-only", "--pretty=format:---"],
    root,
    4_000,
  );
  if (res.status !== "pass") return [];

  const counts = new Map<string, Map<string, number>>();
  let batch: string[] = [];
  const flush = () => {
    if (batch.length >= 2 && batch.length <= 20) {
      for (const f of batch) {
        if (!changedSet.has(f)) continue;
        let m = counts.get(f);
        if (!m) {
          m = new Map<string, number>();
          counts.set(f, m);
        }
        for (const p of batch) {
          if (p === f || changedSet.has(p)) continue;
          m.set(p, (m.get(p) ?? 0) + 1);
        }
      }
    }
    batch = [];
  };

  for (const raw of res.out.split(/\r?\n/)) {
    const t = raw.trim();
    if (t === "---") flush();
    else if (t) batch.push(t.replace(/\\/g, "/"));
  }
  flush();

  const missing: { file: string; partner: string; commits: number }[] = [];
  for (const [file, partners] of counts) {
    for (const [partner, commits] of partners) {
      if (commits >= 3) {
        missing.push({ file, partner, commits });
      }
    }
  }
  return missing.sort((a, b) => b.commits - a.commits).slice(0, 12);
}

/**
 * Deterministic, graph-grounded PR / branch review rulepack.
 * Evaluates changed files against the call graph, test coverage, taint/concurrency
 * CPG-lite facts, cross-service contracts, architecture boundaries, git co-change
 * coupling, and CODEOWNERS. Read-only.
 */
export function reviewChanges(
  root: string,
  options: { baseRef?: string; files?: string[]; cfg?: Config } = {},
): ReviewReport {
  const cfg = options.cfg ?? settings(root);
  const changedFiles =
    options.files && options.files.length > 0
      ? options.files.map((f) => f.replace(/\\/g, "/").replace(/^\.\//, ""))
      : discoverChangedFiles(root, options.baseRef);
  const changedSet = new Set(changedFiles);
  const findings: ReviewFinding[] = [];
  const highChurnFiles: string[] = [];
  let symbolsChanged = 0;
  let affectedCallers = 0;

  const { storeRoot } = resolveStoreRoot(root);
  if (changedFiles.length > 0) {
    withStoreReadOnly(storeRoot, (db) => {
      const symStmt = db.query(
        "SELECT id, name, kind, start_line, complexity, is_test, is_exported FROM symbols WHERE file_path = ?",
      );
      const callerStmt = db.query(
        "SELECT caller_file FROM reach WHERE target_id = ?",
      );
      const fileStmt = db.query(
        "SELECT cochange_count FROM files WHERE path = ?",
      );

      for (const file of changedFiles) {
        const frow = fileStmt.get(file) as { cochange_count?: number } | null;
        if ((frow?.cochange_count ?? 0) >= 8) highChurnFiles.push(file);

        const syms = symStmt.all(file) as {
          id: string;
          name: string;
          kind: string;
          start_line: number;
          complexity: number;
          is_test: number;
          is_exported: number;
        }[];
        symbolsChanged += syms.length;

        for (const s of syms) {
          if (s.is_test === 1) continue;
          const callers = callerStmt.all(s.id) as { caller_file: string }[];
          affectedCallers += callers.length;
          const hasTestCaller = callers.some((c) =>
            /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.|_test\./i.test(
              c.caller_file,
            ),
          );

          if (callers.length >= 3 && !hasTestCaller) {
            findings.push({
              rule: "untested_high_fan_in",
              severity: callers.length >= 8 ? "high" : "medium",
              filePath: file,
              line: s.start_line,
              symbol: s.name,
              message: `Symbol '${s.name}' has ${callers.length} transitive callers but no test caller in the graph.`,
              suggestion: `Add targeted unit/integration test coverage for ${s.name}.`,
            });
          }

          if (s.complexity >= 20) {
            findings.push({
              rule: "high_complexity",
              severity: s.complexity >= 35 ? "high" : "medium",
              filePath: file,
              line: s.start_line,
              symbol: s.name,
              message: `Symbol '${s.name}' has high cyclomatic complexity (${s.complexity}).`,
              suggestion: `Extract cohesive helper functions to keep control flow auditable.`,
            });
          }
        }
      }
    });

    // Taint & concurrency checks scoped to changed files
    for (const file of changedFiles.slice(0, 40)) {
      const taint = analyzeTaintPaths(root, { file, limit: 10 });
      for (const t of taint.findings) {
        findings.push({
          rule: "taint_risk",
          severity: t.severity === "high" ? "critical" : "high",
          filePath: t.sink.filePath,
          line: t.sink.line,
          message: `Tainted data from ${t.source.expr} (${t.source.filePath}:${t.source.line}) reaches sink ${t.sink.expr}.`,
          suggestion: t.guidance,
        });
      }
      const conc = auditConcurrencyAndSafety(root, { file, limit: 10 });
      for (const c of conc.findings) {
        findings.push({
          rule: "concurrency_risk",
          severity: c.severity === "high" ? "high" : "medium",
          filePath: c.filePath,
          line: c.line,
          message: c.detail,
          suggestion:
            c.category === "unclosed_channels"
              ? "Ensure opened streams/channels are closed in a finally/defer block."
              : c.category === "race_writes"
                ? "Avoid mutating shared module-level state across async boundaries; pass local state or synchronize."
                : "Replace unsafe primitive with a safe bounded alternative.",
        });
      }
    }

    // Contract drift on changed files
    const contracts = checkContracts(root);
    for (const m of contracts.mismatches) {
      if (m.severity === "info" || !changedSet.has(m.filePath)) continue;
      findings.push({
        rule: "contract_drift",
        severity: m.severity === "high" ? "high" : "medium",
        filePath: m.filePath,
        line: m.line,
        message: m.message,
        suggestion:
          "Align provider and consumer contract definitions or update the OpenAPI/schema spec.",
      });
    }

    // Architecture boundary rules on changed files
    if (
      cfg.architecture?.layers?.length ||
      cfg.architecture?.denyCallersOutside?.length ||
      cfg.architecture?.maxFanOut
    ) {
      const archRes = checkArchitecture(root, cfg);
      for (const v of archRes.violations) {
        if (!changedSet.has(v.file)) continue;
        findings.push({
          rule: "architecture_boundary",
          severity: "high",
          filePath: v.file,
          line: v.line,
          message: `Architecture rule '${v.rule}' violated: ${v.detail}`,
          suggestion:
            "Route this dependency through an approved boundary interface.",
        });
      }
    }
  }

  const missingCoChangePartners = findMissingCoChangePartners(
    root,
    changedFiles,
  );
  for (const pair of missingCoChangePartners.slice(0, 5)) {
    findings.push({
      rule: "cochange_missing",
      severity: "low",
      filePath: pair.file,
      message: `${pair.file} co-changed with ${pair.partner} in ${pair.commits} recent commits, but ${pair.partner} was not updated.`,
      suggestion: `Verify whether ${pair.partner} needs a corresponding update.`,
    });
  }

  const owners = parseCodeowners(root, changedFiles);

  const severityWeight: Record<ReviewFinding["severity"], number> = {
    critical: 30,
    high: 18,
    medium: 8,
    low: 3,
  };
  const riskScore = Math.min(
    100,
    findings.reduce((sum, f) => sum + severityWeight[f.severity], 0) +
      Math.min(15, highChurnFiles.length * 4),
  );

  const hasCriticalOrHigh = findings.some(
    (f) => f.severity === "critical" || f.severity === "high",
  );
  const verdict: ReviewReport["verdict"] = hasCriticalOrHigh
    ? "request_changes"
    : findings.length > 0
      ? "comment"
      : "approve";

  return {
    baseRef: options.baseRef ?? null,
    verdict,
    riskScore,
    changedFiles,
    owners,
    metrics: {
      filesChanged: changedFiles.length,
      symbolsChanged,
      affectedCallers,
      highChurnFiles,
      missingCoChangePartners,
    },
    findings,
  };
}

/**
 * Fast pre-commit / post-edit verification pass summarizing whether current
 * local edits pass graph, taint, contract, and architecture checks.
 */
export function verifyChange(
  root: string,
  options: { baseRef?: string; files?: string[]; cfg?: Config } = {},
): VerifyChangeReport {
  const report = reviewChanges(root, options);
  const status: VerifyChangeReport["status"] =
    report.verdict === "request_changes"
      ? "fail"
      : report.verdict === "comment"
        ? "warn"
        : "pass";
  const summary =
    report.changedFiles.length === 0
      ? "No changed files detected."
      : `Verified ${report.changedFiles.length} file(s): ${report.findings.length} finding(s), risk=${report.riskScore}/100 (${status}).`;
  return {
    status,
    changedFiles: report.changedFiles,
    riskScore: report.riskScore,
    findings: report.findings,
    summary,
  };
}
