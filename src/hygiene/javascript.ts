import { builtinModules } from "node:module";
import { type Confidence, isTestPath, lineLocator } from "../compliance/common";
import type { Issue } from "./rules";
import {
  dirOf,
  existsInProject,
  globToRegex,
  htmlReferences,
  isGenerated,
  JS_EXTENSIONS,
  JS_SOURCE,
  joinRel,
  parseJsonc,
  readJsonc,
  scriptBlocks,
  stripComments,
} from "./source";

export type { Issue };

type Names = Set<string> | "ALL";
interface ImportRef {
  spec: string;
  line: number;
  names: Names;
  typeOnly: boolean;
  kind: "static" | "side-effect" | "dynamic" | "require" | "reexport";
  /** `export { a as b } from` pairs: imported name → exported name. */
  forwards?: { imported: string; exported: string }[];
  /** `export * from` (no namespace binding). */
  star?: boolean;
  /** require()/import() inside a try block: an optional dependency probe. */
  guarded?: boolean;
}
interface ExportDecl {
  name: string;
  line: number;
  type: boolean;
  tagged: boolean;
}
interface Module {
  path: string;
  pkg: string;
  imports: ImportRef[];
  exports: ExportDecl[];
  cjs: boolean;
  dynamicUnknown: boolean;
  globs: RegExp[];
  code: string;
  generated: boolean;
  ignoreReason: string | null;
  /** Import bindings never referenced elsewhere in the file. */
  unusedBindings: { name: string; line: number; spec: string }[];
}
interface Manifest {
  dir: string;
  path: string;
  text: string;
  json: Record<string, unknown>;
  name?: string;
  private: boolean;
  deps: Record<string, string>;
  devDeps: Record<string, string>;
  peerDeps: Record<string, string>;
  optionalDeps: Record<string, string>;
}
interface TsPaths {
  dir: string;
  baseUrl?: string;
  paths: { pattern: RegExp; targets: string[]; raw: string }[];
  types: string[];
  importHelpers: boolean;
}

export interface JsOptions {
  ignoreDependencies: string[];
  entries: string[];
  ignore: string[];
}

export interface JsReport {
  issues: Issue[];
  packages: {
    path: string;
    name?: string;
    sourceFiles: number;
    entryFiles: number;
    reachableFiles: number;
    dependencies: number;
    devDependencies: number;
    entrySource: "manifest" | "convention" | "none";
  }[];
  sourceFiles: number;
  entryFiles: number;
  reachableFiles: number;
  knipConfig: string | null;
  fallowConfig: string | null;
  notEvaluated: string[];
}

const BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
  "bun",
]);
const isBuiltin = (spec: string) =>
  spec.startsWith("node:") ||
  spec.startsWith("bun:") ||
  BUILTINS.has(spec) ||
  BUILTINS.has(spec.split("/")[0]);

