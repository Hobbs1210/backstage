import { readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  applySuppressions,
  type Confidence,
  checkLimit,
  countBySeverity,
  type Finding,
  fingerprinter,
  maskSensitive,
  rank,
  type ScanOptions,
  type Severity,
  statusFor,
} from "../compliance/common";
import type { Config } from "../core/config";
import { changedFiles, type SkippedPath, files as walk } from "../core/files";
import { atomic, digest, json, locked, scoped, VERSION } from "../core/io";
import { executable, run } from "../core/process";
import { analyzeDebt } from "./debt";
import { analyzeDotnet } from "./dotnet";
import {
  cloneSeverity,
  DUPLICATE_DEFAULTS,
  detectDuplicates,
} from "./duplicates";
import { analyzeGo } from "./golang";
import { analyzeJavaScript, type JsReport } from "./javascript";
import { analyzeJvm } from "./jvm";
import { analyzeMigrations, type Dialect } from "./migrations";
import { analyzePython } from "./python";
import {
  HYGIENE_CHECKS,
  HYGIENE_RULES,
  type HygieneCheck,
  type Issue,
  RULE_BY_ID,
} from "./rules";
import { analyzeRust } from "./rust";
import {
  existsInProject,
  globToRegex,
  hygieneIgnoreReason,
  ignoredLines,
  isGenerated,
  languageOf,
  readJsonc,
  readSource,
} from "./source";

export const HYGIENE_NOTE =
  "Static, read-only evidence. Every removal candidate needs confirmation in source and a passing build and test run; dynamic loading, reflection, external consumers, and runtime configuration are outside static analysis.";

export interface HygieneFinding extends Finding {
  check: HygieneCheck;
  symbol?: string;
  endLine?: number;
  related?: { path: string; line: number; endLine?: number }[];
  upstream: string[];
}

export interface HygieneScanOptions extends ScanOptions {
  checks?: string[];
}

export interface HygieneReport {
  status: "pass" | "warn" | "fail";
  failOn: Severity;
  scope: string;
  changedOnly: boolean;
  checks: HygieneCheck[];
  scannedFiles: number;
  findingCount: number;
  truncated: boolean;
  summary: Record<Severity, number>;
  byCheck: Record<string, number>;
  byRule: Record<string, number>;
  findings: HygieneFinding[];
  suppressed: number;
  expiredSuppressions: { rule: string; path?: string; expires: string }[];
  ignoredFiles: { path: string; reason: string }[];
  javascript: Omit<JsReport, "issues" | "notEvaluated"> | null;
  duplicates: {
    minTokens: number;
    minLines: number;
    threshold: number | null;
    totalLines: number;
    duplicatedLines: number;
    percentage: number;
    clones: number;
    languages: Record<
      string,
      {
        files: number;
        lines: number;
        duplicatedLines: number;
        percentage: number;
        clones: number;
      }
    >;
  } | null;
  migrations: {
    dialect: Dialect;
    dialectSource: string;
    statements: number;
    directories: {
      path: string;
      format: string;
      files: number;
      atlasSum: string;
    }[];
  } | null;
  dotnet: {
    projects: number;
    packageReferences: number;
    projectReferences: number;
  } | null;
  ecosystems: { cargo: number; go: number; python: number };
  languages: {
    python: { modules: number; manifests: string[] } | null;
    go: { modules: number; packages: number } | null;
    rust: { crates: number } | null;
    jvm: { files: number } | null;
  };
  markers: {
    TODO: number;
    FIXME: number;
    HACK: number;
    XXX: number;
    topFiles: { path: string; count: number }[];
  } | null;
  tools: ToolStatus[];
  checksRun: string[];
  notEvaluated: string[];
  note: string;
}

export interface ToolStatus {
  id: string;
  registry: string | null;
  bin: string;
  available: "path" | "project-local" | "unavailable";
  purpose: string;
  readOnly: string[];
  caution: string;
}

