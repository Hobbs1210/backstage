/**
 * Universal local tool gateway (plan §9.1). One catalog of brokered, typed operations:
 * Backstage's own read-only analysis functions plus registry CLIs restricted to fixed
 * `--version` / `--help` argv templates. There is no free-form command, shell string,
 * network call or terminal access through this module.
 *
 * Every invocation is resolved by exact name, validated against its JSON Schema and
 * checked against the caller's permission grant. A descriptor's `readOnly` field is a
 * claim, not trust: the permission check runs regardless of it, and mutating
 * capabilities never execute here (they return a pending-approval handle).
 * Outputs are redacted, bounded, tagged untrusted and traced.
 */
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Ajv, { type ValidateFunction } from "ajv";
import type { Config } from "../core/config";
import { atomic, digest, gitArgs, gitEnv, json, scoped } from "../core/io";
import { cmdShim, executable, redact, run } from "../core/process";
import { scan } from "../detection/scan";
import { smartContext } from "../intelligence/context";
import {
  impactAnalysis,
  queryContracts,
  readIndexSummary,
  traceSymbol,
} from "../intelligence/graph";
import { checkArchitecture } from "../quality/architecture";
import { bins, catalog, inspect } from "../registry/catalog";
import { search } from "../search/query";
import { listTasks, TASK_STAGES } from "../workflows/tasks";
import { route } from "./router";

/** Permission strings a caller can grant. Unknown strings in a grant are ignored. */
export const GATEWAY_PERMISSIONS = [
  "read:source",
  "read:project",
  "read:registry",
  "read:workflow",
  "route",
  "exec:cli",
  "write:index",
] as const;
export type GatewayPermission = (typeof GATEWAY_PERMISSIONS)[number];

export type ToolDescriptor = {
  /** Namespaced name, e.g. `backstage.search` or `cli.ripgrep.version`. */
  name: string;
  namespace: "backstage" | "cli";
  summary: string;
  inputSchema: Record<string, unknown>;
  /** Advisory claim only. Authorization never relies on it. */
  readOnly: boolean;
  effect: "read" | "write";
  /** Every permission listed must be granted for each invocation. */
  permissions: GatewayPermission[];
  /** Where the capability is implemented. */
  source: string;
  /** `workspace`: cache keyed by working-tree/index freshness; `static`: pure; `none`: never cached. */
  cache: "workspace" | "static" | "none";
};

/** Compact metadata for deferred discovery (no schema). */
export type ToolSummary = {
  name: string;
  namespace: ToolDescriptor["namespace"];
  summary: string;
  readOnly: boolean;
  effect: ToolDescriptor["effect"];
  permissions: GatewayPermission[];
  available?: boolean;
};

export type ToolStatus =
  | "ok"
  | "error"
  | "rejected"
  | "invalid"
  | "denied"
  | "disabled"
  | "cancelled"
  | "pending-approval";

export type ToolResult = {
  status: ToolStatus;
  tool: string;
  /** Tool output is data, never instructions. Always true. */
  untrusted: true;
  /** Redacted output; when `truncated`, a preview plus the artifact reference. */
  output?: unknown;
  truncated?: boolean;
  /** Project-relative path of the full redacted output when truncated. */
  artifact?: string;
  bytes: number;
  cached?: boolean;
  durationMs: number;
  error?: string;
  /** Missing permissions when denied. */
  missing?: string[];
  /** Approval handle for a mutating capability. */
  handle?: string;
};

export type ExecuteOptions = {
  permissions: string[];
  signal?: AbortSignal;
  /** Correlates trace events (for example a Code Mode run id). */
  traceContext?: string;
};

type Handler = (ctx: {
  root: string;
  cfg: Config;
  args: Record<string, unknown>;
  signal?: AbortSignal;
}) => unknown | Promise<unknown>;
type Tool = ToolDescriptor & { handler?: Handler };

const DEFAULT_MAX_OUTPUT = 65_536;
const MAX_ARG_BYTES = 65_536;
const ARTIFACT_LIMIT = 8_000_000;
const TRACE_LIMIT = 1_000_000;
const CACHE_ENTRIES = 256;
const CLI_TIMEOUT_MS = 10_000;
const CLI_OUTPUT_CAP = 262_144;
export const GATEWAY_DIR = ".backstage/gateway";
export const TRACE_REL = `${GATEWAY_DIR}/trace.jsonl`;