export function packageName(spec: string) {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** Specifier prefixes that are bundler or framework aliases, never npm packages. */
const ALIAS_PREFIX =
  /^(?:@\/|~\/|~~\/|@@\/|#|\$lib(?:\/|$)|\$app\/|\$env\/|\$service-worker|virtual:|astro:|~icons\/|unplugin-icons\/|\.\.?$)/;

/** Package bins that differ from the package name. */
const BIN_ALIASES: Record<string, string[]> = {
  typescript: ["tsc", "tsserver"],
  "@biomejs/biome": ["biome"],
  "@playwright/test": ["playwright"],
  "@changesets/cli": ["changeset"],
  "@angular/cli": ["ng"],
  "@nestjs/cli": ["nest"],
  "@sveltejs/kit": ["svelte-kit"],
  "@remix-run/dev": ["remix"],
  "@react-router/dev": ["react-router"],
  "@commitlint/cli": ["commitlint"],
  "@graphql-codegen/cli": ["graphql-codegen", "gql-gen"],
  "@arethetypeswrong/cli": ["attw"],
  "npm-run-all": ["run-s", "run-p", "npm-run-all"],
  "npm-run-all2": ["run-s", "run-p", "npm-run-all"],
  "markdownlint-cli2": ["markdownlint-cli2"],
  "markdownlint-cli": ["markdownlint"],
  "webpack-cli": ["webpack"],
  "@vue/cli-service": ["vue-cli-service"],
  "react-scripts": ["react-scripts"],
  "ts-node": ["ts-node", "ts-node-esm"],
  "@storybook/cli": ["sb", "storybook"],
  "drizzle-kit": ["drizzle-kit"],
  "@microsoft/api-extractor": ["api-extractor"],
  "vue-tsc": ["vue-tsc"],
  "svelte-check": ["svelte-check"],
  nuxi: ["nuxi", "nuxt"],
  nuxt: ["nuxi", "nuxt"],
  "@nx/workspace": ["nx"],
  "sequelize-cli": ["sequelize", "sequelize-cli"],
  "@redocly/cli": ["redocly"],
  "@lhci/cli": ["lhci"],
  "@cloudflare/wrangler": ["wrangler"],
  "@electron-forge/cli": ["electron-forge"],
};

/** Files whose presence implies the tool package is used. */
const IMPLICIT_BY_FILE: [RegExp, string[]][] = [
  [/^tsconfig[\w.-]*\.json$|^jsconfig\.json$/, ["typescript"]],
  [/^\.husky\//, ["husky"]],
  [/^\.lintstagedrc|^lint-staged\.config\./, ["lint-staged"]],
  [/^biome\.jsonc?$/, ["@biomejs/biome"]],
  [/^\.prettierrc|^prettier\.config\./, ["prettier"]],
  [/^\.eslintrc|^eslint\.config\./, ["eslint"]],
  [/^\.stylelintrc|^stylelint\.config\./, ["stylelint"]],
  [/^jest\.config\./, ["jest"]],
  [/^vitest\.(?:config|workspace)\./, ["vitest"]],
  [/^playwright\.config\./, ["@playwright/test", "playwright"]],
  [/^cypress\.config\./, ["cypress"]],
  [/^\.babelrc|^babel\.config\./, ["@babel/core"]],
  [/^postcss\.config\./, ["postcss"]],
  [/^tailwind\.config\./, ["tailwindcss"]],
  [/^\.commitlintrc|^commitlint\.config\./, ["@commitlint/cli"]],
  [/^\.changeset\//, ["@changesets/cli"]],
  [/^\.storybook\//, ["storybook"]],
  [/^\.?knip\.jsonc?$|^knip\.config\./, ["knip"]],
  [/^\.jscpd\.json$/, ["jscpd"]],
  [/^\.markdownlint/, ["markdownlint-cli2", "markdownlint-cli"]],
  [/^\.?cspell\.json$|^cspell\.config\./, ["cspell"]],
  [/^typedoc\.json$/, ["typedoc"]],
  [/^nodemon\.json$/, ["nodemon"]],
  [/^\.mocharc/, ["mocha"]],
  [/^\.nycrc/, ["nyc"]],
  [/^\.c8rc/, ["c8"]],
  [/^turbo\.json$/, ["turbo"]],
  [/^nx\.json$/, ["nx"]],
  [/^lerna\.json$/, ["lerna"]],
  [/^wrangler\.(?:toml|jsonc?)$/, ["wrangler"]],
  [/^drizzle\.config\./, ["drizzle-kit"]],
  [/(?:^|\/)schema\.prisma$/, ["prisma", "@prisma/client"]],
  [/^\.releaserc|^release\.config\./, ["semantic-release"]],
  [/^\.release-it\./, ["release-it"]],
  [/^svelte\.config\./, ["@sveltejs/kit", "svelte"]],
  [/^next\.config\./, ["next"]],
  [/^nuxt\.config\./, ["nuxt"]],
  [/^astro\.config\./, ["astro"]],
  [/^vite\.config\./, ["vite"]],
  [
    /^angular\.json$/,
    ["@angular/cli", "@angular-devkit/build-angular", "@angular/build"],
  ],
];
const IMPLICIT_BY_MANIFEST_KEY: Record<string, string[]> = {
  prettier: ["prettier"],
  eslintConfig: ["eslint"],
  jest: ["jest"],
  "lint-staged": ["lint-staged"],
  commitlint: ["@commitlint/cli"],
  stylelint: ["stylelint"],
  babel: ["@babel/core"],
  browserslist: ["browserslist"],
  mocha: ["mocha"],
  ava: ["ava"],
  c8: ["c8"],
  nyc: ["nyc"],
  release: ["semantic-release"],
  knip: ["knip"],
  jscpd: ["jscpd"],
  xo: ["xo"],
  "simple-git-hooks": ["simple-git-hooks"],
  remarkConfig: ["remark-cli"],
  "size-limit": ["size-limit"],
};
/** Type packages for ambient globals that are rarely imported by name. */
const GLOBAL_TYPES = new Set([
  "node",
  "bun",
  "jest",
  "mocha",
  "jasmine",
  "web",
  "chrome",
  "firefox-webext-browser",
  "google.maps",
  "gtag.js",
  "offscreencanvas",
  "dom-speech-recognition",
  "wicg-file-system-access",
  "serviceworker",
  "webpack-env",
  "vscode",
]);
/** Fallback peer relationships when node_modules is absent. */
const FRAMEWORK_PEERS: Record<string, string[]> = {
  next: ["react", "react-dom"],
  gatsby: ["react", "react-dom"],
  "@remix-run/react": ["react", "react-dom"],
  "react-router": ["react", "react-dom"],
  expo: ["react", "react-native"],
  "@testing-library/react": ["react", "react-dom", "@testing-library/dom"],
  "@vitejs/plugin-react": ["react", "react-dom"],
  "@vitejs/plugin-vue": ["vue"],
  "@sveltejs/kit": ["svelte", "vite"],
  "@sveltejs/vite-plugin-svelte": ["svelte", "vite"],
  nuxt: ["vue", "vue-router"],
  "@angular/core": ["rxjs", "zone.js", "tslib"],
  "@nestjs/core": ["reflect-metadata", "rxjs"],
  "@nestjs/common": ["reflect-metadata", "rxjs"],
  "styled-components": ["react", "react-dom"],
  "ts-jest": ["jest", "typescript"],
  "eslint-config-next": ["eslint"],
  "@typescript-eslint/eslint-plugin": ["@typescript-eslint/parser"],
};

const CONVENTIONAL_ENTRY: RegExp[] = [
  /^(?:src\/)?(?:index|main|cli|server|app|worker|entry|bootstrap|start|mod)\.[cm]?[jt]sx?$/,
  /(?:^|\/)[^/]+\.config\.[cm]?[jt]s$/,
  /(?:^|\/)\.[^/]+rc\.[cm]?[jt]s$/,
  /(?:^|\/)(?:jest|vitest|playwright|cypress)\.(?:setup|config|workspace)[^/]*$/,
  /(?:^|\/)(?:setupTests|test-setup|setup-tests)\.[cm]?[jt]sx?$/,
  /(?:^|\/)\.storybook\//,
  /\.(?:stories|story)\.[cm]?[jt]sx?$/,
  /^(?:scripts|tools|bin)\/[^/]+\.[cm]?[jt]s$/,
  /(?:^|\/)(?:sw|service-worker|preload)\.[cm]?[jt]s$/,
  /(?:^|\/)(?:migrations?|seeds?|seeders)\//,
  /^(?:api|functions|netlify\/functions|supabase\/functions)\//,
  /(?:^|\/)global(?:Setup|Teardown)\.[cm]?[jt]s$/,
];
const FRAMEWORK_ENTRY: [string[], RegExp[]][] = [
  [
    ["next"],
    [
      /^(?:src\/)?pages\//,
      // App Router file conventions (Next.js 13-16), including metadata routes.
      /^(?:src\/)?app\/(?:.*\/)?(?:page|layout|template|loading|error|global-error|not-found|global-not-found|forbidden|unauthorized|default|route|head|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.[cm]?[jt]sx?$/,
      // Root conventions: proxy (Next.js 16, replaces middleware), instrumentation, MDX.
      /^(?:src\/)?(?:middleware|proxy|instrumentation|instrumentation-client|mdx-components)\.[cm]?[jt]sx?$/,
    ],
  ],
  [
    ["@remix-run/dev", "@remix-run/react", "@react-router/dev", "react-router"],
    [/^app\/(?:root|entry\.client|entry\.server|routes)(?:\.|\/)/],
  ],
  [
    ["@sveltejs/kit"],
    [
      /^src\/(?:routes\/|params\/|hooks(?:\.server|\.client)?\.[jt]s$|service-worker)/,
    ],
  ],
  [
    ["nuxt"],
    [
      /^(?:app\/)?(?:pages|layouts|middleware|plugins|server|composables|components|utils|modules|stores)\//,
      /^(?:app\/)?(?:app|error)\.vue$/,
      /^app\.config\.[jt]s$/,
    ],
  ],
  [["astro"], [/^src\/(?:pages|content|actions)\//, /^src\/middleware\./]],
  [
    ["gatsby"],
    [
      /^gatsby-(?:browser|node|ssr|config)\.[jt]sx?$/,
      /^src\/(?:pages|templates|api)\//,
    ],
  ],
  [
    ["@docusaurus/core"],
    [/^(?:docusaurus\.config|sidebars)\.[jt]s$/, /^src\/(?:pages|theme)\//],
  ],
  [["expo-router"], [/^(?:src\/)?app\//]],
  [["@angular/core"], [/^src\/(?:main|polyfills|test)\.ts$/]],
  [["vitepress"], [/^\.vitepress\//]],
  [["@nestjs/core"], [/^src\/main\.ts$/]],
];

/** Framework dependencies that auto-import components or composables, defeating static reachability. */
const AUTO_IMPORT = ["nuxt", "unplugin-auto-import", "unplugin-vue-components"];

const RE_IMPORT_FROM =
  /(?:^|[^.\w$])import\s+(type\s+)?([\w$*{}\s,]+?)\s*from\s*(["'])([^"'\n]+)\3/g;
const RE_IMPORT_BARE = /(?:^|[^.\w$])import\s*(["'])([^"'\n]+)\1/g;
const RE_EXPORT_FROM =
  /(?:^|[^.\w$])export\s+(type\s+)?(?:\*\s*(?:as\s+([\w$]+))?|\{([\w$\s,]*)\})\s*from\s*(["'])([^"'\n]+)\4/g;
const RE_DYNAMIC =
  /(?:^|[^.\w$])import\s*\(\s*(?:(["'])([^"'\n]+)\1|`([^`]*)`|([^)\s][^)]*))/g;
const RE_REQUIRE =
  /(?:^|[^.\w$])(?:require(?:\.resolve)?|(?:jest|vi)\.(?:mock|requireActual|importActual|doMock|unmock|requireMock))\s*\(\s*(?:(["'])([^"'\n]+)\1|`([^`]*)`)/g;
const RE_GLOB =
  /import\.meta\.glob(?:Eager)?\s*(?:<[^>]*>)?\s*\(\s*(?:\[([^\]]*)\]|(["'`])([^"'`]+)\2)/g;
const RE_CONTEXT =
  /require\.context\s*\(\s*(["'])([^"']+)\1(?:\s*,\s*(true|false))?/g;
const RE_URL =
  /new\s+URL\s*\(\s*(["'])(\.{1,2}\/[^"']+)\1\s*,\s*import\.meta\.url/g;
const RE_EXPORT_DEFAULT = /(?:^|[^.\w$])export\s+default\b/g;
const RE_EXPORT_DECL =
  /(?:^|[^.\w$])export\s+(?:declare\s+)?(?:(?:async\s+)?function\s*\*?\s*|(?:abstract\s+)?class\s+|(?:const\s+)?enum\s+|(?:const|let|var)\s+|(interface|type)\s+|(?:namespace|module)\s+)([\w$]+)/g;
const RE_EXPORT_LIST =
  /(?:^|[^.\w$])export\s+(type\s+)?\{([\w$\s,]*)\}(?!\s*from)/g;
const RE_CJS =
  /(?:^|[^.\w$])(?:module\.exports\b|exports\.[\w$]+\s*=|export\s*=)/;
const TAGS = /@(?:public|internal|alpha|beta|lintignore)\b/;

function parseClause(clause: string): Names {
  if (/\*\s*as\s+/.test(clause)) return "ALL";
  const names = new Set<string>();
  const brace = clause.indexOf("{");
  const head = (brace === -1 ? clause : clause.slice(0, brace))
    .replace(/,/g, " ")
    .trim();
  if (head && head !== "type") names.add("default");
  if (brace !== -1) {
    const inner = clause.slice(brace + 1, clause.lastIndexOf("}"));
    for (const raw of inner.split(",")) {
      const item = raw
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (item) names.add(item);
    }
  }
  return names;
}

function parseModule(
  path: string,
  pkg: string,
  raw: string,
  ignoreReason: string | null,
): Module {
  const scriptText = scriptBlocks(path, raw);
  const code = stripComments(scriptText, "c");
  // Same offsets with string, template, and regex contents blanked: a keyword
  // match only counts when it is real code, not text inside a literal.
  const masked = stripComments(scriptText, "c", true);
  const real = (m: RegExpMatchArray) => {
    const at0 = (m.index ?? 0) + (/^[^\w$]/.test(m[0]) ? 1 : 0);
    return masked.slice(at0, at0 + 3) === code.slice(at0, at0 + 3);
  };
  const at = lineLocator(code);
  /** True when an offset sits inside an unclosed `try {` block (brace-balanced on masked code). */
  const insideTry = (offset: number) => {
    const before = masked.slice(Math.max(0, offset - 2000), offset);
    const t = before.lastIndexOf("try");
    if (t === -1 || !/^try\s*\{/.test(before.slice(t))) return false;
    let depth = 0;
    for (const ch of before.slice(t)) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
    }
    return depth > 0;
  };
  const imports: ImportRef[] = [];
  const exports: ExportDecl[] = [];
  const rawLines = scriptText.split("\n");
  const tagged = (line: number) => {
    for (let l = line - 2; l >= Math.max(0, line - 8); l--) {
      const text = rawLines[l] ?? "";
      if (TAGS.test(text)) return true;
      if (/^\s*(?:export|import|const|let|function|class)\b/.test(text))
        return false;
    }
    return false;
  };
  const off = (m: RegExpMatchArray) =>
    (m.index ?? 0) + (/^[^\w$]/.test(m[0]) ? 1 : 0);
  const bindings: { name: string; line: number; spec: string }[] = [];
  const importRanges: [number, number][] = [];
  for (const m of code.matchAll(RE_IMPORT_FROM)) {
    if (!real(m)) continue;
    const start = off(m);
    importRanges.push([start, (m.index ?? 0) + m[0].length]);
    const clause = m[2];
    const brace = clause.indexOf("{");
    const head = (brace === -1 ? clause : clause.slice(0, brace))
      .replace(/,/g, " ")
      .trim();
    const ns = /\*\s*as\s+([\w$]+)/.exec(head);
    if (ns) bindings.push({ name: ns[1], line: at(start), spec: m[4] });
    else if (head && head !== "type")
      bindings.push({
        name: head.split(/\s+/).pop() as string,
        line: at(start),
        spec: m[4],
      });
    if (brace !== -1)
      for (const item of clause
        .slice(brace + 1, clause.lastIndexOf("}"))
        .split(",")) {
        const parts = item
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/);
        const local = (parts[1] ?? parts[0])?.trim();
        if (local) bindings.push({ name: local, line: at(start), spec: m[4] });
      }
    imports.push({
      spec: m[4],
      line: at(off(m)),
      names: parseClause(m[2]),
      typeOnly: Boolean(m[1]),
      kind: "static",
    });
  }
  for (const m of code.matchAll(RE_IMPORT_BARE)) {
    if (!real(m)) continue;
    imports.push({
      spec: m[2],
      line: at(off(m)),
      names: new Set(),
      typeOnly: false,
      kind: "side-effect",
    });
  }
  for (const m of code.matchAll(RE_EXPORT_FROM)) {
    if (!real(m)) continue;
    const line = at(off(m));
    if (m[3] !== undefined) {
      const forwards: { imported: string; exported: string }[] = [];
      for (const raw of m[3].split(",")) {
        const parts = raw
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/);
        if (!parts[0]) continue;
        forwards.push({
          imported: parts[0].trim(),
          exported: (parts[1] ?? parts[0]).trim(),
        });
        exports.push({
          name: (parts[1] ?? parts[0]).trim(),
          line,
          type: Boolean(m[1]),
          tagged: true,
        });
      }
      imports.push({
        spec: m[5],
        line,
        names: new Set(),
        typeOnly: Boolean(m[1]),
        kind: "reexport",
        forwards,
      });
    } else if (m[2]) {
      exports.push({ name: m[2], line, type: false, tagged: true });
      imports.push({
        spec: m[5],
        line,
        names: "ALL",
        typeOnly: Boolean(m[1]),
        kind: "reexport",
        forwards: [],
      });
    } else
      imports.push({
        spec: m[5],
        line,
        names: new Set(),
        typeOnly: Boolean(m[1]),
        kind: "reexport",
        star: true,
      });
  }
  let dynamicUnknown = false;
  const globs: RegExp[] = [];
  /**
   * A partially literal specifier (`"./impl/" + n + ".js"`, `\`./impl/${n}.js\``)
   * loads any file matching its literal prefix and suffix: glob it, and mark the
   * package as dynamically loaded so unreachable files there stay low confidence.
   */
  const partial = (prefix: string, suffix: string) => {
    dynamicUnknown = true;
    if (!/^\.{1,2}\//.test(prefix)) return;
    const base = joinRel(dirOf(path), prefix);
    const stem = suffix.replace(/\.(?:[cm]?[jt]sx?)$/, "");
    const anyExt = stem !== suffix || suffix === "";
    globs.push(
      new RegExp(
        `^${escapeRe(base)}${base && !base.endsWith("/") && /\/$/.test(prefix) ? "/" : ""}.*${escapeRe(stem)}${anyExt ? "(?:\\.(?:[cm]?[jt]sx?|vue|svelte|astro))?" : ""}$`,
      ),
    );
  };
  /** The rest of a call's argument after a string literal, when it continues with `+`. */
  const concatenated = (end: number) => {
    const rest = code.slice(end, end + 400);
    if (!/^\s*\+/.test(rest)) return null;
    let depth = 0;
    let k = 0;
    for (; k < rest.length; k++) {
      const c = rest[k];
      if (c === "(") depth++;
      else if (c === ")") {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) break;
    }
    const expr = rest.slice(0, k);
    return /\+\s*(["'])([^"'\n]*)\1\s*$/.exec(expr)?.[2] ?? "";
  };
  const template = (body: string) => {
    const open = body.indexOf("${");
    const close = body.lastIndexOf("}");
    partial(body.slice(0, open), close > open ? body.slice(close + 1) : "");
  };
  for (const m of code.matchAll(RE_DYNAMIC)) {
    if (!real(m)) continue;
    const line = at(off(m));
    if (m[2]) {
      const suffix = concatenated((m.index ?? 0) + m[0].length);
      if (suffix !== null) partial(m[2], suffix);
      else
        imports.push({
          spec: m[2],
          line,
          names: "ALL",
          typeOnly: false,
          kind: "dynamic",
        });
    } else if (m[3] !== undefined) {
      if (!m[3].includes("${"))
        imports.push({
          spec: m[3],
          line,
          names: "ALL",
          typeOnly: false,
          kind: "dynamic",
        });
      else template(m[3]);
    } else dynamicUnknown = true;
  }
  for (const m of code.matchAll(RE_REQUIRE)) {
    if (!real(m)) continue;
    if (m[3]?.includes("${")) {
      template(m[3]);
      continue;
    }
    const spec = m[2] ?? m[3];
    if (m[2]) {
      const suffix = concatenated((m.index ?? 0) + m[0].length);
      if (suffix !== null) {
        partial(m[2], suffix);
        continue;
      }
    }
    if (spec)
      imports.push({
        spec,
        line: at(off(m)),
        names: "ALL",
        typeOnly: false,
        guarded: insideTry(off(m)),
        kind: "require",
      });
  }
  for (const m of code.matchAll(RE_URL)) {
    if (!real(m)) continue;
    imports.push({
      spec: m[2],
      line: at(m.index ?? 0),
      names: "ALL",
      typeOnly: false,
      kind: "dynamic",
    });
  }
  for (const m of code.matchAll(RE_GLOB)) {
    if (!real(m)) continue;
    const patterns = m[1]
      ? [...m[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1])
      : [m[3]];
    for (const p of patterns)
      if (p && !p.startsWith("!"))
        globs.push(
          globToRegex(p.startsWith("/") ? p.slice(1) : joinRel(dirOf(path), p)),
        );
  }
  for (const m of code.matchAll(RE_CONTEXT)) {
    if (!real(m)) continue;
    const base = joinRel(dirOf(path), m[2]).replace(
      /[.+^$()|[\]\\{}*?]/g,
      "\\$&",
    );
    globs.push(new RegExp(m[3] === "false" ? `^${base}/[^/]+$` : `^${base}/`));
  }
  for (const m of code.matchAll(RE_EXPORT_DEFAULT)) {
    if (!real(m)) continue;
    const line = at(off(m));
    exports.push({ name: "default", line, type: false, tagged: tagged(line) });
  }
  for (const m of code.matchAll(RE_EXPORT_DECL)) {
    if (!real(m)) continue;
    const line = at(off(m));
    exports.push({
      name: m[2],
      line,
      type: Boolean(m[1]),
      tagged: tagged(line),
    });
  }
  for (const m of code.matchAll(RE_EXPORT_LIST)) {
    if (!real(m)) continue;
    const line = at(off(m));
    for (const raw of m[2].split(",")) {
      const isType = Boolean(m[1]) || /^\s*type\s+/.test(raw);
      const parts = raw
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/);
      const name = (parts[1] ?? parts[0])?.trim();
      if (name)
        exports.push({ name, line, type: isType, tagged: tagged(line) });
    }
  }
  // Usage: masked code outside import statements, plus templates in single-file components.
  let usage = masked;
  for (const [a, b] of importRanges)
    usage = usage.slice(0, a) + " ".repeat(b - a) + usage.slice(b);
  if (/\.(?:vue|svelte|astro)$/.test(path))
    usage += `\n${raw.replace(/<script\b[\s\S]*?<\/script>/gi, " ")}`;
  const jsx = /\.[jt]sx$/.test(path);
  const svelte = /\.svelte$/.test(path);
  const unusedBindings = bindings.filter((b) => {
    // Only real identifiers; anything else came from an unusual clause and is never reported.
    if (!/^[A-Za-z_$][\w$]*$/.test(b.name)) return false;
    if (jsx && /^(?:React|h|Fragment|jsx)$/.test(b.name)) return false;
    const re = new RegExp(`(?<![\\w$])${escapeRe(b.name)}(?![\\w$])`);
    if (re.test(usage)) return false;
    // Svelte store auto-subscriptions: `$count` (script or markup) uses `count`.
    if (
      svelte &&
      new RegExp(`(?<![\\w$])\\$${escapeRe(b.name)}(?![\\w$])`).test(usage)
    )
      return false;
    const kebab = b.name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
    return !(kebab !== b.name && new RegExp(`<${kebab}[\\s/>]`).test(usage));
  });
  return {
    path,
    pkg,
    imports,
    exports,
    unusedBindings,
    cjs: RE_CJS.test(masked),
    dynamicUnknown,
    globs,
    code,
    generated: isGenerated(path, raw),
    ignoreReason,
  };
}

function manifestLine(text: string, section: string, name: string) {
  const sectionAt = text.indexOf(`"${section}"`);
  const from = sectionAt === -1 ? 0 : sectionAt;
  const idx = text.indexOf(
    `"${name}"`,
    from + (sectionAt === -1 ? 0 : section.length + 2),
  );
  return idx === -1 ? 1 : text.slice(0, idx).split("\n").length;
}

function readManifest(
  root: string,
  path: string,
  text: string,
): Manifest | null {
  const json = parseJsonc(text);
  if (!json || typeof json !== "object") return null;
  const rec = (k: string) => {
    const v = json[k];
    return v && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, string>)
      : {};
  };
  void root;
  return {
    dir: dirOf(path),
    path,
    text,
    json,
    name: typeof json.name === "string" ? json.name : undefined,
    private: json.private === true,
    deps: rec("dependencies"),
    devDeps: rec("devDependencies"),
    peerDeps: rec("peerDependencies"),
    optionalDeps: rec("optionalDependencies"),
  };
}

function leafStrings(value: unknown, out: string[] = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) leafStrings(v, out);
  else if (value && typeof value === "object")
    for (const v of Object.values(value)) leafStrings(v, out);
  return out;
}

/** TypeScript 5.5 `${configDir}` template variable. */
const CONFIG_DIR = "$" + "{configDir}";
interface LoadedTsConfig {
  /** baseUrl resolved to a project-relative directory, when the chain declares one. */
  baseUrl?: string;
  paths?: Record<string, string[]>;
  /** Directory `paths` are relative to when no baseUrl is set (the declaring config's). */
  pathsDir: string;
  types?: string[];
  importHelpers?: boolean;
  /** Project references (`references[].path`) resolved to config files. */
  references: string[];
}

/** Resolves an `extends` entry: relative paths, or packages under node_modules up the tree. */
function extendsTarget(root: string, dir: string, parent: string) {
  if (/^\.{1,2}\//.test(parent))
    return joinRel(dir, /\.json$/.test(parent) ? parent : `${parent}.json`);
  if (parent.startsWith("/") || parent.includes("\\") || parent.includes(":"))
    return null;
  const parts = dir ? dir.split("/") : [];
  for (let k = parts.length; k >= 0; k--) {
    const base = joinRel(parts.slice(0, k).join("/"), "node_modules", parent);
    for (const candidate of /\.json$/.test(parent)
      ? [base]
      : [`${base}.json`, `${base}/tsconfig.json`])
      if (existsInProject(root, candidate)) return candidate;
  }
  return null;
}

/**
 * Loads a tsconfig/jsconfig with its `extends` chain (relative files and
 * node_modules packages, arrays merged in order) and lists its project
 * references. `${configDir}` resolves to the directory of the config being loaded.
 */
function loadTsConfig(
  root: string,
  rel: string,
  depth = 0,
  leafDir = dirOf(rel),
  seen = new Set<string>(),
): LoadedTsConfig | null {
  if (seen.has(rel) || depth > 6) return null;
  seen.add(rel);
  const json = readJsonc<{
    extends?: string | string[];
    references?: { path?: string }[];
    compilerOptions?: {
      baseUrl?: string;
      paths?: Record<string, string[]>;
      types?: string[];
      importHelpers?: boolean;
    };
  }>(root, rel);
  if (!json || typeof json !== "object") return null;
  const dir = dirOf(rel);
  const at = (value: string) =>
    value.startsWith(CONFIG_DIR)
      ? joinRel(leafDir, value.slice(CONFIG_DIR.length).replace(/^\//, ""))
      : joinRel(dir, value);
  let merged: LoadedTsConfig = { pathsDir: dir, references: [] };
  const parents = Array.isArray(json.extends)
    ? json.extends
    : typeof json.extends === "string"
      ? [json.extends]
      : [];
  for (const parent of parents) {
    if (typeof parent !== "string") continue;
    const target = extendsTarget(root, dir, parent);
    const base = target
      ? loadTsConfig(root, target, depth + 1, leafDir, seen)
      : null;
    if (!base) continue;
    merged = {
      ...merged,
      ...(base.baseUrl !== undefined ? { baseUrl: base.baseUrl } : {}),
      ...(base.paths ? { paths: base.paths, pathsDir: base.pathsDir } : {}),
      ...(base.types ? { types: base.types } : {}),
      ...(base.importHelpers !== undefined
        ? { importHelpers: base.importHelpers }
        : {}),
    };
  }
  const co = json.compilerOptions ?? {};
  if (typeof co.baseUrl === "string") merged.baseUrl = at(co.baseUrl);
  if (co.paths && typeof co.paths === "object") {
    // `${configDir}` targets are made project-relative here; others stay relative.
    merged.paths = Object.fromEntries(
      Object.entries(co.paths).map(([k, v]) => [
        k,
        (Array.isArray(v) ? v : []).map((t) =>
          typeof t === "string" && t.startsWith(CONFIG_DIR) ? `/${at(t)}` : t,
        ),
      ]),
    );
    merged.pathsDir = dir;
  }
  if (Array.isArray(co.types)) merged.types = co.types;
  if (typeof co.importHelpers === "boolean")
    merged.importHelpers = co.importHelpers;
  for (const ref of Array.isArray(json.references) ? json.references : [])
    if (typeof ref?.path === "string") {
      const target = joinRel(dir, ref.path);
      merged.references.push(
        /\.json$/.test(target) ? target : joinRel(target, "tsconfig.json"),
      );
    }
  return merged;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/**
 * Static JavaScript/TypeScript hygiene: module reachability from entry points,
 * export usage, unresolved relative imports, and dependency declarations.
 * Heuristic by design; uncertain cases lower confidence instead of reporting.
 */
export function analyzeJavaScript(
  root: string,
  files: string[],
  read: (path: string) => string | null,
  ignoreReasonOf: (path: string, text: string) => string | null,
  options: JsOptions,
): JsReport {
  const fileSet = new Set(files);
  const issues: Issue[] = [];
  const notEvaluated: string[] = [];
  const manifests: Manifest[] = [];
  for (const f of files)
    if (/(?:^|\/)package\.json$/.test(f)) {
      const text = read(f);
      const m = text === null ? null : readManifest(root, f, text);
      if (m) manifests.push(m);
    }
  const sources = files.filter(
    (f) => JS_SOURCE.test(f) && !f.endsWith(".d.ts"),
  );
  const empty: JsReport = {
    issues,
    packages: [],
    sourceFiles: 0,
    entryFiles: 0,
    reachableFiles: 0,
    knipConfig: null,
    fallowConfig: null,
    notEvaluated,
  };
  if (!sources.length && !manifests.length) return empty;
  const pkgDirs = manifests
    .map((m) => m.dir)
    .sort((a, b) => b.length - a.length);
  const nearest = (path: string) =>
    pkgDirs.find((d) => d === "" || path === d || path.startsWith(`${d}/`)) ??
    "";
  const manifestByDir = new Map(manifests.map((m) => [m.dir, m]));
  const workspaceByName = new Map<string, Manifest>();
  for (const m of manifests) if (m.name) workspaceByName.set(m.name, m);

  // Optional knip configuration: entry/project/ignore globs and ignored dependencies.
  let knipConfig: string | null = null;
  const knipEntries: RegExp[] = options.entries.map(globToRegex);
  const knipIgnore: RegExp[] = options.ignore.map(globToRegex);
  const ignoreDeps = new Set(options.ignoreDependencies);
  const ignoreDepPatterns: RegExp[] = [];
  const takeKnip = (cfg: Record<string, unknown>, base: string) => {
    for (const g of leafStrings(cfg.entry))
      if (!g.startsWith("!")) knipEntries.push(globToRegex(joinRel(base, g)));
    for (const g of leafStrings(cfg.ignore))
      knipIgnore.push(globToRegex(joinRel(base, g)));
    for (const d of leafStrings(cfg.ignoreDependencies))
      if (/[*^$\\]/.test(d)) {
        try {
          ignoreDepPatterns.push(new RegExp(d));
        } catch {
          // Unparseable patterns are ignored; knip itself owns its config.
        }
      } else ignoreDeps.add(d);
  };
  for (const name of ["knip.json", "knip.jsonc", ".knip.json", ".knip.jsonc"])
    if (fileSet.has(name)) {
      const cfg = readJsonc(root, name);
      if (cfg) {
        knipConfig = name;
        takeKnip(cfg, "");
        const ws = cfg.workspaces;
        if (ws && typeof ws === "object")
          for (const [dir, sub] of Object.entries(
            ws as Record<string, unknown>,
          ))
            if (sub && typeof sub === "object" && !/[*{]/.test(dir))
              takeKnip(sub as Record<string, unknown>, dir === "." ? "" : dir);
      }
    }
  const rootManifest = manifestByDir.get("");
  if (
    !knipConfig &&
    rootManifest?.json.knip &&
    typeof rootManifest.json.knip === "object"
  ) {
    knipConfig = "package.json#knip";
    takeKnip(rootManifest.json.knip as Record<string, unknown>, "");
  }
  // fallow configuration (static JSON/JSONC/TOML): entry, dynamicallyLoaded, ignorePatterns, ignoreDependencies.
  let fallowConfig: string | null = null;
  for (const name of [
    ".fallowrc.json",
    ".fallowrc.jsonc",
    "fallow.toml",
    ".fallow.toml",
  ]) {
    if (fallowConfig || !fileSet.has(name)) continue;
    let cfg: Record<string, unknown> | null = null;
    if (name.endsWith(".toml")) {
      try {
        cfg = Bun.TOML.parse(read(name) ?? "") as Record<string, unknown>;
      } catch {
        cfg = null;
      }
    } else cfg = readJsonc(root, name);
    if (!cfg) continue;
    fallowConfig = name;
    for (const g of [
      ...leafStrings(cfg.entry),
      ...leafStrings(cfg.dynamicallyLoaded),
    ])
      if (!g.startsWith("!")) knipEntries.push(globToRegex(g));
    for (const g of leafStrings(cfg.ignorePatterns))
      knipIgnore.push(globToRegex(g));
    for (const d of leafStrings(cfg.ignoreDependencies))
      if (d.includes("*")) ignoreDepPatterns.push(globToRegex(d));
      else ignoreDeps.add(d);
  }
  if (
    !knipConfig &&
    files.some((f) => /^\.?knip\.config\.[cm]?[jt]s$|^knip\.ts$/.test(f))
  )
    notEvaluated.push(
      "knip.ts/knip.config.* is executable configuration and was not loaded; entries and ignores it declares are not applied.",
    );

  // tsconfig path aliases per directory (nearest wins). Every tsconfig*.json
  // and jsconfig.json in a directory contributes, plus configs reached through
  // solution-style `references` (tsconfig.app.json, tsconfig.node.json).
  const tsByDir = new Map<string, TsPaths>();
  const addTs = (dir: string, cfg: LoadedTsConfig) => {
    const cur = tsByDir.get(dir) ?? {
      dir,
      baseUrl: undefined,
      paths: [],
      types: [],
      importHelpers: false,
    };
    const base = cfg.baseUrl ?? cfg.pathsDir;
    for (const [pattern, targets] of Object.entries(cfg.paths ?? {})) {
      const resolved = targets
        .filter((t): t is string => typeof t === "string")
        .map((t) => (t.startsWith("/") ? t.slice(1) : joinRel(base, t)));
      if (
        cur.paths.some(
          (p) =>
            p.raw === pattern && p.targets.join("\0") === resolved.join("\0"),
        )
      )
        continue;
      cur.paths.push({
        raw: pattern,
        pattern: new RegExp(`^${escapeRe(pattern).replace("\\*", "(.*)")}$`),
        targets: resolved,
      });
    }
    if (cur.baseUrl === undefined) cur.baseUrl = cfg.baseUrl;
    cur.types.push(...(cfg.types ?? []));
    cur.importHelpers ||= Boolean(cfg.importHelpers);
    tsByDir.set(dir, cur);
  };
  for (const f of files)
    if (/(?:^|\/)(?:tsconfig(?:\.[\w-]+)*|jsconfig)\.json$/.test(f)) {
      const cfg = loadTsConfig(root, f);
      if (!cfg) continue;
      addTs(dirOf(f), cfg);
      for (const ref of cfg.references.slice(0, 50)) {
        const sub = loadTsConfig(root, ref);
        if (sub) addTs(dirOf(f), sub);
      }
    }
  const tsconfigs = [...tsByDir.values()];
  // TypeScript prefers the pattern with the longest literal prefix.
  for (const t of tsconfigs)
    t.paths.sort(
      (a, b) =>
        Number(b.raw.includes("*") === false) -
          Number(a.raw.includes("*") === false) ||
        b.raw.split("*")[0].length - a.raw.split("*")[0].length,
    );
  tsconfigs.sort((a, b) => b.dir.length - a.dir.length);
  const tsFor = (path: string) =>
    tsconfigs.find(
      (t) => t.dir === "" || path === t.dir || path.startsWith(`${t.dir}/`),
    );

  // Bundler aliases declared in config files (vite/webpack/rollup resolve.alias).
  const configAliases = new Set<string>();
  for (const f of files)
    if (
      /(?:^|\/)(?:vite|vitest|webpack|rollup|nuxt|astro|svelte|quasar)\.config\.[cm]?[jt]s$/.test(
        f,
      )
    ) {
      const text = read(f) ?? "";
      for (const block of text.matchAll(
        /alias(?:es)?\s*:\s*[{[]([\s\S]{0,4000}?)[}\]]/g,
      ))
        for (const k of block[1].matchAll(
          /(?:^|[\s,{])["']?(@?[\w$~#][\w$~#/@.-]*)["']?\s*:|find\s*:\s*["']([^"']+)["']/g,
        ))
          configAliases.add((k[1] ?? k[2]).replace(/\/$/, ""));
    }

  const tryFile = (base: string): string | null => {
    const clean = base.replace(/\/$/, "");
    if (fileSet.has(clean)) return clean;
    const js = /\.([mc]?)js(x?)$/.exec(clean);
    if (js) {
      const stem = clean.slice(0, -js[0].length);
      for (const ext of [`.${js[1]}ts${js[2]}`, ".tsx", ".ts", ".d.ts"])
        if (fileSet.has(stem + ext)) return stem + ext;
    }
    for (const ext of JS_EXTENSIONS)
      if (fileSet.has(clean + ext)) return clean + ext;
    if (fileSet.has(`${clean}.d.ts`)) return `${clean}.d.ts`;
    for (const ext of JS_EXTENSIONS)
      if (fileSet.has(`${clean}/index${ext}`)) return `${clean}/index${ext}`;
    const m = manifestByDir.get(clean);
    if (m) {
      const entry = manifestEntryFiles(m)[0];
      if (entry) return entry;
    }
    return null;
  };

  /** Expands a project-relative `*` pattern (exports, imports, bin) against JS sources. */
  const expandPattern = (pattern: string) => {
    const stem = pattern.replace(/\.(?:d\.)?[cm]?[jt]sx?$/, "");
    const tail =
      stem !== pattern
        ? String.raw`\.(?:d\.)?[cm]?[jt]sx?`
        : String.raw`(?:\.[cm]?[jt]sx?|\.(?:vue|svelte|astro)|/index\.[cm]?[jt]sx?)?`;
    const re = new RegExp(
      `^${escapeRe(stem).replace(/\\\*/g, "(.+)")}${tail}$`,
    );
    return files.filter((f) => JS_SOURCE.test(f) && re.test(f));
  };
  /** Files a manifest target names: the path itself, or its source when it points into build output. */
  const targetFiles = (dir: string, target: string): string[] => {
    const out = new Set<string>();
    const mapped = target
      .replace(/^\.?\/?(?:dist|build|lib|out|esm|cjs|es|types)\//, "src/")
      .replace(/\.d\.[cm]?ts$/, ".ts");
    for (const t of new Set([target, mapped])) {
      if (t.includes("*")) {
        for (const f of expandPattern(joinRel(dir, t))) out.add(f);
        continue;
      }
      const f = tryFile(joinRel(dir, t));
      if (f) out.add(f);
    }
    return [...out];
  };
  /**
   * Node subpath lookup (package.json `exports` / `imports`): an exact key, else
   * the `*` pattern with the longest prefix. Returns the target value and the
   * text the `*` matched.
   */
  const subpathTarget = (map: unknown, key: string) => {
    if (!map || typeof map !== "object" || Array.isArray(map)) return null;
    const rec = map as Record<string, unknown>;
    if (Object.hasOwn(rec, key) && !key.includes("*"))
      return { value: rec[key], star: "" };
    let best: { value: unknown; star: string; len: number } | null = null;
    for (const [k, v] of Object.entries(rec)) {
      const i = k.indexOf("*");
      if (i === -1 || k.indexOf("*", i + 1) !== -1) continue;
      const pre = k.slice(0, i);
      const post = k.slice(i + 1);
      if (
        key.length >= pre.length + post.length &&
        key.startsWith(pre) &&
        key.endsWith(post) &&
        (!best || pre.length > best.len)
      )
        best = {
          value: v,
          star: key.slice(pre.length, key.length - post.length),
          len: pre.length,
        };
    }
    return best;
  };
  const subpathFiles = (m: Manifest, map: unknown, key: string) => {
    const hit = subpathTarget(map, key);
    if (!hit) return null;
    const found = new Set<string>();
    const packages: string[] = [];
    for (const t of leafStrings(hit.value)) {
      const target = t.split("*").join(hit.star);
      if (target.startsWith("./"))
        for (const f of targetFiles(m.dir, target)) found.add(f);
      else if (!/^[/#.]/.test(target)) packages.push(packageName(target));
    }
    return { files: [...found], packages };
  };
  /** The subpath map of an `exports` field (condition-only objects describe "."). */
  const exportsMap = (exports: unknown) =>
    exports &&
    typeof exports === "object" &&
    !Array.isArray(exports) &&
    Object.keys(exports).some((k) => k.startsWith("."))
      ? exports
      : { ".": exports };

  const entryGuard = new Set<string>();
  const entryCache = new Map<string, string[]>();
  function manifestEntryFiles(m: Manifest, fallback = true): string[] {
    const key = `${m.dir}\0${fallback}`;
    const cached = entryCache.get(key);
    if (cached) return cached;
    if (entryGuard.has(m.dir)) return [];
    entryGuard.add(m.dir);
    try {
      const raw = [
        m.json.main,
        m.json.module,
        m.json.source,
        m.json.types,
        m.json.typings,
        m.json["react-native"],
        ...leafStrings(m.json.browser),
        // Wildcard subpaths (`"./*": "./src/features/*.js"`) expand to every match.
        ...leafStrings(m.json.exports),
        ...(typeof m.json.bin === "string"
          ? [m.json.bin]
          : leafStrings(m.json.bin)),
      ].filter((x): x is string => typeof x === "string" && x !== "");
      const out = new Set<string>();
      for (const r of raw) for (const f of targetFiles(m.dir, r)) out.add(f);
      if (fallback)
        for (const ext of [".ts", ".tsx", ".js", ".mjs"]) {
          const candidate = joinRel(m.dir, `src/index${ext}`);
          if (out.size === 0 && fileSet.has(candidate)) out.add(candidate);
        }
      const list = [...out];
      entryCache.set(key, list);
      return list;
    } finally {
      entryGuard.delete(m.dir);
    }
  }

  type Resolution =
    | { kind: "file"; file: string }
    | { kind: "files"; files: string[] }
    | { kind: "missing"; target: string }
    | { kind: "alias" }
    | { kind: "builtin" }
    | { kind: "workspace"; files: string[]; name: string }
    | { kind: "package"; name: string };
  const resolve = (from: string, spec: string): Resolution => {
    // `#name` is a Node subpath import, not a URL fragment; only strip query
    // and hash suffixes from other specifiers (`./icon.svg?raw`).
    const clean = (
      spec.startsWith("#") ? spec : spec.replace(/[?#].*$/, "")
    ).replace(/^\.\/\.\//, "./");
    if (clean.startsWith("#")) {
      const m = manifestByDir.get(nearest(from));
      const hit = m ? subpathFiles(m, m.json.imports, clean) : null;
      if (hit?.files.length) return { kind: "files", files: hit.files };
      if (hit?.packages.length)
        return isBuiltin(hit.packages[0])
          ? { kind: "builtin" }
          : { kind: "package", name: hit.packages[0] };
      if (hit) return { kind: "alias" };
    }
    if (clean.startsWith(".") || clean.startsWith("/")) {
      const target = clean.startsWith("/")
        ? clean.slice(1)
        : joinRel(dirOf(from), clean);
      const file = tryFile(target);
      return file ? { kind: "file", file } : { kind: "missing", target };
    }
    const ts = tsFor(from);
    if (ts) {
      let matched = false;
      for (const p of ts.paths) {
        const m = p.pattern.exec(clean);
        if (!m) continue;
        matched = true;
        for (const t of p.targets) {
          const file = tryFile(t.replace("*", m[1] ?? ""));
          if (file) return { kind: "file", file };
        }
      }
      if (matched) return { kind: "alias" };
    }
    if (ts?.baseUrl !== undefined) {
      const file = tryFile(joinRel(ts.baseUrl, clean));
      if (file) return { kind: "file", file };
    }
    if (isBuiltin(clean)) return { kind: "builtin" };
    if (ALIAS_PREFIX.test(clean)) {
      const pkgDir = nearest(from);
      for (const [prefix, target] of [
        ["@/", "src/"],
        ["~/", "src/"],
        ["~/", ""],
        ["$lib/", "src/lib/"],
        ["$lib", "src/lib"],
      ] as const)
        if (clean.startsWith(prefix)) {
          const file = tryFile(
            joinRel(pkgDir, target + clean.slice(prefix.length)),
          );
          if (file) return { kind: "file", file };
        }
      return { kind: "alias" };
    }
    for (const alias of configAliases)
      if (clean === alias || clean.startsWith(`${alias}/`))
        return { kind: "alias" };
    const name = packageName(clean);
    const ws = workspaceByName.get(name);
    if (ws) {
      const sub = clean.slice(name.length + 1);
      let deep: string[] = [];
      if (sub) {
        deep =
          subpathFiles(ws, exportsMap(ws.json.exports), `./${sub}`)?.files ??
          [];
        if (!deep.length) {
          const d =
            tryFile(joinRel(ws.dir, sub)) ??
            tryFile(joinRel(ws.dir, `src/${sub}`));
          if (d) deep = [d];
        }
      }
      return {
        kind: "workspace",
        name,
        files: deep.length ? deep : manifestEntryFiles(ws),
      };
    }
    return { kind: "package", name };
  };

  // Parse every module.
  const modules = new Map<string, Module>();
  for (const path of sources) {
    const text = read(path);
    if (text === null) continue;
    modules.set(
      path,
      parseModule(path, nearest(path), text, ignoreReasonOf(path, text)),
    );
  }

  // Edges.
  const edges = new Map<string, { to: string; ref: ImportRef }[]>();
  const packagesUsed = new Map<
    string,
    Map<
      string,
      { path: string; line: number; typeOnly: boolean; quiet: boolean }
    >
  >();
  /** Sample, demo, and fixture code installs its own dependencies; it is not the project's surface. */
  const SAMPLE =
    /(?:^|\/)(?:fixtures?|__fixtures__|testdata|test-data|examples?|samples?|demos?|[\w-]+-examples?|demo-[\w-]+|corpus|__snapshots__)\//;
  const recordPackage = (
    pkgDir: string,
    name: string,
    path: string,
    line: number,
    typeOnly: boolean,
    quiet = false,
  ) => {
    const map = packagesUsed.get(pkgDir) ?? new Map();
    const prev = map.get(name);
    // Prefer a reportable (non-quiet, value) import site as the representative location.
    if (
      !prev ||
      (prev.quiet && !quiet) ||
      (prev.quiet === quiet && prev.typeOnly && !typeOnly)
    )
      map.set(name, { path, line, typeOnly, quiet });
    packagesUsed.set(pkgDir, map);
  };
  for (const mod of modules.values()) {
    const list: { to: string; ref: ImportRef }[] = [];
    for (const ref of mod.imports) {
      const r = resolve(mod.path, ref.spec);
      if (r.kind === "file") list.push({ to: r.file, ref });
      else if (r.kind === "files")
        for (const f of r.files) list.push({ to: f, ref });
      else if (r.kind === "workspace") {
        for (const f of r.files)
          list.push({ to: f, ref: { ...ref, names: "ALL" } });
        recordPackage(mod.pkg, r.name, mod.path, ref.line, ref.typeOnly);
      } else if (r.kind === "package")
        recordPackage(
          mod.pkg,
          r.name,
          mod.path,
          ref.line,
          ref.typeOnly,
          mod.generated || Boolean(ref.guarded) || SAMPLE.test(mod.path),
        );
      else if (
        r.kind === "missing" &&
        !mod.generated &&
        !mod.ignoreReason &&
        !ref.guarded &&
        r.target.replace(/\/+$/, "") !== "" &&
        !r.target.includes("node_modules/") &&
        !existsInProject(root, r.target.replace(/\/+$/, "")) &&
        !SAMPLE.test(mod.path) &&
        !/\.(?:css|scss|sass|less|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp4|webm|wasm|html|md|txt|graphql|gql)$/i.test(
          r.target,
        ) &&
        !existsInProject(root, r.target) &&
        !JS_EXTENSIONS.some((e) => existsInProject(root, r.target + e))
      )
        issues.push({
          rule: "unresolved-import",
          path: mod.path,
          line: ref.line,
          symbol: ref.spec,
          message: `Import '${ref.spec}' does not resolve to a file in the project`,
        });
    }
    edges.set(mod.path, list);
  }

  // Non-JS references: CSS @import/@use/@plugin of packages, HTML script entries, path mentions.
  const htmlEntries = new Set<string>();
  const pathCorpus: string[] = [];
  let corpusSize = 0;
  for (const f of files) {
    if (/\.(?:css|scss|sass|less|pcss)$/i.test(f)) {
      const text = read(f) ?? "";
      for (const m of text.matchAll(
        /@(?:import|use|forward|plugin|config|reference)\s+(?:url\()?["']([^"'./~][^"']*)["']/g,
      ))
        if (!/^(?:https?:|data:)/.test(m[1])) {
          // CSS resolves `@import "theme.css"` relative to the stylesheet; only bare
          // package paths (`tailwindcss`, `@scope/pkg/x`) name dependencies.
          const first = m[1].split("/")[0];
          if (
            !m[1].includes("/") &&
            /\.(?:css|scss|sass|less|pcss)$/.test(m[1])
          )
            continue;
          if (existsInProject(root, joinRel(dirOf(f), first))) continue;
          recordPackage(
            nearest(f),
            packageName(m[1]),
            f,
            1,
            false,
            SAMPLE.test(f),
          );
        }
      for (const m of text.matchAll(/["'(]~([@\w][^"')]*)/g))
        recordPackage(nearest(f), packageName(m[1]), f, 1, false);
    } else if (/\.html?$/i.test(f)) {
      const text = read(f) ?? "";
      for (const ref of htmlReferences(f, text)) {
        const file = tryFile(ref);
        if (file) htmlEntries.add(file);
      }
    }
    if (
      corpusSize < 6_000_000 &&
      // Other languages embed or spawn JS by path (include_str!, go:embed, subprocess args).
      /(?:\.(?:json|ya?ml|toml|html?|sh|ps1|cfg|ini|xml|mdx|rs|go|py|cs|java|kt|rb|php|swift)|(?:^|\/)(?:Dockerfile[^/]*|Makefile|Procfile|\.husky\/[^/]+))$/i.test(
        f,
      )
    ) {
      const text = read(f);
      // Keep only path-like tokens so large JSON or source files cannot crowd out later references.
      const tokens = text?.match(/[\w@.~-]*\/[\w@./~-]+/g);
      if (tokens) {
        const joined = tokens.join("\n");
        pathCorpus.push(joined);
        corpusSize += joined.length;
      }
    }
  }
  const corpus = pathCorpus.join("\n");

  // Entry points per package.
  const entries = new Set<string>(htmlEntries);
  const productionEntries = new Set<string>();
  const entrySource = new Map<
    string,
    JsReport["packages"][number]["entrySource"]
  >();
  for (const m of manifests) {
    const own = manifestEntryFiles(m);
    for (const e of own) {
      entries.add(e);
      productionEntries.add(e);
    }
    const scripts = leafStrings(m.json.scripts).join("\n");
    // Script arguments may name build output (`node dist/server.js`); its source is the entry.
    for (const tok of scripts.matchAll(
      /(?:^|[\s=])((?:\.\/)?[\w@./-]+\.(?:[cm]?[jt]sx?))(?=$|[\s"';&|])/gm,
    ))
      for (const file of targetFiles(m.dir, tok[1])) entries.add(file);
    for (const tok of scripts.matchAll(
      /\b(?:node|tsx|ts-node|bun(?:\s+run)?|esno|vite-node|deno\s+run)\s+(?:--?[\w-]+(?:[= ][^\s-]\S*)?\s+)*((?:\.\/)?[\w@./-]+)/g,
    ))
      for (const file of targetFiles(m.dir, tok[1])) entries.add(file);
    entrySource.set(
      m.dir,
      manifestEntryFiles(m, false).length
        ? "manifest"
        : own.length
          ? "convention"
          : "none",
    );
  }
  const angular = readJsonc(root, "angular.json");
  if (angular)
    for (const s of leafStrings(angular.projects))
      if (/\.[cm]?[jt]s$/.test(s)) {
        const file = tryFile(s);
        if (file) {
          entries.add(file);
          productionEntries.add(file);
        }
      }
  const depsOf = (dir: string) => {
    const m = manifestByDir.get(dir);
    return m
      ? new Set([
          ...Object.keys(m.deps),
          ...Object.keys(m.devDeps),
          ...Object.keys(m.peerDeps),
        ])
      : new Set<string>();
  };
  const autoImportPkgs = new Set<string>();
  for (const path of modules.keys()) {
    const pkg = nearest(path);
    const rel = pkg ? path.slice(pkg.length + 1) : path;
    const deps = depsOf(pkg);
    if (AUTO_IMPORT.some((d) => deps.has(d))) autoImportPkgs.add(pkg);
    let isEntry =
      isTestPath(path) ||
      CONVENTIONAL_ENTRY.some((r) => r.test(rel)) ||
      knipEntries.some((r) => r.test(path));
    if (!isEntry)
      for (const [names, patterns] of FRAMEWORK_ENTRY)
        if (names.some((n) => deps.has(n)) && patterns.some((r) => r.test(rel)))
          isEntry = true;
    if (isEntry) {
      entries.add(path);
      if (!entrySource.get(pkg) || entrySource.get(pkg) === "none")
        entrySource.set(pkg, "convention");
      if (
        !isTestPath(path) &&
        !/\.config\.|rc\.[cm]?[jt]s$|\.storybook|\.stories\.|^(?:scripts|tools)\//.test(
          rel,
        )
      )
        productionEntries.add(path);
    }
    if (/^#!/.test(read(path)?.slice(0, 2) ?? "")) entries.add(path);
  }
  for (const pkg of autoImportPkgs)
    notEvaluated.push(
      `${pkg || "."}: framework auto-imports (Nuxt or unplugin) resolve components and composables implicitly; their directories are treated as entry points.`,
    );

  // Files named by path in Dockerfiles, CI, YAML/JSON config, hooks, or other
  // languages are run directly: they are roots, so their imports are live too.
  const referenced = (path: string) => {
    const pkg = nearest(path);
    const parentAndName = path.split("/").slice(-2).join("/");
    const variants = new Set([
      path,
      path.replace(/\.[^./]+$/, ""),
      pkg ? path.slice(pkg.length + 1) : path,
      (pkg ? path.slice(pkg.length + 1) : path).replace(/\.[^./]+$/, ""),
      parentAndName,
    ]);
    for (const v of variants)
      if (v.includes("/") && corpus.includes(v)) return true;
    return false;
  };
  for (const path of modules.keys())
    if (!entries.has(path) && referenced(path)) entries.add(path);
  // Files excluded from evaluation (ignore markers, hygiene.ignore) are assumed live.
  for (const mod of modules.values())
    if (mod.ignoreReason) entries.add(mod.path);

  // Reachability.
  const reach = (seeds: Iterable<string>, includeTypes: boolean) => {
    const seen = new Set<string>();
    const queue = [...seeds];
    const globs: RegExp[] = [];
    while (queue.length) {
      const f = queue.pop() as string;
      if (seen.has(f)) continue;
      seen.add(f);
      const mod = modules.get(f);
      if (!mod) continue;
      globs.push(...mod.globs);
      for (const e of edges.get(f) ?? [])
        if (includeTypes || !e.ref.typeOnly) queue.push(e.to);
      if (!queue.length && globs.length) {
        for (const g of globs.splice(0))
          for (const m of modules.keys())
            if (!seen.has(m) && g.test(m)) queue.push(m);
      }
    }
    return seen;
  };
  const reachable = reach(entries, true);
  const productionReachable = reach(productionEntries, false);

  // Export usage with re-export propagation.
  const requested = new Map<string, Names>();
  const add = (file: string, names: Names) => {
    const cur = requested.get(file);
    if (cur === "ALL") return false;
    if (names === "ALL") {
      requested.set(file, "ALL");
      return true;
    }
    const set = cur ?? new Set<string>();
    let changed = !cur;
    for (const n of names)
      if (!set.has(n)) {
        set.add(n);
        changed = true;
      }
    requested.set(file, set);
    return changed;
  };
  for (const e of entries) add(e, "ALL");
  // Modules loaded through import.meta.glob, require.context, or a template
  // import() are consumed as whole namespaces.
  const globbed = [...modules.values()].flatMap((m) => m.globs);
  if (globbed.length)
    for (const path of modules.keys())
      if (globbed.some((g) => g.test(path))) add(path, "ALL");
  for (const [from, list] of edges) {
    const mod = modules.get(from);
    for (const { to, ref } of list) {
      if (ref.kind === "reexport") continue;
      add(to, ref.names);
      if (mod?.cjs && ref.kind === "require") add(to, "ALL");
    }
  }
  for (let pass = 0; pass < 25; pass++) {
    let changed = false;
    for (const [from, list] of edges) {
      const used = requested.get(from);
      if (!used) continue;
      const local = new Set(modules.get(from)?.exports.map((e) => e.name));
      for (const { to, ref } of list) {
        if (ref.kind !== "reexport") continue;
        if (ref.names === "ALL") {
          const ns = modules
            .get(from)
            ?.exports.find((e) => e.line === ref.line)?.name;
          if (used === "ALL" || (ns && used.has(ns)))
            changed = add(to, "ALL") || changed;
        } else if (ref.star) {
          if (used === "ALL") changed = add(to, "ALL") || changed;
          else {
            const pass = new Set(
              [...used].filter((n) => !local.has(n) && n !== "default"),
            );
            if (pass.size) changed = add(to, pass) || changed;
          }
        } else
          for (const fw of ref.forwards ?? [])
            if (used === "ALL" || used.has(fw.exported))
              changed = add(to, new Set([fw.imported])) || changed;
      }
    }
    if (!changed) break;
  }

  // Unused files.
  const pkgsWithUnknownDynamic = new Set(
    [...modules.values()].filter((m) => m.dynamicUnknown).map((m) => m.pkg),
  );
  for (const pkg of pkgsWithUnknownDynamic)
    notEvaluated.push(
      `${pkg || "."}: non-literal dynamic import or require() found; unreachable files there are reported with low confidence.`,
    );
  let unusedFileCount = 0;
  for (const mod of modules.values()) {
    if (reachable.has(mod.path) || entries.has(mod.path)) continue;
    if (mod.generated || mod.ignoreReason) continue;
    if (knipIgnore.some((r) => r.test(mod.path))) continue;
    if (autoImportPkgs.has(mod.pkg)) continue;
    if (referenced(mod.path)) continue;
    const source = entrySource.get(mod.pkg) ?? "none";
    if (source === "none") continue;
    const confidence: Confidence =
      pkgsWithUnknownDynamic.has(mod.pkg) || source === "convention"
        ? "low"
        : "medium";
    unusedFileCount++;
    issues.push({
      rule: "unused-file",
      path: mod.path,
      line: 1,
      confidence,
      message: "File is not reachable from any entry point, test, or config",
    });
  }
  for (const [dir, source] of entrySource)
    if (source === "none" && [...modules.values()].some((m) => m.pkg === dir))
      notEvaluated.push(
        `${dir || "."}: no entry points found (package.json main/exports/bin or framework conventions); unused-file detection skipped there. Declare entries in knip.json or hygiene.entries.`,
      );

  // Unused import bindings (skip files already reported as unused).
  const unusedFiles = new Set(
    issues.filter((i) => i.rule === "unused-file").map((i) => i.path),
  );
  for (const mod of modules.values()) {
    if (
      mod.generated ||
      mod.ignoreReason ||
      unusedFiles.has(mod.path) ||
      mod.path.endsWith(".d.ts")
    )
      continue;
    for (const b of mod.unusedBindings)
      issues.push({
        rule: "unused-import",
        path: mod.path,
        line: b.line,
        symbol: b.name,
        message: `'${b.name}' is imported from '${b.spec}' but never used`,
      });
  }

  // Unused exports in reachable files.
  for (const mod of modules.values()) {
    if (!reachable.has(mod.path) || entries.has(mod.path)) continue;
    if (mod.cjs || mod.generated || mod.ignoreReason) continue;
    if (knipIgnore.some((r) => r.test(mod.path))) continue;
    const used = requested.get(mod.path);
    if (used === "ALL") continue;
    const seen = new Set<string>();
    for (const ex of mod.exports) {
      if (seen.has(ex.name) || ex.tagged) continue;
      seen.add(ex.name);
      if (used?.has(ex.name)) continue;
      const refs =
        ex.name === "default"
          ? 0
          : (mod.code.match(
              new RegExp(`(?<![\\w$.])${escapeRe(ex.name)}(?![\\w$])`, "g"),
            )?.length ?? 0) - 1;
      issues.push({
        rule: ex.type ? "unused-type" : "unused-export",
        path: mod.path,
        line: ex.line,
        symbol: ex.name,
        confidence: refs > 0 ? "low" : "medium",
        message:
          refs > 0
            ? `Export '${ex.name}' is only used inside this file; remove the export keyword`
            : `Export '${ex.name}' is not imported anywhere`,
      });
    }
  }

  // Dependencies per manifest.
  const packageInfo: JsReport["packages"] = [];
  for (const m of manifests) {
    const used = packagesUsed.get(m.dir) ?? new Map();
    const usedNames = new Set<string>(used.keys());
    const pkgFiles = files.filter((f) => nearest(f) === m.dir);
    const relOf = (f: string) => (m.dir ? f.slice(m.dir.length + 1) : f);
    for (const f of pkgFiles) {
      const rel = relOf(f);
      for (const [re, pkgs] of IMPLICIT_BY_FILE)
        if (re.test(rel)) for (const p of pkgs) usedNames.add(p);
    }
    for (const [key, pkgs] of Object.entries(IMPLICIT_BY_MANIFEST_KEY))
      if (key in m.json) for (const p of pkgs) usedNames.add(p);
    if (pkgFiles.some((f) => /\.tsx?$|\.mts$|\.cts$/.test(f)))
      usedNames.add("typescript");
    const ts = tsFor(m.path);
    if (ts?.importHelpers) usedNames.add("tslib");
    // Script, CI, and hook words that may be binaries.
    const words = new Set<string>();
    const scriptText = [
      ...leafStrings(m.json.scripts),
      ...leafStrings(m.json["lint-staged"]),
      ...leafStrings(m.json["simple-git-hooks"]),
    ];
    for (const f of files)
      if (
        (nearest(f) === m.dir || m.dir === "") &&
        /(?:^|\/)(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|azure-pipelines\.ya?ml|Makefile|Dockerfile[^/]*|\.husky\/[^/]+|lefthook\.ya?ml|\.lintstagedrc[^/]*|lint-staged\.config\.[^/]+|Procfile|[^/]+\.sh)$/.test(
          f,
        )
      )
        scriptText.push(read(f) ?? "");
    for (const s of scriptText)
      for (const w of s.split(/[\s"'`;&|()=<>]+/))
        if (w)
          words.add(
            w
              .replace(/@[\d^~<>=.x*-]+$/, "")
              .replace(/^\.\/node_modules\/\.bin\//, ""),
          );
    // Strings and plugin short names from config files.
    const configText = pkgFiles
      .filter((f) =>
        /(?:^|\/)(?:\.?[\w-]+rc(?:\.[\w]+)?|[\w.-]+\.config\.[\w]+|tsconfig[\w.-]*\.json|jsconfig\.json|package\.json|angular\.json|project\.json|vercel\.json|netlify\.toml|turbo\.json|nx\.json|\.storybook\/[^/]+|\.babelrc|deno\.jsonc?|components\.json)$/.test(
          relOf(f),
        ),
      )
      .map((f) => {
        if (!/(?:^|\/)package\.json$/.test(f)) return read(f) ?? "";
        const pj = f === m.path ? m.json : (parseJsonc(read(f) ?? "") ?? {});
        const {
          dependencies: _d,
          devDependencies: _dd,
          peerDependencies: _p,
          optionalDependencies: _o,
          peerDependenciesMeta: _pm,
          ...rest
        } = pj as Record<string, unknown>;
        return JSON.stringify(rest);
      })
      .join("\n");
    const declared = {
      ...m.optionalDeps,
      ...m.peerDeps,
      ...m.devDeps,
      ...m.deps,
    };
    const binsOf = (name: string) => {
      const out = new Set<string>([name, name.split("/").pop() as string]);
      for (const b of BIN_ALIASES[name] ?? []) out.add(b);
      for (const base of [m.dir, ""]) {
        const pj = readJsonc(
          root,
          joinRel(base, `node_modules/${name}/package.json`),
        );
        if (!pj) continue;
        if (typeof pj.bin === "string")
          out.add(name.split("/").pop() as string);
        else if (pj.bin && typeof pj.bin === "object")
          for (const b of Object.keys(pj.bin)) out.add(b);
        break;
      }
      return out;
    };
    const peersOf = (name: string) => {
      for (const base of [m.dir, ""]) {
        const pj = readJsonc(
          root,
          joinRel(base, `node_modules/${name}/package.json`),
        );
        if (pj?.peerDependencies && typeof pj.peerDependencies === "object")
          return Object.keys(pj.peerDependencies);
        if (pj) return [];
      }
      return FRAMEWORK_PEERS[name] ?? [];
    };
    for (const name of [...usedNames])
      for (const peer of peersOf(name)) usedNames.add(peer);
    const shortForms = (name: string) => {
      const out: string[] = [];
      const scoped = /^(@[^/]+)\/(.+)$/.exec(name);
      for (const prefix of [
        "eslint-plugin-",
        "eslint-config-",
        "prettier-plugin-",
        "babel-plugin-",
        "babel-preset-",
        "stylelint-config-",
        "stylelint-plugin-",
        "remark-",
        "rehype-",
        "postcss-",
        "vite-plugin-",
        "rollup-plugin-",
        "commitlint-config-",
        "tailwindcss-",
      ]) {
        if (name.startsWith(prefix)) out.push(name.slice(prefix.length));
        if (scoped?.[2].startsWith(prefix))
          out.push(`${scoped[1]}/${scoped[2].slice(prefix.length)}`);
        if (scoped && `${scoped[2]}-` === prefix) out.push(scoped[1]);
      }
      if (scoped?.[1] === "@babel" && /^(?:plugin|preset)-/.test(scoped[2]))
        out.push(scoped[2].replace(/^(?:plugin|preset)-/, ""));
      return out;
    };
    const inConfig = (name: string) => {
      if (configText.includes(`"${name}"`) || configText.includes(`'${name}'`))
        return true;
      if (new RegExp(`["'\`]${escapeRe(name)}/`).test(configText)) return true;
      for (const s of shortForms(name))
        if (
          new RegExp(`["'\`](?:plugin:)?${escapeRe(s)}(?:["'\`/]|$)`, "m").test(
            configText,
          )
        )
          return true;
      return false;
    };
    const isUsed = (name: string) => {
      if (usedNames.has(name) || ignoreDeps.has(name)) return true;
      if (ignoreDepPatterns.some((r) => r.test(name))) return true;
      if (name.startsWith("@types/")) {
        const base = name.slice(7);
        const real = base.includes("__") ? `@${base.replace("__", "/")}` : base;
        return (
          usedNames.has(real) ||
          GLOBAL_TYPES.has(base) ||
          Boolean(ts?.types.includes(base)) ||
          new RegExp(`types\\s*=\\s*["']${escapeRe(base)}["']`).test(
            [...modules.values()]
              .filter((x) => x.pkg === m.dir)
              .map((x) => x.code)
              .join("\n"),
          ) ||
          inConfig(base)
        );
      }
      for (const b of binsOf(name)) if (words.has(b)) return true;
      return inConfig(name);
    };
    // A manifest with no code, scripts, or entries exists only to install its
    // dependencies (vendored tool locks, wrapper packages); usage is unknowable.
    const wrapper =
      !pkgFiles.some(
        (f) => JS_SOURCE.test(f) || /\.(?:css|scss|html?)$/.test(f),
      ) &&
      !m.json.scripts &&
      !m.json.workspaces;
    if (
      wrapper &&
      (Object.keys(m.deps).length || Object.keys(m.devDeps).length)
    )
      notEvaluated.push(
        `${m.path}: no source files or scripts (install wrapper); dependency usage not evaluated.`,
      );
    for (const [section, record, rule] of [
      ["dependencies", m.deps, "unused-dependency"],
      ["devDependencies", m.devDeps, "unused-dev-dependency"],
    ] as const)
      for (const name of Object.keys(record)) {
        if (wrapper || isUsed(name)) continue;
        issues.push({
          rule,
          path: m.path,
          line: manifestLine(m.text, section, name),
          symbol: name,
          confidence: name.startsWith("@types/") ? "low" : undefined,
          message: `${section === "dependencies" ? "Dependency" : "Dev dependency"} '${name}' is not imported, run as a binary, or referenced by configuration`,
        });
      }
    for (const name of Object.keys(m.deps))
      if (name in m.devDeps)
        issues.push({
          rule: "duplicate-dependency",
          path: m.path,
          line: manifestLine(m.text, "devDependencies", name),
          symbol: name,
          message: `'${name}' is declared in both dependencies and devDependencies`,
        });
    // Unlisted: imported packages not declared here or in an ancestor manifest.
    const ancestors = manifests.filter(
      (a) => a.dir === "" || m.dir === a.dir || m.dir.startsWith(`${a.dir}/`),
    );
    const declaredUp = new Set(
      ancestors.flatMap((a) => [
        ...Object.keys(a.deps),
        ...Object.keys(a.devDeps),
        ...Object.keys(a.peerDeps),
        ...Object.keys(a.optionalDeps),
      ]),
    );
    for (const [name, where] of used) {
      if (where.quiet) continue;
      if (declaredUp.has(name) || workspaceByName.has(name)) continue;
      if (name === m.name || ignoreDeps.has(name)) continue;
      if (
        declaredUp.has(`@types/${name.replace(/^@/, "").replace("/", "__")}`) &&
        where.typeOnly
      )
        continue;
      issues.push({
        rule: "unlisted-dependency",
        path: where.path,
        line: where.line,
        symbol: name,
        message: `'${name}' is imported but not declared in ${m.path}`,
      });
    }
    // Published libraries must not import devDependencies at runtime.
    if (!m.private && (m.json.main || m.json.exports || m.json.bin))
      for (const mod of modules.values()) {
        if (mod.pkg !== m.dir || !productionReachable.has(mod.path)) continue;
        for (const ref of mod.imports) {
          if (ref.typeOnly) continue;
          const r = resolve(mod.path, ref.spec);
          if (
            r.kind !== "package" ||
            !(r.name in m.devDeps) ||
            r.name in m.deps ||
            r.name in m.peerDeps
          )
            continue;
          issues.push({
            rule: "dev-dependency-in-production",
            path: mod.path,
            line: ref.line,
            symbol: r.name,
            message: `Production code imports devDependency '${r.name}'; consumers will not install it`,
          });
        }
      }
    const pkgModules = [...modules.values()].filter((x) => x.pkg === m.dir);
    packageInfo.push({
      path: m.dir || ".",
      name: m.name,
      sourceFiles: pkgModules.length,
      entryFiles: pkgModules.filter((x) => entries.has(x.path)).length,
      reachableFiles: pkgModules.filter((x) => reachable.has(x.path)).length,
      dependencies: Object.keys(m.deps).length,
      devDependencies: Object.keys(m.devDeps).length,
      entrySource: entrySource.get(m.dir) ?? "none",
    });
    void declared;
  }
  // Runtime import cycles (type-only and dynamic edges excluded), Tarjan SCC.
  const runtime = new Map<string, string[]>();
  for (const [from, list] of edges)
    runtime.set(
      from,
      list
        .filter(
          (e) =>
            !e.ref.typeOnly && e.ref.kind !== "dynamic" && modules.has(e.to),
        )
        .map((e) => e.to),
    );
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const sccs: string[][] = [];
  const strong = (start: string) => {
    // Iterative Tarjan to stay within stack limits on large graphs.
    const work: { node: string; i: number }[] = [{ node: start, i: 0 }];
    index.set(start, counter);
    low.set(start, counter++);
    stack.push(start);
    onStack.add(start);
    while (work.length) {
      const top = work[work.length - 1];
      const next = runtime.get(top.node) ?? [];
      if (top.i < next.length) {
        const w = next[top.i++];
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter++);
          stack.push(w);
          onStack.add(w);
          work.push({ node: w, i: 0 });
        } else if (onStack.has(w))
          low.set(
            top.node,
            Math.min(low.get(top.node) as number, index.get(w) as number),
          );
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1].node;
        low.set(
          parent,
          Math.min(low.get(parent) as number, low.get(top.node) as number),
        );
      }
      if (low.get(top.node) === index.get(top.node)) {
        const scc: string[] = [];
        let w: string;
        do {
          w = stack.pop() as string;
          onStack.delete(w);
          scc.push(w);
        } while (w !== top.node);
        if (scc.length > 1) sccs.push(scc.sort());
      }
    }
  };
  for (const node of [...runtime.keys()].sort())
    if (!index.has(node)) strong(node);
  for (const scc of sccs
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(0, 20)) {
    if (scc.every((f) => isTestPath(f) || modules.get(f)?.generated)) continue;
    const shown = scc.slice(0, 12);
    const first = shown[0];
    const into = (edges.get(first) ?? []).find((e) => scc.includes(e.to));
    issues.push({
      rule: "circular-dependency",
      path: first,
      line: into?.ref.line ?? 1,
      message: `Import cycle across ${scc.length} files: ${shown.join(" → ")}${scc.length > shown.length ? " → …" : ""}`,
      related: shown.slice(1).map((p) => ({ path: p, line: 1 })),
    });
  }
  if (sccs.length > 20)
    notEvaluated.push(
      `${sccs.length - 20} additional import cycles not listed (cap of 20 per scan).`,
    );
  // Dedupe dev-dependency-in-production by package+file.
  const seen = new Set<string>();
  // Sample, demo, fixture, and corpus projects intentionally contain dead code and their own manifests.
  const sampleFindings = issues.filter((i) => SAMPLE.test(i.path)).length;
  if (sampleFindings)
    notEvaluated.push(
      `${sampleFindings} finding(s) in sample, demo, fixture, or corpus directories were not reported.`,
    );
  const deduped = issues.filter((i) => {
    if (SAMPLE.test(i.path)) return false;
    // knip `ignore` and fallow `ignorePatterns` exclude files from analysis entirely.
    if (knipIgnore.some((r) => r.test(i.path))) return false;
    if (
      i.rule !== "dev-dependency-in-production" &&
      i.rule !== "unlisted-dependency"
    )
      return true;
    const key = `${i.rule}\0${i.path}\0${i.symbol}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  void unusedFileCount;
  return {
    issues: deduped,
    packages: packageInfo,
    sourceFiles: modules.size,
    entryFiles: [...modules.keys()].filter((f) => entries.has(f)).length,
    reachableFiles: [...modules.keys()].filter((f) => reachable.has(f)).length,
    knipConfig,
    fallowConfig,
    notEvaluated,
  };
}
