/**
 * Markdown parsing for spec-driven artifacts. One parser serves validation,
 * analysis, and archive, so validation never accepts a layout that the merge
 * would silently mishandle. Fenced code is masked before any rule runs.
 */

export interface Scenario {
  name: string;
  line: number;
  body: string;
}
export interface Requirement {
  name: string;
  line: number;
  /** Normative statement between the header and the first scenario. */
  text: string;
  scenarios: Scenario[];
  /** Section (`## ...`) the requirement sits under. */
  section: string;
  /** Exact block text from the header through its last content line. */
  raw: string;
  /**
   * 0-based exclusive line index where the block ends. A block ends before the
   * next header of level 3 or less, a thematic break (`---`), or the trailing
   * link reference definitions at the end of the file; trailing blank lines and
   * trailing HTML comments are left outside the block so merges keep them in place.
   */
  end: number;
}
export interface MisplacedScenario {
  line: number;
  text: string;
}
export interface OtherHeader {
  line: number;
  text: string;
  section: string;
  /** Looks like a misspelled or mis-cased `### Requirement:` header. */
  nearMiss: boolean;
}
export interface ParsedSpec {
  title: string | null;
  /** Level-2 sections; `end` is the 0-based exclusive line index of the section. */
  sections: { name: string; line: number; body: string; end: number }[];
  requirements: Requirement[];
  misplacedScenarios: MisplacedScenario[];
  /** Level-3 headers that are not `### Requirement: <name>`. */
  otherHeaders: OtherHeader[];
  /** 0-based line indexes of thematic breaks outside code and comments. */
  breaks: number[];
  /** 0-based line index where a trailing footer (thematic break or link definitions) starts, or the line count. */
  footer: number;
  /** Unterminated fences or comments; while present, merges are unsafe. */
  unclosed: UnclosedBlock[];
}
export type DeltaOp = "ADDED" | "MODIFIED" | "REMOVED" | "RENAMED";
export const DELTA_OPS: DeltaOp[] = ["RENAMED", "REMOVED", "MODIFIED", "ADDED"];
export interface Rename {
  from: string;
  to: string;
  line: number;
}
export interface ParsedDelta extends ParsedSpec {
  /** Requirement blocks per operation. RENAMED is always empty: renames are FROM/TO lines. */
  ops: Record<DeltaOp, Requirement[]>;
  renames: Rename[];
  unpairedRenames: { line: number; text: string }[];
  /** `### Requirement:` blocks under `## RENAMED Requirements`, which archive never applies. */
  renamedBlocks: Requirement[];
  unknownSections: { name: string; line: number }[];
  /** Requirements found under a section that is not a delta operation. */
  stray: Requirement[];
  /** `## Purpose` text (raw Markdown) when it has content outside comments. */
  purpose: string | null;
}
export interface Task {
  line: number;
  done: boolean;
  text: string;
  /** `T001` (Spec Kit) or `1.2` (OpenSpec / Backstage) when present. */
  id: string | null;
  parallel: boolean;
  story: string | null;
  group: string | null;
}

export interface UnclosedBlock {
  kind: "fence" | "comment";
  line: number;
}

/** Removes a UTF-8 byte order mark, which editors on Windows often add. */
export const stripBom = (text: string) =>
  text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

/** Expands tabs in leading whitespace to the next multiple of four columns. */
function expandIndent(line: string) {
  let col = 0;
  let i = 0;
  for (; i < line.length; i++) {
    if (line[i] === " ") col++;
    else if (line[i] === "\t") col += 4 - (col % 4);
    else break;
  }
  return " ".repeat(col) + line.slice(i);
}
const THEMATIC_BREAK =
  /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST_MARKER =
  /^( {0,3})([-*+]|\d{1,9}[.)])(?:( {1,4})(?=\S)| *$| {5,}(?=\S))/;
const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/**
 * Tracks CommonMark fenced code blocks line by line, including fences nested in
 * list items. A fence opens with three or more backticks or tildes indented at
 * most three spaces relative to its container (an info string may not contain
 * a backtick for backtick fences) and closes only on the same character, at
 * least as long, at most three spaces of relative indentation, and no info
 * string. A fence inside a list item also ends when the item ends.
 */
