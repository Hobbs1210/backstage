import { existsSync, lstatSync } from "node:fs";
import { basename, posix } from "node:path";
import {
  applySuppressions,
  countBySeverity,
  type Finding,
  fingerprinter,
  maskSensitive,
  rank,
  readText,
  type Severity,
  statusFor,
} from "../compliance/common";
import type { Config } from "../core/config";
import { changedFiles, files } from "../core/files";
import { atomic, digest, json, locked, scoped, VERSION } from "../core/io";
import { run, SECRET_FORMATS } from "../core/process";
import { headingAnchors } from "../docs/pipeline";
import { screenMcpText } from "../security/injection";
import {
  BADGE_STYLES,
  type BadgeInfo,
  type BadgeStyle,
  inspectBadge,
  safeDecode,
  stackBadges,
  suggestBadges,
} from "./badges";
import {
  type FactsCache,
  justRecipes,
  parseRepository,
  type ReadmeFacts,
  readmeFacts,
} from "./facts";
import { checkIconUrl, iconUrl, isIconUrl, stackIcons } from "./icons";
import { inlineText, type ParsedReadme, parseReadme } from "./markdown";
import {
  BLOCK_NAMES,
  type BlockName,
  README_STYLES,
  type ReadmeStyle,
  renderBlock,
  renderReadme,
  renderToc,
} from "./render";
import {
  README_CHECKS,
  README_RULES,
  type ReadmeCheck,
  readmeRule,
} from "./rules";

export const README_NOTE =
  "Static, offline evidence. Badges, icons, and external links are checked against their URL grammar and the repository, never fetched; commands are compared with manifests, not executed. A README still needs a human read for accuracy and tone.";

export interface ReadmeFinding extends Finding {
  check: ReadmeCheck;
}
export interface ReadmeScanOptions {
  workspace?: string;
  limit?: number;
  changed?: boolean;
  checks?: string[];
}
export interface ReadmeFileReport {
  path: string;
  lines: number;
  words: number;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  elements: Record<string, boolean | null>;
  badges: number;
  findings: number;
  /** Personal or organization profile README: install, license, and vanity-badge checks do not apply. */
  profile: boolean;
}

const README_ANY = /^readme(?:\.[\w-]+)?$/i;
const SHELL_LANGS = new Set([
  "",
  "sh",
  "bash",
  "shell",
  "zsh",
  "console",
  "terminal",
  "shellsession",
  "fish",
  "powershell",
  "ps1",
  "pwsh",
  "cmd",
  "bat",
  "text",
]);
const WEB_PROFILES = [
  "react",
  "nextjs",
  "vue",
  "nuxt",
  "angular",
  "svelte",
  "sveltekit",
  "solid",
  "solidstart",
  "preact",
  "astro",
  "remix",
  "html",
  "blazor",
  "tanstack-start",
];
const INSTALL_CMD =
  /\b(?:npm (?:i|install|ci)\b|pnpm (?:i|install|add)\b|yarn(?: (?:install|add|global add))?\b|bun (?:install|add|i)\b|bunx\b|npx\b|pipx? install|pip3 install|uv (?:sync|pip install|add|tool install)|poetry (?:install|add)|pdm install|cargo (?:install|add|build)|go (?:install|get)|dotnet (?:add|restore|tool install|new)|gem install|bundle install|composer (?:install|require)|brew install|apt(?:-get)? install|winget install|choco install|scoop install|docker (?:pull|run|compose up)|mix deps\.get|(?:dart|flutter) pub|git clone|make install|deno (?:install|add)|curl [^|]*\|\s*(?:sh|bash))/i;
const INSTALL_HEADING =
  /\b(?:install(?:ation|ing)?|getting started|get started|quick ?start|setup|set up|download|requirements?|prerequisites)\b/i;
const USAGE_HEADING =
  /\b(?:usage|examples?|quick ?start|getting started|get started|how to use|tutorial|demo|running|run|commands?|cli|api|walkthrough|guide)\b/i;
const TOC_HEADING =
  /^(?:table of contents|contents|toc|index|navigation|overview of sections)$/i;
const WEAK_ALT =
  /^(?:image|img|picture|pic|photo|screenshot|screen ?shot|gif|demo|banner|icon|untitled|alt|logo\d*|\S+\.(?:png|jpe?g|gif|svg|webp|avif))$/i;
const WEAK_LINK =
  /^(?:click here|here|this|this link|link|read more|more|learn more|see here|go here)$/i;
const PLACEHOLDER =
  /\b(?:TODO|TBD|FIXME|XXX)\b|lorem ipsum|\bREPLACE[-_ ]?ME\b|\bINSERT[-_ ][A-Z-]+[-_ ]HERE\b|\byour[-_](?:username|user|org(?:anization)?|project(?:[-_]name)?|repo(?:sitory)?|name|package|email|app)\b|\[(?:project[ _-]?name|your[ _-][\w ]{2,30})\]|<(?:project[-_ ]?name|your[-_ ][\w-]{2,30})>/i;
/** Placeholders in code only count inside repository URLs and explicit markers; trees and samples legitimately say `your-repo/`. */
const CODE_PLACEHOLDER =
  /(?:github|gitlab|bitbucket)\.(?:com|org)[/:](?:your[-_][\w-]+|<[^>\s]+>|\{[^}\s]+\}|USERNAME|OWNER)|\bREPLACE[-_ ]?ME\b/i;
const FILLER =
  /\b(?:simply|just|easily|obviously|of course|clearly|trivially|basically)\b/i;
const MARKETING =
  /\b(?:blazing(?:ly)?[ -]fast|lightning[ -]fast|world[ -]class|best[ -]in[ -]class|revolutionary|next[ -]gen(?:eration)?|cutting[ -]edge|state[ -]of[ -]the[ -]art|seamless(?:ly)?|robust|enterprise[ -]grade|game[ -]chang(?:ing|er)|supercharged?)\b/i;
const TIMELY =
  /\b(?:currently|recently|coming soon|in the near future|as of (?:19|20)\d\d|new!)\b/i;
const EMOJI_START = /^\p{Extended_Pictographic}/u;
const DEDUCT: Record<Severity, number> = {
  critical: 25,
  high: 10,
  medium: 5,
  low: 2,
  info: 0.5,
};

interface Ctx {
  findings: ReadmeFinding[];
  fp: ReturnType<typeof fingerprinter>;
  checks: Set<ReadmeCheck>;
}
function add(
  ctx: Ctx,
  rule: string,
  path: string,
  line: number,
  message: string,
  snippet = "",
) {
  const def = readmeRule(rule);
  if (!ctx.checks.has(def.check)) return;
  ctx.findings.push({
    id: ctx.fp(rule, path, snippet || message),
    rule,
    check: def.check,
    severity: def.severity,
    confidence: def.confidence,
    path,
    line,
    message: maskSensitive(message, 300),
    preview: maskSensitive(snippet, 160),
    remediation: def.remediation,
    references: [],
  });
}

export function resolveReadmeChecks(
  cfg: Config,
  requested?: string[],
): ReadmeCheck[] {
  const raw = (requested ?? []).map((s) => s.trim()).filter(Boolean);
  const chosen = raw.length ? raw : (cfg.readme?.checks ?? [...README_CHECKS]);
  for (const c of chosen)
    if (!(README_CHECKS as string[]).includes(c))
      throw Error(
        `Unknown README check '${c}'. Choose from: ${README_CHECKS.join(", ")}`,
      );
  return [...new Set(chosen)] as ReadmeCheck[];
}

/** The README a directory would render on GitHub: Markdown first, in GitHub's preference order. */
function readmeIn(paths: string[], dir: string) {
  const inDir = paths.filter(
    (p) => posix.dirname(p) === dir && README_ANY.test(basename(p)),
  );
  const order = [
    /^README\.md$/,
    /^README\.mdx$/,
    /^README\.markdown$/,
    /^readme\.md$/i,
    /^README$/i,
    /^readme\./i,
  ];
  for (const rx of order) {
    const hit = inDir.find((p) => rx.test(basename(p)));
    if (hit) return hit;
  }
  return null;
}

const familyOf = (raw: string) => {
  const t = raw.toLowerCase().replace(/[\s_]+/g, "-");
  if (/agpl|affero/.test(t)) return "agpl-3";
  if (/lgpl|lesser general/.test(t))
    return /2\.1/.test(t) ? "lgpl-2.1" : "lgpl-3";
  if (/\bgpl|general-public/.test(t))
    return /(?:^|\D)2(?:\.0)?(?:\D|$)|v2/.test(t) && !/3/.test(t)
      ? "gpl-2"
      : "gpl-3";
  if (/apache/.test(t)) return "apache-2";
  if (/mpl|mozilla/.test(t)) return "mpl-2";
  if (/0bsd|zero-clause/.test(t)) return "0bsd";
  if (/bsd/.test(t)) return /2|simplified|freebsd/.test(t) ? "bsd-2" : "bsd-3";
  if (/\bisc\b/.test(t)) return "isc";
  if (/unlicense/.test(t)) return "unlicense";
  if (/cc0/.test(t)) return "cc0";
  if (/boost|bsl/.test(t)) return "bsl-1";
  if (/epl|eclipse/.test(t)) return "epl-2";
  if (/zlib/.test(t)) return "zlib";
  if (/\bmit\b/.test(t)) return "mit";
  return null;
};
const LICENSE_NAME =
  /\b(?:MIT|Apache(?:[- ]License)?(?:[,]? (?:Version )?2\.0|-2\.0)?|A?GPL-?v?[23](?:\.0)?(?:-only|-or-later)?|LGPL-?v?(?:2\.1|3)(?:\.0)?|GNU (?:Affero |Lesser )?General Public License(?: v?[23](?:\.0)?)?|BSD[- ](?:[23][- ]Clause|Zero[- ]Clause)|0BSD|ISC|MPL-?2\.0|Mozilla Public License(?: 2\.0)?|Unlicense|CC0(?:-1\.0)?|BSL-1\.0|Boost Software License|EPL-2\.0|Zlib)\b/;

