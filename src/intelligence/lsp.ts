import { spawn } from "node:child_process";
import { extname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type Config, isLocalProviderAllowed } from "../core/config";
import { source } from "../core/files";
import { executable, run } from "../core/process";
import { getMeta, openStore, setMeta } from "../storage/db";
import { detectLanguage } from "./extract";

export interface LspServerSpec {
  name: string;
  command: string;
  args: string[];
  languages: string[];
  priority: number;
  alternatives?: { command: string; args: string[] }[];
}

export const LSP_SERVER_REGISTRY: readonly LspServerSpec[] = [
  {
    name: "tsgo",
    command: "tsgo",
    args: ["--lsp", "--stdio"],
    languages: ["typescript", "javascript"],
    priority: 3,
  },
  {
    name: "typescript-language-server",
    command: "typescript-language-server",
    args: ["--stdio"],
    languages: ["typescript", "javascript"],
    priority: 5,
  },
  {
    name: "gopls",
    command: "gopls",
    args: ["serve"],
    languages: ["go"],
    priority: 3,
  },
  {
    name: "pyright",
    command: "pyright-langserver",
    args: ["--stdio"],
    languages: ["python"],
    priority: 4,
    alternatives: [
      { command: "jedi-language-server", args: [] },
      { command: "pylsp", args: [] },
    ],
  },
  {
    name: "rust-analyzer",
    command: "rust-analyzer",
    args: [],
    languages: ["rust"],
    priority: 4,
  },
  {
    name: "clangd",
    command: "clangd",
    args: ["--background-index=false"],
    languages: ["c", "cpp"],
    priority: 5,
  },
  {
    name: "jdtls",
    command: "jdtls",
    args: [],
    languages: ["java"],
    priority: 6,
  },
  {
    name: "kotlin-language-server",
    command: "kotlin-language-server",
    args: [],
    languages: ["kotlin"],
    priority: 6,
  },
  {
    name: "omnisharp",
    command: "omnisharp",
    args: ["-lsp"],
    languages: ["csharp"],
    priority: 5,
  },
  {
    name: "ruby-lsp",
    command: "ruby-lsp",
    args: [],
    languages: ["ruby"],
    priority: 5,
    alternatives: [{ command: "solargraph", args: ["stdio"] }],
  },
  {
    name: "phpactor",
    command: "phpactor",
    args: ["language-server"],
    languages: ["php"],
    priority: 5,
    alternatives: [{ command: "intelephense", args: ["--stdio"] }],
  },
  {
    name: "zls",
    command: "zls",
    args: [],
    languages: ["zig"],
    priority: 5,
  },
];

export interface LspAvailability {
  name: string;
  command: string;
  args: string[];
  languages: string[];
  priority: number;
  installed: boolean;
}

/** Read-only discovery of installed language servers on PATH. */
export function probeLspServers(root: string): LspAvailability[] {
  const out: LspAvailability[] = [];
  for (const spec of LSP_SERVER_REGISTRY) {
    let command = spec.command;
    let args = spec.args;
    let installed = Boolean(executable(command, root));
    if (!installed && spec.alternatives) {
      for (const alt of spec.alternatives) {
        if (executable(alt.command, root)) {
          command = alt.command;
          args = alt.args;
          installed = true;
          break;
        }
      }
    }
    out.push({
      name: spec.name,
      command,
      args,
      languages: [...spec.languages],
      priority: spec.priority,
      installed,
    });
  }
  return out.sort((a, b) => a.priority - b.priority);
}

export function selectLspForLanguage(
  root: string,
  language: string,
): LspAvailability | null {
  const candidates = probeLspServers(root).filter(
    (s) => s.installed && s.languages.includes(language),
  );
  return candidates[0] ?? null;
}

export interface LspDiagnostic {
  filePath: string;
  line: number;
  character: number;
  severity: "error" | "warning" | "info" | "hint";
  code?: string;
  source?: string;
  message: string;
}

