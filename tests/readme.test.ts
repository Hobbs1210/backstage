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
import { desired, portable } from "../src/agents/clients";
import { exposedTools } from "../src/agents/mcp";
import { renderSubagentsForClient } from "../src/agents/subagents";
import { main } from "../src/cli";
import { generateCompletions } from "../src/cli/completions";
import { formatHuman } from "../src/cli/format";
import { type Config, defaults } from "../src/core/config";
import { kit } from "../src/core/io";
import { quality } from "../src/quality/gates";
import {
  escapeBadgeText,
  inspectBadge,
  splitStatic,
  stackBadges,
  staticBadge,
  unescapeBadgeText,
} from "../src/readme/badges";
import {
  detectSpdx,
  parseRepository,
  pickLogo,
  readmeFacts,
} from "../src/readme/facts";
import {
  checkIconUrl,
  ICON_IDS,
  iconUrl,
  stackIcons,
} from "../src/readme/icons";
import { parseReadme } from "../src/readme/markdown";
import {
  readmeBadges,
  readmeIcons,
  readmeNew,
  readmeRules,
  readmeScan,
  readmeSync,
  readmeToc,
} from "../src/readme/report";
import { README_CHECKS, README_RULES } from "../src/readme/rules";
import { catalog, skillPresets } from "../src/registry/catalog";
import { ciInit } from "../src/workflows/ci";
import { workflows } from "../src/workflows/tasks";

const dirs: string[] = [];
function fixture(
  files: Record<string, string>,
  remote = "https://github.com/acme/widget.git",
) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "backstage-readme-")));
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  spawnSync("git", ["init", "-q"], { cwd: p });
  if (remote) spawnSync("git", ["remote", "add", "origin", remote], { cwd: p });
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});
const cfg = (readme: Config["readme"] = {}): Config => ({
  ...defaults,
  readme,
});
const rules = (r: { findings: { rule: string }[] }) =>
  [...new Set(r.findings.map((f) => f.rule))].sort();

const PKG = JSON.stringify({
  name: "@acme/widget",
  version: "2.1.0",
  description: "Widget renders accessible charts from CSV files.",
  license: "MIT",
  bin: { widget: "cli.js" },
  scripts: { build: "tsc", test: "vitest", lint: "biome check" },
  engines: { node: ">=20" },
  devDependencies: { vitest: "^1", typescript: "^5" },
});
const MIT =
  "MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n";
const CI = "name: CI\non:\n  push:\n    branches: [main]\n  pull_request:\n";
const BASE = {
  "package.json": PKG,
  "bun.lock": "{}",
  "cli.js": "#!/usr/bin/env node\n",
  LICENSE: MIT,
  ".github/workflows/ci.yml": CI,
  ".github/workflows/release.yml": "name: Release\non: workflow_dispatch\n",
  "src/index.ts": "export const x = 1;\n",
};

