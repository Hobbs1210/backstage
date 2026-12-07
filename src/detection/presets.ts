import { skillPresets } from "../registry/catalog";
import type { ScanSignals } from "./scan";

/** Web, mobile, and desktop UI stacks. */
const UI = [
  "html",
  "frontend",
  "react",
  "preact",
  "vue",
  "nuxt",
  "svelte",
  "sveltekit",
  "angular",
  "astro",
  "solid",
  "solidstart",
  "remix",
  "nextjs",
  "tanstack-start",
  "blazor",
  "mudblazor",
  "react-native",
  "expo",
  "electron",
  "tauri",
  "flutter",
  "swift",
  "android",
  "maui",
];
/** Design systems and component tooling; they imply UI work. */
const DESIGN = [
  "design-tokens",
  "storybook",
  "tailwind",
  "unocss",
  "shadcn",
  "radix",
  "mui",
  "chakra",
  "bootstrap",
];
/** Server frameworks and API layers. */
const SERVER = [
  "aspnet",
  "express",
  "elysia",
  "fastify",
  "hono",
  "koa",
  "nestjs",
  "trpc",
  "graphql",
  "apollo",
  "websockets",
  "background-jobs",
  "fastapi",
  "django",
  "flask",
  "celery",
  "spring",
  "quarkus",
  "gin",
  "echo",
  "chi",
  "axum",
  "actix",
  "openapi",
];
/** Databases, ORMs, and migration tools. */
const DATA = [
  "postgresql",
  "mysql",
  "sqlite",
  "sql-server",
  "mongodb",
  "redis",
  "duckdb",
  "prisma",
  "drizzle",
  "kysely",
  "typeorm",
  "sequelize",
  "knex",
  "sqlalchemy",
  "alembic",
  "gorm",
  "sqlx",
  "ef-core",
  "migrations",
];
/** Languages and runtimes that can host the server half of a web app. */
const RUNTIME = ["node", "bun", "dotnet", "python", "go", "java", "rust"];
/** Deployment surfaces where security controls matter. */
const INFRA = [
  "docker",
  "compose",
  "kubernetes",
  "helm",
  "kustomize",
  "argocd",
  "terraform",
  "azure",
  "traefik",
  "auth",
];
const CI = [
  "github-actions",
  "gitlab-ci",
  "azure-pipelines",
  "bitbucket-pipelines",
  "jenkins",
  "circleci",
];
const GAME_OTHER = ["unity", "phaser", "pixi", "bevy", "pygame"];
const SPEC = ["spec", "openspec", "spec-kit"];

/** Repositories this large are suggested hygiene review. */
export const LARGE_REPO_CODE_FILES = 500;
/** A docs/ tree this large is suggested the docs preset. */
export const DOCS_TREE_PAGES = 5;

export type Confidence = "recommended" | "consider";
export interface PresetSuggestion {
  preset: string;
  /** Profiles or repository facts that triggered the suggestion. */
  because: string[];
  /** `consider` when every reason is a heuristic or a weak signal. */
  confidence: Confidence;
  /** Preset skills that are not enabled yet. */
  addsSkills: string[];
  missingSkills: number;
  command: string;
}
export interface SuggestionFacts {
  profiles: string[];
  heuristicProfiles?: string[];
  signals?: ScanSignals;
  boundaries?: unknown[];
}

/**
 * Suggest skill presets for a scanned project. A preset is suggested only when
 * at least one of its skills is not enabled and it is not listed in
 * `ignored`, so the output goes quiet once the project has what its stack calls
 * for. Suggestions are read-only hints; nothing is enabled automatically.
 */
