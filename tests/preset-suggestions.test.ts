import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { main } from "../src/cli";
import { formatHuman } from "../src/cli/format";
import {
  LARGE_REPO_CODE_FILES,
  type SuggestionFacts,
  suggestPresets,
  unresolvedPresets,
} from "../src/detection/presets";
import { scan } from "../src/detection/scan";
import { skillPresets } from "../src/registry/catalog";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "bs-presets-"));
  dirs.push(root);
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}
const names = (
  facts: SuggestionFacts,
  skills: string[] = [],
  ignore?: string[],
) => suggestPresets(facts, skills, ignore).map((s) => s.preset);
const tested = { readme: true, docsPages: 0, tests: true, codeFiles: 10 };

// --- Detection -------------------------------------------------------------

test("design previews are not scanned as project boundaries", () => {
  const root = fixture({
    "package.json": '{"name":"x"}',
    "design-preview/abc/index.html": "<title>p</title>",
    "custom-previews/abc/index.html": "<title>p</title>",
  });
  const paths = (preview?: string) =>
    scan(root, [], {}, preview).boundaries.map((b) => b.path);
  expect(paths()).not.toContain("design-preview/abc");
  expect(paths()).toContain("custom-previews/abc");
  expect(paths("custom-previews")).not.toContain("custom-previews/abc");
  expect(paths("custom-previews")).toContain("design-preview/abc");
});

test("non-index HTML is a heuristic hint that selects no dependencies", () => {
  const root = fixture({
    "package.json": '{"name":"x"}',
    "pages/about.html": "<title>a</title>",
  });
  const facts = scan(root);
  expect(facts.profiles).not.toContain("html");
  expect(facts.heuristicProfiles).toEqual(["html"]);
  expect(names(facts)).toContain("frontend-design");
  const fd = suggestPresets(facts, []).find(
    (s) => s.preset === "frontend-design",
  );
  expect(fd?.confidence).toBe("consider");
});

test("index.html confirms html, so it is not reported as heuristic", () => {
  const root = fixture({
    "public/index.html": "<title>t</title>",
    "public/about.html": "<title>a</title>",
  });
  const facts = scan(root);
  expect(facts.profiles).toContain("html");
  expect(facts.heuristicProfiles).toEqual([]);
});

test("component files, UI libraries, scoped packages and config files are detected", () => {
  const root = fixture({
    "package.json": JSON.stringify({
      dependencies: {
        "@mui/material": "5",
        "@radix-ui/react-dialog": "1",
        "react-native": "0.76",
        fastify: "5",
        mongoose: "8",
        "next-auth": "5",
        "posthog-js": "1",
        stripe: "17",
        three: "0.170",
      },
      devDependencies: { "@storybook/react": "8", eslint: "9", cypress: "13" },
    }),
    "vite.config.ts": "export default {}",
    "tailwind.config.js": "module.exports = {}",
    "src/App.vue": "<template/>",
    "src/Card.svelte": "<div/>",
    "site/index.astro": "---",
  });
  const p = scan(root).profiles;
  for (const id of [
    "mui",
    "radix",
    "react-native",
    "fastify",
    "mongodb",
    "auth",
    "analytics",
    "payments",
    "creative-code",
    "storybook",
    "eslint",
    "cypress",
    "vite",
    "tailwind",
    "vue",
    "svelte",
    "astro",
  ])
    expect(p).toContain(id);
});

test("backend frameworks are read from Python, Go, Rust, JVM and Dart manifests", () => {
  const root = fixture({
    "api/pyproject.toml":
      '[project]\ndependencies = ["fastapi", "sqlalchemy", "pytest"]\n[tool.ruff]\n',
    "svc/go.mod":
      "module x\nrequire github.com/gin-gonic/gin v1.10.0\nrequire gorm.io/gorm v1\n",
    "rs/Cargo.toml": '[dependencies]\naxum = "0.7"\nsqlx = "0.8"\n',
    "jvm/pom.xml": "<artifactId>spring-boot-starter-web</artifactId>",
    "app/pubspec.yaml": "dependencies:\n  flutter:\n    sdk: flutter\n",
  });
  const p = scan(root).profiles;
  for (const id of [
    "fastapi",
    "sqlalchemy",
    "pytest",
    "ruff",
    "gin",
    "gorm",
    "axum",
    "sqlx",
    "spring",
    "dart",
    "flutter",
  ])
    expect(p).toContain(id);
  // Word boundaries: a package that only contains a name does not match it.
  const near = fixture({ "requirements.txt": "flasker-utils==1\n" });
  expect(scan(near).profiles).not.toContain("flask");
});

