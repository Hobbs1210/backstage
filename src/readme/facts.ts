import { existsSync, lstatSync, readFileSync } from "node:fs";
import { basename, posix } from "node:path";
import type { Config } from "../core/config";
import { files, source } from "../core/files";
import { gitArgs, gitEnv, scoped } from "../core/io";
import { run } from "../core/process";
import { scan } from "../detection/scan";

/** Where a fact came from: a project-relative path, optionally with a key (`package.json#scripts.test`). */
export type Evidence = string;

export type CommandKind =
  | "install"
  | "build"
  | "test"
  | "run"
  | "dev"
  | "lint"
  | "format"
  | "typecheck";
export interface ProjectCommand {
  kind: CommandKind;
  command: string;
  /** Package directory the command runs in ("." for the root). */
  dir: string;
  evidence: Evidence;
}
export interface Requirement {
  tool: string;
  version: string | null;
  evidence: Evidence;
}
export interface Ecosystem {
  id: string;
  manager: string;
  dir: string;
  manifest: string;
}
export interface PublishedPackage {
  registry:
    | "npm"
    | "pypi"
    | "crates"
    | "nuget"
    | "packagist"
    | "gem"
    | "pub"
    | "hex"
    | "go";
  name: string;
  evidence: Evidence;
}
export interface Workflow {
  file: string;
  name: string;
  /** Runs on push to the default branch or on a schedule, so a status badge reflects the default branch. */
  defaultBranch: boolean;
  triggers: string[];
}
export interface Repository {
  url: string;
  host: string;
  owner: string;
  repo: string;
  evidence: Evidence;
}
export interface ReadmeFacts {
  project: string;
  name: string;
  description: string | null;
  version: string | null;
  license: {
    spdx: string | null;
    file: string | null;
    declared: string | null;
    evidence: Evidence[];
  };
  repository: Repository | null;
  homepage: string | null;
  languages: { name: string; files: number; bytes: number; percent: number }[];
  ecosystems: Ecosystem[];
  requirements: Requirement[];
  commands: ProjectCommand[];
  bins: { name: string; evidence: Evidence }[];
  packages: PublishedPackage[];
  workflows: Workflow[];
  community: Record<CommunityFile, string | null>;
  docs: { dir: string | null; site: string | null; examples: string | null };
  env: { name: string; evidence: Evidence }[];
  workspaces: { path: string; name: string; readme: string | null }[];
  stack: string[];
  assets: {
    logo: string | null;
    logoDark: string | null;
    screenshots: string[];
  };
  readmes: string[];
  tree: string[];
  profiles: string[];
  scripts: Record<string, string>;
  makeTargets: string[];
}
export type CommunityFile =
  | "license"
  | "contributing"
  | "codeOfConduct"
  | "security"
  | "support"
  | "changelog"
  | "issueTemplates"
  | "pullRequestTemplate"
  | "codeowners"
  | "funding"
  | "citation"
  | "governance"
  | "authors";

const COMMUNITY: [CommunityFile, RegExp][] = [
  ["license", /^(?:LICEN[CS]E|COPYING|UNLICENSE)(?:[.-][\w.-]+)?$/i],
  ["contributing", /^CONTRIBUTING(?:\.\w+)?$/i],
  ["codeOfConduct", /^CODE[_-]OF[_-]CONDUCT(?:\.\w+)?$/i],
  ["security", /^SECURITY(?:\.\w+)?$/i],
  ["support", /^SUPPORT(?:\.\w+)?$/i],
  ["changelog", /^(?:CHANGELOG|CHANGES|HISTORY|RELEASES|NEWS)(?:\.\w+)?$/i],
  ["pullRequestTemplate", /^PULL_REQUEST_TEMPLATE(?:\.\w+)?$/i],
  ["codeowners", /^CODEOWNERS$/],
  ["funding", /^FUNDING\.ya?ml$/i],
  ["citation", /^CITATION\.(?:cff|bib)$/i],
  ["governance", /^GOVERNANCE(?:\.\w+)?$/i],
  ["authors", /^(?:AUTHORS|CONTRIBUTORS|MAINTAINERS)(?:\.\w+)?$/i],
];

/** Extension → language. Configuration, data, and prose formats are left out of the language mix. */
const LANGUAGES: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  py: "Python",
  pyi: "Python",
  ipynb: "Jupyter Notebook",
  go: "Go",
  rs: "Rust",
  java: "Java",
  kt: "Kotlin",
  kts: "Kotlin",
  scala: "Scala",
  groovy: "Groovy",
  cs: "C#",
  fs: "F#",
  vb: "Visual Basic",
  razor: "C#",
  cshtml: "C#",
  c: "C",
  h: "C",
  cpp: "C++",
  cc: "C++",
  cxx: "C++",
  hpp: "C++",
  hh: "C++",
  m: "Objective-C",
  mm: "Objective-C++",
  swift: "Swift",
  dart: "Dart",
  rb: "Ruby",
  php: "PHP",
  ex: "Elixir",
  exs: "Elixir",
  erl: "Erlang",
  hs: "Haskell",
  clj: "Clojure",
  cljs: "ClojureScript",
  lua: "Lua",
  r: "R",
  jl: "Julia",
  pl: "Perl",
  pm: "Perl",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  ps1: "PowerShell",
  psm1: "PowerShell",
  zig: "Zig",
  nim: "Nim",
  ml: "OCaml",
  sol: "Solidity",
  vue: "Vue",
  svelte: "Svelte",
  astro: "Astro",
  html: "HTML",
  htm: "HTML",
  css: "CSS",
  scss: "SCSS",
  sass: "Sass",
  less: "Less",
  sql: "SQL",
  tf: "HCL",
  hcl: "HCL",
  bicep: "Bicep",
  proto: "Protocol Buffers",
  graphql: "GraphQL",
  gql: "GraphQL",
  v: "Verilog",
  sv: "SystemVerilog",
};
/** Language → stack ID used by badges and icons. */
const LANGUAGE_STACK: Record<string, string> = {
  TypeScript: "typescript",
  JavaScript: "javascript",
  Python: "python",
  Go: "go",
  Rust: "rust",
  Java: "java",
  Kotlin: "kotlin",
  Scala: "scala",
  "C#": "csharp",
  "F#": "fsharp",
  C: "c",
  "C++": "cpp",
  Swift: "swift",
  Dart: "dart",
  Ruby: "ruby",
  PHP: "php",
  Elixir: "elixir",
  Erlang: "erlang",
  Haskell: "haskell",
  Clojure: "clojure",
  Lua: "lua",
  R: "r",
  Julia: "julia",
  Perl: "perl",
  Shell: "bash",
  PowerShell: "powershell",
  Zig: "zig",
  Nim: "nim",
  OCaml: "ocaml",
  Solidity: "solidity",
  Vue: "vue",
  Svelte: "svelte",
  Astro: "astro",
  HTML: "html",
  CSS: "css",
  SCSS: "sass",
  Sass: "sass",
  Groovy: "groovy",
  "Objective-C": "objectivec",
  HCL: "terraform",
  GraphQL: "graphql",
};
/** Scan profiles → stack IDs. */
const PROFILE_STACK: Record<string, string> = {
  bun: "bun",
  node: "nodejs",
  npm: "npm",
  pnpm: "pnpm",
  yarn: "yarn",
  react: "react",
  nextjs: "nextjs",
  vue: "vue",
  nuxt: "nuxt",
  angular: "angular",
  svelte: "svelte",
  sveltekit: "svelte",
  solid: "solid",
  solidstart: "solid",
  preact: "preact",
  astro: "astro",
  remix: "remix",
  express: "express",
  elysia: "elysia",
  tailwind: "tailwind",
  vitest: "vitest",
  jest: "jest",
  playwright: "playwright",
  prisma: "prisma",
  drizzle: "drizzle",
  postgresql: "postgresql",
  sqlite: "sqlite",
  redis: "redis",
  duckdb: "duckdb",
  "sql-server": "mssql",
  docker: "docker",
  compose: "docker",
  kubernetes: "kubernetes",
  helm: "helm",
  terraform: "terraform",
  azure: "azure",
  "github-actions": "githubactions",
  dotnet: "dotnet",
  aspnet: "dotnet",
  blazor: "blazor",
  java: "java",
  go: "go",
  rust: "rust",
  python: "python",
  openapi: "openapi",
  graphql: "graphql",
};
const PYTHON_STACK: [RegExp, string][] = [
  [/^django$/i, "django"],
  [/^flask$/i, "flask"],
  [/^fastapi$/i, "fastapi"],
  [/^pytest$/i, "pytest"],
  [/^pandas$/i, "pandas"],
  [/^numpy$/i, "numpy"],
  [/^torch$/i, "pytorch"],
  [/^tensorflow$/i, "tensorflow"],
  [/^scikit-learn$/i, "scikitlearn"],
  [/^streamlit$/i, "streamlit"],
  [/^pydantic$/i, "pydantic"],
  [/^sqlalchemy$/i, "sqlalchemy"],
  [/^celery$/i, "celery"],
  [/^jupyter/i, "jupyter"],
];
const JS_EXTRA_STACK: Record<string, string> = {
  vite: "vite",
  webpack: "webpack",
  eslint: "eslint",
  "@biomejs/biome": "biome",
  prettier: "prettier",
  electron: "electron",
  "@nestjs/core": "nestjs",
  fastify: "fastify",
  hono: "hono",
  "@angular/core": "angular",
  graphql: "graphql",
  mongoose: "mongodb",
  mongodb: "mongodb",
  mysql2: "mysql",
  "socket.io": "socketio",
  three: "threejs",
  "@storybook/react": "storybook",
  cypress: "cypress",
  "react-native": "react",
  expo: "expo",
  "@reduxjs/toolkit": "redux",
  "@trpc/server": "trpc",
  zod: "zod",
  turbo: "turborepo",
};

