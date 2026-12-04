import { basename } from "node:path";
import type { Config } from "../core/config";
import { atomic, json, locked, VERSION } from "../core/io";
import { run } from "../core/process";
import { securityScan } from "../security/scan";
import {
  A11Y_RULES,
  type AccessibilityReport,
  accessibilityScan,
} from "./accessibility";
import {
  applySuppressions,
  COMPLIANCE_SUPPRESSION_POLICY,
  checkLimit,
  countBySeverity,
  DISCLAIMER,
  type EvidenceStatus,
  evidenceStatusFor,
  type Finding,
  fingerprint,
  type InvalidSuppression,
  inChanged,
  maskSensitive,
  rank,
  type ScanOptions,
  SEVERITIES,
  type Severity,
  type SuppressionEntry,
  scopeFiles,
  worstStatus,
} from "./common";
import {
  type Framework,
  factBaseStatus,
  framework,
  frameworks,
  UNCOVERED_REGIMES,
} from "./frameworks";
import { type LicenseReport, licenseScan } from "./licenses";
import { PRIVACY_RULES, type PrivacyInventory, privacyScan } from "./privacy";
import type { WcagBaseline } from "./wcag";

export const LICENSE_RULES = [
  "license-strong-copyleft",
  "license-source-available",
  "license-unknown",
];
export const CHECKS_RUN = [
  ...PRIVACY_RULES.map((r) => r.id),
  ...LICENSE_RULES,
  "secrets-detected",
];

/** Platform-store policies (not statutes); intentionally not mapped to framework controls. */
export const PLATFORM_POLICY_RULES = ["ios-privacy-manifest-missing"];

/** Every rule ID a suppression may reference. */
export const complianceRuleIds = () => [
  ...CHECKS_RUN,
  ...A11Y_RULES.map((r) => r.id),
];

export type ControlStatus = "gap" | "evidence-toward" | "needs-evidence";

export interface ControlRow {
  framework: string;
  control: string;
  ref: string;
  title: string;
  status: ControlStatus;
  automated: "gap-found" | "no-gap-found" | "not-automated";
  findings: number;
  signals: string[];
  verify: string;
  evidence: string;
}

export interface ComplianceReport {
  /** ADR 5 vocabulary: `gap` (at or above failOn), `needs-evidence`, or `no-automated-findings`; never "pass". */
  status: EvidenceStatus;
  failOn: Severity;
  scope: string;
  changedOnly: boolean;
  scannedFiles: number;
  frameworks: {
    selected: string[];
    source: "--framework" | "backstage.yaml" | "unconfirmed";
  };
  findingCount: number;
  truncated: boolean;
  summary: Record<Severity, number>;
  findings: Finding[];
  suppressed: number;
  /** Every suppression in force (rule, path, masked reason, owner, expiry) and how many findings it hid. */
  activeSuppressions: SuppressionEntry[];
  expiredSuppressions: { rule: string; path?: string; expires: string }[];
  /** Suppressions that never apply: filler reason, impossible date, or expiry beyond the horizon. */
  invalidSuppressions: InvalidSuppression[];
  ignoredFiles: { path: string; reason: string }[];
  inventory: PrivacyInventory;
  signals: Record<string, { path: string; line: number }[]>;
  licenses: Omit<LicenseReport, "findings">;
  secrets: { scannedFiles: number; findingCount: number };
  controls: ControlRow[];
  controlSummary: Record<
    string,
    {
      gap: number;
      evidenceToward: number;
      needsEvidence: number;
      total: number;
    }
  >;
  suggestedFrameworks: { id: string; reasons: string[]; selected: boolean }[];
  checksRun: string[];
  notEvaluated: string[];
  uncoveredRegimes: string[];
  factBase: ReturnType<typeof factBaseStatus>;
  disclaimer: string;
}

export function resolveFrameworks(cfg: Config, requested?: string[]) {
  const fromFlag = (requested ?? []).map((s) => s.trim()).filter(Boolean);
  const ids = fromFlag.length ? fromFlag : (cfg.compliance?.frameworks ?? []);
  for (const id of ids) framework(id);
  return {
    selected: [...new Set(ids)],
    source: (fromFlag.length
      ? "--framework"
      : ids.length
        ? "backstage.yaml"
        : "unconfirmed") as ComplianceReport["frameworks"]["source"],
  };
}