test("CI systems, monorepo tools and quality tooling are repository profiles", () => {
  const root = fixture({
    "package.json": '{"name":"root","workspaces":["packages/*"]}',
    ".gitlab-ci.yml": "stages: []",
    "azure-pipelines.yml": "trigger: none",
    Jenkinsfile: "pipeline {}",
    ".circleci/config.yml": "version: 2.1",
    "turbo.json": "{}",
    "biome.json": "{}",
    ".prettierrc": "{}",
    "packages/a/eslint.config.js": "export default []",
  });
  const facts = scan(root);
  for (const id of [
    "gitlab-ci",
    "azure-pipelines",
    "jenkins",
    "circleci",
    "turborepo",
    "monorepo",
    "biome",
    "prettier",
    "eslint",
  ])
    expect(facts.profiles).toContain(id);
  // Repository-level tooling does not invent package boundaries.
  expect(facts.boundaries.map((b) => b.path)).not.toContain(".circleci");
});

test("signals report README, docs pages, tests and code size", () => {
  const bare = fixture({ "src/a.ts": "", "src/b.py": "" });
  expect(scan(bare).signals).toEqual({
    readme: false,
    docsPages: 0,
    tests: false,
    codeFiles: 2,
  });
  const full = fixture({
    "README.md": "# x",
    "docs/a.md": "",
    "docs/guide/b.md": "",
    "src/a.ts": "",
    "src/a.test.ts": "",
  });
  expect(scan(full).signals).toEqual({
    readme: true,
    docsPages: 2,
    tests: true,
    codeFiles: 2,
  });
});

test("personal data in schemas and game engines are detected", () => {
  const root = fixture({
    "prisma/schema.prisma": "model User {\n  email String @unique\n}",
    "ProjectSettings/ProjectVersion.txt": "m_EditorVersion: 6000.0",
  });
  const facts = scan(root);
  expect(facts.heuristicProfiles).toContain("personal-data");
  expect(facts.profiles).toContain("unity");
});

// --- Suggestion rules -------------------------------------------------------

test("every suggested preset exists in the catalog", () => {
  const all = suggestPresets(
    {
      profiles: [
        "html",
        "node",
        "express",
        "docker",
        "godot",
        "spec",
        "monorepo",
        "creative-code",
        "payments",
      ],
      heuristicProfiles: ["personal-data"],
      signals: {
        readme: false,
        docsPages: 9,
        tests: false,
        codeFiles: LARGE_REPO_CODE_FILES,
      },
    },
    [],
  );
  expect(all.length).toBe(14);
  for (const s of all) {
    expect(skillPresets[s.preset]).toBeDefined();
    expect(s.addsSkills.length).toBe(s.missingSkills);
  }
});

test("html plus a runtime suggests the UI presets and fullstack", () => {
  expect(
    names({ profiles: ["html", "node"], signals: tested }, ["backstage-task"]),
  ).toEqual(["frontend-design", "accessibility", "fullstack"]);
});

test("fullstack is only 'consider' when the UI evidence is a file-name hint", () => {
  const conf = (facts: SuggestionFacts) =>
    suggestPresets(facts, []).find((s) => s.preset === "fullstack")?.confidence;
  expect(
    conf({ profiles: ["node"], heuristicProfiles: ["design-tokens"] }),
  ).toBe("consider");
  expect(conf({ profiles: ["node", "react"] })).toBe("recommended");
});

test("a UI alone does not suggest fullstack; a language alone does not suggest backend", () => {
  expect(names({ profiles: ["react"] })).not.toContain("fullstack");
  expect(names({ profiles: ["go"] })).not.toContain("backend");
  expect(names({ profiles: ["go", "gin"] })).toContain("backend");
});