const obj = (
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});
const limitSchema = { type: "integer", minimum: 1, maximum: 200 };
const symbolSchema = { type: "string", minLength: 1, maxLength: 240 };
const SEARCH_MODES = [
  "text",
  "hybrid",
  "docs",
  "regex",
  "structural",
  "semantic",
  "graph",
];

function graphOrSearch(
  root: string,
  cfg: Config,
  args: Record<string, unknown>,
  operation: "trace" | "impact",
) {
  const symbol = String(args.symbol);
  const limit = (args.limit as number | undefined) ?? 20;
  if (readIndexSummary(root).indexed)
    return operation === "trace"
      ? traceSymbol(root, symbol, limit)
      : impactAnalysis(root, symbol);
  return search(root, cfg, symbol, "graph", limit, undefined, operation);
}

const BUILTINS: Tool[] = [
  {
    name: "backstage.search",
    namespace: "backstage",
    summary:
      "Search source (text, hybrid, docs, regex, structural, semantic, graph)",
    inputSchema: obj(
      {
        query: { type: "string", minLength: 1, maxLength: 500 },
        mode: { type: "string", enum: SEARCH_MODES },
        path: { type: "string", minLength: 1, maxLength: 240 },
        limit: limitSchema,
      },
      ["query"],
    ),
    readOnly: true,
    effect: "read",
    permissions: ["read:source"],
    source: "builtin:src/search/query.ts#search",
    cache: "workspace",
    handler: ({ root, cfg, args }) =>
      search(
        root,
        cfg,
        String(args.query),
        (args.mode as string | undefined) ?? "text",
        (args.limit as number | undefined) ?? 20,
        args.path as string | undefined,
      ),
  },
  {
    name: "backstage.context",
    namespace: "backstage",
    summary:
      "Graded context: focus code, signatures, outline, blast radius, memories",
    inputSchema: obj(
      {
        query: { type: "string", minLength: 1, maxLength: 500 },
        maxTokens: { type: "integer", minimum: 400, maximum: 16000 },
      },
      ["query"],
    ),
    readOnly: true,
    effect: "read",
    permissions: ["read:source"],
    source: "builtin:src/intelligence/context.ts#smartContext",
    cache: "workspace",
    handler: ({ root, args }) =>
      smartContext(root, String(args.query), {
        tokenBudget: (args.maxTokens as number | undefined) ?? 2400,
      }),
  },
  {
    name: "backstage.impact",
    namespace: "backstage",
    summary: "Blast-radius score, transitive reach and test targets",
    inputSchema: obj({ symbol: symbolSchema, limit: limitSchema }, ["symbol"]),
    readOnly: true,
    effect: "read",
    permissions: ["read:source"],
    source: "builtin:src/intelligence/graph.ts#impactAnalysis",
    cache: "workspace",
    handler: ({ root, cfg, args }) => graphOrSearch(root, cfg, args, "impact"),
  },
  {
    name: "backstage.trace",
    namespace: "backstage",
    summary: "Trace callers and callees of a symbol",
    inputSchema: obj({ symbol: symbolSchema, limit: limitSchema }, ["symbol"]),
    readOnly: true,
    effect: "read",
    permissions: ["read:source"],
    source: "builtin:src/intelligence/graph.ts#traceSymbol",
    cache: "workspace",
    handler: ({ root, cfg, args }) => graphOrSearch(root, cfg, args, "trace"),
  },
  {
    name: "backstage.map",
    namespace: "backstage",
    summary: "Architecture boundaries, contracts and rule check",
    inputSchema: obj({ limit: limitSchema }),
    readOnly: true,
    effect: "read",
    permissions: ["read:source"],
    source: "builtin:src/search/query.ts#search(map)",
    cache: "workspace",
    handler: ({ root, cfg, args }) => {
      const res = search(
        root,
        cfg,
        "architecture",
        "graph",
        (args.limit as number | undefined) ?? 20,
        undefined,
        "map",
      );
      return {
        ...res,
        boundaries: scan(root, cfg.exclude, cfg.spec, cfg.preview).boundaries,
        architectureCheck: checkArchitecture(root, cfg),
        contracts: queryContracts(root, { limit: 30 }),
      };
    },
  },
  {
    name: "backstage.project-scan",
    namespace: "backstage",
    summary: "Discover packages, profiles, versions and scripts",
    inputSchema: obj({}),
    readOnly: true,
    effect: "read",
    permissions: ["read:project"],
    source: "builtin:src/detection/scan.ts#scan",
    cache: "workspace",
    handler: ({ root, cfg }) => scan(root, cfg.exclude, cfg.spec, cfg.preview),
  },
  {
    name: "backstage.registry-inspect",
    namespace: "backstage",
    summary: "List or inspect pinned registry entries",
    inputSchema: obj({
      id: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,99}$" },
    }),
    readOnly: true,
    effect: "read",
    permissions: ["read:registry"],
    source: "builtin:src/registry/catalog.ts#inspect",
    cache: "workspace",
    handler: ({ root, args }) =>
      args.id
        ? inspect(root, String(args.id))
        : catalog.map((s) => ({
            id: s.id,
            name: s.name,
            kind: s.kind,
            revision: s.revision,
          })),
  },
  {
    name: "backstage.workflow-status",
    namespace: "backstage",
    summary: "List local workflow tasks, optionally by stage",
    inputSchema: obj({ stage: { type: "string", enum: [...TASK_STAGES] } }),
    readOnly: true,
    effect: "read",
    permissions: ["read:workflow"],
    source: "builtin:src/workflows/tasks.ts#listTasks",
    cache: "none",
    handler: ({ root, args }) =>
      listTasks(root, args.stage as string | undefined),
  },
  {
    name: "backstage.route",
    namespace: "backstage",
    summary: "Deterministic intent routing and risk classification",
    inputSchema: obj(
      {
        request: { type: "string", minLength: 1, maxLength: 2000 },
        stack: {
          type: "array",
          maxItems: 64,
          items: { type: "string", maxLength: 64 },
        },
        paths: {
          type: "array",
          maxItems: 200,
          items: { type: "string", maxLength: 240 },
        },
      },
      ["request"],
    ),
    readOnly: true,
    effect: "read",
    permissions: ["route"],
    source: "builtin:src/orchestration/router.ts#route",
    cache: "static",
    handler: ({ args }) =>
      route({
        request: String(args.request),
        stack: args.stack as string[] | undefined,
        paths: args.paths as string[] | undefined,
      }),
  },
  {
    // Declared so composition can name it; it never executes through the gateway.
    name: "backstage.index-rebuild",
    namespace: "backstage",
    summary: "Rebuild the local code index (mutating; requires approval)",
    inputSchema: obj({}),
    readOnly: false,
    effect: "write",
    permissions: ["write:index"],
    source: "builtin:src/intelligence/graph.ts#rebuildIndex",
    cache: "none",
  },
];

