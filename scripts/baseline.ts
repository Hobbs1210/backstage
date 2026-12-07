#!/usr/bin/env bun
/**
 * Phase 0 baseline: a machine-readable inventory of the checked-out commit, computed
 * from the code and registries (not from documentation), plus a capability
 * classification for every Backstage 2 capability and a reconciliation of the
 * counts that the documentation states.
 *
 * Usage: bun scripts/baseline.ts [--write] [--tests]
 *   --write  write docs/backstage-2/baseline.json
 *   --tests  also run `bun test` and record pass/fail/skip counts
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clients } from "../src/agents/clients";
import { exposedTools, mcpWriteTools } from "../src/agents/mcp";
import { TOP_COMMANDS } from "../src/cli/completions";
import { ALL_CLIENTS } from "../src/core/config";
import { kit } from "../src/core/io";
import { engines, validateEngines } from "../src/orchestration/engines";
import { STORE_SCHEMA_VERSION } from "../src/storage/db";
import {
  AGENT_HOOK_EVENTS,
  AGENT_HOOK_MODES,
} from "../src/workflows/agent-hooks";

const root = kit;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const json = <T>(rel: string) => JSON.parse(read(rel)) as T;
const sh = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 600_000,
  });
  return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
};

const sources = json<
  { id: string; revision: string; license: string; kind: string }[]
>("registry/sources.json");
const workflows = json<{ id: string; group: string }[]>(
  "registry/workflows.json",
);
const presets = json<Record<string, unknown>>("registry/presets.json");
const profiles = json<Record<string, unknown>>("registry/profiles.json");
const skillDirs = readdirSync(join(root, "skills"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith("backstage-"))
  .map((d) => d.name);
const daemonEndpoints = [
  ...read("src/daemon/server.ts").matchAll(/url\.pathname === "([^"]+)"/g),
].map((m) => m[1]);
const testFiles = readdirSync(join(root, "tests")).filter((f) =>
  f.endsWith(".test.ts"),
);
const adapters = Object.keys(clients);
// Clients with a row in the README's documented, fixture-tested adapter table.
const readmeText = read("README.md");
const tableStart = readmeText.indexOf("## Supported AI Coding Clients");
const documentedAdapters = readmeText
  .slice(tableStart, readmeText.indexOf("> [!NOTE]", tableStart))
  .split("\n")
  .filter((l) => /^\| \*\*/.test(l)).length;

const actual = {
  skills: skillDirs.length,
  workflows: workflows.length,
  presets: Object.keys(presets).length,
  profiles: Object.keys(profiles).length,
  sources: sources.length,
  clients: ALL_CLIENTS.length,
  clientAdapters: adapters.length,
  documentedClientAdapters: documentedAdapters,
  mcpReadTools: exposedTools(false).length,
  mcpWriteTools: mcpWriteTools.length,
  mcpToolsListBytes: Buffer.byteLength(
    JSON.stringify({ tools: exposedTools(false) }),
  ),
  cliTopCommands: TOP_COMMANDS.length,
  engines: engines.length,
  hookModes: AGENT_HOOK_MODES.length,
  hookEvents: AGENT_HOOK_EVENTS.length,
  daemonEndpoints: daemonEndpoints.length,
  storeSchemaVersion: STORE_SCHEMA_VERSION,
  testFiles: testFiles.length,
};

