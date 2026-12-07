import { isTestPath } from "../compliance/common";
import { commentStyleFor, languageOf, stripComments } from "./source";

export interface DuplicateOptions {
  /** Minimum identical tokens in a clone (jscpd default 50). */
  minTokens: number;
  /** Minimum lines a clone must span (jscpd default 5). */
  minLines: number;
  /** Total token budget across all files; scanning stops and reports truncation beyond it. */
  maxTokens: number;
}

export const DUPLICATE_DEFAULTS: DuplicateOptions = {
  minTokens: 50,
  minLines: 5,
  maxTokens: 2_000_000,
};

export interface Clone {
  language: string;
  tokens: number;
  lines: number;
  first: { path: string; start: number; end: number };
  second: { path: string; start: number; end: number };
}

export interface DuplicateReport {
  clones: Clone[];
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
  totalLines: number;
  duplicatedLines: number;
  percentage: number;
  truncated: boolean;
}

interface Tokenized {
  path: string;
  ids: Int32Array;
  lines: Int32Array;
  lineStart: Uint8Array;
}

const TOKEN =
  /[A-Za-z_$][\w$]*|\d[\w.]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|\S/g;
/** Lines that are pure module plumbing; identical import blocks are not meaningful duplication. */
const PLUMBING =
  /^\s*(?:import\s|export\s+(?:\*|\{[^}]*\})\s+from\s|using\s+[\w.]+\s*;|#include\s|package\s+[\w.]+;?\s*$|from\s+[\w.]+\s+import\s|use\s+[\w:{}, ]+;\s*$|require\(|\}\s*from\s+["'])/;
const IGNORE_START = /(?:jscpd|backstage-hygiene):ignore-start/;
const IGNORE_END = /(?:jscpd|backstage-hygiene):ignore-end/;

function tokenize(
  path: string,
  raw: string,
  intern: Map<string, number>,
): Tokenized {
  const rawLines = raw.split("\n");
  const skip = new Uint8Array(rawLines.length + 2);
  let ignoring = false;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (IGNORE_START.test(line)) ignoring = true;
    if (ignoring || PLUMBING.test(line)) skip[i + 1] = 1;
    if (IGNORE_END.test(line)) ignoring = false;
  }
  const text = stripComments(raw, commentStyleFor(path));
  const ids: number[] = [];
  const lines: number[] = [];
  const starts: number[] = [];
  let pos = 0;
  let line = 1;
  let lastLine = 0;
  for (const m of text.matchAll(TOKEN)) {
    const idx = m.index ?? 0;
    for (let k = pos; k < idx; k++) if (text.charCodeAt(k) === 10) line++;
    pos = idx;
    const tokenLine = line;
    for (let k = 0; k < m[0].length; k++) if (m[0].charCodeAt(k) === 10) line++;
    pos = idx + m[0].length;
    if (skip[tokenLine]) continue;
    let id = intern.get(m[0]);
    if (id === undefined) {
      id = intern.size + 1;
      intern.set(m[0], id);
    }
    ids.push(id);
    lines.push(tokenLine);
    starts.push(tokenLine !== lastLine ? 1 : 0);
    lastLine = tokenLine;
  }
  return {
    path,
    ids: Int32Array.from(ids),
    lines: Int32Array.from(lines),
    lineStart: Uint8Array.from(starts),
  };
}

const BASE1 = 1_000_003;
const BASE2 = 92_821;
function pow(base: number, exp: number) {
  let r = 1;
  for (let i = 0; i < exp; i++) r = Math.imul(r, base) >>> 0;
  return r;
}

/**
 * Detects exact (type-1) clones within each language family. Comments, whitespace,
 * and import plumbing are ignored; every candidate is verified token by token.
 */