const TOOLS: Omit<ToolStatus, "available">[] = [
  {
    id: "knip",
    registry: "knip",
    bin: "knip",
    purpose:
      "JS/TS unused files, exports, types, dependencies, unlisted and unresolved imports",
    readOnly: ["knip --reporter json --no-progress"],
    caution:
      "Executes project config files; --fix, --fix-type, and --allow-remove-files each enable fix mode and can delete files.",
  },
  {
    id: "fallow",
    registry: "fallow",
    bin: "fallow",
    purpose:
      "JS/TS dead code, duplication, complexity, cycles, and boundaries without executing project code",
    readOnly: [
      "fallow dead-code --format json --quiet --no-cache",
      "fallow dupes --format json --quiet --no-cache",
    ],
    caution:
      "Without --no-cache it writes .fallow/cache.bin; never run fix without --dry-run review, and do not install its agent hooks.",
  },
  {
    id: "jscpd",
    registry: "jscpd",
    bin: "jscpd",
    purpose:
      "Copy/paste detection across 224 formats with thresholds and baselines",
    readOnly: [
      "jscpd --reporters json --output .backstage/hygiene/jscpd --silent .",
    ],
    caution:
      "Use a pinned install, not npx; --semantic downloads a large model and --changed writes a baseline at the repo root.",
  },
  {
    id: "atlas",
    registry: "atlas",
    bin: "atlas",
    purpose:
      "Migration directory integrity, lint analyzers, schema diff, and drift detection",
    readOnly: [
      "atlas migrate validate --dir file://<dir>",
      "atlas migrate lint --dir file://<dir> --dev-url docker://postgres/16/dev --latest 1",
    ],
    caution:
      "migrate lint replays files on a dev database (Docker); the standard binary needs atlas login for lint/test/drift. Never run migrate apply, schema apply, or migrate hash without review.",
  },
  {
    id: "dotnet-unused",
    registry: "dotnet-unused",
    bin: "dotnet-unused",
    purpose:
      "Roslyn-based unused C# types, members, usings, and NuGet packages",
    readOnly: [
      "dotnet-unused <solution.sln> --format json --output .backstage/hygiene/dotnet-unused.json --unused-packages",
    ],
    caution:
      "Loads the solution with MSBuild (runs project build logic, analyzers, and source generators); --fix rewrites .cs files.",
  },
  {
    id: "vulture",
    registry: "vulture",
    bin: "vulture",
    purpose:
      "Unused Python functions, classes, methods, variables, imports, and unreachable code",
    readOnly: ["vulture . --min-confidence 80"],
    caution:
      "Name-based like the native check; framework-registered names need a whitelist file rather than deletion.",
  },
  {
    id: "ruff",
    registry: null,
    bin: "ruff",
    purpose: "Python unused imports (F401) and variables (F841)",
    readOnly: ["ruff check --select F401,F841 --output-format json ."],
    caution: "--fix rewrites files.",
  },
  {
    id: "deptry",
    registry: "deptry",
    bin: "deptry",
    purpose:
      "Missing, unused, transitive, misplaced-dev, and stdlib Python dependencies (DEP001-DEP005)",
    readOnly: ["deptry ."],
    caution:
      "Reads installed metadata from the active environment; run inside the project's virtualenv.",
  },
  {
    id: "staticcheck",
    registry: "staticcheck",
    bin: "staticcheck",
    purpose: "Go unused code (U1000) and other static checks",
    readOnly: ["staticcheck -checks U1000 ./..."],
    caution:
      "Type-checks packages; run inside the module with dependencies downloaded.",
  },
  {
    id: "deadcode",
    registry: null,
    bin: "deadcode",
    purpose: "Unreachable Go functions from main packages",
    readOnly: ["deadcode ./..."],
    caution: "Builds packages; run inside the module.",
  },
  {
    id: "cargo-machete",
    registry: "cargo-machete",
    bin: "cargo-machete",
    purpose: "Unused Cargo dependencies",
    readOnly: ["cargo machete"],
    caution: "--fix edits Cargo.toml; --with-metadata runs cargo metadata.",
  },
  {
    id: "cargo-udeps",
    registry: null,
    bin: "cargo-udeps",
    purpose: "Unused Cargo dependencies from compiler output",
    readOnly: ["cargo +nightly udeps --all-targets"],
    caution:
      "Needs a nightly toolchain and compiles the crate (runs build scripts and proc macros).",
  },
  {
    id: "cargo-shear",
    registry: null,
    bin: "cargo-shear",
    purpose: "Unused Cargo and workspace dependencies",
    readOnly: ["cargo shear"],
    caution: "--fix edits Cargo.toml files.",
  },
  {
    id: "mvn",
    registry: null,
    bin: "mvn",
    purpose: "Used-undeclared and declared-unused Maven dependencies",
    readOnly: ["mvn -q dependency:analyze"],
    caution: "Runs the Maven build lifecycle up to compile, including plugins.",
  },
  {
    id: "composer-unused",
    registry: null,
    bin: "composer-unused",
    purpose: "Unused Composer packages",
    readOnly: ["composer-unused --output-format=json"],
    caution: "Reads vendor/ and composer.lock.",
  },
  {
    id: "debride",
    registry: null,
    bin: "debride",
    purpose: "Ruby methods never called",
    readOnly: ["debride app lib"],
    caution:
      "Name-based; Rails callbacks and metaprogramming need a whitelist.",
  },
];

export function hygieneTools(root: string): ToolStatus[] {
  return TOOLS.map((t) => ({
    ...t,
    available: executable(t.bin, root)
      ? "path"
      : existsInProject(root, `node_modules/.bin/${t.bin}`)
        ? "project-local"
        : "unavailable",
  }));
}

