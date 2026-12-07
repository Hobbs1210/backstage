import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { auditAgentConfig } from "../cli/audit";
import { accessibilityScan } from "../compliance/accessibility";
import {
  complianceInventory,
  complianceScan,
  frameworkSummaries,
  inspectFramework,
} from "../compliance/report";
import type { WcagBaseline } from "../compliance/wcag";
import { isMcpWriteAllowed, settings } from "../core/config";
import { kit, project, scoped, VERSION } from "../core/io";
import {
  budgetList,
  computeEtag,
  elideSource,
  estimateTokens,
  isNotModified,
} from "../core/tokens";
import { encodeBcx, type OutputFormat } from "../core/wire";
import { scan } from "../detection/scan";
import { docs } from "../docs/pipeline";
import {
  hygienePlan,
  hygieneRules,
  hygieneScan,
  hygieneTools,
} from "../hygiene/report";
import { smartContext } from "../intelligence/context";
import { checkContracts } from "../intelligence/contracts";
import {
  analyzeTaintPaths,
  auditConcurrencyAndSafety,
  queryDataflowBetween,
} from "../intelligence/dataflow";
import {
  impactAnalysis,
  indexDelta,
  queryContracts,
  readIndexSummary,
  rebuildIndex,
  traceSymbol,
} from "../intelligence/graph";
import {
  collectLspDiagnostics,
  enrichEdgesWithLsp,
  probeLspServers,
} from "../intelligence/lsp";
import { reviewChanges, verifyChange } from "../intelligence/review";
import {
  listSearchFeedback,
  recordSearchFeedback,
} from "../intelligence/semantic";
import { type ShadowEdit, simulateEdits } from "../intelligence/simulate";
import {
  deleteMemory,
  listMemories,
  type MemoryKind,
  queryMemories,
  storeMemory,
} from "../memory/store";
import { composePlan, topoOrder } from "../orchestration/lifecycle";
import { route } from "../orchestration/router";
import { checkArchitecture } from "../quality/architecture";
import { quality } from "../quality/gates";
import { readmeFacts } from "../readme/facts";
import { readmeBadges, readmeRules, readmeScan } from "../readme/report";
import { catalog, inspect } from "../registry/catalog";
import { readSavingsSummary, recordSavings } from "../savings/ledger";
import { search } from "../search/query";
import { screenMcpText } from "../security/injection";
import { specRules, specScan, specStatus } from "../spec/report";
import { storeExists } from "../storage/db";
import { listTasks, task, workflows } from "../workflows/tasks";

const supportedProtocols = ["2025-03-26", "2024-11-05"];

export type EffectClass = "read" | "session_write" | "local_write";

export interface McpToolDef {
  name: string;
  description: string;
  effectClass: EffectClass;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
  };
  inputSchema: Record<string, unknown>;
}

const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
};
const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
};

export const mcpResources = [
  {
    uri: "backstage://config",
    name: "Project Configuration",
    description: "Resolved backstage.yaml configuration for this project",
    mimeType: "application/json",
  },
  {
    uri: "backstage://scan",
    name: "Project Stack & Boundaries",
    description:
      "Discovered package boundaries, profiles, versions, and scripts",
    mimeType: "application/json",
  },
  {
    uri: "backstage://tasks",
    name: "Workflow Tasks",
    description: "Local private workflow tasks stored in .backstage/tasks/",
    mimeType: "application/json",
  },
  {
    uri: "backstage://quality",
    name: "Quality Report & History",
    description: "Latest quality report and trend history summary",
    mimeType: "application/json",
  },
  {
    uri: "backstage://savings",
    name: "Token Savings Ledger",
    description:
      "Conservative local token savings summary (Today / 7d / All-time)",
    mimeType: "application/json",
  },
  {
    uri: "backstage://memories",
    name: "Durable Memories",
    description:
      "Symbol/file-linked local memories and git-committed team notebook entries",
    mimeType: "application/json",
  },
  {
    uri: "backstage://contracts",
    name: "Extracted Contracts",
    description:
      "HTTP routes, env vars, GraphQL/gRPC/ORM/K8s contracts from index",
    mimeType: "application/json",
  },
];

export const mcpResourceTemplates = [
  {
    uriTemplate: "backstage://skills/{name}",
    name: "Backstage Workflow Skill",
    description:
      "Procedure and instructions for a specific Backstage workflow skill",
    mimeType: "text/markdown",
  },
];

export const mcpPrompts = workflows.map((w) => ({
  name: w.id,
  description: `[${w.group}] ${w.title}`,
  arguments: [
    {
      name: "scope",
      description: "Optional target scope, file path, or task objective",
      required: false,
    },
  ],
}));

function readSkillDoc(name: string): string | null {
  if (!/^backstage-[a-z0-9-]+$/.test(name)) return null;
  const p = scoped(kit, `skills/${name}/SKILL.md`);
  if (!existsSync(p)) return null;
  return readFileSync(p, "utf8");
}