test("infrastructure recommends security-ops, CI alone only suggests considering it", () => {
  const conf = (profiles: string[]) =>
    suggestPresets({ profiles }, []).find((s) => s.preset === "security-ops")
      ?.confidence;
  expect(conf(["docker"])).toBe("recommended");
  expect(conf(["auth"])).toBe("recommended");
  expect(conf(["github-actions"])).toBe("consider");
  expect(conf(["node"])).toBeUndefined();
});

test("privacy and compliance are always 'consider'", () => {
  const out = suggestPresets(
    {
      profiles: ["analytics", "payments"],
      heuristicProfiles: ["personal-data"],
    },
    [],
  );
  for (const p of ["privacy", "compliance"])
    expect(out.find((s) => s.preset === p)?.confidence).toBe("consider");
});

test("repository signals drive readme, docs, hygiene and starter", () => {
  const out = names({
    profiles: ["monorepo"],
    signals: { readme: false, docsPages: 5, tests: false, codeFiles: 3 },
  });
  expect(out).toEqual(["readme", "docs", "hygiene", "starter"]);
  expect(names({ profiles: [], signals: tested })).toEqual([]);
  // An empty repository has no code, so no README or test nudges.
  expect(
    names({
      profiles: [],
      signals: { readme: false, docsPages: 0, tests: false, codeFiles: 0 },
    }),
  ).toEqual([]);
});

test("recommended suggestions come before consider", () => {
  const out = suggestPresets({ profiles: ["github-actions", "html"] }, []);
  const firstConsider = out.findIndex((s) => s.confidence === "consider");
  expect(
    out.slice(firstConsider).every((s) => s.confidence === "consider"),
  ).toBe(true);
  expect(out[0]?.confidence).toBe("recommended");
});

test("a preset goes quiet once its skills are enabled or it is ignored", () => {
  const all = Object.values(skillPresets).flatMap((p) => p.skills);
  expect(
    suggestPresets({ profiles: ["html", "node", "go", "spec", "docker"] }, all),
  ).toEqual([]);
  expect(names({ profiles: ["html"] }, [], ["frontend-design"])).toEqual([
    "accessibility",
  ]);
});

// --- CLI --------------------------------------------------------------------

test("scan reports suggestions in JSON and human output, and they clear after enabling", async () => {
  const root = fixture({
    "package.json": '{"name":"web","scripts":{"start":"x"}}',
    "public/index.html": "<!doctype html><title>t</title>",
    "README.md": "# web",
    "src/app.test.ts": "",
  });
  const out = (await main(["scan", "-p", root])) as {
    suggestedPresets: Array<{ preset: string; addsSkills: string[] }>;
  };
  const list = out.suggestedPresets.map((s) => s.preset);
  expect(list).toEqual(["frontend-design", "accessibility", "fullstack"]);
  const pretty = formatHuman("scan", undefined, out);
  expect(pretty).toContain("Suggested presets");
  expect(pretty).toContain("CONFIDENCE");
  expect(pretty).toContain("suggestions.ignorePresets");

  await main(["init", "-p", root, "--agent", "claude", "--apply"]);
  for (const p of ["frontend-design", "accessibility", "fullstack"])
    await main(["skills", "enable", "--preset", p, "-p", root, "--apply"]);
  const after = (await main(["scan", "-p", root])) as {
    suggestedPresets: unknown[];
  };
  expect(after.suggestedPresets).toEqual([]);
});

test("init --dry-run prints suggestions; --apply does not", async () => {
  const root = fixture({
    "package.json": '{"name":"web"}',
    "public/index.html": "<title>t</title>",
    "README.md": "# web",
    "src/a.test.ts": "",
  });
  const dry = (await main(["init", "-p", root, "--agent", "claude", "-n"])) as {
    suggestedPresets?: Array<{ preset: string }>;
  };
  expect(dry.suggestedPresets?.map((s) => s.preset)).toContain(
    "frontend-design",
  );
  expect(formatHuman("init", undefined, dry)).toContain("Suggested presets");
  const applied = (await main([
    "init",
    "-p",
    root,
    "--agent",
    "claude",
    "--apply",
  ])) as {
    suggestedPresets?: unknown;
  };
  expect(applied.suggestedPresets).toBeUndefined();
});