export function fenceTracker() {
  let fence: { char: string; len: number; base: number; line: number } | null =
    null;
  const items: number[] = [];
  return {
    /** Line number (1-based) of the fence still open, if any. */
    get open() {
      return fence?.line ?? null;
    },
    /** True when the line belongs to a fenced block, fences included. */
    step(raw: string, lineNo: number): boolean {
      const line = expandIndent(raw.replace(/\r$/, ""));
      const blank = !line.trim();
      const indent = line.length - line.trimStart().length;
      if (fence) {
        if (blank || indent >= fence.base) {
          const m = FENCE.exec(line.slice(fence.base));
          if (
            m &&
            m[2][0] === fence.char &&
            m[2].length >= fence.len &&
            !m[3].trim()
          )
            fence = null;
          return true;
        }
        fence = null; // the list item holding the fence ended
      }
      if (blank) return false;
      while (items.length && indent < (items.at(-1) as number)) items.pop();
      let base = items.at(-1) ?? 0;
      let rest = line.slice(base);
      if (!THEMATIC_BREAK.test(rest)) {
        // Nested list markers open containers whose content may hold a fence.
        for (;;) {
          const m = LIST_MARKER.exec(rest);
          if (!m) break;
          // Content starts after the marker and its spaces; with five or more
          // spaces (indented code) or none (empty item), one column after it.
          base += m[1].length + m[2].length + (m[3]?.length ?? 1);
          items.push(base);
          rest = line.slice(base);
          if (!rest.trim()) return false;
        }
      }
      const m = FENCE.exec(rest);
      if (m && !(m[2][0] === "`" && m[3].includes("`"))) {
        fence = { char: m[2][0], len: m[2].length, base, line: lineNo };
        return true;
      }
      return false;
    },
  };
}

/**
 * Blanks fenced code and HTML comments so line numbers stay stable and examples
 * are never parsed as content. Follows CommonMark closely enough for specs (see
 * {@link fenceTracker}); `<!--` inside inline code does not open a comment;
 * fences are not recognized inside comments. Unclosed blocks are reported,
 * because they hide every following header and make merges unsafe. A leading
 * byte order mark is ignored.
 */
export function scanMarkup(text: string) {
  const lines = stripBom(text).replace(/\r\n?/g, "\n").split("\n");
  const unclosed: UnclosedBlock[] = [];
  const fences = fenceTracker();
  const fenced: boolean[] = [];
  let comment: number | null = null;
  const masked = lines.map((l, i) => {
    fenced[i] = false;
    let rest = l;
    let out = "";
    if (comment !== null) {
      const end = rest.indexOf("-->");
      if (end < 0) return "";
      comment = null;
      rest = rest.slice(end + 3);
    } else if (fences.step(l, i + 1)) {
      fenced[i] = true;
      return "";
    }
    // Strip comments that start outside inline code spans.
    for (;;) {
      const code = maskCodeSpans(rest);
      const start = code.indexOf("<!--");
      if (start < 0) break;
      out += rest.slice(0, start);
      const end = code.indexOf("-->", start + 4);
      if (end < 0) {
        comment = i + 1;
        rest = "";
        break;
      }
      rest = rest.slice(end + 3);
    }
    return out + rest;
  });
  if (fences.open !== null) unclosed.push({ kind: "fence", line: fences.open });
  if (comment !== null) unclosed.push({ kind: "comment", line: comment });
  return { masked: masked.join("\n"), unclosed, fenced };
}
export const maskFences = (text: string) => scanMarkup(text).masked;

/**
 * Replaces CommonMark inline code spans with spaces of the same length: a run
 * of N backticks opens a span that only a run of exactly N backticks closes.
 * An unmatched run is literal text, so it never hides what follows it. With
 * `strict`, a line holding any unmatched run is returned unchanged, because
 * which backticks pair up is then a guess (`5` wide ... `code`).
 */