interface Command {
  text: string;
  line: number;
  /** Follows a `cd` on the same line, so it runs in another directory. */
  cd: boolean;
}
/** Commands shown in shell-like code blocks and in inline code that starts with a known tool. */
function commandsOf(doc: ParsedReadme): Command[] {
  const out: Command[] = [];
  const push = (raw: string, line: number) => {
    let t = raw.trim().replace(/^(?:\$|>|❯|%|PS[^>]*>)\s+/, "");
    if (!t || t.startsWith("#") || /^(?:├|└|│|\.\/?$)/.test(t)) return;
    t = t.replace(/\s+#\s.*$/, "");
    let cd = false;
    for (const part of t.split(/\s*(?:&&|\|\||;|\|)\s*/)) {
      if (/^(?:cd|pushd)\s/.test(part.trim())) cd = true;
      else if (part.trim()) out.push({ text: part.trim(), line, cd });
    }
  };
  for (const c of doc.code) {
    if (!SHELL_LANGS.has(c.lang)) continue;
    const prompted = c.body.some((l) => /^\s*(?:\$|❯)\s/.test(l));
    for (const [i, l] of c.body.entries()) {
      // In prompted transcripts only prompted lines are commands; the rest is output.
      if (prompted && !/^\s*(?:\$|❯)\s/.test(l)) continue;
      if (
        c.lang === "text" &&
        !INSTALL_CMD.test(l) &&
        !/^\s*(?:make|just|npm|pnpm|yarn|bun|deno)\s/.test(l)
      )
        continue;
      push(l, c.line + 1 + i);
    }
  }
  for (const [i, l] of doc.lines.entries()) {
    if (doc.fenced[i]) continue;
    for (const m of l.matchAll(/`([^`\n]{3,200})`/g))
      if (
        /^(?:\$\s+)?(?:npm|pnpm|yarn|bun|deno|make|just|pip3?|uv|poetry|cargo|go|dotnet|git clone)\s/.test(
          m[1],
        )
      )
        push(m[1], i + 1);
  }
  return out;
}

/** Every directory that holds an eligible file, computed once per path set. */
const dirCache = new WeakMap<Set<string>, Set<string>>();
function dirsOf(paths: Set<string>) {
  let dirs = dirCache.get(paths);
  if (!dirs) {
    dirs = new Set<string>();
    for (const p of paths)
      for (
        let d = posix.dirname(p);
        d !== "." && !dirs.has(d);
        d = posix.dirname(d)
      )
        dirs.add(d);
    dirCache.set(paths, dirs);
  }
  return dirs;
}
const JS_PM = /^(npm|pnpm|yarn|bun)\b/;
const SCOPED_FLAGS =
  /(?:^|\s)(?:-w|--workspace|--filter|-F|-C|--dir|--prefix|--cwd|-r|--recursive|--workspaces|-ws)\b/;

function checkReadme(
  root: string,
  cfg: Config,
  path: string,
  text: string,
  facts: ReadmeFacts,
  ctx: Ctx,
  opts: {
    isRoot: boolean;
    allPaths: Set<string>;
    packageNames: Map<string, Set<string>>;
  },
): ReadmeFileReport {
  const doc = parseReadme(text);
  const dir = posix.dirname(path);
  const nLines = doc.lines.length;
  const before = ctx.findings.length;
  const R = cfg.readme ?? {};
  const h1s = doc.headings.filter((h) => h.level === 1);
  const htmlH1 = doc.prose.findIndex((l) => /<h1\b/i.test(l));
  const titleLine = h1s[0]?.line ?? (htmlH1 >= 0 ? htmlH1 + 1 : 0);
  const firstH2 = doc.headings.find((h) => h.level >= 2 && h.line > titleLine);
  const badgeImages: {
    img: ParsedReadme["images"][number];
    info: BadgeInfo;
  }[] = [];
  const iconImages: ParsedReadme["images"] = [];
  const pictures: ParsedReadme["images"] = [];
  for (const img of doc.images) {
    if (isIconUrl(img.src)) iconImages.push(img);
    else {
      const info = inspectBadge(img.src);
      if (info) badgeImages.push({ img, info });
      else pictures.push(img);
    }
  }
  const lineText = (n: number) => doc.lines[n - 1] ?? "";
  const lower = text.toLowerCase();

  // ---- structure
  // A hero image with descriptive alt text near the top also names the project.
  const heroTitle = doc.images.some(
    (i) =>
      i.line <= 20 &&
      !inspectBadge(i.src) &&
      (i.alt ?? "").trim().split(/\s+/).length >= 2,
  );
  if (!titleLine && !heroTitle)
    add(
      ctx,
      "readme/no-title",
      path,
      1,
      "No level-1 heading names the project",
    );
  else if (
    h1s.length &&
    doc.headings[0] !== h1s[0] &&
    doc.headings[0].line < h1s[0].line
  )
    add(
      ctx,
      "readme/no-title",
      path,
      doc.headings[0].line,
      `The first heading is level ${doc.headings[0].level}, not the project title`,
      lineText(doc.headings[0].line),
    );
  for (const h of h1s.slice(1))
    add(
      ctx,
      "readme/multiple-h1",
      path,
      h.line,
      `Second level-1 heading: ${h.text}`,
      lineText(h.line),
    );
  for (let i = 1; i < doc.headings.length; i++) {
    const [a, b] = [doc.headings[i - 1], doc.headings[i]];
    if (b.level > a.level + 1)
      add(
        ctx,
        "readme/heading-skip",
        path,
        b.line,
        `Heading jumps from H${a.level} to H${b.level}: ${b.text}`,
        lineText(b.line),
      );
  }
  const introEnd = (firstH2?.line ?? nLines + 1) - 1;
  let introWords = 0;
  let firstPara = "";
  let paraLine = 0;
  for (let n = Math.max(1, titleLine + 1); n <= introEnd; n++) {
    const p = doc.prose[n - 1] ?? "";
    const stripped = inlineText(
      p.replace(
        /!\[[^\]]*\]\([^)]*\)|\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)|<img[^>]*>/g,
        "",
      ),
    );
    const words = (stripped.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [])
      .length;
    if (/^\s*(?:[-*+]|\d+\.)\s*\[/.test(p) && words < 6) continue;
    introWords += words;
    if (words >= 3 && !paraLine) paraLine = n;
    if (paraLine && n >= paraLine) {
      if (!p.trim() && firstPara) paraLine = -1;
      else if (paraLine > 0) firstPara += ` ${stripped}`;
    }
  }
  if (introWords < 3)
    add(
      ctx,
      "readme/no-description",
      path,
      titleLine || 1,
      "No description between the title and the first section",
    );
  else if (firstPara.trim().length > 350)
    add(
      ctx,
      "readme/description-too-long",
      path,
      Math.max(1, titleLine + 1),
      `Opening paragraph is ${firstPara.trim().length} characters`,
    );

  // Profile READMEs (owner/owner repositories and an organization's
  // profile/README.md) introduce a person or team, not software to install.
  const profile =
    /(?:^|\/)profile\/readme\.md$/i.test(path) ||
    (opts.isRoot &&
      dir === "." &&
      Boolean(facts.repository) &&
      facts.repository?.repo.toLowerCase() ===
        facts.repository?.owner.toLowerCase());
  const commands = commandsOf(doc);
  const installCmd = commands.find((c) => INSTALL_CMD.test(c.text)) ?? null;
  const hasInstallHeading = doc.headings.some((h) =>
    INSTALL_HEADING.test(h.text),
  );
  const expectsInstall =
    facts.commands.some((c) =>
      ["install", "build", "run", "dev"].includes(c.kind),
    ) || facts.packages.length > 0;
  // Workspace package READMEs link to the root install path instead of repeating it.
  if (
    !profile &&
    opts.isRoot &&
    expectsInstall &&
    !installCmd &&
    !hasInstallHeading
  )
    add(
      ctx,
      "readme/missing-install",
      path,
      introEnd || 1,
      `Manifests define ${
        facts.commands
          .filter((c) => c.kind === "install")
          .map((c) => `\`${c.command}\``)
          .join(", ") || "build commands"
      } but the README shows no install path`,
    );
  if (installCmd && installCmd.line > 120 && nLines > 160)
    add(
      ctx,
      "readme/install-below-fold",
      path,
      installCmd.line,
      `First install command is on line ${installCmd.line}`,
      installCmd.text,
    );
  const hasUsage =
    doc.headings.some((h) => USAGE_HEADING.test(h.text)) || doc.code.length > 0;
  if (!profile && !hasUsage && nLines > 5)
    add(
      ctx,
      "readme/missing-usage",
      path,
      introEnd || 1,
      "No usage section or code example",
    );

  if (opts.isRoot && !profile) {
    if (!facts.community.license)
      add(
        ctx,
        "readme/no-license-file",
        path,
        1,
        "No LICENSE, LICENCE, COPYING, or UNLICENSE file at the project root",
      );
    else if (!/licen[cs]e|copying/.test(lower))
      add(
        ctx,
        "readme/missing-license-section",
        path,
        nLines,
        `${facts.community.license} exists but the README never mentions the license`,
      );
    if (
      facts.community.contributing &&
      !lower.includes(basename(facts.community.contributing).toLowerCase()) &&
      !/contribut/.test(lower)
    )
      add(
        ctx,
        "readme/missing-contributing-link",
        path,
        nLines,
        `${facts.community.contributing} is not linked`,
      );
  }

  const tocHeading = doc.headings.find((h) => TOC_HEADING.test(h.text));
  const tocBlock = doc.blocks.find((b) => b.name === "toc");
  let tocLinks: { line: number; anchor: string }[] = [];
  {
    // A TOC is a heading or managed block, or the first run of three or more anchor list items.
    const from = tocBlock?.start ?? tocHeading?.line ?? 0;
    const scanFrom = from || 1;
    const scanTo = from
      ? (tocBlock?.end ??
        doc.headings.find(
          (h) => h.line > from && h.level <= (tocHeading?.level ?? 2),
        )?.line ??
        nLines)
      : Math.min(nLines, 80);
    let run: { line: number; anchor: string }[] = [];
    for (let n = scanFrom; n <= scanTo; n++) {
      const anchors = [
        ...(doc.prose[n - 1] ?? "").matchAll(
          /\]\(#([^)\s]+)\)|href="#([^"]+)"/g,
        ),
      ].map((m) => m[1] ?? m[2]);
      if (
        anchors.length &&
        /^\s*(?:[-*+]|\d+[.)])|<li|\|/.test(doc.prose[n - 1] ?? "")
      )
        run.push(...anchors.map((a) => ({ line: n, anchor: a })));
      else if ((doc.prose[n - 1] ?? "").trim() && !from) {
        if (run.length >= 3) break;
        run = [];
      }
    }
    tocLinks = run.length >= 3 || from ? run : [];
  }
  const hasToc = Boolean(tocHeading || tocBlock || tocLinks.length);
  const h2s = doc.headings.filter(
    (h) => h.level === 2 && !TOC_HEADING.test(h.text),
  );
  if (!hasToc && nLines > 100 && h2s.length >= 6)
    add(
      ctx,
      "readme/toc-missing",
      path,
      firstH2?.line ?? 1,
      `${nLines} lines and ${h2s.length} sections without a table of contents`,
    );
  if (hasToc && nLines < 60)
    add(
      ctx,
      "readme/toc-unneeded",
      path,
      tocHeading?.line ?? tocBlock?.start ?? tocLinks[0]?.line ?? 1,
      `Table of contents in a ${nLines}-line README`,
    );
  if (tocLinks.length) {
    const linked = new Set(
      tocLinks.map((t) => safeDecode(t.anchor).toLowerCase()),
    );
    const missing = h2s.filter(
      (h) =>
        h.slug && !linked.has(h.slug) && h.line > (tocLinks.at(-1)?.line ?? 0),
    );
    if (missing.length)
      add(
        ctx,
        "readme/toc-incomplete",
        path,
        tocLinks[0].line,
        `Not in the table of contents: ${missing
          .slice(0, 6)
          .map((h) => h.text)
          .join(", ")}${missing.length > 6 ? ", …" : ""}`,
      );
  }
  for (const s of doc.sections) {
    if (!s.heading || s.words > 0) continue;
    const inRange = (l: number) => l >= s.start && l <= s.end;
    const hasMedia =
      doc.images.some((i) => inRange(i.line)) ||
      doc.code.some((c) => inRange(c.line)) ||
      doc.links.some((l) => inRange(l.line)) ||
      doc.prose
        .slice(s.start - 1, s.end)
        .some((l) => /<(?:table|img|picture|video|details|iframe)\b/i.test(l));
    const hasSub = doc.headings.some(
      (h) => h.level > (s.heading?.level ?? 0) && inRange(h.line),
    );
    if (!hasMedia && !hasSub)
      add(
        ctx,
        "readme/empty-section",
        path,
        s.heading.line,
        `Section "${s.heading.text}" is empty`,
        lineText(s.heading.line),
      );
  }
  const maxLines = R.maxLines ?? 600;
  if (nLines > maxLines)
    add(
      ctx,
      "readme/too-long",
      path,
      maxLines,
      `${nLines} lines (maximum ${maxLines})`,
    );
  if (Buffer.byteLength(text) > 500 * 1024)
    add(
      ctx,
      "readme/oversize",
      path,
      1,
      `${Math.round(Buffer.byteLength(text) / 1024)} KiB`,
    );
  for (const u of doc.unclosed)
    add(
      ctx,
      "readme/unclosed-block",
      path,
      u.line,
      `Unclosed ${u.kind === "fence" ? "code fence" : "HTML comment"}`,
      lineText(u.line),
    );
  for (const b of doc.blocks.filter((b) => b.end === null))
    add(
      ctx,
      "readme/managed-block-unclosed",
      path,
      b.start,
      `Managed block ${b.name} has no closing marker`,
      lineText(b.start),
    );
  for (const req of R.requiredSections ?? [])
    if (!doc.headings.some((h) => h.text.toLowerCase() === req.toLowerCase()))
      add(
        ctx,
        "readme/missing-required-section",
        path,
        nLines,
        `Required section "${req}" is missing`,
      );
  if (opts.isRoot) {
    if (R.workspaces !== false)
      for (const w of facts.workspaces.filter((w) => !w.readme))
        add(
          ctx,
          "readme/workspace-missing-readme",
          w.path,
          1,
          `Workspace package ${w.name} (${w.path}) has no README`,
        );
    if (facts.workspaces.length >= 2) {
      const mentioned = facts.workspaces.filter(
        (w) => text.includes(w.path) || text.includes(w.name),
      ).length;
      if (mentioned < Math.ceil(facts.workspaces.length / 2))
        add(
          ctx,
          "readme/monorepo-no-index",
          path,
          nLines,
          `README mentions ${mentioned} of ${facts.workspaces.length} workspace packages`,
        );
    }
  }

  // ---- accuracy
  const scripts = facts.scripts;
  const hasPkg = opts.allPaths.has(
    dir === "." ? "package.json" : `${dir}/package.json`,
  );
  const jsPm =
    facts.ecosystems.find((e) => e.id === "javascript" && e.manager !== "deno")
      ?.manager ?? null;
  const pyEco = facts.ecosystems.find((e) => e.id === "python");
  const makeFile = ["Makefile", "makefile", "GNUmakefile"].some((m) =>
    opts.allPaths.has(dir === "." ? m : `${dir}/${m}`),
  );
  const reported = new Set<string>();
  const once = (key: string) => {
    if (reported.has(key)) return false;
    reported.add(key);
    return true;
  };
  for (const c of commands) {
    const t = c.text;
    // After `cd`, scripts and targets belong to another directory's manifests.
    if (c.cd) continue;
    if (hasPkg && !SCOPED_FLAGS.test(t)) {
      const m =
        /^(npm|pnpm|yarn|bun)\s+run(?:\s+--?[\w-]+)*\s+([\w:.@/-]+)/.exec(t) ??
        /^(npm|pnpm|yarn)\s+(test|start)\b/.exec(t);
      // `bun run <file>` runs a file, not a script.
      const isFile = m?.[1] === "bun" && /\/|\.[a-z]{1,5}$/i.test(m[2]);
      if (
        m &&
        !isFile &&
        scripts[m[2]] === undefined &&
        !(
          m[2] === "start" &&
          opts.allPaths.has(dir === "." ? "server.js" : `${dir}/server.js`)
        ) &&
        once(`s:${m[2]}`)
      )
        add(
          ctx,
          "readme/unknown-script",
          path,
          c.line,
          `\`${t}\` runs script "${m[2]}", which package.json does not define${Object.keys(scripts).length ? ` (defined: ${Object.keys(scripts).slice(0, 8).join(", ")})` : ""}`,
          t,
        );
      const pm = JS_PM.exec(t)?.[1];
      const bare =
        /^(?:npm (?:i|install|ci)|pnpm (?:i|install)|yarn(?: install)?|bun (?:i|install))(?:\s+--?[\w=-]+)*$/.test(
          t,
        );
      if (pm && bare && jsPm && pm !== jsPm && once(`pm:${pm}`))
        add(
          ctx,
          "readme/wrong-package-manager",
          path,
          c.line,
          `\`${t}\` but the lockfile uses ${jsPm}; write \`${jsPm} install\``,
          t,
        );
    }
    if (
      pyEco &&
      ["uv", "poetry", "pdm", "pipenv"].includes(pyEco.manager) &&
      /^pip3? install -r requirements/.test(t) &&
      !opts.allPaths.has(
        dir === "." ? "requirements.txt" : `${dir}/requirements.txt`,
      ) &&
      once("pm:pip")
    )
      add(
        ctx,
        "readme/wrong-package-manager",
        path,
        c.line,
        `\`${t}\` but the project uses ${pyEco.manager} and has no requirements.txt`,
        t,
      );
    const dm = /^deno task\s+([\w:.-]+)/.exec(t);
    if (
      dm &&
      facts.ecosystems.some((e) => e.manager === "deno") &&
      !facts.commands.some((x) => x.command === `deno task ${dm[1]}`) &&
      once(`d:${dm[1]}`)
    ) {
      // Only conventional task names are collected as commands; re-read the task list to be sure.
      const denoFile = ["deno.json", "deno.jsonc"]
        .map((f) => (dir === "." ? f : `${dir}/${f}`))
        .find((f) => opts.allPaths.has(f));
      const tasks = denoFile
        ? Object.keys(
            (
              Bun.JSONC.parse(readText(root, denoFile) ?? "{}") as {
                tasks?: Record<string, unknown>;
              }
            ).tasks ?? {},
          )
        : [];
      if (!tasks.includes(dm[1]))
        add(
          ctx,
          "readme/unknown-script",
          path,
          c.line,
          `\`${t}\` runs a task deno.json does not define`,
          t,
        );
    }
    const mk = /^make((?:\s+[^\s]+)*)$/.exec(t);
    if (mk && !/\s-[Cf]\s/.test(t)) {
      const targets = mk[1]
        .trim()
        .split(/\s+/)
        .filter((x) => x && !x.includes("=") && !x.startsWith("-"));
      for (const target of targets)
        if (
          (!makeFile || !facts.makeTargets.includes(target)) &&
          once(`m:${target}`)
        )
          add(
            ctx,
            "readme/unknown-make-target",
            path,
            c.line,
            makeFile
              ? `\`make ${target}\` but the Makefile has no ${target} target`
              : `\`make ${target}\` but there is no Makefile`,
            t,
          );
    }
    const jm = /^just\s+([A-Za-z0-9][\w-]*)(?:\s|$)/.exec(t);
    if (jm) {
      const jf = ["justfile", "Justfile", ".justfile"]
        .map((f) => (dir === "." ? f : `${dir}/${f}`))
        .find((f) => opts.allPaths.has(f));
      const recipes = jf ? justRecipes(readText(root, jf) ?? "") : [];
      if (!recipes.includes(jm[1]) && once(`j:${jm[1]}`))
        add(
          ctx,
          "readme/unknown-make-target",
          path,
          c.line,
          jf
            ? `\`just ${jm[1]}\` but the justfile has no ${jm[1]} recipe`
            : `\`just ${jm[1]}\` but there is no justfile`,
          t,
        );
    }
    const clone = /^git clone\s+(?:--?[\w=-]+\s+)*(\S+)/.exec(t);
    if (clone && facts.repository) {
      const r = parseRepository(clone[1], "README");
      if (
        r &&
        (r.owner.toLowerCase() !== facts.repository.owner.toLowerCase() ||
          r.repo.toLowerCase() !== facts.repository.repo.toLowerCase()) &&
        once("clone")
      )
        add(
          ctx,
          "readme/clone-url-mismatch",
          path,
          c.line,
          `Clones ${r.owner}/${r.repo}; the project remote is ${facts.repository.owner}/${facts.repository.repo}`,
          t,
        );
    }
  }
  const spdxFamily = facts.license.spdx ? familyOf(facts.license.spdx) : null;
  if (spdxFamily) {
    for (const { img, info } of badgeImages)
      if (info.kind === "license" && info.staticParts) {
        const fam = familyOf(info.staticParts.message);
        if (fam && fam !== spdxFamily)
          add(
            ctx,
            "readme/license-mismatch",
            path,
            img.line,
            `License badge says ${info.staticParts.message}; ${facts.license.file ?? "the manifest"} is ${facts.license.spdx}`,
            img.src,
          );
      }
    const licSection = doc.sections.find(
      (s) => s.heading && /licen[cs]e/i.test(s.heading.text),
    );
    if (licSection)
      for (let n = licSection.start; n <= licSection.end; n++) {
        const m = LICENSE_NAME.exec(doc.prose[n - 1] ?? "");
        const fam = m ? familyOf(m[0]) : null;
        if (fam && fam !== spdxFamily && once("lic")) {
          add(
            ctx,
            "readme/license-mismatch",
            path,
            n,
            `License section names ${m?.[0]}; ${facts.license.file ?? "the manifest"} is ${facts.license.spdx}`,
            lineText(n),
          );
          break;
        }
      }
  }
  if (
    facts.license.declared &&
    facts.license.file &&
    facts.license.spdx &&
    opts.isRoot
  ) {
    const declaredFam = familyOf(facts.license.declared);
    const fileFam = familyOf(facts.license.spdx);
    if (declaredFam && fileFam && declaredFam !== fileFam)
      add(
        ctx,
        "readme/license-mismatch",
        facts.license.file,
        1,
        `Manifest declares ${facts.license.declared} but ${facts.license.file} reads as ${facts.license.spdx}`,
      );
  }
  const minOf = (v: string | null) =>
    v ? (/(\d+(?:\.\d+)?)/.exec(v)?.[1] ?? null) : null;
  const RUNTIME: [string, RegExp, boolean][] = [
    [
      "Node.js",
      /\bnode(?:\.js|js)?\s*(?:v(?:ersion)?\s*)?(?:>=|≥|\^|~|at least\s+)?\s*v?(\d{1,2})(?:\.\d+){0,2}\s*(?:\+|or (?:later|higher|newer|above)|and (?:later|above))/i,
      false,
    ],
    [
      "Python",
      /\bpython\s*(?:>=|≥|\^|~|at least\s+)?\s*(3\.\d{1,2})(?:\.\d+)?\s*(?:\+|or (?:later|higher|newer|above)|and (?:later|above))/i,
      true,
    ],
    [
      "Go",
      /\bgo\s*(?:>=|≥|at least\s+)?\s*(1\.\d{1,2})(?:\.\d+)?\s*(?:\+|or (?:later|higher|newer|above)|and (?:later|above))/i,
      true,
    ],
  ];
  for (const [tool, rx, minor] of RUNTIME) {
    const reqd = facts.requirements.find((r) => r.tool === tool);
    const want = minOf(reqd?.version ?? null);
    if (!want) continue;
    const norm = (v: string) =>
      minor ? v.split(".").slice(0, 2).join(".") : v.split(".")[0];
    for (const [i, l] of doc.prose.entries()) {
      const m = rx.exec(l);
      if (m && norm(m[1]) !== norm(want) && once(`rt:${tool}`))
        add(
          ctx,
          "readme/runtime-mismatch",
          path,
          i + 1,
          `README says ${tool} ${m[1]}+; ${reqd?.evidence} requires ${reqd?.version}`,
          l.trim(),
        );
    }
    for (const { img, info } of badgeImages)
      if (
        info.kind === "runtime" &&
        info.staticParts &&
        new RegExp(`^${tool === "Node.js" ? "node" : tool}`, "i").test(
          info.staticParts.label ?? "",
        )
      ) {
        const got = minOf(info.staticParts.message);
        if (got && norm(got) !== norm(want) && once(`rtb:${tool}`))
          add(
            ctx,
            "readme/runtime-mismatch",
            path,
            img.line,
            `Badge says ${tool} ${info.staticParts.message}; ${reqd?.evidence} requires ${reqd?.version}`,
            img.src,
          );
      }
  }
  const pkgName = facts.packages.find((p) => p.registry === "npm")?.name;
  if (pkgName && facts.version) {
    const esc = pkgName.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    for (const [i, l] of doc.lines.entries()) {
      const m = new RegExp(
        `(?:^|[\\s"'\`(])${esc}@(\\d+\\.\\d+\\.\\d+[\\w.-]*)`,
      ).exec(l);
      if (m && m[1] !== facts.version && once("ver"))
        add(
          ctx,
          "readme/stale-version",
          path,
          i + 1,
          `Pins ${pkgName}@${m[1]}; package.json is ${facts.version}`,
          l.trim(),
        );
    }
  }
  for (const [i, l] of doc.prose.entries()) {
    if (doc.fenced[i]) continue;
    for (const m of (doc.lines[i] ?? "").matchAll(
      /`((?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)+\.[A-Za-z0-9]{1,6})`/g,
    )) {
      const p = m[1].replace(/^\.\//, "");
      if (
        /(?:^|\/)(?:node_modules|dist|build|out|target|vendor|coverage)\//.test(
          p,
        ) ||
        /path\/to|example|your|my-|foo|bar|\bxxx\b/i.test(p) ||
        /^(?:https?|www\.)/.test(p)
      )
        continue;
      const candidates = [dir === "." ? p : `${dir}/${p}`, p];
      // Only paths under an existing, visible directory suggest drift; dot
      // directories and new top-level folders are usually files a tool creates.
      const parent = posix.dirname(candidates[0]);
      if (p.startsWith(".") || !dirsOf(opts.allPaths).has(parent)) continue;
      const found = candidates.some((c) => {
        try {
          return existsSync(scoped(root, c));
        } catch {
          return true;
        }
      });
      if (!found && once(`p:${p}`))
        add(
          ctx,
          "readme/missing-path",
          path,
          i + 1,
          `\`${p}\` does not exist in the project`,
          l.trim(),
        );
    }
  }
  if (opts.isRoot && facts.env.length) {
    const missing = facts.env.filter((e) => !text.includes(e.name));
    if (missing.length)
      add(
        ctx,
        "readme/env-undocumented",
        path,
        nLines,
        `${missing.length} of ${facts.env.length} variables in ${facts.env[0].evidence} are not mentioned: ${missing
          .slice(0, 10)
          .map((e) => e.name)
          .join(", ")}${missing.length > 10 ? ", …" : ""}`,
      );
  }

  // ---- badges and icon rows
  const repo = facts.repository;
  const informative = badgeImages.filter(
    ({ info }) => !["vanity", "social", "stack"].includes(info.kind),
  );
  for (const { img, info } of badgeImages) {
    for (const p of info.problems) {
      const rule =
        p.code === "retired"
          ? "readme/badge-retired"
          : p.code === "placeholder"
            ? "readme/badge-placeholder"
            : p.code === "token"
              ? "readme/badge-token"
              : p.code === "insecure"
                ? "readme/badge-insecure"
                : p.code === "legacy"
                  ? "readme/badge-legacy"
                  : p.code === "link-param" || p.code === "unknown-param"
                    ? "readme/badge-param"
                    : "readme/badge-malformed";
      add(
        ctx,
        rule,
        path,
        img.line,
        `${p.detail}${p.fix ? `. ${p.fix}` : ""}`,
        img.src,
      );
    }
    if (
      repo &&
      info.owner &&
      info.repo &&
      !info.problems.some((p) => p.code === "placeholder") &&
      repo.host === "github.com" &&
      (info.owner.toLowerCase() !== repo.owner.toLowerCase() ||
        info.repo.toLowerCase() !== repo.repo.toLowerCase())
    )
      add(
        ctx,
        "readme/badge-wrong-repo",
        path,
        img.line,
        `Badge reads ${info.owner}/${info.repo}; the project is ${repo.owner}/${repo.repo}`,
        img.src,
      );
    if (
      info.workflow &&
      (!repo ||
        !info.owner ||
        info.owner.toLowerCase() === repo.owner.toLowerCase())
    ) {
      const wf = facts.workflows.find(
        (w) => basename(w.file) === info.workflow || w.name === info.workflow,
      );
      if (!wf)
        add(
          ctx,
          "readme/badge-missing-workflow",
          path,
          img.line,
          `No .github/workflows/${info.workflow}`,
          img.src,
        );
      else if (!wf.defaultBranch)
        add(
          ctx,
          "readme/badge-workflow-not-default",
          path,
          img.line,
          `${wf.file} runs on ${wf.triggers.join(", ") || "no triggers"}, not on pushes to the default branch`,
          img.src,
        );
    }
    if (info.registry) {
      const known = opts.packageNames.get(info.registry.name);
      const norm = (s: string) =>
        info.registry?.name === "pypi"
          ? s.toLowerCase().replace(/[-_.]+/g, "-")
          : s.toLowerCase();
      if (!known?.size)
        add(
          ctx,
          "readme/badge-wrong-package",
          path,
          img.line,
          `${info.registry.name} badge, but no manifest declares a ${info.registry.name} package`,
          img.src,
        );
      else if (
        ![...known].some((k) => norm(k) === norm(info.registry?.package ?? ""))
      )
        add(
          ctx,
          "readme/badge-wrong-package",
          path,
          img.line,
          `${info.registry.name} badge for ${info.registry.package}; manifests declare ${[...known].slice(0, 4).join(", ")}`,
          img.src,
        );
    }
    if (!img.alt?.trim())
      add(
        ctx,
        "readme/badge-no-alt",
        path,
        img.line,
        "Badge has empty alt text",
        img.src,
      );
    if (!profile && (info.kind === "vanity" || info.kind === "social"))
      add(
        ctx,
        "readme/badge-noise",
        path,
        img.line,
        `${info.kind === "vanity" ? "Vanity or counter" : "Social"} badge carries no project-health signal`,
        img.src,
      );
  }
  const maxBadges = R.maxBadges ?? 8;
  if (informative.length > maxBadges)
    add(
      ctx,
      "readme/badge-noise",
      path,
      informative[maxBadges].img.line,
      `${informative.length} informative badges (maximum ${maxBadges})`,
    );
  for (const img of iconImages) {
    const c = checkIconUrl(img.src);
    for (const u of c.unknown)
      add(
        ctx,
        "readme/icon-unknown",
        path,
        img.line,
        `Unknown icon '${u.id}'${u.suggestion ? `; did you mean ${u.suggestion}?` : ""}`,
        img.src,
      );
    for (const p of c.problems)
      add(ctx, "readme/icon-invalid", path, img.line, p, img.src);
    for (const d of new Set(c.duplicates))
      add(
        ctx,
        "readme/icon-duplicate",
        path,
        img.line,
        `Icon ${d} appears more than once`,
        img.src,
      );
  }

  // ---- media
  let dark = 0;
  let light = 0;
  for (const img of [...pictures, ...iconImages]) {
    if (
      img.media !== undefined ||
      (img.html && img.alt === "" && /<source/i.test(lineText(img.line)))
    )
      continue;
    if (img.alt === null || !img.alt.trim())
      add(
        ctx,
        "readme/image-no-alt",
        path,
        img.line,
        `Image ${img.src.slice(0, 120)} has no alt text`,
        lineText(img.line),
      );
    else if (WEAK_ALT.test(img.alt.trim()))
      add(
        ctx,
        "readme/image-weak-alt",
        path,
        img.line,
        `Alt text "${img.alt}" does not describe the image`,
        lineText(img.line),
      );
  }
  for (const img of doc.images) {
    if (img.src.includes("#gh-dark-mode-only")) dark++;
    if (img.src.includes("#gh-light-mode-only")) light++;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(img.src) || !img.src) continue;
    const clean = img.src.split(/[?#]/)[0];
    let target: string;
    try {
      target = posix.normalize(
        clean.startsWith("/")
          ? clean.slice(1)
          : dir === "."
            ? decodeURIComponent(clean)
            : `${dir}/${decodeURIComponent(clean)}`,
      );
    } catch {
      continue;
    }
    if (target.startsWith("..")) continue;
    let st: ReturnType<typeof lstatSync> | undefined;
    try {
      st = lstatSync(scoped(root, target), { throwIfNoEntry: false });
    } catch {
      st = undefined;
    }
    if (!st)
      add(
        ctx,
        "readme/image-missing",
        path,
        img.line,
        `${img.src} does not exist`,
        lineText(img.line),
      );
    else if (st.size > 5 * 1024 * 1024)
      add(
        ctx,
        "readme/image-heavy",
        path,
        img.line,
        `${target} is ${(st.size / 1048576).toFixed(1)} MB`,
        lineText(img.line),
      );
  }
  if (dark > 0 !== light > 0)
    add(
      ctx,
      "readme/theme-image-unpaired",
      path,
      doc.images.find((i) => /#gh-(?:dark|light)-mode-only/.test(i.src))
        ?.line ?? 1,
      `${dark} dark-only and ${light} light-only images`,
    );
  if (
    opts.isRoot &&
    !profile &&
    WEB_PROFILES.some((p) => facts.profiles.includes(p)) &&
    !pictures.some((p) => !/logo|icon|banner/i.test(`${p.src} ${p.alt ?? ""}`))
  )
    add(
      ctx,
      "readme/no-visual",
      path,
      introEnd || 1,
      "Web project README has no screenshot, GIF, or demo",
    );

  // ---- links
  const anchors = new Set(doc.headings.map((h) => h.slug));
  for (const l of doc.prose)
    for (const m of l.matchAll(/<a\s[^>]*(?:name|id)="([^"]+)"/gi))
      anchors.add(m[1].toLowerCase());
  for (const l of doc.lines)
    for (const m of l.matchAll(/\sid="([^"]+)"/gi))
      anchors.add(m[1].toLowerCase());
  anchors.add("readme");
  anchors.add("top");
  const anchorCache = new Map<string, Set<string>>();
  for (const link of doc.links) {
    const t = link.target.trim();
    if (!t || t === "#") {
      add(
        ctx,
        "readme/empty-link",
        path,
        link.line,
        `Link "${link.text}" has no target`,
        lineText(link.line),
      );
      continue;
    }
    if (WEAK_LINK.test(inlineText(link.text)))
      add(
        ctx,
        "readme/weak-link-text",
        path,
        link.line,
        `Link text "${inlineText(link.text)}" does not name its destination`,
        lineText(link.line),
      );
    if (t.startsWith("#")) {
      let a: string;
      try {
        a = decodeURIComponent(t.slice(1)).toLowerCase();
      } catch {
        a = t.slice(1).toLowerCase();
      }
      if (!anchors.has(a))
        add(
          ctx,
          "readme/broken-anchor",
          path,
          link.line,
          `#${a} matches no heading in this README`,
          lineText(link.line),
        );
      continue;
    }
    if (
      /^http:\/\//i.test(t) &&
      !/^http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[^/]*\.(?:local|test|example|invalid))(?:[:/]|$)|^http:\/\/(?:www\.)?example\.(?:com|org|net)/i.test(
        t,
      )
    )
      add(
        ctx,
        "readme/insecure-link",
        path,
        link.line,
        `${t.slice(0, 120)} uses http`,
        lineText(link.line),
      );
    if (repo && repo.host === "github.com") {
      const self = new RegExp(
        `^https?://(?:github\\.com/${repo.owner}/${repo.repo}/(?:blob|tree|raw)/|raw\\.githubusercontent\\.com/${repo.owner}/${repo.repo}/)`,
        "i",
      );
      if (self.test(t))
        add(
          ctx,
          "readme/self-absolute-link",
          path,
          link.line,
          `${t.slice(0, 140)} points into this repository`,
          lineText(link.line),
        );
    }
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(t)) continue;
    const [rawPath, frag] = t.split("#", 2);
    const clean = rawPath.split("?")[0];
    let target: string;
    try {
      target = posix.normalize(
        clean.startsWith("/")
          ? clean.slice(1)
          : dir === "."
            ? decodeURIComponent(clean)
            : `${dir}/${decodeURIComponent(clean)}`,
      );
    } catch {
      continue;
    }
    if (target.startsWith("..") || target === ".") continue;
    let st: ReturnType<typeof lstatSync> | undefined;
    try {
      st = lstatSync(scoped(root, target.replace(/\/$/, "")), {
        throwIfNoEntry: false,
      });
    } catch {
      st = undefined;
    }
    if (!st) {
      add(
        ctx,
        "readme/broken-link",
        path,
        link.line,
        `${clean} does not exist`,
        lineText(link.line),
      );
      continue;
    }
    if (frag && st.isFile() && /\.(?:md|mdx|markdown)$/i.test(target)) {
      if (!anchorCache.has(target))
        anchorCache.set(target, headingAnchors(readText(root, target) ?? ""));
      if (!anchorCache.get(target)?.has(frag.toLowerCase()))
        add(
          ctx,
          "readme/broken-anchor",
          path,
          link.line,
          `${target}#${frag} matches no heading in ${target}`,
          lineText(link.line),
        );
    }
  }
  if (repo && repo.host === "github.com") {
    const self = new RegExp(
      `^https?://(?:github\\.com/${repo.owner}/${repo.repo}/(?:blob|raw)/|raw\\.githubusercontent\\.com/${repo.owner}/${repo.repo}/)`,
      "i",
    );
    for (const img of pictures)
      if (self.test(img.src))
        add(
          ctx,
          "readme/self-absolute-link",
          path,
          img.line,
          `Image ${img.src.slice(0, 140)} points into this repository`,
          lineText(img.line),
        );
  }

  // ---- content
  let filler = 0;
  let marketing = 0;
  let timely = 0;
  for (const [i, raw] of doc.lines.entries()) {
    const n = i + 1;
    for (const re of SECRET_FORMATS) {
      re.lastIndex = 0;
      if (re.test(raw)) {
        add(
          ctx,
          "readme/secret",
          path,
          n,
          "Line matches a credential format",
          raw,
        );
        break;
      }
    }
    const screened = screenMcpText(raw).meta.findings.filter(
      (f) => f.rule !== "hidden-unicode",
    );
    if (screened.length)
      add(
        ctx,
        "readme/agent-instruction",
        path,
        n,
        `Matches ${screened.map((f) => f.rule).join(", ")}`,
        raw,
      );
    if (doc.fenced[i]) {
      if (CODE_PLACEHOLDER.test(raw))
        add(
          ctx,
          "readme/placeholder-text",
          path,
          n,
          "Placeholder in a code example",
          raw,
        );
      continue;
    }
    const p = doc.prose[i];
    if (PLACEHOLDER.test(p))
      add(
        ctx,
        "readme/placeholder-text",
        path,
        n,
        `Placeholder: ${PLACEHOLDER.exec(p)?.[0]}`,
        raw,
      );
    if (filler < 10 && FILLER.test(p)) {
      filler++;
      add(ctx, "readme/filler-words", path, n, `"${FILLER.exec(p)?.[0]}"`, raw);
    }
    if (marketing < 10 && MARKETING.test(p)) {
      marketing++;
      add(
        ctx,
        "readme/marketing-claims",
        path,
        n,
        `"${MARKETING.exec(p)?.[0]}"`,
        raw,
      );
    }
    if (timely < 10 && TIMELY.test(p)) {
      timely++;
      add(
        ctx,
        "readme/time-sensitive",
        path,
        n,
        `"${TIMELY.exec(p)?.[0]}"`,
        raw,
      );
    }
    if (/\sstyle\s*=\s*["']/i.test(p) && /<[a-z]/i.test(p))
      add(
        ctx,
        "readme/inline-style",
        path,
        n,
        "style attribute is stripped on GitHub",
        raw,
      );
  }
  for (const c of doc.code) {
    if (!c.lang)
      add(
        ctx,
        "readme/code-no-lang",
        path,
        c.line,
        "Code fence has no language",
        lineText(c.line),
      );
    if (
      ["sh", "bash", "shell", "zsh", ""].includes(c.lang) &&
      c.body.some((l) => /^\s*\$\s/.test(l)) &&
      c.body.every((l) => !l.trim() || /^\s*\$\s/.test(l))
    )
      add(
        ctx,
        "readme/shell-prompt",
        path,
        c.line,
        "Every command starts with $, so copy-paste fails",
        lineText(c.line + 1),
      );
  }
  for (const h of doc.headings)
    if (EMOJI_START.test(h.text))
      add(
        ctx,
        "readme/emoji-heading",
        path,
        h.line,
        `Heading "${h.text}" starts with an emoji (anchor #${h.slug})`,
        lineText(h.line),
      );

  // ---- rubric
  const mine = ctx.findings.slice(before);
  const score = Math.max(
    0,
    Math.round(100 - mine.reduce((s, f) => s + DEDUCT[f.severity], 0)),
  );
  const grade =
    score >= 90
      ? "A"
      : score >= 80
        ? "B"
        : score >= 70
          ? "C"
          : score >= 60
            ? "D"
            : "F";
  return {
    path,
    lines: nLines,
    words: doc.words,
    score,
    grade,
    elements: {
      title: Boolean(titleLine),
      description: introWords >= 3,
      badges: informative.length > 0,
      visual: pictures.some((p) => !/badge|shields/i.test(p.src)),
      install: Boolean(installCmd || hasInstallHeading),
      usage: hasUsage,
      tableOfContents: nLines > 100 ? hasToc : null,
      configuration: facts.env.length
        ? doc.headings.some((h) => /config|environment|settings/i.test(h.text))
        : null,
      contributing: /contribut/.test(lower),
      license: /licen[cs]e/.test(lower),
      documentation:
        facts.docs.dir || facts.homepage
          ? /\bdocs?\b|documentation/.test(lower)
          : null,
    },
    badges: informative.length,
    findings: mine.length,
    profile,
  };
}

function failOn(cfg: Config): Severity {
  return cfg.readme?.failOn ?? "high";
}

/**
 * Audits the root README, workspace package READMEs, and configured files
 * against structure, accuracy, badge, media, link, and content rules.
 * Read-only and offline.
 */
export function readmeScan(
  root: string,
  cfg: Config,
  options: ReadmeScanOptions = {},
) {
  const checks = resolveReadmeChecks(cfg, options.checks);
  const ctx: Ctx = {
    findings: [],
    fp: fingerprinter(),
    checks: new Set(checks),
  };
  const ws = options.workspace?.replace(/\/+$/, "") || ".";
  if (ws !== ".") scoped(root, ws);
  const cache: FactsCache = { paths: files(root, cfg.exclude) };
  const paths = cache.paths as string[];
  const all = new Set(paths);
  const rootFacts = readmeFacts(root, cfg, ws, cache);
  const targets: { path: string; dir: string }[] = [];
  const rootReadme = readmeIn(paths, ws);
  const notEvaluated: { area: string; reason: string }[] = [];
  if (rootReadme) targets.push({ path: rootReadme, dir: ws });
  else
    add(
      ctx,
      "readme/missing",
      ws === "." ? "README.md" : `${ws}/README.md`,
      1,
      `No README in ${ws === "." ? "the project root" : ws}`,
    );
  if (cfg.readme?.workspaces !== false)
    for (const w of rootFacts.workspaces.slice(0, 50))
      if (w.readme) targets.push({ path: w.readme, dir: w.path });
  if (ws === ".")
    for (const f of ["profile/README.md", ".github/profile/README.md"])
      if (all.has(f)) targets.push({ path: f, dir: posix.dirname(f) });
  for (const f of cfg.readme?.files ?? [])
    if (all.has(f) && !targets.some((t) => t.path === f))
      targets.push({ path: f, dir: posix.dirname(f) });
    else if (!all.has(f))
      notEvaluated.push({
        area: f,
        reason: "Configured README path does not exist or is excluded",
      });
  const packageNames = new Map<string, Set<string>>();
  const note = (reg: string, name: string) => {
    if (!packageNames.has(reg)) packageNames.set(reg, new Set());
    packageNames.get(reg)?.add(name);
  };
  let changed: Set<string> | null = null;
  if (options.changed) {
    const dirty = changedFiles(root);
    changed = new Set(dirty);
    // A changed manifest can make an untouched README stale, so its README is rechecked.
    for (const f of dirty)
      if (
        /(?:^|\/)(?:package\.json|pyproject\.toml|Cargo\.toml|go\.mod|Makefile|justfile|deno\.jsonc?|LICEN[CS]E[^/]*|\.github\/workflows\/[^/]+)$/i.test(
          f,
        )
      ) {
        const d = posix.dirname(f).replace(/^\.github\/workflows$/, ".");
        const t =
          targets.find((x) => x.dir === d) ??
          (d === "." || f.startsWith(".github/") ? targets[0] : undefined);
        if (t) changed.add(t.path);
      }
  }
  const reports: ReadmeFileReport[] = [];
  const factsByDir = new Map<string, ReadmeFacts>([[ws, rootFacts]]);
  for (const t of targets)
    if (!factsByDir.has(t.dir))
      factsByDir.set(t.dir, readmeFacts(root, cfg, t.dir, cache));
  for (const f of factsByDir.values())
    for (const p of f.packages) note(p.registry, p.name);
  for (const w of rootFacts.workspaces) note("npm", w.name);
  for (const t of targets) {
    if (changed && !changed.has(t.path)) continue;
    if (!/\.(?:md|mdx|markdown)$|^readme$/i.test(basename(t.path))) {
      notEvaluated.push({
        area: t.path,
        reason:
          "Only Markdown READMEs are parsed; reStructuredText and plain text are not",
      });
      continue;
    }
    const text = readText(root, t.path);
    if (text === null) {
      notEvaluated.push({ area: t.path, reason: "Binary or unreadable file" });
      continue;
    }
    reports.push(
      checkReadme(
        root,
        cfg,
        t.path,
        text,
        factsByDir.get(t.dir) as ReadmeFacts,
        ctx,
        { isRoot: t.dir === ws, allPaths: all, packageNames },
      ),
    );
  }
  const kept0 = changed
    ? ctx.findings.filter(
        (f) => changed?.has(f.path) || reports.some((r) => r.path === f.path),
      )
    : ctx.findings;
  const { kept, suppressed, expired, invalid } = applySuppressions(
    kept0,
    cfg.readme?.suppressions,
  );
  const ranked = rank(kept) as ReadmeFinding[];
  const limit = options.limit ?? 500;
  const threshold = failOn(cfg);
  const overall = reports.length
    ? Math.round(reports.reduce((s, r) => s + r.score, 0) / reports.length)
    : 0;
  return {
    status: statusFor(ranked, threshold),
    failOn: threshold,
    scope: ws,
    changedOnly: Boolean(options.changed),
    checks,
    score: overall,
    files: reports,
    findingCount: ranked.length,
    summary: countBySeverity(ranked),
    byCheck: Object.fromEntries(
      checks.map((c) => [c, ranked.filter((f) => f.check === c).length]),
    ),
    byRule: ranked.reduce<Record<string, number>>((acc, f) => {
      acc[f.rule] = (acc[f.rule] ?? 0) + 1;
      return acc;
    }, {}),
    findings: ranked.slice(0, limit),
    truncated: ranked.length > limit,
    suppressed: suppressed.length,
    invalidSuppressions: invalid,
    expiredSuppressions: expired.map((s) => ({
      rule: s.rule,
      path: s.path,
      expires: s.expires,
    })),
    notEvaluated: [
      ...notEvaluated,
      {
        area: "external links and badge rendering",
        reason:
          "Offline: URLs are checked for grammar and repository consistency, never fetched.",
      },
      {
        area: "command behavior",
        reason:
          "Commands are matched against manifests; run them (backstage quality run) to prove they work.",
      },
    ],
    note: README_NOTE,
  };
}

export function readmeRules(check?: string) {
  if (check && !(README_CHECKS as string[]).includes(check))
    throw Error(
      `Unknown README check: ${check}. Choose from: ${README_CHECKS.join(", ")}`,
    );
  return { rules: README_RULES.filter((r) => !check || r.check === check) };
}

const styleOf = (cfg: Config, raw?: string): BadgeStyle => {
  const s = raw ?? cfg.readme?.badgeStyle ?? "flat";
  if (!(BADGE_STYLES as readonly string[]).includes(s))
    throw Error(
      `Unknown badge style '${s}'. Choose from: ${BADGE_STYLES.join(", ")}`,
    );
  return s as BadgeStyle;
};

/** Evidence-backed badges, static stack badges, and an inventory of badges already in the README. */
export function readmeBadges(
  root: string,
  cfg: Config,
  options: { workspace?: string; style?: string } = {},
) {
  const style = styleOf(cfg, options.style);
  const ws = options.workspace?.replace(/\/+$/, "") || ".";
  const cache: FactsCache = {};
  const facts = readmeFacts(root, cfg, ws, cache);
  const suggested = suggestBadges(facts, style, ws);
  const stack = stackBadges(facts.stack, style);
  const readme = readmeIn(cache.paths as string[], ws);
  const existing = readme
    ? parseReadme(readText(root, readme) ?? "").images.flatMap((img) => {
        const info = isIconUrl(img.src) ? null : inspectBadge(img.src);
        return info
          ? [
              {
                line: img.line,
                alt: img.alt,
                src: img.src,
                kind: info.kind,
                service: info.service,
                problems: info.problems,
              },
            ]
          : [];
      })
    : [];
  return {
    readme,
    style,
    suggested,
    stack: stack.badges,
    stackWithoutBadge: stack.missing,
    existing,
    markdown: suggested.map((b) => b.markdown).join("\n"),
    next: "Paste the suggested lines, or wrap them in <!-- backstage:readme:badges --> markers and run backstage readme sync to keep them current.",
  };
}

/** Icon row for the detected stack. */
export function readmeIcons(
  root: string,
  cfg: Config,
  options: { workspace?: string; theme?: string; perline?: number } = {},
) {
  const ws = options.workspace?.replace(/\/+$/, "") || ".";
  const facts = readmeFacts(root, cfg, ws);
  const { ids, missing } = stackIcons(facts.stack);
  if (options.theme && !["dark", "light"].includes(options.theme))
    throw Error("Theme must be dark or light");
  const url = ids.length
    ? iconUrl(ids, {
        theme: options.theme as "dark" | "light" | undefined,
        perline: options.perline ?? Math.min(ids.length, 12),
      })
    : null;
  return {
    stack: facts.stack,
    icons: ids,
    withoutIcon: missing,
    url,
    markdown: url
      ? `<img src="${url}" alt="Tech stack: ${ids.join(", ")}">`
      : null,
  };
}

/** Table of contents for an existing README (read-only). */
export function readmeToc(root: string, cfg: Config, path?: string) {
  const target = path ?? readmeIn(files(root, cfg.exclude), ".");
  if (!target)
    throw Error("No README found. Create one with backstage readme new.");
  const text = readText(root, target);
  if (text === null) throw Error(`Cannot read ${target}`);
  const doc = parseReadme(text);
  const toc = renderToc(doc.headings);
  return {
    path: target,
    headings: doc.headings.filter((h) => h.level >= 2 && h.level <= 3).length,
    markdown: toc,
  };
}

/** Plans (and with apply, writes) a README from verified facts. Never overwrites an existing README. */
export function readmeNew(
  root: string,
  cfg: Config,
  options: {
    workspace?: string;
    style?: string;
    badgeStyle?: string;
    apply?: boolean;
  } = {},
) {
  const ws = options.workspace?.replace(/\/+$/, "") || ".";
  const style = (options.style ??
    cfg.readme?.style ??
    "standard") as ReadmeStyle;
  if (!(README_STYLES as readonly string[]).includes(style))
    throw Error(
      `Unknown README style '${style}'. Choose from: ${README_STYLES.join(", ")}`,
    );
  const cache: FactsCache = {};
  const facts = readmeFacts(root, cfg, ws, cache);
  const existing = readmeIn(cache.paths as string[], ws);
  const path = ws === "." ? "README.md" : `${ws}/README.md`;
  const content = renderReadme(facts, {
    style,
    badgeStyle: styleOf(cfg, options.badgeStyle),
    dir: ws,
    stack: cfg.readme?.stack,
  });
  const evidence = [
    ...facts.commands.map((c) => ({
      claim: `${c.kind}: ${c.command}`,
      source: c.evidence,
    })),
    ...facts.requirements.map((r) => ({
      claim: `requires ${r.tool}${r.version ? ` ${r.version}` : ""}`,
      source: r.evidence,
    })),
    ...(facts.license.spdx
      ? [
          {
            claim: `license ${facts.license.spdx}`,
            source: facts.license.evidence.join(", "),
          },
        ]
      : []),
    ...(facts.repository
      ? [
          {
            claim: `repository ${facts.repository.owner}/${facts.repository.repo}`,
            source: facts.repository.evidence,
          },
        ]
      : []),
  ];
  const todo = [
    ...(facts.description ? [] : ["Write the description under the title"]),
    ...(facts.commands.some((c) => c.kind === "run" || c.kind === "dev") ||
    facts.bins.length
      ? []
      : ["Write the Quick start example and its expected output"]),
    ...(facts.env.length ? ["Describe each configuration variable"] : []),
    ...(facts.license.file ? [] : ["Add a LICENSE file chosen by the owner"]),
  ];
  const blocked = existing
    ? `${existing} already exists; refresh managed blocks with backstage readme sync, or follow backstage-readme-modernize`
    : null;
  if (options.apply && blocked) throw Error(blocked);
  if (options.apply)
    locked(root, () => {
      if (existsSync(scoped(root, path))) throw Error(`${path} already exists`);
      atomic(root, path, content);
    });
  return {
    action: blocked ? "none" : "create",
    path,
    style,
    existing,
    blocked,
    content,
    digest: digest(content),
    evidence,
    todo,
    applied: Boolean(options.apply),
    next: options.apply
      ? `Fill the remaining comments (${todo.length}), then run backstage readme scan ${ws === "." ? "" : `--workspace ${ws}`}`.trim()
      : (blocked ?? "Re-run with --apply to write the README"),
  };
}

/**
 * Refreshes managed `<!-- backstage:readme:<name> -->` blocks from current
 * facts. Preview by default; writing needs --apply with the previewed digest,
 * and the digest binds the file's current content, so a concurrent edit
 * invalidates the approval.
 */
export function readmeSync(
  root: string,
  cfg: Config,
  options: {
    path?: string;
    workspace?: string;
    apply?: boolean;
    approve?: string;
  } = {},
) {
  const ws = options.workspace?.replace(/\/+$/, "") || ".";
  const cache: FactsCache = {};
  const facts = readmeFacts(root, cfg, ws, cache);
  const path = options.path ?? readmeIn(cache.paths as string[], ws);
  if (!path)
    throw Error("No README found. Create one with backstage readme new.");
  const text = readText(root, path);
  if (text === null) throw Error(`Cannot read ${path}`);
  const doc = parseReadme(text);
  // Each line keeps its own terminator (CRLF, LF, or a lone CR), so text outside
  // the blocks is written back byte for byte; inserted lines use the dominant one.
  const lines: { text: string; eol: string }[] = [];
  {
    const re = /\r\n|\n|\r/g;
    let last = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      lines.push({ text: text.slice(last, m.index), eol: m[0] });
      last = re.lastIndex;
    }
    lines.push({ text: text.slice(last), eol: "" });
  }
  const crlf = lines.filter((l) => l.eol === "\r\n").length;
  const lf = lines.filter((l) => l.eol === "\n").length;
  const eol = crlf > lf ? "\r\n" : "\n";
  const joinText = () => lines.map((l) => l.text).join("\n");
  type Status =
    | "update"
    | "current"
    | "empty"
    | "unknown"
    | "unclosed"
    | "nested";
  const changes: {
    block: string;
    line: number;
    status: Status;
    before: number;
    after: number;
  }[] = [];
  const opts = {
    badgeStyle: styleOf(cfg),
    dir: posix.dirname(path),
    stack: cfg.readme?.stack,
  };
  const closed = doc.blocks.filter((b) => b.end !== null) as {
    name: string;
    start: number;
    end: number;
  }[];
  /** A block inside another block is left to the outer one. */
  const nestedIn = (
    b: { start: number; end: number },
    all: { start: number; end: number }[],
  ) => all.some((a) => a !== b && a.start < b.start && b.end < a.end);
  /** Replaces the body between a block's markers; markers and everything else are untouched. */
  const replaceBody = (b: { start: number; end: number }, body: string) => {
    const newLines = body.split("\n").map((t) => ({ text: t, eol }));
    // The opening marker keeps its terminator; body lines take the dominant one.
    if (!lines[b.start - 1].eol) lines[b.start - 1].eol = eol;
    lines.splice(b.start, b.end - b.start - 1, ...newLines);
  };
  const bodyOf = (b: { start: number; end: number }) =>
    lines
      .slice(b.start, b.end - 1)
      .map((l) => l.text)
      .join("\n")
      .trim();
  // Replace from the bottom so earlier line numbers stay valid.
  for (const b of [...doc.blocks].sort((x, y) => y.start - x.start)) {
    const size = b.end === null ? 0 : b.end - b.start - 1;
    const record = (status: Status, after = size) =>
      changes.push({
        block: b.name,
        line: b.start,
        status,
        before: size,
        after,
      });
    if (b.end === null) {
      record("unclosed", 0);
      continue;
    }
    const cb = b as { name: string; start: number; end: number };
    if (nestedIn(cb, closed)) {
      record("nested");
      continue;
    }
    if (!(BLOCK_NAMES as readonly string[]).includes(b.name)) {
      record("unknown");
      continue;
    }
    // The TOC is rendered afterwards, from the headings as they read once the other blocks change.
    if (b.name === "toc") continue;
    const next = renderBlock(b.name as BlockName, facts, opts);
    if (next === null) {
      record("empty", 0);
      continue;
    }
    if (next.trim() === bodyOf(cb)) {
      record("current");
      continue;
    }
    replaceBody(cb, next.trim());
    record("update", next.trim().split("\n").length);
  }
  const reparsed = parseReadme(joinText()).blocks.filter(
    (b) => b.end !== null,
  ) as { name: string; start: number; end: number }[];
  const tocBlocks = reparsed.filter(
    (b) => b.name === "toc" && !nestedIn(b, reparsed),
  );
  const headings = parseReadme(joinText()).headings;
  const toc = renderToc(headings);
  for (const b of tocBlocks.sort((a, c) => c.start - a.start)) {
    const size = b.end - b.start - 1;
    if (!toc || toc.trim() === bodyOf(b)) {
      changes.push({
        block: "toc",
        line: b.start,
        status: toc ? "current" : "empty",
        before: size,
        after: size,
      });
      continue;
    }
    replaceBody(b, toc);
    changes.push({
      block: "toc",
      line: b.start,
      status: "update",
      before: size,
      after: toc.split("\n").length,
    });
  }
  const updated = lines.map((l) => l.text + l.eol).join("");
  const pending = changes.filter((c) => c.status === "update").length;
  const approval = digest(
    json({ path, before: digest(text), after: digest(updated) }),
  ).slice(0, 16);
  const result = {
    path,
    blocks: changes.sort((a, b) => a.line - b.line),
    available: BLOCK_NAMES,
    pending,
    approval: pending ? approval : null,
    applied: false,
    next: !doc.blocks.length
      ? `No managed blocks. Wrap generated regions in <!-- backstage:readme:<name> --> … <!-- /backstage:readme:<name> --> (names: ${BLOCK_NAMES.join(", ")}).`
      : pending
        ? `Review the changes, then run backstage readme sync --apply --approve ${approval}`
        : "All managed blocks are current.",
    preview: pending ? updated : undefined,
  };
  if (!options.apply || !pending) return result;
  if (options.approve !== approval)
    throw Error(
      `Approval digest mismatch: preview again and pass --approve ${approval} after review`,
    );
  locked(root, () => {
    if (readText(root, path) !== text)
      throw Error(`${path} changed since the preview; preview again`);
    atomic(root, path, updated);
  });
  return {
    ...result,
    applied: true,
    preview: undefined,
    next: `Updated ${pending} block(s). Run backstage readme scan to confirm.`,
  };
}

