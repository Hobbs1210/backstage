import { readFileSync } from "node:fs";
import ignore from "ignore";
import type { Config } from "../core/config";
import { changedFiles, files } from "../core/files";
import { digest, scoped } from "../core/io";
import { redact } from "../core/process";

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type Confidence = "high" | "medium" | "low";
export const SEVERITIES: Severity[] = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
];

/** One located, redacted, reproducible observation produced by a rule. */
export interface Finding {
  /** Stable fingerprint of rule + path + normalized line content (no counts, no line numbers). */
  id: string;
  rule: string;
  severity: Severity;
  confidence: Confidence;
  path: string;
  line: number;
  message: string;
  /** Masked excerpt; personal data and secrets are never echoed. */
  preview: string;
  remediation: string;
  references: string[];
}

export interface Suppression {
  rule: string;
  path?: string;
  reason: string;
  owner?: string;
  expires: string;
}

export interface ScanOptions {
  workspace?: string;
  limit?: number;
  changed?: boolean;
}

export const DISCLAIMER =
  "Engineering evidence only: not legal advice, not an audit opinion, and not a compliance attestation. Automated checks cover a subset of obligations; confirm applicability and conclusions with qualified counsel, your DPO, QSA, or accessibility specialist.";

const EXAMPLE_PAN = new Set([
  "4111111111111111",
  "4242424242424242",
  "4012888888881881",
  "4000056655665556",
  "4000000000000002",
  "4000000000000077",
  "5555555555554444",
  "5105105105105100",
  "5200828282828210",
  "2223003122003222",
  "378282246310005",
  "371449635398431",
  "6011111111111117",
  "6011000990139424",
  "3530111333300000",
  "3566002020360505",
  "30569309025904",
  "38520000023237",
  "36227206271667",
]);

/** Card brands with their IIN prefixes and issued PAN lengths. */
const BRANDS: [RegExp, number[]][] = [
  [/^4/, [16, 19]],
  [/^(?:5[1-5]|2(?:2[2-9]|[3-6]\d|7[01]|720))/, [16]],
  [/^3[47]/, [15]],
  [/^6(?:011|5|4[4-9])/, [16, 17, 18, 19]],
  [/^35(?:2[89]|[3-8]\d)/, [16, 17, 18, 19]],
  [/^3(?:0[0-5]|[689])/, [14, 16, 17, 18, 19]],
];