describe("facts", () => {
  test("collects evidence-backed commands, requirements, license, repository, workflows, and packages", () => {
    const root = fixture({
      ...BASE,
      ".env.example":
        "API_KEY=secret-value\nexport DB_URL=postgres://u:p@h/db\n",
      "CONTRIBUTING.md": "# Contributing\n",
    });
    const f = readmeFacts(root, defaults);
    expect(f.name).toBe("@acme/widget");
    expect(f.license).toMatchObject({
      spdx: "MIT",
      file: "LICENSE",
      declared: "MIT",
    });
    expect(f.repository).toMatchObject({
      owner: "acme",
      repo: "widget",
      url: "https://github.com/acme/widget",
    });
    const install = f.commands.find((c) => c.kind === "install");
    expect(install).toMatchObject({
      command: "bun install",
      evidence: "bun.lock",
    });
    expect(f.commands.find((c) => c.kind === "test")).toMatchObject({
      command: "bun run test",
      evidence: "package.json#scripts.test",
    });
    expect(f.requirements.find((r) => r.tool === "Node.js")).toMatchObject({
      version: ">=20",
      evidence: "package.json#engines.node",
    });
    expect(f.bins.map((b) => b.name)).toEqual(["widget"]);
    expect(f.packages).toEqual([
      { registry: "npm", name: "@acme/widget", evidence: "package.json#name" },
    ]);
    expect(
      f.workflows.find((w) => w.file.endsWith("ci.yml"))?.defaultBranch,
    ).toBe(true);
    expect(
      f.workflows.find((w) => w.file.endsWith("release.yml"))?.defaultBranch,
    ).toBe(false);
    expect(f.community.contributing).toBe("CONTRIBUTING.md");
    // Environment templates contribute names only, never values.
    expect(f.env.map((e) => e.name)).toEqual(["API_KEY", "DB_URL"]);
    expect(JSON.stringify(f)).not.toContain("secret-value");
    expect(JSON.stringify(f)).not.toContain("u:p@");
    expect(f.stack).toEqual(
      expect.arrayContaining(["typescript", "vitest", "bun", "githubactions"]),
    );
  });

  test("detects other ecosystems, declared workspaces, and strips credentials from remotes", () => {
    const py = fixture(
      {
        "pyproject.toml":
          '[project]\nname = "pkg-x"\nrequires-python = ">=3.11"\ndependencies = ["fastapi"]\n[project.scripts]\npkgx = "pkg_x:main"\n[dependency-groups]\ndev = ["pytest", "ruff"]\n',
        "uv.lock": "",
      },
      "https://user:ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/acme/py.git",
    );
    const f = readmeFacts(py, defaults);
    expect(f.commands.map((c) => c.command)).toEqual(
      expect.arrayContaining([
        "uv sync",
        "uv run pytest",
        "uv run ruff check .",
      ]),
    );
    expect(f.requirements.find((r) => r.tool === "Python")?.version).toBe(
      ">=3.11",
    );
    expect(f.repository?.url).toBe("https://github.com/acme/py");
    expect(JSON.stringify(f)).not.toContain("ghp_");
    expect(f.stack).toContain("fastapi");

    const go = fixture({
      "go.mod": "module github.com/acme/tool\n\ngo 1.22\n",
      "cmd/tool/main.go": "package main\nfunc main() {}\n",
      "x_test.go": "package x\n",
    });
    const g = readmeFacts(go, defaults);
    expect(g.commands.map((c) => c.command)).toEqual(
      expect.arrayContaining([
        "go build ./...",
        "go test ./...",
        "go run ./cmd/tool",
        "go install github.com/acme/tool/cmd/tool@latest",
      ]),
    );

    const mono = fixture({
      "package.json": JSON.stringify({
        name: "root",
        private: true,
        workspaces: ["packages/*"],
      }),
      "packages/a/package.json": JSON.stringify({ name: "@acme/a" }),
      "packages/a/README.md": "# a\n",
      "packages/b/package.json": JSON.stringify({ name: "@acme/b" }),
      "tools/vendored/package.json": JSON.stringify({ name: "vendored" }),
    });
    const m = readmeFacts(mono, defaults);
    expect(m.workspaces.map((w) => [w.name, w.readme])).toEqual([
      ["@acme/a", "packages/a/README.md"],
      ["@acme/b", null],
    ]);
    expect(m.packages).toEqual([]);

    expect(
      detectSpdx(
        "Apache License\n                           Version 2.0, January 2004",
      ),
    ).toBe("Apache-2.0");
    expect(detectSpdx("Some custom terms")).toBe(null);
    expect(detectSpdx("Apache License, Version 2.0")).toBe("Apache-2.0");
    expect(
      detectSpdx("GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007"),
    ).toBe("GPL-3.0");
    expect(
      detectSpdx(
        "Redistribution and use in source and binary forms ... Neither the name",
      ),
    ).toBe("BSD-3-Clause");
    expect(parseRepository("git@github.com:Acme/Thing.git", "x")).toMatchObject(
      { owner: "Acme", repo: "Thing" },
    );
    expect(parseRepository("github:acme/thing", "x")?.url).toBe(
      "https://github.com/acme/thing",
    );
  });
});

