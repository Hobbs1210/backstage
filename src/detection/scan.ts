import { existsSync, readFileSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
} from "node:path";
import { files, source } from "../core/files";
import { run } from "../core/process";
export const frameworks: Record<string, string> = {
  react: "react",
  next: "nextjs",
  ws: "websockets",
  bullmq: "background-jobs",
  kysely: "kysely",
  prisma: "prisma",
  drizzle: "drizzle",
  "@tanstack/react-start": "tanstack-start",
  "@angular/core": "angular",
  vue: "vue",
  nuxt: "nuxt",
  "solid-js": "solid",
  "@solidjs/start": "solidstart",
  svelte: "svelte",
  "@sveltejs/kit": "sveltekit",
  preact: "preact",
  astro: "astro",
  "@remix-run/react": "remix",
  "react-router": "remix",
  elysia: "elysia",
  express: "express",
  typescript: "typescript",
  tailwindcss: "tailwind",
  unocss: "unocss",
  motion: "motion",
  "@xyflow/react": "react-flow",
  vitest: "vitest",
  jest: "jest",
  "@playwright/test": "playwright",
  playwright: "playwright",
  "playwright-core": "playwright",
  pg: "postgresql",
  "better-sqlite3": "sqlite",
  redis: "redis",
  duckdb: "duckdb",
  mssql: "sql-server",
  "@azure/service-bus": "azure-service-bus",
  // Build tools and UI libraries.
  vite: "vite",
  webpack: "webpack",
  storybook: "storybook",
  "@mui/material": "mui",
  "@chakra-ui/react": "chakra",
  bootstrap: "bootstrap",
  "framer-motion": "motion",
  // Mobile and desktop shells.
  "react-native": "react-native",
  expo: "expo",
  electron: "electron",
  "@tauri-apps/api": "tauri",
  "@tauri-apps/cli": "tauri",
  // Browser testing.
  cypress: "cypress",
  puppeteer: "puppeteer",
  // Servers and APIs.
  fastify: "fastify",
  hono: "hono",
  koa: "koa",
  "@nestjs/core": "nestjs",
  "@trpc/server": "trpc",
  graphql: "graphql",
  "@apollo/server": "apollo",
  // Data stores and ORMs.
  mongoose: "mongodb",
  mongodb: "mongodb",
  typeorm: "typeorm",
  sequelize: "sequelize",
  knex: "knex",
  mysql2: "mysql",
  // Quality tooling.
  eslint: "eslint",
  prettier: "prettier",
  "@biomejs/biome": "biome",
  // Authentication, analytics, consent, and payments.
  passport: "auth",
  "next-auth": "auth",
  "@auth/core": "auth",
  jsonwebtoken: "auth",
  bcrypt: "auth",
  bcryptjs: "auth",
  lucia: "auth",
  "@segment/analytics-next": "analytics",
  "@segment/analytics-node": "analytics",
  "posthog-js": "analytics",
  "posthog-node": "analytics",
  "mixpanel-browser": "analytics",
  "react-ga4": "analytics",
  "@vercel/analytics": "analytics",
  "vanilla-cookieconsent": "cookie-consent",
  "react-cookie-consent": "cookie-consent",
  stripe: "payments",
  "@stripe/stripe-js": "payments",
  braintree: "payments",
  // Games and creative code.
  phaser: "phaser",
  "pixi.js": "pixi",
  remotion: "creative-code",
  "@motion-canvas/core": "creative-code",
  p5: "creative-code",
  three: "creative-code",
};
/** Package scopes that map to one profile regardless of the package name. */
const scopedFrameworks: [string, string][] = [
  ["@storybook/", "storybook"],
  ["@radix-ui/", "radix"],
  ["@sentry/", "analytics"],
  ["@amplitude/", "analytics"],
  ["@remotion/", "creative-code"],
];
const markers: Record<string, string> = {
  "bun.lock": "bun",
  "bun.lockb": "bun",
  "package-lock.json": "npm",
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
  "Cargo.toml": "rust",
  "go.mod": "go",
  "pom.xml": "java",
  "build.gradle": "java",
  "build.gradle.kts": "java",
  "pyproject.toml": "python",
  "requirements.txt": "python",
  Dockerfile: "docker",
  "Chart.yaml": "helm",
  "kustomization.yaml": "kustomize",
  "components.json": "shadcn",
  "index.html": "html",
  "openapi.yaml": "openapi",
  "openapi.json": "openapi",
  "atlas.hcl": "migrations",
  "atlas.sum": "migrations",
  "flyway.conf": "migrations",
  "flyway.toml": "migrations",
  "project.godot": "godot",
  "pubspec.yaml": "dart",
  "Package.swift": "swift",
  "AndroidManifest.xml": "android",
};
/**
 * Language manifests read for framework and library names. Each entry pairs a
 * manifest file name with word patterns and the profile they add.
 */