export function maskCodeSpans(line: string, strict = false) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      out += line[i++];
      continue;
    }
    let n = 0;
    while (line[i + n] === "`") n++;
    let j = i + n;
    let close = -1;
    while (j < line.length) {
      if (line[j] !== "`") {
        j++;
        continue;
      }
      let k = 0;
      while (line[j + k] === "`") k++;
      if (k === n) {
        close = j;
        break;
      }
      j += k;
    }
    if (close < 0) {
      if (strict) return line;
      out += line.slice(i, i + n);
      i += n;
      continue;
    }
    out += " ".repeat(close + n - i);
    i = close + n;
  }
  return out;
}

const H = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const REQ = /^ {0,3}###\s+Requirement:\s*(.+?)(?:\s+#+)?\s*$/;
const SCN = /^ {0,3}####\s+Scenario:\s*(.+?)(?:\s+#+)?\s*$/;
const BAD_SCN =
  /^ {0,3}(?:#{1,3}|#{5,6})\s+Scenario:|^\s*[-*]\s+\*\*Scenario:?\*\*|^\s*\*\*Scenario:?\*\*/;
const LINK_DEF = /^ {0,3}\[[^\]]+\]:\s*\S/;

function editDistance(a: string, b: string) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(
        d[j] + 1,
        d[j - 1] + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = tmp;
    }
  }
  return d[b.length];
}
/**
 * A level-3 header that was probably meant as `### Requirement: <name>`: the
 * first word is within two edits of "requirement" in any case (`Requirment:`,
 * `requirement:`, `Requirements:`), or it is `Requirement` without the colon
 * form (`Requirement - D`). OpenSpec matches the header case-sensitively, so
 * these never parse as requirements.
 */
function nearMissRequirement(header: string) {
  const word = /^[A-Za-z]+/.exec(header.trim())?.[0]?.toLowerCase() ?? "";
  return word.length >= 6 && editDistance(word, "requirement") <= 2;
}

/** Parses requirement and scenario blocks plus level-2 sections. */
export function parseSpec(text: string): ParsedSpec {
  const original = stripBom(text).replace(/\r\n?/g, "\n").split("\n");
  const scanned = scanMarkup(text);
  const lines = scanned.masked.split("\n");
  const sections: ParsedSpec["sections"] = [];
  const requirements: Requirement[] = [];
  const misplaced: MisplacedScenario[] = [];
  const otherHeaders: OtherHeader[] = [];
  const breaks: number[] = [];
  let lastHeading = -1;
  let title: string | null = null;
  let section = "";
  let req: Requirement | null = null;
  let scn: Scenario | null = null;
  // A line that holds only an HTML comment (masked away, not fenced code).
  const commentOnly = (i: number) =>
    !scanned.fenced[i] && !lines[i].trim() && Boolean(original[i].trim());
  const closeReq = (stop: number, atEof = false) => {
    if (!req) return;
    let end = stop;
    const first = req.line; // exclusive lower bound: keep the header line
    for (;;) {
      while (end > first && (!original[end - 1].trim() || commentOnly(end - 1)))
        end--;
      if (
        atEof &&
        end > first &&
        LINK_DEF.test(original[end - 1]) &&
        lines[end - 1].trim()
      ) {
        end--;
        continue;
      }
      break;
    }
    req.end = end;
    req.raw = original
      .slice(req.line - 1, end)
      .join("\n")
      .trimEnd();
    requirements.push(req);
    req = null;
    scn = null;
  };
  const closeSection = (i: number) => {
    const s = sections.at(-1);
    if (s && s.end < 0) s.end = i;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const h = H.exec(l);
    if (BAD_SCN.test(l)) misplaced.push({ line: i + 1, text: l.trim() });
    if (!h && THEMATIC_BREAK.test(l)) {
      breaks.push(i);
      closeReq(i);
    }
    if (h) {
      lastHeading = i;
      const level = h[1].length;
      if (level === 1 && title === null) title = h[2];
      if (level <= 2) {
        closeReq(i);
        closeSection(i);
        if (level === 2) {
          section = h[2];
          sections.push({ name: h[2], line: i + 1, body: "", end: -1 });
        }
        continue;
      }
      const r = REQ.exec(l);
      if (r) {
        closeReq(i);
        req = {
          name: r[1],
          line: i + 1,
          text: "",
          scenarios: [],
          section,
          raw: "",
          end: i,
        };
        continue;
      }
      if (level === 3) {
        closeReq(i);
        otherHeaders.push({
          line: i + 1,
          text: l.trim(),
          section,
          nearMiss: nearMissRequirement(h[2]),
        });
        continue;
      }
      const s = SCN.exec(l);
      if (s && req) {
        scn = { name: s[1], line: i + 1, body: "" };
        (req as Requirement).scenarios.push(scn);
        continue;
      }
    }
    const current = sections.at(-1);
    if (current) current.body += `${l}\n`;
    if (scn) (scn as Scenario).body += `${l}\n`;
    else if (req && l.trim()) (req as Requirement).text += `${l.trim()} `;
  }
  // The trailing newline of a file is not a line of its own.
  const count =
    original.length > 1 && original.at(-1) === ""
      ? original.length - 1
      : original.length;
  closeReq(count, true);
  closeSection(count);
  for (const r of requirements) {
    r.text = r.text.trim();
    for (const s of r.scenarios) s.body = s.body.trim();
  }
  // Footer: a thematic break after the last heading, or trailing link definitions.
  let footer = breaks.find((b) => b > lastHeading) ?? count;
  let defs = count;
  for (let i = count - 1; i > lastHeading; i--) {
    if (!original[i].trim()) continue;
    if (LINK_DEF.test(original[i]) && lines[i].trim()) defs = i;
    else break;
  }
  footer = Math.min(footer, defs);
  return {
    title,
    sections,
    requirements,
    misplacedScenarios: misplaced,
    otherHeaders,
    breaks,
    footer,
    unclosed: scanned.unclosed,
  };
}