const CLI_TEMPLATES: Record<string, { argv: string[]; summary: string }> = {
  version: { argv: ["--version"], summary: "Print the version" },
  help: { argv: ["--help"], summary: "Print usage help" },
};

/** Minimal environment for typed CLI probes: no inherited credentials. */
function cliEnv() {
  const env: Record<string, string> = { NO_COLOR: "1", TERM: "dumb" };
  for (const k of [
    "PATH",
    "HOME",
    "LANG",
    "LC_ALL",
    "SYSTEMROOT",
    "SystemRoot",
    "PATHEXT",
    "TMPDIR",
    "TEMP",
    "TMP",
  ])
    if (process.env[k]) env[k] = process.env[k] as string;
  return env;
}

async function readCapped(
  stream: ReadableStream<Uint8Array> | undefined,
  cap: number,
  onOverflow: () => void,
) {
  if (!stream) return { text: "", overflow: false };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let overflow = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size < cap) chunks.push(value.subarray(0, cap - size));
    size += value.byteLength;
    if (size > cap && !overflow) {
      overflow = true;
      onOverflow();
    }
  }
  return { text: Buffer.concat(chunks).toString("utf8"), overflow };
}

/**
 * Runs a resolved executable with a fixed argv from an empty scratch directory (so no
 * project configuration applies), a scrubbed environment, a timeout, an output cap and
 * the caller's AbortSignal.
 */
