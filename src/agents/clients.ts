import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Client, Config } from "../core/config";
import { digest, json, kit, VERSION } from "../core/io";
import { run } from "../core/process";
import { estimateTokens } from "../core/tokens";
import type { Desired } from "../core/transaction";
import { scan } from "../detection/scan";
import { discoverCommunities } from "../intelligence/graph";
import { selected } from "../registry/catalog";
import { bundles } from "../registry/install";
import {
  distinctCommunities,
  renderCommunitySkill,
  renderRoutingTable,
} from "./generated-skills";
import { renderSubagentsForClient } from "./subagents";

export const clients: Record<
  Client,
  {
    exe: string;
    skills: string;
    rules: string;
    mcp: string;
    mcpFile: string;
    mcpFormat: "toml" | "json";
    serverKey?: "mcpServers" | "servers" | "mcp" | "context_servers";
    userMcpRel?: string;
    docs: string;
  }
> = {
  codex: {
    exe: "codex",
    skills: ".agents/skills",
    rules: "AGENTS.md",
    mcp: "project .codex/config.toml",
    mcpFile: ".codex/config.toml",
    mcpFormat: "toml",
    userMcpRel: ".codex/config.toml",
    docs: "https://developers.openai.com/codex/skills/",
  },
  claude: {
    exe: "claude",
    skills: ".claude/skills",
    rules: "CLAUDE.md",
    mcp: "project .mcp.json",
    mcpFile: ".mcp.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".claude.json",
    docs: "https://code.claude.com/docs/en/skills",
  },
  antigravity: {
    exe: "agy",
    skills: ".agents/skills",
    rules: ".agents/rules/backstage.md",
    mcp: "workspace .agents/mcp_config.json",
    mcpFile: ".agents/mcp_config.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".gemini/antigravity/mcp_config.json",
    docs: "https://antigravity.google/docs/skills",
  },
  copilot: {
    exe: "copilot",
    skills: ".github/skills",
    rules: ".github/copilot-instructions.md",
    mcp: "workspace .vscode/mcp.json",
    mcpFile: ".vscode/mcp.json",
    mcpFormat: "json",
    serverKey: "servers",
    userMcpRel: ".copilot/mcp-config.json",
    docs: "https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions",
  },
  "copilot-cli": {
    exe: "copilot",
    skills: ".github/skills",
    rules: ".github/copilot-instructions.md",
    mcp: "workspace .copilot/mcp-config.json",
    mcpFile: ".copilot/mcp-config.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".copilot/mcp-config.json",
    docs: "https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli",
  },
  cursor: {
    exe: "cursor-agent",
    skills: ".cursor/skills",
    rules: ".cursor/rules/backstage.mdc",
    mcp: "project .cursor/mcp.json",
    mcpFile: ".cursor/mcp.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".cursor/mcp.json",
    docs: "https://docs.cursor.com/context/rules",
  },
  windsurf: {
    exe: "windsurf",
    skills: ".windsurf/skills",
    rules: ".windsurf/rules/backstage.md",
    mcp: "workspace .windsurf/mcp_config.json",
    mcpFile: ".windsurf/mcp_config.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".codeium/windsurf/mcp_config.json",
    docs: "https://docs.windsurf.com/windsurf/cascade/memories",
  },
  opencode: {
    exe: "opencode",
    skills: ".opencode/skills",
    rules: "AGENTS.md",
    mcp: "project opencode.json",
    mcpFile: "opencode.json",
    mcpFormat: "json",
    serverKey: "mcp",
    userMcpRel: ".config/opencode/opencode.json",
    docs: "https://opencode.ai/docs/rules/",
  },
  gemini: {
    exe: "gemini",
    skills: ".gemini/skills",
    rules: "GEMINI.md",
    mcp: "project .gemini/settings.json",
    mcpFile: ".gemini/settings.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".gemini/settings.json",
    docs: "https://geminicli.com/docs/cli/gemini-md/",
  },
  zed: {
    exe: "zed",
    skills: ".agents/skills",
    rules: ".rules",
    mcp: "project .zed/settings.json",
    mcpFile: ".zed/settings.json",
    mcpFormat: "json",
    serverKey: "context_servers",
    userMcpRel: ".config/zed/settings.json",
    docs: "https://zed.dev/docs/ai/mcp",
  },
  cline: {
    exe: "cline",
    skills: ".clinerules/skills",
    rules: ".clinerules/backstage.md",
    mcp: "workspace .cline/mcp_settings.json",
    mcpFile: ".cline/mcp_settings.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".cline/mcp_settings.json",
    docs: "https://docs.cline.bot/mcp/configuring-mcp-servers",
  },
  continue: {
    exe: "cn",
    skills: ".continue/skills",
    rules: ".continue/rules/backstage.md",
    mcp: "project .continue/mcpServers/backstage.json",
    mcpFile: ".continue/mcpServers/backstage.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".continue/config.json",
    docs: "https://docs.continue.dev/customize/deep-dives/mcp",
  },
  kiro: {
    exe: "kiro-cli",
    skills: ".kiro/skills",
    rules: ".kiro/steering/backstage.md",
    mcp: "project .kiro/settings/mcp.json",
    mcpFile: ".kiro/settings/mcp.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".kiro/settings/mcp.json",
    docs: "https://kiro.dev/docs/mcp/",
  },
  kilocode: {
    exe: "kilocode",
    skills: ".kilocode/skills",
    rules: ".kilocode/rules/backstage.md",
    mcp: "project .kilocode/mcp.json",
    mcpFile: ".kilocode/mcp.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".kilocode/mcp.json",
    docs: "https://kilocode.ai/docs/features/mcp/using-mcp-in-kilo-code",
  },
  aider: {
    exe: "aider",
    skills: ".agents/skills",
    rules: "CONVENTIONS.md",
    mcp: "project .aider.mcp.json",
    mcpFile: ".aider.mcp.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".aider.mcp.json",
    docs: "https://aider.chat/docs/usage/conventions.html",
  },
  kimi: {
    exe: "kimi",
    skills: ".kimi/skills",
    rules: "AGENTS.md",
    mcp: "project .kimi/mcp.json",
    mcpFile: ".kimi/mcp.json",
    mcpFormat: "json",
    serverKey: "mcpServers",
    userMcpRel: ".kimi/mcp.json",
    docs: "https://moonshotai.github.io/kimi-cli/",
  },
};
export function probe(root: string, id: Client, cfg?: Config) {
  const a = clients[id],
    r = run(a.exe, ["--version"], root, 3000);
  const help =
    r.status === "pass" ? run(a.exe, ["plugin", "--help"], root, 3000) : null;
  return {
    client: id,
    exe: a.exe,
    skills: a.skills,
    rules: a.rules,
    mcp: a.mcp,
    docs: a.docs,
    version: r.status === "pass" ? r.out.trim() : null,
    cli: r.status,
    pluginCommand:
      help?.status === "pass" && /install|marketplace/.test(help.out),
    activation: "Verify discovery in a client session",
    reviewer: "unverified",
    model: cfg?.model?.[id] ?? "client-selected",
  };
}
export const portable = () =>
  readdirSync(join(kit, "skills"), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        /^[a-z0-9-]+$/.test(entry.name) &&
        existsSync(join(kit, "skills", entry.name, "SKILL.md")),
    )
    .map((entry) => entry.name)
    .sort();