const OP = /^(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements$/i;
const RENAME_LINE =
  /^\s*[-*]\s*(FROM|TO):\s*`?\s*(?:###\s+Requirement:\s*)?(.+?)\s*`?\s*$/i;
export function parseDelta(text: string): ParsedDelta {
  const spec = parseSpec(text);
  const ops: Record<DeltaOp, Requirement[]> = {
    ADDED: [],
    MODIFIED: [],
    REMOVED: [],
    RENAMED: [],
  };
  const unknownSections: ParsedDelta["unknownSections"] = [];
  const stray: Requirement[] = [];
  const renamedBlocks: Requirement[] = [];
  for (const s of spec.sections)
    if (/Requirements?$/i.test(s.name) && !OP.test(s.name))
      unknownSections.push({ name: s.name, line: s.line });
  for (const r of spec.requirements) {
    const m = OP.exec(r.section);
    if (!m) stray.push(r);
    else if (m[1].toUpperCase() === "RENAMED") renamedBlocks.push(r);
    else ops[m[1].toUpperCase() as DeltaOp].push(r);
  }
  const renames: Rename[] = [];
  const unpaired: ParsedDelta["unpairedRenames"] = [];
  const renamed = spec.sections.find((s) =>
    /^RENAMED\s+Requirements$/i.test(s.name),
  );
  if (renamed) {
    let from: { name: string; line: number } | null = null;
    renamed.body.split("\n").forEach((l, idx) => {
      const m = RENAME_LINE.exec(l);
      if (!m) return;
      const line = renamed.line + 1 + idx;
      if (m[1].toUpperCase() === "FROM") {
        if (from) unpaired.push({ line: from.line, text: `FROM ${from.name}` });
        from = { name: m[2], line };
      } else if (from) {
        renames.push({ from: from.name, to: m[2], line: from.line });
        from = null;
      } else unpaired.push({ line, text: `TO ${m[2]}` });
    });
    if (from) {
      const f = from as { name: string; line: number };
      unpaired.push({ line: f.line, text: `FROM ${f.name}` });
    }
  }
  // Purpose keeps its raw Markdown (subheadings, fenced code); comment-only text counts as none.
  const ps = spec.sections.find((s) => /^Purpose$/i.test(s.name));
  const purpose = ps?.body.trim()
    ? stripBom(text)
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .slice(ps.line, ps.end)
        .join("\n")
        .trim() || null
    : null;
  return {
    ...spec,
    ops,
    renames,
    unpairedRenames: unpaired,
    renamedBlocks,
    unknownSections,
    stray,
    purpose,
  };
}

/**
 * A checkbox list item with any list marker (`-`, `*`, `+`, `1.`, `1)`). The
 * state is one character: `x`/`X` is done; a space and every other state
 * (`[-]` cancelled, `[~]`, `[/]`, `[>]`, ...) is still open, so it blocks
 * archive. Letters and digits are not states, so `- [P] ...` is not a task.
 */
const TASK =
  /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[([^\]A-Za-z0-9]|[xX])\](?:\s+(.*))?$/;
