import { extname } from "node:path";
import { buildChunkedPreview, expandConceptTags } from "./semantic";

export type EdgeTier = "lsp" | "ast" | "heuristic";
export type EdgeKind =
  | "import"
  | "call"
  | "type"
  | "re_export"
  | "implements"
  | "extends";
export type ContractKind =
  | "http-route"
  | "env-var"
  | "graphql"
  | "grpc"
  | "orm-table"
  | "k8s-resource"
  | "topic"
  | "websocket"
  | "openapi"
  | "workflow"
  | "dockerfile-image"
  | "feature-flag";

export type DataflowKind =
  | "var_assign"
  | "param_pass"
  | "return_flow"
  | "taint_source"
  | "taint_sink"
  | "shared_write"
  | "channel_open"
  | "channel_close"
  | "unsafe_call";

export interface ExtractedDataflow {
  srcId: string;
  srcVar: string;
  dstVar: string;
  dstSymbol: string | null;
  filePath: string;
  kind: DataflowKind;
  line: number;
}

export interface ExtractedSymbol {
  id: string;
  filePath: string;
  name: string;
  canonicalName: string;
  qualifiedName: string;
  kind: "function" | "class" | "interface" | "type" | "method" | "const";
  startLine: number;
  endLine: number;
  signature: string;
  bodyPreview: string;
  isTest: boolean;
  isExported: boolean;
  complexity: number;
  vector: Float32Array;
}

export interface ExtractedEdge {
  srcId: string;
  dstName: string;
  srcFile: string;
  dstHint: string | null;
  kind: EdgeKind;
  tier: EdgeTier;
  confidence: number;
  line: number;
  alias?: string | null;
}

export interface ExtractedContract {
  id: string;
  kind: ContractKind;
  canonicalId: string;
  role: "provider" | "consumer" | "definition";
  filePath: string;
  line: number;
  symbolId: string | null;
  detail: string;
}

export interface ExtractedArtifact {
  id: string;
  path: string;
  kind: "adr" | "spec" | "doc";
  title: string;
  linkedPaths: string[];
  linkedSymbols: string[];
}

export interface FileExtraction {
  language: string;
  isTest: boolean;
  isGenerated: boolean;
  isMinified: boolean;
  isDoc: boolean;
  lineCount: number;
  fileVector: Float32Array;
  imports: {
    target: string;
    names: string[];
    aliases?: Record<string, string>;
    line: number;
  }[];
  symbols: ExtractedSymbol[];
  edges: ExtractedEdge[];
  contracts: ExtractedContract[];
  dataflow: ExtractedDataflow[];
  artifact: ExtractedArtifact | null;
}

const LANG_MAP: Record<string, string> = {
  ".ts": "typescript",
  ".tsx": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".py": "python",
  ".ipynb": "notebook",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".kt": "kotlin",
  ".cs": "csharp",
  ".rb": "ruby",
  ".php": "php",
  ".c": "c",
  ".h": "c",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".hpp": "cpp",
  ".zig": "zig",
  ".sql": "sql",
  ".sh": "shell",
  ".md": "markdown",
  ".mdx": "markdown",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".json": "json",
  ".graphql": "graphql",
  ".gql": "graphql",
  ".proto": "protobuf",
};

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "return",
  "const",
  "let",
  "var",
  "function",
  "class",
  "export",
  "import",
  "async",
  "await",
  "true",
  "false",
  "null",
  "undefined",
  "void",
  "string",
  "number",
  "boolean",
  "object",
  "any",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "new",
  "try",
  "catch",
  "throw",
]);

const CALL_IGNORE = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "typeof",
  "instanceof",
  "import",
  "require",
  "super",
  "this",
  "console",
  "log",
  "error",
  "warn",
  "map",
  "filter",
  "reduce",
  "forEach",
  "push",
  "pop",
  "join",
  "split",
  "slice",
  "trim",
  "includes",
  "startsWith",
  "endsWith",
  "replace",
  "match",
  "test",
  "keys",
  "values",
  "entries",
  "stringify",
  "parse",
  "set",
  "get",
  "has",
  "delete",
  "add",
  "toString",
  "Error",
  "Array",
  "Object",
  "String",
  "Number",
  "Boolean",
  "Set",
  "Map",
  "Promise",
  "Date",
  "Math",
  "JSON",
  "RegExp",
]);

export function detectLanguage(relPath: string): string {
  const base = relPath.split("/").pop()?.toLowerCase() ?? "";
  if (base === "dockerfile" || base.startsWith("dockerfile.")) {
    return "dockerfile";
  }
  return LANG_MAP[extname(relPath).toLowerCase()] ?? "text";
}

export function isTestPath(relPath: string): boolean {
  return /(^|\/)(tests?|__tests__|spec|__mocks__)\/|\.(test|spec)\.[^.]+$|_test\.go$|_test\.py$/i.test(
    relPath,
  );
}

/**
 * Detects minified bundles (`.min.js`, `.bundle.js`, or high average line length)
 * so symbol/call indexing skips dense generated bundles cleanly.
 */
export function isMinifiedSource(relPath: string, content: string): boolean {
  if (/\.(min|bundle)\.(?:js|mjs|cjs|css)$/i.test(relPath)) return true;
  if (content.length < 2048) return false;
  const ext = extname(relPath).toLowerCase();
  if (ext === ".json" || ext === ".ipynb" || ext === ".md" || ext === ".mdx") {
    return false;
  }
  const sample = content.slice(0, 16_384);
  const lines = sample.split(/\r?\n/);
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return false;
  const avgLen = sample.length / nonEmpty.length;
  const maxLen = Math.max(...nonEmpty.map((l) => l.length));
  return avgLen > 380 || (nonEmpty.length <= 4 && maxLen > 1200);
}

/**
 * Extracts executable code cells from a Jupyter `.ipynb` JSON document so Python
 * (or target kernel language) symbols, imports, and calls can be indexed normally.
 */
export function extractNotebookSource(content: string): {
  code: string;
  language: string;
} {
  try {
    const parsed = JSON.parse(content) as {
      metadata?: {
        kernelspec?: { language?: string };
        language_info?: { name?: string };
      };
      cells?: { cell_type?: string; source?: string | string[] }[];
    };
    const langRaw = (
      parsed.metadata?.language_info?.name ??
      parsed.metadata?.kernelspec?.language ??
      "python"
    ).toLowerCase();
    const language =
      langRaw === "typescript" || langRaw === "javascript"
        ? langRaw
        : langRaw === "go" || langRaw === "rust"
          ? langRaw
          : "python";
    const commentPrefix = language === "python" ? "#" : "//";
    const blocks: string[] = [];
    let cellIndex = 0;
    for (const cell of parsed.cells ?? []) {
      cellIndex++;
      if (cell.cell_type !== "code") continue;
      const src = Array.isArray(cell.source)
        ? cell.source.join("")
        : typeof cell.source === "string"
          ? cell.source
          : "";
      const cleaned = src
        .split(/\r?\n/)
        .filter((l) => !/^\s*(?:%|!)/.test(l))
        .join("\n");
      if (cleaned.trim()) {
        blocks.push(`${commentPrefix} cell ${cellIndex}\n${cleaned}`);
      }
    }
    return { code: blocks.join("\n\n"), language };
  } catch {
    return { code: "", language: "python" };
  }
}

export function isGeneratedFile(relPath: string, head: string): boolean {
  if (
    /\.(gen|generated|pb|min|bundle|d)\.[^.]+$|(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|bun\.lockb|Cargo\.lock|go\.sum)$/i.test(
      relPath,
    )
  ) {
    return true;
  }
  return /(?:^|\n)\s*(?:\/\/|#|\/\*)\s*(?:code generated|auto-generated|do not edit|generated by)/i.test(
    head.slice(0, 600),
  );
}

export function isDocPath(relPath: string): boolean {
  const ext = extname(relPath).toLowerCase();
  return ext === ".md" || ext === ".mdx" || ext === ".rst" || ext === ".txt";
}

/**
 * Splits camelCase, PascalCase, snake_case, and kebab-case tokens into lowercase terms
 * so identifier equivalence classes (fooBar === foo_bar === FooBar) match seamlessly.
 */
export function splitIdentifierTokens(text: string): string[] {
  const expanded = text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .toLowerCase();
  const out: string[] = [];
  for (const raw of expanded.split(/\s+/)) {
    if (raw.length < 2 || STOP_WORDS.has(raw)) continue;
    out.push(raw);
    const stem = simpleStem(raw);
    if (stem !== raw && stem.length >= 2) out.push(stem);
  }
  return out;
}

