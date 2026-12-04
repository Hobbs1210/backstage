import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
} from "node:fs";
import { basename } from "node:path";
import {
  applySuppressions,
  countBySeverity,
  type Finding,
  fingerprinter,
  maskSensitive,
  rank,
  SEVERITIES,
  type Severity,
  statusFor,
} from "../compliance/common";
import type { Config } from "../core/config";
import {
  atomic,
  digest,
  json,
  locked,
  read,
  scoped,
  VERSION,
} from "../core/io";
import { run } from "../core/process";
import {
  DELTA_OPS,
  type DeltaOp,
  maskCodeSpans,
  type ParsedDelta,
  parseDelta,
  parseSpec,
  parseSpecKit,
  parseTasks,
  type Requirement,
  reqKey,
  scanMarkup,
  stripBom,
  type Task,
} from "./parse";
import { SPEC_CHECKS, SPEC_RULES, type SpecCheck, specRule } from "./rules";
import {
  constitutionTemplate,
  deltaTemplate,
  designTemplate,
  glossaryTemplate,
  livingSpecSkeleton,
  proposalTemplate,
  readmeTemplate,
  specKitTemplate,
  tasksTemplate,
} from "./templates";

export type SpecLayout = "backstage" | "openspec" | "spec-kit";
export const SPEC_LAYOUTS: SpecLayout[] = ["backstage", "openspec", "spec-kit"];
export const SPEC_NOTE =
  "Static checks of spec artifacts only: they confirm structure and traceability, not that the specified behavior is correct or implemented. Verify behavior with tests and backstage-spec-verify.";

export interface SpecWorkspace {
  layout: SpecLayout;
  /** Directory holding living specs of record (delta layouts only). */
  specsDir: string | null;
  /** Directory holding active changes (delta layouts) or numbered features (Spec Kit). */
  changesDir: string;
  archiveDir: string | null;
  constitution: string | null;
  constitutionPath: string;
  glossary: string | null;
  present: boolean;
}

export interface SpecOptions {
  /** Restrict to one change ID or feature directory name. */
  change?: string;
  checks?: string[];
  strict?: boolean;
  limit?: number;
}