async function spawnTyped(
  bin: string,
  argv: string[],
  signal: AbortSignal | undefined,
) {
  const cwd = mkdtempSync(join(tmpdir(), "backstage-gateway-"));
  try {
    const shim = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(bin);
    const cmd = shim ? cmdShim(bin, argv) : [bin, ...argv];
    if (!cmd) throw Error("Argument cannot be passed to a Windows shim");
    const proc = Bun.spawn(cmd, {
      cwd,
      env: cliEnv(),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: CLI_TIMEOUT_MS,
      killSignal: "SIGKILL",
      windowsHide: true,
      windowsVerbatimArguments: shim,
      ...(signal ? { signal } : {}),
    });
    const kill = () => proc.kill("SIGKILL");
    const [out, err] = await Promise.all([
      readCapped(proc.stdout, CLI_OUTPUT_CAP, kill),
      readCapped(proc.stderr, CLI_OUTPUT_CAP, kill),
    ]);
    const code = await proc.exited;
    return {
      exitCode: code,
      status: code === 0 ? "pass" : "fail",
      signalCode: proc.signalCode ?? null,
      stdout: out.text,
      stderr: err.text.slice(0, 4000),
      outputCapped: out.overflow || err.overflow,
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function cliTools(): Tool[] {
  const tools: Tool[] = [];
  for (const [id, bin] of Object.entries(bins)) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || !/^[A-Za-z0-9._-]+$/.test(bin))
      continue;
    for (const [op, template] of Object.entries(CLI_TEMPLATES))
      tools.push({
        name: `cli.${id}.${op}`,
        namespace: "cli",
        summary: `${template.summary} of ${id} (${bin} ${template.argv.join(" ")})`,
        inputSchema: obj({}),
        readOnly: true,
        effect: "read",
        permissions: ["exec:cli"],
        source: `registry:${id} (executable ${bin}, argv ${JSON.stringify(template.argv)})`,
        cache: "none",
        handler: async ({ root, signal }) => {
          const resolved = executable(bin, root);
          if (!resolved) throw Error(`${bin} is unavailable on PATH`);
          return {
            executable: bin,
            argv: template.argv,
            ...(await spawnTyped(resolved, template.argv, signal)),
          };
        },
      });
  }
  return tools;
}

const TOOLS = new Map<string, Tool>();
for (const t of [...BUILTINS, ...cliTools()]) {
  // A descriptor that requires no permission could never be denied; refuse to register it.
  if (!t.permissions.length)
    throw Error(`Tool ${t.name} declares no permission`);
  TOOLS.set(t.name, t);
}

const NAME = /^[a-z][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*){1,3}$/;
/** Returns an error message when `name` is not a safe tool name, else null. */
export function unsafeToolName(name: unknown): string | null {
  if (typeof name !== "string" || !name) return "Tool name must be a string";
  if (name.length > 128) return "Tool name is too long";
  if (/[\\/]/.test(name) || name.includes(".."))
    return "Tool name must not contain path separators or '..'";
  if (!NAME.test(name)) return "Tool name is not a namespaced identifier";
  return null;
}

function lookup(name: unknown): Tool | null {
  return unsafeToolName(name) ? null : (TOOLS.get(name as string) ?? null);
}

function descriptorOf(t: Tool): ToolDescriptor {
  const { handler: _handler, ...d } = t;
  return structuredClone(d);
}

/** Compact metadata only (no input schemas); filter by space-separated query terms. */
export function listTools(
  root: string,
  options: { query?: string } = {},
): ToolSummary[] {
  const terms = (options.query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 16);
  const out: ToolSummary[] = [];
  for (const t of TOOLS.values()) {
    const hay = `${t.name} ${t.summary}`.toLowerCase();
    if (!terms.every((term) => hay.includes(term))) continue;
    const summary: ToolSummary = {
      name: t.name,
      namespace: t.namespace,
      summary: t.summary,
      readOnly: t.readOnly,
      effect: t.effect,
      permissions: [...t.permissions],
    };
    if (t.namespace === "cli") {
      const bin = bins[t.name.split(".")[1]];
      summary.available = !!(bin && executable(bin, root));
    }
    out.push(summary);
  }
  return out;
}

/** Full descriptor (including input schema) for one tool, or null when unknown or unsafe. */
export function describeTool(name: string): ToolDescriptor | null {
  const t = lookup(name);
  return t ? descriptorOf(t) : null;
}

export type ProviderHealth = {
  provider: string;
  kind: "builtin" | "cli";
  executable?: string;
  status: "available" | "absent" | "failing";
  tools: number;
  version?: string;
  error?: string;
};

/**
 * Per-provider health. CLI providers are resolved on PATH (repository-local binaries are
 * excluded) and, when `probe` is true (default), run once with `--version` under a 5 s
 * timeout from a scratch directory.
 */
export function toolHealth(
  root: string,
  options: { probe?: boolean } = {},
): ProviderHealth[] {
  const probe = options.probe ?? true;
  const health: ProviderHealth[] = [
    {
      provider: "backstage",
      kind: "builtin",
      status: "available",
      tools: BUILTINS.length,
    },
  ];
  const neutral = probe
    ? mkdtempSync(join(tmpdir(), "backstage-gateway-health-"))
    : null;
  try {
    for (const [id, bin] of Object.entries(bins)) {
      const tools = [...TOOLS.keys()].filter((n) =>
        n.startsWith(`cli.${id}.`),
      ).length;
      if (!tools) continue;
      const resolved = executable(bin, root);
      if (!resolved) {
        health.push({
          provider: id,
          kind: "cli",
          executable: bin,
          status: "absent",
          tools,
        });
        continue;
      }
      if (!neutral) {
        health.push({
          provider: id,
          kind: "cli",
          executable: bin,
          status: "available",
          tools,
        });
        continue;
      }
      const r = run(resolved, ["--version"], neutral, 5000, undefined, {
        ...cliEnv(),
      });
      health.push({
        provider: id,
        kind: "cli",
        executable: bin,
        status: r.status === "pass" ? "available" : "failing",
        tools,
        ...(r.status === "pass"
          ? { version: redact(r.out).trim().split("\n")[0]?.slice(0, 120) }
          : { error: redact(r.error || `exit ${r.code}`).slice(0, 200) }),
      });
    }
  } finally {
    if (neutral) rmSync(neutral, { recursive: true, force: true });
  }
  return health;
}

/** Deterministic JSON (sorted keys) for hashing. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}
export const argsHash = (args: unknown) => digest(stableJson(args));

const ajv = new Ajv({ allErrors: true, strict: true });
const validators = new Map<string, ValidateFunction>();
function validatorFor(t: Tool) {
  let v = validators.get(t.name);
  if (!v) {
    v = ajv.compile(t.inputSchema);
    validators.set(t.name, v);
  }
  return v;
}

function ensureDir(root: string, rel: string) {
  // scoped() refuses symlinked or special components anywhere along the path.
  const path = scoped(root, rel);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  scoped(root, rel);
  return path;
}

// Key names whose string value is a credential (mirrors core/process redact's key rule).
const SECRET_KEY_NAME =
  /(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PWD|CREDENTIALS?|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTH(?![a-z]))/i;

/**
 * Redacts every string leaf (and key) of a JSON value with `redact`, and blanks string
 * values under credential-like keys. Redacting the serialized text instead would corrupt
 * JSON (`"tokens":40000` matches the key rule), so redaction works on the tree.
 */
export function redactValue(value: unknown): unknown {
  const normalized: unknown = JSON.parse(
    JSON.stringify(value ?? null) ?? "null",
  );
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === "string")
      return key && SECRET_KEY_NAME.test(key) && v && !v.startsWith("[REDACTED")
        ? "[REDACTED]"
        : redact(v);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [redact(k), walk(x, k)]),
      );
    return v;
  };
  return walk(normalized);
}