const read = (root: string, path: string, all: Set<string>) => {
  if (!all.has(path)) return null;
  try {
    return source(root, path);
  } catch {
    return null;
  }
};
const parseJson = (text: string | null): Record<string, unknown> | null => {
  if (!text) return null;
  try {
    const v = Bun.JSONC.parse(text);
    return v && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};
const parseToml = (text: string | null): Record<string, unknown> | null => {
  if (!text) return null;
  try {
    return Bun.TOML.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
};
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const str = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;

/** An http(s) URL with any user:password removed, or null. */
function safeUrl(raw: string | null) {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.username = "";
    u.password = "";
    return u.toString();
  } catch {
    return null;
  }
}

/** SPDX identifier guessed from license text; null when no known license matches. */
export function detectSpdx(text: string): string | null {
  const t = text.replace(/\s+/g, " ");
  // License texts name other licenses in their body (GPL-3.0 cites the Affero
  // license, MPL-2.0 lists the GNU licenses as secondary), so named licenses
  // are identified from the title at the top of the file only.
  const head = t.slice(0, 400);
  // The earliest license title in the head names the file's own license.
  const titles: [RegExp, (m: string) => string][] = [
    [/GNU AFFERO GENERAL PUBLIC LICENSE/i, () => "AGPL-3.0"],
    [
      /GNU LESSER GENERAL PUBLIC LICENSE/i,
      () => (/Version 2\.1/i.test(head) ? "LGPL-2.1" : "LGPL-3.0"),
    ],
    [/GNU LIBRARY GENERAL PUBLIC LICENSE/i, () => "LGPL-2.0"],
    [
      /GNU GENERAL PUBLIC LICENSE/i,
      () =>
        /^\s*\S*\s*GNU GENERAL PUBLIC LICENSE,? Version 2\b|GNU GENERAL PUBLIC LICENSE,? Version 2\b/i.test(
          head,
        )
          ? "GPL-2.0"
          : "GPL-3.0",
    ],
    [/Mozilla Public License,? (?:Version|v\.?) ?2\.0/i, () => "MPL-2.0"],
    [/Eclipse Public License - v ?2\.0/i, () => "EPL-2.0"],
    [/Apache License,? Version 2\.0/i, () => "Apache-2.0"],
  ];
  let best: { at: number; id: string } | null = null;
  for (const [rx, id] of titles) {
    const m = rx.exec(head);
    if (m && (!best || m.index < best.at)) best = { at: m.index, id: id(m[0]) };
  }
  if (best) return best.id;
  if (/Boost Software License/i.test(head)) return "BSL-1.0";
  if (/CC0 1\.0 Universal/i.test(head)) return "CC0-1.0";
  if (
    /This is free and unencumbered software released into the public domain/i.test(
      t,
    )
  )
    return "Unlicense";
  if (/Permission is hereby granted, free of charge/i.test(t)) return "MIT";
  if (
    /Permission to use, copy, modify, and\/?or distribute this software for any purpose with or without fee is hereby granted/i.test(
      t,
    )
  )
    return /above copyright notice and this permission notice appear/i.test(t)
      ? "ISC"
      : "0BSD";
  if (/Redistribution and use in source and binary forms/i.test(t))
    return /Neither the name|names of its contributors/i.test(t)
      ? "BSD-3-Clause"
      : "BSD-2-Clause";
  if (
    /zlib License|This software is provided 'as-is', without any express or implied warranty/i.test(
      t,
    )
  )
    return "Zlib";
  // A short LICENSE that only points at Apache 2.0 (common in Java projects).
  if (t.length < 2000 && /Apache License,? Version 2\.0/i.test(t))
    return "Apache-2.0";
  return null;
}

/**
 * Parses a repository URL or shorthand into host/owner/repo. Credentials in the
 * URL are never kept: only the host and path survive.
 */
export function parseRepository(
  raw: string,
  evidence: Evidence,
): Repository | null {
  let v = raw.trim().replace(/^git\+/, "");
  const short = /^(github|gitlab|bitbucket):([\w.-]+)\/([\w.-]+)$/.exec(v);
  if (short)
    v = `https://${short[1]}.${short[1] === "bitbucket" ? "org" : "com"}/${short[2]}/${short[3]}`;
  else if (/^[\w.-]+\/[\w.-]+$/.test(v)) v = `https://github.com/${v}`;
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(v);
  if (scp) v = `https://${scp[1]}/${scp[2]}`;
  let url: URL;
  try {
    url = new URL(v.replace(/^ssh:\/\/|^git:\/\//, "https://"));
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const parts = url.pathname
    .replace(/\.git$/, "")
    .split("/")
    .filter(Boolean);
  if (parts.length < 2 || !/^[\w.-]+$/.test(host)) return null;
  // Browse paths (tree/main, blob/…, GitLab's /-/…) are not part of the repository.
  const stop = parts.findIndex(
    (p, i) =>
      i >= 2 &&
      /^(?:-|tree|blob|src|commits?|issues|pulls?|wiki|releases|actions)$/.test(
        p,
      ),
  );
  const repoParts = stop > 0 ? parts.slice(0, stop) : parts;
  // GitHub and Bitbucket repositories are always owner/name; GitLab allows nested groups.
  const flat = /(?:^|\.)(?:github\.com|bitbucket\.org)$/.test(host);
  const owner = flat ? repoParts[0] : repoParts.slice(0, -1).join("/");
  const repo = (flat ? repoParts[1] : repoParts.at(-1)) as string;
  if (!/^[\w./-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null;
  return {
    url: `https://${host}/${owner}/${repo}`,
    host,
    owner,
    repo,
    evidence,
  };
}

export function makeTargets(text: string) {
  const out = new Set<string>();
  for (const l of text.split("\n")) {
    // `all build: deps` defines both targets; `X := value` is an assignment.
    const m =
      /^([A-Za-z0-9][\w.-]*(?:[ \t]+[A-Za-z0-9][\w.-]*)*)[ \t]*::?(?!=)/.exec(
        l,
      );
    if (m)
      for (const t of m[1].split(/[ \t]+/)) if (!t.startsWith(".")) out.add(t);
  }
  return [...out];
}
export function justRecipes(text: string) {
  const out = new Set<string>();
  for (const l of text.split("\n")) {
    // Parameters may carry defaults (`build target='release':`); `x := 1` is an assignment.
    const m = /^@?([A-Za-z0-9][\w-]*)(?:[ \t]+[^:\n]*)?:(?!=)/.exec(l);
    if (m && !/^(?:set|export|alias|import|mod)$/.test(m[1])) out.add(m[1]);
  }
  return [...out];
}

/** Script names → command kinds, in preference order. */
const SCRIPT_KINDS: [CommandKind, string[]][] = [
  ["dev", ["dev", "develop", "serve", "watch"]],
  ["build", ["build", "compile"]],
  ["test", ["test", "tests", "test:unit"]],
  ["run", ["start"]],
  ["lint", ["lint", "check"]],
  ["format", ["format", "fmt"]],
  ["typecheck", ["typecheck", "type-check", "types", "tsc"]],
];
function jsRun(pm: string, script: string) {
  if (pm === "npm")
    return script === "test" || script === "start"
      ? `npm ${script}`
      : `npm run ${script}`;
  if (pm === "yarn") return `yarn ${script}`;
  if (pm === "pnpm") return `pnpm ${script}`;
  if (pm === "deno") return `deno task ${script}`;
  return `bun run ${script}`;
}

function workflowInfo(file: string, text: string): Workflow {
  let doc: Record<string, unknown> = {};
  try {
    doc = obj(Bun.YAML.parse(text));
  } catch {
    // An unparseable workflow still counts as present.
  }
  // YAML 1.1 readers turn a bare `on` key into `true`.
  const on = doc.on ?? doc.true;
  const triggers =
    typeof on === "string"
      ? [on]
      : Array.isArray(on)
        ? on.map(String)
        : Object.keys(obj(on));
  const push =
    typeof on === "object" && on && !Array.isArray(on) ? obj(obj(on).push) : {};
  const branches = Array.isArray(push.branches)
    ? push.branches.map(String)
    : null;
  const defaultBranch =
    triggers.includes("schedule") ||
    (triggers.includes("push") &&
      (!branches ||
        branches.some((b) => /^(?:main|master|trunk|default|\*\*?)$/.test(b))));
  return {
    file,
    name: str(doc.name) ?? basename(file).replace(/\.ya?ml$/, ""),
    defaultBranch,
    triggers,
  };
}

function gitRemote(root: string) {
  const r = run(
    "git",
    [...gitArgs, "config", "--get", "remote.origin.url"],
    root,
    5000,
    undefined,
    gitEnv,
  );
  return r.status === "pass" ? r.out.trim() : "";
}

/** Directory tree (depth 2, at most `max` lines) of eligible files. */
function tree(paths: string[], max = 40) {
  const top = new Map<string, Set<string>>();
  for (const p of paths) {
    const [a, b] = p.split("/");
    if (!top.has(a)) top.set(a, new Set());
    if (b !== undefined && p.includes("/"))
      top.get(a)?.add(b + (p.split("/").length > 2 ? "/" : ""));
  }
  const lines: string[] = ["."];
  const entries = [...top.entries()].sort(
    ([a, x], [b, y]) =>
      Number(y.size > 0) - Number(x.size > 0) || a.localeCompare(b),
  );
  for (const [i, [name, kids]] of entries.entries()) {
    if (lines.length >= max) {
      lines.push(`└── … ${entries.length - i} more`);
      break;
    }
    const last = i === entries.length - 1;
    lines.push(`${last ? "└──" : "├──"} ${name}${kids.size ? "/" : ""}`);
    const list = [...kids].sort();
    for (const [j, k] of list.slice(0, 6).entries()) {
      const end = j === Math.min(list.length, 6) - 1 && list.length <= 6;
      lines.push(`${last ? "    " : "│   "}${end ? "└──" : "├──"} ${k}`);
    }
    if (list.length > 6)
      lines.push(`${last ? "    " : "│   "}└── … ${list.length - 6} more`);
  }
  return lines;
}

function envNames(root: string) {
  const out: { name: string; evidence: Evidence }[] = [];
  for (const f of [
    ".env.example",
    ".env.sample",
    ".env.template",
    ".env.dist",
    "example.env",
  ]) {
    try {
      const abs = scoped(root, f);
      if (
        !existsSync(abs) ||
        !lstatSync(abs).isFile() ||
        lstatSync(abs).size > 64000
      )
        continue;
      // Names only: values in templates are never read into facts.
      for (const l of readFileSync(abs, "utf8").split("\n")) {
        const m = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]{0,63})\s*=/.exec(l);
        if (m && !out.some((e) => e.name === m[1]))
          out.push({ name: m[1], evidence: f });
      }
    } catch {
      // Unsafe or unreadable template: skip.
    }
    if (out.length) break;
  }
  return out.slice(0, 60);
}

/**
 * Collects verifiable README facts from manifests, lockfiles, CI workflows,
 * community files, and the file tree. Every command and requirement carries
 * the file it came from; nothing is inferred without evidence, and secrets,
 * environment values, and URL credentials are never read into facts.
 */
export interface FactsCache {
  paths?: string[];
  scan?: ReturnType<typeof scan>;
  remote?: string;
}
const LOGO_RANK: Record<string, number> = {
  logo: 0,
  hero: 1,
  banner: 1,
  lockup: 1,
  wordmark: 2,
  mark: 3,
  icon: 4,
};

const logoTokens = (p: string) =>
  basename(p)
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const logoRank = (p: string) => {
  const ranks = logoTokens(p)
    .map((t) => LOGO_RANK[t])
    .filter((r) => r !== undefined);
  return ranks.length ? Math.min(...ranks) : null;
};

const logoStem = (p: string) =>
  logoTokens(p)
    .filter((t) => t !== "dark" && t !== "light")
    .join("-");

/**
 * Finds the header logo among repository images. A logo token (logo, hero,
 * banner, lockup, wordmark, mark, icon) may appear anywhere in the file name
 * (`backstage-hero-light.svg`), the best-ranked and shallowest candidate wins,
 * and the dark variant is the one sharing its stem.
 */
export function pickLogo(imgs: string[]) {
  const ranked = imgs
    .map((p) => ({ p, rank: logoRank(p) }))
    .filter((c): c is { p: string; rank: number } => c.rank !== null)
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.p.split("/").length - b.p.split("/").length ||
        a.p.localeCompare(b.p),
    );
  const isDark = (p: string) => logoTokens(p).includes("dark");
  const light = ranked.find((c) => !isDark(c.p))?.p ?? null;
  const dark = light
    ? (ranked.find((c) => isDark(c.p) && logoStem(c.p) === logoStem(light))
        ?.p ?? null)
    : null;
  return { logo: light, logoDark: dark };
}

export function readmeFacts(
  root: string,
  cfg: Config,
  workspace = ".",
  cache: FactsCache = {},
): ReadmeFacts {
  const ws = workspace.replace(/\/+$/, "") || ".";
  if (ws !== ".") scoped(root, ws);
  cache.paths ??= files(root, cfg.exclude);
  const allPaths = cache.paths;
  const paths =
    ws === "."
      ? allPaths
      : allPaths
          .filter((p) => p.startsWith(`${ws}/`))
          .map((p) => p.slice(ws.length + 1));
  const prefix = ws === "." ? "" : `${ws}/`;
  const all = new Set(allPaths);
  const at = (p: string) => read(root, prefix + p, all);
  const has = (p: string) => all.has(prefix + p);
  const ev = (p: string, key?: string) =>
    `${prefix}${p}${key ? `#${key}` : ""}`;
  cache.scan ??= scan(root, cfg.exclude, cfg.spec, cfg.preview);
  const facts = cache.scan;
  const boundary = facts.boundaries.find((b) => b.path === ws);
  const pkg = parseJson(at("package.json"));
  const pyproject = parseToml(at("pyproject.toml"));
  const cargo = parseToml(at("Cargo.toml"));
  const composer = parseJson(at("composer.json"));
  const deno = parseJson(at("deno.json") ?? at("deno.jsonc"));
  const gomod = at("go.mod");
  const pubspec = (() => {
    try {
      return obj(Bun.YAML.parse(at("pubspec.yaml") ?? ""));
    } catch {
      return {};
    }
  })();
  const csprojs = paths.filter((p) => /\.(?:cs|fs|vb)proj$/.test(p));
  const sln = paths.find((p) => /\.slnx?$/.test(p) && !p.includes("/"));
  const project = obj(pyproject?.project);
  const poetry = obj(obj(pyproject?.tool).poetry);
  const cargoPkg = obj(cargo?.package);
  const goModule = gomod ? (/^module\s+(\S+)/m.exec(gomod)?.[1] ?? null) : null;

  // Declared workspace members: package.json workspaces, pnpm-workspace.yaml,
  // Cargo [workspace].members, go.work use, deno.json workspace.
  const memberGlobs: string[] = [];
  const pkgWs = pkg?.workspaces;
  for (const g of Array.isArray(pkgWs)
    ? pkgWs
    : Array.isArray(obj(pkgWs).packages)
      ? (obj(pkgWs).packages as unknown[])
      : [])
    if (typeof g === "string") memberGlobs.push(g);
  try {
    const pnpmWs = obj(
      Bun.YAML.parse(at("pnpm-workspace.yaml") ?? ""),
    ).packages;
    if (Array.isArray(pnpmWs))
      for (const g of pnpmWs) if (typeof g === "string") memberGlobs.push(g);
  } catch {
    // Unparseable workspace file: no declared members.
  }
  for (const g of Array.isArray(obj(cargo?.workspace).members)
    ? (obj(cargo?.workspace).members as unknown[])
    : [])
    if (typeof g === "string") memberGlobs.push(g);
  for (const m of (at("go.work") ?? "").matchAll(
    /^\s*(?:use\s+)?(\.\/[\w./-]+)\s*$/gm,
  ))
    memberGlobs.push(m[1]);
  for (const g of Array.isArray(deno?.workspace)
    ? (deno?.workspace as unknown[])
    : [])
    if (typeof g === "string") memberGlobs.push(g);
  const globRx = (g: string) =>
    new RegExp(
      `^${g
        .replace(/^\.\//, "")
        .replace(/\/+$/, "")
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, "\0")
        .replace(/\*/g, "[^/]+")
        .replace(/\0/g, ".+")}$`,
    );
  const include = memberGlobs.filter((g) => !g.startsWith("!")).map(globRx);
  const exclude = memberGlobs
    .filter((g) => g.startsWith("!"))
    .map((g) => globRx(g.slice(1)));
  const isMember = (dir: string) => {
    const r =
      ws === "."
        ? dir
        : dir.startsWith(`${ws}/`)
          ? dir.slice(ws.length + 1)
          : null;
    return (
      r !== null &&
      include.some((x) => x.test(r)) &&
      !exclude.some((x) => x.test(r))
    );
  };
  const hasManifest = (dir: string) =>
    [
      "package.json",
      "Cargo.toml",
      "pyproject.toml",
      "go.mod",
      "deno.json",
    ].some((m) => all.has(`${dir}/${m}`));
  // Profiles come from the scope's own boundary, its declared members, and
  // directories that are not separate packages (CI, infrastructure, docs);
  // nested packages that are not members (fixtures, vendored tools) are left out.
  const profiles = [
    ...new Set(
      facts.boundaries
        .filter(
          (b) => ws === "." || b.path === ws || b.path.startsWith(`${ws}/`),
        )
        .filter(
          (b) => b.path === ws || isMember(b.path) || !hasManifest(b.path),
        )
        .flatMap((b) => b.profiles),
    ),
  ].sort();

  const name =
    str(pkg?.name) ??
    str(project.name) ??
    str(poetry.name) ??
    str(cargoPkg.name) ??
    str(composer?.name) ??
    str(pubspec.name) ??
    (goModule ? (goModule.split("/").pop() ?? null) : null) ??
    (csprojs.length === 1
      ? basename(csprojs[0]).replace(/\.\w+proj$/, "")
      : null) ??
    (ws === "." ? basename(root) : basename(ws));
  const description =
    str(pkg?.description) ??
    str(project.description) ??
    str(poetry.description) ??
    str(cargoPkg.description) ??
    str(composer?.description) ??
    str(pubspec.description) ??
    (() => {
      for (const c of csprojs) {
        const m = /<Description>([^<]{1,400})<\/Description>/.exec(at(c) ?? "");
        if (m) return m[1].trim();
      }
      return null;
    })();
  const version =
    str(pkg?.version) ??
    str(project.version) ??
    str(poetry.version) ??
    (typeof cargoPkg.version === "string" ? cargoPkg.version : null) ??
    str(pubspec.version);

  // License: file text and manifest declaration, reported separately so a mismatch is visible.
  const licenseFile =
    paths.find((p) => !p.includes("/") && COMMUNITY[0][1].test(p)) ?? null;
  const licenseText = licenseFile ? at(licenseFile) : null;
  const declared =
    str(pkg?.license) ??
    str(obj(pkg?.license).type) ??
    (typeof project.license === "string"
      ? project.license
      : str(obj(project.license).text)) ??
    str(poetry.license) ??
    str(cargoPkg.license) ??
    (Array.isArray(composer?.license)
      ? str(composer?.license[0])
      : str(composer?.license)) ??
    null;
  const licenseEvidence: Evidence[] = [];
  if (licenseFile) licenseEvidence.push(ev(licenseFile));
  if (declared)
    licenseEvidence.push(
      pkg?.license
        ? ev("package.json", "license")
        : project.license
          ? ev("pyproject.toml", "project.license")
          : cargoPkg.license
            ? ev("Cargo.toml", "package.license")
            : ev("manifest", "license"),
    );
  const spdx =
    (licenseText && detectSpdx(licenseText)) ??
    (declared && /^[\w.+-]+$/.test(declared) ? declared : null);

  // Repository: manifest first, then the origin remote (credentials stripped).
  const repoRaw: [string | null, Evidence][] = [
    [
      str(pkg?.repository) ?? str(obj(pkg?.repository).url),
      ev("package.json", "repository"),
    ],
    [str(cargoPkg.repository), ev("Cargo.toml", "package.repository")],
    [
      str(obj(project.urls).Repository) ??
        str(obj(project.urls).Source) ??
        str(obj(project.urls).repository),
      ev("pyproject.toml", "project.urls"),
    ],
    [str(poetry.repository), ev("pyproject.toml", "tool.poetry.repository")],
    [str(obj(composer?.support).source), ev("composer.json", "support.source")],
    [str(pubspec.repository), ev("pubspec.yaml", "repository")],
  ];
  let repository: Repository | null = null;
  for (const [raw, e] of repoRaw)
    if (!repository && raw) repository = parseRepository(raw, e);
  if (!repository) {
    cache.remote ??= gitRemote(root);
    const remote = cache.remote;
    if (remote) repository = parseRepository(remote, "git remote origin");
  }
  const homepage = safeUrl(
    str(pkg?.homepage) ??
      str(obj(project.urls).Homepage) ??
      str(obj(project.urls).Documentation) ??
      str(cargoPkg.homepage) ??
      str(composer?.homepage) ??
      str(pubspec.homepage),
  );

  // Languages by bytes.
  const lang = new Map<string, { files: number; bytes: number }>();
  for (const p of paths) {
    const ext = p.includes(".")
      ? p.slice(p.lastIndexOf(".") + 1).toLowerCase()
      : "";
    const l = LANGUAGES[ext];
    if (!l) continue;
    let size = 0;
    try {
      size = lstatSync(scoped(root, prefix + p)).size;
    } catch {
      continue;
    }
    const e = lang.get(l) ?? { files: 0, bytes: 0 };
    e.files++;
    e.bytes += size;
    lang.set(l, e);
  }
  const totalBytes = [...lang.values()].reduce((a, b) => a + b.bytes, 0) || 1;
  const languages = [...lang.entries()]
    .map(([n, v]) => ({
      name: n,
      ...v,
      percent: Math.round((v.bytes / totalBytes) * 1000) / 10,
    }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 12);

  const ecosystems: Ecosystem[] = [];
  const commands: ProjectCommand[] = [];
  const requirements: Requirement[] = [];
  const bins: { name: string; evidence: Evidence }[] = [];
  const packages: PublishedPackage[] = [];
  const stack = new Set<string>();
  const cmd = (
    kind: CommandKind,
    command: string,
    evidence: Evidence,
    dir = ws,
  ) => {
    if (
      !commands.some(
        (c) => c.kind === kind && c.command === command && c.dir === dir,
      )
    )
      commands.push({ kind, command, dir, evidence });
  };
  const req = (tool: string, v: string | null, evidence: Evidence) => {
    if (!requirements.some((r) => r.tool === tool))
      requirements.push({ tool, version: v, evidence });
  };
  const scripts: Record<string, string> = {};

  // JavaScript / TypeScript.
  if (pkg) {
    const pmField = str(pkg.packageManager);
    const pm =
      pmField?.split("@")[0] ??
      (has("bun.lock") || has("bun.lockb")
        ? "bun"
        : has("pnpm-lock.yaml")
          ? "pnpm"
          : has("yarn.lock")
            ? "yarn"
            : has("package-lock.json") || has("npm-shrinkwrap.json")
              ? "npm"
              : (boundary?.packageManager?.split("@")[0] ??
                (profiles.includes("bun")
                  ? "bun"
                  : profiles.includes("pnpm")
                    ? "pnpm"
                    : profiles.includes("yarn")
                      ? "yarn"
                      : "npm")));
    const pmEvidence = pmField
      ? ev("package.json", "packageManager")
      : has("bun.lock")
        ? ev("bun.lock")
        : has("bun.lockb")
          ? ev("bun.lockb")
          : has("pnpm-lock.yaml")
            ? ev("pnpm-lock.yaml")
            : has("yarn.lock")
              ? ev("yarn.lock")
              : has("package-lock.json")
                ? ev("package-lock.json")
                : ev("package.json");
    ecosystems.push({
      id: "javascript",
      manager: pm,
      dir: ws,
      manifest: ev("package.json"),
    });
    cmd("install", `${pm} install`, pmEvidence);
    for (const [k, v] of Object.entries(obj(pkg.scripts)))
      if (typeof v === "string") scripts[k] = v;
    for (const [kind, names] of SCRIPT_KINDS) {
      const s = names.find((n) => scripts[n] !== undefined);
      if (s) cmd(kind, jsRun(pm, s), ev("package.json", `scripts.${s}`));
    }
    const TOOL: Record<string, string> = {
      node: "Node.js",
      bun: "Bun",
      deno: "Deno",
      npm: "npm",
      pnpm: "pnpm",
      yarn: "Yarn",
    };
    // A version range in engines is what the README should quote; the
    // packageManager pin is the fallback.
    const engines = obj(pkg.engines);
    for (const [k, v] of Object.entries(engines))
      if (typeof v === "string")
        req(TOOL[k] ?? k, v, ev("package.json", `engines.${k}`));
    if (pmField)
      req(
        TOOL[pm] ?? pm,
        pmField.split("@")[1]?.split("+")[0] ?? null,
        ev("package.json", "packageManager"),
      );
    const nvm = at(".nvmrc") ?? at(".node-version");
    if (nvm)
      req(
        "Node.js",
        nvm.trim().split("\n")[0],
        ev(has(".nvmrc") ? ".nvmrc" : ".node-version"),
      );
    if (pm === "bun") req("Bun", null, pmEvidence);
    else if (!requirements.some((r) => r.tool === "Node.js"))
      req("Node.js", null, ev("package.json"));
    const bin = pkg.bin;
    if (typeof bin === "string")
      bins.push({
        name: (str(pkg.name) ?? name).replace(/^@[^/]+\//, ""),
        evidence: ev("package.json", "bin"),
      });
    else
      for (const k of Object.keys(obj(bin)))
        bins.push({ name: k, evidence: ev("package.json", `bin.${k}`) });
    if (pkg.private !== true && str(pkg.name))
      packages.push({
        registry: "npm",
        name: str(pkg.name) as string,
        evidence: ev("package.json", "name"),
      });
    const deps = {
      ...obj(pkg.dependencies),
      ...obj(pkg.devDependencies),
      ...obj(pkg.peerDependencies),
    };
    for (const d of Object.keys(deps))
      if (JS_EXTRA_STACK[d]) stack.add(JS_EXTRA_STACK[d]);
    if (deps.typescript || paths.some((p) => /\.tsx?$/.test(p)))
      stack.add("typescript");
  }
  if (deno) {
    ecosystems.push({
      id: "javascript",
      manager: "deno",
      dir: ws,
      manifest: ev(has("deno.json") ? "deno.json" : "deno.jsonc"),
    });
    stack.add("deno");
    req("Deno", null, ev("deno.json"));
    for (const t of Object.keys(obj(deno.tasks))) {
      const kind = SCRIPT_KINDS.find(([, n]) => n.includes(t))?.[0];
      if (kind) cmd(kind, `deno task ${t}`, ev("deno.json", `tasks.${t}`));
    }
  }

  // Python.
  if (
    pyproject ||
    has("requirements.txt") ||
    has("setup.py") ||
    has("Pipfile")
  ) {
    const tool = obj(pyproject?.tool);
    const pm =
      has("uv.lock") || tool.uv
        ? "uv"
        : has("poetry.lock") || tool.poetry
          ? "poetry"
          : has("pdm.lock") || tool.pdm
            ? "pdm"
            : has("Pipfile")
              ? "pipenv"
              : tool.hatch
                ? "hatch"
                : "pip";
    const manifest = pyproject
      ? "pyproject.toml"
      : has("requirements.txt")
        ? "requirements.txt"
        : has("Pipfile")
          ? "Pipfile"
          : "setup.py";
    ecosystems.push({
      id: "python",
      manager: pm,
      dir: ws,
      manifest: ev(manifest),
    });
    const pmEv = ev(
      pm === "uv" && has("uv.lock")
        ? "uv.lock"
        : pm === "poetry" && has("poetry.lock")
          ? "poetry.lock"
          : pm === "pdm" && has("pdm.lock")
            ? "pdm.lock"
            : manifest,
    );
    const install =
      pm === "uv"
        ? "uv sync"
        : pm === "poetry"
          ? "poetry install"
          : pm === "pdm"
            ? "pdm install"
            : pm === "pipenv"
              ? "pipenv install"
              : pm === "hatch"
                ? "hatch env create"
                : has("requirements.txt")
                  ? "pip install -r requirements.txt"
                  : "pip install .";
    cmd("install", install, pmEv);
    const runner =
      pm === "uv"
        ? "uv run "
        : pm === "poetry"
          ? "poetry run "
          : pm === "pdm"
            ? "pdm run "
            : pm === "pipenv"
              ? "pipenv run "
              : pm === "hatch"
                ? "hatch run "
                : "";
    const depText = [
      ...(Array.isArray(project.dependencies) ? project.dependencies : []),
      ...Object.values(obj(project["optional-dependencies"])).flat(),
      ...Object.values(obj(pyproject?.["dependency-groups"])).flat(),
      ...Object.keys(obj(poetry.dependencies)),
      ...Object.values(obj(poetry.group)).flatMap((g) =>
        Object.keys(obj(obj(g).dependencies)),
      ),
      ...(at("requirements.txt") ?? "").split("\n"),
      ...(at("requirements-dev.txt") ?? "").split("\n"),
    ]
      .map(
        (d) =>
          String(d)
            .trim()
            .split(/[\s<>=!~;[(]/)[0],
      )
      .filter(Boolean);
    const hasPytest =
      depText.some((d) => /^pytest$/i.test(d)) ||
      Boolean(obj(tool.pytest).ini_options) ||
      has("pytest.ini") ||
      has("conftest.py") ||
      has("tests/conftest.py");
    if (hasPytest)
      cmd(
        "test",
        `${runner}pytest`,
        has("pytest.ini") ? ev("pytest.ini") : ev(manifest),
      );
    else if (has("tox.ini")) cmd("test", "tox", ev("tox.ini"));
    if (depText.some((d) => /^ruff$/i.test(d)) || tool.ruff)
      cmd("lint", `${runner}ruff check .`, ev(manifest, "ruff"));
    if (depText.some((d) => /^mypy$/i.test(d)) || tool.mypy)
      cmd("typecheck", `${runner}mypy .`, ev(manifest, "mypy"));
    for (const d of depText)
      for (const [rx, id] of PYTHON_STACK) if (rx.test(d)) stack.add(id);
    const rp =
      str(project["requires-python"]) ?? str(obj(poetry.dependencies).python);
    const pyv = at(".python-version");
    req(
      "Python",
      rp ?? pyv?.trim().split("\n")[0] ?? null,
      rp
        ? ev("pyproject.toml", "project.requires-python")
        : pyv
          ? ev(".python-version")
          : ev(manifest),
    );
    if (pm !== "pip") req(pm, null, pmEv);
    for (const k of Object.keys({
      ...obj(project.scripts),
      ...obj(poetry.scripts),
    }))
      bins.push({ name: k, evidence: ev("pyproject.toml", "project.scripts") });
    if (str(project.name))
      packages.push({
        registry: "pypi",
        name: str(project.name) as string,
        evidence: ev("pyproject.toml", "project.name"),
      });
    if (pm === "uv") stack.add("uv");
    if (pm === "poetry") stack.add("poetry");
  }

  // Rust.
  if (cargo) {
    ecosystems.push({
      id: "rust",
      manager: "cargo",
      dir: ws,
      manifest: ev("Cargo.toml"),
    });
    const isBin = has("src/main.rs") || Array.isArray(cargo.bin);
    cmd("build", "cargo build --release", ev("Cargo.toml"));
    if (
      paths.some((p) => /^tests\/.+\.rs$/.test(p)) ||
      paths.some(
        (p) => p.endsWith(".rs") && /#\[(?:cfg\()?test/.test(at(p) ?? ""),
      )
    )
      cmd("test", "cargo test", ev("Cargo.toml"));
    if (isBin)
      cmd(
        "run",
        "cargo run",
        ev(
          has("src/main.rs") ? "src/main.rs" : "Cargo.toml",
          has("src/main.rs") ? undefined : "bin",
        ),
      );
    cmd("lint", "cargo clippy", ev("Cargo.toml"));
    const tc = at("rust-toolchain.toml") ?? at("rust-toolchain");
    const rv = str(cargoPkg["rust-version"]);
    req(
      "Rust",
      rv ??
        (tc
          ? (/channel\s*=\s*"([^"]+)"/.exec(tc)?.[1] ??
            tc.trim().split("\n")[0])
          : null),
      rv
        ? ev("Cargo.toml", "package.rust-version")
        : tc
          ? ev(
              has("rust-toolchain.toml")
                ? "rust-toolchain.toml"
                : "rust-toolchain",
            )
          : ev("Cargo.toml"),
    );
    if (str(cargoPkg.name) && cargoPkg.publish !== false)
      packages.push({
        registry: "crates",
        name: str(cargoPkg.name) as string,
        evidence: ev("Cargo.toml", "package.name"),
      });
    if (isBin && str(cargoPkg.name))
      bins.push({
        name: str(cargoPkg.name) as string,
        evidence: ev("Cargo.toml", "package.name"),
      });
  }

  // Go.
  if (gomod) {
    ecosystems.push({
      id: "go",
      manager: "go",
      dir: ws,
      manifest: ev("go.mod"),
    });
    cmd("build", "go build ./...", ev("go.mod"));
    if (paths.some((p) => p.endsWith("_test.go")))
      cmd("test", "go test ./...", ev("go.mod"));
    const goVer = /^go\s+(\d[\w.]*)/m.exec(gomod)?.[1] ?? null;
    req("Go", goVer, ev("go.mod", "go"));
    const mains = paths.filter(
      (p) =>
        /(?:^|\/)main\.go$/.test(p) && /^package main\b/m.test(at(p) ?? ""),
    );
    if (mains.some((p) => p === "main.go")) {
      cmd("run", "go run .", ev("main.go"));
      if (goModule)
        cmd("install", `go install ${goModule}@latest`, ev("go.mod", "module"));
      bins.push({
        name: goModule?.split("/").pop() ?? name,
        evidence: ev("main.go"),
      });
    }
    for (const m of mains.filter((p) => /^cmd\/[^/]+\/main\.go$/.test(p))) {
      const dir = posix.dirname(m);
      cmd("run", `go run ./${dir}`, ev(m));
      if (goModule)
        cmd(
          "install",
          `go install ${goModule}/${dir}@latest`,
          ev("go.mod", "module"),
        );
      bins.push({ name: dir.split("/")[1], evidence: ev(m) });
    }
    if (goModule && !mains.length)
      cmd("install", `go get ${goModule}`, ev("go.mod", "module"));
    if (goModule && /^(?:github\.com|gitlab\.com)\//.test(goModule))
      packages.push({
        registry: "go",
        name: goModule,
        evidence: ev("go.mod", "module"),
      });
  }

  // JVM.
  if (has("pom.xml")) {
    const mvn = has("mvnw") ? "./mvnw" : "mvn";
    ecosystems.push({
      id: "java",
      manager: "maven",
      dir: ws,
      manifest: ev("pom.xml"),
    });
    cmd("build", `${mvn} -B package`, ev(has("mvnw") ? "mvnw" : "pom.xml"));
    if (paths.some((p) => p.startsWith("src/test/")))
      cmd("test", `${mvn} test`, ev("pom.xml"));
    const jv =
      /<(?:maven\.compiler\.(?:release|source)|java\.version)>([^<]+)</.exec(
        at("pom.xml") ?? "",
      )?.[1] ?? null;
    req("Java", jv, ev("pom.xml"));
    stack.add("maven");
  }
  const gradle = ["build.gradle.kts", "build.gradle"].find(has);
  if (gradle) {
    const gw = has("gradlew") ? "./gradlew" : "gradle";
    ecosystems.push({
      id: "java",
      manager: "gradle",
      dir: ws,
      manifest: ev(gradle),
    });
    cmd("build", `${gw} build`, ev(has("gradlew") ? "gradlew" : gradle));
    if (paths.some((p) => p.startsWith("src/test/")))
      cmd("test", `${gw} test`, ev(gradle));
    if (
      /application\s*\{|id\s*\(?\s*["']application["']/.test(at(gradle) ?? "")
    )
      cmd("run", `${gw} run`, ev(gradle, "application"));
    req(
      "Java",
      /languageVersion\.set\(JavaLanguageVersion\.of\((\d+)\)\)|JavaLanguageVersion\.of\((\d+)\)/
        .exec(at(gradle) ?? "")
        ?.slice(1)
        .find(Boolean) ?? null,
      ev(gradle),
    );
    stack.add("gradle");
    if (gradle.endsWith(".kts")) stack.add("kotlin");
  }

  // .NET.
  if (csprojs.length || sln) {
    ecosystems.push({
      id: "dotnet",
      manager: "dotnet",
      dir: ws,
      manifest: ev(sln ?? csprojs[0]),
    });
    cmd("install", "dotnet restore", ev(sln ?? csprojs[0]));
    cmd("build", "dotnet build", ev(sln ?? csprojs[0]));
    const testProj = csprojs.find((p) =>
      /Microsoft\.NET\.Test\.Sdk|xunit|nunit|MSTest/i.test(at(p) ?? ""),
    );
    if (testProj) cmd("test", "dotnet test", ev(testProj));
    for (const p of csprojs) {
      const t = at(p) ?? "";
      if (
        /Sdk="Microsoft\.NET\.Sdk\.(?:Web|BlazorWebAssembly|Worker)"|<OutputType>(?:Win)?Exe<\/OutputType>/i.test(
          t,
        ) &&
        !/Test/i.test(p)
      ) {
        cmd(
          "run",
          csprojs.length === 1 && !sln
            ? "dotnet run"
            : `dotnet run --project ${p}`,
          ev(p),
        );
        break;
      }
    }
    const tfm =
      csprojs
        .map((p) => /<TargetFrameworks?>([^<]+)</.exec(at(p) ?? "")?.[1])
        .find(Boolean) ?? null;
    const gj = parseJson(at("global.json"));
    req(
      ".NET SDK",
      str(obj(gj?.sdk).version) ?? tfm?.split(";")[0] ?? null,
      gj ? ev("global.json", "sdk.version") : ev(csprojs[0] ?? sln ?? ""),
    );
    for (const p of csprojs) {
      const id = /<PackageId>([^<]+)</.exec(at(p) ?? "")?.[1];
      if (id)
        packages.push({
          registry: "nuget",
          name: id.trim(),
          evidence: ev(p, "PackageId"),
        });
    }
  }

  // Ruby, PHP, Elixir, Swift, Dart, CMake.
  if (has("Gemfile")) {
    ecosystems.push({
      id: "ruby",
      manager: "bundler",
      dir: ws,
      manifest: ev("Gemfile"),
    });
    cmd(
      "install",
      "bundle install",
      ev(has("Gemfile.lock") ? "Gemfile.lock" : "Gemfile"),
    );
    if (has(".rspec") || paths.some((p) => p.startsWith("spec/")))
      cmd(
        "test",
        "bundle exec rspec",
        ev(has(".rspec") ? ".rspec" : "Gemfile"),
      );
    else if (has("Rakefile"))
      cmd("test", "bundle exec rake test", ev("Rakefile"));
    const rv = at(".ruby-version");
    req("Ruby", rv?.trim() ?? null, ev(rv ? ".ruby-version" : "Gemfile"));
    const gemspec = paths.find(
      (p) => !p.includes("/") && p.endsWith(".gemspec"),
    );
    if (gemspec)
      packages.push({
        registry: "gem",
        name: gemspec.replace(/\.gemspec$/, ""),
        evidence: ev(gemspec),
      });
    stack.add("ruby");
  }
  if (composer) {
    ecosystems.push({
      id: "php",
      manager: "composer",
      dir: ws,
      manifest: ev("composer.json"),
    });
    cmd(
      "install",
      "composer install",
      ev(has("composer.lock") ? "composer.lock" : "composer.json"),
    );
    const cs = obj(composer.scripts);
    if (cs.test)
      cmd("test", "composer test", ev("composer.json", "scripts.test"));
    else if (has("phpunit.xml") || has("phpunit.xml.dist"))
      cmd(
        "test",
        "vendor/bin/phpunit",
        ev(has("phpunit.xml") ? "phpunit.xml" : "phpunit.xml.dist"),
      );
    req(
      "PHP",
      str(obj(composer.require).php),
      ev("composer.json", "require.php"),
    );
    if (str(composer.name) && composer.type !== "project")
      packages.push({
        registry: "packagist",
        name: str(composer.name) as string,
        evidence: ev("composer.json", "name"),
      });
  }
  if (has("mix.exs")) {
    ecosystems.push({
      id: "elixir",
      manager: "mix",
      dir: ws,
      manifest: ev("mix.exs"),
    });
    cmd("install", "mix deps.get", ev("mix.exs"));
    if (paths.some((p) => p.startsWith("test/")))
      cmd("test", "mix test", ev("mix.exs"));
    req(
      "Elixir",
      /elixir:\s*"([^"]+)"/.exec(at("mix.exs") ?? "")?.[1] ?? null,
      ev("mix.exs"),
    );
    stack.add("elixir");
  }
  if (has("Package.swift")) {
    ecosystems.push({
      id: "swift",
      manager: "swiftpm",
      dir: ws,
      manifest: ev("Package.swift"),
    });
    cmd("build", "swift build", ev("Package.swift"));
    if (paths.some((p) => p.startsWith("Tests/")))
      cmd("test", "swift test", ev("Package.swift"));
    req(
      "Swift",
      /swift-tools-version:\s*([\d.]+)/.exec(at("Package.swift") ?? "")?.[1] ??
        null,
      ev("Package.swift"),
    );
  }
  if (Object.keys(pubspec).length) {
    const flutter = Boolean(obj(pubspec.dependencies).flutter);
    const tool = flutter ? "flutter" : "dart";
    ecosystems.push({
      id: "dart",
      manager: tool,
      dir: ws,
      manifest: ev("pubspec.yaml"),
    });
    cmd("install", `${tool} pub get`, ev("pubspec.yaml"));
    if (paths.some((p) => p.startsWith("test/")))
      cmd("test", `${tool} test`, ev("pubspec.yaml"));
    req(
      flutter ? "Flutter" : "Dart",
      str(obj(pubspec.environment).sdk),
      ev("pubspec.yaml", "environment.sdk"),
    );
    if (flutter) stack.add("flutter");
    if (pubspec.publish_to !== "none" && str(pubspec.name))
      packages.push({
        registry: "pub",
        name: str(pubspec.name) as string,
        evidence: ev("pubspec.yaml", "name"),
      });
  }
  if (has("CMakeLists.txt")) {
    ecosystems.push({
      id: "cpp",
      manager: "cmake",
      dir: ws,
      manifest: ev("CMakeLists.txt"),
    });
    cmd(
      "build",
      "cmake -S . -B build && cmake --build build",
      ev("CMakeLists.txt"),
    );
    if (/enable_testing\s*\(|add_test\s*\(/i.test(at("CMakeLists.txt") ?? ""))
      cmd(
        "test",
        "ctest --test-dir build",
        ev("CMakeLists.txt", "enable_testing"),
      );
    req(
      "CMake",
      /cmake_minimum_required\s*\(\s*VERSION\s+([\d.]+)/i.exec(
        at("CMakeLists.txt") ?? "",
      )?.[1] ?? null,
      ev("CMakeLists.txt"),
    );
    stack.add("cmake");
  }

  // Task runners: Makefile and justfile targets with conventional names.
  const makefile = ["Makefile", "makefile", "GNUmakefile"].find(has);
  const targets = makefile ? makeTargets(at(makefile) ?? "") : [];
  const TARGET_KINDS: [CommandKind, string[]][] = [
    ["install", ["install", "setup", "deps", "bootstrap"]],
    ["build", ["build", "all"]],
    ["test", ["test", "check"]],
    ["run", ["run", "start", "serve"]],
    ["dev", ["dev"]],
    ["lint", ["lint"]],
    ["format", ["fmt", "format"]],
  ];
  if (makefile)
    for (const [kind, names] of TARGET_KINDS) {
      const t = names.find((n) => targets.includes(n));
      if (t && !commands.some((c) => c.kind === kind))
        cmd(kind, `make ${t}`, ev(makefile, t));
    }
  const justfile = ["justfile", "Justfile", ".justfile"].find(has);
  if (justfile) {
    const recipes = justRecipes(at(justfile) ?? "");
    for (const [kind, names] of TARGET_KINDS) {
      const t = names.find((n) => recipes.includes(n));
      if (t && !commands.some((c) => c.kind === kind))
        cmd(kind, `just ${t}`, ev(justfile, t));
    }
  }

  // Containers.
  if (has("Dockerfile")) {
    const image = name
      .toLowerCase()
      .replace(/^@[^/]+\//, "")
      .replace(/[^a-z0-9._-]+/g, "-");
    cmd("build", `docker build -t ${image} .`, ev("Dockerfile"));
    req("Docker", null, ev("Dockerfile"));
  }
  const compose = paths.find(
    (p) => !p.includes("/") && /^(?:docker-)?compose\.ya?ml$/.test(p),
  );
  if (compose) {
    cmd("run", "docker compose up", ev(compose));
    req("Docker Compose", null, ev(compose));
  }
  for (const [rx, tool] of [[/^\.tool-versions$/, ""]] as const) {
    const tv = paths.find((p) => rx.test(p));
    if (tv)
      for (const l of (at(tv) ?? "").split("\n")) {
        const m = /^([\w-]+)\s+(\S+)/.exec(l.trim());
        if (m) req(tool || m[1], m[2], ev(tv));
      }
  }

  // CI workflows (repository root only).
  const workflows = allPaths
    .filter((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p))
    .map((p) => workflowInfo(p, read(root, p, all) ?? ""));

  // Community health files (root, .github/, docs/).
  const community = Object.fromEntries(
    COMMUNITY.map(([k]) => [k, null]),
  ) as Record<CommunityFile, string | null>;
  for (const [k, rx] of COMMUNITY)
    community[k] =
      // The scope's own file first (paths are scope-relative), then the repository's.
      ((own) => (own ? prefix + own : null))(
        paths.find((p) => !p.includes("/") && rx.test(p)),
      ) ??
      allPaths.find((p) => !p.includes("/") && rx.test(p)) ??
      allPaths.find(
        (p) => /^(?:\.github|docs)\/[^/]+$/.test(p) && rx.test(p.split("/")[1]),
      ) ??
      null;
  community.issueTemplates =
    allPaths.find((p) => /^\.github\/ISSUE_TEMPLATE(?:\/|\.md$)/i.test(p)) ??
    null;
  community.pullRequestTemplate ??=
    allPaths.find((p) => /^\.github\/PULL_REQUEST_TEMPLATE\//i.test(p)) ?? null;

  const docsDir = paths.some((p) => p.startsWith("docs/"))
    ? `${prefix}docs`
    : null;
  const site = has("mkdocs.yml")
    ? "mkdocs"
    : paths.some((p) => /^docusaurus\.config\.[jt]s$/.test(p))
      ? "docusaurus"
      : paths.some((p) => /(?:^|\/)\.vitepress\/config\.[mc]?[jt]s$/.test(p))
        ? "vitepress"
        : has("docs/conf.py")
          ? "sphinx"
          : has("book.toml")
            ? "mdbook"
            : has("typedoc.json")
              ? "typedoc"
              : null;
  const examples =
    paths
      .find((p) => /^(?:examples?|samples?|demo)\//.test(p))
      ?.split("/")[0] ?? null;

  // Workspaces: declared members below the scope.
  const workspaces = facts.boundaries
    .filter(
      (b) =>
        b.path !== "." &&
        b.path !== ws &&
        isMember(b.path) &&
        hasManifest(b.path),
    )
    .map((b) => ({
      path: b.path,
      name:
        str(parseJson(read(root, `${b.path}/package.json`, all))?.name) ??
        basename(b.path),
      readme:
        allPaths.find(
          (p) =>
            posix.dirname(p) === b.path &&
            /^readme(?:\.\w+)?$/i.test(basename(p)),
        ) ?? null,
    }))
    .slice(0, 100);

  for (const p of profiles) if (PROFILE_STACK[p]) stack.add(PROFILE_STACK[p]);
  for (const l of languages.filter((l) => l.percent >= 2))
    if (LANGUAGE_STACK[l.name]) stack.add(LANGUAGE_STACK[l.name]);
  if (workflows.length) stack.add("githubactions");
  if (
    stack.has("typescript") &&
    !languages.some((l) => l.name === "JavaScript" && l.percent >= 10)
  )
    stack.delete("javascript");

  const imgs = paths.filter((p) =>
    /\.(?:svg|png|jpe?g|gif|webp|avif)$/i.test(p),
  );
  const { logo, logoDark } = pickLogo(imgs);
  const screenshots = imgs
    .filter((p) => /screenshot|screen|demo|preview/i.test(p))
    .slice(0, 12);

  const readmes = allPaths
    .filter((p) =>
      /^readme(?:\.[\w-]+)?\.(?:md|mdx|markdown|rst|txt)$|^readme$/i.test(
        basename(p),
      ),
    )
    .slice(0, 200);

  return {
    project: basename(root),
    name,
    description,
    version,
    license: {
      spdx,
      file: licenseFile ? ev(licenseFile) : null,
      declared,
      evidence: licenseEvidence,
    },
    repository,
    homepage,
    languages,
    ecosystems,
    requirements,
    commands,
    bins,
    packages,
    workflows,
    community,
    docs: {
      dir: docsDir,
      site,
      examples: examples ? `${prefix}${examples}` : null,
    },
    env: ws === "." ? envNames(root) : [],
    workspaces,
    stack: [...stack].sort(),
    assets: {
      logo: logo ? ev(logo) : null,
      logoDark: logoDark ? ev(logoDark) : null,
      screenshots: screenshots.map((s) => ev(s)),
    },
    readmes,
    // The scope's own README is left out so writing it does not change the tree.
    tree: tree(paths.filter((p) => !/^readme(?:\.[\w-]+)?$/i.test(p))),
    profiles,
    scripts,
    makeTargets: targets,
  };
}