describe("badges and icons", () => {
  test("static badge escaping round-trips and the validator catches malformed, retired, and unsafe badges", () => {
    expect(escapeBadgeText("node >=18_x-y")).toBe("node%20%3E%3D18__x--y");
    expect(escapeBadgeText("node >=18")).toBe("node_%3E%3D18");
    expect(unescapeBadgeText(escapeBadgeText("node >=18_x-y"))).toBe(
      "node >=18_x-y",
    );
    expect(splitStatic("build--tool-passing-green")).toEqual([
      "build--tool",
      "passing",
      "green",
    ]);
    expect(
      staticBadge({ label: "license", message: "Apache-2.0", color: "blue" }),
    ).toBe("https://img.shields.io/badge/license-Apache--2.0-blue");
    expect(() => staticBadge({ message: "x", color: "notacolor" })).toThrow(
      "Unknown badge color",
    );
    const codes = (u: string) =>
      inspectBadge(u)?.problems.map((p) => p.code) ?? [];
    expect(
      codes("https://img.shields.io/badge/node-v>=18-green-blue"),
    ).toContain("unescaped-dash");
    expect(
      codes("https://img.shields.io/badge/build-passing-notacolor"),
    ).toContain("color");
    expect(
      codes("https://img.shields.io/badge/a-b-blue?style=fancy"),
    ).toContain("style");
    expect(
      codes("https://img.shields.io/github/workflow/status/acme/widget/CI"),
    ).toContain("retired");
    expect(
      codes("https://img.shields.io/github/release/acme/widget"),
    ).toContain("legacy");
    expect(
      codes("https://img.shields.io/codecov/c/github/acme/widget?token=abc123"),
    ).toContain("token");
    expect(
      codes("https://img.shields.io/github/stars/your-username/your-repo"),
    ).toContain("placeholder");
    expect(codes("http://img.shields.io/badge/a-b-blue")).toContain("insecure");
    expect(
      codes("https://img.shields.io/badge/a-b-blue?link=https://x.dev"),
    ).toContain("link-param");
    expect(codes("https://travis-ci.org/acme/widget.svg")).toContain("retired");
    expect(
      inspectBadge(
        "https://img.shields.io/github/actions/workflow/status/acme/widget/ci.yml",
      ),
    ).toMatchObject({
      kind: "ci",
      owner: "acme",
      repo: "widget",
      workflow: "ci.yml",
    });
    expect(
      inspectBadge("https://img.shields.io/npm/v/%40acme/widget")?.registry,
    ).toEqual({ name: "npm", package: "@acme/widget" });
    expect(
      inspectBadge("https://img.shields.io/badge/license-MIT-blue")?.kind,
    ).toBe("license");
    expect(inspectBadge("https://komarev.com/ghpvc/?username=x")?.kind).toBe(
      "vanity",
    );
    expect(inspectBadge("https://example.com/logo.png")).toBeNull();
    const stack = stackBadges(["typescript", "cpp", "nope"]);
    expect(stack.missing).toEqual(["nope"]);
    expect(stack.badges[1].markdown).toContain("![C++]");
  });

  test("icon rows validate IDs, aliases, duplicates, theme, and perline", () => {
    expect(ICON_IDS).toHaveLength(239);
    const c = checkIconUrl(
      "https://skillicons.dev/icons?i=ts,reakt,typescript&theme=blue&perline=0",
    );
    expect(c.unknown).toEqual([{ id: "reakt", suggestion: "react" }]);
    expect(c.aliases).toEqual([{ alias: "ts", id: "typescript" }]);
    expect(c.duplicates).toEqual(["typescript"]);
    expect(c.problems.join(" ")).toContain("theme");
    expect(c.problems.join(" ")).toContain("perline");
    expect(iconUrl(["ts", "go"], { perline: 2 })).toBe(
      "https://skillicons.dev/icons?i=typescript,golang&perline=2",
    );
    expect(() => iconUrl(["nope"])).toThrow("Unknown icon ID");
    expect(stackIcons(["csharp", "vue", "fastapi"]).ids).toEqual([
      "cs",
      "vuejs",
      "fastapi",
    ]);
  });
});

describe("logo detection", () => {
  test("finds logo tokens anywhere in the file name and pairs the dark variant by stem", () => {
    const r = pickLogo([
      "docs/assets/brand/backstage-lockup-light.svg",
      "docs/assets/backstage-hero-dark.svg",
      "docs/assets/backstage-hero-light.svg",
      "docs/screenshots/review-1280.png",
    ]);
    expect(r.logo).toBe("docs/assets/backstage-hero-light.svg");
    expect(r.logoDark).toBe("docs/assets/backstage-hero-dark.svg");
    expect(pickLogo(["assets/logo.png", "assets/icon.png"]).logo).toBe(
      "assets/logo.png",
    );
    expect(pickLogo(["img/biologist.png", "img/catalog.png"]).logo).toBeNull();
  });
});

describe("markdown parsing", () => {
  test("ignores code and comments, reads linked and HTML images, and slugs headings like GitHub", () => {
    const doc = parseReadme(
      '# Title\n\n[![CI](https://img.shields.io/a.svg)](https://ci)\n<a href="x"><img src="y.png" alt="Y"></a>\n\n```md\n# not a heading\n![nope](z.png)\n```\n<!-- ![hidden](h.png) -->\n\nSetext\n------\n\n## Skills & Presets\n## Skills & Presets\n',
    );
    expect(doc.headings.map((h) => [h.level, h.slug])).toEqual([
      [1, "title"],
      [2, "setext"],
      [2, "skills--presets"],
      [2, "skills--presets-1"],
    ]);
    expect(doc.images.map((i) => [i.src, i.href ?? null])).toEqual([
      ["https://img.shields.io/a.svg", "https://ci"],
      ["y.png", "x"],
    ]);
    expect(doc.code).toHaveLength(1);
    expect(doc.code[0].lang).toBe("md");
  });
});

