// backstage-hygiene-ignore-file: synthetic fixtures intentionally contain violations
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { portable } from "../src/agents/clients";
import { renderSubagentsForClient } from "../src/agents/subagents";
import { main } from "../src/cli";
import { generateCompletions } from "../src/cli/completions";
import { formatHuman } from "../src/cli/format";
import { type Config, defaults } from "../src/core/config";
import { kit } from "../src/core/io";
import { detectDuplicates } from "../src/hygiene/duplicates";
import { atlasSum, splitStatements } from "../src/hygiene/migrations";
import {
  type HygieneReport,
  hygienePlan,
  hygieneRules,
  hygieneScan,
} from "../src/hygiene/report";
import { HYGIENE_CHECKS, HYGIENE_RULES } from "../src/hygiene/rules";
import { stripComments } from "../src/hygiene/source";
import { quality } from "../src/quality/gates";
import {
  bins,
  catalog,
  profileCatalog,
  selected,
  skillPresets,
} from "../src/registry/catalog";
import { workflows } from "../src/workflows/tasks";

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "backstage-hygiene-")));
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});
const git = (root: string, ...args: string[]) =>
  spawnSync(
    "git",
    [
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "user.name=t",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
const at = (r: HygieneReport, rule: string, path?: string) =>
  r.findings.filter((f) => f.rule === rule && (!path || f.path === path));
const symbols = (r: HygieneReport, rule: string) =>
  at(r, rule)
    .map((f) => f.symbol)
    .sort();

const body = (name: string) => `export function ${name}(items: number[]) {
  const out: number[] = [];
  for (const item of items) {
    if (item % 2 === 0) out.push(item * 2);
    else if (item % 3 === 0) out.push(item * 3);
    else out.push(item + 1);
  }
  return out.filter((v) => v > 10).map((v) => v - 1).sort((a, b) => a - b);
}
`;

const JS_FILES: Record<string, string> = {
  "package.json": JSON.stringify(
    {
      name: "shop",
      private: true,
      workspaces: ["packages/*"],
      scripts: {
        build: "tsc -p .",
        lint: "eslint .",
        serve: "node scripts/serve.js",
      },
      dependencies: {
        react: "19.0.0",
        lodash: "4.17.21",
        "left-pad": "1.3.0",
        "@shop/lib": "1.0.0",
      },
      devDependencies: {
        typescript: "5.0.0",
        eslint: "9.0.0",
        "eslint-plugin-react": "7.0.0",
        "@types/react": "19.0.0",
        "unused-dev-tool": "1.0.0",
        lodash: "4.17.21",
      },
    },
    null,
    2,
  ),
  ".eslintrc.json": '{ "plugins": ["react"] }',
  "tsconfig.json":
    '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }',
  "src/index.ts": [
    'import { used } from "./used";',
    'import { x } from "@/alias-target";',
    'import React from "react";',
    'import _ from "lodash";',
    'import chalk from "chalk";',
    'import { deepUsed } from "./barrel";',
    'import { a } from "./cycle-a";',
    'import "./broken";',
    'import "./loader";',
    'import { fixtureText } from "./fixture-string";',
    'import { dupA } from "./dup-a";',
    'import { dupB } from "./dup-b";',
    'import { lib } from "@shop/lib";',
    'import "./debt";',
    "export const app = [used, x, React, _, chalk, deepUsed, a, fixtureText, dupA, dupB, lib, process.env.DATABASE_URL];",
  ].join("\n"),
  "src/used.ts":
    "export function used() {}\nexport function unusedExport() {}\nexport interface UnusedType { a: 1 }\n",
  "src/alias-target.ts": "export const x = 1;\n",
  "src/barrel.ts": 'export * from "./deep";\n',
  "src/deep.ts": "export const deepUsed = 1;\nexport const deepUnused = 2;\n",
  "src/orphan.ts": "export const orphan = 1;\n",
  "src/broken.ts":
    'import { nope } from "./does-not-exist";\nexport const b = nope;\n',
  "src/cycle-a.ts":
    'import { b } from "./cycle-b";\nexport const a = () => b;\n',
  "src/cycle-b.ts":
    'import { a } from "./cycle-a";\nexport const b = () => a;\n',
  "src/loader.ts":
    // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source contains a template literal
    "export const load = (name: string) => import(`./plugins/${name}.ts`);\n",
  "src/plugins/alpha.ts": "export default 1;\n",
  "src/fixture-string.ts":
    "export const fixtureText = \"import x from 'ghost-pkg'; require('phantom-pkg')\";\n",
  "src/dup-a.ts": body("dupA"),
  "src/dup-b.ts": `const pad = 1;\n\n${body("dupB")}`,
  "src/debt.ts": [
    "export function risky(v: number) {",
    "  debugger;",
    "  // FIXME: handle negative values",
    "  // const old = compute(v);",
    "  // if (old > 10) {",
    "  //   return old * 2;",
    "  // }",
    "  return v;",
    "}",
  ].join("\n"),
  "src/app.test.ts":
    'describe.only("app", () => {});\nit.skip("later", () => {});\nconst msg = "describe.only( inside a string";\n',
  "scripts/serve.js": "console.log('serve');\n",
  ".env.example": "DATABASE_URL=postgres://localhost/db\nLEGACY_TOKEN=\n",
  "packages/lib/package.json": JSON.stringify({
    name: "@shop/lib",
    version: "1.0.0",
    main: "dist/index.js",
    devDependencies: { zod: "3.0.0" },
  }),
  "packages/lib/src/index.ts":
    'import { z } from "zod";\nexport const lib = z;\n',
};

describe("registry, skills, and wiring", () => {
  const hygiene = workflows.filter((w) => w.group === "hygiene");
  test("hygiene workflows, skills, sources, preset, and profiles resolve", () => {
    expect(hygiene.map((w) => w.id).sort()).toEqual([
      "backstage-hygiene",
      "backstage-hygiene-cleanup",
      "backstage-hygiene-dead-code",
      "backstage-hygiene-debt",
      "backstage-hygiene-dependencies",
      "backstage-hygiene-dotnet",
      "backstage-hygiene-duplication",
      "backstage-hygiene-go",
      "backstage-hygiene-jvm",
      "backstage-hygiene-python",
      "backstage-hygiene-rust",
      "backstage-hygiene-schema",
    ]);
    expect(
      (
        hygiene.find((w) => w.id === "backstage-hygiene-cleanup") as {
          mode?: string;
        }
      ).mode,
    ).toBe("critical");
    const skills = portable();
    for (const w of hygiene) {
      expect(skills).toContain(w.id);
      const text = readFileSync(join(kit, "skills", w.id, "SKILL.md"), "utf8");
      const meta = Bun.YAML.parse(
        /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "",
      ) as { name: string; description: string };
      expect(meta.name).toBe(w.id);
      expect(meta.description.length).toBeGreaterThan(80);
      for (const section of [
        "## When to use",
        "## Procedure",
        "## Gates and approvals",
        "## Evidence and exit criteria",
        "## Upstream and local fallback",
      ])
        expect(text).toContain(section);
      const upstream = (w as { upstream?: string }).upstream;
      expect(text).toContain(
        upstream ? `backstage registry inspect ${upstream}` : "Built-in",
      );
      expect(text).toContain("backstage hygiene");
    }
    const ids = [
      "knip",
      "fallow",
      "jscpd",
      "atlas",
      "dotnet-unused",
      "dead-code-cleanup",
      "codebase-hygiene-skills",
      "rusticstack-skills",
      "vulture",
      "deptry",
      "staticcheck",
      "cargo-machete",
    ];
    for (const id of ids) {
      const s = catalog.find((x) => x.id === id);
      expect(s?.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(s?.source).toStartWith("https://github.com/");
      expect(s?.licenseFiles.length).toBeGreaterThan(0);
      expect(s?.bundlePolicy?.allowStage).toBe(false);
      expect((s?.bundlePolicy?.reason ?? "").length).toBeGreaterThan(40);
      const cited = hygiene.some(
        (w) =>
          (w as { upstream?: string }).upstream === id ||
          readFileSync(join(kit, "skills", w.id, "SKILL.md"), "utf8").includes(
            `backstage registry inspect ${id}`,
          ),
      );
      expect({ id, cited }).toEqual({ id, cited: true });
    }
    expect(catalog.find((x) => x.id === "atlas")?.license).toBe("Apache-2.0");
    expect(catalog.find((x) => x.id === "knip")?.license).toBe("ISC");
    expect(catalog.find((x) => x.id === "atlas")?.skills).toHaveLength(14);
    expect(skillPresets.hygiene.skills).toEqual(
      expect.arrayContaining(hygiene.map((w) => w.id)),
    );
    expect(skillPresets.backend.skills).toContain("backstage-hygiene-schema");
    expect(skillPresets.fullstack.skills).toContain("backstage-hygiene");
    expect(profileCatalog.hygiene.dependencies).toEqual(
      expect.arrayContaining(["knip", "fallow", "jscpd"]),
    );
    expect(profileCatalog.migrations.dependencies).toEqual(["atlas"]);
    for (const b of [
      "knip",
      "fallow",
      "jscpd",
      "atlas",
      "dotnet-unused",
      "vulture",
      "deptry",
      "staticcheck",
      "cargo-machete",
    ])
      expect(bins[b]).toBe(b);
    expect(
      selected(defaults, ["hygiene", "python", "go", "rust"]).map((s) => s.id),
    ).toEqual(
      expect.arrayContaining([
        "vulture",
        "deptry",
        "staticcheck",
        "cargo-machete",
      ]),
    );
    expect(selected(defaults, ["python"]).map((s) => s.id)).not.toContain(
      "vulture",
    );
    const routed = selected(defaults, [
      "hygiene",
      "node",
      "dotnet",
      "prisma",
    ]).map((s) => s.id);
    expect(routed).toEqual(
      expect.arrayContaining([
        "knip",
        "fallow",
        "jscpd",
        "dotnet-unused",
        "atlas",
      ]),
    );
    expect(selected(defaults, ["node"]).map((s) => s.id)).not.toContain("knip");
  });

  test("rule catalog is complete, unique, and every check has rules", () => {
    const ids = HYGIENE_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of HYGIENE_RULES) {
      expect(r.id).toMatch(/^[a-z0-9][a-z0-9-]{1,63}$/);
      expect(r.remediation.length).toBeGreaterThan(30);
    }
    for (const c of HYGIENE_CHECKS)
      expect(HYGIENE_RULES.some((r) => r.check === c)).toBe(true);
    expect(
      hygieneRules("migrations").rules.every((r) => r.check === "migrations"),
    ).toBe(true);
    expect(() => hygieneRules("bogus")).toThrow("Unknown hygiene check");
    const codes = HYGIENE_RULES.flatMap((r) => r.upstream)
      .filter((u) => u.startsWith("atlas:"))
      .join(" ");
    for (const code of [
      "DS101",
      "DS102",
      "DS103",
      "BC101",
      "BC102",
      "MF101",
      "MF103",
      "MF104",
      "PG101",
      "PG103",
      "PG305",
      "TX201",
      "MY102",
    ])
      expect(codes).toContain(code);
  });

  test("subagent, completions, and help expose hygiene", async () => {
    expect(renderSubagentsForClient("claude").map((f) => f.path)).toContain(
      ".claude/agents/backstage-hygiene-reviewer.md",
    );
    const reviewer = renderSubagentsForClient("codex").find((f) =>
      f.path.includes("hygiene"),
    );
    expect(reviewer?.content).toContain('sandbox_mode = "read-only"');
    const bash = generateCompletions("bash", {
      skills: [],
      profiles: [],
      registry: [],
      frameworks: [],
    });
    expect(bash).toContain("hygiene) COMPREPLY");
    expect(bash).toContain("scan plan rules tools evidence");
    expect(String(await main(["--help"]))).toContain(
      "backstage hygiene scan|plan|rules|tools|evidence",
    );
    expect(String(await main(["help", "hygiene"]))).toContain(
      "dead code, dependency, duplication",
    );
  });
});

describe("dead code and dependencies (JavaScript/TypeScript)", () => {
  test("finds unused files, exports, types, cycles, unresolved and unlisted imports without literal false positives", () => {
    const root = fixture(JS_FILES);
    const r = hygieneScan(root, defaults);
    expect(at(r, "unused-file").map((f) => f.path)).toEqual(["src/orphan.ts"]);
    // Side-effect-only imports (debt, loader, broken) leave their exports unused; glob-loaded plugins are whole-namespace use.
    expect(symbols(r, "unused-export")).toEqual([
      "b",
      "deepUnused",
      "load",
      "risky",
      "unusedExport",
    ]);
    expect(symbols(r, "unused-type")).toEqual(["UnusedType"]);
    expect(at(r, "unresolved-import").map((f) => [f.path, f.symbol])).toEqual([
      ["src/broken.ts", "./does-not-exist"],
    ]);
    expect(at(r, "circular-dependency")).toHaveLength(1);
    expect(at(r, "circular-dependency")[0].message).toContain("src/cycle-a.ts");
    expect(symbols(r, "unlisted-dependency")).toEqual(["chalk"]);
    // Literal text, glob-loaded plugins, aliases, and scripts are not reported.
    const all = JSON.stringify(r.findings);
    for (const absent of [
      "ghost-pkg",
      "phantom-pkg",
      "plugins/alpha.ts",
      "alias-target",
      "scripts/serve.js",
    ])
      expect(all).not.toContain(absent);
    expect(
      r.javascript?.packages.find((p) => p.path === ".")?.entrySource,
    ).toBe("convention");
  });

  test("dependency hygiene: unused, dev-only, duplicates, config plugins, and production devDependencies", () => {
    const root = fixture(JS_FILES);
    const r = hygieneScan(root, defaults, { checks: ["dependencies"] });
    expect(symbols(r, "unused-dependency")).toEqual(["left-pad"]);
    expect(symbols(r, "unused-dev-dependency")).toEqual(["unused-dev-tool"]);
    expect(symbols(r, "duplicate-dependency")).toEqual(["lodash"]);
    expect(
      at(r, "dev-dependency-in-production").map((f) => [f.path, f.symbol]),
    ).toEqual([["packages/lib/src/index.ts", "zod"]]);
    // eslint-plugin-react (config short name), eslint (script), typescript (tsconfig), @types/react (react used) stay.
    const flagged = r.findings.map((f) => f.symbol);
    for (const kept of [
      "eslint-plugin-react",
      "eslint",
      "typescript",
      "@types/react",
      "react",
      "@shop/lib",
    ])
      expect(flagged).not.toContain(kept);
    expect(at(r, "unused-dependency")[0].line).toBeGreaterThan(1);
    const ignored = hygieneScan(
      root,
      { ...defaults, hygiene: { ignoreDependencies: ["left-pad"] } },
      { checks: ["dependencies"] },
    );
    expect(symbols(ignored, "unused-dependency")).toEqual([]);
  });

  test("knip.json entries and ignores, manifest entries, and install-wrapper manifests are honored", () => {
    const root = fixture({
      "package.json": JSON.stringify({
        name: "lib",
        main: "dist/index.js",
        dependencies: { ajv: "8.0.0" },
      }),
      "src/index.ts": 'import Ajv from "ajv";\nexport default Ajv;\n',
      "src/worker.ts": "export const w = 1;\n",
      "src/legacy/old.ts": "export const old = 1;\n",
      "knip.json":
        '{ "entry": ["src/worker.ts"], "ignore": ["src/legacy/**"] }',
      "tools/pkg/package.json": JSON.stringify({
        name: "tool-lock",
        dependencies: { cspell: "9.0.0" },
      }),
    });
    const r = hygieneScan(root, defaults);
    expect(r.javascript?.knipConfig).toBe("knip.json");
    expect(at(r, "unused-file")).toHaveLength(0);
    expect(at(r, "unused-dependency")).toHaveLength(0);
    expect(r.notEvaluated.join(" ")).toContain("install wrapper");
    expect(
      r.javascript?.packages.find((p) => p.path === ".")?.entrySource,
    ).toBe("manifest");
  });

  test("packages without entry points skip unused-file detection and say so", () => {
    const root = fixture({
      "package.json": '{"name":"x","private":true}',
      "lib/a.ts": "export const a = 1;\n",
    });
    const r = hygieneScan(root, defaults);
    expect(at(r, "unused-file")).toHaveLength(0);
    expect(r.notEvaluated.join(" ")).toContain("no entry points found");
  });
});

describe("duplication", () => {
  test("exact clones are found across files, never across languages, and ignore markers are honored", () => {
    const dup = detectDuplicates(
      [
        { path: "a.ts", text: body("alpha") },
        { path: "b.ts", text: `const pad = 1;\n\n${body("beta")}` },
        { path: "c.py", text: body("gamma") },
        {
          path: "d.ts",
          text: `// jscpd:ignore-start\n${body("delta")}// jscpd:ignore-end\n`,
        },
      ],
      { minTokens: 30, minLines: 5, maxTokens: 1e6 },
    );
    expect(dup.clones).toHaveLength(1);
    expect(dup.clones[0].first.path).toBe("a.ts");
    expect(dup.clones[0].second).toMatchObject({ path: "b.ts", start: 3 });
    expect(dup.languages.javascript.duplicatedLines).toBeGreaterThan(10);
    expect(dup.languages.python.clones).toBe(0);
  });

  test("scan reports clone pairs, statistics, and the configured threshold", () => {
    const root = fixture({
      "src/a.ts": body("alpha"),
      "src/b.ts": body("beta"),
      "src/c.ts": "export const unique = 42;\n",
    });
    const cfg: Config = {
      ...defaults,
      hygiene: { duplicates: { minTokens: 30, threshold: 5 } },
    };
    const r = hygieneScan(root, cfg, { checks: ["duplicates"] });
    expect(at(r, "duplicate-code")).toHaveLength(1);
    expect(at(r, "duplicate-code")[0].related?.[0].path).toBe("src/a.ts");
    expect(r.duplicates?.percentage).toBeGreaterThan(5);
    expect(at(r, "duplication-threshold")).toHaveLength(1);
    expect(r.status).toBe("fail");
  });
});

const SQL_CHANGE = [
  "ALTER TABLE users DROP COLUMN legacy;",
  "ALTER TABLE users ADD COLUMN age int NOT NULL;",
  "ALTER TABLE users ADD COLUMN nick text NOT NULL DEFAULT '';",
  "ALTER TABLE users RENAME COLUMN name TO full_name;",
  "CREATE INDEX idx_users_email ON users (email);",
  "CREATE UNIQUE INDEX CONCURRENTLY idx_u ON users (email);",
  "DELETE FROM sessions;",
  "DELETE FROM tokens WHERE expired;",
  "-- atlas:nolint DS102",
  "DROP TABLE audit;",
  "DROP TABLE orders;",
  "ALTER TABLE users ADD CONSTRAINT fk_org FOREIGN KEY (org_id) REFERENCES orgs (id);",
  "UPDATE users SET email = lower(email);",
  "ALTER TABLE users ALTER COLUMN email SET NOT NULL;",
  "ALTER TABLE users ALTER COLUMN bio SET NOT NULL;",
  "ALTER TABLE users ALTER COLUMN age TYPE bigint;",
  "TRUNCATE logs;",
  "CREATE FUNCTION f() RETURNS trigger AS $$ BEGIN DELETE FROM x; RETURN NEW; END; $$ LANGUAGE plpgsql;",
].join("\n");

function atlasFixture(extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    "atlas.hcl":
      'env "local" {\n  dev = "docker://postgres/16/dev"\n  migration { dir = "file://db/migrations" }\n}\n',
    "db/migrations/20240101000000_init.sql":
      "CREATE TABLE users (id int);\nCREATE TABLE tmp (id int);\nDROP TABLE tmp;\nALTER TABLE tmp ADD COLUMN x int NOT NULL;\n",
    "db/migrations/20240201000000_change.sql": SQL_CHANGE,
    ...extra,
  };
  const sum = atlasSum(
    Object.entries(files)
      .filter(([p]) => p.startsWith("db/migrations/") && p.endsWith(".sql"))
      .map(([p, v]) => ({
        name: p.split("/").pop() as string,
        bytes: Buffer.from(v),
      })),
  );
  files["db/migrations/atlas.sum"] =
    `h1:${sum.sum}\n${sum.entries.map((e) => `${e.name} h1:${e.hash}`).join("\n")}\n`;
  return fixture(files);
}

describe("migrations", () => {
  test("statement splitting handles dollar quotes, comments, DELIMITER, and GO", () => {
    expect(
      splitStatements("SELECT 1; -- a;b\nSELECT ';';").map((s) =>
        s.text.trim(),
      ),
    ).toEqual(["SELECT 1", "SELECT ';'"]);
    expect(
      splitStatements(
        "CREATE FUNCTION f() AS $$ SELECT 1; SELECT 2; $$;\nSELECT 3;",
      ),
    ).toHaveLength(2);
    expect(
      splitStatements(
        "DELIMITER //\nCREATE PROCEDURE p() BEGIN SELECT 1; END//\nDELIMITER ;\nSELECT 2;",
      ),
    ).toHaveLength(2);
    expect(splitStatements("SELECT 1\nGO\nSELECT 2\nGO\n")).toHaveLength(2);
    expect(splitStatements("SELECT 1;\n\nSELECT 2;")[1].line).toBe(3);
  });

  test("Atlas-modelled SQL lint with dialect, same-file suppression, backfills, and nolint", () => {
    const root = atlasFixture();
    const r = hygieneScan(root, defaults, { checks: ["migrations"] });
    const change = "db/migrations/20240201000000_change.sql";
    const rules = (rule: string) => at(r, rule, change).map((f) => f.line);
    expect(r.migrations?.dialect).toBe("postgres");
    expect(r.migrations?.directories[0]).toMatchObject({
      path: "db/migrations",
      format: "atlas",
      atlasSum: "verified",
    });
    expect(rules("migration-drop-column")).toEqual([1]);
    expect(rules("migration-not-null-without-default")).toEqual([2]);
    expect(rules("migration-rename-column")).toEqual([4]);
    expect(rules("migration-index-not-concurrent")).toEqual([5]);
    expect(rules("migration-add-unique")).toEqual([6]);
    expect(rules("migration-concurrent-in-transaction")).toEqual([6]);
    // DELETE without WHERE (line 7) and the unbounded UPDATE backfill (line 13).
    expect(rules("migration-unbounded-dml")).toEqual([7, 13]);
    expect(rules("migration-drop-table")).toEqual([11]);
    expect(rules("migration-constraint-validates")).toEqual([12]);
    expect(rules("migration-set-not-null")).toEqual([15]);
    expect(rules("migration-type-change")).toEqual([16]);
    expect(rules("migration-truncate")).toEqual([17]);
    // Same-file tables are new, so init.sql has no findings; routine bodies are not linted as statements.
    expect(r.findings.filter((f) => f.path.endsWith("_init.sql"))).toHaveLength(
      0,
    );
    expect(at(r, "migration-checksum-mismatch")).toHaveLength(0);
    expect(at(r, "migration-drop-table")[0].upstream).toContain("atlas:DS102");
  });

  test("atlas.sum matches Atlas exactly and detects edits, additions, and removals", () => {
    const root = atlasFixture();
    const path = join(root, "db/migrations/20240101000000_init.sql");
    writeFileSync(path, `${readFileSync(path, "utf8")}-- edited\n`);
    writeFileSync(
      join(root, "db/migrations/20240301000000_new.sql"),
      "SELECT 1;\n",
    );
    const r = hygieneScan(root, defaults, { checks: ["migrations"] });
    expect(r.migrations?.directories[0].atlasSum).toBe("mismatch");
    const msgs = at(r, "migration-checksum-mismatch")
      .map((f) => `${f.path}: ${f.message}`)
      .join("\n");
    expect(msgs).toContain(
      "20240101000000_init.sql: Migration file (or an earlier one) changed",
    );
    expect(msgs).toContain(
      "20240301000000_new.sql: Migration file is not recorded",
    );
    const ignoredSum = atlasSum([
      { name: "1_a.sql", bytes: Buffer.from("-- atlas:sum ignore\nSELECT 1;") },
      { name: "2_b.sql", bytes: Buffer.from("SELECT 2;") },
    ]);
    expect(ignoredSum.entries.map((e) => e.name)).toEqual(["2_b.sql"]);
  });

  test("tool formats, duplicate versions, rollbacks, ORM migrations, and unknown dialects", () => {
    const root = fixture({
      "migrate/000001_users.up.sql": "CREATE TABLE users (id int);\n",
      "migrate/000001_users.down.sql": "DROP TABLE users;\n",
      "migrate/000002_orders.up.sql": "DROP TABLE legacy_orders;\n",
      "goose/migrations/20240101_a.sql":
        "-- +goose Up\nALTER TABLE t DROP COLUMN c;\n-- +goose Down\nALTER TABLE t ADD COLUMN c int;\n",
      "goose/migrations/20240101_b.sql": "-- +goose Up\nSELECT 1;\n",
      "Data/Migrations/20240301000000_DropLegacy.cs": [
        "public partial class DropLegacy : Migration {",
        "  protected override void Up(MigrationBuilder migrationBuilder) {",
        '    migrationBuilder.DropTable(name: "Legacy");',
        '    migrationBuilder.Sql("TRUNCATE audit");',
        "  }",
        "  protected override void Down(MigrationBuilder migrationBuilder) {",
        '    migrationBuilder.DropColumn(name: "X", table: "Y");',
        "  }",
        "}",
      ].join("\n"),
      "Data/Migrations/20240301000000_DropLegacy.Designer.cs": "// designer\n",
      "db/migrate/20240101000000_remove_name.rb":
        "class RemoveName < ActiveRecord::Migration[7.1]\n  def up\n    remove_column :users, :name\n  end\n  def down\n    add_column :users, :name, :string\n  end\nend\n",
    });
    const r = hygieneScan(root, defaults, { checks: ["migrations"] });
    const formats = Object.fromEntries(
      (r.migrations?.directories ?? []).map((d) => [d.path, d.format]),
    );
    expect(formats).toMatchObject({
      migrate: "golang-migrate",
      "goose/migrations": "goose",
      "Data/Migrations": "ef-core",
      "db/migrate": "rails",
    });
    expect(
      at(r, "migration-drop-table")
        .map((f) => f.path)
        .sort(),
    ).toEqual([
      "Data/Migrations/20240301000000_DropLegacy.cs",
      "migrate/000002_orders.up.sql",
    ]);
    expect(
      at(r, "migration-drop-column")
        .map((f) => f.path)
        .sort(),
    ).toEqual([
      "db/migrate/20240101000000_remove_name.rb",
      "goose/migrations/20240101_a.sql",
    ]);
    expect(at(r, "migration-truncate").map((f) => [f.path, f.line])).toEqual([
      ["Data/Migrations/20240301000000_DropLegacy.cs", 4],
    ]);
    expect(
      at(r, "migration-missing-down")
        .map((f) => f.path)
        .sort(),
    ).toEqual([
      "goose/migrations/20240101_b.sql",
      "migrate/000002_orders.up.sql",
    ]);
    expect(at(r, "migration-duplicate-version").map((f) => f.path)).toEqual([
      "goose/migrations/20240101_b.sql",
    ]);
    expect(r.migrations?.dialect).toBe("unknown");
    expect(r.notEvaluated.join(" ")).toContain("SQL dialect unknown");
  });

  test("git-aware checks: out-of-order new migrations and edits to committed migrations", () => {
    const root = fixture({
      "migrations/20240101000000_a.sql": "CREATE TABLE a (id int);\n",
      "migrations/20240301000000_c.sql": "CREATE TABLE c (id int);\n",
    });
    if (git(root, "init", "-q").status !== 0) return;
    git(root, "add", ".");
    git(root, "commit", "-qm", "init");
    writeFileSync(
      join(root, "migrations/20240201000000_b.sql"),
      "CREATE TABLE b (id int);\n",
    );
    writeFileSync(
      join(root, "migrations/20240101000000_a.sql"),
      "CREATE TABLE a (id bigint);\n",
    );
    const r = hygieneScan(root, defaults, { checks: ["migrations"] });
    expect(at(r, "migration-out-of-order").map((f) => f.path)).toEqual([
      "migrations/20240201000000_b.sql",
    ]);
    expect(at(r, "migration-edited").map((f) => f.path)).toEqual([
      "migrations/20240101000000_a.sql",
    ]);
    const changed = hygieneScan(root, defaults, {
      checks: ["migrations"],
      changed: true,
    });
    expect(
      changed.findings.every(
        (f) => f.path !== "migrations/20240301000000_c.sql",
      ),
    ).toBe(true);
  });
});

describe(".NET, Rust, Go, Python, and debt", () => {
  test(".NET project references, packages, orphaned files, and private members", () => {
    const root = fixture({
      "app/App.csproj": [
        '<Project Sdk="Microsoft.NET.Sdk">',
        "  <ItemGroup>",
        '    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />',
        '    <PackageReference Include="Serilog" Version="4.0.0" />',
        '    <PackageReference Include="Serilog.Sinks.Console" Version="6.0.0" />',
        '    <PackageReference Include="Microsoft.Extensions.Http" Version="9.0.0" />',
        '    <PackageReference Include="coverlet.collector" Version="6.0.0" />',
        '    <PackageReference Include="Polly" Version="8.0.0" PrivateAssets="all" />',
        '    <ProjectReference Include="../lib/Lib.csproj" />',
        '    <ProjectReference Include="../core/Core.csproj" />',
        '    <Compile Remove="Old.cs" />',
        "  </ItemGroup>",
        "</Project>",
      ].join("\n"),
      "app/Program.cs": [
        "using Serilog;",
        "using Contoso.Core;",
        "public class Program {",
        "  private int _count;",
        "  private static void Helper() { }",
        "  private void Used() { _count++; }",
        "  [JsonIgnore]",
        "  private int _kept;",
        '  public void Run() { Used(); Log.Information("x"); }',
        "}",
      ].join("\n"),
      "app/Old.cs": "public class Old {}\n",
      "lib/Lib.csproj":
        '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><RootNamespace>Contoso.Lib</RootNamespace></PropertyGroup></Project>',
      "core/Core.csproj":
        '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><RootNamespace>Contoso.Core</RootNamespace></PropertyGroup></Project>',
    });
    const r = hygieneScan(root, defaults, {
      checks: ["dead-code", "dependencies"],
    });
    expect(symbols(r, "unused-package-reference")).toEqual(["Newtonsoft.Json"]);
    expect(symbols(r, "unused-project-reference")).toEqual([
      "../lib/Lib.csproj",
    ]);
    expect(at(r, "orphaned-source-file").map((f) => f.path)).toEqual([
      "app/Old.cs",
    ]);
    expect(symbols(r, "unused-private-member")).toEqual(["Helper"]);
    expect(r.dotnet).toMatchObject({
      projects: 3,
      packageReferences: 6,
      projectReferences: 2,
    });
  });

  test("Cargo, go.mod, and Python manifests", () => {
    const root = fixture({
      "crate/Cargo.toml":
        '[package]\nname = "c"\n\n[dependencies]\nserde = "1"\nanyhow = "1"\nserde-json = "1"\n\n[package.metadata.cargo-machete]\nignored = ["openssl"]\n',
      "crate/src/main.rs":
        "use serde::Serialize;\nfn main() { let _ = serde_json::to_string(&1); }\n",
      "svc/go.mod":
        "module example.com/svc\n\ngo 1.22\n\nrequire (\n\tgithub.com/pkg/errors v0.9.1\n\tgolang.org/x/text v0.3.0 // indirect\n\tgithub.com/unused/mod v1.0.0\n)\n",
      "svc/main.go":
        'package main\n\nimport (\n\t"fmt"\n\t"github.com/pkg/errors"\n)\n\nfunc main() { fmt.Println(errors.New("x")) }\n',
      "requirements.txt": "requests==2.0\nPyYAML>=6\nnumpy\npytest\n",
      "app/main.py": "import requests\nimport yaml\n",
    });
    const r = hygieneScan(root, defaults, { checks: ["dependencies"] });
    const deps = at(r, "unused-dependency")
      .map((f) => `${f.path}:${f.symbol}`)
      .sort();
    expect(deps).toEqual([
      "crate/Cargo.toml:anyhow",
      "requirements.txt:numpy",
      "svc/go.mod:github.com/unused/mod",
    ]);
    expect(
      at(r, "unused-dependency").find((f) => f.symbol === "numpy")?.confidence,
    ).toBe("low");
    expect(r.ecosystems).toMatchObject({ cargo: 1, go: 1 });
  });

  test("debt: focused and skipped tests, debugger, commented-out code, markers, and env vars", () => {
    const root = fixture(JS_FILES);
    const r = hygieneScan(root, defaults, { checks: ["debt"] });
    expect(at(r, "focused-test").map((f) => [f.path, f.line])).toEqual([
      ["src/app.test.ts", 1],
    ]);
    expect(at(r, "skipped-test").map((f) => f.line)).toEqual([2]);
    expect(at(r, "debug-statement").map((f) => [f.path, f.line])).toEqual([
      ["src/debt.ts", 2],
    ]);
    expect(at(r, "commented-out-code").map((f) => [f.line, f.endLine])).toEqual(
      [[4, 7]],
    );
    expect(at(r, "debt-marker").map((f) => f.symbol)).toEqual(["FIXME"]);
    expect(at(r, "unused-env-var").map((f) => f.symbol)).toEqual([
      "LEGACY_TOKEN",
    ]);
    expect(at(r, "unused-env-var")[0].preview).toBe("LEGACY_TOKEN=…");
    expect(JSON.stringify(r)).not.toContain("postgres://localhost");
    expect(r.markers?.FIXME).toBe(1);
  });

  test("comment stripping keeps strings and regex literals, and masking blanks them", () => {
    const src =
      'const a = "// not a comment"; // real\nconst r = /\\/\\/x/g; /* block */';
    const stripped = stripComments(src);
    expect(stripped).toContain('"// not a comment"');
    expect(stripped).not.toContain("real");
    expect(stripped).not.toContain("block");
    expect(stripped.length).toBe(src.length);
    expect(stripComments(src, "c", true)).not.toContain("not a comment");
  });
});

describe("report, plan, evidence, gates, CLI, and MCP", () => {
  test("suppressions, ignore markers, changed mode, limits, and unknown checks", () => {
    const root = fixture({
      ...JS_FILES,
      "src/orphan2.ts":
        "// backstage-hygiene-ignore-file: generated by an internal tool\nexport const z = 1;\n",
      "src/inline.ts":
        "export function f() {\n  // backstage-hygiene-ignore-next-line debug-statement\n  debugger;\n}\n",
    });
    const cfg: Config = {
      ...defaults,
      hygiene: {
        suppressions: [
          {
            rule: "unused-file",
            path: "src/orphan.ts",
            reason: "Kept for the Q3 migration",
            expires: "2999-01-01",
          },
          {
            rule: "focused-test",
            reason: "Expired suppression stops working",
            expires: "2000-01-01",
          },
        ],
      },
    };
    const r = hygieneScan(root, cfg);
    expect(at(r, "unused-file").map((f) => f.path)).toEqual(["src/inline.ts"]);
    expect(r.suppressed).toBe(1);
    expect(r.expiredSuppressions.map((s) => s.rule)).toEqual(["focused-test"]);
    expect(at(r, "focused-test")).toHaveLength(1);
    expect(r.ignoredFiles).toEqual([
      { path: "src/orphan2.ts", reason: "generated by an internal tool" },
    ]);
    expect(at(r, "debug-statement", "src/inline.ts")).toHaveLength(0);
    expect(hygieneScan(root, cfg, { limit: 3 }).findings).toHaveLength(3);
    expect(hygieneScan(root, cfg, { limit: 3 }).truncated).toBe(true);
    expect(() => hygieneScan(root, defaults, { checks: ["nope"] })).toThrow(
      "Unknown hygiene check",
    );
    for (const f of r.findings) expect(f.id).toMatch(/^[0-9a-f]{16}$/);
  });

  test("plan orders batches, is stable, and changes when candidates change", () => {
    const root = fixture(JS_FILES);
    const plan = hygienePlan(root, defaults);
    expect(plan.batches.map((b) => b.batch.slice(0, 2))).toEqual([
      "1.",
      "2.",
      "3.",
      "4.",
      "5.",
      "6.",
    ]);
    expect(plan.batches[0].items.map((i) => i.rule).sort()).toEqual([
      "focused-test",
      "unresolved-import",
    ]);
    expect(plan.excluded["duplicate-code"]).toBeGreaterThan(0);
    expect(hygienePlan(root, defaults).digest).toBe(plan.digest);
    rmSync(join(root, "src/orphan.ts"));
    expect(hygienePlan(root, defaults).digest).not.toBe(plan.digest);
    expect(plan.next).toContain(`hygiene plan ${plan.digest}`);
  });

  test("CLI scan, plan, rules, tools, and evidence (dry-run writes nothing)", async () => {
    const root = fixture(JS_FILES);
    const scan = (await main([
      "hygiene",
      "scan",
      "--project",
      root,
      "--check",
      "debt",
      "--json",
    ])) as HygieneReport;
    expect(scan.checks).toEqual(["debt"]);
    expect(formatHuman("hygiene", "scan", scan)).toContain("Hygiene scan:");
    const plan = await main(["hygiene", "plan", "--project", root]);
    expect(formatHuman("hygiene", "plan", plan)).toContain(
      "Hygiene removal plan",
    );
    expect(
      formatHuman("hygiene", "rules", await main(["hygiene", "rules"])),
    ).toContain("migration-drop-table");
    const tools = (await main(["hygiene", "tools", "--project", root])) as {
      tools: { id: string }[];
    };
    expect(tools.tools.map((t) => t.id)).toEqual(
      expect.arrayContaining([
        "knip",
        "fallow",
        "jscpd",
        "atlas",
        "dotnet-unused",
      ]),
    );
    const dry = (await main([
      "hygiene",
      "evidence",
      "--project",
      root,
      "--dry-run",
    ])) as { dryRun: boolean };
    expect(dry.dryRun).toBe(true);
    expect(existsSync(join(root, ".backstage/hygiene"))).toBe(false);
    const ev = (await main(["hygiene", "evidence", "--project", root])) as {
      markdown: string;
      json: string;
      planDigest: string;
    };
    const md = readFileSync(join(root, ev.markdown), "utf8");
    expect(md).toContain("# Codebase hygiene evidence");
    expect(md).toContain(`digest \`${ev.planDigest}\``);
    expect(md).toContain("## Not evaluated");
    expect(
      JSON.parse(readFileSync(join(root, ev.json), "utf8")).plan.digest,
    ).toBe(ev.planDigest);
    expect(
      await main([
        "hygiene",
        "scan",
        "--project",
        root,
        "--check",
        "bogus",
      ]).catch((e: Error) => e.message),
    ).toContain("Unknown hygiene check");
  });

  test("quality gate runs only when configured and config validation knows hygiene rules", async () => {
    const root = fixture({
      "src/app.test.ts": 'describe.only("x", () => {});\n',
      "package.json": '{"name":"q","private":true}',
    });
    const gated = quality(
      root,
      { ...defaults, hygiene: { gate: true } },
      "run",
    ) as { gates: { id: string; status: string }[] };
    expect(gated.gates.find((g) => g.id === "hygiene")?.status).toBe("fail");
    const plain = quality(root, { ...defaults }, "run") as {
      gates: { id: string }[];
    };
    expect(plain.gates.some((g) => g.id === "hygiene")).toBe(false);
    writeFileSync(
      join(root, "backstage.yaml"),
      "version: 1\nhygiene:\n  checks: [debt]\n  suppressions:\n    - rule: not-a-rule\n      reason: testing validation\n      expires: '2999-01-01'\n",
    );
    const validation = (await main([
      "config",
      "validate",
      "--project",
      root,
    ])) as { errors: string[] };
    expect(validation.errors).toContain(
      "Unknown hygiene suppression rule: not-a-rule",
    );
    writeFileSync(
      join(root, "backstage.yaml"),
      "version: 1\nhygiene:\n  checks: [bogus]\n",
    );
    expect(
      await main(["config", "validate", "--project", root]).catch(
        (e: Error) => e.message,
      ),
    ).toContain("Invalid backstage.yaml");
  });

  test("MCP hygiene_scan serves scan, plan, rules, and tools read-only", () => {
    const root = fixture(JS_FILES);
    const calls = [
      { kind: "rules", check: "migrations" },
      { kind: "scan", check: "debt" },
      { kind: "plan" },
      { kind: "tools" },
      { kind: "bogus" },
      { kind: "scan", check: "nope" },
    ];
    const input = `${[
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      ...calls.map((args, i) => ({
        jsonrpc: "2.0",
        id: i + 2,
        method: "tools/call",
        params: {
          name: "hygiene_scan",
          arguments: { ...args, max_tokens: 16000 },
        },
      })),
    ]
      .map((m) => JSON.stringify(m))
      .join("\n")}\n`;
    const proc = spawnSync(
      process.execPath,
      [join(kit, "src/agents/mcp.ts"), root],
      { input, encoding: "utf8", timeout: 30_000 },
    );
    expect(proc.status).toBe(0);
    const res = proc.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(
      JSON.parse(res[1].result.content[0].text).rules.every(
        (r: { check: string }) => r.check === "migrations",
      ),
    ).toBe(true);
    expect(JSON.parse(res[2].result.content[0].text).checks).toEqual(["debt"]);
    expect(JSON.parse(res[3].result.content[0].text).digest).toMatch(
      /^[0-9a-f]{16}$/,
    );
    expect(
      JSON.parse(res[4].result.content[0].text).tools.length,
    ).toBeGreaterThan(4);
    expect(res[5].error.code).toBe(-32602);
    expect(res[6].error.code).toBe(-32602);
    expect(existsSync(join(root, ".backstage/hygiene"))).toBe(false);
  });
});