export function detectDuplicates(
  inputs: { path: string; text: string }[],
  options: DuplicateOptions = DUPLICATE_DEFAULTS,
): DuplicateReport {
  const { minTokens, minLines } = options;
  const byLanguage = new Map<string, { path: string; text: string }[]>();
  for (const f of inputs) {
    const lang = languageOf(f.path);
    if (!lang) continue;
    const list = byLanguage.get(lang) ?? [];
    list.push(f);
    byLanguage.set(lang, list);
  }
  const clones: Clone[] = [];
  const languages: DuplicateReport["languages"] = {};
  let totalTokens = 0;
  let truncated = false;
  let totalLines = 0;
  let duplicatedLines = 0;
  const p1 = pow(BASE1, minTokens - 1);
  const p2 = pow(BASE2, minTokens - 1);
  for (const [lang, list] of [...byLanguage].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const intern = new Map<string, number>();
    const index = new Map<number, { file: number; at: number }>();
    const tokenized: Tokenized[] = [];
    const covered = new Map<string, Set<number>>();
    let langLines = 0;
    let langClones = 0;
    const cover = (path: string, start: number, end: number) => {
      const set = covered.get(path) ?? new Set<number>();
      for (let l = start; l <= end; l++) set.add(l);
      covered.set(path, set);
    };
    for (const f of [...list].sort((a, b) => a.path.localeCompare(b.path))) {
      langLines += f.text.split("\n").filter((l) => l.trim()).length;
      if (truncated) continue;
      const t = tokenize(f.path, f.text, intern);
      totalTokens += t.ids.length;
      if (totalTokens > options.maxTokens) {
        truncated = true;
        continue;
      }
      const fileNo = tokenized.length;
      tokenized.push(t);
      const n = t.ids.length;
      if (n < minTokens) continue;
      let h1 = 0;
      let h2 = 0;
      for (let k = 0; k < minTokens; k++) {
        h1 = (Math.imul(h1, BASE1) + t.ids[k]) >>> 0;
        h2 = (Math.imul(h2, BASE2) + t.ids[k]) >>> 0;
      }
      let i = 0;
      while (i + minTokens <= n) {
        const key = h1 * 2_097_152 + (h2 & 0x1fffff);
        const prev = index.get(key);
        let advanced = false;
        if (prev) {
          const a = tokenized[prev.file];
          const sameFile = prev.file === fileNo;
          let equal = !(sameFile && prev.at + minTokens > i);
          for (let k = 0; equal && k < minTokens; k++)
            if (a.ids[prev.at + k] !== t.ids[i + k]) equal = false;
          if (equal) {
            let len = minTokens;
            while (
              prev.at + len < a.ids.length &&
              i + len < n &&
              a.ids[prev.at + len] === t.ids[i + len] &&
              !(sameFile && prev.at + len >= i)
            )
              len++;
            let back = 0;
            while (
              prev.at - back > 0 &&
              i - back > 0 &&
              a.ids[prev.at - back - 1] === t.ids[i - back - 1] &&
              !(sameFile && prev.at + len - 1 >= i - back - 1)
            )
              back++;
            const aStart = a.lines[prev.at - back];
            const aEnd = a.lines[prev.at + len - 1];
            const bStart = t.lines[i - back];
            const bEnd = t.lines[i + len - 1];
            const spanned = Math.min(aEnd - aStart, bEnd - bStart) + 1;
            if (spanned >= minLines) {
              clones.push({
                language: lang,
                tokens: len + back,
                lines: spanned,
                first: { path: a.path, start: aStart, end: aEnd },
                second: { path: t.path, start: bStart, end: bEnd },
              });
              langClones++;
              cover(a.path, aStart, aEnd);
              cover(t.path, bStart, bEnd);
            }
            // Skip past the clone, recomputing the window hash at the new position.
            const target = i + len;
            if (target + minTokens <= n) {
              i = target;
              h1 = 0;
              h2 = 0;
              for (let k = 0; k < minTokens; k++) {
                h1 = (Math.imul(h1, BASE1) + t.ids[i + k]) >>> 0;
                h2 = (Math.imul(h2, BASE2) + t.ids[i + k]) >>> 0;
              }
              advanced = true;
            } else break;
          }
        }
        if (advanced) continue;
        if (!prev && t.lineStart[i]) index.set(key, { file: fileNo, at: i });
        if (i + minTokens >= n) break;
        const out = t.ids[i];
        const inn = t.ids[i + minTokens];
        h1 = (Math.imul((h1 - Math.imul(out, p1)) >>> 0, BASE1) + inn) >>> 0;
        h2 = (Math.imul((h2 - Math.imul(out, p2)) >>> 0, BASE2) + inn) >>> 0;
        i++;
      }
    }
    let langDup = 0;
    for (const set of covered.values()) langDup += set.size;
    languages[lang] = {
      files: list.length,
      lines: langLines,
      duplicatedLines: langDup,
      percentage: langLines ? round((langDup / langLines) * 100) : 0,
      clones: langClones,
    };
    totalLines += langLines;
    duplicatedLines += langDup;
  }
  return {
    clones,
    languages,
    totalLines,
    duplicatedLines,
    percentage: totalLines ? round((duplicatedLines / totalLines) * 100) : 0,
    truncated,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Severity for a clone pair: large or repeated clones matter more; test-only clones matter less. */
export function cloneSeverity(c: Clone) {
  const tests = isTestPath(c.first.path) && isTestPath(c.second.path);
  if (tests) return "info" as const;
  return c.lines >= 30 || c.tokens >= 250
    ? ("medium" as const)
    : ("low" as const);
}