const TASK_ID = /^(T\d{3,}|\d+(?:\.\d+)+)\b\.?\s*/;
/**
 * Parses checkbox tasks; only `[x]` and `[X]` count as done. A task whose text
 * is struck through (`- [ ] ~~1.3 ...~~ superseded by 2.1`) was superseded
 * during re-planning and is neither open nor done, so it is left out.
 */
export function parseTasks(text: string): Task[] {
  const lines = maskFences(text).split("\n");
  const tasks: Task[] = [];
  let group: string | null = null;
  lines.forEach((l, i) => {
    const h = H.exec(l);
    if (h && h[1].length <= 3) group = h[2];
    const m = TASK.exec(l);
    if (!m) return;
    const body = (m[2] ?? "").trim();
    let rest = body;
    if (rest.startsWith("~~")) return;
    const id = TASK_ID.exec(rest)?.[1] ?? null;
    if (id) rest = rest.slice(TASK_ID.exec(rest)?.[0].length ?? 0);
    const parallel = /(^|\s)\[P\](\s|$)/.test(rest);
    const story = /\[(US\d+)\]/.exec(rest)?.[1] ?? null;
    tasks.push({
      line: i + 1,
      done: m[1] === "x" || m[1] === "X",
      text: body,
      id,
      parallel,
      story,
      group,
    });
  });
  return tasks;
}

export interface UserStory {
  id: string;
  title: string;
  priority: string | null;
  line: number;
  acceptance: number;
}
export interface SpecKitSpec {
  stories: UserStory[];
  storyHeadersWithoutPriority: { line: number; text: string }[];
  ids: { id: string; line: number; text: string }[];
  sections: string[];
}
const STORY = /^###\s+User Story\s+(\d+)\s*[-–—:]?\s*(.*?)\s*$/i;
const PRIORITY = /\(Priority:\s*(P\d+)\)/i;
const REQ_ID = /\*\*((?:FR|SC|NFR)-\d{2,})\*\*/g;
/** Parses a Spec Kit `spec.md`: prioritized user stories, acceptance scenarios, and FR/SC IDs. */
export function parseSpecKit(text: string): SpecKitSpec {
  const lines = maskFences(text).split("\n");
  const stories: UserStory[] = [];
  const missing: SpecKitSpec["storyHeadersWithoutPriority"] = [];
  const ids: SpecKitSpec["ids"] = [];
  const sections: string[] = [];
  let story: UserStory | null = null;
  lines.forEach((l, i) => {
    const h = H.exec(l);
    if (h && h[1].length === 2) {
      sections.push(h[2]);
      story = null;
    }
    const s = STORY.exec(l);
    if (s) {
      const pr = PRIORITY.exec(s[2]);
      story = {
        id: `US${s[1]}`,
        title: s[2].replace(PRIORITY, "").trim(),
        priority: pr?.[1]?.toUpperCase() ?? null,
        line: i + 1,
        acceptance: 0,
      };
      stories.push(story);
      if (!pr) missing.push({ line: i + 1, text: l.trim() });
      return;
    }
    if (h && h[1].length <= 3) story = null;
    if (story && /\bGiven\b/i.test(l) && /\bThen\b/i.test(l))
      (story as UserStory).acceptance++;
    for (const m of l.matchAll(REQ_ID))
      ids.push({ id: m[1], line: i + 1, text: l.trim() });
  });
  return { stories, storyHeadersWithoutPriority: missing, ids, sections };
}

/** Normalizes a requirement name for comparison (OpenSpec matches header text exactly, ignoring surrounding whitespace). */
export const reqKey = (name: string) => name.trim().replace(/\s+/g, " ");