function simpleStem(word: string): string {
  if (word.length <= 4) return word;
  if (word.endsWith("ies") && word.length > 5) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ing") && word.length > 6) return word.slice(0, -3);
  if (word.endsWith("ed") && word.length > 5) return word.slice(0, -2);
  if (word.endsWith("es") && word.length > 5) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 4)
    return word.slice(0, -1);
  return word;
}

export function canonicalIdentifierKey(name: string): string {
  return name.replace(/[-_.\s]+/g, "").toLowerCase();
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const EMBED_DIMS = 64;

/**
 * Fast 64-bit SIMD xxHash64 fingerprint via Bun native runtime for file-change detection.
 */
export function fastHash(content: string): string {
  return Bun.hash.xxHash64(content).toString(16);
}

/**
 * Deterministic, zero-download L2-normalized Float32 dense embedding over identifier
 * subwords, stems, bigrams, and character trigrams for fast offline hybrid search.
 */
export function embedText(text: string): Float32Array {
  const vec = new Float32Array(EMBED_DIMS);
  const tokens = splitIdentifierTokens(text).slice(0, 400);
  if (tokens.length === 0) return vec;

  const addFeature = (feature: string, weight: number) => {
    const h1 = fnv1a(feature);
    const h2 = fnv1a(`#${feature}`);
    const idx = h1 & (EMBED_DIMS - 1);
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i] ?? "";
    addFeature(`t:${tok}`, 1.4);
    if (i + 1 < tokens.length) {
      addFeature(`b:${tok}_${tokens[i + 1]}`, 0.9);
    }
    if (tok.length >= 4 && tok.length <= 24) {
      for (let j = 0; j <= tok.length - 3; j += 2) {
        addFeature(`g:${tok.slice(j, j + 3)}`, 0.35);
      }
    }
  }

  // Inject offline concept-equivalence tags so domain synonyms align semantically
  for (const concept of expandConceptTags(tokens)) {
    addFeature(`c:${concept}`, 1.25);
  }

  let normSq = 0;
  for (let i = 0; i < EMBED_DIMS; i++) {
    const v = vec[i] ?? 0;
    normSq += v * v;
  }
  if (normSq === 0) return vec;
  const invNorm = 1 / Math.sqrt(normSq);
  for (let i = 0; i < EMBED_DIMS; i++) {
    vec[i] = (vec[i] ?? 0) * invNorm;
  }
  return vec;
}

/** Zero-copy byte view of a packed Float32 embedding for SQLite BLOB storage. */
export function packVector(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

/** Zero-copy Float32Array view over a SQLite BLOB when 4-byte aligned. */
export function unpackVector(blob: Uint8Array): Float32Array {
  if (blob.byteOffset % 4 === 0 && blob.byteLength === EMBED_DIMS * 4) {
    return new Float32Array(blob.buffer, blob.byteOffset, EMBED_DIMS);
  }
  const aligned = new Uint8Array(blob.byteLength);
  aligned.set(blob);
  return new Float32Array(aligned.buffer, 0, Math.floor(blob.byteLength / 4));
}

/**
 * 4-way unrolled dot product over L2-normalized embeddings (no Math.sqrt overhead).
 */
export function dotNormalized(
  a: Float32Array | readonly number[],
  b: Float32Array | readonly number[],
): number {
  const n = a.length < b.length ? a.length : b.length;
  let sum = 0;
  let i = 0;
  for (; i + 3 < n; i += 4) {
    sum +=
      (a[i] ?? 0) * (b[i] ?? 0) +
      (a[i + 1] ?? 0) * (b[i + 1] ?? 0) +
      (a[i + 2] ?? 0) * (b[i + 2] ?? 0) +
      (a[i + 3] ?? 0) * (b[i + 3] ?? 0);
  }
  for (; i < n; i++) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
}

export const cosineSimilarity = dotNormalized;

function estimateComplexity(body: string): number {
  const branches = body.match(
    /\b(if|else\s+if|for|while|case|catch|\?\?|&&|\|\|)\b|\?[^?:]+:/g,
  );
  return 1 + (branches ? branches.length : 0);
}

// Keywords after which a `/` starts a regular expression rather than a division.
const REGEX_PRECEDING_WORDS = new Set([
  "return",
  "typeof",
  "instanceof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "yield",
  "await",
]);
const C_LIKE = new Set([
  "go",
  "rust",
  "java",
  "kotlin",
  "csharp",
  "php",
  "graphql",
  "protobuf",
]);

/**
 * Blanks comments, string and template literal text, and regex literals with
 * spaces while keeping every offset and newline, so brace matching and symbol
 * or call detection only see code. Template `${...}` expressions stay visible.
 * String and template delimiters are kept; their contents are blanked.
 */
export function maskNonCode(content: string, language: string): string {
  const out = content.split("");
  const n = content.length;
  const blank = (from: number, to: number) => {
    for (let k = Math.max(0, from); k < Math.min(n, to); k++) {
      const c = out[k];
      if (c !== "\n" && c !== "\r") out[k] = " ";
    }
  };
  const lineEnd = (from: number) => {
    const e = content.indexOf("\n", from);
    return e < 0 ? n : e;
  };
  /** Index just past the closing quote of a one-line string starting at i. */
  const quoted = (i: number, q: string, multiline = false) => {
    let j = i + 1;
    while (j < n) {
      const c = content[j];
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === q) return j + 1;
      if (c === "\n" && !multiline) return j;
      j++;
    }
    return n;
  };
  const isIdent = (c: string | undefined) => !!c && /[\w$]/.test(c);

  if (language === "typescript" || language === "javascript") {
    // Each entry is an open `{` (code) or a template `${` (returns to template).
    const stack: ("brace" | "tpl")[] = [];
    let prev = ""; // last significant code token class
    let i = 0;
    const scanTemplate = (from: number): number => {
      // `from` is the first character of template text.
      let j = from;
      while (j < n) {
        const c = content[j];
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "`") {
          blank(from, j);
          prev = "a";
          return j + 1;
        }
        if (c === "$" && content[j + 1] === "{") {
          blank(from, j);
          stack.push("tpl");
          prev = "(";
          return j + 2;
        }
        j++;
      }
      blank(from, n);
      return n;
    };
    while (i < n) {
      const c = content[i] as string;
      const next = content[i + 1];
      if (c === "/" && next === "/") {
        const e = lineEnd(i);
        blank(i, e);
        i = e;
        continue;
      }
      if (c === "/" && next === "*") {
        const close = content.indexOf("*/", i + 2);
        const e = close < 0 ? n : close + 2;
        blank(i, e);
        i = e;
        continue;
      }
      if (c === '"' || c === "'") {
        const e = quoted(i, c);
        blank(i + 1, e - 1);
        prev = "a";
        i = e;
        continue;
      }
      if (c === "`") {
        i = scanTemplate(i + 1);
        continue;
      }
      if (c === "/" && (prev === "" || prev === "(")) {
        // Regex literal: ends at an unescaped `/` outside a character class.
        let j = i + 1;
        let inClass = false;
        let ok = false;
        while (j < n && content[j] !== "\n") {
          const d = content[j];
          if (d === "\\") {
            j += 2;
            continue;
          }
          if (d === "[") inClass = true;
          else if (d === "]") inClass = false;
          else if (d === "/" && !inClass) {
            ok = true;
            break;
          }
          j++;
        }
        if (ok) {
          blank(i + 1, j);
          j++;
          while (j < n && /[a-z]/i.test(content[j] as string)) j++;
          prev = "a";
          i = j;
          continue;
        }
      }
      if (c === "{") {
        stack.push("brace");
        prev = "(";
        i++;
        continue;
      }
      if (c === "}") {
        const top = stack.pop();
        i++;
        if (top === "tpl") i = scanTemplate(i);
        else prev = ")";
        continue;
      }
      if (isIdent(c)) {
        let j = i + 1;
        while (j < n && isIdent(content[j])) j++;
        const word = content.slice(i, j);
        prev = REGEX_PRECEDING_WORDS.has(word) ? "(" : "a";
        i = j;
        continue;
      }
      if (c === ")" || c === "]") prev = ")";
      else if (!/\s/.test(c)) prev = "(";
      i++;
    }
    return out.join("");
  }

  if (language === "python" || language === "ruby" || language === "shell") {
    let i = 0;
    while (i < n) {
      const c = content[i] as string;
      if (c === "#") {
        const e = lineEnd(i);
        blank(i, e);
        i = e;
        continue;
      }
      if (c === '"' || c === "'") {
        const triple =
          language === "python" && content.startsWith(c.repeat(3), i);
        if (triple) {
          const close = content.indexOf(c.repeat(3), i + 3);
          const e = close < 0 ? n : close + 3;
          blank(i + 3, e - 3);
          i = e;
          continue;
        }
        const e = quoted(i, c);
        blank(i + 1, e - 1);
        i = e;
        continue;
      }
      i++;
    }
    return out.join("");
  }

  if (C_LIKE.has(language)) {
    let i = 0;
    while (i < n) {
      const c = content[i] as string;
      const next = content[i + 1];
      if (c === "/" && next === "/") {
        const e = lineEnd(i);
        blank(i, e);
        i = e;
        continue;
      }
      if (c === "#" && (language === "php" || language === "graphql")) {
        const e = lineEnd(i);
        blank(i, e);
        i = e;
        continue;
      }
      if (c === "/" && next === "*") {
        const close = content.indexOf("*/", i + 2);
        const e = close < 0 ? n : close + 2;
        blank(i, e);
        i = e;
        continue;
      }
      if (c === '"' && content.startsWith('"""', i)) {
        const close = content.indexOf('"""', i + 3);
        const e = close < 0 ? n : close + 3;
        blank(i + 3, e - 3);
        i = e;
        continue;
      }
      if (c === '"') {
        // C# verbatim strings (@"...") use "" for a quote and no escapes.
        if (language === "csharp" && content[i - 1] === "@") {
          let j = i + 1;
          while (j < n) {
            if (content[j] === '"' && content[j + 1] === '"') j += 2;
            else if (content[j] === '"') break;
            else j++;
          }
          blank(i + 1, j);
          i = j + 1;
          continue;
        }
        const e = quoted(i, '"', language === "rust");
        blank(i + 1, e - 1);
        i = e;
        continue;
      }
      if (c === "`" && language === "go") {
        const close = content.indexOf("`", i + 1);
        const e = close < 0 ? n : close + 1;
        blank(i + 1, e - 1);
        i = e;
        continue;
      }
      if (c === "'") {
        if (language === "rust") {
          // A char literal, not a lifetime such as 'a or 'static.
          const m = content
            .slice(i, i + 12)
            .match(/^'(?:\\[^']{1,10}|[^'\\])'/);
          if (!m) {
            i++;
            continue;
          }
          blank(i + 1, i + m[0].length - 1);
          i += m[0].length;
          continue;
        }
        const e = quoted(i, "'");
        blank(i + 1, e - 1);
        i = e;
        continue;
      }
      i++;
    }
    return out.join("");
  }
  return content;
}