function clientInstruction(
  id: Client,
  skillsDir: string,
  profiles: string[],
  useAgentsImport = false,
) {
  const profileLine = `Active profiles: ${profiles.join(", ")}. Skills live in \`${skillsDir}/\`.`;
  if (id === "cursor")
    return `---\ndescription: Backstage workflow and approval rules\nalwaysApply: true\n---\n\n<!-- backstage:begin v1 -->\n${profileLine}\nRead the Backstage section in AGENTS.md and follow its workflow and approval rules.\n<!-- backstage:end -->\n`;
  if (id === "windsurf")
    return `---\ntrigger: always_on\ndescription: Backstage workflow and approval rules\n---\n\n<!-- backstage:begin v1 -->\n${profileLine}\nRead the Backstage section in AGENTS.md and follow its workflow and approval rules.\n<!-- backstage:end -->\n`;
  if (id === "copilot")
    return `\n<!-- backstage:begin v1 -->\n## Backstage (GitHub Copilot)\n\n${profileLine}\nRead the Backstage section in AGENTS.md and follow its workflow, search, and approval rules.\n<!-- backstage:end -->\n`;
  if (id === "claude")
    return useAgentsImport
      ? `\n<!-- backstage:begin v1 -->\n@AGENTS.md\n<!-- backstage:end -->\n`
      : `\n<!-- backstage:begin v1 -->\n## Backstage (Claude Code)\n\n${profileLine}\nRead the Backstage section in AGENTS.md and follow its workflow and approval rules.\n<!-- backstage:end -->\n`;
  if (id === "gemini")
    return `\n<!-- backstage:begin v1 -->\n## Backstage (Gemini CLI)\n\n${profileLine}\nRead the Backstage section in AGENTS.md and follow its workflow and approval rules.\n<!-- backstage:end -->\n`;
  return `\n<!-- backstage:begin v1 -->\n${profileLine}\nRead the Backstage section in AGENTS.md and follow its workflow and approval rules.\n<!-- backstage:end -->\n`;
}
function complianceLine(cfg: Config) {
  const c = cfg.compliance;
  if (!c) return "";
  const scope = c.frameworks?.length ? c.frameworks.join(", ") : "unconfirmed";
  const a11y = c.accessibility
    ? ` Accessibility baseline: ${c.accessibility}.`
    : "";
  return `\nCompliance scope (backstage.yaml): ${scope}.${a11y} Run backstage compliance scan and backstage accessibility scan before claiming a control is addressed; report gaps and evidence toward controls, never compliance or legal conclusions, and never echo personal data.`;
}
function hygieneLine(cfg: Config) {
  if (!cfg.hygiene) return "";
  return "\nCodebase hygiene: run backstage hygiene scan before removing code, files, or dependencies; remove only batches from a reviewed backstage hygiene plan under a critical hygiene-cleanup task, and never run upstream fix modes without review.";
}
function specLine(cfg: Config) {
  if (!cfg.spec) return "";
  const layout = cfg.spec.layout ? ` (${cfg.spec.layout} layout)` : "";
  return `\nSpec-driven development${layout}: for behavior changes, interview until scope is clear, then propose a change with spec deltas; run backstage spec validate and backstage spec analyze before implementing, implement only tasks from an approved change and check each one off with evidence, verify against its scenarios, and merge into the specs of record only through a reviewed backstage spec archive digest.`;
}
function readmeLine(cfg: Config) {
  if (!cfg.readme) return "";
  return "\nREADME: when a change alters install, usage, configuration, scripts, license, runtime versions, or CI, update the README in the same change; run backstage readme scan before finishing, take commands and badges only from backstage readme facts and backstage readme badges, refresh <!-- backstage:readme:<name> --> blocks only through a reviewed backstage readme sync digest, and never overwrite hand-written README prose.";
}
export function desired(root: string, cfg: Config): Desired {
  const facts = scan(root, cfg.exclude, cfg.spec, cfg.preview),
    profiles = [...new Set([...facts.profiles, ...cfg.profiles])].filter(
      (p) => !cfg.disableProfiles.includes(p),
    );
  const skills = [...new Set(cfg.skills)].filter(
    (s) => !cfg.disableSkills.includes(s),
  );
  const available = portable();
  const result: Desired = {},
    scripts = facts.boundaries
      .filter((b) => b.path === ".")
      .flatMap((b) => b.scripts);
  for (const id of skills)
    if (!available.includes(id)) throw Error(`Unknown Backstage skill: ${id}`);
  const communities = cfg.generatedSkills
    ? distinctCommunities(discoverCommunities(root))
    : [];
  const routingTable = cfg.generatedSkills
    ? renderRoutingTable(communities)
    : "";
  const modelPrefs = Object.entries(cfg.model)
    .filter(([, val]) => Boolean(val))
    .map(([client, val]) => `${client}=${val}`)
    .join(", ");
  const body =
    "\n<!-- backstage:begin v1 -->\n## Backstage\n\nProject profiles: " +
    profiles.join(", ") +
    ".\nDiscovered root scripts: " +
    (scripts.join(", ") || "none") +
    "." +
    (modelPrefs ? `\nPreferred models (client-selected): ${modelPrefs}.` : "") +
    '\nBefore broad search or edits on a non-trivial request, run backstage route "<request>" (or MCP route_task) and follow its engines, skills and gates; skip it for trivial reads.' +
    "\nUse backstage workflows inspect <name> for the relevant procedure. Search locally, confirm matches in source, and run the project checks. For material UI changes, review a standalone HTML preview and record approval of its digest before editing the application. Record unavailable evidence." +
    complianceLine(cfg) +
    hygieneLine(cfg) +
    specLine(cfg) +
    readmeLine(cfg) +
    routingTable +
    "\n<!-- backstage:end -->\n";
  if (cfg.agents.length) result["AGENTS.md"] = { kind: "section", value: body };
  for (const id of cfg.agents) {
    const a = clients[id];
    if (a.rules !== "AGENTS.md") {
      result[a.rules] = {
        kind: "section",
        value: clientInstruction(
          id,
          a.skills,
          profiles,
          Boolean(cfg.generatedSkills),
        ),
      };
    }
    for (const name of skills) {
      result[`${a.skills}/${name}/SKILL.md`] = {
        kind: "file",
        value: readFileSync(join(kit, "skills", name, "SKILL.md"), "utf8"),
      };
    }
    for (const community of communities) {
      result[`${a.skills}/${community.id}/SKILL.md`] = {
        kind: "file",
        value: renderCommunitySkill(community),
      };
    }
    if (cfg.subagents) {
      for (const agentFile of renderSubagentsForClient(id)) {
        result[agentFile.path] = {
          kind: "file",
          value: agentFile.content,
        };
      }
    }
  }
  if (cfg.localMcp) {
    const portableArgs = ["mcp", "serve"];
    for (const id of cfg.agents) {
      const a = clients[id];
      if (a.mcpFormat === "toml") {
        result[a.mcpFile] = {
          kind: "section",
          value:
            "\n# backstage:begin v1\n[mcp_servers.backstage-local]\ncommand = " +
            JSON.stringify("backstage") +
            "\nargs = " +
            JSON.stringify(portableArgs) +
            "\n# backstage:end\n",
        };
      } else {
        const serverPayload =
          id === "opencode"
            ? { type: "local", command: ["backstage", ...portableArgs] }
            : id === "copilot" || id === "copilot-cli"
              ? { type: "stdio", command: "backstage", args: portableArgs }
              : id === "zed"
                ? { command: { path: "backstage", args: portableArgs } }
                : { command: "backstage", args: portableArgs };
        result[a.mcpFile] = {
          kind: "server",
          serverKey: a.serverKey ?? "mcpServers",
          value: JSON.stringify(serverPayload),
        };
      }
    }
  }
  const upstream = bundles(root).filter((b) => cfg.dependencies.includes(b.id));
  for (const b of upstream) {
    const executable = new Set(b.executable ?? []);
    for (const agent of cfg.agents) {
      for (const [f, value] of Object.entries(b.files)) {
        const path = `${clients[agent].skills}/${b.name}/${f}`;
        if (result[path] && result[path].value !== value)
          throw Error(`Two origins provide ${path}`);
        result[path] = {
          kind: "file",
          value,
          ...(executable.has(f) ? { executable: true } : {}),
        };
      }
    }
  }
  result["backstage.lock"] = {
    kind: "file",
    value: json({
      version: 1,
      kit: VERSION,
      agents: cfg.agents,
      profiles,
      skills,
      bundles: upstream.map((b) => ({
        id: b.id,
        name: b.name,
        revision: b.revision,
      })),
      sources: selected(cfg, profiles).map((s) => ({
        id: s.id,
        source: s.source,
        revision: s.revision,
      })),
    }),
  };
  return result;
}