const manifestLibraries: [RegExp, [string, string][]][] = [
  [
    /^(?:pyproject\.toml|requirements.*\.txt|setup\.cfg|Pipfile)$/,
    [
      ["fastapi", "fastapi"],
      ["django", "django"],
      ["flask", "flask"],
      ["sqlalchemy", "sqlalchemy"],
      ["alembic", "alembic"],
      ["celery", "celery"],
      ["pytest", "pytest"],
      ["pyjwt|authlib|passlib", "auth"],
      ["posthog|mixpanel|segment-analytics|sentry-sdk", "analytics"],
      ["stripe", "payments"],
      ["pygame", "pygame"],
      ["ruff", "ruff"],
    ],
  ],
  [
    /^go\.mod$/,
    [
      ["gin-gonic/gin", "gin"],
      ["labstack/echo", "echo"],
      ["go-chi/chi", "chi"],
      ["gorm\\.io/gorm", "gorm"],
      ["jackc/pgx|lib/pq", "postgresql"],
      ["golang-jwt", "auth"],
    ],
  ],
  [
    /^Cargo\.toml$/,
    [
      ["axum", "axum"],
      ["actix-web", "actix"],
      ["sqlx", "sqlx"],
      ["tokio", "tokio"],
      ["bevy", "bevy"],
      ["jsonwebtoken", "auth"],
    ],
  ],
  [
    /^(?:pom\.xml|build\.gradle(?:\.kts)?)$/,
    [
      ["spring-boot", "spring"],
      ["quarkus", "quarkus"],
      ["spring-security", "auth"],
      ["com\\.android\\.(?:application|library)", "android"],
    ],
  ],
  [/^pubspec\.yaml$/, [["flutter", "flutter"]]],
];
/** Build, test, and design-system config files; they mark their directory. */
const configFiles: [RegExp, string][] = [
  [/^tailwind\.config\.[cm]?[jt]s$/, "tailwind"],
  [/^vite\.config\.[cm]?[jt]s$/, "vite"],
  [/^webpack\.config\.[cm]?[jt]s$/, "webpack"],
  [/^playwright\.config\.[cm]?[jt]s$/, "playwright"],
  [/^cypress\.config\.[cm]?[jt]s$/, "cypress"],
];
/** Repository-level tooling; adds a profile without creating a boundary. */
const repoFiles: [RegExp, string][] = [
  [/^\.gitlab-ci\.ya?ml$/, "gitlab-ci"],
  [/^azure-pipelines\.ya?ml$/, "azure-pipelines"],
  [/^bitbucket-pipelines\.ya?ml$/, "bitbucket-pipelines"],
  [/^Jenkinsfile$/, "jenkins"],
  [/^\.circleci\/config\.ya?ml$/, "circleci"],
  [/^turbo\.json$/, "turborepo"],
  [/^nx\.json$/, "nx"],
  [/^lerna\.json$/, "lerna"],
  [/^pnpm-workspace\.yaml$/, "pnpm-workspace"],
  [/(?:^|\/)(?:\.eslintrc(?:\.[a-z]+)?|eslint\.config\.[cm]?[jt]s)$/, "eslint"],
  [/(?:^|\/)biome\.jsonc?$/, "biome"],
  [
    /(?:^|\/)(?:\.prettierrc(?:\.[a-z]+)?|prettier\.config\.[cm]?[jt]s)$/,
    "prettier",
  ],
  [/(?:^|\/)\.?ruff\.toml$/, "ruff"],
  [/(?:^|\/)\.storybook\//, "storybook"],
  [/(?:^|\/)ProjectSettings\/ProjectVersion\.txt$/, "unity"],
  [/\.xcodeproj\/project\.pbxproj$/, "swift"],
  [/\.vue$/, "vue"],
  [/\.svelte$/, "svelte"],
  [/\.astro$/, "astro"],
];
/**
 * File-name heuristics. They are reported separately as low confidence because
 * a matching name does not prove the stack (a stray HTML fixture, a schema with
 * an `email` column in a test).
 */
const heuristicFiles: [RegExp, string][] = [
  [/\.html?$/, "html"],
  [
    /(?:^|\/)(?:DESIGN\.md|(?:design-)?tokens\.json|[^/]+\.tokens\.json)$/,
    "design-tokens",
  ],
];
const personalData =
  /\b(?:email|phone(?:_?number)?|date_?of_?birth|dob|ssn|social_?security|street_?address|postal_?code)\b/i;
const codeExt =
  /\.(?:[cm]?[jt]sx?|py|go|rs|rb|php|java|kt|kts|cs|fs|vb|swift|ex|exs|scala|vue|svelte|dart|gd)$/i;
const testPath =
  /(?:^|\/)(?:tests?|__tests__|spec|e2e)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|_test\.(?:go|py)$|(?:^|\/)test_[^/]+\.py$|Tests?\.cs$|(?:^|\/)src\/test\//;
export type ScanSignals = {
  /** A README at the repository root. */
  readme: boolean;
  /** Markdown pages under docs/. */
  docsPages: number;
  /** Test files or test directories anywhere in the tree. */
  tests: boolean;
  /** Source files with a known code extension. */
  codeFiles: number;
};
/** compose.yaml, compose.yml, docker-compose.yaml, docker-compose.yml and their .override variants. */
export const composeFile = /^(?:docker-)?compose(?:\.override)?\.ya?ml$/;
// Lockfiles in precedence order when one directory holds several.
const lockfiles: [string, string][] = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
];
/**
 * Package manager governing a package directory: the nearest ancestor (the
 * directory itself first) with a `packageManager` field or a lockfile, up to the
 * workspace root. Lockfiles are probed on disk because large ones are left out
 * of discovery. Above the scanned root the walk stops at the Git top level.
 */