const BAD = `## Widget

[![CI](https://img.shields.io/github/workflow/status/acme/widget/CI)](https://github.com/acme/widget/actions)
[![](https://img.shields.io/github/actions/workflow/status/other/thing/ci.yml)](https://x.dev)
[![npm](https://img.shields.io/npm/v/left-pad)](https://www.npmjs.com/package/left-pad)
![rel](https://img.shields.io/github/actions/workflow/status/acme/widget/release.yml)
![missing](https://img.shields.io/github/actions/workflow/status/acme/widget/nope.yml)
![visitors](https://komarev.com/ghpvc/?username=acme)
<img src="https://skillicons.dev/icons?i=ts,reakt" alt="Stack">

Simply the best, blazingly fast widget. TODO write more.

#### Install

\`\`\`
npm install
npm run start
make deploy
git clone https://github.com/someone/else.git
\`\`\`

Requires Node.js 18+. See \`src/missing.ts\`, [here](docs/nope.md), and [anchor](#nothing).

![screenshot.png](img/shot.png)

## License

Licensed under GPL-3.0.

## Empty

`;

describe("scan", () => {
  test("reports structure, accuracy, badge, media, link, and content findings with locations", () => {
    const root = fixture({
      ...BASE,
      "README.md": BAD,
      ".env.example": "API_KEY=\n",
      "CONTRIBUTING.md": "# c\n",
    });
    const r = readmeScan(root, defaults);
    expect(r.status).toBe("fail");
    expect(rules(r)).toEqual(
      expect.arrayContaining([
        "readme/no-title",
        "readme/no-description",
        "readme/heading-skip",
        "readme/empty-section",
        "readme/unknown-script",
        "readme/unknown-make-target",
        "readme/wrong-package-manager",
        "readme/clone-url-mismatch",
        "readme/license-mismatch",
        "readme/runtime-mismatch",
        "readme/missing-path",
        "readme/env-undocumented",
        "readme/badge-retired",
        "readme/badge-wrong-repo",
        "readme/badge-missing-workflow",
        "readme/badge-workflow-not-default",
        "readme/badge-wrong-package",
        "readme/badge-no-alt",
        "readme/badge-noise",
        "readme/icon-unknown",
        "readme/image-missing",
        "readme/image-weak-alt",
        "readme/broken-link",
        "readme/broken-anchor",
        "readme/weak-link-text",
        "readme/placeholder-text",
        "readme/code-no-lang",
        "readme/filler-words",
        "readme/marketing-claims",
        "readme/missing-contributing-link",
      ]),
    );
    const script = r.findings.find((f) => f.rule === "readme/unknown-script");
    expect(script).toMatchObject({ path: "README.md", line: 17 });
    expect(r.files[0].grade).toBe("F");
    expect(r.files[0].elements.install).toBe(true);
    expect(formatHuman("readme", "scan", r)).toContain("README scan:");
    // Check selection narrows the report.
    const badgesOnly = readmeScan(root, defaults, { checks: ["badges"] });
    expect(badgesOnly.findings.every((f) => f.check === "badges")).toBe(true);
    expect(() => readmeScan(root, defaults, { checks: ["bogus"] })).toThrow(
      "Unknown README check",
    );
  });

  test("a README generated from facts passes, missing READMEs are reported, and suppressions apply", () => {
    const root = fixture({ ...BASE });
    const missing = readmeScan(root, defaults);
    expect(rules(missing)).toContain("readme/missing");
    const plan = readmeNew(root, defaults, { style: "full" });
    expect(plan.applied).toBe(false);
    expect(plan.content).toContain("<!-- backstage:readme:install -->");
    expect(plan.content).toContain("bun install");
    expect(plan.content).toContain("widget --help");
    expect(plan.evidence.some((e) => e.source === "bun.lock")).toBe(true);
    expect(existsSync(join(root, "README.md"))).toBe(false);
    readmeNew(root, defaults, { apply: true });
    expect(() => readmeNew(root, defaults, { apply: true })).toThrow(
      "already exists",
    );
    expect(readmeNew(root, defaults).blocked).toContain(
      "README.md already exists",
    );
    const clean = readmeScan(root, defaults);
    expect(
      clean.summary.critical + clean.summary.high + clean.summary.medium,
    ).toBe(0);
    expect(clean.status).not.toBe("fail");

    writeFileSync(
      join(root, "README.md"),
      `${readFileSync(join(root, "README.md"), "utf8")}\nTODO finish.\n`,
    );
    const before = readmeScan(root, defaults);
    expect(rules(before)).toContain("readme/placeholder-text");
    const sup = readmeScan(
      root,
      cfg({
        suppressions: [
          {
            rule: "readme/placeholder-text",
            reason: "tracked in issue 12",
            expires: "2999-01-01",
          },
        ],
      }),
    );
    expect(rules(sup)).not.toContain("readme/placeholder-text");
    expect(sup.suppressed).toBeGreaterThan(0);
  });

  test("audits workspace READMEs, profile READMEs, and changed-manifest drift", () => {
    const mono = fixture({
      "package.json": JSON.stringify({
        name: "root",
        private: true,
        workspaces: ["packages/*"],
      }),
      "README.md":
        "# Root\n\nA monorepo of chart tools for teams.\n\n## Usage\n\n```sh\necho hi\n```\n",
      LICENSE: MIT,
      "packages/a/package.json": JSON.stringify({
        name: "@acme/a",
        scripts: { test: "x" },
      }),
      "packages/a/README.md":
        "# a\n\nPackage a draws charts.\n\n```sh\nnpm run nope\n```\n",
      "packages/b/package.json": JSON.stringify({ name: "@acme/b" }),
      "packages/c/package.json": JSON.stringify({ name: "@acme/c" }),
    });
    const m = readmeScan(mono, defaults);
    expect(m.files.map((f) => f.path)).toEqual([
      "README.md",
      "packages/a/README.md",
    ]);
    expect(
      m.findings
        .filter((f) => f.rule === "readme/workspace-missing-readme")
        .map((f) => f.path),
    ).toEqual(["packages/b", "packages/c"]);
    expect(rules(m)).toContain("readme/monorepo-no-index");
    expect(
      m.findings.find((f) => f.rule === "readme/unknown-script")?.path,
    ).toBe("packages/a/README.md");

    const profile = fixture(
      {
        "README.md":
          "# Hi, I'm Octo\n\nI build developer tools.\n\n![visitors](https://komarev.com/ghpvc/?username=octo)\n",
      },
      "https://github.com/octo/octo.git",
    );
    const p = readmeScan(profile, defaults);
    expect(p.files[0].profile).toBe(true);
    expect(rules(p)).not.toContain("readme/badge-noise");
    expect(rules(p)).not.toContain("readme/no-license-file");

    const drift = fixture({
      ...BASE,
      "README.md":
        "# w\n\nWidget renders charts for teams.\n\n```sh\nbun run lint\n```\n",
    });
    spawnSync("git", ["add", "-A"], { cwd: drift });
    spawnSync(
      "git",
      [
        "-c",
        "user.email=t@example.com",
        "-c",
        "user.name=t",
        "commit",
        "-qm",
        "init",
      ],
      { cwd: drift },
    );
    expect(readmeScan(drift, defaults, { changed: true }).files).toHaveLength(
      0,
    );
    writeFileSync(
      join(drift, "package.json"),
      PKG.replace(',"lint":"biome check"', ""),
    );
    const changed = readmeScan(drift, defaults, { changed: true });
    expect(changed.files.map((f) => f.path)).toEqual(["README.md"]);
    expect(rules(changed)).toContain("readme/unknown-script");
  });

  test("rules catalog is complete and every check has rules", () => {
    const ids = README_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of README_RULES) {
      expect(r.id).toMatch(/^readme\/[a-z0-9][a-z0-9-]{1,63}$/);
      expect(r.remediation.length).toBeGreaterThan(8);
    }
    for (const c of README_CHECKS)
      expect(README_RULES.some((r) => r.check === c)).toBe(true);
    expect(readmeRules("badges").rules.every((r) => r.check === "badges")).toBe(
      true,
    );
    expect(() => readmeRules("bogus")).toThrow("Unknown README check");
  });
});