export function resolveChecks(
  cfg: Config,
  requested?: string[],
): HygieneCheck[] {
  const raw = (requested ?? []).map((s) => s.trim()).filter(Boolean);
  const chosen = raw.length
    ? raw
    : (cfg.hygiene?.checks ?? [...HYGIENE_CHECKS]);
  for (const c of chosen)
    if (!(HYGIENE_CHECKS as readonly string[]).includes(c))
      throw Error(
        `Unknown hygiene check '${c}'. Choose from: ${HYGIENE_CHECKS.join(", ")}`,
      );
  return [...new Set(chosen)] as HygieneCheck[];
}

/** Findings that claim something is unused; incomplete evidence must weaken them. */
const UNUSED_RULES = new Set([
  "unused-file",
  "unused-export",
  "unused-type",
  "unused-symbol",
  "unused-package",
  "unused-dependency",
  "unused-dev-dependency",
  "unused-package-reference",
  "unused-project-reference",
]);
/** Private directories that can hold project configuration naming files or packages. */
const REFERENCE_DIR = /^(?:\.vscode|\.idea|\.config|\.claude|\.codex)$/i;
const CONFIDENCE_ORDER: Confidence[] = ["high", "medium", "low"];
const lowerConfidence = (c: Confidence, cap: Confidence) =>
  CONFIDENCE_ORDER.indexOf(c) >= CONFIDENCE_ORDER.indexOf(cap) ? c : cap;
const SKIP_LABEL: Record<SkippedPath["reason"], string> = {
  size: "larger than 512 KB",
  "secret-name": "credential-named",
  private: "private tool, editor, or installed-dependency directories",
  generated: "build output",
  data: "data or minified files",
};

/** Not-evaluated lines naming every path the walker left out, grouped by reason. */
function describeSkipped(skipped: SkippedPath[]) {
  const out: string[] = [];
  for (const reason of Object.keys(SKIP_LABEL) as SkippedPath["reason"][]) {
    const paths = skipped.filter((s) => s.reason === reason).map((s) => s.path);
    if (!paths.length) continue;
    const shown = paths.slice(0, 10).join(", ");
    out.push(
      `Not read (${SKIP_LABEL[reason]}): ${shown}${paths.length > 10 ? `, … ${paths.length - 10} more` : ""}.${reason === "generated" || reason === "data" ? "" : " References inside them are unknown, so unused findings they could cover carry lower confidence."}`,
    );
  }
  return out;
}

/**
 * Returns, for a finding path, the skipped paths that could reference it
 * (same top-level directory, or either side at the project root) and the
 * strongest confidence a claim of "unused" may keep.
 */
function unseenReferences(skipped: SkippedPath[]) {
  const blind: { path: string; top: string; cap: Confidence }[] = [];
  for (const s of skipped) {
    const name = s.path.split("/").pop() ?? "";
    const cap = blindCap(s.reason, name);
    if (cap)
      blind.push({
        path: s.path,
        top: s.path.includes("/") ? s.path.slice(0, s.path.indexOf("/")) : "",
        cap,
      });
  }
  return (path: string) => {
    if (!blind.length) return null;
    const top = path.includes("/") ? path.slice(0, path.indexOf("/")) : "";
    const hits = blind.filter((s) => !s.top || !top || s.top === top);
    if (!hits.length) return null;
    const cap: Confidence = hits.some((s) => s.cap === "low")
      ? "low"
      : "medium";
    return { cap, count: hits.length, example: hits[0].path };
  };
}
/** Key material and credential stores cannot name modules or packages. */
const INERT_SECRET =
  /^(?:\.pypirc|\.netrc|\.git-credentials|\.vault-token|\.gitconfig|auth\.json|id_(?:rsa|dsa|ed25519|ecdsa).*|.*\.tfstate(?:\..*)?|.*\.(?:pem|key|pfx|p12|kdbx|jks))$/i;
/** Environment files can preload modules (`NODE_OPTIONS=--require ./x.js`) but rarely do. */
const ENV_LIKE = /^(?:\.env.*|\.npmrc)$/i;
/**
 * Strongest confidence an "unused" claim may keep when a skipped path could
 * reference it: unread text (oversize, credential-named config such as
 * `.mcp.json` or `secrets.yaml`) forces low; environment files and private
 * configuration directories cap at medium; key material and build output do not
 * reference source.
 */
function blindCap(
  reason: SkippedPath["reason"],
  name: string,
): Confidence | null {
  if (reason === "size") return "low";
  if (reason === "secret-name")
    return INERT_SECRET.test(name)
      ? null
      : ENV_LIKE.test(name)
        ? "medium"
        : "low";
  if (reason === "private" && REFERENCE_DIR.test(name)) return "medium";
  return null;
}