const READ_TOOLS: McpToolDef[] = [
  {
    name: "smart_context",
    description: "Graded context: focus code, outline, blast radius, memories",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 500 },
        max_tokens: { type: "integer", minimum: 400, maximum: 16000 },
        if_none_match: { type: "string", maxLength: 64 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "search_source",
    description:
      "Search source (text, hybrid, docs, regex, structural, semantic, graph)",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 500 },
        mode: {
          type: "string",
          enum: [
            "text",
            "hybrid",
            "docs",
            "regex",
            "structural",
            "semantic",
            "graph",
          ],
        },
        path: { type: "string", minLength: 1, maxLength: 240 },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        cursor: { type: "string", maxLength: 64 },
        max_tokens: { type: "integer", minimum: 200, maximum: 16000 },
        if_none_match: { type: "string", maxLength: 64 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "search_docs",
    description: "Search local Markdown documentation",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 500 },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        max_tokens: { type: "integer", minimum: 200, maximum: 16000 },
        if_none_match: { type: "string", maxLength: 64 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "project_scan",
    description: "Discover packages, profiles, versions, and scripts",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        if_none_match: { type: "string", maxLength: 64 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "trace_symbol",
    description: "Trace callers/callees by tier (lsp/ast/heuristic)",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", minLength: 1, maxLength: 240 },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        max_tokens: { type: "integer", minimum: 200, maximum: 16000 },
        if_none_match: { type: "string", maxLength: 64 },
      },
      required: ["symbol"],
      additionalProperties: false,
    },
  },
  {
    name: "impact_analysis",
    description: "Blast radius, transitive reach, test targets",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", minLength: 1, maxLength: 240 },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        max_tokens: { type: "integer", minimum: 200, maximum: 16000 },
        if_none_match: { type: "string", maxLength: 64 },
      },
      required: ["symbol"],
      additionalProperties: false,
    },
  },
  {
    name: "map_architecture",
    description: "Boundaries, contracts, and rule check",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 200 },
        if_none_match: { type: "string", maxLength: 64 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "workflow_status",
    description: "List or inspect local workflow tasks",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", pattern: "^[0-9a-f-]{36}$" },
        stage: {
          type: "string",
          enum: ["planned", "approved", "complete", "cancelled"],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "route_task",
    description: "Route a request to engines, skills, gates",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: { request: { type: "string" } },
      required: ["request"],
      additionalProperties: false,
    },
  },
  {
    name: "quality_report",
    description: "Inspect quality report or plan",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        plan: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "registry_inspect",
    description: "List or inspect pinned registry entries",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", minLength: 1, maxLength: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "audit_config",
    description: "Audit rules, skills, sub-agents, hooks",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "compliance_scan",
    description: "Privacy/WCAG findings, inventory, or controls",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["privacy", "accessibility", "inventory", "frameworks"],
        },
        framework: { type: "string", maxLength: 200 },
        standard: { type: "string", enum: ["wcag20", "wcag21", "wcag22"] },
        path: { type: "string", maxLength: 240 },
        limit: { type: "integer", minimum: 1, maximum: 2000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "hygiene_scan",
    description: "Hygiene scan, removal plan, rules, or tools",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["scan", "plan", "rules", "tools"] },
        check: { type: "string", maxLength: 80 },
        path: { type: "string", maxLength: 240 },
        limit: { type: "integer", minimum: 1, maximum: 2000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "spec_status",
    description: "Spec changes, tasks, validation, analysis, rules",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["status", "validate", "analyze", "rules"],
        },
        change: { type: "string", maxLength: 80 },
        limit: { type: "integer", minimum: 1, maximum: 2000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "readme_audit",
    description: "README findings, facts, badges, or rule catalog",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["scan", "facts", "badges", "rules"] },
        check: { type: "string", maxLength: 80 },
        path: { type: "string", maxLength: 240 },
        limit: { type: "integer", minimum: 1, maximum: 2000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "recall_memory",
    description: "Query memories and team notebook",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 300 },
        anchor: { type: "string", maxLength: 240 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "analyze",
    description:
      "Dataflow, taint, concurrency, contracts, simulate, review, verify, LSP, feedback",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "flow",
            "taint",
            "concurrency",
            "contracts",
            "simulate",
            "review",
            "verify",
            "diagnostics",
            "lsp",
            "feedback",
          ],
        },
        from: { type: "string", maxLength: 240 },
        to: { type: "string", maxLength: 240 },
        path: { type: "string", maxLength: 240 },
        base: { type: "string", maxLength: 120 },
        edits: { type: "array", maxItems: 30 },
        format: { type: "string", enum: ["json", "bcx"] },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
      required: ["op"],
      additionalProperties: false,
    },
  },
  {
    name: "response_slice",
    description: "Inspect buffered MCP response by ring_id",
    effectClass: "read",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        ring_id: { type: "string", minLength: 1, maxLength: 64 },
        op: { type: "string", enum: ["peek", "slice", "grep", "stats"] },
        offset: { type: "integer", minimum: 0 },
        length: { type: "integer", minimum: 1, maximum: 12000 },
        pattern: { type: "string", maxLength: 200 },
      },
      required: ["ring_id", "op"],
      additionalProperties: false,
    },
  },
];