describe("sync, toc, badges, icons", () => {
  test("sync previews managed blocks, binds the digest to content, and leaves prose untouched", () => {
    const root = fixture({ ...BASE });
    readmeNew(root, defaults, { style: "full", apply: true });
    const path = join(root, "README.md");
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace(
        "Widget renders",
        "Hand-written: Widget renders",
      ),
    );
    expect(readmeSync(root, defaults).pending).toBe(0);
    writeFileSync(
      join(root, "package.json"),
      PKG.replace(
        '"lint":"biome check"',
        '"lint":"biome check","typecheck":"tsc --noEmit"',
      ),
    );
    const preview = readmeSync(root, defaults);
    expect(preview.pending).toBe(1);
    expect(preview.blocks.find((b) => b.block === "development")?.status).toBe(
      "update",
    );
    expect(preview.preview).toContain("bun run typecheck");
    expect(readFileSync(path, "utf8")).not.toContain("bun run typecheck");
    expect(() =>
      readmeSync(root, defaults, { apply: true, approve: "wrong" }),
    ).toThrow("Approval digest mismatch");
    const done = readmeSync(root, defaults, {
      apply: true,
      approve: preview.approval as string,
    });
    expect(done.applied).toBe(true);
    const text = readFileSync(path, "utf8");
    expect(text).toContain("bun run typecheck");
    expect(text).toContain("Hand-written: Widget renders");
    expect(readmeSync(root, defaults).pending).toBe(0);
    // Unknown and unclosed blocks are reported and never rewritten.
    writeFileSync(
      path,
      `${text}\n<!-- backstage:readme:custom -->\nmine\n<!-- /backstage:readme:custom -->\n<!-- backstage:readme:badges -->\n`,
    );
    const odd = readmeSync(root, defaults);
    expect(odd.blocks.map((b) => b.status)).toEqual(
      expect.arrayContaining(["unknown", "unclosed"]),
    );
    expect(rules(readmeScan(root, defaults))).toContain(
      "readme/managed-block-unclosed",
    );
  });

  test("toc, badge suggestions, and icon rows come from the README and facts", () => {
    const root = fixture({
      ...BASE,
      "README.md": "# W\n\n## Install\n\n### From source\n\n## Usage\n",
    });
    expect(readmeToc(root, defaults).markdown).toBe(
      "- [Install](#install)\n  - [From source](#from-source)\n- [Usage](#usage)",
    );
    const b = readmeBadges(root, defaults, { style: "flat-square" });
    expect(b.suggested.map((x) => x.kind)).toEqual([
      "ci",
      "version",
      "license",
      "runtime",
    ]);
    expect(b.suggested[0].image).toContain(
      "/github/actions/workflow/status/acme/widget/ci.yml?style=flat-square",
    );
    expect(b.suggested.find((x) => x.kind === "version")?.confidence).toBe(
      "medium",
    );
    expect(() => readmeBadges(root, defaults, { style: "bogus" })).toThrow(
      "Unknown badge style",
    );
    const i = readmeIcons(root, defaults, { theme: "light" });
    expect(i.url).toContain("theme=light");
    expect(i.icons).toEqual(expect.arrayContaining(["typescript", "bun"]));
  });
});