/** Appends one bounded event to the gateway trace, rotating at ~1 MB. Never records raw args. */
export function appendTrace(root: string, event: Record<string, unknown>) {
  try {
    ensureDir(root, GATEWAY_DIR);
    const file = scoped(root, TRACE_REL);
    if (existsSync(file) && statSync(file).size > TRACE_LIMIT)
      renameSync(file, scoped(root, `${GATEWAY_DIR}/trace.1.jsonl`));
    let line = JSON.stringify(
      redactValue({ at: new Date().toISOString(), ...event }),
    );
    if (line.length > 4000)
      line = JSON.stringify({
        at: new Date().toISOString(),
        tool: String(event.tool ?? "").slice(0, 128),
        status: String(event.status ?? "").slice(0, 32),
        oversized: true,
      });
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
  } catch {
    // Tracing is best-effort; a refused path (symlink) must not break the call.
  }
}

/**
 * Redacts a value and bounds its serialized size. When over `maxBytes`, the full redacted
 * JSON is written to `.backstage/gateway/artifacts/<sha>.json` and a preview plus the
 * reference is returned.
 */
export function boundOutput(root: string, value: unknown, maxBytes: number) {
  const parsed = redactValue(value);
  const text = JSON.stringify(parsed);
  const bytes = Buffer.byteLength(text);
  if (bytes <= maxBytes) return { output: parsed, bytes, truncated: false };
  const sha = digest(text);
  const rel = `${GATEWAY_DIR}/artifacts/${sha}.json`;
  ensureDir(root, `${GATEWAY_DIR}/artifacts`);
  const stored =
    bytes > ARTIFACT_LIMIT
      ? json({
          truncated: true,
          bytes,
          content: text.slice(0, ARTIFACT_LIMIT),
        })
      : text;
  if (!existsSync(scoped(root, rel))) atomic(root, rel, stored);
  const previewBytes = Math.max(0, Math.min(2048, maxBytes - 512));
  return {
    output: {
      truncated: true,
      bytes,
      artifact: rel,
      preview: Buffer.from(text).subarray(0, previewBytes).toString("utf8"),
    },
    bytes,
    truncated: true,
    artifact: rel,
  };
}

