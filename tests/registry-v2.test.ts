import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import inventory from "../docs/backstage-2/upstream-inventory.json";
import workflows from "../registry/workflows.json";
import { defaults } from "../src/core/config";
import { kit } from "../src/core/io";
import { scan } from "../src/detection/scan";
import { validateEngines } from "../src/orchestration/engines";
import {
  catalog,
  entry,
  profileCatalog,
  selected,
  skillPresets,
} from "../src/registry/catalog";

const NEW_SOURCES = [
  "agent-reach",
  "mirofish",
  "mirofish-local",
  "go-mirofish",
  "emil-skills",
  "strix",
  "godot",
  "jolt-physics",
  "terrain3d",
  "godot-voxel",
  "effekseer",
  "effekseer-godot4",
  "lemo-opuscar",
];
const GAME_PROVIDERS = [
  "godot",
  "jolt-physics",
  "terrain3d",
  "godot-voxel",
  "effekseer",
  "effekseer-godot4",
  "lemo-opuscar",
];
const STAGESHOW = /stage-?show|show-?stage/i;

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "backstage-v2-")));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}
afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

const pinned = new Map(inventory.sources.map((s) => [s.id, s]));

describe("Backstage 2 registry additions", () => {
  test("every new source is pinned to the verified inventory head with license files", () => {
    for (const id of NEW_SOURCES) {
      const s = entry(id);
      const inv = pinned.get(id);
      expect(inv).toBeDefined();
      expect(s.revision).toMatch(/^[0-9a-f]{40}$/);
      expect({ id, revision: s.revision }).toEqual({
        id,
        revision: inv?.head ?? "",
      });
      expect(s.source).toBe(`https://github.com/${inv?.repo}`);
      expect(s.reference).toContain(s.revision);
      expect(s.licenseFiles.length).toBeGreaterThan(0);
      expect(s.licenseFiles).toEqual(inv?.licenseFiles ?? []);
      expect(s.bundlePolicy?.reason?.length ?? 0).toBeGreaterThan(40);
    }
    // Only the self-contained MIT motion skills may be staged.
    expect(
      NEW_SOURCES.filter((id) => entry(id).bundlePolicy?.allowStage),
    ).toEqual(["emil-skills"]);
    expect(entry("lemo-opuscar").license).toBe("NOASSERTION");
    expect(entry("mirofish").license).toBe("AGPL-3.0");
    // The outdated EGM pin is kept until the newer revision is re-verified.
    expect(entry("egm").revision).toBe(pinned.get("egm")?.pinned ?? "");
  });

  test("emil-skills pins exactly the three selected motion skills", () => {
    const emil = entry("emil-skills");
    expect(emil.skills).toEqual([
      { path: "skills/emil-design-eng/SKILL.md", name: "emil-design-eng" },
      {
        path: "skills/improve-animations/SKILL.md",
        name: "improve-animations",
      },
      { path: "skills/review-animations/SKILL.md", name: "review-animations" },
    ]);
    expect(entry("strix").skills).toHaveLength(9);
  });

  test("engine registry resolves every provider and skill", () => {
    const result = validateEngines();
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  test("no source, workflow, preset or skill introduces Stageshow", () => {
    for (const id of NEW_SOURCES)
      expect(JSON.stringify(entry(id))).not.toMatch(STAGESHOW);
    // Existing entries may cite an upstream license file path, nothing else.
    for (const s of catalog)
      expect(
        [s.id, s.name, s.kind, s.purpose, s.bundlePolicy?.reason].join(" "),
      ).not.toMatch(STAGESHOW);
    expect(JSON.stringify(workflows)).not.toMatch(STAGESHOW);
    expect(JSON.stringify(skillPresets)).not.toMatch(STAGESHOW);
    expect(JSON.stringify(profileCatalog)).not.toMatch(STAGESHOW);
    for (const id of readdirSync(join(kit, "skills")))
      for (const file of readdirSync(join(kit, "skills", id)).filter((f) =>
        f.endsWith(".md"),
      ))
        expect(readFileSync(join(kit, "skills", id, file), "utf8")).not.toMatch(
          STAGESHOW,
        );
  });

  test("game and creative-media skills follow the skill contract", () => {
    for (const [id, upstream] of [
      ["backstage-game", "godot"],
      ["backstage-creative-media", "lemo-opuscar"],
    ]) {
      const w = workflows.find((x) => x.id === id) as
        | { upstream?: string; mode?: string }
        | undefined;
      expect(w?.upstream).toBe(upstream);
      expect(w?.mode).toBe("design");
      const text = readFileSync(join(kit, "skills", id, "SKILL.md"), "utf8");
      const meta = Bun.YAML.parse(
        /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "",
      ) as { name: string; description: string };
      expect(meta.name).toBe(id);
      expect(meta.description.length).toBeGreaterThan(80);
      for (const section of [
        "## When to use",
        "## Procedure",
        "## Gates and approvals",
        "## Evidence and exit criteria",
        "## Upstream and local fallback",
      ])
        expect(text).toContain(section);
      expect(text).toContain(`backstage registry inspect ${upstream}`);
      expect(text).toContain("backstage route");
      expect(text).toContain("backstage workflows plan");
    }
    expect(skillPresets.game.skills).toContain("backstage-game");
    expect(skillPresets["creative-media"].skills).toContain(
      "backstage-creative-media",
    );
    for (const id of [
      "backstage-design",
      "backstage-ui-audit",
      "backstage-accessibility",
      "backstage-review",
    ])
      expect(
        readFileSync(join(kit, "skills", id, "SKILL.md"), "utf8"),
      ).toContain("backstage registry inspect emil-skills");
  });

  test("Godot projects get the godot profile; web projects get no game providers", () => {
    const game = fixture({
      "project.godot": "config_version=5\n",
      "scripts/player.gd": "extends CharacterBody3D\n",
    });
    expect(scan(game).profiles).toContain("godot");
    const scriptsOnly = fixture({ "addons/tool/plugin.gd": "extends Node\n" });
    expect(scan(scriptsOnly).profiles).toContain("godot");
    expect(selected(defaults, scan(game).profiles).map((s) => s.id)).toEqual(
      expect.arrayContaining(["godot"]),
    );
    // Plugins stay on demand even for Godot projects.
    for (const id of GAME_PROVIDERS.filter((p) => p !== "godot"))
      expect(
        selected(defaults, scan(game).profiles).map((s) => s.id),
      ).not.toContain(id);

    const web = fixture({
      "package.json": JSON.stringify({
        dependencies: { react: "19.1.1", express: "5.0.0" },
      }),
      "index.html": "<!doctype html>",
    });
    const profiles = scan(web).profiles;
    expect(profiles).not.toContain("godot");
    const ids = selected(defaults, [
      ...profiles,
      "security",
      "performance",
    ]).map((s) => s.id);
    for (const id of [...GAME_PROVIDERS, "strix", "agent-reach", "mirofish"])
      expect(ids).not.toContain(id);
  });
});