// Counts the documentation states, reconciled against the actual values.
const docFiles = [
  "README.md",
  ...readdirSync(join(root, "docs"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => `docs/${f}`),
];
const claims: {
  file: string;
  claim: string;
  stated: number;
  actual: number;
  consistent: boolean;
}[] = [];
const patterns: [RegExp, keyof typeof actual][] = [
  [/(\d{3})\s+(?:built-in\s+)?(?:portable\s+)?skills\b/gi, "skills"],
  [/(\d+)\s+(?:curated\s+)?presets\b/gi, "presets"],
  [/(\d+)\s+profiles\b/gi, "profiles"],
  [
    /(\d+)\s+(?:upstream\s+)?(?:registry\s+)?(?:SHA-)?pinned(?:\s+upstream)?\s+sources\b/gi,
    "sources",
  ],
  [/(\d+)\s+AI\s+(?:coding\s+)?clients\b/gi, "documentedClientAdapters"],
  [/(\d+)\s+read-only\s+(?:MCP\s+)?tools\b/gi, "mcpReadTools"],
];
for (const f of docFiles) {
  const text = read(f);
  for (const [re, key] of patterns)
    for (const m of text.matchAll(re)) {
      const stated = Number(m[1]);
      claims.push({
        file: f,
        claim: m[0],
        stated,
        actual: actual[key],
        consistent: stated === actual[key],
      });
    }
}

type Status =
  | "implemented-tested"
  | "implemented-unverified"
  | "documented-only"
  | "partial"
  | "absent"
  | "deprecated";
const cap = (
  capability: string,
  status: Status,
  evidence: string[],
  note?: string,
) => ({
  capability,
  status,
  evidence: evidence.map((e) => ({
    path: e,
    exists: existsSync(join(root, e.split(":")[0])),
  })),
  ...(note ? { note } : {}),
});
const capabilities = [
  cap("Transactions, journal, rollback, recover", "implemented-tested", [
    "src/core/transaction.ts",
    "tests/recovery.test.ts",
  ]),
  cap(
    "Digest-bound human approvals (design/architecture/critical)",
    "implemented-tested",
    ["src/workflows/tasks.ts", "tests/approval-signing.test.ts"],
  ),
  cap("SQLite/FTS5 index, hybrid search, impact", "implemented-tested", [
    "src/storage/db.ts",
    "src/intelligence/graph.ts",
    "tests/intelligence.test.ts",
  ]),
  cap("Local MCP server (read-only default)", "implemented-tested", [
    "src/agents/mcp.ts",
    "tests/parity-fences.test.ts",
  ]),
  cap("Agent lifecycle hooks", "implemented-tested", [
    "src/workflows/agent-hooks.ts",
    "tests/agents.test.ts",
  ]),
  cap("Intent router and risk classifier", "implemented-tested", [
    "src/orchestration/router.ts",
    "tests/orchestration.test.ts",
  ]),
  cap("Shared lifecycle DAG, checkpoints, resume", "implemented-tested", [
    "src/orchestration/lifecycle.ts",
    "src/orchestration/run.ts",
    "tests/orchestration.test.ts",
  ]),
  cap(
    "27-engine declarative registry",
    "implemented-tested",
    ["registry/engines.json", "src/orchestration/engines.ts"],
    "2 pilot engines executed end to end in tests; 25 are recipes (routed and composed)",
  ),
  cap(
    "Elephant-Goldfish review resolution protocol",
    "implemented-tested",
    ["src/orchestration/review.ts", "tests/orchestration.test.ts"],
    "fresh-context isolation is recorded from client evidence; no real-client fresh review observed in this increment",
  ),
  cap(
    "Elephant-Goldfish upstream plugin",
    "implemented-unverified",
    ["registry/sources.json"],
    "pinned; Codex plugin plan observed earlier; pin is 14 commits behind upstream HEAD",
  ),
  cap(
    "Agent Reach research provider",
    "implemented-tested",
    ["src/orchestration/research.ts", "tests/research.test.ts"],
    "fixture provider tested; the agent-reach CLI was not installed or run",
  ),
  cap(
    "MiroFish simulation provider",
    "partial",
    ["src/orchestration/simulation.ts", "tests/simulation.test.ts"],
    "interface, policy and fixture provider tested; no MiroFish provider installed, started or verified",
  ),
  cap(
    "Universal tool gateway",
    "implemented-tested",
    ["src/orchestration/gateway.ts", "tests/gateway.test.ts"],
    "built-in tools and read-only CLI probes; external MCP server proxying not implemented",
  ),
  cap(
    "Code Mode (pipeline broker)",
    "implemented-tested",
    ["src/orchestration/codemode.ts", "tests/gateway.test.ts"],
    "declarative pipelines only; model-written code fails closed (no verified isolation)",
  ),
  cap(
    "Strix authorized assessment",
    "partial",
    ["src/security/assessment.ts", "tests/security-assessment.test.ts"],
    "authorization, planning and SARIF import tested; Strix never executed",
  ),
  cap(
    "Motion skills (emil-design-eng, improve-animations, review-animations)",
    "implemented-unverified",
    ["registry/sources.json"],
    "pinned and routed; not staged or run in a client",
  ),
  cap(
    "Godot game providers",
    "implemented-unverified",
    ["registry/sources.json", "skills/backstage-game/SKILL.md"],
    "pinned references and routing; no Godot project built or exported",
  ),
  cap(
    "Lemo Opuscar creative media",
    "implemented-unverified",
    ["registry/sources.json", "skills/backstage-creative-media/SKILL.md"],
    "pinned reference; not installed or rendered",
  ),
  cap(
    "Client capability matrix and doctor",
    "implemented-tested",
    ["src/agents/capabilities.ts", "tests/agents.test.ts"],
    "MCP handshake is real; authenticated client sessions not exercised",
  ),
  cap("Consultation receipts and policy modes", "implemented-tested", [
    "src/orchestration/receipts.ts",
    "src/workflows/agent-hooks.ts",
  ]),
  cap("Skill readiness tracking", "implemented-tested", [
    "src/orchestration/skills.ts",
  ]),
  cap(
    "Unified Studio (read-only pilot)",
    "partial",
    ["src/studio/server.ts", "tests/studio.test.ts"],
    "P1 pilot: read-only modules; P2 portfolio modules absent",
  ),
  cap(
    "Routing benchmark",
    "implemented-tested",
    ["benchmarks/fixtures/routing.json", "src/orchestration/benchmark.ts"],
    "implementer-labeled fixtures",
  ),
  cap(
    "Real-client acceptance (Codex, Claude Code, Antigravity)",
    "absent",
    [],
    "requires authenticated client sessions",
  ),
  cap(
    "Execution-mode benchmarks A-H across clients",
    "absent",
    [],
    "requires real clients and models",
  ),
  cap(
    "Stageshow / Product Showcase Engine",
    "absent",
    [],
    "explicitly excluded by the plan",
  ),
];

const commit = sh("git", ["rev-parse", "HEAD"]).out;
const status = sh("git", ["status", "--porcelain"]).out;
let tests: Record<string, unknown> | undefined;
if (process.argv.includes("--tests")) {
  const r = sh("bun", ["test"]);
  const n = (re: RegExp) => Number(r.out.match(re)?.[1] ?? Number.NaN);
  tests = {
    exit: r.status,
    pass: n(/(\d+) pass/),
    fail: n(/(\d+) fail/),
    skip: n(/(\d+) skip/),
  };
}
const baseline = {
  schema: "backstage.baseline/v1",
  generatedAt: new Date().toISOString(),
  repository: {
    commit,
    branch: sh("git", ["rev-parse", "--abbrev-ref", "HEAD"]).out,
    workingTree: status
      ? `${status.split("\n").length} changed paths`
      : "clean",
  },
  toolchain: {
    bun: Bun.version,
    enginesFloor: json<{ engines: { bun: string } }>("package.json").engines
      .bun,
    git: sh("git", ["--version"]).out,
    typescript: json<{ devDependencies: Record<string, string> }>(
      "package.json",
    ).devDependencies.typescript,
    biome: json<{ devDependencies: Record<string, string> }>("package.json")
      .devDependencies["@biomejs/biome"],
    platform: `${process.platform}/${process.arch}`,
  },
  inventory: {
    counts: actual,
    clients: {
      all: [...ALL_CLIENTS],
      primary: ["codex", "claude", "antigravity"],
      adapters,
    },
    hookModes: AGENT_HOOK_MODES,
    daemonEndpoints,
    testFiles,
    engineRegistry: validateEngines(),
    sources: sources.map((s) => ({
      id: s.id,
      kind: s.kind,
      revision: s.revision,
      license: s.license,
    })),
  },
  reconciliation: {
    inconsistent: claims.filter((c) => !c.consistent),
    checked: claims.length,
    note: "README documents 8 primary client adapters with tables; ALL_CLIENTS accepts 16 client ids. Counts in docs must match the code-derived values above.",
  },
  capabilities,
  ...(tests ? { tests } : {}),
};

if (process.argv.includes("--write")) {
  writeFileSync(
    join(root, "docs/backstage-2/baseline.json"),
    `${JSON.stringify(baseline, null, 2)}\n`,
  );
  console.log("wrote docs/backstage-2/baseline.json");
} else console.log(JSON.stringify(baseline, null, 2));