function findBlockEnd(
  lines: string[],
  startIdx: number,
  language: string,
): number {
  if (language === "python") {
    const baseIndent =
      (lines[startIdx] ?? "").match(/^(\s*)/)?.[1]?.length ?? 0;
    let end = startIdx;
    for (
      let i = startIdx + 1;
      i < Math.min(lines.length, startIdx + 220);
      i++
    ) {
      const line = lines[i] ?? "";
      if (!line.trim()) continue;
      const indent = line.match(/^(\s*)/)?.[1]?.length ?? 0;
      if (indent <= baseIndent && !line.trimStart().startsWith("#")) break;
      end = i;
    }
    return end + 1;
  }

  let depth = 0;
  let seenBrace = false;
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 260); i++) {
    const line = lines[i] ?? "";
    for (const ch of line) {
      if (ch === "{") {
        depth++;
        seenBrace = true;
      } else if (ch === "}") {
        depth--;
        if (seenBrace && depth <= 0) return i + 1;
      }
    }
    if (!seenBrace && line.trimEnd().endsWith(";")) return i + 1;
  }
  return Math.min(lines.length, startIdx + 12);
}

const TRANSPILERS: Record<string, Bun.Transpiler> = {
  ".ts": new Bun.Transpiler({ loader: "ts" }),
  ".mts": new Bun.Transpiler({ loader: "ts" }),
  ".cts": new Bun.Transpiler({ loader: "ts" }),
  ".tsx": new Bun.Transpiler({ loader: "tsx" }),
  ".js": new Bun.Transpiler({ loader: "js" }),
  ".mjs": new Bun.Transpiler({ loader: "js" }),
  ".cjs": new Bun.Transpiler({ loader: "js" }),
  ".jsx": new Bun.Transpiler({ loader: "jsx" }),
};

function extractImports(
  relPath: string,
  content: string,
  lines: string[],
  language: string,
): {
  target: string;
  names: string[];
  aliases?: Record<string, string>;
  line: number;
}[] {
  const out: {
    target: string;
    names: string[];
    aliases?: Record<string, string>;
    line: number;
  }[] = [];
  if (language === "typescript" || language === "javascript") {
    const namedByTarget = new Map<
      string,
      { names: string[]; aliases: Record<string, string>; line: number }
    >();
    // Extract named bindings + aliases (including multiline ES imports) so call edges get AST hints.
    for (const m of content.matchAll(
      /\bimport\s+(?:type\s+)?([\s\S]{1,400}?)\s+from\s+["']([^"']+)["']/g,
    )) {
      const clause = m[1];
      const target = m[2];
      if (!clause || !target) continue;
      const aliases: Record<string, string> = {};
      const names: string[] = [];
      for (const aliasMatch of clause.matchAll(
        /\b([A-Za-z_$][\w$]*|\*)\s+as\s+([A-Za-z_$][\w$]*)\b/g,
      )) {
        const orig = aliasMatch[1];
        const local = aliasMatch[2];
        if (orig && local) {
          aliases[local] = orig;
          names.push(local);
        }
      }
      const cleaned = clause.replace(
        /\b(?:[A-Za-z_$][\w$]*|\*)\s+as\s+[A-Za-z_$][\w$]*\b/g,
        " ",
      );
      for (const part of cleaned.replace(/[{}*]/g, " ").split(/[,\s]+/)) {
        if (/^[A-Za-z_$][\w$]*$/.test(part)) names.push(part);
      }
      const offset = m.index ?? 0;
      let line = 1;
      for (let k = 0; k < offset; k++) {
        if (content.charCodeAt(k) === 10) line++;
      }
      const prev = namedByTarget.get(target);
      if (prev) {
        prev.names = [...new Set([...prev.names, ...names])];
        Object.assign(prev.aliases, aliases);
      } else {
        namedByTarget.set(target, {
          names: [...new Set(names)],
          aliases,
          line,
        });
      }
    }

    // Native Bun.Transpiler Zig parser catches static imports, re-exports, dynamic imports & require().
    const transpiler = TRANSPILERS[extname(relPath).toLowerCase()];
    const seenTargets = new Set<string>();
    if (transpiler) {
      try {
        for (const imp of transpiler.scanImports(content)) {
          if (!imp.path || seenTargets.has(imp.path)) continue;
          seenTargets.add(imp.path);
          const meta = namedByTarget.get(imp.path);
          out.push({
            target: imp.path,
            names: meta?.names ?? [],
            aliases: meta?.aliases,
            line: meta?.line ?? 1,
          });
        }
      } catch {
        // Incomplete/edited file falls back cleanly to namedByTarget below.
      }
    }
    for (const [target, meta] of namedByTarget) {
      if (seenTargets.has(target)) continue;
      out.push({
        target,
        names: meta.names,
        aliases: meta.aliases,
        line: meta.line,
      });
    }
    return out;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (language === "python") {
      const fromM = line.match(/^\s*from\s+([.\w]+)\s+import\s+(.+)/);
      if (fromM?.[1] && fromM[2]) {
        const names = fromM[2]
          .split(",")
          .map((s) => s.trim().split(/\s+as\s+/)[0] ?? "")
          .filter(Boolean);
        out.push({ target: fromM[1], names, line: i + 1 });
      }
    } else if (language === "go") {
      const goM = line.match(/^\s*(?:import\s+)?(?:\w+\s+)?"([^"]+)"/);
      if (goM?.[1] && i < 60)
        out.push({ target: goM[1], names: [], line: i + 1 });
    } else if (language === "rust") {
      const rsM = line.match(/^\s*use\s+([\w:]+)(?:::\{([^}]+)\})?;/);
      if (rsM?.[1]) {
        const names = rsM[2]
          ? rsM[2].split(",").map((s) => s.trim())
          : [rsM[1].split("::").pop() ?? ""];
        out.push({ target: rsM[1], names: names.filter(Boolean), line: i + 1 });
      }
    }
  }
  return out;
}

function joinRoutePrefix(prefix: string, path: string): string {
  if (!prefix) return path;
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  const p = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  const r = path.startsWith("/") ? path : `/${path}`;
  return `${p}${r}`.replace(/\/{2,}/g, "/");
}