/** Runs the selected native hygiene checks (read-only) over eligible project files. */
export function hygieneScan(
  root: string,
  cfg: Config,
  options: HygieneScanOptions = {},
): HygieneReport {
  const limit = checkLimit(options.limit, 500);
  const checks = resolveChecks(cfg, options.checks);
  const h = cfg.hygiene ?? {};
  // The walker reports what it leaves out (oversize, credential-named, private,
  // generated, data files); hygiene must not treat its list as the whole project.
  const ws = options.workspace?.replace(/\/+$/, "");
  if (ws && ws !== ".") scoped(root, ws);
  const inWorkspace = (p: string) =>
    !ws || ws === "." || p === ws || p.startsWith(`${ws}/`);
  const skippedAll: SkippedPath[] = [];
  const scoped0 = walk(root, cfg.exclude, undefined, {
    skipped: skippedAll,
  }).filter(inWorkspace);
  const skipped = skippedAll.filter(
    (s) =>
      inWorkspace(s.path) ||
      (ws !== undefined && ws !== "." && ws.startsWith(`${s.path}/`)),
  );
  const changed = options.changed ? new Set(changedFiles(root)) : null;
  const scope = ws ?? ".";
  const ignoreGlobs = (h.ignore ?? []).map(globToRegex);
  const isIgnored = (f: string) => ignoreGlobs.some((r) => r.test(f));
  const files = scoped0.filter((f) => !isIgnored(f));
  // `hygiene.ignore` hides findings in matching files, but their imports and
  // path references still keep other code alive (knip `ignore` semantics).
  const referenceFiles = scoped0;
  const cache = new Map<string, string | null>();
  const read = (path: string) => {
    if (!cache.has(path)) cache.set(path, readSource(root, path));
    return cache.get(path) ?? null;
  };
  const ignoredFiles: { path: string; reason: string }[] = [];
  const ignoreReasons = new Map<string, string>();
  for (const f of files) {
    if (!languageOf(f) && !/\.(?:json|ya?ml|toml|xml|csproj)$/.test(f))
      continue;
    const text = read(f);
    const reason = text === null ? null : hygieneIgnoreReason(text);
    if (reason) {
      ignoreReasons.set(f, reason);
      ignoredFiles.push({ path: f, reason });
    }
  }
  // Files hygiene does not evaluate (inline marker or hygiene.ignore) are
  // assumed live: analyzers treat them as roots and never report them.
  const ignoredReason = (p: string) =>
    ignoreReasons.get(p) ?? (isIgnored(p) ? "hygiene.ignore" : null);
  const issues: Issue[] = [];
  const notEvaluated: string[] = [];
  let javascript: HygieneReport["javascript"] = null;
  let duplicates: HygieneReport["duplicates"] = null;
  let migrations: HygieneReport["migrations"] = null;
  let dotnet: HygieneReport["dotnet"] = null;
  let markers: HygieneReport["markers"] = null;
  let ecosystems = { cargo: 0, go: 0, python: 0 };
  const languages: HygieneReport["languages"] = {
    python: null,
    go: null,
    rust: null,
    jvm: null,
  };
  const wants = (c: HygieneCheck) => checks.includes(c);
  /** One analyzer failing (unexpected syntax, unreadable file) must not abort the scan. */
  const guard = <T>(name: string, fn: () => T): T | null => {
    try {
      return fn();
    } catch (error) {
      notEvaluated.push(
        `${name} analyzer failed and was skipped: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`,
      );
      return null;
    }
  };
  if (wants("dead-code") || wants("dependencies")) {
    const js = guard("JavaScript/TypeScript", () =>
      analyzeJavaScript(root, referenceFiles, read, ignoredReason, {
        ignoreDependencies: h.ignoreDependencies ?? [],
        entries: h.entries ?? [],
        ignore: h.ignore ?? [],
      }),
    );
    if (js) {
      const { issues: jsIssues, notEvaluated: jsNot, ...rest } = js;
      issues.push(...jsIssues);
      notEvaluated.push(...jsNot);
      javascript = rest;
    }
    const net = guard(".NET", () => analyzeDotnet(referenceFiles, read));
    if (net) {
      issues.push(...net.issues);
      if (net.projects) notEvaluated.push(...net.notEvaluated);
      dotnet = net.projects
        ? {
            projects: net.projects,
            packageReferences: net.packageReferences,
            projectReferences: net.projectReferences,
          }
        : null;
    }
    // Non-source text that can name modules dynamically (entry points, settings, CI, task schedules).
    let corpus: string | null = null;
    const textCorpus = () => {
      corpus ??= referenceFiles
        .filter((f) =>
          /\.(?:toml|cfg|ini|ya?ml|json|sh|ps1)$|(?:^|\/)(?:Makefile|Dockerfile[^/]*|Procfile|Justfile|tox\.ini)$/.test(
            f,
          ),
        )
        .map((f) => read(f) ?? "")
        .join("\n");
      return corpus;
    };
    const py = guard("Python", () =>
      analyzePython(referenceFiles, read, ignoredReason, textCorpus),
    );
    const go = guard("Go", () => analyzeGo(referenceFiles, read));
    const rs = guard("Rust", () => analyzeRust(referenceFiles, read));
    const jvm = guard("Java/Kotlin", () => analyzeJvm(referenceFiles, read));
    for (const r of [py, go, rs, jvm]) {
      if (!r) continue;
      issues.push(...r.issues);
      notEvaluated.push(...r.notEvaluated);
    }
    languages.python = py?.modules
      ? { modules: py.modules, manifests: py.manifests }
      : null;
    languages.go = go?.modules
      ? { modules: go.modules, packages: go.packages }
      : null;
    languages.rust = rs?.crates ? { crates: rs.crates } : null;
    languages.jvm = jvm?.files ? { files: jvm.files } : null;
    ecosystems = {
      cargo: rs?.crates ?? 0,
      go: go?.modules ?? 0,
      python: py?.manifests.length ?? 0,
    };
  }
  const textsFor = (paths: string[]) =>
    paths
      .map((path) => ({ path, text: read(path) }))
      .filter(
        (x): x is { path: string; text: string } =>
          x.text !== null &&
          !isGenerated(x.path, x.text) &&
          !ignoreReasons.has(x.path),
      );
  if (wants("duplicates")) {
    const jscpd = readJsonc<{
      minTokens?: number;
      minLines?: number;
      threshold?: number;
    }>(root, ".jscpd.json");
    const minTokens =
      h.duplicates?.minTokens ??
      jscpd?.minTokens ??
      DUPLICATE_DEFAULTS.minTokens;
    const minLines =
      h.duplicates?.minLines ?? jscpd?.minLines ?? DUPLICATE_DEFAULTS.minLines;
    const threshold = h.duplicates?.threshold ?? jscpd?.threshold ?? null;
    const candidates = files.filter(
      (f) =>
        languageOf(f) &&
        !/(?:^|\/)(?:migrations?|Migrations)\//.test(f) &&
        !/\.(?:lock|min\.[a-z]+)$/.test(f),
    );
    const dup = guard("Duplicate", () =>
      detectDuplicates(textsFor(candidates), {
        minTokens,
        minLines,
        maxTokens: DUPLICATE_DEFAULTS.maxTokens,
      }),
    ) ?? {
      clones: [],
      languages: {},
      totalLines: 0,
      duplicatedLines: 0,
      percentage: 0,
      truncated: false,
    };
    for (const c of dup.clones)
      issues.push({
        rule: "duplicate-code",
        path: c.second.path,
        line: c.second.start,
        endLine: c.second.end,
        severity: cloneSeverity(c),
        message: `Lines ${c.second.start}–${c.second.end} duplicate ${c.first.path}:${c.first.start}–${c.first.end} (${c.lines} lines, ${c.tokens} tokens)`,
        related: [
          { path: c.first.path, line: c.first.start, endLine: c.first.end },
        ],
      });
    if (threshold !== null && dup.percentage > threshold) {
      const top = [...dup.clones].sort((a, b) => b.lines - a.lines)[0];
      issues.push({
        rule: "duplication-threshold",
        path: top?.second.path ?? files[0] ?? ".",
        line: top?.second.start ?? 1,
        message: `Duplication ${dup.percentage}% exceeds the ${threshold}% threshold`,
      });
    }
    if (dup.truncated)
      notEvaluated.push(
        "Duplicate detection stopped at the token budget; narrow --workspace for full coverage.",
      );
    duplicates = {
      minTokens,
      minLines,
      threshold,
      totalLines: dup.totalLines,
      duplicatedLines: dup.duplicatedLines,
      percentage: dup.percentage,
      clones: dup.clones.length,
      languages: dup.languages,
    };
    notEvaluated.push(
      "Duplicates: only exact (type-1) token clones are detected; renamed and near-miss clones need jscpd --ignore-identifiers / --similarity or fallow dupes.",
    );
  }
  if (wants("migrations")) {
    const mig = guard("Migration", () =>
      analyzeMigrations(root, files, read, {
        dialect: h.migrations?.dialect,
        paths: h.migrations?.paths,
        worktree: changed ?? new Set(changedFiles(root)),
      }),
    );
    if (mig) {
      issues.push(...mig.issues);
      notEvaluated.push(...mig.notEvaluated);
    }
    migrations = mig?.directories.length
      ? {
          dialect: mig.dialect,
          dialectSource: mig.dialectSource,
          statements: mig.statements,
          directories: mig.directories,
        }
      : null;
  }
  if (wants("debt")) {
    const debt = guard("Debt", () =>
      analyzeDebt(files, read, (p) => readSource(root, p)),
    );
    if (debt) {
      issues.push(...debt.issues);
      notEvaluated.push(...debt.notEvaluated);
      markers = { ...debt.markers, topFiles: debt.topMarkerFiles };
    }
  }
  // Inline suppressions and ignored files.
  const inline = new Map<string, Map<number, string | null>>();
  const kept = issues.filter((i) => {
    const rule = RULE_BY_ID.get(i.rule);
    if (!rule || !checks.includes(rule.check)) return false;
    if (ignoreReasons.has(i.path) || isIgnored(i.path)) return false;
    if (!inline.has(i.path))
      inline.set(i.path, ignoredLines(read(i.path) ?? ""));
    const marker = inline.get(i.path)?.get(i.line);
    return marker === undefined || (marker !== null && marker !== i.rule);
  });
  const inScope = changed
    ? kept.filter(
        (i) =>
          changed.has(i.path) ||
          (i.related ?? []).some((r) => changed.has(r.path)),
      )
    : kept;
  notEvaluated.push(...describeSkipped(skipped));
  const blindFor = unseenReferences(skipped);
  // Occurrence-indexed IDs: two identical findings in one file stay distinct,
  // and IDs survive line shifts caused by unrelated edits.
  const fingerprint = fingerprinter();
  const findings: HygieneFinding[] = inScope.map((i) => {
    const rule = RULE_BY_ID.get(i.rule) as (typeof HYGIENE_RULES)[number];
    const lineText = (read(i.path) ?? "").split("\n")[i.line - 1] ?? "";
    const preview =
      i.rule === "unused-env-var" ? `${i.symbol}=…` : maskSensitive(lineText);
    const identity =
      i.rule === "duplicate-code"
        ? (read(i.path) ?? "")
            .split("\n")
            .slice(i.line - 1, i.endLine)
            .join("\n")
        : `${i.symbol ?? ""}:${i.message.replace(/\d+/g, "#")}`;
    let confidence: Confidence = i.confidence ?? rule.confidence;
    let message =
      i.rule === "debt-marker" ? maskSensitive(i.message) : i.message;
    if (UNUSED_RULES.has(i.rule)) {
      const blind = blindFor(i.path);
      const capped = blind
        ? lowerConfidence(confidence, blind.cap)
        : confidence;
      if (blind && capped !== confidence) {
        confidence = capped;
        message += ` (not conclusive: ${blind.count} unread path(s) could reference it, e.g. ${blind.example})`;
      }
    }
    return {
      id: fingerprint(i.rule, i.path, identity),
      rule: i.rule,
      check: rule.check,
      severity: i.severity ?? rule.severity,
      confidence,
      path: i.path,
      line: i.line,
      ...(i.endLine ? { endLine: i.endLine } : {}),
      ...(i.symbol ? { symbol: i.symbol } : {}),
      message,
      preview,
      remediation: rule.remediation,
      references: [],
      upstream: rule.upstream,
      ...(i.related ? { related: i.related } : {}),
    };
  });
  const {
    kept: unsuppressed,
    suppressed,
    expired,
  } = applySuppressions(findings, h.suppressions);
  const ranked = rank(unsuppressed) as HygieneFinding[];
  const limited = ranked.slice(0, limit);
  const failOn = h.failOn ?? "high";
  const byCheck: Record<string, number> = {};
  const byRule: Record<string, number> = {};
  for (const f of ranked) {
    byCheck[f.check] = (byCheck[f.check] ?? 0) + 1;
    byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  }
  if (!checks.includes("dead-code"))
    notEvaluated.push("dead-code check not selected.");
  notEvaluated.push(
    "Code reached only through reflection, dependency injection scanning, string-built names, plugins loaded at runtime, or consumers outside this repository cannot be seen statically.",
  );
  return {
    status: statusFor(ranked, failOn),
    failOn,
    scope,
    changedOnly: Boolean(options.changed),
    checks,
    scannedFiles: files.length,
    findingCount: ranked.length,
    truncated: ranked.length > limit,
    summary: countBySeverity(ranked),
    byCheck,
    byRule,
    findings: limited,
    suppressed: suppressed.length,
    expiredSuppressions: expired.map((s) => ({
      rule: s.rule,
      path: s.path,
      expires: s.expires,
    })),
    ignoredFiles,
    javascript,
    duplicates,
    migrations,
    dotnet,
    ecosystems,
    languages,
    markers,
    tools: hygieneTools(root),
    checksRun: HYGIENE_RULES.filter((r) => checks.includes(r.check)).map(
      (r) => r.id,
    ),
    notEvaluated: [...new Set(notEvaluated)],
    note: HYGIENE_NOTE,
  };
}