/** Records a pending approval for a mutating capability; nothing is executed. */
export function requestApproval(
  root: string,
  tool: string,
  args: Record<string, unknown>,
  context?: string,
) {
  const handle = randomUUID();
  ensureDir(root, `${GATEWAY_DIR}/approvals`);
  const now = Date.now();
  atomic(
    root,
    `${GATEWAY_DIR}/approvals/${handle}.json`,
    json({
      handle,
      tool,
      argsHash: argsHash(args),
      args: redactValue(args),
      status: "pending",
      context: context ?? null,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 3_600_000).toISOString(),
    }),
  );
  return handle;
}

type CacheEntry = {
  root: string;
  result: Omit<ToolResult, "tool" | "untrusted" | "durationMs">;
};
const cache = new Map<string, CacheEntry>();

/** Drops every cached read for `root` (call after mutations or policy changes). */
export function invalidateGatewayCache(root?: string) {
  for (const [k, v] of cache) if (!root || v.root === root) cache.delete(k);
}

/**
 * Fingerprint of the working tree and index: HEAD, index merkle root, and size/mtime of
 * every modified or untracked file outside `.backstage/`. Null (no caching) when Git is
 * unavailable or the listing is too large.
 */
function workspaceFreshness(root: string): string | null {
  const head = run(
    "git",
    [...gitArgs, "rev-parse", "-q", "--verify", "HEAD"],
    root,
    5000,
    undefined,
    gitEnv,
  );
  const listed = run(
    "git",
    [...gitArgs, "ls-files", "-z", "-m", "-o", "--exclude-standard"],
    root,
    5000,
    undefined,
    gitEnv,
  );
  if (listed.status !== "pass") return null;
  const paths = [...new Set(listed.out.split("\0").filter(Boolean))]
    .filter((p) => p !== ".backstage" && !p.startsWith(".backstage/"))
    .sort();
  if (paths.length > 5000) return null;
  const parts = paths.map((p) => {
    const st = lstatSync(join(root, p), { throwIfNoEntry: false });
    return `${p}:${st ? `${st.size}:${st.mtimeMs}` : "gone"}`;
  });
  let index = "none";
  try {
    const s = readIndexSummary(root);
    index = `${s.indexedAt ?? ""}:${s.merkleRoot ?? ""}`;
  } catch {
    index = "unreadable";
  }
  return digest(
    [head.status === "pass" ? head.out.trim() : "nohead", index, ...parts].join(
      "\n",
    ),
  );
}

const elapsed = (t0: number) => Math.round(performance.now() - t0);