export function suggestPresets(
  facts: SuggestionFacts,
  enabledSkills: string[],
  ignored: string[] = [],
): PresetSuggestion[] {
  const strong = new Set(facts.profiles);
  const weak = new Set(
    (facts.heuristicProfiles ?? []).filter((p) => !strong.has(p)),
  );
  const pick = (list: string[]) => ({
    strong: list.filter((p) => strong.has(p)),
    weak: list.filter((p) => weak.has(p)),
  });
  const signals = facts.signals;
  const ui = pick([...UI, ...DESIGN]);
  const uiAny = ui.strong.length + ui.weak.length > 0;
  const backend = pick([...SERVER, ...DATA]);
  const runtime = pick(RUNTIME);
  const infra = pick(INFRA);
  const ci = pick(CI);
  const privacy = pick(["analytics", "cookie-consent", "personal-data"]);
  const regulated = pick(["payments", "personal-data"]);
  const game = pick(["godot"]);
  const gameOther = pick(GAME_OTHER);

  type Rule = { reasons: string[]; weakOnly: boolean };
  const rule = (
    s: string[],
    w: string[] = [],
    forceWeak = false,
  ): Rule | null =>
    s.length + w.length === 0
      ? null
      : { reasons: [...s, ...w], weakOnly: forceWeak || s.length === 0 };

  const backendReasons = [...backend.strong, ...runtime.strong];
  const hasCode = (signals?.codeFiles ?? 0) > 0;
  const rules: Array<[string, Rule | null]> = [
    ["frontend-design", rule(ui.strong, ui.weak)],
    ["accessibility", rule(ui.strong, ui.weak)],
    [
      "fullstack",
      uiAny && backendReasons.length
        ? // Only as confident as the UI evidence: a backend plus a
          // file-name hint is not a confirmed web app.
          rule([...ui.strong, ...backendReasons], ui.weak, !ui.strong.length)
        : null,
    ],
    ["backend", rule(backend.strong, backend.weak)],
    ["spec", rule(pick(SPEC).strong)],
    [
      "security-ops",
      infra.strong.length || infra.weak.length
        ? rule(infra.strong, [...infra.weak, ...ci.strong])
        : rule([], ci.strong),
    ],
    ["privacy", rule([], [...privacy.strong, ...privacy.weak], true)],
    ["compliance", rule([], [...regulated.strong, ...regulated.weak], true)],
    ["game", rule(game.strong, [...gameOther.strong, ...gameOther.weak])],
    ["creative-media", rule([], pick(["creative-code"]).strong, true)],
    [
      "readme",
      signals && hasCode && !signals.readme ? rule(["no README"]) : null,
    ],
    [
      "docs",
      signals && signals.docsPages >= DOCS_TREE_PAGES
        ? rule([], [`${signals.docsPages} docs pages`], true)
        : null,
    ],
    [
      "hygiene",
      (() => {
        const why: string[] = [];
        if ((signals?.codeFiles ?? 0) >= LARGE_REPO_CODE_FILES)
          why.push(`${signals?.codeFiles} code files`);
        if (strong.has("monorepo")) why.push("monorepo");
        return rule([], why, true);
      })(),
    ],
    [
      "starter",
      signals && hasCode && !signals.tests
        ? rule([], ["no tests found"], true)
        : null,
    ],
  ];

  const enabled = new Set(enabledSkills);
  const skip = new Set(ignored);
  const out: PresetSuggestion[] = [];
  for (const [preset, r] of rules) {
    const def = skillPresets[preset];
    if (!def || !r || skip.has(preset)) continue;
    const addsSkills = def.skills.filter((s) => !enabled.has(s));
    if (addsSkills.length === 0) continue;
    out.push({
      preset,
      because: [...new Set(r.reasons)],
      confidence: r.weakOnly ? "consider" : "recommended",
      addsSkills,
      missingSkills: addsSkills.length,
      command: `backstage skills enable --preset ${preset} --apply`,
    });
  }
  // Recommended first; within a tier keep rule order.
  return [
    ...out.filter((s) => s.confidence === "recommended"),
    ...out.filter((s) => s.confidence === "consider"),
  ];
}

/** A recommended preset nobody has resolved: neither enabled nor listed in `ignorePresets`. */
export interface UnresolvedPreset {
  preset: string;
  because: string[];
  addsSkills: string[];
  /** Run this to resolve it; or list the preset under `suggestions.ignorePresets`. */
  command: string;
}
/**
 * Recommended suggestions that are still open. `suggestPresets` already drops enabled and
 * ignored presets, so what remains is exactly the set an agent has not acted on.
 * `consider`-tier hints are heuristics and are never treated as unresolved.
 */
export function unresolvedPresets(
  facts: SuggestionFacts,
  enabledSkills: string[],
  ignored: string[] = [],
): UnresolvedPreset[] {
  return suggestPresets(facts, enabledSkills, ignored)
    .filter((s) => s.confidence === "recommended")
    .map(({ preset, because, addsSkills, command }) => ({
      preset,
      because,
      addsSkills,
      command,
    }));
}