/** Rule catalog with upstream equivalents, optionally filtered by check. */
export function hygieneRules(check?: string) {
  if (check && !(HYGIENE_CHECKS as readonly string[]).includes(check))
    throw Error(
      `Unknown hygiene check '${check}'. Choose from: ${HYGIENE_CHECKS.join(", ")}`,
    );
  const rules = HYGIENE_RULES.filter((r) => !check || r.check === check);
  return {
    checks: HYGIENE_CHECKS.map((c) => ({
      id: c,
      rules: HYGIENE_RULES.filter((r) => r.check === c).length,
    })),
    rules,
    note: HYGIENE_NOTE,
  };
}

const REMOVAL_ORDER: { batch: string; rules: string[]; verify: string }[] = [
  {
    batch: "1. Fix reachability gaps",
    rules: ["unresolved-import", "focused-test"],
    verify:
      "Resolve imports and remove focused tests first; both hide real usage and results.",
  },
  {
    batch: "2. Safest local edits",
    rules: ["debug-statement", "commented-out-code", "unused-import"],
    verify:
      "Delete leftovers; confirm no TODO or ticket references the commented block.",
  },
  {
    batch: "3. Unused files",
    rules: ["unused-file", "orphaned-source-file", "unused-package"],
    verify:
      "Search the path and basename (scripts, CI, configs, dynamic imports, globs, docs); remove high-confidence files first, then re-scan.",
  },
  {
    batch: "4. Unused exports and members",
    rules: [
      "unused-export",
      "unused-type",
      "unused-private-member",
      "unused-symbol",
    ],
    verify:
      "Re-scan after batch 3 (files keep exports alive); keep public API, @public tags, and reflection targets; compile downstream consumers.",
  },
  {
    batch: "5. Dependencies",
    rules: [
      "unused-dependency",
      "unused-dev-dependency",
      "unused-package-reference",
      "unused-project-reference",
      "duplicate-dependency",
      "stdlib-dependency",
    ],
    verify:
      "Ask the package manager why each is installed, remove through the package manager, then require a clean install, build, and lockfile diff that shows only the removal.",
  },
  {
    batch: "6. Configuration",
    rules: ["unused-env-var"],
    verify:
      "Confirm deployment manifests and secret stores no longer set the variable before removing it from examples.",
  },
];