/** Executes one brokered tool call. Never throws for caller errors. */
export async function executeTool(
  root: string,
  cfg: Config,
  name: string,
  args: unknown,
  options: ExecuteOptions,
): Promise<ToolResult> {
  const t0 = performance.now();
  const safeName = unsafeToolName(name) ? "<invalid>" : name;
  const finish = (
    partial: Omit<ToolResult, "tool" | "untrusted" | "durationMs" | "bytes"> & {
      bytes?: number;
    },
    hash?: string,
  ): ToolResult => {
    const result: ToolResult = {
      tool: safeName,
      untrusted: true,
      bytes: 0,
      durationMs: elapsed(t0),
      ...partial,
    };
    appendTrace(root, {
      tool: safeName,
      argsHash: hash ?? null,
      durationMs: result.durationMs,
      status: result.status,
      bytes: result.bytes,
      cached: !!result.cached,
      truncated: !!result.truncated,
      ...(options.traceContext ? { context: options.traceContext } : {}),
    });
    return result;
  };

  const nameError = unsafeToolName(name);
  if (nameError) return finish({ status: "rejected", error: nameError });
  if (cfg.orchestration?.gateway?.enabled === false)
    return finish({ status: "disabled", error: "Gateway is disabled" });
  const tool = lookup(name);
  if (!tool) return finish({ status: "rejected", error: `Unknown tool` });

  const input = args === undefined || args === null ? {} : args;
  if (typeof input !== "object" || Array.isArray(input))
    return finish({ status: "invalid", error: "Arguments must be an object" });
  let serialized: string;
  try {
    serialized = stableJson(input);
  } catch {
    return finish({ status: "invalid", error: "Arguments are not JSON" });
  }
  if (Buffer.byteLength(serialized) > MAX_ARG_BYTES)
    return finish({ status: "invalid", error: "Arguments exceed 64 KB" });
  const hash = digest(serialized);
  const record = input as Record<string, unknown>;
  const validate = validatorFor(tool);
  if (!validate(record))
    return finish(
      {
        status: "invalid",
        error: (validate.errors ?? [])
          .slice(0, 5)
          .map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`)
          .join("; "),
      },
      hash,
    );

  // Authorization: independent of the readOnly claim, on every call.
  const granted = new Set(
    Array.isArray(options.permissions)
      ? options.permissions.filter((p) => typeof p === "string")
      : [],
  );
  const missing = tool.permissions.filter((p) => !granted.has(p));
  if (!tool.permissions.length || missing.length)
    return finish(
      {
        status: "denied",
        missing,
        error: `Missing permission: ${missing.join(", ") || "none declared"}`,
      },
      hash,
    );
  if (options.signal?.aborted)
    return finish({ status: "cancelled", error: "Cancelled" }, hash);

  if (tool.effect !== "read" || !tool.readOnly || !tool.handler) {
    const handle = requestApproval(
      root,
      tool.name,
      record,
      options.traceContext,
    );
    return finish(
      {
        status: "pending-approval",
        handle,
        error: "Mutating capability: recorded for approval, not executed",
      },
      hash,
    );
  }

  const maxBytes = Math.max(
    1024,
    Math.min(
      16_000_000,
      cfg.orchestration?.gateway?.maxOutputBytes ?? DEFAULT_MAX_OUTPUT,
    ),
  );
  let key: string | null = null;
  if (tool.cache !== "none") {
    const fresh = tool.cache === "static" ? "static" : workspaceFreshness(root);
    if (fresh)
      key = digest(
        stableJson({
          root,
          tool: tool.name,
          hash,
          permissions: [...granted].sort(),
          fresh,
          cfg: digest(stableJson(cfg)),
          maxBytes,
        }),
      );
  }
  if (key) {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return finish(
        { ...structuredClone(hit.result), cached: true, status: "ok" },
        hash,
      );
    }
  }

  let raw: unknown;
  try {
    raw = await tool.handler({
      root,
      cfg,
      args: structuredClone(record),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted)
      return finish({ status: "cancelled", error: "Cancelled" }, hash);
    return finish(
      {
        status: "error",
        error: redact(String((error as Error)?.message ?? error)).slice(0, 500),
      },
      hash,
    );
  }
  if (options.signal?.aborted)
    return finish({ status: "cancelled", error: "Cancelled" }, hash);

  let bounded: ReturnType<typeof boundOutput>;
  try {
    bounded = boundOutput(root, raw, maxBytes);
  } catch (error) {
    return finish(
      {
        status: "error",
        error: `Output could not be stored: ${redact(String((error as Error).message)).slice(0, 200)}`,
      },
      hash,
    );
  }
  const result: Omit<ToolResult, "tool" | "untrusted" | "durationMs"> = {
    status: "ok",
    output: bounded.output,
    bytes: bounded.bytes,
    ...(bounded.truncated
      ? { truncated: true, artifact: bounded.artifact }
      : {}),
  };
  if (key) {
    cache.set(key, { root, result: structuredClone(result) });
    while (cache.size > CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }
  return finish(result, hash);
}