describe("integration", () => {
  test("workflows, skills, presets, registry, gate, CI, MCP, sub-agent, completions, and AGENTS.md line", async () => {
    const family = workflows.filter((w) => w.group === "readme");
    expect(family.map((w) => w.id).sort()).toEqual([
      "backstage-readme",
      "backstage-readme-audit",
      "backstage-readme-badges",
      "backstage-readme-community",
      "backstage-readme-create",
      "backstage-readme-modernize",
      "backstage-readme-monorepo",
      "backstage-readme-profile",
      "backstage-readme-sync",
      "backstage-readme-visuals",
    ]);
    const skills = portable();
    for (const w of family) {
      expect(skills).toContain(w.id);
      expect((w as { upstream?: string }).upstream).toBeUndefined();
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
      expect(text).toContain("Built-in");
      expect(text).toContain("backstage readme");
      expect(text).not.toContain("backstage registry inspect");
    }
    // Fully owned: no registry entry backs the README family.
    expect(catalog.some((s) => /readme|shields|skill-?icons/i.test(s.id))).toBe(
      false,
    );
    expect(skillPresets.readme.skills).toEqual(
      expect.arrayContaining(family.map((w) => w.id)),
    );
    expect(skillPresets.docs.skills).toContain("backstage-readme");
    expect(skillPresets.fullstack.skills).toContain("backstage-readme");
    for (const router of [
      "backstage-task",
      "backstage-review",
      "backstage-release",
      "backstage-document",
    ])
      expect(
        readFileSync(join(kit, "skills", router, "SKILL.md"), "utf8"),
      ).toContain("readme");

    const root = fixture({ ...BASE, "README.md": "# w\n\nTODO\n" });
    const gated = quality(root, cfg({ gate: true }), "run") as {
      gates: { id: string; status: string }[];
    };
    expect(gated.gates.find((g) => g.id === "readme")?.status).toBe("fail");
    const ungated = quality(root, defaults, "run") as {
      gates: { id: string }[];
    };
    expect(ungated.gates.some((g) => g.id === "readme")).toBe(false);
    const ciPath = join(root, ".github/workflows/backstage-verify.yml");
    ciInit(root, true, { ref: "a".repeat(40) });
    expect(readFileSync(ciPath, "utf8")).not.toContain("readme scan");
    rmSync(ciPath);
    ciInit(root, true, { ref: "a".repeat(40), readmeGate: true });
    expect(readFileSync(ciPath, "utf8")).toContain("readme scan --json");

    const tool = exposedTools(false).find((t) => t.name === "readme_audit");
    expect(tool?.annotations.readOnlyHint).toBe(true);
    expect(renderSubagentsForClient("claude").map((f) => f.path)).toContain(
      ".claude/agents/backstage-readme-reviewer.md",
    );
    expect(
      generateCompletions("bash", {
        skills: [],
        profiles: [],
        registry: [],
        frameworks: [],
      }),
    ).toContain("readme) COMPREPLY");
    expect(String(await main(["--help"]))).toContain(
      "backstage readme scan|facts",
    );
    expect(String(await main(["help", "readme"]))).toContain("shields.io");
    const body = String(
      (
        desired(root, { ...defaults, readme: {} })["AGENTS.md"] as {
          value: string;
        }
      ).value,
    );
    expect(body).toContain("backstage readme scan");
    expect(
      String((desired(root, defaults)["AGENTS.md"] as { value: string }).value),
    ).not.toContain("backstage readme");
  });

  test("CLI runs end to end and config validation knows README rules", async () => {
    const root = fixture({ ...BASE });
    const plan = (await main([
      "readme",
      "new",
      "-p",
      root,
      "--template",
      "minimal",
    ])) as { applied: boolean; content: string };
    expect(plan.applied).toBe(false);
    expect(plan.content).toContain("## Usage");
    await main(["readme", "new", "-p", root, "--apply"]);
    const scanResult = (await main([
      "readme",
      "scan",
      "-p",
      root,
      "--check",
      "structure",
    ])) as { checks: string[] };
    expect(scanResult.checks).toEqual(["structure"]);
    await expect(
      main(["readme", "scan", "-p", root, "--approve", "x"]),
    ).rejects.toThrow("not supported");
    const facts = (await main(["readme", "facts", "-p", root])) as {
      name: string;
    };
    expect(facts.name).toBe("@acme/widget");
    const icons = (await main([
      "readme",
      "icons",
      "-p",
      root,
      "--perline",
      "3",
    ])) as { url: string };
    expect(icons.url).toContain("perline=3");
    writeFileSync(
      join(root, "backstage.yaml"),
      "version: 1\nreadme:\n  gate: true\n  suppressions:\n    - rule: readme/not-a-rule\n      reason: testing unknown rules\n      expires: 2999-01-01\n",
    );
    const v = (await main(["config", "validate", "-p", root])) as {
      errors: string[];
    };
    expect(v.errors).toContain(
      "Unknown README suppression rule: readme/not-a-rule",
    );
    writeFileSync(
      join(root, "backstage.yaml"),
      "version: 1\nreadme:\n  maxBadges: 0\n",
    );
    await expect(main(["readme", "scan", "-p", root])).rejects.toThrow(
      "Invalid",
    );
  });
});