export function workspacePackageManager(
  root: string,
  dir: string,
  top: string = root,
): string | undefined {
  let abs = dir === "." ? root : join(root, dir);
  const stop = top;
  for (let depth = 0; depth < 64; depth++) {
    const manifest = join(abs, "package.json");
    if (existsSync(manifest)) {
      try {
        const pm = JSON.parse(readFileSync(manifest, "utf8")).packageManager;
        if (typeof pm === "string" && pm.split("@")[0]) return pm.split("@")[0];
      } catch {
        // Unparseable manifests are reported by the scan itself.
      }
    }
    for (const [lock, pm] of lockfiles)
      if (existsSync(join(abs, lock))) return pm;
    const rel = relative(stop, abs);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) return undefined;
    const parent = dirname(abs);
    if (parent === abs) return undefined;
    abs = parent;
  }
  return undefined;
}
function workspaceTop(root: string) {
  // Ask Git for the climb ("../../") instead of an absolute top level. Comparing
  // absolute paths breaks on Windows, where Git reports long names while temp
  // and junction paths may use 8.3 short names or the \\?\ prefix.
  const cdup = run("git", ["rev-parse", "--show-cdup"], root, 4000);
  if (cdup.status !== "pass") return root;
  const up = cdup.out.trim();
  if (!up) return root;
  if (!/^(?:\.\.[\\/])*\.\.[\\/]?$/.test(up)) return root;
  return resolve(root, up);
}
const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Repository-level spec layouts; they add profiles without creating a package
 * boundary. The Backstage layout honors `spec.root` (default `specs`); OpenSpec
 * and Spec Kit use their fixed upstream locations.
 */
