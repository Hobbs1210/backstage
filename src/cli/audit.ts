import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { read, scoped } from "../core/io";
import { executable } from "../core/process";
import { resolveStoreRoot } from "../intelligence/graph";
import { withStoreReadOnly } from "../storage/db";

export interface ConfigAuditFinding {
  severity: "error" | "warn" | "info";
  category:
    | "dead-path"
    | "missing-script"
    | "stale-symbol"
    | "bloat"
    | "hook-runtime";
  file: string;
  detail: string;
}

export interface ConfigAuditResult {
  status: "pass" | "warn" | "fail";
  filesAudited: string[];
  findings: ConfigAuditFinding[];
}

const MAX_LINES_WARN = 350;
const MAX_BYTES_WARN = 20_000;

function collectAgentFiles(root: string): string[] {
  const candidates = [
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    ".github/copilot-instructions.md",
    ".windsurfrules",
    ".cursor/rules/backstage.mdc",
    ".claude/settings.json",
    ".codex/config.toml",
  ];
  const found: string[] = [];
  for (const rel of candidates) {
    try {
      if (existsSync(scoped(root, rel))) found.push(rel);
    } catch {}
  }

  const dirs = [
    ".claude/agents",
    ".github/agents",
    ".codex/agents",
    ".cursor/rules",
  ];
  for (const dir of dirs) {
    try {
      const abs = scoped(root, dir);
      if (!existsSync(abs)) continue;
      for (const name of readdirSync(abs).sort()) {
        const rel = `${dir}/${name}`;
        if (/\.(md|mdc|toml|json)$/i.test(name) && !found.includes(rel)) {
          found.push(rel);
        }
      }
    } catch {}
  }
  return found;
}

function loadPackageScripts(root: string): Set<string> | null {
  const raw = read(root, "package.json");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> };
    return new Set(Object.keys(parsed.scripts ?? {}));
  } catch {
    return null;
  }
}

function loadIndexedSymbols(root: string): Set<string> | null {
  const { storeRoot } = resolveStoreRoot(root);
  return withStoreReadOnly(storeRoot, (db) => {
    const rows = db.query("SELECT DISTINCT name FROM symbols").all() as {
      name: string;
    }[];
    return new Set(rows.map((r) => r.name));
  });
}

function auditClaudeHooks(
  root: string,
  rel: string,
  content: string,
  findings: ConfigAuditFinding[],
) {
  try {
    const parsed = JSON.parse(content) as {
      hooks?: Record<
        string,
        { hooks?: { command?: string; type?: string }[] }[]
      >;
    };
    const hooks = parsed.hooks;
    if (!hooks || typeof hooks !== "object") return;
    for (const [event, groups] of Object.entries(hooks)) {
      if (!Array.isArray(groups)) continue;
      for (const group of groups) {
        for (const h of group.hooks ?? []) {
          const cmd = h.command?.trim();
          if (!cmd) continue;
          const firstToken = cmd.split(/\s+/)[0]?.replace(/^["']|["']$/g, "");
          if (!firstToken) continue;
          if (firstToken.startsWith("./") || firstToken.startsWith("/")) {
            const target = firstToken.startsWith("./")
              ? join(root, firstToken.slice(2))
              : firstToken;
            if (!existsSync(target)) {
              findings.push({
                severity: "error",
                category: "hook-runtime",
                file: rel,
                detail: `Hook ${event} invokes missing binary/script "${firstToken}"`,
              });
            }
          } else if (!executable(firstToken, root)) {
            findings.push({
              severity: "warn",
              category: "hook-runtime",
              file: rel,
              detail: `Hook ${event} command "${firstToken}" is not currently executable on PATH`,
            });
          }
        }
      }
    }
  } catch {
    findings.push({
      severity: "error",
      category: "hook-runtime",
      file: rel,
      detail: "Invalid JSON in hook configuration",
    });
  }
}

/**
 * Audits agent instruction files, generated skills, sub-agents, and hook configs
 * against the live repository state (dead paths, missing scripts, stale symbols,
 * instruction bloat, and non-executable hooks).
 */
export function auditAgentConfig(root: string): ConfigAuditResult {
  const filesAudited = collectAgentFiles(root);
  const findings: ConfigAuditFinding[] = [];
  const scripts = loadPackageScripts(root);
  const symbols = loadIndexedSymbols(root);

  for (const rel of filesAudited) {
    let content = "";
    let size = 0;
    try {
      const abs = scoped(root, rel);
      const st = statSync(abs);
      if (!st.isFile()) continue;
      size = st.size;
      content = readFileSync(abs, "utf8");
    } catch {
      continue;
    }

    if (rel === ".claude/settings.json") {
      auditClaudeHooks(root, rel, content, findings);
      continue;
    }

    const lineCount = content.split(/\r?\n/).length;
    if (lineCount > MAX_LINES_WARN || size > MAX_BYTES_WARN) {
      findings.push({
        severity: "warn",
        category: "bloat",
        file: rel,
        detail: `Instruction file is large (${lineCount} lines, ${size} bytes); keep under ${MAX_LINES_WARN} lines to avoid prompt tax`,
      });
    }

    // Check backticked repo paths
    const seenPaths = new Set<string>();
    for (const m of content.matchAll(
      /`((?:src|lib|app|packages|docs|schemas|registry|scripts|tests)\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)`/g,
    )) {
      const refPath = m[1];
      if (!refPath || refPath.includes("*") || seenPaths.has(refPath)) continue;
      seenPaths.add(refPath);
      try {
        if (!existsSync(scoped(root, refPath))) {
          findings.push({
            severity: "error",
            category: "dead-path",
            file: rel,
            detail: `Referenced path "${refPath}" does not exist`,
          });
        }
      } catch {}
    }

    // Check referenced npm/bun scripts
    if (scripts) {
      const seenScripts = new Set<string>();
      for (const m of content.matchAll(
        /`(?:bun|npm|pnpm|yarn)\s+run\s+([a-zA-Z0-9:_-]+)`/g,
      )) {
        const scriptName = m[1];
        if (!scriptName || seenScripts.has(scriptName)) continue;
        seenScripts.add(scriptName);
        if (!scripts.has(scriptName)) {
          findings.push({
            severity: "error",
            category: "missing-script",
            file: rel,
            detail: `Referenced script "${scriptName}" is not defined in package.json`,
          });
        }
      }
    }

    // Check explicit symbol citations (`symbolName()`) when SQLite index exists
    if (symbols && symbols.size > 0) {
      const seenSyms = new Set<string>();
      for (const m of content.matchAll(/`([A-Za-z_][A-Za-z0-9_]{3,})\(\)`/g)) {
        const sym = m[1];
        if (!sym || seenSyms.has(sym)) continue;
        seenSyms.add(sym);
        if (!symbols.has(sym)) {
          findings.push({
            severity: "info",
            category: "stale-symbol",
            file: rel,
            detail: `Referenced symbol "${sym}()" was not found in the indexed codebase`,
          });
        }
      }
    }
  }

  const hasError = findings.some((f) => f.severity === "error");
  const hasWarn = findings.some((f) => f.severity === "warn");
  return {
    status: hasError ? "fail" : hasWarn ? "warn" : "pass",
    filesAudited,
    findings,
  };
}