describe("independent review regressions", () => {
  test("malformed percent escapes never crash the scan", () => {
    const root = fixture({
      ...BASE,
      "README.md":
        "# W\n\nWidget renders charts for teams.\n\n- [A](#a)\n- [B](#b)\n- [Coverage](#100%-coverage)\n\n![coverage](https://img.shields.io/badge/coverage-95%-brightgreen)\n\n## A\n\n## B\n",
    });
    const r = readmeScan(root, defaults);
    expect(r.files).toHaveLength(1);
    expect(readmeBadges(root, defaults).existing.length).toBe(1);
  });

  test("sync touches only standalone block bodies and keeps every line ending", () => {
    const root = fixture({ ...BASE });
    readmeNew(root, defaults, { apply: true });
    const path = join(root, "README.md");
    const body = readFileSync(path, "utf8")
      .split("\n")
      .join("\r\n")
      .replace(
        "<!-- /backstage:readme:license -->",
        "<!-- /backstage:readme:license -->\nLF line\rlone CR line",
      );
    const prose =
      "Keep `<!-- backstage:readme:license -->` here.\nmiddle prose\nand `<!-- /backstage:readme:license -->` there.\n<!-- backstage:readme:license -->inline<!-- /backstage:readme:license -->\n";
    const nested =
      "<!-- backstage:readme:usage -->\n<!-- backstage:readme:license -->\nold\n<!-- /backstage:readme:license -->\n<!-- /backstage:readme:usage -->\nafter nested\n";
    writeFileSync(path, `${body}\n${prose}${nested}`);
    writeFileSync(
      join(root, "package.json"),
      PKG.replace(
        '"lint":"biome check"',
        '"lint":"biome check","typecheck":"tsc"',
      ),
    );
    const before = readFileSync(path, "utf8");
    const preview = readmeSync(root, defaults);
    expect(preview.blocks.find((b) => b.status === "nested")?.block).toBe(
      "license",
    );
    readmeSync(root, defaults, {
      apply: true,
      approve: preview.approval as string,
    });
    const after = readFileSync(path, "utf8");
    expect(after).toContain("bun run typecheck");
    // Everything outside the development block and the nested outer usage
    // block (an outer block, so its body may change) is byte-identical.
    const outside = (t: string) => {
      const a = t.lastIndexOf("<!-- backstage:readme:usage -->");
      const b = t.lastIndexOf("<!-- /backstage:readme:usage -->");
      return (t.slice(0, a) + t.slice(b)).replace(
        /<!-- backstage:readme:development -->[\s\S]*?<!-- \/backstage:readme:development -->/,
        "",
      );
    };
    expect(outside(after)).toBe(outside(before));
    expect(after).toContain("LF line\rlone CR line");
    expect(after).toContain(prose);
    expect(after).toContain("after nested\n");
  });

  test("license detection reads titles, not license names cited in the body", () => {
    expect(
      detectSpdx(
        "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n... 13. Use with the GNU Affero General Public License.",
      ),
    ).toBe("GPL-3.0");
    expect(
      detectSpdx(
        "GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991\n... use the GNU Lesser General Public License instead",
      ),
    ).toBe("GPL-2.0");
    expect(
      detectSpdx(
        "Mozilla Public License Version 2.0\n... GNU General Public License, Version 2.0, the GNU Lesser General Public License, Version 2.1, the GNU Affero General Public License",
      ),
    ).toBe("MPL-2.0");
    expect(
      detectSpdx(
        "Eclipse Public License - v 2.0\n... GNU General Public License, Version 2.0",
      ),
    ).toBe("EPL-2.0");
  });

  test("ordinary READMEs do not trigger high-severity false positives", () => {
    const root = fixture({
      ...BASE,
      Makefile: "all build: deps\n\techo\ndeps:\n\techo\n",
      justfile:
        'set shell := ["bash", "-c"]\nbuild target=\'release\':\n  echo {{target}}\n',
      "docs/Makefile": "html:\n\techo\n",
      "index.ts": "console.log(1)\n",
      "README.md": `---
title: Widget
---

# Widget

[![Contributors](https://img.shields.io/github/all-contributors/acme/widget)](https://github.com/acme/widget)
[![Checks](https://img.shields.io/github/checks-status/acme/widget/main)](https://github.com/acme/widget)
![Status](https://img.shields.io/badge/status-stable-blueviolet)

Widget renders accessible charts from CSV files.

    bun install

- a list item that wraps
  onto a second line
---

## _Optional_ settings

See [settings](#optional-settings).

\`\`\`sh
bun install
bun run index.ts
just --list
just build
make build
cd docs && make html
export API_TOKEN=<your-api-token>
\`\`\`
`,
    });
    const r = readmeScan(root, defaults);
    const high = r.findings
      .filter((f) => ["critical", "high"].includes(f.severity))
      .map((f) => `${f.rule}: ${f.message}`);
    expect(high).toEqual([]);
    expect(rules(r)).not.toContain("readme/empty-section");
    expect(rules(r)).not.toContain("readme/no-title");
    const doc = parseReadme(readFileSync(join(root, "README.md"), "utf8"));
    expect(doc.headings.map((h) => h.slug)).toEqual([
      "widget",
      "optional-settings",
    ]);
  });

  test("workspace links, repository paths, homepage credentials, and badge escaping", () => {
    const mono = fixture({
      "package.json": JSON.stringify({
        name: "root",
        private: true,
        workspaces: ["packages/*"],
      }),
      LICENSE: MIT,
      "packages/a/package.json": JSON.stringify({
        name: "@acme/a",
        license: "MIT",
        homepage: "https://bob:hunter2@docs.acme.dev/a",
        repository: "https://github.com/acme/mono/tree/main/packages/a",
      }),
      "packages/a/LICENSE": MIT,
      "packages/a/CONTRIBUTING.md": "# c\n",
    });
    const f = readmeFacts(mono, defaults, "packages/a");
    expect(f.community.contributing).toBe("packages/a/CONTRIBUTING.md");
    expect(f.repository).toMatchObject({ owner: "acme", repo: "mono" });
    expect(f.homepage).toBe("https://docs.acme.dev/a");
    const draft = readmeNew(mono, defaults, {
      workspace: "packages/a",
    }).content;
    expect(draft).toContain("(LICENSE)");
    expect(draft).toContain("(CONTRIBUTING.md)");
    expect(draft).not.toContain("hunter2");
    expect(draft).not.toContain("packages/a/LICENSE");

    for (const [label, message] of [
      ["% __--", "x"],
      ["a", "-b"],
      ["?.&'", "--="],
      ["node", ">=18 <21"],
    ]) {
      const url = staticBadge({ label, message, color: "blue" });
      const info = inspectBadge(url);
      expect(info?.problems).toEqual([]);
      expect(info?.staticParts).toMatchObject({ label, message });
    }
    expect(splitStatic("a-b-c-d")).toBeNull();
    // Long pathological lines stay fast.
    const t0 = performance.now();
    parseReadme(`#${" ".repeat(80000)}x\n${"[".repeat(40000)}\n`);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