function renderEvidence(
  scan: ReturnType<typeof readmeScan>,
  facts: ReadmeFacts,
  meta: { project: string; generated: string; revision: string | null },
) {
  const rows = scan.findings
    .slice(0, 200)
    .map(
      (f) =>
        `| ${f.severity} | \`${f.rule}\` | \`${f.path}:${f.line}\` | ${f.message.replace(/\|/g, "\\|")} |`,
    );
  const fileRows = scan.files.map(
    (f) =>
      `| \`${f.path}\` | ${f.lines} | ${f.score} | ${f.grade} | ${f.badges} | ${f.findings} |`,
  );
  const el = scan.files[0]?.elements ?? {};
  return `# README evidence: ${meta.project}

- Generated: ${meta.generated}
- Revision: ${meta.revision ?? "unrecorded"}
- Backstage: ${VERSION}
- Status: **${scan.status}** (fails at ${scan.failOn} or above); score ${scan.score}; findings ${scan.findingCount} (critical ${scan.summary.critical}, high ${scan.summary.high}, medium ${scan.summary.medium}, low ${scan.summary.low}, info ${scan.summary.info}); suppressed ${scan.suppressed}

## READMEs

| File | Lines | Score | Grade | Badges | Findings |
| --- | --- | --- | --- | --- | --- |
${fileRows.join("\n") || "| - | - | - | - | - | - |"}

## Root README elements

${
  Object.entries(el)
    .map(
      ([k, v]) =>
        `- ${k}: ${v === null ? "not applicable" : v ? "present" : "missing"}`,
    )
    .join("\n") || "- No root README."
}

## Project facts

- Name: ${facts.name}; license ${facts.license.spdx ?? "none detected"}; repository ${facts.repository ? `${facts.repository.owner}/${facts.repository.repo}` : "none"}
- Commands: ${facts.commands.map((c) => `\`${c.command}\` (${c.evidence})`).join(", ") || "none"}
- Requirements: ${facts.requirements.map((r) => `${r.tool}${r.version ? ` ${r.version}` : ""}`).join(", ") || "none"}