/**
 * Optional user-level MCP configuration preview/apply (`--scope user`).
 * Preserves all existing user settings and requires explicit `--apply --approve <digest>`
 * before touching any file under the user's home directory.
 */
export function syncUserMcp(
  agentList: Client[],
  options: { home?: string; apply?: boolean; approve?: string } = {},
) {
  const home = options.home ?? homedir();
  const portableArgs = ["mcp", "serve"];
  const planned: {
    client: Client;
    path: string;
    action: "create" | "modify" | "unchanged";
    next: string;
  }[] = [];

  for (const id of agentList) {
    const a = clients[id];
    if (!a.userMcpRel) continue;
    const fullPath = join(home, a.userMcpRel);
    const before = existsSync(fullPath) ? readFileSync(fullPath, "utf8") : null;
    let next: string;
    if (a.mcpFormat === "toml") {
      const section =
        "# backstage:begin v1\n[mcp_servers.backstage-local]\ncommand = " +
        JSON.stringify("backstage") +
        "\nargs = " +
        JSON.stringify(portableArgs) +
        "\n# backstage:end\n";
      const existing = before ?? "";
      const markerRe = /# backstage:begin v1[\s\S]*?# backstage:end\n?/g;
      next = markerRe.test(existing)
        ? existing.replace(markerRe, section)
        : `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}\n${section}`;
    } else {
      const key = a.serverKey ?? "mcpServers";
      let obj: Record<string, unknown> = {};
      if (before !== null) {
        try {
          const parsed = JSON.parse(before);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            obj = parsed as Record<string, unknown>;
          }
        } catch {
          continue;
        }
      }
      const bucket =
        obj[key] && typeof obj[key] === "object" && !Array.isArray(obj[key])
          ? { ...(obj[key] as Record<string, unknown>) }
          : {};
      bucket["backstage-local"] =
        id === "opencode"
          ? { type: "local", command: ["backstage", ...portableArgs] }
          : id === "copilot" || id === "copilot-cli"
            ? { type: "stdio", command: "backstage", args: portableArgs }
            : id === "zed"
              ? { command: { path: "backstage", args: portableArgs } }
              : { command: "backstage", args: portableArgs };
      next = json({ ...obj, [key]: bucket });
    }
    const action =
      before === null ? "create" : before === next ? "unchanged" : "modify";
    planned.push({ client: id, path: fullPath, action, next });
  }

  const approval = digest(
    json(planned.map((p) => [p.client, p.path, p.action, digest(p.next)])),
  );

  if (options.apply) {
    if (options.approve !== approval) {
      throw Error(
        `Review user-scope MCP plan and supply --approve ${approval}`,
      );
    }
    for (const item of planned) {
      if (item.action === "unchanged") continue;
      mkdirSync(dirname(item.path), { recursive: true });
      writeFileSync(item.path, item.next, "utf8");
    }
  }

  return {
    scope: "user" as const,
    status: options.apply ? "applied" : "preview",
    approval,
    entries: planned.map(({ client, path, action }) => ({
      client,
      path,
      action,
    })),
  };
}