const WRITE_TOOLS: McpToolDef[] = [
  {
    name: "store_memory",
    description:
      "Store or delete a local durable memory anchored to paths/symbols (opt-in)",
    effectClass: "local_write",
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["store", "delete"] },
        id: { type: "string", maxLength: 64 },
        kind: {
          type: "string",
          enum: [
            "decision",
            "invariant",
            "gotcha",
            "architecture",
            "convention",
          ],
        },
        title: { type: "string", maxLength: 200 },
        body: { type: "string", maxLength: 4000 },
        anchors: { type: "array", items: { type: "string" }, maxItems: 20 },
        importance: { type: "integer", minimum: 1, maximum: 5 },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "refresh_index",
    description:
      "Incrementally refresh local SQLite intelligence index (opt-in)",
    effectClass: "local_write",
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        full: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "record_feedback",
    description:
      "Record helpful/unhelpful search feedback to improve local ranking (opt-in)",
    effectClass: "local_write",
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 300 },
        target: { type: "string", minLength: 1, maxLength: 240 },
        vote: { type: "string", enum: ["helpful", "unhelpful"] },
        note: { type: "string", maxLength: 240 },
      },
      required: ["query", "target", "vote"],
      additionalProperties: false,
    },
  },
  {
    name: "lsp_enrich",
    description:
      "Upgrade call-graph edges to compiler-grade LSP precision (opt-in)",
    effectClass: "local_write",
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        max_queries: { type: "integer", minimum: 1, maximum: 300 },
        force: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
];

export const mcpTools = READ_TOOLS;
export const mcpWriteTools = WRITE_TOOLS;

export function exposedTools(writeEnabled: boolean) {
  const list = writeEnabled ? [...READ_TOOLS, ...WRITE_TOOLS] : READ_TOOLS;
  return list.map(({ name, description, annotations, inputSchema }) => ({
    name,
    description,
    annotations,
    inputSchema,
  }));
}

class ResponseRingBuffer {
  private readonly maxEntries = 32;
  private entries = new Map<
    string,
    { tool: string; text: string; bytes: number; tokens: number; at: string }
  >();

  push(tool: string, text: string): string {
    const id = `r-${randomUUID().slice(0, 8)}`;
    this.entries.set(id, {
      tool,
      text,
      bytes: Buffer.byteLength(text, "utf8"),
      tokens: estimateTokens(text),
      at: new Date().toISOString(),
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
    return id;
  }

  inspect(
    id: string,
    op: "peek" | "slice" | "grep" | "stats",
    opts: { offset?: number; length?: number; pattern?: string } = {},
  ) {
    const entry = this.entries.get(id);
    if (!entry) throw new RpcError(-32602, `Unknown or expired ring_id: ${id}`);
    if (op === "stats") {
      return {
        ring_id: id,
        tool: entry.tool,
        bytes: entry.bytes,
        tokens: entry.tokens,
        lines: entry.text.split("\n").length,
        at: entry.at,
      };
    }
    if (op === "peek") {
      return {
        ring_id: id,
        head: entry.text.slice(0, 600),
        tail: entry.text.slice(-400),
        bytes: entry.bytes,
      };
    }
    if (op === "slice") {
      const offset = Math.max(0, opts.offset ?? 0);
      const length = Math.max(1, Math.min(12_000, opts.length ?? 2000));
      return {
        ring_id: id,
        offset,
        length,
        totalBytes: entry.bytes,
        hasMore: offset + length < entry.text.length,
        chunk: entry.text.slice(offset, offset + length),
      };
    }
    const pat = (opts.pattern ?? "").trim();
    if (!pat) throw new RpcError(-32602, "pattern is required for grep");
    const lower = pat.toLowerCase();
    const lines = entry.text.split("\n");
    const matches: { line: number; text: string }[] = [];
    for (let i = 0; i < lines.length && matches.length < 50; i++) {
      if ((lines[i] ?? "").toLowerCase().includes(lower)) {
        matches.push({ line: i + 1, text: (lines[i] ?? "").slice(0, 240) });
      }
    }
    return { ring_id: id, pattern: pat, matchCount: matches.length, matches };
  }
}

class RpcError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}

function checkKeys(args: Record<string, unknown>, allowed: string[]) {
  for (const k of Object.keys(args))
    if (!allowed.includes(k))
      throw new RpcError(-32602, `Unexpected parameter: ${k}`);
}
function requireString(val: unknown, name: string, max = 500): string {
  if (val === undefined) throw new RpcError(-32602, `Missing required ${name}`);
  if (typeof val !== "string" || !val || val.length > max)
    throw new RpcError(-32602, `Invalid ${name} (1–${max} characters)`);
  return val;
}
function checkString(
  val: unknown,
  name: string,
  max = 500,
): string | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== "string" || !val || val.length > max)
    throw new RpcError(-32602, `Invalid ${name} (1–${max} characters)`);
  return val;
}
function checkInt(
  val: unknown,
  name: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (val === undefined) return fallback;
  if (
    typeof val !== "number" ||
    !Number.isInteger(val) ||
    val < min ||
    val > max
  )
    throw new RpcError(-32602, `Invalid ${name} (integer ${min}–${max})`);
  return val;
}

function collectCitedPaths(payload: unknown): string[] {
  const paths = new Set<string>();
  const walk = (v: unknown, depth = 0) => {
    if (depth > 4 || !v) return;
    if (Array.isArray(v)) {
      for (const item of v.slice(0, 30)) walk(item, depth + 1);
      return;
    }
    if (typeof v === "object") {
      const obj = v as Record<string, unknown>;
      for (const k of ["path", "filePath", "file"]) {
        if (typeof obj[k] === "string" && (obj[k] as string).includes("/")) {
          paths.add(obj[k] as string);
        }
      }
      for (const val of Object.values(obj)) walk(val, depth + 1);
    }
  };
  walk(payload);
  return [...paths];
}

export type McpNotificationEvent =
  | "stale_refs"
  | "diagnostics"
  | "graph_invalidated"
  | "progress";