test("suggestions.ignorePresets in backstage.yaml silences a preset and is schema-valid", async () => {
  const root = fixture({
    "package.json": '{"name":"web"}',
    "public/index.html": "<title>t</title>",
    "README.md": "# web",
    "src/a.test.ts": "",
    "backstage.yaml":
      "version: 1\nagents: [claude]\nsuggestions:\n  ignorePresets: [accessibility]\n",
  });
  const out = (await main(["scan", "-p", root])) as {
    suggestedPresets: Array<{ preset: string }>;
  };
  const list = out.suggestedPresets.map((s) => s.preset);
  expect(list).toContain("frontend-design");
  expect(list).not.toContain("accessibility");
});

// --- Unresolved recommendations are surfaced by route and doctor ------------

const webFixture = () =>
  fixture({
    "package.json": '{"name":"web","scripts":{"start":"x"}}',
    "public/index.html": "<!doctype html><title>t</title>",
    "README.md": "# web",
    "src/app.test.ts": "",
  });
type Unresolved = { preset: string; command: string };

test("route and doctor list recommended presets nobody has resolved", async () => {
  const root = webFixture();
  await main(["init", "-p", root, "--agent", "claude", "--apply"]);
  const routed = (await main([
    "route",
    "build a landing page",
    "-p",
    root,
  ])) as {
    unresolvedPresets?: Unresolved[];
  };
  expect(routed.unresolvedPresets?.map((p) => p.preset)).toEqual([
    "frontend-design",
    "accessibility",
    "fullstack",
  ]);
  expect(routed.unresolvedPresets?.[0]?.command).toContain("--apply");
  const explained = (await main([
    "route",
    "build a landing page",
    "--explain",
    "-p",
    root,
  ])) as { unresolvedPresets?: Unresolved[] };
  expect(explained.unresolvedPresets).toHaveLength(3);
  const doc = (await main(["doctor", "--fix", "-p", root])) as {
    unresolvedPresets: Unresolved[];
    remediation: string[];
  };
  expect(doc.unresolvedPresets).toHaveLength(3);
  expect(doc.remediation).toContain(
    "backstage skills enable --preset frontend-design --apply",
  );
});

test("enabling or ignoring a preset resolves it, and 'consider' hints never count", async () => {
  const root = webFixture();
  await main(["init", "-p", root, "--agent", "claude", "--apply"]);
  await main([
    "skills",
    "enable",
    "--preset",
    "frontend-design",
    "-p",
    root,
    "--apply",
  ]);
  let routed = (await main(["route", "build a landing page", "-p", root])) as {
    unresolvedPresets?: Unresolved[];
  };
  expect(routed.unresolvedPresets?.map((p) => p.preset)).toEqual([
    "accessibility",
    "fullstack",
  ]);
  for (const p of ["accessibility", "fullstack"])
    await main(["skills", "enable", "--preset", p, "-p", root, "--apply"]);
  routed = (await main(["route", "build a landing page", "-p", root])) as {
    unresolvedPresets?: Unresolved[];
  };
  expect(routed.unresolvedPresets).toBeUndefined();

  const ignored = webFixture();
  await main(["init", "-p", ignored, "--agent", "claude", "--apply"]);
  writeFileSync(
    join(ignored, "backstage.yaml"),
    `${(await Bun.file(join(ignored, "backstage.yaml")).text()).trimEnd()}\nsuggestions:\n  ignorePresets: [frontend-design, accessibility, fullstack]\n`,
  );
  const quiet = (await main([
    "route",
    "build a landing page",
    "-p",
    ignored,
  ])) as {
    unresolvedPresets?: Unresolved[];
  };
  expect(quiet.unresolvedPresets).toBeUndefined();
  // 'consider' hints (a repo with no tests) are not unresolved.
  expect(
    unresolvedPresets(
      {
        profiles: [],
        signals: { readme: true, docsPages: 0, tests: false, codeFiles: 3 },
      },
      [],
    ),
  ).toEqual([]);
});