const MAX_ENTRIES = 5000;
const isDir = (root: string, rel: string) => {
  const st = lstatSync(scoped(root, rel), { throwIfNoEntry: false });
  return Boolean(st?.isDirectory());
};
const isFile = (root: string, rel: string) => {
  const st = lstatSync(scoped(root, rel), { throwIfNoEntry: false });
  return Boolean(st?.isFile());
};
/** Names that core/io scoped() refuses; discovery skips and reports them instead of throwing. */
export function unsafeName(name: string) {
  return (
    !name ||
    name === "." ||
    name === ".." ||
    name.toLowerCase() === ".git" ||
    /[\\/:]/.test(name) ||
    Array.from(name).some((c) => c.charCodeAt(0) < 32)
  );
}
/** Entries skipped during the current scan (set by specScan). */
let skipped: Map<string, { dir: string; name: string }> | null = null;
function entries(root: string, rel: string) {
  if (!isDir(root, rel)) return [];
  return readdirSync(scoped(root, rel), { withFileTypes: true })
    .filter((e) => {
      if (unsafeName(e.name)) {
        skipped?.set(`${rel}\0${e.name}`, { dir: rel, name: e.name });
        return false;
      }
      return (e.isDirectory() || e.isFile()) && !e.isSymbolicLink();
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
/** All files under a directory (relative to the project), skipping symlinks, bounded. */
function walk(root: string, rel: string, out: string[] = [], depth = 0) {
  if (depth > 8) return out;
  for (const e of entries(root, rel)) {
    if (out.length >= MAX_ENTRIES)
      throw Error(`Spec discovery budget exceeded under ${rel}`);
    const path = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(root, path, out, depth + 1);
    else out.push(path);
  }
  return out;
}
const firstExisting = (root: string, paths: string[]) =>
  paths.find((p) => isFile(root, p)) ?? null;
const FEATURE_DIR = /^(?:\d{3,}|\d{8}-\d{6})-[a-z0-9][a-z0-9._-]*$/i;

/** Configuration errors in the `spec` block that would otherwise surface as unsafe paths later. */
export function specConfigErrors(cfg: Config) {
  const raw = cfg.spec?.root;
  if (raw === undefined) return [];
  const r = raw.replace(/^\.\//, "").replace(/\/+$/, "");
  return !r ||
    /^[\\/]/.test(raw) ||
    /^[A-Za-z]:/.test(raw) ||
    r.split("/").some((p) => p === ".." || unsafeName(p))
    ? [
        `spec.root must be a project-relative directory such as specs (got ${JSON.stringify(raw)}); absolute paths, "..", ":", "\\", and empty segments are not allowed`,
      ]
    : [];
}
function specRoot(cfg: Config) {
  const errors = specConfigErrors(cfg);
  if (errors.length) throw Error(errors[0]);
  return (cfg.spec?.root ?? "specs").replace(/^\.\//, "").replace(/\/+$/, "");
}

/** Detects every spec layout in the project (or only the configured one). */
export function workspaces(root: string, cfg: Config): SpecWorkspace[] {
  const forced = cfg.spec?.layout;
  const r = specRoot(cfg);
  const list: SpecWorkspace[] = [];
  const want = (l: SpecLayout) => !forced || forced === l;
  if (want("backstage")) {
    const present =
      isDir(root, `${r}/capabilities`) ||
      isDir(root, `${r}/changes`) ||
      isFile(root, `${r}/constitution.md`);
    if (present || forced === "backstage")
      list.push({
        layout: "backstage",
        specsDir: `${r}/capabilities`,
        changesDir: `${r}/changes`,
        archiveDir: `${r}/changes/archive`,
        constitution: firstExisting(root, [`${r}/constitution.md`]),
        constitutionPath: `${r}/constitution.md`,
        glossary: firstExisting(root, [`${r}/glossary.md`, "GLOSSARY.md"]),
        present,
      });
  }
  if (want("openspec")) {
    const present =
      isDir(root, "openspec/specs") ||
      isDir(root, "openspec/changes") ||
      isFile(root, "openspec/project.md") ||
      isFile(root, "openspec/config.yaml");
    if (present || forced === "openspec")
      list.push({
        layout: "openspec",
        specsDir: "openspec/specs",
        changesDir: "openspec/changes",
        archiveDir: "openspec/changes/archive",
        constitution: firstExisting(root, [
          "openspec/project.md",
          "openspec/config.yaml",
        ]),
        constitutionPath: "openspec/project.md",
        glossary: firstExisting(root, ["openspec/glossary.md", "GLOSSARY.md"]),
        present,
      });
  }
  if (want("spec-kit")) {
    const features = entries(root, "specs").some(
      (e) => e.isDirectory() && FEATURE_DIR.test(e.name),
    );
    const present = isDir(root, ".specify") || features;
    if (present || forced === "spec-kit")
      list.push({
        layout: "spec-kit",
        specsDir: null,
        changesDir: "specs",
        archiveDir: null,
        constitution: firstExisting(root, [".specify/memory/constitution.md"]),
        constitutionPath: ".specify/memory/constitution.md",
        glossary: firstExisting(root, ["GLOSSARY.md"]),
        present,
      });
  }
  return list;
}

interface LivingSpec {
  capability: string;
  path: string;
  text: string;
}
interface Change {
  id: string;
  path: string;
  workspace: SpecWorkspace;
  archived: boolean;
  proposal: string | null;
  design: string | null;
  tasksPath: string | null;
  tasks: Task[];
  deltas: { capability: string; path: string; delta: ParsedDelta }[];
  skipSpecs: boolean;
  artifacts: string[];
}

function livingSpecs(root: string, ws: SpecWorkspace): LivingSpec[] {
  const dir = ws.specsDir;
  if (!dir || !isDir(root, dir)) return [];
  return walk(root, dir)
    .filter((p) => basename(p) === "spec.md")
    .map((p) => ({
      capability: p.slice(dir.length + 1, -"/spec.md".length) || ".",
      path: p,
      text: read(root, p) ?? "",
    }));
}

function loadChange(
  root: string,
  ws: SpecWorkspace,
  path: string,
  id: string,
  archived: boolean,
): Change {
  const files = walk(root, path);
  const at = (name: string) =>
    files.includes(`${path}/${name}`) ? `${path}/${name}` : null;
  const tasksPath = at("tasks.md");
  const meta = read(root, `${path}/.openspec.yaml`) ?? "";
  const deltas = files
    .filter((p) => p.startsWith(`${path}/specs/`) && basename(p) === "spec.md")
    .map((p) => ({
      capability: p.slice(`${path}/specs/`.length, -"/spec.md".length),
      path: p,
      delta: parseDelta(read(root, p) ?? ""),
    }));
  return {
    id,
    path,
    workspace: ws,
    archived,
    proposal: at("proposal.md"),
    design: at("design.md"),
    tasksPath,
    tasks: tasksPath ? parseTasks(read(root, tasksPath) ?? "") : [],
    deltas,
    skipSpecs: /^skip_specs:\s*true\s*$/m.test(meta),
    artifacts: files.filter((f) => f.endsWith(".md")),
  };
}

function changes(root: string, ws: SpecWorkspace, archived = false): Change[] {
  if (ws.layout === "spec-kit") return [];
  const dir = archived ? ws.archiveDir : ws.changesDir;
  if (!dir) return [];
  return entries(root, dir)
    .filter((e) => e.isDirectory() && (archived || e.name !== "archive"))
    .map((e) => loadChange(root, ws, `${dir}/${e.name}`, e.name, archived));
}

interface Feature {
  id: string;
  path: string;
  spec: string | null;
  plan: string | null;
  tasksPath: string | null;
  tasks: Task[];
  artifacts: string[];
}
function features(root: string, ws: SpecWorkspace): Feature[] {
  if (ws.layout !== "spec-kit") return [];
  return entries(root, ws.changesDir)
    .filter((e) => e.isDirectory() && FEATURE_DIR.test(e.name))
    .map((e) => {
      const path = `${ws.changesDir}/${e.name}`;
      const files = walk(root, path);
      const at = (n: string) =>
        files.includes(`${path}/${n}`) ? `${path}/${n}` : null;
      const tasksPath = at("tasks.md");
      return {
        id: e.name,
        path,
        spec: at("spec.md"),
        plan: at("plan.md"),
        tasksPath,
        tasks: tasksPath ? parseTasks(read(root, tasksPath) ?? "") : [],
        artifacts: files.filter((f) => f.endsWith(".md")),
      };
    });
}

const VAGUE = [
  "fast",
  "quick",
  "quickly",
  "scalable",
  "robust",
  "intuitive",
  "user-friendly",
  "easy",
  "easily",
  "simple",
  "efficient",
  "efficiently",
  "performant",
  "seamless",
  "seamlessly",
  "flexible",
  "reliable",
  "responsive",
  "appropriate",
  "reasonable",
  "high-performance",
  "lightweight",
];
/** HTML element names, so `<button>` in a scenario is never read as a placeholder. */
const HTML_TAGS = new Set(
  "a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary sup svg table tbody td template textarea tfoot th thead time title tr track u ul var video wbr".split(
    " ",
  ),
);
const BRACKET_PLACEHOLDER = /\[([A-Z][A-Z0-9_]*(?:[ _][A-Z0-9_]+)*)\]/g;
const ANGLE_PLACEHOLDER = /(?<![\w$.])<([a-z]+(?: [a-z]+){0,4})>/g;
/** A marker standing in for content: at the start of a line or value, not prose that mentions it. */
const MARKER =
  /(?:^[\s>*#\d.-]*(?:\*\*[^*]+\*\*:?\s*)?|[:|(]\s*)(TODO|TBD|TKTK|FIXME)(?=\s*(?:$|[:.,;)—-]))|\?\?\?/;
const CLARIFY = /\[NEEDS CLARIFICATION|:\s*NEEDS CLARIFICATION\b/;
const ASSUMPTION = /\[ASSUMPTION:/i;
const NORMATIVE = /\b(SHALL|MUST)\b/;
const COVERS = /\bcovers?:\s*([^)\]\n]*)/i;

interface Ctx {
  root: string;
  findings: Finding[];
  fp: ReturnType<typeof fingerprinter>;
  checks: Set<SpecCheck>;
  vague: RegExp;
  notEvaluated: { area: string; reason: string }[];
}
function add(
  ctx: Ctx,
  ruleId: string,
  path: string,
  line: number,
  message: string,
  snippet = "",
) {
  const rule = specRule(ruleId);
  if (!ctx.checks.has(rule.check)) return;
  ctx.findings.push({
    id: ctx.fp(rule.id, path, `${message}\0${snippet}`),
    rule: rule.id,
    severity: rule.severity,
    confidence: rule.confidence,
    path,
    line,
    message,
    preview: maskSensitive(snippet.trim()).slice(0, 160),
    remediation: rule.remediation,
    references: rule.upstream,
  });
}

function checkRequirement(ctx: Ctx, path: string, r: Requirement) {
  if (!r.scenarios.length)
    add(
      ctx,
      "spec/requirement-without-scenario",
      path,
      r.line,
      `Requirement "${r.name}" has no scenario`,
      r.name,
    );
  if (!NORMATIVE.test(r.text))
    add(
      ctx,
      "spec/requirement-not-normative",
      path,
      r.line,
      NORMATIVE.test(r.name)
        ? `Requirement "${r.name}" uses SHALL/MUST only in its header; state it in the body`
        : `Requirement "${r.name}" does not use SHALL or MUST`,
      r.text.slice(0, 120),
    );
  if (r.text.length > 500)
    add(
      ctx,
      "spec/requirement-too-long",
      path,
      r.line,
      `Requirement "${r.name}" is ${r.text.length} characters`,
      r.name,
    );
  for (const s of r.scenarios) {
    const trigger = /\b(WHEN|GIVEN)\b/i.test(s.body);
    const outcome = /\bTHEN\b/i.test(s.body);
    if (!trigger || !outcome)
      add(
        ctx,
        "spec/scenario-missing-outcome",
        path,
        s.line,
        `Scenario "${s.name}" lacks ${!trigger ? "WHEN/GIVEN" : ""}${!trigger && !outcome ? " and " : ""}${!outcome ? "THEN" : ""}`,
        s.name,
      );
  }
  if (ctx.vague.test(r.text) && !/\d/.test(r.text))
    add(
      ctx,
      "spec/vague-requirement",
      path,
      r.line,
      `Requirement "${r.name}" uses an unmeasurable term`,
      r.text.slice(0, 120),
    );
}
function duplicates(
  ctx: Ctx,
  path: string,
  reqs: Requirement[],
  where: string,
) {
  const seen = new Map<string, number>();
  for (const r of reqs) {
    const k = reqKey(r.name).toLowerCase();
    if (seen.has(k))
      add(
        ctx,
        "spec/duplicate-requirement",
        path,
        r.line,
        `Requirement "${r.name}" is defined twice in ${where} (first at line ${seen.get(k)})`,
        r.name,
      );
    else seen.set(k, r.line);
  }
}
function misplaced(ctx: Ctx, path: string, spec: ReturnType<typeof parseSpec>) {
  for (const m of spec.misplacedScenarios)
    add(
      ctx,
      "spec/scenario-header-level",
      path,
      m.line,
      "Scenario header is not `#### Scenario:`",
      m.text,
    );
}

/**
 * Text-level consistency rules shared by every artifact. Fenced code, HTML
 * comments, and inline code spans are ignored, so examples never count.
 */
function textRules(ctx: Ctx, path: string, text: string) {
  const { masked, unclosed } = scanMarkup(text);
  for (const u of unclosed)
    add(
      ctx,
      "spec/unclosed-block",
      path,
      u.line,
      `Unclosed ${u.kind === "fence" ? "code fence" : "HTML comment"} hides everything after line ${u.line}`,
    );
  masked.split("\n").forEach((raw, i) => {
    // Only balanced inline code spans are ignored, and none on a line with an
    // unmatched backtick; quotes are not, because an inch mark or a stray quote
    // would otherwise hide a marker after it.
    const links =
      /!?\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])|^\s*\[[^\]]+\]:\s*\S+.*$/g;
    const markers = maskCodeSpans(raw, true).replace(links, "");
    const l = maskCodeSpans(raw).replace(links, "");
    // Template placeholders quoted as words ("TBD", “<value>”) are mentions.
    const unquoted = l.replace(
      /(^|[\s([{:=,])(?:"[^"\s][^"]*"|“[^”]*”)(?=$|[\s.,;:!?)\]}])/g,
      "$1",
    );
    if (CLARIFY.test(markers))
      add(
        ctx,
        "spec/needs-clarification",
        path,
        i + 1,
        "Unresolved clarification marker",
        raw,
      );
    if (ASSUMPTION.test(markers))
      add(
        ctx,
        "spec/unconfirmed-assumption",
        path,
        i + 1,
        "Assumption not yet confirmed by the owner",
        raw,
      );
    const found =
      MARKER.exec(unquoted)?.[1] ??
      (/\?\?\?/.test(unquoted) ? "???" : undefined) ??
      [...unquoted.matchAll(BRACKET_PLACEHOLDER)]
        .map((m) => m[1])
        .filter(
          (p) =>
            p !== "P" &&
            p !== "X" &&
            !/^US\d+$/.test(p) &&
            !p.startsWith("NEEDS CLARIFICATION"),
        )
        .map((p) => `[${p}]`)[0] ??
      [...unquoted.matchAll(ANGLE_PLACEHOLDER)]
        .map((m) => m[1])
        .filter((p) => !HTML_TAGS.has(p))
        .map((p) => `<${p}>`)[0];
    if (found)
      add(
        ctx,
        "spec/placeholder",
        path,
        i + 1,
        `Placeholder left in artifact: ${found}`,
        raw,
      );
  });
}

/**
 * Requirement names a task cites with `covers:`. A whole value that names a known
 * requirement wins (names may contain commas); otherwise `;` separates names when
 * present, else `,`.
 */
function covers(t: Task, known: Set<string>) {
  const m = COVERS.exec(t.text);
  if (!m) return null;
  const clean = (v: string) => reqKey(v.replace(/[`"*]/g, ""));
  const whole = clean(m[1]);
  if (!whole) return [];
  if (known.has(whole.toLowerCase())) return [whole];
  return m[1]
    .split(m[1].includes(";") ? ";" : ",")
    .map(clean)
    .filter((v) => v && !/^(?:after|depends on|blocked by)\b/i.test(v));
}

function checkLiving(ctx: Ctx, spec: LivingSpec) {
  const parsed = parseSpec(spec.text);
  misplaced(ctx, spec.path, parsed);
  const purpose = parsed.sections.find((s) => /^Purpose$/i.test(s.name));
  const purposeText =
    purpose?.body.replace(/<!--[\s\S]*?-->/g, "").trim() ?? "";
  if (!purpose || purposeText.length < 50 || /^(TBD|TODO)\b/i.test(purposeText))
    add(
      ctx,
      "spec/capability-missing-purpose",
      spec.path,
      purpose?.line ?? 1,
      `Capability "${spec.capability}" has ${purpose ? "a placeholder or short" : "no"} Purpose`,
      purposeText.slice(0, 80),
    );
  for (const s of parsed.sections)
    if (/^(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements$/i.test(s.name))
      add(
        ctx,
        "spec/delta-in-living-spec",
        spec.path,
        s.line,
        `Living spec contains a "${s.name}" section`,
        s.name,
      );
  for (const h of parsed.otherHeaders)
    if (h.nearMiss && /^Requirements$/i.test(h.section))
      add(
        ctx,
        "spec/requirement-header-malformed",
        spec.path,
        h.line,
        `"${h.text}" is not a \`### Requirement: <name>\` header, so it is not parsed as a requirement`,
        h.text,
      );
  duplicates(ctx, spec.path, parsed.requirements, "the living spec");
  for (const r of parsed.requirements) checkRequirement(ctx, spec.path, r);
  textRules(ctx, spec.path, spec.text);
  return parsed;
}

function checkChange(
  ctx: Ctx,
  change: Change,
  living: Map<string, Requirement[]>,
) {
  const { root } = ctx;
  if (change.archived) {
    const open = change.tasks.filter((t) => !t.done);
    if (open.length)
      add(
        ctx,
        "spec/archived-incomplete",
        change.tasksPath ?? change.path,
        open[0].line,
        `Archived change "${change.id}" has ${open.length} unchecked task(s)`,
        open[0].text,
      );
    return;
  }
  if (!change.proposal)
    add(
      ctx,
      "spec/proposal-missing",
      change.path,
      1,
      `Change "${change.id}" has no proposal.md`,
    );
  else {
    const p = parseSpec(read(root, change.proposal) ?? "");
    const why = p.sections.find((s) => /^Why$/i.test(s.name));
    const what = p.sections.find((s) => /^What Changes$/i.test(s.name));
    const whyText = why?.body.replace(/<!--[\s\S]*?-->/g, "").trim() ?? "";
    if (!why || !what || whyText.length < 50)
      add(
        ctx,
        "spec/proposal-missing-section",
        change.proposal,
        why?.line ?? 1,
        !why || !what
          ? `Proposal lacks ${!why ? "## Why" : ""}${!why && !what ? " and " : ""}${!what ? "## What Changes" : ""}`
          : `Proposal Why is ${whyText.length} characters (needs 50 or more)`,
      );
  }
  if (!change.tasksPath)
    add(
      ctx,
      "spec/tasks-missing",
      change.path,
      1,
      `Change "${change.id}" has no tasks.md`,
    );
  taskIds(ctx, change.tasksPath, change.tasks);
  const opCount = change.deltas.reduce(
    (n, d) =>
      n +
      DELTA_OPS.reduce((m, op) => m + d.delta.ops[op].length, 0) +
      d.delta.renames.length,
    0,
  );
  if (!change.skipSpecs && opCount === 0)
    add(
      ctx,
      "spec/change-without-deltas",
      change.path,
      1,
      change.deltas.length
        ? `Change "${change.id}" has delta files but no ADDED/MODIFIED/REMOVED/RENAMED requirements`
        : `Change "${change.id}" has no delta specs`,
    );
  const changeReqs: string[] = [];
  for (const d of change.deltas) {
    const { delta, path } = d;
    if (!d.capability)
      add(
        ctx,
        "spec/change-without-deltas",
        path,
        1,
        "Delta spec must sit in a capability folder (specs/<capability>/spec.md)",
      );
    misplaced(ctx, path, delta);
    for (const u of delta.unknownSections)
      add(
        ctx,
        "spec/delta-unknown-section",
        path,
        u.line,
        `Unrecognized delta section "${u.name}"`,
        u.name,
      );
    for (const s of delta.stray)
      add(
        ctx,
        "spec/delta-stray-requirement",
        path,
        s.line,
        `Requirement "${s.name}" sits under "${s.section || "no section"}"`,
        s.name,
      );
    for (const u of delta.unpairedRenames)
      add(
        ctx,
        "spec/rename-malformed",
        path,
        u.line,
        `Unpaired rename: ${u.text}`,
        u.text,
      );
    for (const r of delta.renamedBlocks)
      add(
        ctx,
        "spec/rename-malformed",
        path,
        r.line,
        `Requirement block "${r.name}" under RENAMED is never applied; RENAMED takes only FROM/TO lines`,
        r.name,
      );
    for (const h of delta.otherHeaders)
      if (/^(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements$/i.test(h.section))
        add(
          ctx,
          "spec/requirement-header-malformed",
          path,
          h.line,
          h.nearMiss
            ? `"${h.text}" is not a \`### Requirement: <name>\` header; archive would drop it`
            : `"${h.text}" ends the requirement block above it inside "${h.section}"; archive would drop its content`,
          h.text,
        );
    if (delta.purpose !== null && living.has(d.capability))
      add(
        ctx,
        "spec/delta-purpose-ignored",
        path,
        delta.sections.find((s) => /^Purpose$/i.test(s.name))?.line ?? 1,
        `${d.capability} already has a spec of record; archive does not apply this Purpose`,
        delta.purpose.slice(0, 80),
      );
    const renameKeys = (pick: "from" | "to") => {
      const seen = new Map<string, number>();
      for (const rn of delta.renames) {
        const k = reqKey(rn[pick]).toLowerCase();
        if (seen.has(k))
          add(
            ctx,
            "spec/delta-conflict",
            path,
            rn.line,
            `"${rn[pick]}" is the ${pick === "from" ? "source" : "target"} of two renames (first at line ${seen.get(k)})`,
            rn[pick],
          );
        else seen.set(k, rn.line);
      }
    };
    renameKeys("from");
    renameKeys("to");
    for (const op of DELTA_OPS)
      duplicates(ctx, path, delta.ops[op], `${op} Requirements`);
    for (const op of ["ADDED", "MODIFIED"] as DeltaOp[])
      for (const r of delta.ops[op]) {
        checkRequirement(ctx, path, r);
        changeReqs.push(reqKey(r.name).toLowerCase());
      }
    for (const r of delta.ops.REMOVED)
      if (!/\*\*(Reason|Migration)\*\*/i.test(r.raw))
        add(
          ctx,
          "spec/removed-without-reason",
          path,
          r.line,
          `REMOVED "${r.name}" gives no Reason or Migration`,
          r.name,
        );
    // Cross-operation conflicts.
    const names = new Map<string, DeltaOp>();
    for (const op of ["ADDED", "MODIFIED", "REMOVED"] as DeltaOp[])
      for (const r of delta.ops[op]) {
        const k = reqKey(r.name).toLowerCase();
        const prior = names.get(k);
        if (prior && prior !== op)
          add(
            ctx,
            "spec/delta-conflict",
            path,
            r.line,
            `"${r.name}" appears in both ${prior} and ${op}`,
            r.name,
          );
        else names.set(k, op);
      }
    for (const rn of delta.renames) {
      if (names.get(reqKey(rn.from).toLowerCase()) === "MODIFIED")
        add(
          ctx,
          "spec/delta-conflict",
          path,
          rn.line,
          `MODIFIED uses the old name "${rn.from}" of a rename; use the new name`,
          rn.from,
        );
      if (names.get(reqKey(rn.to).toLowerCase()) === "ADDED")
        add(
          ctx,
          "spec/delta-conflict",
          path,
          rn.line,
          `RENAMED target "${rn.to}" collides with an ADDED requirement`,
          rn.to,
        );
    }
    // Against the living spec.
    const base = living.get(d.capability);
    const baseNames = new Map(
      (base ?? []).map((r) => [reqKey(r.name).toLowerCase(), r]),
    );
    for (const rn of delta.renames) {
      if (!baseNames.has(reqKey(rn.from).toLowerCase()))
        add(
          ctx,
          "spec/delta-target-missing",
          path,
          rn.line,
          `RENAMED source "${rn.from}" is not in ${d.capability}`,
          rn.from,
        );
      if (
        reqKey(rn.to).toLowerCase() !== reqKey(rn.from).toLowerCase() &&
        baseNames.has(reqKey(rn.to).toLowerCase())
      )
        add(
          ctx,
          "spec/delta-added-exists",
          path,
          rn.line,
          `RENAMED target "${rn.to}" already exists in ${d.capability}`,
          rn.to,
        );
    }
    const renamedTo = new Map(
      delta.renames.map((rn) => [
        reqKey(rn.to).toLowerCase(),
        reqKey(rn.from).toLowerCase(),
      ]),
    );
    for (const op of ["MODIFIED", "REMOVED"] as DeltaOp[])
      for (const r of delta.ops[op]) {
        const k = reqKey(r.name).toLowerCase();
        const target = baseNames.get(renamedTo.get(k) ?? k);
        if (!target) {
          add(
            ctx,
            "spec/delta-target-missing",
            path,
            r.line,
            `${op} "${r.name}" is not in ${base ? d.capability : `a living spec (no ${d.capability} capability yet)`}`,
            r.name,
          );
          continue;
        }
        if (op === "MODIFIED") {
          const kept = new Set(
            r.scenarios.map((s) => reqKey(s.name).toLowerCase()),
          );
          const lost = target.scenarios.filter(
            (s) => !kept.has(reqKey(s.name).toLowerCase()),
          );
          if (lost.length)
            add(
              ctx,
              "spec/delta-scenario-loss",
              path,
              r.line,
              `MODIFIED "${r.name}" drops scenario(s): ${lost.map((s) => s.name).join(", ")}`,
              r.name,
            );
        }
      }
    for (const r of delta.ops.ADDED)
      if (baseNames.has(reqKey(r.name).toLowerCase()))
        add(
          ctx,
          "spec/delta-added-exists",
          path,
          r.line,
          `ADDED "${r.name}" already exists in ${d.capability}`,
          r.name,
        );
  }
  for (const a of change.artifacts) textRules(ctx, a, read(root, a) ?? "");
  // Coverage: only when tasks cite what they cover.
  const known = new Set([
    ...changeReqs,
    ...change.deltas.flatMap((d) =>
      (living.get(d.capability) ?? []).map((r) => reqKey(r.name).toLowerCase()),
    ),
  ]);
  const cited = change.tasks.map((t) => ({ t, c: covers(t, known) }));
  if (change.tasks.length && cited.some((x) => x.c?.length)) {
    const covered = new Set(
      cited.flatMap((x) => x.c ?? []).map((c) => c.toLowerCase()),
    );
    for (const d of change.deltas)
      for (const r of [...d.delta.ops.ADDED, ...d.delta.ops.MODIFIED])
        if (!covered.has(reqKey(r.name).toLowerCase()))
          add(
            ctx,
            "spec/requirement-uncovered",
            d.path,
            r.line,
            `No task covers "${r.name}"`,
            r.name,
          );
    for (const { t, c } of cited)
      for (const name of c ?? [])
        if (!known.has(name.toLowerCase()))
          add(
            ctx,
            "spec/task-unknown-reference",
            change.tasksPath ?? change.path,
            t.line,
            `Task cites unknown requirement "${name}"`,
            t.text,
          );
  } else if (change.tasks.length && ctx.checks.has("consistency"))
    ctx.notEvaluated.push({
      area: `${change.path} coverage`,
      reason:
        "No task cites `covers: <Requirement>`, so requirement-to-task coverage was not evaluated.",
    });
}

function taskIds(ctx: Ctx, path: string | null, tasks: Task[]) {
  if (!path) return;
  const seen = new Set<string>();
  for (const t of tasks) {
    if (!t.id) continue;
    if (seen.has(t.id))
      add(
        ctx,
        "spec/task-duplicate-id",
        path,
        t.line,
        `Task ID ${t.id} is used twice`,
        t.text,
      );
    seen.add(t.id);
  }
}

function checkFeature(ctx: Ctx, f: Feature) {
  const { root } = ctx;
  if (!f.spec) {
    if (f.plan || f.tasksPath)
      add(
        ctx,
        "spec/feature-missing-spec",
        f.path,
        1,
        `Feature "${f.id}" has no spec.md`,
      );
  } else {
    const text = read(root, f.spec) ?? "";
    const s = parseSpecKit(text);
    for (const [label, rx] of [
      ["User Scenarios & Testing", /User Scenarios/i],
      ["Requirements", /^Requirements\b/i],
      ["Success Criteria", /Success Criteria/i],
    ] as const)
      if (!s.sections.some((x) => rx.test(x)))
        add(
          ctx,
          "spec/spec-kit-missing-section",
          f.spec,
          1,
          `spec.md lacks "## ${label}"`,
        );
    for (const m of s.storyHeadersWithoutPriority)
      add(
        ctx,
        "spec/user-story-missing-priority",
        f.spec,
        m.line,
        "User story has no priority",
        m.text,
      );
    for (const st of s.stories)
      if (!st.acceptance)
        add(
          ctx,
          "spec/user-story-missing-acceptance",
          f.spec,
          st.line,
          `${st.id} has no Given/When/Then scenario`,
          st.title,
        );
    const defs = s.ids.filter(
      (x) =>
        /^\s*[-*]\s+\*\*(FR|SC|NFR)-\d+\*\*/.test(x.text) &&
        x.text.includes(`**${x.id}**`) &&
        x.text.indexOf(`**${x.id}**`) < 8,
    );
    const seen = new Map<string, number>();
    for (const d of defs) {
      if (seen.has(d.id))
        add(
          ctx,
          "spec/duplicate-id",
          f.spec,
          d.line,
          `${d.id} is defined twice (first at line ${seen.get(d.id)})`,
          d.text,
        );
      else seen.set(d.id, d.line);
      const body = d.text.replace(/^\s*[-*]\s+\*\*[A-Z]+-\d+\*\*:?/, "");
      if (ctx.vague.test(body) && !/\d/.test(body))
        add(
          ctx,
          "spec/vague-requirement",
          f.spec,
          d.line,
          `${d.id} uses an unmeasurable term`,
          body,
        );
    }
    if (f.tasks.length) {
      const storyIds = new Set(s.stories.map((x) => x.id));
      const labelled = f.tasks.filter((t) => t.story);
      if (labelled.length) {
        for (const st of s.stories)
          if (!labelled.some((t) => t.story === st.id))
            add(
              ctx,
              "spec/requirement-uncovered",
              f.spec,
              st.line,
              `No task is labelled [${st.id}]`,
              st.title,
            );
        for (const t of labelled)
          if (t.story && !storyIds.has(t.story))
            add(
              ctx,
              "spec/task-unknown-reference",
              f.tasksPath ?? f.path,
              t.line,
              `Task labels unknown story [${t.story}]`,
              t.text,
            );
      }
      const idRefs = f.tasks.map((t) => ({
        t,
        ids: [...t.text.matchAll(/\b((?:FR|SC|NFR)-\d{2,})\b/g)].map(
          (m) => m[1],
        ),
      }));
      if (idRefs.some((x) => x.ids.length)) {
        const cited = new Set(idRefs.flatMap((x) => x.ids));
        for (const d of seen.keys())
          if (d.startsWith("FR-") && !cited.has(d))
            add(
              ctx,
              "spec/requirement-uncovered",
              f.spec,
              seen.get(d) ?? 1,
              `No task cites ${d}`,
              d,
            );
        for (const { t, ids } of idRefs)
          for (const id of ids)
            if (!seen.has(id))
              add(
                ctx,
                "spec/task-unknown-reference",
                f.tasksPath ?? f.path,
                t.line,
                `Task cites undefined ${id}`,
                t.text,
              );
      }
      if (
        !labelled.length &&
        !idRefs.some((x) => x.ids.length) &&
        ctx.checks.has("consistency")
      )
        ctx.notEvaluated.push({
          area: `${f.path} coverage`,
          reason:
            "Tasks carry no [US#] labels or FR/SC IDs, so coverage was not evaluated.",
        });
    }
  }
  if (!f.tasksPath && f.plan)
    add(
      ctx,
      "spec/tasks-missing",
      f.path,
      1,
      `Feature "${f.id}" has a plan but no tasks.md`,
    );
  taskIds(ctx, f.tasksPath, f.tasks);
  if (f.tasksPath)
    for (const t of f.tasks)
      if (!t.id || !t.id.startsWith("T"))
        add(
          ctx,
          "spec/task-format",
          f.tasksPath,
          t.line,
          "Task has no T### ID",
          t.text,
        );
  for (const a of f.artifacts) textRules(ctx, a, read(root, a) ?? "");
}

export function resolveSpecChecks(cfg: Config, requested?: string[]) {
  const list =
    (requested?.length ? requested : cfg.spec?.checks) ?? SPEC_CHECKS;
  for (const c of list)
    if (!SPEC_CHECKS.includes(c as SpecCheck))
      throw Error(
        `Unknown spec check: ${c}. Choose from: ${SPEC_CHECKS.join(", ")}`,
      );
  return [...new Set(list)] as SpecCheck[];
}

function failOn(cfg: Config, options: SpecOptions): Severity {
  if (options.strict || cfg.spec?.strict) return "medium";
  return cfg.spec?.failOn ?? "high";
}

/** Validates (structure) and analyzes (consistency) every spec artifact. Read-only. */
export function specScan(root: string, cfg: Config, options: SpecOptions = {}) {
  const checks = resolveSpecChecks(cfg, options.checks);
  const vague = new RegExp(
    `\\b(${[...VAGUE, ...(cfg.spec?.vagueTerms ?? [])].map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
    "i",
  );
  const ctx: Ctx = {
    root,
    findings: [],
    fp: fingerprinter(),
    checks: new Set(checks),
    vague,
    notEvaluated: [],
  };
  skipped = new Map();
  try {
    return scanWith(root, cfg, options, ctx, checks);
  } finally {
    skipped = null;
  }
}
function scanWith(
  root: string,
  cfg: Config,
  options: SpecOptions,
  ctx: Ctx,
  checks: SpecCheck[],
) {
  const wss = workspaces(root, cfg);
  let matched = !options.change;
  const units: {
    layout: SpecLayout;
    kind: string;
    id: string;
    path: string;
  }[] = [];
  for (const ws of wss) {
    const living = livingSpecs(root, ws);
    const base = new Map<string, Requirement[]>();
    for (const spec of living) {
      const parsed = options.change
        ? parseSpec(spec.text)
        : checkLiving(ctx, spec);
      base.set(spec.capability, parsed.requirements);
      if (!options.change)
        units.push({
          layout: ws.layout,
          kind: "capability",
          id: spec.capability,
          path: spec.path,
        });
    }
    for (const c of [
      ...changes(root, ws),
      ...(options.change ? [] : changes(root, ws, true)),
    ]) {
      if (options.change && c.id !== options.change) continue;
      matched = true;
      checkChange(ctx, c, base);
      units.push({
        layout: ws.layout,
        kind: c.archived ? "archived-change" : "change",
        id: c.id,
        path: c.path,
      });
    }
    for (const f of features(root, ws)) {
      if (options.change && f.id !== options.change) continue;
      matched = true;
      checkFeature(ctx, f);
      units.push({
        layout: ws.layout,
        kind: "feature",
        id: f.id,
        path: f.path,
      });
    }
    if (!options.change) {
      if (!ws.constitution)
        add(
          ctx,
          "spec/constitution-missing",
          ws.constitutionPath,
          1,
          `No ${ws.layout} constitution or project principles at ${ws.constitutionPath}`,
        );
      else if (ws.constitution.endsWith(".md"))
        textRules(ctx, ws.constitution, read(root, ws.constitution) ?? "");
      if (ws.glossary)
        textRules(ctx, ws.glossary, read(root, ws.glossary) ?? "");
    }
  }
  if (!matched)
    throw Error(
      `Unknown spec change or feature: ${options.change}. Run backstage spec status.`,
    );
  for (const s of skipped?.values() ?? [])
    if (
      !options.change ||
      units.some((u) => s.dir === u.path || s.dir.startsWith(`${u.path}/`))
    )
      add(
        ctx,
        "spec/unsafe-path",
        s.dir,
        1,
        `Skipped ${JSON.stringify(s.name)} in ${s.dir}: the name cannot be read or moved safely`,
        JSON.stringify(s.name),
      );
  if (!wss.length)
    ctx.notEvaluated.push({
      area: "spec layout",
      reason:
        "No Backstage (specs/), OpenSpec (openspec/), or Spec Kit (.specify/, specs/NNN-feature) layout found. Run backstage spec init to start one.",
    });
  const threshold = failOn(cfg, options);
  const { kept, suppressed, expired } = applySuppressions(
    ctx.findings,
    cfg.spec?.suppressions,
  );
  const ranked = rank(kept);
  const limit = options.limit ?? 500;
  const byCheck = Object.fromEntries(
    checks.map((c) => [
      c,
      ranked.filter((f) => specRule(f.rule).check === c).length,
    ]),
  );
  return {
    status: statusFor(ranked, threshold),
    failOn: threshold,
    checks,
    layouts: wss.map((w) => w.layout),
    units,
    findingCount: ranked.length,
    summary: countBySeverity(ranked),
    byCheck,
    findings: ranked.slice(0, limit),
    truncated: ranked.length > limit,
    suppressed: suppressed.length,
    expiredSuppressions: expired.map((s) => ({
      rule: s.rule,
      path: s.path,
      expires: s.expires,
    })),
    notEvaluated: ctx.notEvaluated,
    note: SPEC_NOTE,
  };
}

function nextStep(c: Change, findings: Finding[]) {
  const mine = findings.filter(
    (f) => f.path.startsWith(`${c.path}/`) || f.path === c.path,
  );
  if (!c.proposal) return "Write proposal.md (backstage-spec-propose)";
  if (mine.some((f) => f.rule === "spec/needs-clarification"))
    return "Resolve clarification markers (backstage-spec-clarify)";
  if (!c.deltas.length && !c.skipSpecs)
    return "Add delta specs (backstage-spec-propose)";
  if (!c.tasksPath) return "Break the change into tasks (backstage-spec-tasks)";
  if (
    mine.some(
      (f) => SEVERITIES.indexOf(f.severity) <= SEVERITIES.indexOf("high"),
    )
  )
    return `Fix high findings: backstage spec validate ${c.id}`;
  if (
    mine.some(
      (f) => SEVERITIES.indexOf(f.severity) <= SEVERITIES.indexOf("medium"),
    )
  )
    return `Resolve remaining findings until backstage spec validate ${c.id} --strict and backstage spec analyze ${c.id} --strict pass`;
  const open = c.tasks.find((t) => !t.done);
  if (open)
    return `Implement task ${open.id ?? `line ${open.line}`}: ${open.text.slice(0, 80)} (backstage-spec-implement)`;
  return `Verify, then archive: backstage spec archive ${c.id} (backstage-spec-verify, backstage-spec-archive)`;
}

/** Read-only overview of layouts, capabilities, active changes, features, and next steps. */
export function specStatus(
  root: string,
  cfg: Config,
  options: SpecOptions = {},
) {
  if (options.change) specScan(root, cfg, { change: options.change, limit: 1 });
  const scanned = specScan(root, cfg, {
    ...options,
    change: undefined,
    limit: 10000,
  });
  // Archive readiness always uses every check, whatever checks were requested or configured.
  const gate =
    scanned.checks.length === SPEC_CHECKS.length
      ? scanned
      : specScan(root, cfg, {
          ...options,
          change: undefined,
          checks: [...SPEC_CHECKS],
          limit: 10000,
        });
  const pending = read(root, PENDING);
  const out = workspaces(root, cfg).map((ws) => {
    const capabilities = livingSpecs(root, ws).map((s) => {
      const p = parseSpec(s.text);
      return {
        capability: s.capability,
        path: s.path,
        requirements: p.requirements.length,
        scenarios: p.requirements.reduce((n, r) => n + r.scenarios.length, 0),
      };
    });
    const active = changes(root, ws)
      .filter((c) => !options.change || c.id === options.change)
      .map((c) => {
        const done = c.tasks.filter((t) => t.done).length;
        const mine = scanned.findings.filter(
          (f) => f.path.startsWith(`${c.path}/`) || f.path === c.path,
        );
        const blocking = archiveBlocking(gate.findings, c).length;
        const ops = Object.fromEntries(
          DELTA_OPS.map((op) => [
            op.toLowerCase(),
            c.deltas.reduce(
              (n, d) =>
                n +
                (op === "RENAMED"
                  ? d.delta.renames.length
                  : d.delta.ops[op].length),
              0,
            ),
          ]),
        );
        return {
          id: c.id,
          path: c.path,
          artifacts: {
            proposal: Boolean(c.proposal),
            design: Boolean(c.design),
            tasks: Boolean(c.tasksPath),
            deltas: c.deltas.map((d) => d.capability),
          },
          deltas: ops,
          tasks: {
            done,
            total: c.tasks.length,
            open: c.tasks
              .filter((t) => !t.done)
              .slice(0, options.change ? 50 : 3)
              .map((t) => ({ id: t.id, line: t.line, text: t.text })),
          },
          findings: mine.length,
          blocking,
          readyToArchive:
            blocking === 0 &&
            c.tasks.length > 0 &&
            done === c.tasks.length &&
            (c.deltas.length > 0 || c.skipSpecs),
          next: nextStep(c, gate.findings),
        };
      });
    const feats = features(root, ws)
      .filter((f) => !options.change || f.id === options.change)
      .map((f) => {
        const done = f.tasks.filter((t) => t.done).length;
        const next = !f.spec
          ? "Write spec.md (backstage-spec-prd or backstage-spec-propose)"
          : !f.plan
            ? "Write plan.md (backstage-spec-design)"
            : !f.tasksPath
              ? "Write tasks.md (backstage-spec-tasks)"
              : done < f.tasks.length
                ? `Implement ${f.tasks.find((t) => !t.done)?.id ?? "next task"} (backstage-spec-implement)`
                : "Verify against spec.md (backstage-spec-verify)";
        return {
          id: f.id,
          path: f.path,
          artifacts: {
            spec: Boolean(f.spec),
            plan: Boolean(f.plan),
            tasks: Boolean(f.tasksPath),
          },
          tasks: {
            done,
            total: f.tasks.length,
            open: f.tasks
              .filter((t) => !t.done)
              .slice(0, options.change ? 50 : 3)
              .map((t) => ({ id: t.id, line: t.line, text: t.text })),
          },
          next,
        };
      });
    return {
      layout: ws.layout,
      present: ws.present,
      specsDir: ws.specsDir,
      changesDir: ws.changesDir,
      constitution: ws.constitution,
      glossary: ws.glossary,
      capabilities,
      changes: active,
      archived: ws.archiveDir
        ? entries(root, ws.archiveDir).filter((e) => e.isDirectory()).length
        : 0,
      features: feats,
    };
  });
  return {
    status: scanned.status,
    workspaces: out,
    interruptedArchive: pending ? JSON.parse(pending) : null,
    findingCount: scanned.findingCount,
    summary: scanned.summary,
    next: pending
      ? `An archive was interrupted (${PENDING}); run backstage recover to inspect it and backstage recover --apply to roll it back`
      : out.length
        ? "Run backstage spec validate and backstage spec analyze before implementing; archive with backstage spec archive <change>."
        : "No spec layout yet: run backstage spec init --dry-run, or follow backstage-spec to choose a track.",
    note: SPEC_NOTE,
  };
}

const CHANGE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function targetWorkspace(root: string, cfg: Config, kinds: SpecLayout[]) {
  const wss = workspaces(root, cfg).filter((w) => kinds.includes(w.layout));
  const present = wss.filter((w) => w.present);
  if (present.length > 1)
    throw Error(
      `Several spec layouts found (${present.map((w) => w.layout).join(", ")}); set spec.layout in backstage.yaml`,
    );
  return present[0] ?? wss[0] ?? null;
}

/** Plans (and with apply, writes) a new change or Spec Kit feature scaffold. Never overwrites. */
export function specNew(
  root: string,
  cfg: Config,
  id: string,
  options: { capability?: string; apply?: boolean; title?: string } = {},
) {
  const clean = id.trim().toLowerCase();
  if (!CHANGE_ID.test(clean) || clean.length > 64)
    throw Error(
      "Change IDs are kebab-case (a-z, 0-9, hyphens), up to 64 characters, for example add-export-csv",
    );
  const ws =
    targetWorkspace(root, cfg, SPEC_LAYOUTS) ??
    workspaces(root, { ...cfg, spec: { ...cfg.spec, layout: "backstage" } })[0];
  const date = new Date().toLocaleDateString("en-CA");
  const writes: { path: string; content: string }[] = [];
  let dir: string;
  if (ws.layout === "spec-kit") {
    const names = entries(root, ws.changesDir)
      .filter((e) => e.isDirectory() && FEATURE_DIR.test(e.name))
      .map((e) => e.name);
    const existing = names.find((n) =>
      new RegExp(`^(?:\\d{3,}|\\d{8}-\\d{6})-${clean}$`).test(n),
    );
    if (existing) throw Error(`Feature already exists: ${existing}`);
    const stamped = names.filter((n) => /^\d{8}-\d{6}-/.test(n));
    const nums = names
      .filter((n) => !/^\d{8}-\d{6}-/.test(n))
      .map((n) => Number(/^(\d{3,})-/.exec(n)?.[1]));
    let next: string;
    if (stamped.length && !nums.length) {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      next = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    } else
      next = String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, "0");
    dir = `${ws.changesDir}/${next}-${clean}`;
    writes.push({
      path: `${dir}/spec.md`,
      content: specKitTemplate(
        options.title ?? clean.replace(/-/g, " "),
        `${next}-${clean}`,
        date,
      ),
    });
  } else {
    const cap = (options.capability ?? clean).trim();
    if (!cap.split("/").every((p) => CHANGE_ID.test(p)))
      throw Error(
        "Capability paths are kebab-case segments, for example auth or billing/invoices",
      );
    dir = `${ws.changesDir}/${clean}`;
    writes.push(
      { path: `${dir}/proposal.md`, content: proposalTemplate(clean, cap) },
      { path: `${dir}/design.md`, content: designTemplate(clean) },
      { path: `${dir}/tasks.md`, content: tasksTemplate(clean) },
      { path: `${dir}/specs/${cap}/spec.md`, content: deltaTemplate(cap) },
    );
    if (ws.layout === "openspec")
      writes.push({
        path: `${dir}/.openspec.yaml`,
        content: `schema: spec-driven\ncreated: ${date}\n`,
      });
  }
  if (
    isDir(root, dir) ||
    (ws.archiveDir &&
      entries(root, ws.archiveDir).some(
        (e) =>
          e.name === clean ||
          (e.name.endsWith(`-${clean}`) &&
            /^\d{4}-\d{2}-\d{2}-/.test(e.name) &&
            e.name.slice(11) === clean),
      ))
  )
    throw Error(`Change or feature already exists: ${clean}`);
  if (options.apply)
    locked(root, () => {
      if (isDir(root, dir)) throw Error(`Change already exists: ${dir}`);
      for (const w of writes) atomic(root, w.path, w.content);
    });
  return {
    action: "create",
    layout: ws.layout,
    id: clean,
    directory: dir,
    files: writes.map((w) => w.path),
    digest: digest(json(writes.map((w) => [w.path, digest(w.content)]))),
    applied: Boolean(options.apply),
    next: options.apply
      ? `Fill the proposal with backstage-spec-propose, then run backstage spec validate ${clean}`
      : "Re-run with --apply to write these files",
  };
}

/** Plans (and with apply, writes) the Backstage layout's constitution, glossary, and README. Skips existing files. */
export function specInit(
  root: string,
  cfg: Config,
  options: { apply?: boolean } = {},
) {
  const existing = workspaces(root, cfg).filter(
    (w) => w.present && w.layout !== "backstage",
  );
  if (existing.length && !cfg.spec?.layout)
    throw Error(
      `This project already uses ${existing.map((w) => w.layout).join(", ")}; Backstage reads it in place. Set spec.layout: backstage to add a parallel Backstage layout.`,
    );
  if (cfg.spec?.layout && cfg.spec.layout !== "backstage")
    throw Error(
      `spec init scaffolds the Backstage layout; for ${cfg.spec.layout}, use its own initializer and let Backstage read it in place.`,
    );
  const r = specRoot(cfg);
  const date = new Date().toLocaleDateString("en-CA");
  const plan = [
    { path: `${r}/README.md`, content: readmeTemplate(r) },
    { path: `${r}/constitution.md`, content: constitutionTemplate(date) },
    { path: `${r}/glossary.md`, content: glossaryTemplate() },
    { path: `${r}/capabilities/.gitkeep`, content: "" },
    { path: `${r}/changes/archive/.gitkeep`, content: "" },
  ].map((p) => ({ ...p, action: isFile(root, p.path) ? "keep" : "create" }));
  const writes = plan.filter((p) => p.action === "create");
  if (options.apply && writes.length)
    locked(root, () => {
      for (const w of writes)
        if (!isFile(root, w.path)) atomic(root, w.path, w.content);
    });
  return {
    action: writes.length ? "create" : "none",
    layout: "backstage",
    root: r,
    files: plan.map(({ path, action }) => ({ path, action })),
    applied: Boolean(options.apply) && writes.length > 0,
    next:
      options.apply || !writes.length
        ? "Shape the constitution with backstage-spec-constitution, then start a change: backstage spec new <change-id>"
        : "Re-run with --apply to write these files",
  };
}

/** A line and its own terminator, so untouched lines keep their exact bytes. */
interface Line {
  text: string;
  eol: string;
}
function splitLines(text: string): Line[] {
  const out: Line[] = [];
  const re = /\r\n|\n|\r/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push({ text: text.slice(last, m.index), eol: m[0] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ text: text.slice(last), eol: "" });
  return out;
}
const blank = (l: Line | undefined) => Boolean(l) && !l?.text.trim();
/**
 * Applies one capability delta to living spec text in OpenSpec order (RENAMED,
 * REMOVED, MODIFIED, ADDED). Only the touched requirement blocks change; every
 * other byte is preserved: line endings (per line, so mixed files stay mixed),
 * a byte order mark, blank-line runs around replaced blocks, trailing content
 * such as a `---` footer or link definitions, and the file ending (including
 * no final newline). Inserted lines use the file's dominant line ending.
 */
export function mergeDelta(
  living: string | null,
  delta: ParsedDelta,
  capability: string,
  changeId: string,
) {
  const source =
    living ??
    livingSpecSkeleton(
      capability,
      delta.purpose?.trim() ||
        `TBD - created by archiving change ${changeId}. Update Purpose after archive.`,
    );
  const bom = source.charCodeAt(0) === 0xfeff ? "﻿" : "";
  const crlf = (source.match(/\r\n/g) ?? []).length;
  const lf = (source.match(/(?<!\r)\n/g) ?? []).length;
  const eol = crlf > lf ? "\r\n" : "\n";
  const lines = splitLines(stripBom(source));
  // Work as if every line were terminated; restore a missing final newline at the end.
  const noFinalNewline = lines.length > 0 && lines.at(-1)?.eol === "";
  if (noFinalNewline) (lines.at(-1) as Line).eol = eol;
  const text = () => lines.map((l) => l.text + l.eol).join("");
  const fresh = (texts: string[]) => texts.map((t) => ({ text: t, eol }));
  const errors: string[] = [];
  const counts = { added: 0, modified: 0, removed: 0, renamed: 0 };
  for (const u of parseSpec(source).unclosed)
    errors.push(`spec of record has an unclosed ${u.kind} at line ${u.line}`);
  for (const u of delta.unclosed)
    errors.push(`delta has an unclosed ${u.kind} at line ${u.line}`);
  if (errors.length) return { text: living ?? source, errors, counts };
  const find = (name: string, except?: number) =>
    parseSpec(text()).requirements.find(
      (r) =>
        r.line !== except &&
        reqKey(r.name).toLowerCase() === reqKey(name).toLowerCase(),
    );
  for (const rn of delta.renames) {
    const r = find(rn.from);
    if (!r) {
      errors.push(`RENAMED source "${rn.from}" not found`);
      continue;
    }
    if (find(rn.to, r.line)) {
      errors.push(`RENAMED target "${rn.to}" already exists`);
      continue;
    }
    const l = lines[r.line - 1];
    l.text = l.text.replace(
      /^( {0,3}###\s+Requirement:\s*).*$/,
      (_, prefix: string) => `${prefix}${rn.to}`,
    );
    counts.renamed++;
  }
  for (const rem of delta.ops.REMOVED) {
    const r = find(rem.name);
    if (!r) {
      errors.push(`REMOVED "${rem.name}" not found`);
      continue;
    }
    // Take the blank lines after the block too; at the end of the file take the
    // blank lines before it instead, so the file ending stays as it was.
    let start = r.line - 1;
    let end = r.end;
    while (end < lines.length && blank(lines[end])) end++;
    if (end >= lines.length) {
      end = r.end;
      while (start > 0 && blank(lines[start - 1])) start--;
    }
    lines.splice(start, end - start);
    counts.removed++;
  }
  for (const mod of delta.ops.MODIFIED) {
    const r = find(mod.name);
    if (!r) {
      errors.push(`MODIFIED "${mod.name}" not found`);
      continue;
    }
    lines.splice(
      r.line - 1,
      r.end - (r.line - 1),
      ...fresh(mod.raw.split("\n")),
    );
    counts.modified++;
  }
  for (const a of delta.ops.ADDED) {
    if (find(a.name)) {
      errors.push(`ADDED "${a.name}" already exists`);
      continue;
    }
    const spec = parseSpec(text());
    const footer = Math.min(spec.footer, lines.length);
    const reqSection = spec.sections.find((s) =>
      /^Requirements$/i.test(s.name),
    );
    const block = a.raw.split("\n");
    let at: number;
    if (reqSection) {
      const inSection = spec.requirements.filter(
        (r) => r.section === reqSection.name && r.line > reqSection.line,
      );
      const last = inSection.at(-1);
      if (last) at = last.end;
      else {
        // An empty section: after its content, before a thematic break or the footer.
        at = Math.min(
          reqSection.end,
          footer,
          spec.breaks.find((b) => b >= reqSection.line) ?? lines.length,
          lines.length,
        );
        while (at > reqSection.line && blank(lines[at - 1])) at--;
      }
    } else {
      at = footer;
      while (at > 0 && blank(lines[at - 1])) at--;
      block.unshift("## Requirements", "");
    }
    const before = at > 0 && !blank(lines[at - 1]) ? [""] : [];
    const after = at < lines.length && !blank(lines[at]) ? [""] : [];
    lines.splice(at, 0, ...fresh([...before, ...block, ...after]));
    counts.added++;
  }
  if (noFinalNewline && lines.length) (lines.at(-1) as Line).eol = "";
  return { text: bom + text(), errors, counts };
}

/** Every entry under a directory, with anything a move cannot carry safely reported. */
function tree(root: string, rel: string) {
  const files: string[] = [];
  const dirs: string[] = [rel];
  const unsupported: string[] = [];
  const visit = (dir: string, depth: number) => {
    if (depth > 32) {
      unsupported.push(`${dir} (nested deeper than 32 levels)`);
      return;
    }
    for (const e of readdirSync(scoped(root, dir), { withFileTypes: true })) {
      if (files.length + dirs.length > MAX_ENTRIES)
        throw Error(`Spec archive entry budget exceeded under ${rel}`);
      const path = `${dir}/${e.name}`;
      if (unsafeName(e.name))
        unsupported.push(
          `${dir}/${JSON.stringify(e.name)} (name with ":", "\\", or control characters cannot be moved safely)`,
        );
      else if (e.isSymbolicLink() || (!e.isFile() && !e.isDirectory()))
        unsupported.push(`${path} (symlink or special file)`);
      else if (e.isDirectory()) {
        dirs.push(path);
        visit(path, depth + 1);
      } else files.push(path);
    }
  };
  visit(rel, 0);
  return { files: files.sort(), dirs, unsupported };
}

/** High findings that make merging a change unsafe: in the change itself or in the specs of record it touches. */
function archiveBlocking(findings: Finding[], change: Change) {
  const living = new Set(
    change.deltas.map(
      (d) => `${change.workspace.specsDir}/${d.capability}/spec.md`,
    ),
  );
  return findings.filter(
    (f) =>
      SEVERITIES.indexOf(f.severity) <= SEVERITIES.indexOf("high") &&
      (f.path === change.path ||
        f.path.startsWith(`${change.path}/`) ||
        living.has(f.path)),
  );
}

const PENDING = ".backstage/spec/archive-pending.json";

function archivePlan(root: string, cfg: Config, id: string) {
  const ws = workspaces(root, cfg).find(
    (w) => w.layout !== "spec-kit" && changes(root, w).some((c) => c.id === id),
  );
  if (!ws) {
    if (
      workspaces(root, cfg).some(
        (w) =>
          w.layout === "spec-kit" && features(root, w).some((f) => f.id === id),
      )
    )
      throw Error(
        "Spec Kit features are not delta-based and have nothing to merge; mark spec.md Status: Complete instead.",
      );
    throw Error(`Unknown change: ${id}. Run backstage spec status.`);
  }
  const change = changes(root, ws).find((c) => c.id === id) as Change;
  // The archive gate runs every check, whatever spec.checks configures.
  const scan = specScan(root, cfg, { limit: 10000, checks: [...SPEC_CHECKS] });
  const blocking = archiveBlocking(scan.findings, change);
  const open = change.tasks.filter((t) => !t.done);
  const date = new Date().toLocaleDateString("en-CA");
  const destination = `${ws.archiveDir}/${date}-${id}`;
  const updates: {
    path: string;
    capability: string;
    action: string;
    counts: Record<string, number>;
    content: string;
    /** Digest of the spec of record before the merge (null when it is created). */
    before: string | null;
  }[] = [];
  const errors: string[] = [];
  for (const d of change.deltas) {
    if (!d.capability || d.capability.split("/").some(unsafeName)) {
      errors.push(
        `${d.path}: a delta must sit in a capability folder (specs/<capability>/spec.md)`,
      );
      continue;
    }
    const path = `${ws.specsDir}/${d.capability}/spec.md`;
    const current = read(root, path);
    const merged = mergeDelta(current, d.delta, d.capability, id);
    errors.push(...merged.errors.map((e) => `${d.capability}: ${e}`));
    updates.push({
      path,
      capability: d.capability,
      action: current === null ? "create" : "modify",
      counts: merged.counts,
      content: merged.text,
      before: current === null ? null : digest(current),
    });
  }
  const t = tree(root, change.path);
  const moves = t.files.map((from) => ({
    from,
    to: `${destination}${from.slice(change.path.length)}`,
  }));
  const blockers = [
    ...blocking.map((f) => `${f.rule} ${f.path}:${f.line} ${f.message}`),
    ...errors,
    ...t.unsupported.map((u) => `Cannot archive ${u}`),
    ...(open.length
      ? [
          `${open.length} unchecked task(s), first: ${open[0].text.slice(0, 80)}`,
        ]
      : []),
    ...(pathExists(root, destination)
      ? [`Archive destination exists: ${destination}`]
      : []),
    ...(read(root, PENDING) !== null
      ? [
          `An earlier archive was interrupted; run backstage recover --apply to roll it back`,
        ]
      : []),
  ];
  const approval = digest(
    json([
      id,
      destination,
      // Each spec of record before and after the merge, so an edit after the
      // preview invalidates the approval even when the merged output is unchanged.
      updates.map((u) => [u.path, u.before, digest(u.content)]),
      moves.map((m) => [
        m.from,
        m.to,
        digest(readFileSync(scoped(root, m.from))),
      ]),
      t.dirs,
    ]),
  );
  return {
    ws,
    change,
    destination,
    updates,
    moves,
    dirs: t.dirs,
    blockers,
    approval,
  };
}

/**
 * Previews merging a change's deltas into the specs of record and moving it to the
 * archive. Applying requires the preview's digest; the plan is recomputed under the
 * writer lock so the approval binds to exactly the reviewed content. Specs of record
 * are written first, then files are renamed (bytes and modes preserved); a pending
 * marker records the operation until it finishes.
 */
export function specArchive(
  root: string,
  cfg: Config,
  id: string,
  options: { apply?: boolean; approve?: string } = {},
) {
  const plan = archivePlan(root, cfg, id);
  const result = () => ({
    status: options.apply
      ? "applied"
      : plan.blockers.length
        ? "blocked"
        : "preview",
    change: id,
    layout: plan.ws.layout,
    destination: plan.destination,
    updates: plan.updates.map(({ content: _c, before: _b, ...u }) => u),
    moves: plan.moves.length,
    blockers: plan.blockers,
    approval: plan.blockers.length ? null : plan.approval,
    next: plan.blockers.length
      ? "Resolve the blockers, then preview again"
      : options.apply
        ? `Archived to ${plan.destination}; run backstage spec validate to confirm the specs of record`
        : `Review the updates, then run: backstage spec archive ${id} --apply --approve ${plan.approval}`,
  });
  if (!options.apply) return result();
  if (plan.blockers.length)
    throw Error(`Archive blocked: ${plan.blockers.join("; ")}`);
  if (options.approve !== plan.approval)
    throw Error(
      `The approval does not match the current archive plan (the change, the specs of record, or the archive date changed since the preview); preview again and supply --approve ${plan.approval}`,
    );
  locked(root, () => {
    const again = archivePlan(root, cfg, id);
    if (again.approval !== plan.approval || again.blockers.length)
      throw Error(
        "The change or specs changed since review; preview the archive again",
      );
    const journal: ArchiveJournal = {
      version: 1,
      change: id,
      source: plan.change.path,
      destination: plan.destination,
      approval: plan.approval,
      started: new Date().toISOString(),
      specs: plan.updates.map((u) => ({
        path: u.path,
        before: read(root, u.path),
        after: u.content,
      })),
      moves: plan.moves,
      dirs: plan.dirs,
    };
    atomic(root, PENDING, json(journal));
    try {
      for (const u of journal.specs) {
        if (read(root, u.path) !== u.before)
          throw Error(`Concurrent edit: ${u.path}`);
        atomic(root, u.path, u.after);
      }
      for (const d of plan.dirs)
        mkdirSync(
          scoped(
            root,
            `${plan.destination}${d.slice(plan.change.path.length)}`,
          ),
          { recursive: true },
        );
      for (const m of plan.moves)
        renameSync(scoped(root, m.from), scoped(root, m.to));
      for (const d of [...plan.dirs].sort((a, b) => b.length - a.length))
        if (emptyDir(root, d)) rmdirSync(scoped(root, d));
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      try {
        rollbackArchive(root, cfg);
      } catch (rollback) {
        throw Error(
          `Archive failed (${cause}) and automatic rollback stopped (${rollback instanceof Error ? rollback.message : String(rollback)}); resolve it, then run backstage recover --apply`,
        );
      }
      throw Error(`Archive failed and was rolled back: ${cause}`);
    }
    atomic(root, PENDING, null);
  });
  return result();
}

/** True when the path exists in any form; false when it, or a parent, is absent or a file. */
function pathExists(root: string, rel: string) {
  try {
    return (
      lstatSync(scoped(root, rel), { throwIfNoEntry: false }) !== undefined
    );
  } catch {
    return false;
  }
}
function emptyDir(root: string, rel: string) {
  try {
    const st = lstatSync(scoped(root, rel), { throwIfNoEntry: false });
    return Boolean(st?.isDirectory()) && !readdirSync(scoped(root, rel)).length;
  } catch {
    return false;
  }
}

interface ArchiveJournal {
  version: 1;
  change: string;
  source: string;
  destination: string;
  approval: string;
  started: string;
  specs: { path: string; before: string | null; after: string }[];
  moves: { from: string; to: string }[];
  dirs: string[];
}

/**
 * Reads the archive journal and refuses it unless every path sits where an
 * archive of that change would put it: `source` is `<layout>/changes/<change>`,
 * `destination` is `<layout>/changes/archive/YYYY-MM-DD-<change>`, every spec
 * of record is a `spec.md` under that layout's specs folder, every move maps a
 * file under the source to the same relative path under the destination, and
 * every folder is under the source. With a configuration, the layout must also
 * be the configured Backstage root or `openspec`.
 */
function loadJournal(root: string, cfg?: Config): ArchiveJournal | null {
  const raw = read(root, PENDING);
  if (raw === null) return null;
  const invalid = (why: string) =>
    Error(`Invalid spec archive journal: ${PENDING} (${why})`);
  let j: ArchiveJournal;
  try {
    j = JSON.parse(raw) as ArchiveJournal;
  } catch {
    throw invalid("not JSON");
  }
  const str = (p: unknown): p is string => typeof p === "string";
  const safe = (p: unknown): p is string =>
    str(p) && p.split("/").every((x) => x !== ".." && !unsafeName(x));
  const within = (p: unknown, base: string): p is string =>
    safe(p) && (p === base || p.startsWith(`${base}/`));
  if (
    j?.version !== 1 ||
    !Array.isArray(j.specs) ||
    !Array.isArray(j.moves) ||
    !Array.isArray(j.dirs)
  )
    throw invalid("unknown shape");
  if (!str(j.change) || unsafeName(j.change) || j.change === "archive")
    throw invalid("change");
  const suffix = `/changes/${j.change}`;
  if (!safe(j.source) || !j.source.endsWith(suffix))
    throw invalid("source is not <layout>/changes/<change>");
  const layoutRoot = j.source.slice(0, -suffix.length);
  if (!layoutRoot) throw invalid("source has no layout folder");
  if (cfg) {
    const allowed = ["openspec"];
    try {
      allowed.push(specRoot(cfg));
    } catch {
      // An invalid spec.root allows only the OpenSpec layout.
    }
    if (!allowed.includes(layoutRoot))
      throw invalid(`source is outside ${allowed.join(" and ")}`);
  }
  const archive = `${layoutRoot}/changes/archive`;
  if (
    !safe(j.destination) ||
    !j.destination.startsWith(`${archive}/`) ||
    !/^\d{4}-\d{2}-\d{2}-/.test(j.destination.slice(archive.length + 1)) ||
    j.destination.slice(archive.length + 12) !== j.change
  )
    throw invalid(
      "destination is not <layout>/changes/archive/<date>-<change>",
    );
  const specDirs = [`${layoutRoot}/capabilities`];
  if (layoutRoot === "openspec") specDirs.push("openspec/specs");
  if (
    !j.specs.every(
      (s) =>
        specDirs.some((d) => within(s?.path, d)) &&
        s.path.endsWith("/spec.md") &&
        (s.before === null || str(s.before)) &&
        str(s.after),
    )
  )
    throw invalid("a spec path is outside the specs of record");
  if (
    !j.moves.every(
      (m) =>
        within(m?.from, j.source) &&
        m.from !== j.source &&
        m.to === `${j.destination}${m.from.slice(j.source.length)}`,
    )
  )
    throw invalid("a move leaves the change or archive folder");
  if (!j.dirs.every((d) => within(d, j.source)))
    throw invalid("a folder is outside the change");
  return j;
}

/**
 * Rolls an interrupted archive back to the state before it started: moved files
 * return to the change folder and every spec of record gets its prior content.
 * Refuses, changing nothing, when a file was edited after the archive began.
 */
function rollbackArchive(root: string, cfg?: Config) {
  const j = loadJournal(root, cfg);
  if (!j) return { restored: false as const };
  const exists = (p: string) => {
    try {
      return (
        lstatSync(scoped(root, p), { throwIfNoEntry: false }) !== undefined
      );
    } catch {
      return false; // a parent is a file (ENOTDIR): nothing was moved there
    }
  };
  for (const s of j.specs) {
    const current = read(root, s.path);
    if (current !== s.before && current !== s.after)
      throw Error(`Spec archive recovery requires a manual merge: ${s.path}`);
  }
  for (const m of j.moves)
    if (exists(m.from) && exists(m.to))
      throw Error(
        `Spec archive recovery requires a manual merge: both ${m.from} and ${m.to} exist`,
      );
  for (const d of j.dirs) mkdirSync(scoped(root, d), { recursive: true });
  for (const m of j.moves.toReversed())
    if (exists(m.to)) renameSync(scoped(root, m.to), scoped(root, m.from));
  for (const s of j.specs.toReversed()) atomic(root, s.path, s.before);
  const left = j.dirs
    .map((d) => `${j.destination}${d.slice(j.source.length)}`)
    .sort((a, b) => b.length - a.length);
  for (const d of left) if (emptyDir(root, d)) rmdirSync(scoped(root, d));
  atomic(root, PENDING, null);
  return {
    restored: true as const,
    change: j.change,
    specs: j.specs.length,
    moves: j.moves.length,
  };
}

/** Previews or rolls back an interrupted spec archive (also run by `backstage recover --apply`). */
export function specRecover(
  root: string,
  options: { apply?: boolean } = {},
  cfg?: Config,
) {
  const j = loadJournal(root, cfg);
  if (!j) return { pending: false, action: "none" };
  if (!options.apply)
    return {
      pending: true,
      action: "roll back interrupted spec archive",
      change: j.change,
      started: j.started,
      specs: j.specs.map((s) => s.path),
      moves: j.moves.length,
      next: "Run backstage recover --apply (or backstage spec recover --apply) to restore the change and the specs of record",
    };
  return locked(root, () => rollbackArchive(root, cfg));
}

export function specRules(check?: string) {
  if (check && !SPEC_CHECKS.includes(check as SpecCheck))
    throw Error(
      `Unknown spec check: ${check}. Choose from: ${SPEC_CHECKS.join(", ")}`,
    );
  return { rules: SPEC_RULES.filter((r) => !check || r.check === check) };
}

function renderEvidence(
  scan: ReturnType<typeof specScan>,
  status: ReturnType<typeof specStatus>,
  meta: { project: string; generated: string; revision: string | null },
) {
  const rows = scan.findings
    .slice(0, 200)
    .map(
      (f) =>
        `| ${f.severity} | \`${f.rule}\` | \`${f.path}:${f.line}\` | ${f.message.replace(/\|/g, "\\|")} |`,
    );
  const changesRows = status.workspaces.flatMap((w) =>
    w.changes.map(
      (c) =>
        `| ${w.layout} | \`${c.id}\` | ${c.tasks.done}/${c.tasks.total} | ${c.blocking} | ${c.readyToArchive ? "yes" : "no"} |`,
    ),
  );
  return `# Spec evidence: ${meta.project}

- Generated: ${meta.generated}
- Revision: ${meta.revision ?? "unrecorded"}
- Backstage: ${VERSION}
- Layouts: ${scan.layouts.join(", ") || "none"}
- Status: **${scan.status}** (fails at ${scan.failOn} or above); findings ${scan.findingCount} (high ${scan.summary.high}, medium ${scan.summary.medium}, low ${scan.summary.low}, info ${scan.summary.info}); suppressed ${scan.suppressed}

## Active changes

| Layout | Change | Tasks | Blocking | Ready to archive |
| --- | --- | --- | --- | --- |
${changesRows.join("\n") || "| - | none | - | - | - |"}

## Findings

| Severity | Rule | Location | Detail |
| --- | --- | --- | --- |
${rows.join("\n") || "| - | - | - | none |"}

## Not evaluated

${scan.notEvaluated.map((n) => `- ${n.area}: ${n.reason}`).join("\n") || "- Nothing recorded."}
- Behavioral correctness: static checks cannot show that code satisfies a scenario; attach test output and the backstage-spec-verify report.

${SPEC_NOTE}
`;
}

/** Writes a Markdown and JSON spec evidence pack to .backstage/spec/. */
export function specEvidence(
  root: string,
  cfg: Config,
  options: SpecOptions = {},
) {
  const scan = specScan(root, cfg, { ...options, limit: 10000 });
  const status = specStatus(root, cfg, options);
  const generated = new Date().toISOString();
  const revision = run("git", ["rev-parse", "HEAD"], root).out.trim() || null;
  const meta = { project: basename(root), generated, revision };
  const stamp = generated.replace(/[:.]/g, "-");
  const md = `.backstage/spec/evidence-${stamp}.md`;
  const data = `.backstage/spec/evidence-${stamp}.json`;
  locked(root, () => {
    atomic(root, md, renderEvidence(scan, status, meta));
    atomic(
      root,
      data,
      json({ meta: { ...meta, backstage: VERSION }, scan, status }),
    );
  });
  return {
    status: scan.status,
    markdown: md,
    json: data,
    summary: scan.summary,
    next: `Review ${md}, then record it with: backstage workflows complete <task> --evidence ${md}`,
    note: SPEC_NOTE,
  };
}