## Findings

| Severity | Rule | Location | Detail |
| --- | --- | --- | --- |
${rows.join("\n") || "| - | - | - | none |"}

## Not evaluated

${scan.notEvaluated.map((n) => `- ${n.area}: ${n.reason}`).join("\n")}

${README_NOTE}
`;
}

/** Writes a Markdown and JSON README evidence pack to .backstage/readme/. */
export function readmeEvidence(
  root: string,
  cfg: Config,
  options: ReadmeScanOptions = {},
) {
  const scan = readmeScan(root, cfg, { ...options, limit: 10000 });
  const facts = readmeFacts(root, cfg, options.workspace);
  const generated = new Date().toISOString();
  const revision = run("git", ["rev-parse", "HEAD"], root).out.trim() || null;
  const meta = { project: basename(root), generated, revision };
  const stamp = generated.replace(/[:.]/g, "-");
  const md = `.backstage/readme/evidence-${stamp}.md`;
  const data = `.backstage/readme/evidence-${stamp}.json`;
  locked(root, () => {
    atomic(root, md, renderEvidence(scan, facts, meta));
    atomic(
      root,
      data,
      json({ meta: { ...meta, backstage: VERSION }, scan, facts }),
    );
  });
  return {
    status: scan.status,
    score: scan.score,
    markdown: md,
    json: data,
    summary: scan.summary,
    next: `Review ${md}, then record it with: backstage workflows complete <task> --evidence ${md}`,
    note: README_NOTE,
  };
}