/**
 * Orders current removal candidates into reviewable batches and returns a digest
 * that a critical `hygiene-cleanup` task records in its scope, binding approval
 * to exactly this plan.
 */
export function hygienePlan(
  root: string,
  cfg: Config,
  options: HygieneScanOptions = {},
) {
  return buildPlan(
    root,
    hygieneScan(root, cfg, { ...options, limit: PLAN_CAP }),
  );
}
/** Most findings a plan or evidence pack considers (the scan limit ceiling). */
const PLAN_CAP = 10000;

const CONFIDENCE_RANK = { high: 0, medium: 1, low: 2 } as const;
function buildPlan(root: string, report: HygieneReport) {
  const revision = run("git", ["rev-parse", "HEAD"], root).out.trim() || null;
  const batches = REMOVAL_ORDER.map((b) => ({
    batch: b.batch,
    verify: b.verify,
    items: report.findings
      .filter((f) => b.rules.includes(f.rule))
      .sort(
        (a, z) =>
          CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[z.confidence] ||
          a.path.localeCompare(z.path) ||
          a.line - z.line,
      )
      .map((f) => ({
        id: f.id,
        rule: f.rule,
        confidence: f.confidence,
        path: f.path,
        line: f.line,
        symbol: f.symbol,
        message: f.message,
      })),
  })).filter((b) => b.items.length);
  // Working-tree content of every file the plan touches: uncommitted edits to a
  // candidate file change the digest even when HEAD and the finding IDs do not.
  const touched = [
    ...new Set(batches.flatMap((b) => b.items.map((i) => i.path))),
  ].sort();
  const contents = touched.map((path) => {
    let hash = "missing";
    try {
      hash = digest(readFileSync(scoped(root, path)));
    } catch {
      // Removed or unreadable files keep the "missing" marker.
    }
    return [path, hash];
  });
  // The plan is built from at most PLAN_CAP ranked findings; truncation is
  // stated and bound into the digest instead of silently dropping candidates.
  const truncated = report.truncated;
  const planDigest = digest(
    json({
      scope: report.scope,
      revision,
      items: batches.flatMap((b) => b.items.map((i) => i.id)),
      contents,
      truncated,
      findingCount: report.findingCount,
    }),
  ).slice(0, 16);
  const excluded: Record<string, number> = {};
  for (const f of report.findings)
    if (!REMOVAL_ORDER.some((b) => b.rules.includes(f.rule)))
      excluded[f.rule] = (excluded[f.rule] ?? 0) + 1;
  return {
    digest: planDigest,
    revision,
    scope: report.scope,
    candidateCount: batches.reduce((n, b) => n + b.items.length, 0),
    filesCovered: touched.length,
    truncated,
    findingCount: report.findingCount,
    findingsConsidered: report.findings.length,
    batches,
    excluded,
    next: `Review each batch, then: backstage workflows start hygiene-cleanup --scope "hygiene plan ${planDigest}: <batch>" --criteria "<items removed; build and tests green; re-scan clean>"`,
    note: `Approval covers only the reviewed plan digest (finding IDs, HEAD, and the current content of every file the plan touches). Items revealed by a removal need a new plan.${truncated ? ` Truncated: only the first ${report.findings.length} of ${report.findingCount} ranked findings were considered; narrow with --check or --workspace for a complete plan.` : ""}`,
  };
}