export interface McpNotification {
  jsonrpc: "2.0";
  method: "notifications/message";
  params: {
    level: "info" | "warning";
    logger: "backstage";
    data: {
      event: McpNotificationEvent;
      at: string;
      detail: unknown;
    };
  };
}

export interface McpSession {
  handleMessage(
    msg: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null>;
  emitNotification(
    event: McpNotificationEvent,
    detail: unknown,
    level?: "info" | "warning",
  ): void;
}

/**
 * Reusable JSON-RPC 2.0 MCP session engine shared by stdio (`serve`) and
 * the loopback Streamable HTTP daemon (`/mcp`).
 */
export function createMcpSession(
  root: string,
  options: {
    onNotification?: (note: McpNotification) => void;
    autoInitialize?: boolean;
  } = {},
): McpSession {
  const ring = new ResponseRingBuffer();
  const sessionId = randomUUID();
  let initialized = Boolean(options.autoInitialize);
  let notificationsEnabled = process.env.BACKSTAGE_MCP_NOTIFY === "1";
  const subscribedEvents = new Set<McpNotificationEvent>([
    "stale_refs",
    "diagnostics",
    "graph_invalidated",
    "progress",
  ]);

  const emitNotification = (
    event: McpNotificationEvent,
    detail: unknown,
    level: "info" | "warning" = "info",
  ) => {
    if (!notificationsEnabled || !subscribedEvents.has(event)) return;
    options.onNotification?.({
      jsonrpc: "2.0",
      method: "notifications/message",
      params: {
        level,
        logger: "backstage",
        data: { event, at: new Date().toISOString(), detail },
      },
    });
  };

  const handleMessage = async (
    msg: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> => {
    let id: string | number | null = null;
    try {
      if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0")
        throw new RpcError(-32600, "Invalid JSON-RPC envelope");
      if (msg.id === undefined) return null;
      id = msg.id as string | number | null;
      const method = msg.method;
      if (typeof method !== "string")
        throw new RpcError(-32600, "Invalid method");

      let result: unknown;
      if (method === "initialize") {
        initialized = true;
        const reqVersion = (
          msg.params as { protocolVersion?: string } | undefined
        )?.protocolVersion;
        const protocolVersion =
          reqVersion && supportedProtocols.includes(reqVersion)
            ? reqVersion
            : supportedProtocols[0];
        result = {
          protocolVersion,
          capabilities: { tools: {}, resources: {}, prompts: {}, logging: {} },
          serverInfo: { name: "backstage-local", version: VERSION },
        };
      } else if (!initialized) {
        throw new RpcError(-32600, "Initialize the session first");
      } else if (method === "ping") {
        result = {};
      } else if (method === "notifications/subscribe") {
        const p = (msg.params ?? {}) as {
          enabled?: boolean;
          events?: string[];
        };
        notificationsEnabled = p.enabled !== false;
        if (Array.isArray(p.events) && p.events.length > 0) {
          subscribedEvents.clear();
          for (const ev of p.events) {
            if (
              ev === "stale_refs" ||
              ev === "diagnostics" ||
              ev === "graph_invalidated" ||
              ev === "progress"
            ) {
              subscribedEvents.add(ev);
            }
          }
        }
        result = {
          subscribed: notificationsEnabled,
          events: [...subscribedEvents],
        };
      } else if (method === "resources/list") {
        result = { resources: mcpResources };
      } else if (method === "resources/templates/list") {
        result = { resourceTemplates: mcpResourceTemplates };
      } else if (method === "resources/read") {
        const uri = (msg.params as { uri?: string } | undefined)?.uri;
        if (typeof uri !== "string" || !uri.startsWith("backstage://"))
          throw new RpcError(-32602, "Unknown resource URI");
        const cfg = settings(root);
        if (uri === "backstage://config") {
          result = {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(cfg, null, 2),
              },
            ],
          };
        } else if (uri === "backstage://scan") {
          result = {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(
                  scan(root, cfg.exclude, cfg.spec, cfg.preview),
                  null,
                  2,
                ),
              },
            ],
          };
        } else if (uri === "backstage://tasks") {
          result = {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(listTasks(root), null, 2),
              },
            ],
          };
        } else if (uri === "backstage://quality") {
          result = {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(
                  quality(root, cfg, "report", undefined, { history: true }),
                  null,
                  2,
                ),
              },
            ],
          };
        } else if (uri === "backstage://savings") {
          result = {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(readSavingsSummary(root), null, 2),
              },
            ],
          };
        } else if (uri === "backstage://memories") {
          result = {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(listMemories(root), null, 2),
              },
            ],
          };
        } else if (uri === "backstage://contracts") {
          result = {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(queryContracts(root), null, 2),
              },
            ],
          };
        } else if (uri.startsWith("backstage://skills/")) {
          const skillName = uri.slice("backstage://skills/".length);
          const body = readSkillDoc(skillName);
          if (!body)
            throw new RpcError(-32602, `Unknown Backstage skill: ${skillName}`);
          result = {
            contents: [{ uri, mimeType: "text/markdown", text: body }],
          };
        } else {
          throw new RpcError(-32602, `Unknown resource URI: ${uri}`);
        }
      } else if (method === "prompts/list") {
        result = { prompts: mcpPrompts };
      } else if (method === "prompts/get") {
        const params = msg.params as
          | { name?: string; arguments?: Record<string, unknown> }
          | undefined;
        const name = params?.name;
        const w = workflows.find(
          (item) => item.id === name || item.id === `backstage-${name}`,
        );
        if (!w) throw new RpcError(-32602, `Unknown prompt: ${name ?? ""}`);
        const body = readSkillDoc(w.id);
        if (!body) throw new RpcError(-32603, `Skill file missing for ${w.id}`);
        const scope =
          typeof params?.arguments?.scope === "string" &&
          params.arguments.scope.trim()
            ? `\n\nTarget scope: ${params.arguments.scope.trim()}`
            : "";
        result = {
          description: w.title,
          messages: [
            {
              role: "user",
              content: { type: "text", text: `${body}${scope}` },
            },
          ],
        };
      } else if (method === "tools/list") {
        const cfg = settings(root);
        result = { tools: exposedTools(isMcpWriteAllowed(cfg)) };
      } else if (method === "tools/call") {
        const params = msg.params as
          | { name?: string; arguments?: Record<string, unknown> }
          | undefined;
        const name = params?.name;
        const args = params?.arguments ?? {};
        const cfg = settings(root);
        const allowWrite = isMcpWriteAllowed(cfg);
        const allowedList = allowWrite
          ? [...READ_TOOLS, ...WRITE_TOOLS]
          : READ_TOOLS;
        const def = allowedList.find((t) => t.name === name);
        if (!def) {
          if (WRITE_TOOLS.some((t) => t.name === name)) {
            throw new RpcError(
              -32602,
              `Write tool "${name}" is disabled (read-only default). Set BACKSTAGE_ALLOW_MCP_WRITES=1 or operator preferences to enable.`,
            );
          }
          throw new RpcError(-32602, "Unknown tool");
        }
        if (!args || typeof args !== "object" || Array.isArray(args))
          throw new RpcError(-32602, "Tool arguments must be an object");

        const maxTokens = checkInt(
          args.max_tokens,
          "max_tokens",
          200,
          16000,
          2400,
        );
        const ifNoneMatch = checkString(
          args.if_none_match,
          "if_none_match",
          64,
        );
        const format = (checkString(args.format, "format", 8) ??
          "json") as OutputFormat;
        if (format !== "json" && format !== "bcx") {
          throw new RpcError(-32602, "Invalid format (json or bcx)");
        }

        let payload: unknown;
        try {
          switch (name) {
            case "smart_context": {
              checkKeys(args, [
                "query",
                "max_tokens",
                "if_none_match",
                "format",
              ]);
              const query = requireString(args.query, "query");
              payload = smartContext(root, query, {
                tokenBudget: maxTokens,
                ifNoneMatch,
              });
              break;
            }
            case "search_source": {
              checkKeys(args, [
                "query",
                "mode",
                "path",
                "limit",
                "cursor",
                "max_tokens",
                "if_none_match",
                "format",
              ]);
              const query = requireString(args.query, "query");
              const mode = checkString(args.mode, "mode", 32) ?? "text";
              const path = checkString(args.path, "path", 240);
              const limit = checkInt(args.limit, "limit", 1, 200, 20);
              const cursor = checkString(args.cursor, "cursor", 64);
              const raw = search(root, cfg, query, mode, limit, path);
              if (
                raw &&
                typeof raw === "object" &&
                "hits" in raw &&
                Array.isArray(raw.hits)
              ) {
                const page = budgetList(raw.hits, { cursor, maxTokens });
                payload = {
                  ...raw,
                  hits: page.items,
                  next_cursor: page.nextCursor,
                  truncated: page.truncated,
                  total_hits: page.total,
                };
              } else {
                payload = raw;
              }
              break;
            }
            case "search_docs": {
              checkKeys(args, [
                "query",
                "limit",
                "max_tokens",
                "if_none_match",
                "format",
              ]);
              const query = requireString(args.query, "query");
              const limit = checkInt(args.limit, "limit", 1, 200, 30);
              payload = docs(root, cfg, "search", query, "html", limit);
              break;
            }
            case "project_scan": {
              checkKeys(args, ["if_none_match", "format"]);
              payload = scan(root, cfg.exclude, cfg.spec, cfg.preview);
              break;
            }
            case "trace_symbol": {
              checkKeys(args, [
                "symbol",
                "limit",
                "max_tokens",
                "if_none_match",
                "format",
              ]);
              const sym = requireString(args.symbol, "symbol", 240);
              const limit = checkInt(args.limit, "limit", 1, 200, 20);
              payload = readIndexSummary(root).indexed
                ? traceSymbol(root, sym, limit)
                : search(root, cfg, sym, "graph", limit, undefined, "trace");
              break;
            }
            case "impact_analysis": {
              checkKeys(args, [
                "symbol",
                "limit",
                "max_tokens",
                "if_none_match",
                "format",
              ]);
              const sym = requireString(args.symbol, "symbol", 240);
              const limit = checkInt(args.limit, "limit", 1, 200, 20);
              payload = readIndexSummary(root).indexed
                ? impactAnalysis(root, sym)
                : search(root, cfg, sym, "graph", limit, undefined, "impact");
              break;
            }
            case "map_architecture": {
              checkKeys(args, ["limit", "if_none_match", "format"]);
              const limit = checkInt(args.limit, "limit", 1, 200, 20);
              const res = search(
                root,
                cfg,
                "architecture",
                "graph",
                limit,
                undefined,
                "map",
              );
              payload = {
                ...res,
                boundaries: scan(root, cfg.exclude, cfg.spec, cfg.preview)
                  .boundaries,
                architectureCheck: checkArchitecture(root, cfg),
                contracts: queryContracts(root, { limit: 30 }),
              };
              break;
            }
            case "workflow_status": {
              checkKeys(args, ["taskId", "stage"]);
              const taskId = checkString(args.taskId, "taskId", 40);
              const stage = checkString(args.stage, "stage", 20);
              payload = taskId
                ? task(root, cfg, "status", { id: taskId })
                : listTasks(root, stage);
              break;
            }
            case "route_task": {
              checkKeys(args, ["request"]);
              const request = checkString(args.request, "request", 2000);
              if (cfg.orchestration?.routing === "off") {
                payload = {
                  status: "skipped",
                  reason: "orchestration.routing is off in configuration",
                };
                break;
              }
              if (!request?.trim())
                throw new RpcError(-32602, "request is required");
              const decision = route({
                request,
                stack: scan(root, cfg.exclude, cfg.spec, cfg.preview).profiles,
                simulationPolicy: {
                  enabled: cfg.orchestration?.simulation?.enabled === true,
                },
              });
              payload = {
                ...decision,
                stages: topoOrder(composePlan(decision).nodes),
              };
              break;
            }
            case "quality_report": {
              checkKeys(args, ["plan"]);
              if (args.plan !== undefined && typeof args.plan !== "boolean")
                throw new RpcError(-32602, "plan must be a boolean");
              payload = quality(root, cfg, args.plan ? "plan" : "report");
              break;
            }
            case "registry_inspect": {
              checkKeys(args, ["id"]);
              const entryId = checkString(args.id, "id", 100);
              payload = entryId
                ? inspect(root, entryId)
                : catalog.map((s) => ({
                    id: s.id,
                    name: s.name,
                    kind: s.kind,
                    revision: s.revision,
                  }));
              break;
            }
            case "audit_config": {
              checkKeys(args, []);
              payload = auditAgentConfig(root);
              break;
            }
            case "compliance_scan": {
              checkKeys(args, [
                "kind",
                "framework",
                "standard",
                "path",
                "limit",
                "max_tokens",
                "if_none_match",
              ]);
              const kind = checkString(args.kind, "kind", 16) ?? "privacy";
              if (
                ![
                  "privacy",
                  "accessibility",
                  "inventory",
                  "frameworks",
                ].includes(kind)
              )
                throw new RpcError(-32602, "Invalid kind");
              const fw = checkString(args.framework, "framework", 200);
              const standard = checkString(args.standard, "standard", 8) as
                | WcagBaseline
                | undefined;
              const workspace = checkString(args.path, "path", 240);
              const limit = checkInt(args.limit, "limit", 1, 2000, 200);
              payload =
                kind === "frameworks"
                  ? fw
                    ? inspectFramework(fw)
                    : frameworkSummaries()
                  : kind === "accessibility"
                    ? accessibilityScan(root, cfg, {
                        workspace,
                        limit,
                        standard,
                      })
                    : kind === "inventory"
                      ? complianceInventory(root, cfg, { workspace, limit })
                      : complianceScan(root, cfg, {
                          workspace,
                          limit,
                          frameworks: fw?.split(","),
                        });
              break;
            }
            case "hygiene_scan": {
              checkKeys(args, [
                "kind",
                "check",
                "path",
                "limit",
                "max_tokens",
                "if_none_match",
              ]);
              const kind = checkString(args.kind, "kind", 8) ?? "scan";
              if (!["scan", "plan", "rules", "tools"].includes(kind))
                throw new RpcError(-32602, "Invalid kind");
              const check = checkString(args.check, "check", 80);
              const workspace = checkString(args.path, "path", 240);
              const limit = checkInt(args.limit, "limit", 1, 2000, 200);
              try {
                payload =
                  kind === "rules"
                    ? hygieneRules(check)
                    : kind === "tools"
                      ? { tools: hygieneTools(root) }
                      : kind === "plan"
                        ? hygienePlan(root, cfg, {
                            workspace,
                            checks: check?.split(","),
                          })
                        : hygieneScan(root, cfg, {
                            workspace,
                            limit,
                            checks: check?.split(","),
                          });
              } catch (error) {
                if (
                  error instanceof Error &&
                  /Unknown hygiene check/.test(error.message)
                )
                  throw new RpcError(-32602, error.message);
                throw error;
              }
              break;
            }
            case "spec_status": {
              checkKeys(args, [
                "kind",
                "change",
                "limit",
                "max_tokens",
                "if_none_match",
              ]);
              const kind = checkString(args.kind, "kind", 8) ?? "status";
              if (!["status", "validate", "analyze", "rules"].includes(kind))
                throw new RpcError(-32602, "Invalid kind");
              const change = checkString(args.change, "change", 80);
              const limit = checkInt(args.limit, "limit", 1, 2000, 200);
              try {
                payload =
                  kind === "rules"
                    ? specRules()
                    : kind === "status"
                      ? specStatus(root, cfg, { change })
                      : specScan(root, cfg, {
                          change,
                          limit,
                          checks: [
                            kind === "validate" ? "structure" : "consistency",
                          ],
                        });
              } catch (error) {
                if (
                  error instanceof Error &&
                  /Unknown spec change/.test(error.message)
                )
                  throw new RpcError(-32602, error.message);
                throw error;
              }
              break;
            }
            case "readme_audit": {
              checkKeys(args, [
                "kind",
                "check",
                "path",
                "limit",
                "max_tokens",
                "if_none_match",
              ]);
              const kind = checkString(args.kind, "kind", 8) ?? "scan";
              if (!["scan", "facts", "badges", "rules"].includes(kind))
                throw new RpcError(-32602, "Invalid kind");
              const check = checkString(args.check, "check", 80);
              const workspace = checkString(args.path, "path", 240);
              const limit = checkInt(args.limit, "limit", 1, 2000, 200);
              try {
                payload =
                  kind === "rules"
                    ? readmeRules(check)
                    : kind === "facts"
                      ? readmeFacts(root, cfg, workspace)
                      : kind === "badges"
                        ? readmeBadges(root, cfg, { workspace })
                        : readmeScan(root, cfg, {
                            workspace,
                            limit,
                            checks: check?.split(","),
                          });
              } catch (error) {
                if (
                  error instanceof Error &&
                  /Unknown README check/.test(error.message)
                )
                  throw new RpcError(-32602, error.message);
                throw error;
              }
              break;
            }
            case "recall_memory": {
              checkKeys(args, ["query", "anchor", "limit"]);
              payload = queryMemories(root, {
                query: checkString(args.query, "query", 300),
                anchor: checkString(args.anchor, "anchor", 240),
                limit: checkInt(args.limit, "limit", 1, 50, 12),
              });
              break;
            }
            case "analyze": {
              checkKeys(args, [
                "op",
                "from",
                "to",
                "path",
                "base",
                "edits",
                "format",
                "limit",
                "max_tokens",
                "if_none_match",
              ]);
              const op = requireString(args.op, "op", 24);
              const path = checkString(args.path, "path", 240);
              const limit = checkInt(args.limit, "limit", 1, 200, 30);
              if (op === "flow") {
                const from = requireString(args.from, "from", 240);
                const to = requireString(args.to, "to", 240);
                payload = queryDataflowBetween(root, from, to, { limit });
              } else if (op === "taint") {
                payload = analyzeTaintPaths(root, { file: path, limit });
              } else if (op === "concurrency") {
                payload = auditConcurrencyAndSafety(root, {
                  file: path,
                  limit,
                });
              } else if (op === "contracts") {
                payload = checkContracts(root);
              } else if (op === "simulate") {
                if (!Array.isArray(args.edits) || args.edits.length === 0) {
                  throw new RpcError(
                    -32602,
                    "edits array is required for simulate",
                  );
                }
                payload = simulateEdits(root, args.edits as ShadowEdit[], cfg);
              } else if (op === "review") {
                payload = reviewChanges(root, {
                  baseRef: checkString(args.base, "base", 120),
                  files: path ? [path] : undefined,
                  cfg,
                });
              } else if (op === "verify") {
                payload = verifyChange(root, {
                  baseRef: checkString(args.base, "base", 120),
                  files: path ? [path] : undefined,
                  cfg,
                });
              } else if (op === "diagnostics") {
                const targetFiles = path ? [path] : [];
                payload = await collectLspDiagnostics(root, cfg, targetFiles);
                if (
                  payload &&
                  typeof payload === "object" &&
                  "diagnostics" in payload &&
                  Array.isArray(
                    (payload as { diagnostics: unknown[] }).diagnostics,
                  ) &&
                  (payload as { diagnostics: unknown[] }).diagnostics.length > 0
                ) {
                  emitNotification("diagnostics", {
                    count: (payload as { diagnostics: unknown[] }).diagnostics
                      .length,
                    files: targetFiles,
                  });
                }
              } else if (op === "lsp") {
                payload = { servers: probeLspServers(root) };
              } else if (op === "feedback") {
                payload = listSearchFeedback(
                  root,
                  checkString(args.from, "from", 240),
                  limit,
                );
              } else {
                throw new RpcError(-32602, `Unknown analyze op: ${op}`);
              }
              break;
            }
            case "response_slice": {
              checkKeys(args, ["ring_id", "op", "offset", "length", "pattern"]);
              const ringId = requireString(args.ring_id, "ring_id", 64);
              const op = requireString(args.op, "op", 16) as
                | "peek"
                | "slice"
                | "grep"
                | "stats";
              if (!["peek", "slice", "grep", "stats"].includes(op))
                throw new RpcError(-32602, "Invalid op");
              payload = ring.inspect(ringId, op, {
                offset: checkInt(args.offset, "offset", 0, 10_000_000, 0),
                length: checkInt(args.length, "length", 1, 12000, 2000),
                pattern: checkString(args.pattern, "pattern", 200),
              });
              break;
            }
            case "store_memory": {
              checkKeys(args, [
                "action",
                "id",
                "kind",
                "title",
                "body",
                "anchors",
                "importance",
              ]);
              const action = requireString(args.action, "action", 16);
              if (action === "delete") {
                const memId = requireString(args.id, "id", 64);
                payload = { deleted: deleteMemory(root, memId), id: memId };
              } else if (action === "store") {
                const kind = (checkString(args.kind, "kind", 32) ??
                  "decision") as MemoryKind;
                const title = requireString(args.title, "title", 200);
                const body = requireString(args.body, "body", 4000);
                const anchors = Array.isArray(args.anchors)
                  ? args.anchors.filter(
                      (a): a is string => typeof a === "string",
                    )
                  : [];
                const importance = checkInt(
                  args.importance,
                  "importance",
                  1,
                  5,
                  3,
                );
                payload = storeMemory(root, {
                  id: checkString(args.id, "id", 64),
                  kind,
                  title,
                  body,
                  anchors,
                  importance,
                });
              } else {
                throw new RpcError(-32602, "Invalid action (store or delete)");
              }
              break;
            }
            case "refresh_index": {
              checkKeys(args, ["full"]);
              emitNotification("progress", {
                phase: "index_refresh",
                status: "started",
              });
              const stats = rebuildIndex(root, cfg, {
                full: Boolean(args.full),
              });
              payload = stats;
              emitNotification("graph_invalidated", {
                filesUpdated: stats.filesUpdated,
                merkleRoot: stats.merkleRoot,
              });
              break;
            }
            case "record_feedback": {
              checkKeys(args, ["query", "target", "vote", "note"]);
              const query = requireString(args.query, "query", 300);
              const target = requireString(args.target, "target", 240);
              const vote = requireString(args.vote, "vote", 16);
              if (vote !== "helpful" && vote !== "unhelpful") {
                throw new RpcError(
                  -32602,
                  "vote must be 'helpful' or 'unhelpful'",
                );
              }
              payload = recordSearchFeedback(root, {
                query,
                target,
                vote,
                note: checkString(args.note, "note", 240),
              });
              break;
            }
            case "lsp_enrich": {
              checkKeys(args, ["max_queries", "force"]);
              emitNotification("progress", {
                phase: "lsp_enrich",
                status: "started",
              });
              payload = await enrichEdgesWithLsp(root, cfg, {
                maxQueries: checkInt(
                  args.max_queries,
                  "max_queries",
                  1,
                  300,
                  80,
                ),
                force: Boolean(args.force),
              });
              emitNotification("graph_invalidated", {
                source: "lsp_enrich",
                result: payload,
              });
              break;
            }
          }

          // Emit opt-in stale_refs warning when read tools observe a stale store
          if (
            notificationsEnabled &&
            def.effectClass === "read" &&
            (def.name === "smart_context" ||
              def.name === "trace_symbol" ||
              def.name === "impact_analysis") &&
            storeExists(root)
          ) {
            const delta = indexDelta(root, cfg);
            if (delta.status === "stale") {
              emitNotification(
                "stale_refs",
                {
                  added: delta.added.length,
                  modified: delta.modified.length,
                  deleted: delta.deleted.length,
                },
                "warning",
              );
            }
          }

          const rawText =
            format === "bcx" ? encodeBcx(payload) : JSON.stringify(payload);
          const etag = computeEtag(rawText);

          if (isNotModified(etag, ifNoneMatch)) {
            result = {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ not_modified: true, etag }),
                },
              ],
              _meta: {
                etag,
                not_modified: true,
                format,
                backstage_security: {
                  screened: true,
                  sanitized: false,
                  findingsCount: 0,
                  findings: [],
                },
              },
            };
          } else {
            let finalText = rawText;
            let ringId: string | undefined;
            if (
              def.name !== "response_slice" &&
              estimateTokens(rawText) > maxTokens
            ) {
              ringId = ring.push(def.name, rawText);
              const elided = elideSource(rawText, maxTokens);
              finalText = JSON.stringify({
                truncated: true,
                ring_id: ringId,
                hint: `Use response_slice with ring_id="${ringId}" (op: peek|slice|grep|stats) to inspect full payload.`,
                preview: elided.text,
              });
            }

            const screened = screenMcpText(finalText);
            if (
              def.effectClass === "read" &&
              def.name !== "response_slice" &&
              storeExists(root)
            ) {
              recordSavings(root, {
                sessionId,
                tool: def.name,
                returnedText: screened.text,
                citedFiles: collectCitedPaths(payload),
              });
            }

            result = {
              content: [{ type: "text", text: screened.text }],
              _meta: {
                etag,
                format,
                ...(ringId ? { ring_id: ringId } : {}),
                tokens_estimated: estimateTokens(screened.text),
                effect_class: def.effectClass,
                backstage_security: screened.meta,
              },
            };
          }
        } catch (toolError) {
          if (toolError instanceof RpcError) throw toolError;
          result = {
            isError: true,
            content: [
              {
                type: "text",
                text:
                  toolError instanceof Error
                    ? toolError.message
                    : String(toolError),
              },
            ],
          };
        }
      } else {
        throw new RpcError(-32601, "Method not found");
      }

      return { jsonrpc: "2.0", id, result };
    } catch (e) {
      const code = e instanceof RpcError ? e.code : -32603;
      const message = e instanceof Error ? e.message : "Internal error";
      return {
        jsonrpc: "2.0",
        id,
        error: { code, message },
      };
    }
  };

  return { handleMessage, emitNotification };
}

export function serve(root: string) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const session = createMcpSession(root, {
    onNotification: (note) => {
      process.stdout.write(`${JSON.stringify(note)}\n`);
    },
  });

  // Strict FIFO queue ensures in-order JSON-RPC responses over stdio even
  // when async handlers and synchronous parse errors arrive in the same burst.
  let queue: Promise<void> = Promise.resolve();
  lines.on("line", (line) => {
    queue = queue.then(async () => {
      if (!line.trim()) return;
      if (Buffer.byteLength(line) > 65536) {
        process.stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32600, message: "Request too large" },
          })}\n`,
        );
        return;
      }
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line);
      } catch {
        process.stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error" },
          })}\n`,
        );
        return;
      }
      const resp = await session.handleMessage(msg);
      if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
    });
  });
}

if (import.meta.main) serve(project(process.argv[2] ?? "."));