function referencesFor(rule: string, scope: Framework[]) {
  const refs: string[] = [];
  for (const f of scope)
    for (const c of f.controls) if (c.rules?.includes(rule)) refs.push(c.ref);
  return [...new Set(refs)];
}

function controlMatrix(
  scope: Framework[],
  findings: Finding[],
  signals: Record<string, unknown[]>,
  a11y?: AccessibilityReport,
) {
  const rows: ControlRow[] = [];
  for (const f of scope)
    for (const c of f.controls) {
      let count = findings.filter((x) => c.rules?.includes(x.rule)).length;
      let automated: ControlRow["automated"] = c.rules?.length
        ? count
          ? "gap-found"
          : "no-gap-found"
        : "not-automated";
      if (c.id.startsWith("wcag-")) {
        const sc = c.id.slice(5);
        if (a11y) {
          const row = a11y.coverage.rows.find((r) => r.sc === sc);
          count = a11y.findings.filter(
            (x) => x.sc.includes(sc) && x.basis === "failure",
          ).length;
          automated = row?.automatedRules.length
            ? count
              ? "gap-found"
              : "no-gap-found"
            : "not-automated";
        } else automated = "not-automated";
      }
      const found = (c.signals ?? []).filter(
        (s) => (signals[s]?.length ?? 0) > 0,
      );
      rows.push({
        framework: f.id,
        control: c.id,
        ref: c.ref,
        title: c.title,
        status: count
          ? "gap"
          : found.length
            ? "evidence-toward"
            : "needs-evidence",
        automated,
        findings: count,
        signals: found,
        verify: c.verify,
        evidence: c.evidence,
      });
    }
  const summary: ComplianceReport["controlSummary"] = {};
  for (const f of scope) {
    const mine = rows.filter((r) => r.framework === f.id);
    summary[f.id] = {
      gap: mine.filter((r) => r.status === "gap").length,
      evidenceToward: mine.filter((r) => r.status === "evidence-toward").length,
      needsEvidence: mine.filter((r) => r.status === "needs-evidence").length,
      total: mine.length,
    };
  }
  return { rows, summary };
}

export function complianceScan(
  root: string,
  cfg: Config,
  options: ScanOptions & {
    frameworks?: string[];
    accessibility?: AccessibilityReport;
  } = {},
): ComplianceReport {
  const limit = checkLimit(options.limit, 500);
  const { selected, source } = resolveFrameworks(cfg, options.frameworks);
  const { scope, files, changed } = scopeFiles(root, cfg, options);
  const privacy = privacyScan(root, files);
  const licenses = licenseScan(root, files);
  const sec = securityScan(root, cfg, {
    workspace: options.workspace,
    limit: 10000,
  });
  const secretFindings: Finding[] = sec.findings.map((s) => ({
    id: fingerprint("secrets-detected", s.path, `${s.rule}:${s.preview}`),
    rule: "secrets-detected",
    severity: "high" as const,
    confidence: "medium" as const,
    path: s.path,
    line: s.line,
    message: `Potential secret (${s.rule})`,
    preview: maskSensitive(s.preview),
    remediation:
      "Remove the secret from source, rotate it, and load it from a secret manager or environment at runtime.",
    references: [],
  }));
  // References come only from frameworks in scope; with none confirmed, findings
  // carry no framework references rather than citing every regime.
  const scopeFrameworks = selected.map(framework);
  const all = inChanged(
    [...privacy.findings, ...licenses.findings, ...secretFindings],
    changed,
  ).map((f) => ({
    ...f,
    message: maskSensitive(f.message, 400),
    preview: maskSensitive(f.preview),
    references: referencesFor(f.rule, scopeFrameworks),
  }));
  const { kept, suppressed, expired, invalid, active } = applySuppressions(
    all,
    cfg.compliance?.suppressions,
    undefined,
    COMPLIANCE_SUPPRESSION_POLICY,
  );
  const ranked = rank(kept);
  const matrix = selected.length
    ? controlMatrix(
        scopeFrameworks,
        ranked,
        privacy.signals,
        options.accessibility,
      )
    : { rows: [], summary: {} };
  const { findings: _licenseFindings, ...licenseSummary } = licenses;
  const notEvaluated = [
    ...privacy.notEvaluated,
    ...licenses.notEvaluated,
    "Runtime behaviour: cookies, storage, and network calls before and after consent require a clean-browser capture.",
    "Hosted infrastructure, cloud console settings, and identity provider configuration outside this repository.",
    "Contracts and records (DPAs, BAAs, SCCs, RoPA accuracy, DPIA conclusions) and organizational controls.",
    "Data in databases, logs, backups, and third-party systems (only source and configuration were read).",
  ];
  if (!selected.length)
    notEvaluated.push(
      "No frameworks confirmed: findings carry no framework references and no control matrix is produced; set compliance.frameworks in backstage.yaml or pass --framework.",
    );
  const failOn = cfg.compliance?.failOn ?? "high";
  return {
    status: evidenceStatusFor(ranked, failOn),
    failOn,
    scope,
    changedOnly: Boolean(options.changed),
    scannedFiles: privacy.scannedFiles,
    frameworks: { selected, source },
    findingCount: ranked.length,
    truncated: privacy.truncated || sec.truncated || ranked.length > limit,
    summary: countBySeverity(ranked),
    findings: ranked.slice(0, limit),
    suppressed: suppressed.length,
    activeSuppressions: active,
    expiredSuppressions: expired.map((s) => ({
      rule: s.rule,
      path: s.path,
      expires: s.expires,
    })),
    invalidSuppressions: invalid,
    ignoredFiles: privacy.ignoredFiles.map((i) => ({
      path: i.path,
      reason: maskSensitive(i.reason),
    })),
    inventory: privacy.inventory,
    signals: privacy.signals,
    licenses: licenseSummary,
    secrets: { scannedFiles: sec.scannedFiles, findingCount: sec.findingCount },
    controls: matrix.rows,
    controlSummary: matrix.summary,
    suggestedFrameworks: privacy.suggestions.map((s) => ({
      ...s,
      selected: selected.includes(s.id),
    })),
    checksRun: CHECKS_RUN,
    notEvaluated,
    uncoveredRegimes: UNCOVERED_REGIMES,
    factBase: factBaseStatus(),
    disclaimer: DISCLAIMER,
  };
}