function extractContracts(
  relPath: string,
  lines: string[],
  language: string,
  symbols: ExtractedSymbol[],
): ExtractedContract[] {
  const out: ExtractedContract[] = [];
  const seen = new Set<string>();
  const enclosingSymbol = (lineNo: number) =>
    symbols.find((s) => lineNo >= s.startLine && lineNo <= s.endLine)?.id ??
    null;

  const push = (
    kind: ContractKind,
    canonicalId: string,
    role: "provider" | "consumer" | "definition",
    line: number,
    detail: string,
  ) => {
    const key = `${kind}:${canonicalId}:${role}:${relPath}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      id: key,
      kind,
      canonicalId,
      role,
      filePath: relPath,
      line,
      symbolId: enclosingSymbol(line),
      detail: detail.trim().slice(0, 180),
    });
  };

  // Discover file/controller-level router prefixes (FastAPI, NestJS, Spring, Gin, Express)
  let activePrefix = "";
  const routerPrefixes = new Map<string, string>();
  for (const line of lines) {
    const pyRouter = line.match(
      /(\w+)\s*=\s*(?:APIRouter|Blueprint)\([^)]*prefix\s*=\s*["']([^"']+)["']/,
    );
    if (pyRouter?.[1] && pyRouter[2]) {
      routerPrefixes.set(pyRouter[1], pyRouter[2]);
    }
    const goGroup = line.match(/(\w+)\s*:=\s*\w+\.Group\(\s*"([^"]+)"/);
    if (goGroup?.[1] && goGroup[2]) {
      routerPrefixes.set(goGroup[1], goGroup[2]);
    }
    const jsRouter = line.match(
      /(?:const|let|var)\s+(\w+)\s*=\s*(?:\w+\.)?(?:Router|Hono|basePath)\([^)]*(?:prefix\s*:\s*)?["']([^"']+)["']/,
    );
    if (jsRouter?.[1] && jsRouter[2]) {
      routerPrefixes.set(jsRouter[1], jsRouter[2]);
    }
    const mountUse = line.match(
      /\b\w+\.use\(\s*["'](\/[^"']+)["']\s*,\s*(\w+)\s*\)/,
    );
    if (mountUse?.[1] && mountUse[2]) {
      routerPrefixes.set(mountUse[2], mountUse[1]);
    }
    const ctrl = line.match(
      /@(?:RequestMapping|Controller|Route|Path)\(\s*(?:value\s*=\s*)?["']([^"']+)["']/,
    );
    if (ctrl?.[1]) {
      activePrefix = ctrl[1].startsWith("/") ? ctrl[1] : `/${ctrl[1]}`;
    }
  }

  const isWorkflowFile =
    /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(relPath) ||
    relPath.endsWith(".gitlab-ci.yml");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    // HTTP route providers (Express/Fastify/Hono/Gin/Echo + discovered router variables)
    const route = line.match(
      /\b(\w+)\.(get|post|put|patch|delete|options|head|GET|POST|PUT|PATCH|DELETE)\(\s*["'`]([^"'`]+)["'`]/,
    );
    if (
      route?.[1] &&
      route[2] &&
      route[3] &&
      (/^(?:app|router|server|fastify|hono|r|\w+Router|\w+Group)$/.test(
        route[1],
      ) ||
        routerPrefixes.has(route[1]))
    ) {
      const prefix = routerPrefixes.get(route[1]) ?? activePrefix;
      const fullPath = joinRoutePrefix(prefix, route[3]);
      push(
        "http-route",
        `${route[2].toUpperCase()} ${fullPath}`,
        "provider",
        lineNo,
        line,
      );
    }
    // Python FastAPI / Flask decorators
    const pyRoute = line.match(
      /@(\w+)\.(get|post|put|patch|delete|route)\(\s*["']([^"']+)["']/i,
    );
    if (pyRoute?.[1] && pyRoute[2] && pyRoute[3]) {
      const method =
        pyRoute[2].toLowerCase() === "route" ? "GET" : pyRoute[2].toUpperCase();
      const prefix = routerPrefixes.get(pyRoute[1]) ?? activePrefix;
      const fullPath = joinRoutePrefix(prefix, pyRoute[3]);
      push("http-route", `${method} ${fullPath}`, "provider", lineNo, line);
    }
    const goRoute = line.match(/\b(?:HandleFunc|Handle)\(\s*"([^"]+)"/);
    if (goRoute?.[1]) {
      push(
        "http-route",
        `ANY ${joinRoutePrefix(activePrefix, goRoute[1])}`,
        "provider",
        lineNo,
        line,
      );
    }
    const springRoute = line.match(
      /@(Get|Post|Put|Patch|Delete)Mapping\(\s*(?:value\s*=\s*)?["']([^"']+)["']/,
    );
    if (springRoute?.[1] && springRoute[2]) {
      push(
        "http-route",
        `${springRoute[1].toUpperCase()} ${joinRoutePrefix(activePrefix, springRoute[2])}`,
        "provider",
        lineNo,
        line,
      );
    }

    // HTTP route consumers (fetch, axios, ky, got, http.Get/Post)
    const fetchM = line.match(/\bfetch\(\s*["'`](\/[^"'`\s]+)["'`]/);
    if (fetchM?.[1]) {
      const methodM = line.match(
        /method\s*:\s*["'](GET|POST|PUT|PATCH|DELETE)["']/i,
      );
      const method = methodM?.[1]?.toUpperCase() ?? "GET";
      push("http-route", `${method} ${fetchM[1]}`, "consumer", lineNo, line);
    }
    const axiosM = line.match(
      /\b(?:axios|httpClient|apiClient|client)\.(get|post|put|patch|delete)\(\s*["'`](\/[^"'`\s]+)["'`]/i,
    );
    if (axiosM?.[1] && axiosM[2]) {
      push(
        "http-route",
        `${axiosM[1].toUpperCase()} ${axiosM[2]}`,
        "consumer",
        lineNo,
        line,
      );
    }

    // Message broker / event bus topics
    const topicPub = line.match(
      /\b(?:publish|produce|emit|sendToQueue|enqueue)\(\s*["'`]([a-zA-Z0-9._:/-]{2,80})["'`]/,
    );
    if (topicPub?.[1] && !topicPub[1].startsWith("/")) {
      push("topic", `TOPIC:${topicPub[1]}`, "provider", lineNo, line);
    }
    const topicSub = line.match(
      /\b(?:subscribe|consume|onMessage|registerHandler)\(\s*["'`]([a-zA-Z0-9._:/-]{2,80})["'`]/,
    );
    if (topicSub?.[1] && !topicSub[1].startsWith("/")) {
      push("topic", `TOPIC:${topicSub[1]}`, "consumer", lineNo, line);
    }

    // WebSocket endpoints & channels
    const wsClient = line.match(/\bnew\s+WebSocket\(\s*["'`]([^"'`]+)["'`]/);
    if (wsClient?.[1]) {
      push("websocket", `WS:${wsClient[1]}`, "consumer", lineNo, line);
    }
    const wsGateway = line.match(
      /@WebSocketGateway\(\s*["'`]([^"'`]+)["'`]|\b(?:wss?|io)\.on\(\s*["'`]([a-zA-Z0-9._:/-]+)["'`]/,
    );
    if (wsGateway?.[1] || wsGateway?.[2]) {
      const target = wsGateway[1] ?? wsGateway[2] ?? "";
      if (
        target &&
        target !== "connection" &&
        target !== "close" &&
        target !== "error"
      ) {
        push("websocket", `WS:${target}`, "provider", lineNo, line);
      }
    }

    // Environment variables
    const envMatches = [
      ...line.matchAll(
        /\b(?:process\.env|Bun\.env)\.([A-Z][A-Z0-9_]{2,})\b|\b(?:os\.Getenv|os\.environ\.get|std::env::var)\(\s*["']([A-Z][A-Z0-9_]{2,})["']\s*\)/g,
      ),
    ];
    for (const m of envMatches) {
      const name = m[1] || m[2];
      if (name) push("env-var", `ENV:${name}`, "consumer", lineNo, line);
    }

    // Feature flags (LaunchDarkly, Unleash, PostHog, Flagsmith, custom helpers)
    const flagMatches = [
      ...line.matchAll(
        /\b(?:isFeatureEnabled|isFeatureFlagEnabled|getFeatureFlag|featureFlag|useFeatureFlag|useFlag|isEnabled|boolVariation|stringVariation|variation)\(\s*["']([A-Za-z0-9_.:-]{2,64})["']/g,
      ),
    ];
    for (const m of flagMatches) {
      if (m[1]) push("feature-flag", `FLAG:${m[1]}`, "consumer", lineNo, line);
    }
    if (
      /^\.env(?:\.example|\.sample|\.template)?$/i.test(
        relPath.split("/").pop() ?? "",
      )
    ) {
      const envDef = line.match(/^\s*([A-Z][A-Z0-9_]{2,})\s*=/);
      if (envDef?.[1]) {
        push("env-var", `ENV:${envDef[1]}`, "provider", lineNo, line);
      }
    }

    // GraphQL types & operations
    if (language === "graphql") {
      const gql = line.match(/^\s*(?:type|interface|input|enum)\s+([A-Z]\w*)/);
      if (gql?.[1])
        push("graphql", `GQL:${gql[1]}`, "definition", lineNo, line);
    }

    // gRPC service methods
    if (language === "protobuf") {
      const rpc = line.match(/^\s*rpc\s+([A-Z]\w*)\s*\(/);
      if (rpc?.[1]) push("grpc", `GRPC:${rpc[1]}`, "definition", lineNo, line);
    }

    // OpenAPI paths
    if (
      (language === "yaml" || language === "json") &&
      /openapi|swagger/i.test(relPath)
    ) {
      const oaPath = line.match(/^\s*["']?(\/[A-Za-z0-9_/{}-]+)["']?\s*:/);
      if (oaPath?.[1]) {
        push("openapi", `OPENAPI:${oaPath[1]}`, "definition", lineNo, line);
      }
    }

    // Workflows (GitHub Actions / Temporal)
    if (isWorkflowFile) {
      const jobM = line.match(/^ {2}([a-zA-Z0-9_-]+):\s*$/);
      if (
        jobM?.[1] &&
        jobM[1] !== "jobs" &&
        jobM[1] !== "on" &&
        jobM[1] !== "env"
      ) {
        push(
          "workflow",
          `WORKFLOW:${relPath}#${jobM[1]}`,
          "definition",
          lineNo,
          line,
        );
      }
    }
    const temporalM = line.match(
      /\b(?:defineSignal|defineQuery|defineUpdate)\(\s*["'`]([^"'`]+)["'`]/,
    );
    if (temporalM?.[1]) {
      push("workflow", `WORKFLOW:${temporalM[1]}`, "definition", lineNo, line);
    }

    // Dockerfile base images
    if (language === "dockerfile") {
      const fromM = line.match(/^\s*FROM\s+(?:--platform=\S+\s+)?([^\s]+)/i);
      if (fromM?.[1]) {
        push("dockerfile-image", `IMAGE:${fromM[1]}`, "consumer", lineNo, line);
      }
    }

    // SQL / ORM tables
    const table = line.match(
      /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z_][\w]*)[`"']?/i,
    );
    if (table?.[1]) {
      push("orm-table", `TABLE:${table[1]}`, "definition", lineNo, line);
    }

    // Kubernetes resources
    if (language === "yaml") {
      const k8s = line.match(
        /^\s*kind:\s*(Deployment|Service|StatefulSet|CronJob|Ingress|ConfigMap|Secret)\b/,
      );
      if (k8s?.[1]) {
        const nameLine = lines
          .slice(i, Math.min(lines.length, i + 10))
          .find((l) => /^\s*name:\s*[a-z0-9-]+/.test(l));
        const resName =
          nameLine?.match(/^\s*name:\s*([a-z0-9-]+)/)?.[1] ?? relPath;
        push(
          "k8s-resource",
          `K8S:${k8s[1]}/${resName}`,
          "definition",
          lineNo,
          `${k8s[1]} ${resName}`,
        );
      }
    }
  }

  return out;
}

function extractArtifact(
  relPath: string,
  content: string,
  artifactPaths: string[],
): ExtractedArtifact | null {
  if (!isDocPath(relPath)) return null;
  const normalized = relPath.toLowerCase();
  const matchesConfigured = artifactPaths.some(
    (p) => relPath === p || relPath.startsWith(p.replace(/\/\*+$/, "")),
  );
  const isAdr =
    /(^|\/)(adr|adrs|decisions)\//i.test(normalized) ||
    /(^|\/)\d{3,4}-.*\.md$/i.test(normalized);
  const isSpec =
    /(^|\/)(spec|specs|rfc|rfcs|prd|docs\/architecture|docs\/design)/i.test(
      normalized,
    );
  if (
    !isAdr &&
    !isSpec &&
    !matchesConfigured &&
    !normalized.startsWith("docs/")
  ) {
    return null;
  }

  const title =
    content.match(/^#\s+(.+)$/m)?.[1]?.trim() ??
    relPath.split("/").pop() ??
    relPath;

  const linkedPaths = new Set<string>();
  for (const m of content.matchAll(
    /`((?:src|lib|app|packages|cmd|internal|docs|schemas|registry|scripts)\/[A-Za-z0-9_./-]+)`/g,
  )) {
    if (m[1]) linkedPaths.add(m[1]);
  }
  const linkedSymbols = new Set<string>();
  for (const m of content.matchAll(/`([A-Za-z_][A-Za-z0-9_]{2,}(?:\(\))?)`/g)) {
    const raw = m[1]?.replace(/\(\)$/, "");
    if (raw && !raw.includes("/") && !STOP_WORDS.has(raw.toLowerCase())) {
      linkedSymbols.add(raw);
    }
  }

  return {
    id: `artifact:${relPath}`,
    path: relPath,
    kind: isAdr ? "adr" : isSpec ? "spec" : "doc",
    title,
    linkedPaths: [...linkedPaths].slice(0, 40),
    linkedSymbols: [...linkedSymbols].slice(0, 40),
  };
}

function extractReExports(
  relPath: string,
  content: string,
  language: string,
): ExtractedEdge[] {
  if (language !== "typescript" && language !== "javascript") return [];
  const edges: ExtractedEdge[] = [];
  const fileSymbolId = `file:${relPath}`;
  const lineAt = (offset: number) => {
    let line = 1;
    for (let k = 0; k < offset; k++) {
      if (content.charCodeAt(k) === 10) line++;
    }
    return line;
  };
  // export { foo, bar as baz } from "./mod"
  for (const m of content.matchAll(
    /\bexport\s+(?:type\s+)?\{([^}]{1,400})\}\s+from\s+["']([^"']+)["']/g,
  )) {
    const clause = m[1];
    const target = m[2];
    if (!clause || !target) continue;
    const line = lineAt(m.index ?? 0);
    for (const part of clause.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const asM = trimmed.match(
        /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/,
      );
      if (asM?.[1] && asM[2]) {
        edges.push({
          srcId: fileSymbolId,
          dstName: asM[1],
          srcFile: relPath,
          dstHint: target,
          kind: "re_export",
          tier: "ast",
          confidence: 0.94,
          line,
          alias: asM[2],
        });
      } else if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
        edges.push({
          srcId: fileSymbolId,
          dstName: trimmed,
          srcFile: relPath,
          dstHint: target,
          kind: "re_export",
          tier: "ast",
          confidence: 0.94,
          line,
          alias: null,
        });
      }
    }
  }
  // export * [as ns] from "./mod"
  for (const m of content.matchAll(
    /\bexport\s+\*\s+(?:as\s+([A-Za-z_$][\w$]*)\s+)?from\s+["']([^"']+)["']/g,
  )) {
    const alias = m[1] ?? null;
    const target = m[2];
    if (!target) continue;
    edges.push({
      srcId: fileSymbolId,
      dstName: "*",
      srcFile: relPath,
      dstHint: target,
      kind: "re_export",
      tier: "ast",
      confidence: 0.92,
      line: lineAt(m.index ?? 0),
      alias,
    });
  }
  return edges;
}

function extractTypeRelations(
  relPath: string,
  lines: string[],
  language: string,
  symbols: ExtractedSymbol[],
  importedMap: Map<string, string>,
): ExtractedEdge[] {
  const edges: ExtractedEdge[] = [];
  for (const sym of symbols) {
    if (sym.kind !== "class" && sym.kind !== "interface" && sym.kind !== "type")
      continue;
    const header = lines
      .slice(sym.startLine - 1, Math.min(lines.length, sym.startLine + 2))
      .join(" ");
    if (
      language === "typescript" ||
      language === "javascript" ||
      language === "java" ||
      language === "php"
    ) {
      const extM = header.match(/\bextends\s+([A-Za-z_$][\w$.]*)/);
      if (extM?.[1]) {
        const base = extM[1].split(".").pop() ?? extM[1];
        edges.push({
          srcId: sym.id,
          dstName: base,
          srcFile: relPath,
          dstHint: importedMap.get(base) ?? null,
          kind: "extends",
          tier: "ast",
          confidence: 0.92,
          line: sym.startLine,
        });
      }
      const implM = header.match(/\bimplements\s+([^{]+)/);
      if (implM?.[1]) {
        for (const raw of implM[1].split(",")) {
          const iface = raw
            .trim()
            .replace(/<[^>]+>/g, "")
            .split(".")
            .pop();
          if (iface && /^[A-Za-z_$][\w$]*$/.test(iface)) {
            edges.push({
              srcId: sym.id,
              dstName: iface,
              srcFile: relPath,
              dstHint: importedMap.get(iface) ?? null,
              kind: "implements",
              tier: "ast",
              confidence: 0.92,
              line: sym.startLine,
            });
          }
        }
      }
    } else if (language === "python") {
      const pyBase = header.match(/class\s+[A-Za-z_]\w*\s*\(([^)]+)\)/);
      if (pyBase?.[1]) {
        for (const raw of pyBase[1].split(",")) {
          const base = raw.trim().split(".").pop();
          if (base && /^[A-Za-z_]\w*$/.test(base) && base !== "object") {
            edges.push({
              srcId: sym.id,
              dstName: base,
              srcFile: relPath,
              dstHint: importedMap.get(base) ?? null,
              kind: "extends",
              tier: "ast",
              confidence: 0.9,
              line: sym.startLine,
            });
          }
        }
      }
    }
  }
  if (language === "rust") {
    for (let i = 0; i < lines.length; i++) {
      const m = (lines[i] ?? "").match(
        /^\s*impl(?:<[^>]+>)?\s+([A-Za-z_]\w*)(?:<[^>]+>)?\s+for\s+([A-Za-z_]\w*)/,
      );
      if (m?.[1] && m[2]) {
        const target = symbols.find((s) => s.name === m[2]);
        edges.push({
          srcId: target?.id ?? `file:${relPath}`,
          dstName: m[1],
          srcFile: relPath,
          dstHint: importedMap.get(m[1]) ?? null,
          kind: "implements",
          tier: "ast",
          confidence: 0.92,
          line: i + 1,
        });
      }
    }
  }
  return edges;
}

const TAINT_SOURCE_RE =
  /\b(?:req\.(?:body|query|params|headers|cookies)|request\.(?:args|form|json|values|headers|cookies|data)|process\.argv|process\.env|Bun\.env|os\.Getenv|os\.environ|r\.URL\.Query|r\.FormValue|window\.location|document\.cookie|searchParams\.get)\b/;
const TAINT_SINK_RE =
  /\b(?:db\.(?:query|exec|run)|\.execute\(|child_process|\bexecSync?\(|\bspawnSync?\(|\beval\(|new\s+Function\(|innerHTML|outerHTML|dangerouslySetInnerHTML|document\.write|os\.system|subprocess\.(?:run|Popen|call)|sql\.Raw|writeFileSync)\b/;
const UNSAFE_CALL_RE =
  /\b(?:eval\(|new\s+Function\(|unsafe\s*\{|unsafe\.Pointer|\/\/go:linkname|dangerouslySetInnerHTML|rejectUnauthorized\s*:\s*false)\b/;
const CHANNEL_OPEN_RE =
  /\b(?:make\(\s*chan\b|createReadStream\(|createWriteStream\(|new\s+ReadableStream\(|new\s+WebSocket\()/;
const CHANNEL_CLOSE_RE =
  /\b(?:close\(\s*[A-Za-z_]\w*\s*\)|\.close\(\)|\.destroy\(\)|\.end\(\))/;

/**
 * Lightweight intraprocedural & cross-function Code Property Graph (CPG-lite)
 * dataflow, taint source/sink, and concurrency-safety fact extraction.
 */
function extractDataflow(
  relPath: string,
  rawLines: string[],
  mlines: string[],
  language: string,
  symbols: ExtractedSymbol[],
): ExtractedDataflow[] {
  const out: ExtractedDataflow[] = [];
  if (symbols.length === 0) return out;

  // Detect module-level mutable variables for shared-state race detection
  const moduleMutables = new Set<string>();
  const symRanges = symbols.map((s) => [s.startLine, s.endLine] as const);
  for (let i = 0; i < mlines.length; i++) {
    const ln = i + 1;
    if (symRanges.some(([s, e]) => ln >= s && ln <= e)) continue;
    const line = mlines[i] ?? "";
    const mutM = line.match(
      /^\s*(?:export\s+)?(?:let|var)\s+([A-Za-z_$][\w$]*)\b/,
    );
    if (mutM?.[1]) moduleMutables.add(mutM[1]);
  }

  for (const sym of symbols) {
    if (sym.kind !== "function" && sym.kind !== "method") continue;
    const isConcurrent =
      /\b(?:async|go\s+func|tokio::spawn|thread::spawn|Promise\.all)\b/.test(
        rawLines.slice(sym.startLine - 1, sym.endLine).join("\n"),
      );
    const localVars = new Set<string>();
    // Capture parameter names on the declaration header
    const header = rawLines[sym.startLine - 1] ?? "";
    const paramList = header.match(/\(([^)]{0,240})\)/)?.[1] ?? "";
    for (const p of paramList.split(",")) {
      const pname = p
        .trim()
        .replace(/^\.{3}/, "")
        .split(/[:=\s]/)[0];
      if (pname && /^[A-Za-z_$][\w$]{1,}$/.test(pname)) {
        localVars.add(pname);
      }
    }

    for (
      let ln = sym.startLine;
      ln <= Math.min(sym.endLine, rawLines.length);
      ln++
    ) {
      const raw = rawLines[ln - 1] ?? "";
      const masked = mlines[ln - 1] ?? "";
      if (!masked.trim()) continue;

      // Variable assignments: `const x = rhs` / `x := rhs` / `x = rhs`
      const assignM = masked.match(
        /^\s*(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s*(?::[^=]+)?(?::=|=)\s*(.+)$/,
      );
      if (assignM?.[1] && assignM[2] && !masked.includes("==")) {
        const lhs = assignM[1];
        const rhs = assignM[2];
        localVars.add(lhs);
        if (TAINT_SOURCE_RE.test(raw)) {
          out.push({
            srcId: sym.id,
            srcVar: raw.match(TAINT_SOURCE_RE)?.[0] ?? "input",
            dstVar: lhs,
            dstSymbol: null,
            filePath: relPath,
            kind: "taint_source",
            line: ln,
          });
        } else {
          for (const v of localVars) {
            if (v !== lhs && new RegExp(`\\b${v}\\b`).test(rhs)) {
              out.push({
                srcId: sym.id,
                srcVar: v,
                dstVar: lhs,
                dstSymbol: null,
                filePath: relPath,
                kind: "var_assign",
                line: ln,
              });
              break;
            }
          }
        }
        // Shared module-level variable mutation inside async/concurrent symbol
        if (
          isConcurrent &&
          moduleMutables.has(lhs) &&
          !/^\s*(?:const|let|var)\b/.test(masked)
        ) {
          out.push({
            srcId: sym.id,
            srcVar: lhs,
            dstVar: lhs,
            dstSymbol: null,
            filePath: relPath,
            kind: "shared_write",
            line: ln,
          });
        }
      } else if (TAINT_SOURCE_RE.test(raw)) {
        const srcExpr = raw.match(TAINT_SOURCE_RE)?.[0] ?? "input";
        out.push({
          srcId: sym.id,
          srcVar: srcExpr,
          dstVar: srcExpr,
          dstSymbol: null,
          filePath: relPath,
          kind: "taint_source",
          line: ln,
        });
      }

      // Taint sinks
      if (TAINT_SINK_RE.test(raw)) {
        const sinkExpr = raw.match(TAINT_SINK_RE)?.[0] ?? "sink";
        let matchedVar = "";
        for (const v of localVars) {
          if (new RegExp(`\\b${v}\\b`).test(masked)) {
            matchedVar = v;
            break;
          }
        }
        out.push({
          srcId: sym.id,
          srcVar: matchedVar || sinkExpr,
          dstVar: sinkExpr,
          dstSymbol: null,
          filePath: relPath,
          kind: "taint_sink",
          line: ln,
        });
      }

      // Return flows
      const retM = masked.match(/\breturn\s+([A-Za-z_$][\w$]*)\b/);
      if (retM?.[1] && localVars.has(retM[1])) {
        out.push({
          srcId: sym.id,
          srcVar: retM[1],
          dstVar: "$return",
          dstSymbol: null,
          filePath: relPath,
          kind: "return_flow",
          line: ln,
        });
      }

      // Param pass to called symbols
      for (const callM of masked.matchAll(
        /(?<![\w$])([A-Za-z_$][\w$]{1,})\s*\(([^()]{1,160})\)/g,
      )) {
        const callee = callM[1];
        const argsStr = callM[2];
        if (
          !callee ||
          !argsStr ||
          callee === sym.name ||
          CALL_IGNORE.has(callee)
        )
          continue;
        for (const argRaw of argsStr.split(",")) {
          const argName = argRaw.trim().match(/^([A-Za-z_$][\w$]*)/)?.[1];
          if (argName && localVars.has(argName)) {
            out.push({
              srcId: sym.id,
              srcVar: argName,
              dstVar: argName,
              dstSymbol: callee,
              filePath: relPath,
              kind: "param_pass",
              line: ln,
            });
          }
        }
      }

      // Concurrency/resource & unsafe signals
      if (CHANNEL_OPEN_RE.test(raw)) {
        const chVar = assignM?.[1] ?? "channel";
        out.push({
          srcId: sym.id,
          srcVar: chVar,
          dstVar: chVar,
          dstSymbol: null,
          filePath: relPath,
          kind: "channel_open",
          line: ln,
        });
      }
      if (CHANNEL_CLOSE_RE.test(raw)) {
        const closeM = raw.match(
          /close\(\s*([A-Za-z_]\w*)\s*\)|([A-Za-z_]\w*)\.(?:close|destroy|end)\(\)/,
        );
        const chVar = closeM?.[1] ?? closeM?.[2] ?? "channel";
        out.push({
          srcId: sym.id,
          srcVar: chVar,
          dstVar: chVar,
          dstSymbol: null,
          filePath: relPath,
          kind: "channel_close",
          line: ln,
        });
      }
      if (UNSAFE_CALL_RE.test(raw)) {
        out.push({
          srcId: sym.id,
          srcVar: raw.match(UNSAFE_CALL_RE)?.[0] ?? "unsafe",
          dstVar: language,
          dstSymbol: null,
          filePath: relPath,
          kind: "unsafe_call",
          line: ln,
        });
      }
    }
  }

  return out.slice(0, 400);
}

export function extractFile(
  relPath: string,
  rawContent: string,
  artifactPaths: string[] = [],
): FileExtraction {
  const rawLanguage = detectLanguage(relPath);
  const isNotebook = rawLanguage === "notebook";
  const nb = isNotebook ? extractNotebookSource(rawContent) : null;
  const language = nb ? nb.language : rawLanguage;
  const content = nb ? nb.code : rawContent;

  const isTest = isTestPath(relPath);
  const isMinified = !isNotebook && isMinifiedSource(relPath, content);
  const isGenerated = isMinified || isGeneratedFile(relPath, content);
  const isDoc = isDocPath(relPath);
  const lines = content.split(/\r?\n/);
  const imports = isGenerated
    ? []
    : extractImports(relPath, content, lines, language);
  const fileVector = embedText(`${relPath} ${content.slice(0, 1200)}`);
  const symbols: ExtractedSymbol[] = [];
  const edges: ExtractedEdge[] = [];
  let dataflow: ExtractedDataflow[] = [];

  const fileSymbolId = `file:${relPath}`;

  // Record explicit imports as AST-tier edges from file
  for (const imp of imports) {
    edges.push({
      srcId: fileSymbolId,
      dstName: imp.names[0] ?? imp.target,
      srcFile: relPath,
      dstHint: imp.target,
      kind: "import",
      tier: "ast",
      confidence: 0.92,
      line: imp.line,
    });
  }
  if (!isGenerated) {
    edges.push(...extractReExports(relPath, content, language));
  }

  const ID = String.raw`[A-Za-z_$][\w$]*`;
  // Declarations are matched against comment- and string-masked text starting
  // at each line, so a match may span lines (multi-line parameter lists).
  const declPatterns: {
    re: RegExp;
    kind: ExtractedSymbol["kind"];
    langs?: string[];
  }[] = [
    {
      re: new RegExp(
        String.raw`^[ \t]*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(?<name>${ID})\s*[<(]`,
      ),
      kind: "function",
      langs: ["typescript", "javascript"],
    },
    {
      re: new RegExp(
        String.raw`^[ \t]*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+(?<name>${ID})`,
      ),
      kind: "class",
      langs: ["typescript", "javascript"],
    },
    {
      re: /^[ \t]*(?:(?:public|private|protected|internal|static|final|abstract|sealed|partial|open|data|export)\s+)*class\s+(?<name>[A-Za-z_$][\w$]*)/,
      kind: "class",
      langs: ["java", "kotlin", "csharp", "php"],
    },
    {
      re: new RegExp(
        String.raw`^[ \t]*(?:export\s+)?(?:declare\s+)?interface\s+(?<name>${ID})`,
      ),
      kind: "interface",
      langs: ["typescript"],
    },
    {
      re: /^[ \t]*(?:(?:public|private|protected|internal)\s+)*interface\s+(?<name>[A-Za-z_][\w]*)/,
      kind: "interface",
      langs: ["java", "csharp"],
    },
    {
      re: new RegExp(
        String.raw`^[ \t]*(?:export\s+)?(?:declare\s+)?type\s+(?<name>${ID})\s*(?:<[^>]+>)?\s*=`,
      ),
      kind: "type",
      langs: ["typescript"],
    },
    {
      // const f = async <T,>(a: T): Promise<T> => …, and untyped forms.
      re: new RegExp(
        String.raw`^[ \t]*(?:export\s+)?(?:const|let|var)\s+(?<name>${ID})\s*(?::[^=;]+)?=\s*(?:async\s+)?(?:<[^>()]*>\s*)?(?:\([^)]*\)|${ID})\s*(?::\s*[^=;{]+?)?\s*=>`,
      ),
      kind: "function",
      langs: ["typescript", "javascript"],
    },
    {
      re: new RegExp(
        String.raw`^[ \t]*(?:export\s+)?(?:const|let|var)\s+(?<name>${ID})\s*(?::[^=;]+)?=\s*(?:async\s+)?function\b`,
      ),
      kind: "function",
      langs: ["typescript", "javascript"],
    },
    {
      re: /^[ \t]*(?:async[ \t]+)?def[ \t]+(?<name>[A-Za-z_][\w]*)\s*\(/,
      kind: "function",
      langs: ["python"],
    },
    {
      re: /^[ \t]*def[ \t]+(?:self\.)?(?<name>[A-Za-z_][\w]*[?!]?)/,
      kind: "function",
      langs: ["ruby"],
    },
    {
      re: /^[ \t]*(?:class|module)[ \t]+(?<name>[A-Za-z_][\w]*)/,
      kind: "class",
      langs: ["python", "ruby"],
    },
    {
      re: /^[ \t]*func[ \t]+(?:\([^)]+\)\s*)?(?<name>[A-Za-z_][\w]*)\s*[([]/,
      kind: "function",
      langs: ["go"],
    },
    {
      re: /^[ \t]*type[ \t]+(?<name>[A-Za-z_][\w]*)\s+(?:struct|interface)\b/,
      kind: "type",
      langs: ["go"],
    },
    {
      re: /^[ \t]*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn[ \t]+(?<name>[A-Za-z_][\w]*)/,
      kind: "function",
      langs: ["rust"],
    },
    {
      re: /^[ \t]*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)[ \t]+(?<name>[A-Za-z_][\w]*)/,
      kind: "type",
      langs: ["rust"],
    },
  ];
  // Members declared directly inside a class body (depth 1).
  const memberPatterns: Record<string, RegExp[]> = {
    typescript: [
      new RegExp(
        String.raw`^[ \t]*(?:(?:public|private|protected|static|readonly|async|override|abstract|declare|accessor|get|set)\s+)*\*?\s*(?<name>#?${ID})\s*\??\s*(?:<[^>()]*>)?\s*\(`,
      ),
      new RegExp(
        String.raw`^[ \t]*(?:(?:public|private|protected|static|readonly|override|declare|accessor)\s+)*(?<name>#?${ID})\s*\??\s*(?::[^=;]+)?=\s*(?:async\s+)?(?:<[^>()]*>\s*)?(?:\([^)]*\)|${ID})\s*(?::\s*[^=;{]+?)?\s*=>`,
      ),
    ],
    java: [
      /^[ \t]*(?:(?:public|private|protected|internal|static|final|virtual|override|abstract|async|sealed|synchronized|native|extern|unsafe|new|partial)\s+)*(?:<[^>()]*>\s*)?(?:[\w<>[\],.?]+\s+)?(?<name>[A-Za-z_]\w*)\s*\(/,
    ],
    kotlin: [
      /^[ \t]*(?:(?:public|private|protected|internal|open|override|abstract|suspend|inline|operator|infix)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?(?<name>[A-Za-z_]\w*)\s*\(/,
    ],
    php: [
      /^[ \t]*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?(?<name>[A-Za-z_]\w*)\s*\(/,
    ],
  };
  memberPatterns.javascript = memberPatterns.typescript ?? [];
  memberPatterns.csharp = memberPatterns.java ?? [];
  const NOT_MEMBER = new Set([
    "if",
    "for",
    "while",
    "switch",
    "catch",
    "return",
    "function",
    "new",
    "throw",
    "await",
    "typeof",
    "super",
    "this",
    "else",
    "do",
    "try",
    "synchronized",
    "using",
    "lock",
    "foreach",
  ]);

  const seenSymIds = new Set<string>();
  if (!isDoc && !isGenerated) {
    const masked = maskNonCode(content, language);
    const mlines = masked.split(/\r?\n/);
    // Offset of each line in `masked` (same offsets as `content`).
    const lineStart: number[] = [];
    for (let pos = 0, k = 0; k < lines.length; k++) {
      lineStart.push(pos);
      const nl = content.indexOf("\n", pos);
      pos = nl < 0 ? content.length : nl + 1;
    }
    const isExportedLine = (line: string, name: string) =>
      /^\s*(export\b|pub\b|public\b)/.test(line) ||
      (language === "go" && /^[A-Z]/.test(name)) ||
      ((language === "python" || language === "ruby") && !name.startsWith("_"));
    const addSymbol = (
      i: number,
      name: string,
      kind: ExtractedSymbol["kind"],
      endLine: number,
      owner?: ExtractedSymbol,
    ) => {
      const startLine = i + 1;
      const id = owner
        ? `${relPath}#${owner.name}.${name}:${startLine}`
        : `${relPath}#${name}:${startLine}`;
      if (seenSymIds.has(id)) return null;
      seenSymIds.add(id);
      const line = lines[i] ?? "";
      const bodyLines = lines.slice(i, endLine);
      const signature = line.trim().slice(0, 180);
      const bodyPreview = bodyLines.slice(0, 14).join("\n").slice(0, 600);
      const embedWindow = buildChunkedPreview(bodyLines, 1000);
      const sym: ExtractedSymbol = {
        id,
        filePath: relPath,
        name,
        canonicalName: canonicalIdentifierKey(name),
        qualifiedName: owner
          ? `${relPath}::${owner.name}.${name}`
          : `${relPath}::${name}`,
        kind,
        startLine,
        endLine,
        signature,
        bodyPreview,
        isTest: isTest || /^(test|it|describe)[A-Z_]/.test(name),
        isExported: owner ? owner.isExported : isExportedLine(line, name),
        complexity: estimateComplexity(mlines.slice(i, endLine).join("\n")),
        vector: embedText(`${relPath} ${name} ${signature} ${embedWindow}`),
      };
      symbols.push(sym);
      return sym;
    };

    for (let i = 0; i < lines.length; i++) {
      if (!(mlines[i] ?? "").trim()) continue;
      const chunk = masked.slice(lineStart[i], (lineStart[i] ?? 0) + 400);
      for (const spec of declPatterns) {
        if (spec.langs && !spec.langs.includes(language)) continue;
        const name = chunk.match(spec.re)?.groups?.name;
        if (!name || CALL_IGNORE.has(name)) continue;
        const endLine = findBlockEnd(mlines, i, language);
        // Python methods: a def nested in a class body.
        let kind = spec.kind;
        let owner: ExtractedSymbol | undefined;
        if (language === "python" && kind === "function") {
          const indent = (lines[i] ?? "").match(/^\s*/)?.[0].length ?? 0;
          owner = [...symbols]
            .reverse()
            .find(
              (s) =>
                s.kind === "class" &&
                s.startLine <= i &&
                s.endLine >= i + 1 &&
                ((lines[s.startLine - 1] ?? "").match(/^\s*/)?.[0].length ??
                  0) < indent,
            );
          if (owner) kind = "method";
        }
        const sym = addSymbol(i, name, kind, endLine, owner);
        if (sym && kind === "class") {
          const members = memberPatterns[language];
          if (members) {
            // Track brace depth through the masked class body; members sit at depth 1.
            let depth = 0;
            for (let ln = i; ln < endLine; ln++) {
              const ml = mlines[ln] ?? "";
              if (depth === 1 && ln > i && ml.trim()) {
                const mchunk = masked.slice(
                  lineStart[ln],
                  (lineStart[ln] ?? 0) + 400,
                );
                for (const re of members) {
                  const mname = mchunk.match(re)?.groups?.name;
                  if (!mname || NOT_MEMBER.has(mname)) continue;
                  addSymbol(
                    ln,
                    mname,
                    "method",
                    findBlockEnd(mlines, ln, language),
                    sym,
                  );
                  break;
                }
              }
              for (const ch of ml) {
                if (ch === "{") depth++;
                else if (ch === "}") depth--;
              }
            }
          }
        }
        break;
      }
    }

    // Build lookup of imported names -> import target (and alias -> original)
    const importedMap = new Map<string, string>();
    const aliasToOrig = new Map<string, string>();
    for (const imp of imports) {
      for (const n of imp.names) importedMap.set(n, imp.target);
      if (imp.aliases) {
        for (const [local, orig] of Object.entries(imp.aliases)) {
          aliasToOrig.set(local, orig);
        }
      }
    }
    const localNames = new Set(symbols.map((s) => s.name));
    edges.push(
      ...extractTypeRelations(relPath, lines, language, symbols, importedMap),
    );
    dataflow = extractDataflow(relPath, lines, mlines, language, symbols);

    // Calls are attributed to the innermost enclosing symbol. On a declaration
    // line only the text after its body opener counts, so a method or function
    // declaration is never read as a call.
    const byLine = new Map<number, ExtractedSymbol>();
    const declLines = new Map<number, ExtractedSymbol>();
    const bySize = [...symbols].sort(
      (a, b) => b.endLine - b.startLine - (a.endLine - a.startLine),
    );
    for (const sym of bySize) {
      for (let ln = sym.startLine; ln <= sym.endLine; ln++) byLine.set(ln, sym);
    }
    for (const sym of symbols) declLines.set(sym.startLine, sym);
    const seenCalls = new Map<string, Set<string>>();
    for (const [ln, owner] of byLine) {
      let text = mlines[ln - 1] ?? "";
      if (declLines.has(ln)) {
        const brace = text.indexOf("{");
        const arrow = text.indexOf("=>");
        const cut = [brace, arrow].filter((x) => x >= 0);
        if (cut.length === 0) continue;
        text = text.slice(Math.min(...cut) + 1);
      }
      let seen = seenCalls.get(owner.id);
      if (!seen) {
        seen = new Set<string>();
        seenCalls.set(owner.id, seen);
      }
      for (const m of text.matchAll(/(?<![\w$])([A-Za-z_$][\w$]{1,})\s*\(/g)) {
        const callee = m[1];
        if (!callee || callee === owner.name || CALL_IGNORE.has(callee))
          continue;
        if (NOT_MEMBER.has(callee) || seen.has(callee)) continue;
        seen.add(callee);

        const importedHint = importedMap.get(callee) ?? null;
        const origName = aliasToOrig.get(callee);
        const resolvedName = origName && origName !== "*" ? origName : callee;
        const isLocal = localNames.has(resolvedName);
        const tier: EdgeTier = importedHint || isLocal ? "ast" : "heuristic";
        const confidence = importedHint ? 0.9 : isLocal ? 0.88 : 0.55;
        edges.push({
          srcId: owner.id,
          dstName: resolvedName,
          srcFile: relPath,
          dstHint: importedHint ?? (isLocal ? relPath : null),
          kind: "call",
          tier,
          confidence,
          line: ln,
          alias: origName ? callee : null,
        });
      }
    }
  }

  const contracts = isGenerated
    ? []
    : extractContracts(relPath, lines, language, symbols);
  const artifact = extractArtifact(relPath, content, artifactPaths);

  return {
    language,
    isTest,
    isGenerated,
    isMinified,
    isDoc,
    lineCount: lines.length,
    fileVector,
    imports,
    symbols,
    edges,
    contracts,
    dataflow,
    artifact,
  };
}