export interface LspCodeActionSummary {
  title: string;
  kind?: string;
  isPreferred?: boolean;
  filePath: string;
  line: number;
}

const SEVERITY_MAP: Record<number, LspDiagnostic["severity"]> = {
  1: "error",
  2: "warning",
  3: "info",
  4: "hint",
};

function languageIdForPath(relPath: string): string {
  const ext = extname(relPath).toLowerCase();
  if (ext === ".tsx") return "typescriptreact";
  if (ext === ".jsx") return "javascriptreact";
  return detectLanguage(relPath);
}

/**
 * Minimal, strictly bounded JSON-RPC 2.0 over stdio LSP session.
 * Never mutates files; enforces per-request timeouts and clean process shutdown.
 */
export class BoundedLspSession {
  private proc: ReturnType<typeof spawn> | null = null;
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (val: unknown) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private diagnosticsByUri = new Map<string, LspDiagnostic[]>();
  private openedUris = new Set<string>();
  private closed = false;

  constructor(
    private readonly root: string,
    private readonly command: string,
    private readonly args: string[],
    private readonly timeoutMs = 6_000,
  ) {}

  async start(): Promise<void> {
    const proc = spawn(this.command, this.args, {
      cwd: this.root,
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.proc = proc;

    proc.stdout?.on("data", (chunk: Buffer) => {
      this.onData(chunk);
    });
    proc.on("exit", () => {
      this.failAllPending("LSP process exited");
    });
    proc.on("error", (err) => {
      this.failAllPending(`LSP spawn failed: ${err.message}`);
    });

    const rootUri = pathToFileURL(resolve(this.root)).href;
    await this.request("initialize", {
      processId: process.pid,
      rootUri,
      capabilities: {
        textDocument: {
          definition: { linkSupport: false },
          implementation: { linkSupport: false },
          publishDiagnostics: { relatedInformation: false },
          codeAction: {
            codeActionLiteralSupport: {
              codeActionKind: {
                valueSet: [
                  "quickfix",
                  "refactor",
                  "source",
                  "source.organizeImports",
                ],
              },
            },
          },
        },
      },
      workspaceFolders: [{ uri: rootUri, name: "project" }],
    });
    this.notify("initialized", {});
  }

  private failAllPending(reason: string) {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(Error(reason));
      this.pending.delete(id);
    }
  }

  private onData(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = this.buffer.subarray(0, headerEnd).toString("ascii");
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match?.[1]) {
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }
      const len = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + len) return;
      const body = this.buffer
        .subarray(bodyStart, bodyStart + len)
        .toString("utf8");
      this.buffer = this.buffer.subarray(bodyStart + len);
      try {
        const msg = JSON.parse(body) as {
          id?: number;
          method?: string;
          result?: unknown;
          error?: { message?: string };
          params?: Record<string, unknown>;
        };
        if (typeof msg.id === "number") {
          const entry = this.pending.get(msg.id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(msg.id);
            if (msg.error) {
              entry.reject(Error(msg.error.message ?? "LSP request failed"));
            } else {
              entry.resolve(msg.result);
            }
          }
        } else if (
          msg.method === "textDocument/publishDiagnostics" &&
          msg.params
        ) {
          this.handlePublishDiagnostics(msg.params);
        }
      } catch {
        // Ignore malformed frames
      }
    }
  }

  private handlePublishDiagnostics(params: Record<string, unknown>) {
    const uri = typeof params.uri === "string" ? params.uri : "";
    const rawList = Array.isArray(params.diagnostics) ? params.diagnostics : [];
    if (!uri) return;
    let filePath = uri;
    try {
      filePath = relative(this.root, fileURLToPath(uri)).replace(/\\/g, "/");
    } catch {}
    const parsed: LspDiagnostic[] = [];
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const d = item as {
        range?: { start?: { line?: number; character?: number } };
        severity?: number;
        code?: string | number;
        source?: string;
        message?: string;
      };
      parsed.push({
        filePath,
        line: (d.range?.start?.line ?? 0) + 1,
        character: d.range?.start?.character ?? 0,
        severity: SEVERITY_MAP[d.severity ?? 2] ?? "warning",
        code: d.code !== undefined ? String(d.code) : undefined,
        source: d.source,
        message: String(d.message ?? "").slice(0, 300),
      });
    }
    this.diagnosticsByUri.set(uri, parsed);
  }

  private send(payload: Record<string, unknown>) {
    if (!this.proc?.stdin || this.closed) return;
    const body = JSON.stringify(payload);
    const frame = `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`;
    this.proc.stdin.write(frame);
  }

  notify(method: string, params: Record<string, unknown>) {
    this.send({ jsonrpc: "2.0", method, params });
  }

  request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectReq(Error(`LSP timeout on ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve: resolveReq, reject: rejectReq, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  openDocument(relPath: string, text: string): string {
    const uri = pathToFileURL(resolve(this.root, relPath)).href;
    if (!this.openedUris.has(uri)) {
      this.openedUris.add(uri);
      this.notify("textDocument/didOpen", {
        textDocument: {
          uri,
          languageId: languageIdForPath(relPath),
          version: 1,
          text,
        },
      });
    }
    return uri;
  }

  async definition(
    uri: string,
    line0: number,
    character0: number,
  ): Promise<{ filePath: string; line: number } | null> {
    const res = await this.request("textDocument/definition", {
      textDocument: { uri },
      position: { line: line0, character: character0 },
    });
    const list = Array.isArray(res) ? res : res ? [res] : [];
    for (const loc of list) {
      if (!loc || typeof loc !== "object") continue;
      const targetUri =
        (loc as { uri?: string; targetUri?: string }).uri ??
        (loc as { targetUri?: string }).targetUri;
      const range =
        (loc as { range?: { start?: { line?: number } } }).range ??
        (loc as { targetRange?: { start?: { line?: number } } }).targetRange;
      if (!targetUri) continue;
      try {
        const abs = fileURLToPath(targetUri);
        const rel = relative(this.root, abs).replace(/\\/g, "/");
        if (!rel.startsWith("..")) {
          return { filePath: rel, line: (range?.start?.line ?? 0) + 1 };
        }
      } catch {}
    }
    return null;
  }

  async codeActions(
    uri: string,
    relPath: string,
    line0: number,
  ): Promise<LspCodeActionSummary[]> {
    const res = await this.request("textDocument/codeAction", {
      textDocument: { uri },
      range: {
        start: { line: line0, character: 0 },
        end: { line: line0, character: 120 },
      },
      context: { diagnostics: [] },
    });
    if (!Array.isArray(res)) return [];
    const out: LspCodeActionSummary[] = [];
    for (const item of res) {
      if (!item || typeof item !== "object") continue;
      const a = item as {
        title?: string;
        kind?: string;
        isPreferred?: boolean;
      };
      if (!a.title) continue;
      out.push({
        title: a.title,
        kind: a.kind,
        isPreferred: Boolean(a.isPreferred),
        filePath: relPath,
        line: line0 + 1,
      });
    }
    return out;
  }

  diagnostics(uri?: string): LspDiagnostic[] {
    if (uri) return this.diagnosticsByUri.get(uri) ?? [];
    const all: LspDiagnostic[] = [];
    for (const list of this.diagnosticsByUri.values()) all.push(...list);
    return all;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await Promise.race([
        this.request("shutdown", {}),
        new Promise((r) => setTimeout(r, 400)),
      ]);
      this.notify("exit", {});
    } catch {}
    try {
      this.proc?.kill("SIGTERM");
    } catch {}
    this.failAllPending("LSP session closed");
    this.proc = null;
  }
}

export interface LspEnrichmentResult {
  status: "enriched" | "skipped" | "unavailable";
  reason?: string;
  providersUsed: string[];
  edgesInspected: number;
  edgesUpgraded: number;
  cachedHead?: string | null;
}

function currentGitHead(root: string): string | null {
  const res = run("git", ["rev-parse", "HEAD"], root, 2_000);
  return res.status === "pass" ? res.out.trim() : null;
}

/**
 * Operator-gated compiler-grade LSP edge enrichment.
 * Upgrades `ast`/`heuristic` call edges in `.backstage/store.sqlite` to `tier = "lsp"`
 * using installed language servers, persisting completion per (provider, gitHead).
 */
export async function enrichEdgesWithLsp(
  root: string,
  cfg?: Config,
  options: { maxQueries?: number; force?: boolean; timeoutMs?: number } = {},
): Promise<LspEnrichmentResult> {
  if (!isLocalProviderAllowed(cfg)) {
    return {
      status: "unavailable",
      reason:
        "Local LSP providers require explicit operator opt-in (BACKSTAGE_ALLOW_LOCAL_PROVIDERS=1 or externalProviders.allowLocal in operator preferences).",
      providersUsed: [],
      edgesInspected: 0,
      edgesUpgraded: 0,
    };
  }

  const head = currentGitHead(root);
  const maxQueries = Math.max(1, Math.min(300, options.maxQueries ?? 80));
  const db = openStore(root);
  try {
    const markerKey = "lsp_enrichment_head";
    if (!options.force && head && getMeta(db, markerKey) === head) {
      return {
        status: "skipped",
        reason: `LSP enrichment already completed for commit ${head.slice(0, 8)}`,
        providersUsed: [],
        edgesInspected: 0,
        edgesUpgraded: 0,
        cachedHead: head,
      };
    }

    const candidates = db
      .query(
        `SELECT e.id, e.src_file, e.dst_name, e.line, f.language
         FROM edges e
         JOIN files f ON f.path = e.src_file
         WHERE e.kind = 'call' AND e.tier != 'lsp'
         ORDER BY e.confidence ASC
         LIMIT ?`,
      )
      .all(maxQueries) as {
      id: number;
      src_file: string;
      dst_name: string;
      line: number;
      language: string;
    }[];

    if (candidates.length === 0) {
      if (head) setMeta(db, markerKey, head);
      return {
        status: "skipped",
        reason: "No non-LSP call edges require enrichment",
        providersUsed: [],
        edgesInspected: 0,
        edgesUpgraded: 0,
        cachedHead: head,
      };
    }

    const byLang = new Map<string, typeof candidates>();
    for (const c of candidates) {
      const list = byLang.get(c.language) ?? [];
      list.push(c);
      byLang.set(c.language, list);
    }

    const symByLocation = db.query(
      "SELECT id FROM symbols WHERE file_path = ? AND start_line <= ? AND end_line >= ? ORDER BY (end_line - start_line) ASC LIMIT 1",
    );
    const updateEdge = db.query(
      "UPDATE edges SET dst_id = ?, dst_file = ?, tier = 'lsp', confidence = 0.98 WHERE id = ?",
    );

    const providersUsed: string[] = [];
    let edgesInspected = 0;
    let edgesUpgraded = 0;

    for (const [lang, list] of byLang) {
      const server = selectLspForLanguage(root, lang);
      if (!server) continue;
      const session = new BoundedLspSession(
        root,
        server.command,
        server.args,
        options.timeoutMs ?? 6_000,
      );
      try {
        await session.start();
        providersUsed.push(server.name);
        const fileCache = new Map<string, { uri: string; lines: string[] }>();

        for (const edge of list) {
          edgesInspected++;
          let entry = fileCache.get(edge.src_file);
          if (!entry) {
            const text = source(root, edge.src_file);
            if (text === null) continue;
            const uri = session.openDocument(edge.src_file, text);
            entry = { uri, lines: text.split(/\r?\n/) };
            fileCache.set(edge.src_file, entry);
          }
          const lineText = entry.lines[edge.line - 1] ?? "";
          const col = lineText.indexOf(edge.dst_name);
          if (col < 0) continue;
          try {
            const loc = await session.definition(
              entry.uri,
              edge.line - 1,
              col + 1,
            );
            if (!loc) continue;
            const sym = symByLocation.get(loc.filePath, loc.line, loc.line) as {
              id?: string;
            } | null;
            if (sym?.id) {
              updateEdge.run(sym.id, loc.filePath, edge.id);
              edgesUpgraded++;
            }
          } catch {
            // Bounded best-effort per edge
          }
        }
      } catch {
        // Graceful degradation if a server fails to initialize
      } finally {
        await session.close();
      }
    }

    if (providersUsed.length === 0) {
      return {
        status: "unavailable",
        reason: "No matching language server binaries found on PATH",
        providersUsed: [],
        edgesInspected,
        edgesUpgraded,
      };
    }

    if (head) setMeta(db, markerKey, head);
    return {
      status: "enriched",
      providersUsed,
      edgesInspected,
      edgesUpgraded,
      cachedHead: head,
    };
  } finally {
    db.close();
  }
}

export interface DiagnosticsReport {
  status: "ok" | "unavailable";
  reason?: string;
  providers: LspAvailability[];
  providersUsed: string[];
  diagnostics: LspDiagnostic[];
  codeActions?: LspCodeActionSummary[];
}

/**
 * Collects read-only compiler diagnostics (and optional code action previews)
 * via installed language servers when operator-enabled.
 */
export async function collectLspDiagnostics(
  root: string,
  cfg: Config | undefined,
  filePaths: string[],
  options: {
    includeCodeActions?: boolean;
    line?: number;
    waitMs?: number;
    timeoutMs?: number;
  } = {},
): Promise<DiagnosticsReport> {
  const providers = probeLspServers(root);
  if (!isLocalProviderAllowed(cfg)) {
    return {
      status: "unavailable",
      reason:
        "Local LSP diagnostics require explicit operator opt-in (BACKSTAGE_ALLOW_LOCAL_PROVIDERS=1 or externalProviders.allowLocal).",
      providers,
      providersUsed: [],
      diagnostics: [],
    };
  }

  const byLang = new Map<string, string[]>();
  for (const rel of filePaths.slice(0, 20)) {
    const lang = detectLanguage(rel);
    const list = byLang.get(lang) ?? [];
    list.push(rel);
    byLang.set(lang, list);
  }

  const providersUsed: string[] = [];
  const diagnostics: LspDiagnostic[] = [];
  const codeActions: LspCodeActionSummary[] = [];

  for (const [lang, files] of byLang) {
    const server = selectLspForLanguage(root, lang);
    if (!server) continue;
    const session = new BoundedLspSession(
      root,
      server.command,
      server.args,
      options.timeoutMs ?? 6_000,
    );
    try {
      await session.start();
      providersUsed.push(server.name);
      const uris: { rel: string; uri: string }[] = [];
      for (const rel of files) {
        const text = source(root, rel);
        if (text === null) continue;
        uris.push({ rel, uri: session.openDocument(rel, text) });
      }
      // Give the server a brief bounded window to publish diagnostics
      await new Promise((r) => setTimeout(r, options.waitMs ?? 350));
      diagnostics.push(...session.diagnostics());
      if (options.includeCodeActions) {
        const line0 = Math.max(0, (options.line ?? 1) - 1);
        for (const item of uris.slice(0, 5)) {
          try {
            codeActions.push(
              ...(await session.codeActions(item.uri, item.rel, line0)),
            );
          } catch {}
        }
      }
    } catch {
      // Graceful fallback
    } finally {
      await session.close();
    }
  }

  if (providersUsed.length === 0) {
    return {
      status: "unavailable",
      reason:
        "No matching language server installed on PATH for the requested files.",
      providers,
      providersUsed: [],
      diagnostics: [],
    };
  }

  return {
    status: "ok",
    providers,
    providersUsed,
    diagnostics,
    ...(options.includeCodeActions ? { codeActions } : {}),
  };
}