export function complianceInventory(
  root: string,
  cfg: Config,
  options: ScanOptions = {},
) {
  const { scope, files } = scopeFiles(root, cfg, options);
  const privacy = privacyScan(root, files);
  const licenses = licenseScan(root, files);
  return {
    scope,
    scannedFiles: privacy.scannedFiles,
    inventory: privacy.inventory,
    signals: privacy.signals,
    licenses: {
      projectLicense: licenses.projectLicense,
      counts: licenses.counts,
      unresolved: licenses.unresolved,
      packages: licenses.packages,
    },
    suggestedFrameworks: privacy.suggestions,
    notEvaluated: [...privacy.notEvaluated, ...licenses.notEvaluated],
    disclaimer: DISCLAIMER,
  };
}

export function frameworkSummaries() {
  return frameworks().map((f) => ({
    id: f.id,
    name: f.name,
    kind: f.kind,
    jurisdiction: f.jurisdiction,
    instrument: f.instrument,
    controls: f.controls.length,
    reviewed: f.reviewed,
  }));
}

export function inspectFramework(id: string) {
  const f = framework(id);
  return { ...f, factBase: factBaseStatus(), disclaimer: DISCLAIMER };
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const STATUS_LABEL: Record<ControlStatus, string> = {
  gap: "Gap evidence",
  "evidence-toward": "Evidence toward",
  "needs-evidence": "Needs evidence",
};

/** Renders a reviewer-facing evidence pack; wording never asserts compliance or a pass. */
export function renderEvidence(
  report: ComplianceReport,
  meta: { project: string; commit: string; dirty: number; generated: string },
  a11y?: AccessibilityReport,
) {
  const atOrAbove = SEVERITIES.slice(
    0,
    SEVERITIES.indexOf(report.failOn) + 1,
  ).reduce((sum, sev) => sum + report.summary[sev], 0);
  const out: string[] = [
    "# Compliance Evidence Pack",
    "",
    `> ${report.disclaimer}`,
    "",
    "| Field | Value |",
    "| --- | --- |",
    `| Project | \`${cell(meta.project)}\` |`,
    `| Commit | \`${meta.commit || "unavailable"}\`${meta.dirty ? ` (${meta.dirty} uncommitted change(s))` : ""} |`,
    `| Generated (UTC) | ${meta.generated} |`,
    `| Backstage | ${VERSION} |`,
    `| Fact base reviewed | ${report.factBase.reviewed}${report.factBase.stale ? " (review overdue; verify citations)" : ""} |`,
    `| Frameworks in scope | ${report.frameworks.selected.join(", ") || "none confirmed"} (${report.frameworks.source}) |`,
    `| Scope | \`${cell(report.scope)}\`${report.changedOnly ? " (changed files only)" : ""} · ${report.scannedFiles} files read |`,
    "",
    "## Summary",
    "",
    `Automated findings: ${report.findingCount} (critical ${report.summary.critical}, high ${report.summary.high}, medium ${report.summary.medium}, low ${report.summary.low}). Findings at or above ${report.failOn}: ${atOrAbove}. Suppressed: ${report.suppressed}.`,
    "",
    "A clean automated result means no matching patterns were found; it is not evidence that obligations are met.",
    "",
    "## Findings",
    "",
  ];
  if (!report.findings.length) out.push("No automated findings in scope.", "");
  else {
    out.push(
      "| Severity | Rule | Location | Detail | References |",
      "| --- | --- | --- | --- | --- |",
    );
    for (const f of report.findings.slice(0, 200))
      out.push(
        `| ${f.severity} | \`${f.rule}\` | \`${cell(f.path)}:${f.line}\` | ${cell(f.message)} | ${cell(f.references.slice(0, 4).join("; ") || "—")} |`,
      );
    const listed = Math.min(report.findings.length, 200);
    if (report.findingCount > listed)
      out.push(
        "",
        `${report.findingCount - listed} more finding(s) are not listed (raise --limit or see the JSON report).`,
      );
    out.push("");
  }
  if (report.controls.length) {
    out.push(
      "## Control Matrix",
      "",
      "Statuses: **Gap evidence** (automated finding), **Evidence toward** (supporting signal found; still needs review), **Needs evidence** (manual verification required).",
      "",
    );
    for (const id of report.frameworks.selected) {
      const f = framework(id);
      const s = report.controlSummary[id];
      out.push(
        `### ${f.name}`,
        "",
        `${f.instrument} · gap ${s?.gap ?? 0} · evidence toward ${s?.evidenceToward ?? 0} · needs evidence ${s?.needsEvidence ?? 0}`,
        "",
        "| Reference | Control | Status | Supporting signals |",
        "| --- | --- | --- | --- |",
      );
      for (const r of report.controls.filter((c) => c.framework === id))
        out.push(
          `| ${cell(r.ref)} | ${cell(r.title)} | ${STATUS_LABEL[r.status]}${r.findings ? ` (${r.findings})` : ""} | ${r.signals.join(", ") || "—"} |`,
        );
      out.push("");
    }
  }
  if (a11y) {
    out.push(
      "## Accessibility",
      "",
      `${a11y.standardLabel}: ${a11y.findingCount} automated findings across ${a11y.scannedFiles} files. Criteria with automated checks: ${a11y.coverage.withAutomatedChecks}/${a11y.coverage.criteria}; manual-only: ${a11y.coverage.manualOnly}.`,
      "",
      "| Criterion | Result | Manual test |",
      "| --- | --- | --- |",
    );
    for (const r of a11y.coverage.rows)
      out.push(
        `| ${r.sc} ${cell(r.name)} (${r.level}) | ${r.result}${r.findings ? ` (${r.findings})` : ""} | ${cell(r.manualTest)} |`,
      );
    out.push(
      "",
      "Record each manual test with tester, assistive technology, browser, and date; never mark a criterion as met from automated results alone.",
      "",
    );
  }
  const inv = report.inventory;
  out.push("## Personal Data Inventory", "");
  if (!inv.dataCategories.length)
    out.push("No personal-data field names matched the classifier.", "");
  else {
    out.push(
      "| Category | Sensitive | Fields (sample) |",
      "| --- | --- | --- |",
    );
    for (const c of inv.dataCategories)
      out.push(
        `| ${c.label} | ${c.sensitive ? "yes" : "no"} | ${cell(
          c.fields
            .slice(0, 5)
            .map((x) => `${x.field} (${x.path}:${x.line})`)
            .join(", "),
        )} |`,
      );
    out.push("");
  }
  out.push("### Processors and Third Parties", "");
  if (!inv.processors.length)
    out.push("No known processor SDKs or hosts detected.", "");
  else {
    out.push(
      "| Processor | Category | Client-side | First evidence |",
      "| --- | --- | --- | --- |",
    );
    for (const p of inv.processors)
      out.push(
        `| ${cell(p.name)} | ${p.category} | ${p.clientSide ? "yes" : "no"} | \`${cell(p.evidence[0]?.path ?? "")}:${p.evidence[0]?.line ?? ""}\` (${cell(p.evidence[0]?.via ?? "")}) |`,
      );
    out.push("");
  }
  out.push(
    `Consent managers: ${inv.consentManagers.map((c) => c.name).join(", ") || "none detected"}. Locales: ${inv.locales.join(", ") || "none detected"}. Mobile permissions: ${inv.permissions.length}.`,
    "",
  );
  out.push(
    "## Licenses",
    "",
    `Project license: ${report.licenses.projectLicense ?? "not declared in package.json"}. Direct npm dependencies classified: permissive ${report.licenses.counts.permissive}, weak copyleft ${report.licenses.counts["weak-copyleft"]}, strong copyleft ${report.licenses.counts["strong-copyleft"]}, source-available ${report.licenses.counts["source-available"]}, unknown ${report.licenses.counts.unknown}; unresolved ${report.licenses.unresolved}.`,
    "",
  );
  if (report.suggestedFrameworks.length) {
    out.push(
      "## Applicability Suggestions (not applied)",
      "",
      "Confirm with counsel before adding to `compliance.frameworks`; suggestions come from code signals, never from hosting location.",
      "",
    );
    for (const s of report.suggestedFrameworks)
      out.push(
        `- \`${s.id}\`${s.selected ? " (already selected)" : ""}: ${s.reasons.join("; ")}`,
      );
    out.push("");
  }
  out.push(
    "## Checks Run",
    "",
    report.checksRun.map((c) => `\`${c}\``).join(", "),
    "",
  );
  if (a11y)
    out.push(
      `Accessibility checks: ${a11y.checksRun.map((c) => `\`${c}\``).join(", ")}`,
      "",
    );
  out.push(
    "## Not Evaluated",
    "",
    ...report.notEvaluated.map((n) => `- ${n}`),
    ...(a11y ? a11y.notEvaluated.map((n) => `- ${n}`) : []),
    "",
  );
  out.push(
    "## Regimes Not Modelled",
    "",
    report.uncoveredRegimes.join(", "),
    "",
  );
  const ignored = [...report.ignoredFiles, ...(a11y?.ignoredFiles ?? [])];
  if (ignored.length)
    out.push(
      "## Files Excluded by Marker",
      "",
      ...[...new Map(ignored.map((i) => [i.path, i])).values()].map(
        (i) => `- \`${cell(i.path)}\`: ${cell(maskSensitive(i.reason))}`,
      ),
      "",
    );
  out.push(...suppressionSection(report, a11y));
  out.push(
    "## Review and Sign-off",
    "",
    "Complete only after a person has reviewed this pack. Leave blank otherwise.",
    "",
    "- Reviewed by: ____________________  Date: ____________",
    "- Counsel / DPO / QSA / accessibility specialist consulted: ____________________",
    "- Decisions and accepted risks: ____________________",
    "",
  );
  return out.join("\n");
}