/** True when a candidate passes Luhn, matches a card brand's IIN and issued length, and is not a published test number. */
export function isLikelyPan(candidate: string) {
  const digits = candidate.replace(/[\s-]/g, "");
  if (!/^\d{14,19}$/.test(digits) || EXAMPLE_PAN.has(digits)) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  if (
    !BRANDS.some(
      ([iin, lengths]) => iin.test(digits) && lengths.includes(digits.length),
    )
  )
    return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Longest input a preview masks; matches the 2000-character cap of line-based rules. */
export const PREVIEW_INPUT_CAP = 2000;
const TOKEN_BREAK = /[\s"'`,;()<>[\]{}|]/;

/**
 * Caps text at `PREVIEW_INPUT_CAP` without leaving a partial token at the cut,
 * so truncation can never expose the start of a secret that redaction would
 * only recognise in full.
 */
function capForPreview(text: string) {
  if (text.length <= PREVIEW_INPUT_CAP) return text;
  let end = PREVIEW_INPUT_CAP;
  while (end > 0 && !TOKEN_BREAK.test(text[end])) end--;
  return `${text.slice(0, end)} …`;
}

/**
 * Personal-data patterns. Every quantifier is bounded so masking stays linear on
 * pathological input (for example a 400 KB SQL line with no `@`).
 * - Phone numbers: `+`/`00` international forms, and North American forms such as
 *   555-010-0100, (555) 010-0199, and 555.010.0100 (10 digits with separators).
 * - SSNs: dashed or spaced 3-2-4 groups always; a bare 9-digit run only when an
 *   SSN keyword (ssn, social security, itin, tin) precedes it on the same line.
 * Masking is deliberately eager: an over-masked preview is acceptable, a leak is not.
 */
export const PII_PATTERNS: [RegExp, string][] = [
  [
    /[A-Z0-9._%+-]{1,64}@[A-Z0-9-]{1,63}(?:\.[A-Z0-9-]{1,63}){0,8}\.[A-Z]{2,24}/gi,
    "[EMAIL]",
  ],
  [/\b\d{3}([- ])\d{2}\1\d{4}\b/g, "[SSN]"],
  [
    /(\b(?:ssn|social[ _-]?security(?:[ _-]?(?:number|num|no))?|itin|tin)\b[^\d\n]{0,24})\d{9}\b/gi,
    "$1[SSN]",
  ],
  [
    /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g,
    "[IBAN]",
  ],
  [/(?<![\w#+])(?:\+|\b00)\d[\d ().-]{6,20}\d\b/g, "[PHONE]"],
  [/\b(?:\d[ -]?){12,18}\d\b/g, "[NUMBER]"],
  [
    /(?<![\w#+.-])(?:\(\d{3}\)[ .-]?|\b\d{3}[ .-])\d{3}[ .-]\d{4}\b(?![.-]\d)/g,
    "[PHONE]",
  ],
  // Credentials passed as CLI flags (curl -u user:pass, --user=...), which carry no key name.
  [/(\s-u\s{1,8}|--user[\s=]{1,8})\S{1,512}/g, "$1[REDACTED]"],
];

/**
 * Masks secrets (via the shared `redact` from core/process, the single source of
 * truth for credential formats) and personal data, so findings never echo matched
 * values. Input is capped at `PREVIEW_INPUT_CAP` characters and the result at `max`.
 */
export function maskSensitive(text: string, max = 160) {
  let out = redact(capForPreview(text));
  for (const [re, to] of PII_PATTERNS) out = out.replace(re, to);
  return out.replace(/\s+/g, " ").trim().slice(0, max);
}

export function fingerprint(rule: string, path: string, snippet: string) {
  return digest(
    `${rule}\0${path}\0${snippet.replace(/\s+/g, " ").trim().slice(0, 400)}`,
  ).slice(0, 16);
}

/**
 * Issues stable fingerprints that stay distinct for repeated identical snippets:
 * the occurrence index of a rule + path + snippet replaces line numbers, so IDs
 * survive unrelated edits while identical lines remain separate findings.
 */
export function fingerprinter() {
  const occurrences = new Map<string, number>();
  return (rule: string, path: string, snippet: string) => {
    const key = `${rule}\0${path}\0${snippet}`;
    const n = occurrences.get(key) ?? 0;
    occurrences.set(key, n + 1);
    return fingerprint(rule, path, n ? `${snippet}#${n}` : snippet);
  };
}

/** Hard ceiling on findings collected before ranking; the user limit applies after ranking. */
export const COLLECTION_CAP = 20000;

export function lineLocator(text: string) {
  const starts = [0];
  for (let i = 0; i < text.length; i++)
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (offset: number) => {
    let lo = 0,
      hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

export function readText(root: string, rel: string) {
  const buf = readFileSync(scoped(root, rel));
  if (buf.includes(0)) return null;
  return buf.toString("utf8");
}

// The reason must sit on the marker's own line: `[ \t]` never crosses a newline.
const IGNORE_MARKER =
  /backstage-compliance-ignore-file:[ \t]*([^\r\n*]{8,200}?)[ \t]*(?:\*\/|-->|\r?$)/m;

/** True when free text states something: at least two words of two or more letters. */
export function isMeaningfulReason(reason: string | undefined | null) {
  return (reason?.trim().match(/\p{L}{2,}/gu) ?? []).length >= 2;
}

/**
 * Returns the stated reason, masked, when a file opts out of compliance rules with
 * `backstage-compliance-ignore-file: <reason>` in its first 10 lines (for rule
 * catalogs and synthetic fixtures). The reason must be on the marker's line and
 * contain at least two words; otherwise the marker is ignored and the file is
 * scanned. Ignored files are always listed in reports.
 */
export function ignoreReason(text: string) {
  const head = text.split("\n", 10).join("\n");
  const reason = IGNORE_MARKER.exec(head)?.[1]?.trim();
  return reason && isMeaningfulReason(reason) ? maskSensitive(reason) : null;
}

const TEST_PATH =
  /(?:^|\/)(?:__tests__|__mocks__|__fixtures__|fixtures?|tests?|spec|specs|e2e|cypress|playwright|stories|storybook)\/|\.(?:test|spec|stories|story|cy|e2e|e2e-spec|bench|test-d|spec-d)\.[a-z0-9]+$/i;
export const isTestPath = (path: string) => TEST_PATH.test(path);

/** Eligible project files honoring exclusions, workspace scope, and optional changed-file mode. */
/**
 * Eligible files in scope. Scans always read the whole scope for context (consent
 * managers, reduced-motion support, notices); in changed mode `changed` lists the
 * uncommitted working-tree files whose findings are reported.
 */
export function scopeFiles(root: string, cfg: Config, options: ScanOptions) {
  const ws = options.workspace?.replace(/\/+$/, "");
  if (ws && ws !== ".") scoped(root, ws);
  const all = files(root, cfg.exclude).filter(
    (p) => !ws || ws === "." || p === ws || p.startsWith(`${ws}/`),
  );
  const changed = options.changed ? new Set(changedFiles(root)) : null;
  return { scope: ws ?? ".", files: all, changed };
}

/** Keeps only findings located in changed files when changed mode is active. */
export function inChanged<T extends { path: string }>(
  findings: T[],
  changed: Set<string> | null,
) {
  return changed ? findings.filter((f) => changed.has(f.path)) : findings;
}

export function checkLimit(limit: number | undefined, fallback: number) {
  const value = limit ?? fallback;
  if (!Number.isInteger(value) || value < 1 || value > 10000)
    throw Error("Supply a scan limit between 1 and 10000");
  return value;
}

/** Longest a suppression may stay in force: its expiry must fall within this many days of today. */
export const SUPPRESSION_MAX_DAYS = 366;

/**
 * Today's date in the local time zone of the machine running the scan, as
 * `YYYY-MM-DD`. Suppression expiry dates are compared in local project time:
 * an entry expiring on 2027-02-28 applies through the end of that local day.
 */
export function localToday(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Days since the epoch for a real calendar date `YYYY-MM-DD`, or null for anything else (such as 2026-19-99). */
export function calendarDay(value: unknown) {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (
    back.getUTCFullYear() !== y ||
    back.getUTCMonth() !== mo - 1 ||
    back.getUTCDate() !== d
  )
    return null;
  return t / 86_400_000;
}

export interface SuppressionPolicy {
  /** Reject expiries more than this many days after today. */
  maxDays?: number;
  /** Reject filler reasons (fewer than two words). */
  requireReason?: boolean;
}

/** Compliance and accessibility suppressions: a stated reason and at most one year in force. */
export const COMPLIANCE_SUPPRESSION_POLICY: SuppressionPolicy = {
  maxDays: SUPPRESSION_MAX_DAYS,
  requireReason: true,
};

/**
 * Problems that keep a suppression from applying: an expiry that is not a real
 * calendar date and, under a policy, a filler reason or an expiry beyond the
 * maximum horizon. Already-expired entries are not problems here; they are
 * reported separately as expired.
 */
export function suppressionProblems(
  s: Suppression,
  today = localToday(),
  policy: SuppressionPolicy = COMPLIANCE_SUPPRESSION_POLICY,
) {
  const problems: string[] = [];
  if (policy.requireReason && !isMeaningfulReason(s.reason))
    problems.push("reason must state why in at least two words");
  const day = calendarDay(s.expires);
  const now = calendarDay(today);
  if (day === null)
    problems.push("expires must be a real calendar date (YYYY-MM-DD)");
  else if (
    policy.maxDays !== undefined &&
    now !== null &&
    day - now > policy.maxDays
  )
    problems.push(
      `expires must be within ${policy.maxDays} days of today (${today})`,
    );
  return problems;
}

export interface SuppressionEntry {
  rule: string;
  path?: string;
  reason: string;
  owner?: string;
  expires: string;
  /** Findings this entry hid in this report. */
  matched: number;
}

export interface InvalidSuppression {
  rule: string;
  path?: string;
  expires: string;
  problems: string[];
}

/** Report-facing copy of a suppression; free text is masked like every other output. */
function entry(s: Suppression, matched: number): SuppressionEntry {
  return {
    rule: s.rule,
    ...(s.path ? { path: s.path } : {}),
    reason: maskSensitive(String(s.reason ?? "")),
    ...(s.owner ? { owner: maskSensitive(s.owner) } : {}),
    expires: String(s.expires),
    matched,
  };
}

/**
 * Applies reasoned, expiring suppressions. Entries with impossible dates (and,
 * under a policy, filler reasons or expiries beyond the horizon) never apply and
 * are reported as invalid; expired entries stop suppressing and are reported as
 * expired; every active entry is listed with how many findings it hid. `today`
 * is the local calendar date, so an entry applies through the end of its expiry day.
 */
export function applySuppressions<T extends Finding>(
  findings: T[],
  suppressions: Suppression[] = [],
  today = localToday(),
  policy: SuppressionPolicy = {},
) {
  const invalid: InvalidSuppression[] = [];
  const valid: Suppression[] = [];
  for (const s of suppressions) {
    const problems = suppressionProblems(s, today, policy);
    if (problems.length)
      invalid.push({
        rule: s.rule,
        ...(s.path ? { path: s.path } : {}),
        expires: String(s.expires),
        problems,
      });
    else valid.push(s);
  }
  const active = valid.filter((s) => s.expires >= today);
  const expired = valid.filter((s) => s.expires < today);
  const matched = new Map<Suppression, number>();
  const kept: T[] = [];
  const suppressed: (T & { suppression: Suppression })[] = [];
  for (const f of findings) {
    const match = active.find(
      (s) =>
        s.rule === f.rule &&
        (!s.path || s.path === f.path || ignore().add(s.path).ignores(f.path)),
    );
    if (match) {
      suppressed.push({ ...f, suppression: match });
      matched.set(match, (matched.get(match) ?? 0) + 1);
    } else kept.push(f);
  }
  return {
    kept,
    suppressed,
    expired,
    invalid,
    active: active.map((s) => entry(s, matched.get(s) ?? 0)),
  };
}

export function rank(findings: Finding[]) {
  return [...findings].sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
      a.path.localeCompare(b.path) ||
      a.line - b.line,
  );
}

export function countBySeverity(findings: Finding[]) {
  const counts: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  for (const f of findings) counts[f.severity]++;
  return counts;
}

/**
 * Overall result of a compliance or accessibility scan, in ADR 5 vocabulary (never
 * "pass" or "compliant"):
 * - `gap`: findings at or above `failOn` (the CLI exits 1);
 * - `needs-evidence`: only findings below `failOn`, or advisory findings, which a
 *   reviewer still has to assess;
 * - `no-automated-findings`: nothing matched; manual verification is still required.
 */
export type EvidenceStatus = "gap" | "needs-evidence" | "no-automated-findings";
export const EVIDENCE_STATUSES: EvidenceStatus[] = [
  "gap",
  "needs-evidence",
  "no-automated-findings",
];

/**
 * `gating` are the findings that count against `failOn`; `all` are every reported
 * finding (including advisory ones), which keep a clean result from being claimed.
 */
export function evidenceStatusFor(
  gating: Finding[],
  failOn: Severity = "high",
  all: Finding[] = gating,
): EvidenceStatus {
  const threshold = SEVERITIES.indexOf(failOn);
  if (gating.some((f) => SEVERITIES.indexOf(f.severity) <= threshold))
    return "gap";
  return all.length ? "needs-evidence" : "no-automated-findings";
}

/** The more serious of several evidence statuses. */
export function worstStatus(...statuses: EvidenceStatus[]): EvidenceStatus {
  return (
    EVIDENCE_STATUSES.find((s) => statuses.includes(s)) ??
    "no-automated-findings"
  );
}

/** Pass/warn/fail status for engineering scans (hygiene, spec); compliance uses `evidenceStatusFor`. */
export function statusFor(findings: Finding[], failOn: Severity = "high") {
  const threshold = SEVERITIES.indexOf(failOn);
  if (findings.some((f) => SEVERITIES.indexOf(f.severity) <= threshold))
    return "fail" as const;
  return findings.some((f) => f.severity !== "info")
    ? ("warn" as const)
    : ("pass" as const);
}

/**
 * Reduces a code line to identifiers: plain string literals become empty, and
 * interpolated strings (template literals, f-strings, $-strings) keep only their
 * expression bodies, so message text such as "Password reset" never matches
 * identifier rules while `${user.email}` still does.
 */
export function codeOnly(line: string) {
  return line.replace(
    /([fF$]?)(`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g,
    (_m, prefix: string, literal: string) => {
      const body = literal.slice(1, -1);
      const exprs: string[] = [];
      if (literal.startsWith("`"))
        for (const m of body.matchAll(/\$\{([^}]*)\}/g)) exprs.push(m[1]);
      else if (prefix)
        for (const m of body.matchAll(/\{([^{}]+)\}/g)) exprs.push(m[1]);
      return exprs.length ? ` ${exprs.join(" ")} ` : '""';
    },
  );
}

export function isCommentLine(line: string) {
  return /^\s*(?:\/\/|#(?!!)|\*|\/\*|<!--|--\s|;)/.test(line);
}
