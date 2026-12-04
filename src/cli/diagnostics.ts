import { existsSync } from "node:fs";
import { clients } from "../agents/clients";
import { ALL_CLIENTS, type Client } from "../core/config";
import { atomic, json, locked, read, scoped, VERSION } from "../core/io";
import { executable, redact } from "../core/process";

const clientHints: Record<Client, string[]> = {
  codex: [".codex", "AGENTS.md"],
  claude: [".claude", "CLAUDE.md", ".mcp.json"],
  antigravity: [".agents/rules", ".agents/mcp_config.json"],
  copilot: [
    ".github/copilot-instructions.md",
    ".github/skills",
    ".vscode/mcp.json",
  ],
  "copilot-cli": [
    ".copilot/mcp-config.json",
    ".github/copilot-instructions.md",
  ],
  cursor: [".cursor"],
  windsurf: [".windsurf"],
  opencode: [".opencode", "opencode.json"],
  gemini: [".gemini", "GEMINI.md"],
  zed: [".zed", ".rules"],
  cline: [".clinerules", ".cline"],
  continue: [".continue"],
  kiro: [".kiro"],
  kilocode: [".kilocode"],
  aider: ["CONVENTIONS.md", ".aider.mcp.json"],
  kimi: [".kimi"],
};

export function detectClients(root: string): {
  detected: Client[];
  reasons: Record<string, string[]>;
} {
  const detected: Client[] = [];
  const reasons: Record<string, string[]> = {};
  for (const id of ALL_CLIENTS) {
    const found: string[] = [];
    if (executable(clients[id].exe, root)) found.push(`cli:${clients[id].exe}`);
    for (const hint of clientHints[id]) {
      if (existsSync(scoped(root, hint))) found.push(`path:${hint}`);
    }
    if (found.length) {
      detected.push(id);
      reasons[id] = found;
    }
  }
  if (!detected.length) {
    detected.push("codex");
    reasons.codex = ["default-fallback"];
  }
  return { detected, reasons };
}

export function checkGitignore(root: string): {
  exists: boolean;
  ignored: boolean;
  path: string;
} {
  const content = read(root, ".gitignore");
  if (content === null)
    return { exists: false, ignored: false, path: ".gitignore" };
  const ignored = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .some(
      (l) =>
        !l.startsWith("#") &&
        (l === ".backstage" ||
          l === ".backstage/" ||
          l === "/.backstage" ||
          l === "/.backstage/" ||
          l === ".backstage/**"),
    );
  return { exists: true, ignored, path: ".gitignore" };
}

export function ensureGitignore(root: string, apply: boolean) {
  const state = checkGitignore(root);
  if (state.ignored) return { ...state, changed: false, applied: false };
  if (apply) {
    locked(root, () => {
      const current = read(root, ".gitignore") ?? "";
      const sep = current.length && !current.endsWith("\n") ? "\n" : "";
      atomic(root, ".gitignore", `${current}${sep}.backstage/\n`);
    });
  }
  return { ...state, ignored: apply, changed: true, applied: apply };
}

export function writeDiagnosticsBundle(
  root: string,
  payload: Record<string, unknown>,
  write: boolean,
) {
  const safe = JSON.parse(
    redact(
      json({
        generatedAt: new Date().toISOString(),
        backstage: VERSION,
        platform: process.platform,
        arch: process.arch,
        bun: Bun.version,
        ...payload,
      }),
    ),
  );
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const rel = `.backstage/diagnostics/bundle-${stamp}.json`;
  if (write) {
    locked(root, () => {
      atomic(root, rel, json(safe));
    });
  }
  return { bundlePath: write ? rel : null, bundle: safe };
}