/** Merges compliance and accessibility suppression lists, which come from the same configuration. */
function mergedSuppressions(
  report: ComplianceReport,
  a11y?: AccessibilityReport,
) {
  const key = (s: { rule: string; path?: string; expires: string }) =>
    `${s.rule}\0${s.path ?? ""}\0${s.expires}`;
  const active = new Map<string, SuppressionEntry>();
  for (const s of [
    ...report.activeSuppressions,
    ...(a11y?.activeSuppressions ?? []),
  ]) {
    const k = `${key(s)}\0${s.reason}`;
    const cur = active.get(k);
    active.set(k, cur ? { ...cur, matched: cur.matched + s.matched } : s);
  }
  const unique = <T extends { rule: string; path?: string; expires: string }>(
    list: T[],
  ) => [...new Map(list.map((s) => [key(s), s])).values()];
  return {
    active: [...active.values()],
    expired: unique([
      ...report.expiredSuppressions,
      ...(a11y?.expiredSuppressions ?? []),
    ]),
    invalid: unique([
      ...report.invalidSuppressions,
      ...(a11y?.invalidSuppressions ?? []),
    ]),
    suppressed: report.suppressed + (a11y?.suppressed ?? 0),
  };
}

/** Lists every suppression in force with its reason, owner, and expiry, plus expired and invalid entries. */
function suppressionSection(
  report: ComplianceReport,
  a11y?: AccessibilityReport,
) {
  const s = mergedSuppressions(report, a11y);
  const out = [
    "## Suppressions",
    "",
    `Findings hidden by active suppressions: ${s.suppressed}. Expiry dates apply through the end of that day in local time; entries may run at most one year ahead.`,
    "",
  ];
  if (!s.active.length) out.push("No active suppressions.", "");
  else
    out.push(
      "| Rule | Path | Reason | Owner | Expires | Findings hidden |",
      "| --- | --- | --- | --- | --- | ---: |",
      ...s.active.map(
        (x) =>
          `| \`${x.rule}\` | ${x.path ? `\`${cell(x.path)}\`` : "all paths"} | ${cell(x.reason)} | ${cell(x.owner ?? "—")} | ${x.expires} | ${x.matched} |`,
      ),
      "",
    );
  if (s.expired.length)
    out.push(
      `Expired (no longer suppressing): ${s.expired.map((x) => `${x.rule}${x.path ? ` @ ${x.path}` : ""} (expired ${x.expires})`).join(", ")}.`,
      "",
    );
  if (s.invalid.length)
    out.push(
      "Invalid (never applied):",
      "",
      ...s.invalid.map(
        (x) =>
          `- \`${x.rule}\`${x.path ? ` @ \`${cell(x.path)}\`` : ""} (expires ${cell(x.expires)}): ${x.problems.join("; ")}`,
      ),
      "",
    );
  return out;
}

function gitMeta(root: string) {
  const commit = run("git", ["rev-parse", "HEAD"], root).out.trim();
  const dirty = run("git", ["status", "--porcelain"], root)
    .out.split("\n")
    .filter((l) => l.trim()).length;
  return { commit, dirty };
}

function strongestBaseline(
  selected: string[],
  cfg: Config,
): WcagBaseline | undefined {
  const fromFrameworks = selected
    .map(framework)
    .map((f) => f.wcag)
    .filter(Boolean) as WcagBaseline[];
  const all = [
    ...fromFrameworks,
    ...(cfg.compliance?.accessibility ? [cfg.compliance.accessibility] : []),
  ];
  if (!all.length) return undefined;
  return (["wcag22", "wcag21", "wcag20"] as WcagBaseline[]).find((b) =>
    all.includes(b),
  );
}

/** Runs the scans, then writes JSON and Markdown evidence into private `.backstage/compliance/` state. */
export function complianceEvidence(
  root: string,
  cfg: Config,
  options: ScanOptions & { frameworks?: string[] } = {},
) {
  const { selected } = resolveFrameworks(cfg, options.frameworks);
  const baseline = strongestBaseline(selected, cfg);
  const a11y = baseline
    ? accessibilityScan(root, cfg, { ...options, standard: baseline })
    : undefined;
  const report = complianceScan(root, cfg, { ...options, accessibility: a11y });
  const generated = new Date().toISOString();
  const meta = { project: basename(root), generated, ...gitMeta(root) };
  const markdown = renderEvidence(report, meta, a11y);
  const stamp = generated.replace(/[:.]/g, "-");
  const md = `.backstage/compliance/evidence-${stamp}.md`;
  const data = `.backstage/compliance/evidence-${stamp}.json`;
  locked(root, () => {
    atomic(root, md, markdown);
    atomic(
      root,
      data,
      json({
        meta: { ...meta, backstage: VERSION },
        report,
        accessibility: a11y ?? null,
      }),
    );
  });
  return {
    status: worstStatus(report.status, a11y?.status ?? report.status),
    markdown: md,
    json: data,
    frameworks: report.frameworks,
    summary: report.summary,
    accessibility: a11y
      ? {
          standard: a11y.standard,
          findingCount: a11y.findingCount,
          summary: a11y.summary,
        }
      : null,
    controlSummary: report.controlSummary,
    next: `Review ${md}, then record it with: backstage workflows complete <task> --evidence ${md}`,
    disclaimer: DISCLAIMER,
  };
}
