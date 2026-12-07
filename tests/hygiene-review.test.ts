// backstage-hygiene-ignore-file: synthetic fixtures intentionally contain violations
// Regression tests for the hygiene review: no finding may recommend deleting live code.
import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isTestPath } from "../src/compliance/common";
import { type Config, defaults } from "../src/core/config";
import { atlasSum } from "../src/hygiene/migrations";
import {
  type HygieneReport,
  hygienePlan,
  hygieneScan,
} from "../src/hygiene/report";

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const p = realpathSync(
    mkdtempSync(join(tmpdir(), "backstage-hygiene-review-")),
  );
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
const at = (r: HygieneReport, rule: string) =>
  r.findings.filter((f) => f.rule === rule);
const paths = (r: HygieneReport, rule: string) =>
  at(r, rule)
    .map((f) => f.path)
    .sort();
const symbols = (r: HygieneReport, rule: string) =>
  at(r, rule)
    .map((f) => f.symbol)
    .sort();
const pkg = (json: Record<string, unknown>) => JSON.stringify(json, null, 2);
const deadCode = { checks: ["dead-code", "dependencies"] };
/** Over the walker's 512 KB per-file limit. */
const PADDING = "// padding line\n".repeat(33000);

describe("walker coverage (finding #1)", () => {
  test("bin/ scripts, code named secrets.js, and src/bin targets keep their imports and dependencies alive", () => {
    const root = fixture({
      "package.json": pkg({
        name: "tool",
        bin: "bin/x.js",
        dependencies: {
          commander: "12.0.0",
          "@aws-sdk/client-secrets-manager": "3.0.0",
        },
      }),
      "bin/x.js":
        '#!/usr/bin/env node\nimport { run } from "../src/runner.js";\nimport { Command } from "commander";\nrun(new Command());\n',
      "src/runner.js":
        'import { getSecret } from "./secrets.js";\nexport function run(c) {\n  return getSecret(c);\n}\n',
      "src/secrets.js":
        'import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";\nexport function getSecret(c) {\n  return new SecretsManagerClient(c);\n}\n',
      "Cargo.toml":
        '[package]\nname = "tool-rs"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nclap = "4"\n',
      "src/main.rs": "fn main() {}\n",
      "src/bin/tool.rs":
        "use clap::Parser;\n\nfn main() {\n    let _ = <Args as Parser>::parse;\n}\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(at(r, "unused-file")).toHaveLength(0);
    expect(at(r, "unused-dependency")).toHaveLength(0);
    expect(at(r, "orphaned-source-file")).toHaveLength(0);
  });

  test("skipped paths are listed and downgrade unused findings they could reference", () => {
    const root = fixture({
      "package.json": pkg({
        name: "app",
        main: "src/index.js",
        dependencies: { "left-pad": "1.3.0" },
      }),
      "src/index.js": "export const x = 1;\n",
      "src/big.js": `${PADDING}require("left-pad");\nrequire("./orphan.js");\n`,
      "src/orphan.js": "export const orphan = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(
      r.notEvaluated.some(
        (n) => n.includes("larger than 512 KB") && n.includes("src/big.js"),
      ),
    ).toBe(true);
    const dep = at(r, "unused-dependency")[0];
    expect(dep?.symbol).toBe("left-pad");
    expect(dep?.confidence).toBe("low");
    expect(dep?.message).toContain("not conclusive");
    for (const f of [...at(r, "unused-file"), ...at(r, "unused-dependency")])
      expect(f.confidence).not.toBe("high");
    expect(at(r, "unused-file")[0]?.confidence).toBe("low");
  });

  test("credential-named configuration lowers confidence; key material does not", () => {
    const files = {
      "go.mod":
        "module example.com/app\n\ngo 1.22\n\nrequire github.com/acme/unused v1.0.0\n",
      "main.go":
        'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println(1) }\n',
    };
    const plain = hygieneScan(fixture(files), defaults, deadCode);
    expect(at(plain, "unused-dependency")[0]?.confidence).toBe("high");
    const withKey = hygieneScan(
      fixture({ ...files, "deploy.pem": "not a real key\n" }),
      defaults,
      deadCode,
    );
    expect(at(withKey, "unused-dependency")[0]?.confidence).toBe("high");
    const withEnv = hygieneScan(
      fixture({ ...files, ".env.example": "PORT=3000\n" }),
      defaults,
      deadCode,
    );
    expect(at(withEnv, "unused-dependency")[0]?.confidence).toBe("medium");
    const withMcp = hygieneScan(
      fixture({ ...files, ".mcp.json": '{ "mcpServers": {} }\n' }),
      defaults,
      deadCode,
    );
    expect(at(withMcp, "unused-dependency")[0]?.confidence).toBe("low");
    expect(
      withMcp.notEvaluated.some(
        (n) => n.includes("credential-named") && n.includes(".mcp.json"),
      ),
    ).toBe(true);
  });

  test("hygiene.ignore hides findings but ignored files still reference code", () => {
    const root = fixture({
      "package.json": pkg({ name: "app", main: "src/index.js" }),
      "src/index.js": "export const x = 1;\n",
      "src/gen/routes.generated.js":
        'import { page } from "../pages/home.js";\nexport const routes = [page];\n',
      "src/pages/home.js": "export const page = 1;\n",
      "src/orphan.js": "export const orphan = 1;\n",
    });
    const cfg: Config = {
      ...defaults,
      hygiene: { ignore: ["src/gen/**"] },
    };
    const r = hygieneScan(root, cfg, deadCode);
    expect(paths(r, "unused-file")).toEqual(["src/orphan.js"]);
  });
});

describe("Python entry points (finding #2)", () => {
  test("[project.scripts] and [project.gui-scripts] modules are roots", () => {
    const root = fixture({
      "pyproject.toml": [
        "[project]",
        'name = "svc"',
        "dependencies = []",
        "[project.scripts]",
        'svc = "svc.cli:main"',
        "[project.gui-scripts]",
        'svc-gui = "svc.gui:main"',
      ].join("\n"),
      "svc/__init__.py": "",
      "svc/cli.py":
        "from svc.commands import run\n\n\ndef main():\n    run()\n",
      "svc/commands.py":
        "from svc.helpers import helper\n\n\ndef run():\n    helper()\n",
      "svc/helpers.py": "def helper():\n    return 1\n",
      "svc/gui.py":
        "from svc import widgets\n\n\ndef main():\n    widgets.show()\n",
      "svc/widgets.py": "def show():\n    return 2\n",
      "svc/orphan.py": "def lonely():\n    return 3\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(paths(r, "unused-file")).toEqual(["svc/orphan.py"]);
  });

  test("setup.py console_scripts modules are roots", () => {
    const root = fixture({
      "setup.py":
        'from setuptools import setup\n\nsetup(name="tool", entry_points={"console_scripts": ["tool=tool.main:run"]})\n',
      "tool/__init__.py": "",
      "tool/main.py": "from tool.util import go\n\n\ndef run():\n    go()\n",
      "tool/util.py": "def go():\n    return 1\n",
      "tool/stale.py": "def old():\n    return 2\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(paths(r, "unused-file")).toEqual(["tool/stale.py"]);
  });
});

describe("JavaScript reachability", () => {
  test("files run from Dockerfiles and CI are roots (finding #3)", () => {
    const root = fixture({
      "package.json": pkg({ name: "app", main: "src/index.js" }),
      "src/index.js": "export const x = 1;\n",
      Dockerfile:
        'FROM node:22\nCOPY . .\nCMD ["node", "src/jobs/nightly.js"]\n',
      ".github/workflows/ci.yml":
        "on: push\njobs:\n  report:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node ops/report.js\n",
      "src/jobs/nightly.js":
        'import { work } from "./nightly-lib.js";\nwork();\n',
      "src/jobs/nightly-lib.js": "export function work() {}\n",
      "ops/report.js": 'import { render } from "./render.js";\nrender();\n',
      "ops/render.js": "export function render() {}\n",
      "src/orphan.js": "export const orphan = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(paths(r, "unused-file")).toEqual(["src/orphan.js"]);
  });

  test("Node subpath imports resolve through package.json imports (finding #4)", () => {
    const root = fixture({
      "package.json": pkg({
        name: "app",
        type: "module",
        main: "src/index.js",
        imports: {
          "#db": "./src/db/index.js",
          "#db/*": {
            node: "./src/db/*.js",
            default: "./src/db/browser/*.js",
          },
          "#dep": "lodash",
        },
        dependencies: { lodash: "4.17.21" },
      }),
      "src/index.js":
        'import { db } from "#db";\nimport { pool } from "#db/pool";\nimport _ from "#dep";\nexport const x = [db, pool, _];\n',
      "src/db/index.js": "export const db = 1;\n",
      "src/db/pool.js": "export const pool = 1;\n",
      "src/db/browser/pool.js": "export const pool = 2;\n",
      "src/orphan.js": "export const orphan = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(at(r, "unlisted-dependency")).toHaveLength(0);
    expect(at(r, "unused-dependency")).toHaveLength(0);
    expect(paths(r, "unused-file")).toEqual(["src/orphan.js"]);
  });

  test("wildcard exports expand against the file list (finding #5)", () => {
    const root = fixture({
      "package.json": pkg({
        name: "lib",
        exports: { ".": "./src/index.js", "./*": "./src/features/*.js" },
      }),
      "src/index.js": "export const x = 1;\n",
      "src/features/a.js":
        'import { s } from "../shared.js";\nexport const a = s;\n',
      "src/features/nested/b.js": "export const b = 1;\n",
      "src/shared.js": "export const s = 1;\n",
      "src/orphan.js": "export const orphan = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(paths(r, "unused-file")).toEqual(["src/orphan.js"]);
  });

  test("workspace deep imports follow the package's exports map", () => {
    const root = fixture({
      "package.json": pkg({
        name: "root",
        private: true,
        workspaces: ["packages/*"],
        main: "src/index.js",
        dependencies: { "@acme/ui": "1.0.0" },
      }),
      "src/index.js": 'import { button } from "@acme/ui/button";\nbutton();\n',
      "packages/ui/package.json": pkg({
        name: "@acme/ui",
        exports: { "./*": "./lib/components/*.js" },
      }),
      "packages/ui/lib/components/button.js": "export function button() {}\n",
      "packages/ui/lib/components/unused.js": "export const u = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(at(r, "unused-file")).toHaveLength(0);
  });

  test("concatenated and template dynamic imports glob their directory (finding #6)", () => {
    const root = fixture({
      "package.json": pkg({ name: "app", main: "src/index.js" }),
      "src/index.js": [
        'export const load = (n) => import("./impl/" + n + ".js");',
        'export const legacy = (n) => require("./legacy/" + n);',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source contains a template literal
        "export const theme = (n) => import(`./themes/${n}.css.js`);",
      ].join("\n"),
      "src/impl/a.ts": 'import { h } from "../helper.js";\nexport default h;\n',
      "src/helper.ts": "export const h = 1;\n",
      "src/legacy/b.js": "module.exports = 1;\n",
      "src/themes/dark.css.ts": "export default {};\n",
      "src/orphan.js": "export const orphan = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(at(r, "unresolved-import")).toHaveLength(0);
    expect(paths(r, "unused-file")).toEqual(["src/orphan.js"]);
    expect(at(r, "unused-file")[0].confidence).toBe("low");
    expect(r.notEvaluated.some((n) => n.includes("dynamic import"))).toBe(true);
  });

  test("solution-style tsconfig references and package extends supply aliases (finding #7)", () => {
    const root = fixture({
      "package.json": pkg({
        name: "web",
        private: true,
        main: "src/main.ts",
        devDependencies: { typescript: "5.6.0" },
      }),
      "tsconfig.json": JSON.stringify({
        files: [],
        references: [
          { path: "./tsconfig.app.json" },
          { path: "./config/node" },
        ],
      }),
      "tsconfig.app.json": JSON.stringify({
        extends: "./tsconfig.base.json",
        include: ["src"],
      }),
      "tsconfig.base.json": JSON.stringify({
        compilerOptions: { paths: { "@app/*": ["./src/*"] } },
      }),
      "config/node/tsconfig.json": JSON.stringify({
        extends: "@acme/tsconfig",
      }),
      "node_modules/@acme/tsconfig/tsconfig.json": JSON.stringify({
        compilerOptions: {
          // biome-ignore lint/suspicious/noTemplateCurlyInString: TypeScript's configDir variable
          paths: { "~lib/*": ["${configDir}/../../src/lib/*"] },
        },
      }),
      "src/main.ts":
        'import { a } from "@app/feature/a";\nimport { l } from "~lib/util";\nexport const m = [a, l];\n',
      "src/feature/a.ts": "export const a = 1;\n",
      "src/lib/util.ts": "export const l = 1;\n",
      "src/orphan.ts": "export const orphan = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(at(r, "unlisted-dependency")).toHaveLength(0);
    expect(paths(r, "unused-file")).toEqual(["src/orphan.ts"]);
  });

  test("Cypress, type, bench, e2e, and Playwright files are tests (finding #9)", () => {
    for (const p of [
      "src/login.cy.ts",
      "src/login.cy.jsx",
      "src/types.test-d.ts",
      "src/sort.bench.ts",
      "src/app.e2e.ts",
      "test/app.e2e-spec.ts",
      "playwright/fixtures.ts",
    ])
      expect(isTestPath(p)).toBe(true);
    expect(isTestPath("src/cyan.ts")).toBe(false);
    const root = fixture({
      "package.json": pkg({ name: "app", main: "src/index.ts" }),
      "src/index.ts": "export const x = 1;\n",
      "src/login.cy.ts": 'import { login } from "./login-helper";\nlogin();\n',
      "src/login-helper.ts": "export function login() {}\n",
      "src/types.test-d.ts": 'import type { T } from "./typing";\n',
      "src/typing.ts": "export type T = 1;\n",
      "src/sort.bench.ts": 'import { data } from "./bench-data";\ndata();\n',
      "src/bench-data.ts": "export function data() {}\n",
      "playwright/fixtures.ts":
        'import { pw } from "../src/pw-helper";\npw();\n',
      "src/pw-helper.ts": "export function pw() {}\n",
      "src/orphan.ts": "export const orphan = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(paths(r, "unused-file")).toEqual(["src/orphan.ts"]);
  });

  test("Next.js 15/16 conventions are entry points (finding #11)", () => {
    const root = fixture({
      "package.json": pkg({
        name: "site",
        private: true,
        dependencies: {
          next: "16.0.0",
          react: "19.0.0",
          "react-dom": "19.0.0",
        },
      }),
      "app/page.tsx": "export default function Page() { return null; }\n",
      "proxy.ts":
        'import { guard } from "./lib/guard";\nexport function proxy() { return guard(); }\n',
      "mdx-components.tsx":
        'import { heading } from "./lib/heading";\nexport function useMDXComponents() { return { h1: heading }; }\n',
      "app/global-not-found.tsx":
        'import { shell } from "../lib/shell";\nexport default function NotFound() { return shell(); }\n',
      "src/instrumentation-client.ts": 'import "../lib/telemetry";\n',
      "lib/guard.ts": "export function guard() {}\n",
      "lib/heading.tsx": "export function heading() { return null; }\n",
      "lib/shell.tsx": "export function shell() { return null; }\n",
      "lib/telemetry.ts": "export const t = 1;\n",
      "lib/orphan.ts": "export const orphan = 1;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(paths(r, "unused-file")).toEqual(["lib/orphan.ts"]);
  });

  test("Svelte $store auto-subscriptions count as uses (finding #12)", () => {
    const root = fixture({
      "package.json": pkg({
        name: "kit",
        private: true,
        devDependencies: { "@sveltejs/kit": "2.0.0", svelte: "5.0.0" },
      }),
      "src/routes/+page.svelte":
        '<script>\n  import { count } from "./stores.js";\n  import { other } from "./stores.js";\n</script>\n\n<p>{$count}</p>\n',
      "src/routes/stores.js":
        "export const count = 1;\nexport const other = 2;\n",
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(symbols(r, "unused-import")).toEqual(["other"]);
  });
});

describe("Go internal packages (finding #8)", () => {
  test("nested modules importing an internal package keep it alive; others are low confidence", () => {
    const root = fixture({
      "go.mod": "module example.com/repo\n\ngo 1.22\n",
      "internal/auth/auth.go":
        "package auth\n\nfunc Check() bool { return true }\n",
      "internal/unused/u.go": "package unused\n\nfunc X() {}\n",
      "tools/go.mod": "module example.com/repo/tools\n\ngo 1.22\n",
      "tools/main.go":
        'package main\n\nimport "example.com/repo/internal/auth"\n\nfunc main() { auth.Check() }\n',
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(symbols(r, "unused-package")).toEqual([
      "example.com/repo/internal/unused",
    ]);
    expect(at(r, "unused-package")[0].confidence).toBe("low");
  });
});

describe("migrations (finding #10)", () => {
  const HCL =
    'env "local" {\n  dev = "docker://postgres/16/dev"\n  migration { dir = "file://db/migrations" }\n}\n';
  const withSum = (migrations: Record<string, string>) => {
    const sum = atlasSum(
      Object.entries(migrations).map(([name, v]) => ({
        name,
        bytes: Buffer.from(v),
      })),
    );
    const files: Record<string, string> = { "atlas.hcl": HCL };
    for (const [name, v] of Object.entries(migrations))
      files[`db/migrations/${name}`] = v;
    files["db/migrations/atlas.sum"] =
      `h1:${sum.sum}\n${sum.entries.map((e) => `${e.name} h1:${e.hash}`).join("\n")}\n`;
    return files;
  };

  test("atlas.sum verification reads oversize and ignored files from disk", () => {
    const root = fixture(
      withSum({
        "20240101000000_init.sql": "CREATE TABLE users (id int);\n",
        "20240201000000_seed.sql": `${PADDING}SELECT 1;\n`,
        "20240301000000_extra.sql": "CREATE TABLE extra (id int);\n",
      }),
    );
    const cfg: Config = {
      ...defaults,
      hygiene: { ignore: ["db/migrations/20240301*"] },
    };
    const r = hygieneScan(root, cfg, { checks: ["migrations"] });
    expect(r.migrations?.directories[0].atlasSum).toBe("verified");
    expect(at(r, "migration-checksum-mismatch")).toHaveLength(0);
    expect(
      r.notEvaluated.some(
        (n) =>
          n.includes("hashed for atlas.sum but not linted") &&
          n.includes("20240201000000_seed.sql"),
      ),
    ).toBe(true);
  });

  test("the atlas:sum ignore directive matches Atlas exactly (no trimming)", () => {
    const names = (text: string) =>
      atlasSum([{ name: "1.sql", bytes: Buffer.from(text) }]).entries.map(
        (e) => e.name,
      );
    expect(names("-- atlas:sum ignore\nSELECT 1;")).toEqual([]);
    expect(names("-- atlas:sum ignore\r\nSELECT 1;")).toEqual([]);
    expect(names("-- atlas:sum ignore \nSELECT 1;")).toEqual(["1.sql"]);
    expect(names("SELECT 1;\n-- atlas:sum ignore\n")).toEqual(["1.sql"]);
  });

  test("unbounded UPDATE is linted and DO-block EXECUTE needs review", () => {
    const root = fixture(
      withSum({
        "20240101000000_init.sql": [
          "CREATE TABLE fresh (id int);",
          "UPDATE fresh SET id = 1;",
          "UPDATE users SET active = true;",
          "UPDATE users SET active = false WHERE id = 1;",
          "DO $$ BEGIN EXECUTE 'DROP TABLE ' || 'legacy'; END $$;",
        ].join("\n"),
      }),
    );
    const r = hygieneScan(root, defaults, { checks: ["migrations"] });
    const dml = at(r, "migration-unbounded-dml");
    expect(dml.map((f) => f.line)).toEqual([3]);
    expect(dml[0].severity).toBe("medium");
    expect(
      r.notEvaluated.some((n) =>
        n.includes("20240101000000_init.sql:5: dynamic SQL"),
      ),
    ).toBe(true);
  });
});

describe("JVM and .NET", () => {
  test("Kotlin string templates use private members (finding #13)", () => {
    const root = fixture({
      "src/main/kotlin/Greeter.kt": [
        "class Greeter {",
        '    private val greeting = "hi"',
        '    private val name = "x"',
        "    private val unusedOne = 1",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: Kotlin string template
        '    fun hello() = "$greeting, ${name}!"',
        "}",
      ].join("\n"),
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(symbols(r, "unused-private-member")).toEqual(["unusedOne"]);
  });

  test("NuGet matching is case-insensitive, mapped, and skips build-only packages (finding #15)", () => {
    const refs = [
      '<PackageReference Include="xunit" Version="2.9.0" />',
      '<PackageReference Include="xunit.runner.visualstudio" Version="2.8.0" />',
      '<PackageReference Include="coverlet.collector" Version="6.0.0" />',
      '<PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.0.0" />',
      '<PackageReference Include="MSTest.TestFramework" Version="3.0.0" />',
      '<PackageReference Include="MSTest.TestAdapter" Version="3.0.0" />',
      '<PackageReference Include="NUnit3TestAdapter" Version="4.0.0" />',
      '<PackageReference Include="Hangfire.Core" Version="1.8.0" />',
      '<PackageReference Include="Swashbuckle.AspNetCore" Version="6.0.0" />',
      '<PackageReference Include="Moq" Version="4.0.0" />',
      '<PackageReference Include="fluentassertions" Version="6.0.0" />',
      '<PackageReference Include="IDisposableAnalyzers" Version="4.0.0" />',
      '<PackageReference Include="Acme.SourceLink.Gitea" Version="1.0.0" />',
      '<PackageReference Include="DotNet.ReproducibleBuilds" Version="1.0.0" PrivateAssets="All" />',
      '<PackageReference Include="Acme.Codegen" Version="1.0.0"><PrivateAssets>runtime; build; analyzers</PrivateAssets></PackageReference>',
      '<PackageReference Include="Truly.Unused" Version="1.0.0" />',
    ];
    const root = fixture({
      "Tests/Tests.csproj": `<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    ${refs.join("\n    ")}\n  </ItemGroup>\n</Project>\n`,
      "Tests/Tests.cs": [
        "using Xunit;",
        "using Microsoft.VisualStudio.TestTools.UnitTesting;",
        "using Hangfire;",
        "using Moq;",
        "using FluentAssertions;",
        "namespace Tests;",
        "public class A { [Fact] public void F() { } }",
      ].join("\n"),
    });
    const r = hygieneScan(root, defaults, deadCode);
    expect(symbols(r, "unused-package-reference")).toEqual(["Truly.Unused"]);
  });
});

describe("finding IDs and plan digest (finding #14)", () => {
  test("repeated identical findings get distinct IDs that survive line shifts", () => {
    const src = "export function f() {\n  debugger;\n  debugger;\n}\n";
    const root = fixture({
      "package.json": pkg({ name: "app", main: "src/index.ts" }),
      "src/index.ts": src,
    });
    const ids = () =>
      at(hygieneScan(root, defaults, { checks: ["debt"] }), "debug-statement")
        .map((f) => f.id)
        .sort();
    const before = ids();
    expect(before).toHaveLength(2);
    expect(new Set(before).size).toBe(2);
    writeFileSync(join(root, "src/index.ts"), `// header\n\n${src}`);
    expect(ids()).toEqual(before);
  });

  test("the digest binds working-tree content of touched files and states truncation", () => {
    const root = fixture({
      "package.json": pkg({ name: "app", main: "src/index.ts" }),
      "src/index.ts": "export const x = 1;\n",
      "src/orphan.ts": "export const orphan = 1;\n",
    });
    const plan = hygienePlan(root, defaults);
    expect(plan.truncated).toBe(false);
    expect(plan.filesCovered).toBeGreaterThan(0);
    const ids = plan.batches.flatMap((b) => b.items.map((i) => i.id));
    expect(ids.length).toBeGreaterThan(0);
    expect(hygienePlan(root, defaults).digest).toBe(plan.digest);
    const orphan = join(root, "src/orphan.ts");
    writeFileSync(orphan, `${readFileSync(orphan, "utf8")}// reviewed\n`);
    const edited = hygienePlan(root, defaults);
    expect(edited.batches.flatMap((b) => b.items.map((i) => i.id))).toEqual(
      ids,
    );
    expect(edited.digest).not.toBe(plan.digest);
  });
});