function specMarkers(specRoot = "specs"): [RegExp, string[]][] {
  const r = esc(specRoot.replace(/^\.\/|\/+$/g, "") || "specs");
  return [
    [
      /^openspec\/(?:(?:specs|changes)\/.+\.md|project\.md|config\.yaml)$/,
      ["spec", "openspec"],
    ],
    [
      /^\.specify\/.+|^specs\/(?:\d{3,}|\d{8}-\d{6})-[^/]+\/spec\.md$/,
      ["spec", "spec-kit"],
    ],
    [
      new RegExp(
        `^${r}\\/(?:(?:capabilities|changes)\\/.+\\/spec\\.md|constitution\\.md)$`,
      ),
      ["spec"],
    ],
  ];
}
type Boundary = {
  path: string;
  profiles: string[];
  versions: Record<string, string>;
  scripts: string[];
  packageManager?: string;
};
/** Normalized relative preview directory, or null when it cannot be skipped. */
function previewPrefix(preview: string | undefined) {
  const p = (preview ?? "").replace(/\\/g, "/").replace(/^\.\/|\/+$/g, "");
  if (!p || p === "." || p.startsWith("..") || isAbsolute(p)) return null;
  return p;
}
export function scan(
  root: string,
  exclude: string[] = [],
  spec: { root?: string } = {},
  preview: string | undefined = "design-preview",
) {
  const SPEC_MARKERS = specMarkers(spec.root);
  let top: string | undefined;
  // Design previews are Backstage output, not the project's own stack.
  const skipDir = previewPrefix(preview);
  const paths = files(root, exclude).filter(
      (p) => !skipDir || (p !== skipDir && !p.startsWith(`${skipDir}/`)),
    ),
    groups: Record<string, Boundary> = Object.create(null),
    repoProfiles = new Set<string>(),
    heuristic = new Set<string>(),
    warnings: string[] = [];
  const signals: ScanSignals = {
    readme: false,
    docsPages: 0,
    tests: false,
    codeFiles: 0,
  };
  function group(path: string) {
    const dir = posix.dirname(path);
    groups[dir] ??= {
      path: dir,
      profiles: [],
      versions: {},
      scripts: [],
    };
    return groups[dir];
  }
  for (const path of paths) {
    const name = basename(path);
    if (/^readme(?:\.[a-z]+)?$/i.test(path)) signals.readme = true;
    if (/^docs\/.+\.mdx?$/i.test(path)) signals.docsPages++;
    if (codeExt.test(name)) {
      signals.codeFiles++;
      if (testPath.test(path)) signals.tests = true;
    }
    for (const [rx, libs] of manifestLibraries) {
      if (!rx.test(name)) continue;
      const text = source(root, path) ?? "";
      for (const [pattern, profile] of libs)
        if (new RegExp(`\\b(?:${pattern})\\b`, "i").test(text))
          group(path).profiles.push(profile);
    }
    for (const [rx, profile] of configFiles)
      if (rx.test(name)) group(path).profiles.push(profile);
    for (const [rx, profile] of repoFiles)
      if (rx.test(path)) repoProfiles.add(profile);
    for (const [rx, profile] of heuristicFiles)
      if (rx.test(path) && name !== "index.html") heuristic.add(profile);
    if (
      (name === "schema.prisma" || /\.sql$/i.test(name)) &&
      personalData.test(source(root, path) ?? "")
    )
      heuristic.add("personal-data");
    if (
      /\.csproj$/.test(name) &&
      /<UseMaui>\s*true/i.test(source(root, path) ?? "")
    )
      group(path).profiles.push("maui");
    if (/\.(tf|bicep)$/.test(name))
      group(path).profiles.push(name.endsWith(".tf") ? "terraform" : "azure");
    if (
      /^(pyproject\.toml|requirements.*\.txt|.*\.csproj|Chart\.yaml)$/.test(
        name,
      ) ||
      composeFile.test(name)
    ) {
      const manifest = source(root, path) ?? "";
      for (const [pattern, profile] of [
        ["dagster", "dagster"],
        ["airbyte", "airbyte"],
        ["vertica", "vertica"],
        ["denodo", "denodo"],
        ["redis", "redis"],
        ["duckdb", "duckdb"],
        ["npgsql|psycopg|postgres", "postgresql"],
        ["sqlite", "sqlite"],
        ["traefik", "traefik"],
        ["azure.servicebus", "azure-service-bus"],
      ])
        if (new RegExp(pattern, "i").test(manifest))
          group(path).profiles.push(profile);
    }
    if (/\.ya?ml$/.test(name)) {
      const text = source(root, path) ?? "";
      if (/^apiVersion:\s*\S+/m.test(text) && /^kind:\s*\S+/m.test(text))
        group(path).profiles.push("kubernetes");
      if (/argoproj\.io/.test(text)) group(path).profiles.push("argocd");
      if (/talos\.dev/.test(text)) group(path).profiles.push("talos");
    }
    if (Object.hasOwn(markers, name)) group(path).profiles.push(markers[name]);
    if (composeFile.test(name)) group(path).profiles.push("compose");
    for (const [rx, ids] of SPEC_MARKERS)
      if (rx.test(path)) for (const id of ids) repoProfiles.add(id);
    if (path.startsWith(".github/workflows/"))
      group(path).profiles.push("github-actions");
    if (/\.csproj$/.test(name)) {
      const g = group(path);
      g.profiles.push("dotnet");
      const s = source(root, path) ?? "";
      for (const [rx, id] of [
        ["Microsoft.NET.Sdk.Web", "aspnet"],
        ["MudBlazor", "mudblazor"],
        ["Blazor|Razor", "blazor"],
        ["EntityFrameworkCore", "ef-core"],
        ["SqlServer", "sql-server"],
      ])
        if (new RegExp(rx, "i").test(s)) g.profiles.push(id);
    }
    if (/\.razor$/.test(name)) group(path).profiles.push("blazor");
    // GDScript adds the profile without creating a boundary per script folder.
    if (/\.gd$/.test(name)) repoProfiles.add("godot");
    if (name !== "package.json") continue;
    const g = group(path);
    const dir = posix.dirname(path);
    // A workspace package inherits its manager from the workspace root.
    top ??= workspaceTop(root);
    const workspacePm = workspacePackageManager(root, dir, top);
    try {
      const p = JSON.parse(source(root, path) ?? "");
      g.scripts = Object.keys(p.scripts ?? {}).sort();
      if (p.workspaces) repoProfiles.add("monorepo");
      const pmName =
        typeof p.packageManager === "string"
          ? p.packageManager.split("@")[0]
          : undefined;
      if (typeof p.packageManager === "string") {
        g.packageManager = p.packageManager;
        if (pmName) g.profiles.push(pmName);
      }
      const manager = pmName || workspacePm;
      if (manager) g.profiles.push(manager);
      const pureBun = manager === "bun" && !p.engines?.node;
      if (!pureBun) g.profiles.push("node");
      for (const [key, val] of Object.entries({
        ...p.dependencies,
        ...p.devDependencies,
        ...p.peerDependencies,
      })) {
        if (typeof val !== "string") continue;
        const alias = val.match(/^npm:(.+)@([^@]+)$/);
        const pkg = alias?.[1] ?? key;
        const id =
          (Object.hasOwn(frameworks, pkg) ? frameworks[pkg] : null) ??
          (pkg.startsWith("@tanstack/")
            ? pkg.slice(1).replace("/", "-")
            : null) ??
          scopedFrameworks.find(([scope]) => pkg.startsWith(scope))?.[1] ??
          null;
        if (id) {
          g.profiles.push(id);
          g.versions[id] = alias?.[2] ?? val;
        }
      }
    } catch {
      g.profiles.push("node");
      warnings.push(`${path} could not be parsed`);
    }
  }
  for (const path of paths) {
    const name = basename(path);
    if (name === "package-lock.json") {
      try {
        const lock = JSON.parse(source(root, path) ?? "");
        for (const [pkg, id] of Object.entries(frameworks)) {
          const ver = lock.packages?.[`node_modules/${pkg}`]?.version;
          if (typeof ver === "string" && group(path).profiles.includes(id))
            group(path).versions[id] = ver;
        }
      } catch {
        warnings.push(`${path} could not be parsed`);
      }
    } else if (name === "bun.lock") {
      try {
        const text = source(root, path) ?? "";
        const lock = Bun.JSONC.parse(text) as {
          packages?: Record<string, unknown>;
        };
        for (const [pkg, id] of Object.entries(frameworks)) {
          const entry = lock.packages?.[pkg];
          const spec = Array.isArray(entry) ? entry[0] : null;
          if (typeof spec === "string" && group(path).profiles.includes(id)) {
            const idx = spec.lastIndexOf("@");
            if (idx > 0) group(path).versions[id] = spec.slice(idx + 1);
          }
        }
      } catch {
        warnings.push(`${path} could not be parsed`);
      }
    } else if (name === "pnpm-lock.yaml") {
      try {
        const lock = Bun.YAML.parse(source(root, path) ?? "") as {
          importers?: Record<
            string,
            {
              dependencies?: Record<string, { version?: string }>;
              devDependencies?: Record<string, { version?: string }>;
            }
          >;
          packages?: Record<string, unknown>;
        };
        const importer = lock?.importers?.["."];
        const deps = {
          ...(importer?.dependencies ?? {}),
          ...(importer?.devDependencies ?? {}),
        };
        for (const [pkg, id] of Object.entries(frameworks)) {
          if (!group(path).profiles.includes(id)) continue;
          const rawVer = deps[pkg]?.version;
          if (typeof rawVer === "string") {
            group(path).versions[id] = rawVer.split("(")[0];
            continue;
          }
          const match = Object.keys(lock?.packages ?? {}).find((k) =>
            k.startsWith(`${pkg}@`),
          );
          if (match)
            group(path).versions[id] = match
              .slice(pkg.length + 1)
              .split("(")[0];
        }
      } catch {
        warnings.push(`${path} could not be parsed`);
      }
    } else if (name === "yarn.lock") {
      const text = source(root, path) ?? "";
      for (const [pkg, id] of Object.entries(frameworks)) {
        if (!group(path).profiles.includes(id)) continue;
        const escaped = pkg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const m = text.match(
          new RegExp(
            `^"?${escaped}@[^":\\n]+(?:",\\s*"[^"]+)*"?:\\s*\\n\\s+version:?\\s+"?([^"\\s]+)"?`,
            "m",
          ),
        );
        if (m?.[1]) group(path).versions[id] = m[1];
      }
    }
  }
  for (const g of Object.values(groups))
    g.profiles = [...new Set(g.profiles)].sort();
  for (const id of ["turborepo", "nx", "lerna", "pnpm-workspace"])
    if (repoProfiles.has(id)) repoProfiles.add("monorepo");
  const confirmed = new Set([
    "core",
    ...Object.values(groups).flatMap((g) => g.profiles),
    ...repoProfiles,
  ]);
  const heuristicProfiles = [...heuristic]
    .filter((p) => !confirmed.has(p))
    .sort();
  return {
    project: basename(root),
    boundaries: Object.values(groups),
    profiles: [...confirmed].sort(),
    /**
     * Profiles suggested only by file names. They inform preset suggestions
     * but never select upstream dependencies.
     */
    heuristicProfiles,
    signals,
    warnings,
  };
}