function renderEvidence(
  report: HygieneReport,
  plan: ReturnType<typeof buildPlan>,
  meta: Record<string, unknown>,
) {
  const row = (cells: (string | number)[]) =>
    `| ${cells.map((c) => String(c).replace(/\|/g, "\\|")).join(" | ")} |`;
  const lines = [
    `# Codebase hygiene evidence — ${meta.project}`,
    "",
    `> ${report.note}`,
    "",
    `Generated ${meta.generated} by Backstage ${VERSION}${meta.revision ? ` at ${meta.revision}` : ""}. Scope: \`${report.scope}\`${report.changedOnly ? " (changed files)" : ""}. Checks: ${report.checks.join(", ")}.`,
    "",
    `Status **${report.status}** (fails at ${report.failOn} or above). Findings: ${report.findingCount} (critical ${report.summary.critical}, high ${report.summary.high}, medium ${report.summary.medium}, low ${report.summary.low}, info ${report.summary.info}). Suppressed: ${report.suppressed}. Files scanned: ${report.scannedFiles}.`,
    "",
    "## Findings by check",
    "",
    row(["Check", "Findings"]),
    row(["---", "---:"]),
    ...report.checks.map((c) => row([c, report.byCheck[c] ?? 0])),
    "",
    "## Findings",
    "",
    row(["Severity", "Confidence", "Rule", "Location", "Detail"]),
    row(["---", "---", "---", "---", "---"]),
    ...report.findings
      .slice(0, 300)
      .map((f) =>
        row([
          f.severity,
          f.confidence,
          f.rule,
          `\`${f.path}:${f.line}\``,
          f.message,
        ]),
      ),
    ...(report.findings.length > 300
      ? ["", `… ${report.findings.length - 300} more in the JSON evidence.`]
      : []),
    "",
    `## Removal plan (digest \`${plan.digest}\`)`,
    "",
    ...(plan.truncated
      ? [
          `> Truncated: the plan considered ${plan.findingsConsidered} of ${plan.findingCount} findings. Narrow with --check or --workspace for a complete plan.`,
          "",
        ]
      : []),
    ...plan.batches.flatMap((b) => [
      `### ${b.batch} (${b.items.length})`,
      "",
      b.verify,
      "",
      ...b.items
        .slice(0, 50)
        .map(
          (i) =>
            `- [ ] \`${i.path}:${i.line}\` ${i.rule}${i.symbol ? ` \`${i.symbol}\`` : ""} (${i.confidence})`,
        ),
      "",
    ]),
    "## Upstream tools for confirmation",
    "",
    ...report.tools.map(
      (t) =>
        `- **${t.id}** (${t.available}): \`${t.readOnly[0]}\`. ${t.caution}`,
    ),
    "",
    "## Not evaluated",
    "",
    ...report.notEvaluated.map((n) => `- ${n}`),
    "",
    "## Sign-off",
    "",
    "- Reviewer:",
    "- Decision:",
    "- Date:",
    "",
  ];
  return lines.join("\n");
}

/** Writes a JSON + Markdown hygiene evidence pack into private `.backstage/hygiene/` state. */
export function hygieneEvidence(
  root: string,
  cfg: Config,
  options: HygieneScanOptions = {},
) {
  const report = hygieneScan(root, cfg, { ...options, limit: PLAN_CAP });
  const plan = buildPlan(root, report);
  const generated = new Date().toISOString();
  const revision = run("git", ["rev-parse", "HEAD"], root).out.trim() || null;
  const meta = { project: basename(root), generated, revision };
  const stamp = generated.replace(/[:.]/g, "-");
  const md = `.backstage/hygiene/evidence-${stamp}.md`;
  const data = `.backstage/hygiene/evidence-${stamp}.json`;
  locked(root, () => {
    atomic(root, md, renderEvidence(report, plan, meta));
    atomic(
      root,
      data,
      json({ meta: { ...meta, backstage: VERSION }, report, plan }),
    );
  });
  return {
    status: report.status,
    markdown: md,
    json: data,
    summary: report.summary,
    byCheck: report.byCheck,
    planDigest: plan.digest,
    next: `Review ${md}, then record it with: backstage workflows complete <task> --evidence ${md}`,
    note: HYGIENE_NOTE,
  };
}
