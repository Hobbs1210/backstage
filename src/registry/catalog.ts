import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import presetMap from "../../registry/presets.json";
import profileMap from "../../registry/profiles.json";
import sources from "../../registry/sources.json";
import type { Config } from "../core/config";
import { gitArgs, gitEnv, kit } from "../core/io";
import { executable, run } from "../core/process";

export type SourceEntry = (typeof sources)[number] & {
  bundlePolicy?: {
    allowStage: boolean;
    reason?: string;
    allowUnlicensedSkills?: string[];
  };
  plugin?: {
    package: string;
    guide: string;
    verifiedClients: string[];
  };
  model?: {
    repo: string;
    cacheDir: string;
    revision: string;
    file: string;
  };
};
export const catalog = sources as SourceEntry[];
export const profileCatalog = profileMap as Record<
  string,
  { description: string; dependencies: string[] }
>;
export const skillPresets = presetMap as Record<
  string,
  { description: string; skills: string[] }
>;
export const bins: Record<string, string> = {
  "agent-browser": "agent-browser",
  "playwright-cli": "playwright-cli",
  cocoindex: "ccc",
  "codebase-memory": "codebase-memory-mcp",
  "ast-grep": "ast-grep",
  ripgrep: "rg",
  oha: "oha",
  hyperfine: "hyperfine",
  mermaid: "mmdc",
  cspell: "cspell",
  markdownlint: "markdownlint-cli2",
  pandoc: "pandoc",
  lychee: "lychee",
  skills: "skills",
  knip: "knip",
  fallow: "fallow",
  jscpd: "jscpd",
  atlas: "atlas",
  "dotnet-unused": "dotnet-unused",
  vulture: "vulture",
  deptry: "deptry",
  staticcheck: "staticcheck",
  "cargo-machete": "cargo-machete",
  "agent-reach": "agent-reach",
  strix: "strix",
  godot: "godot",
};
const web = [
  "react",
  "nextjs",
  "tanstack-start",
  "angular",
  "blazor",
  "solid",
  "solidstart",
  "svelte",
  "sveltekit",
  "preact",
  "astro",
  "remix",
  "vue",
  "nuxt",
  "html",
];
export function selected(cfg: Config, profiles: string[]) {
  const ids = new Set(["ripgrep", ...cfg.dependencies]);
  for (const id of ids) entry(id);
  for (const p of profiles) {
    const def = profileCatalog[p];
    if (def) for (const dep of def.dependencies) ids.add(dep);
  }
  if (profiles.includes("performance")) {
    ids.add("hyperfine");
    if (
      profiles.some((p) =>
        [
          "node",
          "bun",
          "dotnet",
          "rust",
          "python",
          "go",
          "java",
          "elysia",
        ].includes(p),
      )
    )
      ids.add("oha");
    for (const [p, id] of [
      ["dotnet", "dotnet-performance"],
      ["bun", "bun-benchmark"],
      ["sql-server", "mssql-performance"],
    ])
      if (profiles.includes(p)) ids.add(id);
    if (web.some((p) => profiles.includes(p))) ids.add("web-quality");
  }
  if (profiles.includes("hygiene")) {
    if (profiles.some((p) => ["node", "bun", "typescript", ...web].includes(p)))
      for (const id of ["knip", "fallow"]) ids.add(id);
    if (profiles.some((p) => ["dotnet", "aspnet", "blazor"].includes(p)))
      ids.add("dotnet-unused");
    if (profiles.includes("python"))
      for (const id of ["vulture", "deptry"]) ids.add(id);
    if (profiles.includes("go")) ids.add("staticcheck");
    if (profiles.includes("rust")) ids.add("cargo-machete");
    if (
      profiles.some((p) =>
        ["sql-server", "prisma", "drizzle", "ef-core"].includes(p),
      )
    )
      ids.add("atlas");
  }
  if (profiles.includes("openspec")) ids.add("openspec");
  if (profiles.includes("spec-kit")) ids.add("spec-kit");
  return catalog.filter((s) => ids.has(s.id));
}
export function entry(id: string): SourceEntry {
  const s = catalog.find((x) => x.id === id);
  if (!s) throw Error(`Unknown registry ID: ${id}`);
  return s;
}
export function pluginCatalog() {
  return catalog.filter(
    (s) => Boolean(s.plugin) || s.manifests.some((m) => m.includes("plugin")),
  );
}
export const npmTools = [
  "skills",
  "cspell",
  "markdownlint",
  "playwright-cli",
  "mermaid",
];
export function inspect(root: string, id: string) {
  const s = entry(id),
    bin = bins[id],
    found = bin ? executable(bin, root) : null;
  const strategy =
    s.installation?.strategy ??
    (npmTools.includes(id)
      ? "isolated npm ci from bundled integrity lock"
      : s.plugin
        ? `native full plugin (${s.plugin.package}); verify host activation`
        : s.skills.length
          ? "select origin-qualified skill from pinned checkout"
          : "operator-managed installation from pinned upstream documentation");
  return {
    ...s,
    documentation: `${s.source}/blob/${s.revision}/README.md`,
    strategy,
    executable: found,
    availability: found
      ? "external executable detected"
      : bin
        ? "executable unavailable"
        : "activation unverified",
    privacy:
      s.installation?.privacy ??
      (id === "ms-learn"
        ? "remote public documentation queries"
        : id === "mssql-performance"
          ? "offline artifacts only"
          : id === "atlas"
            ? "migrate lint replays files on a dev database; the standard binary contacts Atlas Cloud after atlas login"
            : "project-local by default; acquisition requires network approval"),
  };
}
/**
 * Queries an upstream HEAD from an empty scratch directory, so the project's
 * .git/config (url.insteadOf, credential helpers, core.sshCommand) never applies.
 * `root` only bounds which git executable may be used.
 */
function lsRemote(root: string, source: string) {
  const git = executable("git", root);
  if (!git) return null;
  const neutral = mkdtempSync(join(tmpdir(), "backstage-ls-remote-"));
  try {
    return run(
      git,
      [...gitArgs, "ls-remote", "--exit-code", "--", source, "HEAD"],
      neutral,
      15000,
      undefined,
      { ...gitEnv, GIT_CEILING_DIRECTORIES: dirname(neutral) },
    );
  } finally {
    rmSync(neutral, { recursive: true, force: true });
  }
}
export function checkUpdates(root: string, id?: string) {
  const items = id ? [entry(id)] : catalog;
  const results = items.map((s) => {
    const r = lsRemote(root, s.source);
    const upstreamHead =
      r?.status === "pass" ? r.out.trim().split(/\s+/)[0] : null;
    let npmPinned: string | null = null;
    if (npmTools.includes(s.id)) {
      const pkg = JSON.parse(
        readFileSync(
          join(kit, "registry/packages", s.id, "package.json"),
          "utf8",
        ),
      );
      npmPinned = String(Object.values(pkg.dependencies)[0] ?? "");
    }
    return {
      id: s.id,
      source: s.source,
      pinnedRevision: s.revision,
      upstreamHead,
      status: !upstreamHead
        ? "unavailable"
        : upstreamHead === s.revision
          ? "current"
          : "outdated",
      npmPinned,
    };
  });
  return {
    checked: results.length,
    outdated: results.filter((r) => r.status === "outdated").length,
    unavailable: results.filter((r) => r.status === "unavailable").length,
    results,
  };
}