/**
 * Renders the managed instruction text each configured client loads at startup (its
 * own rules section plus the AGENTS.md section it reads or imports) and measures it
 * with the offline `estimateTokens` heuristic. Read-only. The numbers are estimates,
 * not a model tokenizer's count.
 */
export function bootstrapTokens(root: string, cfg: Config) {
  const d = desired(root, cfg);
  const agents = d["AGENTS.md"]?.value ?? "";
  const target = cfg.orchestration?.context?.bootstrapTokens ?? 500;
  return {
    source: "estimate" as const,
    method:
      "estimateTokens heuristic (characters and words), not a model tokenizer",
    target,
    clients: cfg.agents.map((id) => {
      const rules = clients[id].rules;
      const own = rules === "AGENTS.md" ? "" : (d[rules]?.value ?? "");
      const readsAgents = rules === "AGENTS.md" || own.includes("AGENTS.md");
      const text = own + (readsAgents ? agents : "");
      const tokens = estimateTokens(text);
      return {
        client: id,
        files: [
          ...(rules === "AGENTS.md" ? [] : [rules]),
          ...(readsAgents ? ["AGENTS.md"] : []),
        ],
        chars: text.length,
        tokens,
        withinTarget: tokens <= target,
        source: "estimate" as const,
      };
    }),
  };
}
