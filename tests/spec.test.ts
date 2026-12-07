import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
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
import { scan } from "../src/detection/scan";
import { quality } from "../src/quality/gates";
import {
  catalog,
  profileCatalog,
  selected,
  skillPresets,
} from "../src/registry/catalog";
import {
  maskFences,
  parseDelta,
  parseSpec,
  parseTasks,
} from "../src/spec/parse";
import {
  mergeDelta,
  specArchive,
  specInit,
  specNew,
  specRecover,
  specRules,
  specScan,
  specStatus,
} from "../src/spec/report";
import { SPEC_CHECKS, SPEC_RULES } from "../src/spec/rules";
import { workflows } from "../src/workflows/tasks";

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "backstage-spec-")));
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  spawnSync("git", ["init", "-q"], { cwd: p });
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});
const cfg = (spec: Config["spec"] = {}): Config => ({ ...defaults, spec });
const rules = (r: { findings: { rule: string }[] }) =>
  [...new Set(r.findings.map((f) => f.rule))].sort();

const LIVING = `# billing Specification

## Purpose

Charges customers for usage and keeps an auditable record of every invoice issued.

## Requirements

### Requirement: Invoice totals
The system SHALL compute invoice totals from line items.

#### Scenario: Sum of lines
- **WHEN** an invoice has two lines of 5 and 7
- **THEN** the total is 12

#### Scenario: Empty invoice
- **WHEN** an invoice has no lines
- **THEN** the total is 0

### Requirement: Paper invoices
The system SHALL mail paper invoices.

#### Scenario: Mailed
- **WHEN** an invoice is issued
- **THEN** it is mailed

## Notes

Unrelated content that archive must keep.
`;
const PROPOSAL = `# Proposal

## Why

Customers asked for itemized tax on invoices; finance currently patches totals by hand every month.

## What Changes

- Add tax lines
`;

describe("registry, skills, and wiring", () => {
  const spec = workflows.filter((w) => w.group === "spec");
  test("spec workflows, skills, sources, presets, and profiles resolve", () => {
    expect(spec.map((w) => w.id).sort()).toEqual([
      "backstage-spec",
      "backstage-spec-analyze",
      "backstage-spec-archive",
      "backstage-spec-baseline",
      "backstage-spec-brainstorm",
      "backstage-spec-clarify",
      "backstage-spec-constitution",
      "backstage-spec-correct-course",
      "backstage-spec-design",
      "backstage-spec-glossary",
      "backstage-spec-implement",
      "backstage-spec-interview",
      "backstage-spec-prd",
      "backstage-spec-propose",
      "backstage-spec-tasks",
      "backstage-spec-verify",
    ]);
    expect(
      (spec.find((w) => w.id === "backstage-spec-archive") as { mode?: string })
        .mode,
    ).toBe("architecture");
    const skills = portable();
    for (const w of spec) {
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
      expect(text).toContain(
        `backstage registry inspect ${(w as { upstream?: string }).upstream}`,
      );
      expect(text).toContain("backstage spec");
      expect(text).not.toMatch(/\bBMAD\b|\bBMad\b/);
    }
    const ids = [
      "openspec",
      "spec-kit",
      "bmad-method",
      "mattpocock-skills",
      "interview-me",
      "superpowers",
    ];
    for (const id of ids) {
      const s = catalog.find((x) => x.id === id);
      expect(s?.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(s?.source).toStartWith("https://github.com/");
      expect(s?.license).toBe("MIT");
      expect(s?.licenseFiles.length).toBeGreaterThan(0);
      expect(s?.bundlePolicy?.allowStage).toBe(false);
      expect((s?.bundlePolicy?.reason ?? "").length).toBeGreaterThan(40);
      const cited = spec.some(
        (w) =>
          (w as { upstream?: string }).upstream === id ||
          readFileSync(join(kit, "skills", w.id, "SKILL.md"), "utf8").includes(
            `backstage registry inspect ${id}`,
          ),
      );
      expect({ id, cited }).toEqual({ id, cited: true });
    }
    expect(catalog.find((x) => x.id === "bmad-method")?.licenseFiles).toContain(
      "TRADEMARK.md",
    );
    expect(skillPresets.spec.skills).toEqual(
      expect.arrayContaining(spec.map((w) => w.id)),
    );
    expect(skillPresets.fullstack.skills).toContain("backstage-spec");
    expect(skillPresets.backend.skills).toContain("backstage-spec");
    expect(profileCatalog.spec.dependencies).toEqual(
      expect.arrayContaining(ids),
    );
    expect(selected(defaults, ["openspec"]).map((s) => s.id)).toContain(
      "openspec",
    );
    expect(selected(defaults, ["spec-kit"]).map((s) => s.id)).toContain(
      "spec-kit",
    );
    expect(selected(defaults, ["typescript"]).map((s) => s.id)).not.toContain(
      "openspec",
    );
  });

  test("router skills hand off to the spec family", () => {
    for (const id of [
      "backstage-task",
      "backstage-plan",
      "backstage-feature",
      "backstage-review",
      "backstage-resume",
      "backstage-release",
    ])
      expect(
        readFileSync(join(kit, "skills", id, "SKILL.md"), "utf8"),
      ).toContain("backstage-spec");
  });

  test("rule catalog is complete and unique", () => {
    const ids = SPEC_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of SPEC_RULES) {
      expect(r.id).toMatch(/^spec\/[a-z0-9-]+$/);
      expect(r.remediation.length).toBeGreaterThan(30);
      expect(r.upstream.length).toBeGreaterThan(0);
    }
    for (const c of SPEC_CHECKS)
      expect(SPEC_RULES.some((r) => r.check === c)).toBe(true);
    expect(
      specRules("consistency").rules.every((r) => r.check === "consistency"),
    ).toBe(true);
    expect(() => specRules("bogus")).toThrow("Unknown spec check");
  });

  test("sub-agent, MCP tool, completions, help, and AGENTS.md line", async () => {
    expect(renderSubagentsForClient("claude").map((f) => f.path)).toContain(
      ".claude/agents/backstage-spec-reviewer.md",
    );
    expect(
      renderSubagentsForClient("codex").find((f) =>
        f.path.includes("spec-reviewer"),
      )?.content,
    ).toContain('sandbox_mode = "read-only"');
    const tool = exposedTools(false).find((t) => t.name === "spec_status");
    expect(tool?.annotations.readOnlyHint).toBe(true);
    const bash = generateCompletions("bash", {
      skills: [],
      profiles: [],
      registry: [],
      frameworks: [],
    });
    expect(bash).toContain("spec) COMPREPLY");
    expect(String(await main(["--help"]))).toContain(
      "backstage spec status|validate",
    );
    expect(String(await main(["help", "spec"]))).toContain("OpenSpec");
    const root = fixture({});
    const body = String(
      (
        desired(root, { ...defaults, spec: {} })["AGENTS.md"] as {
          value: string;
        }
      ).value,
    );
    expect(body).toContain("backstage spec archive");
    const plain = String(
      (desired(root, defaults)["AGENTS.md"] as { value: string }).value,
    );
    expect(plain).not.toContain("Spec-driven development");
  });
});

describe("parser", () => {
  test("masks fences and comments, keeps line numbers", () => {
    const text =
      "a\n```\n### Requirement: Hidden\n```\n<!--\n## ADDED Requirements\n-->\nb";
    const masked = maskFences(text);
    expect(masked.split("\n")).toHaveLength(8);
    expect(masked).not.toContain("Hidden");
    expect(masked).not.toContain("ADDED");
    expect(parseSpec(text).requirements).toHaveLength(0);
  });
  test("parses requirements, scenarios, misplaced scenarios, deltas, and renames", () => {
    const s = parseSpec(LIVING);
    expect(s.requirements.map((r) => [r.name, r.scenarios.length])).toEqual([
      ["Invoice totals", 2],
      ["Paper invoices", 1],
    ]);
    expect(s.requirements[0].text).toContain("SHALL");
    const d = parseDelta(
      "## RENAMED Requirements\n- FROM: `### Requirement: A`\n- TO: `### Requirement: B`\n- FROM: `### Requirement: C`\n## CHANGED Requirements\n### Requirement: X\n### Scenario: wrong level\n",
    );
    expect(d.renames).toEqual([{ from: "A", to: "B", line: 2 }]);
    expect(d.unpairedRenames.map((u) => u.text)).toEqual(["FROM C"]);
    expect(d.unknownSections.map((u) => u.name)).toEqual([
      "CHANGED Requirements",
    ]);
    expect(d.stray.map((r) => r.name)).toEqual(["X"]);
    expect(d.misplacedScenarios).toHaveLength(1);
  });
  test("parses OpenSpec and Spec Kit task lines", () => {
    const t = parseTasks(
      "## 1. Setup\n- [x] 1.1 Do a\n- [ ] 1.2 Do b\n## Phase 3\n- [X] T010 [P] [US1] Build c in src/c.ts\n- [ ] untracked\n",
    );
    expect(t.map((x) => [x.id, x.done, x.parallel, x.story])).toEqual([
      ["1.1", true, false, null],
      ["1.2", false, false, null],
      ["T010", true, true, "US1"],
      [null, false, false, null],
    ]);
  });
});

describe("validation and analysis", () => {
  test("no layout reports not evaluated, never a pass claim about specs", () => {
    const r = specScan(fixture({ "README.md": "# x" }), cfg());
    expect(r.layouts).toEqual([]);
    expect(r.status).toBe("pass");
    expect(r.notEvaluated[0].area).toBe("spec layout");
  });

  test("OpenSpec deltas: conflicts, missing targets, scenario loss, unknown sections", () => {
    const root = fixture({
      "openspec/project.md": "# Project\n",
      "openspec/specs/billing/spec.md": LIVING,
      "openspec/changes/add-tax/proposal.md": PROPOSAL,
      "openspec/changes/add-tax/tasks.md":
        "## 1. Tax\n- [ ] 1.1 Add tax\n- [ ] 1.1 Duplicate id\n",
      "openspec/changes/add-tax/specs/billing/spec.md": `## ADDED Requirements

### Requirement: Invoice totals
The system SHALL include tax.

#### Scenario: Taxed
- **WHEN** tax applies
- **THEN** it is added

### Requirement: Tax lines
Tax lines appear on invoices.

#### Scenario: no outcome
- **WHEN** tax applies

## MODIFIED Requirements

### Requirement: Invoice totals
The system SHALL compute invoice totals including tax.

#### Scenario: Sum of lines
- **WHEN** an invoice has two lines of 5 and 7
- **THEN** the total is 12

### Requirement: Ghost
The system SHALL haunt.

#### Scenario: Boo
- **WHEN** x
- **THEN** y

## REMOVED Requirements

### Requirement: Paper invoices

## UPDATED Requirements

### Requirement: Stray
The system SHALL stray.
`,
    });
    const r = specScan(root, cfg(), { checks: ["structure"] });
    expect(r.layouts).toEqual(["openspec"]);
    expect(rules(r)).toEqual(
      expect.arrayContaining([
        "spec/delta-added-exists",
        "spec/delta-conflict",
        "spec/delta-scenario-loss",
        "spec/delta-target-missing",
        "spec/delta-unknown-section",
        "spec/removed-without-reason",
        "spec/requirement-not-normative",
        "spec/scenario-missing-outcome",
        "spec/task-duplicate-id",
      ]),
    );
    expect(r.status).toBe("fail");
    const loss = r.findings.find((f) => f.rule === "spec/delta-scenario-loss");
    expect(loss?.message).toContain("Empty invoice");
    expect(() => specScan(root, cfg(), { change: "nope" })).toThrow(
      "Unknown spec change",
    );
    const blocked = specArchive(root, cfg(), "add-tax");
    expect(blocked.status).toBe("blocked");
    expect(blocked.approval).toBeNull();
    expect(() =>
      specArchive(root, cfg(), "add-tax", { apply: true, approve: "x" }),
    ).toThrow("Archive blocked");
  });

  test("living specs: purpose, delta headers, duplicates, scenario levels", () => {
    const root = fixture({
      "specs/constitution.md": "# C\n",
      "specs/capabilities/auth/spec.md": `# auth Specification

## Purpose

TBD

## Requirements

### Requirement: Login
The system SHALL log users in.

### Scenario: wrong level
- **WHEN** x
- **THEN** y

### Requirement: Login
The system MUST also log users in.

#### Scenario: ok
- **WHEN** a
- **THEN** b

## ADDED Requirements
`,
    });
    const r = specScan(root, cfg());
    expect(rules(r)).toEqual(
      expect.arrayContaining([
        "spec/capability-missing-purpose",
        "spec/delta-in-living-spec",
        "spec/duplicate-requirement",
        "spec/placeholder",
        "spec/requirement-without-scenario",
        "spec/scenario-header-level",
      ]),
    );
  });

  test("Spec Kit features: priorities, acceptance, IDs, coverage, clarification", () => {
    const root = fixture({
      ".specify/memory/constitution.md":
        "# Constitution\n\n## Core Principles\n\n### [PRINCIPLE_1_NAME]\n",
      "specs/001-checkout/spec.md": `# Feature Specification: Checkout

## User Scenarios & Testing

### User Story 1 - Pay with card (Priority: P1)

**Acceptance Scenarios**:

1. **Given** a cart, **When** the user pays, **Then** an order is created

### User Story 2 - Save card

No acceptance yet.

## Requirements

- **FR-001**: System MUST charge the card
- **FR-002**: System MUST be fast
- **FR-002**: System MUST [NEEDS CLARIFICATION: which wallets?]
`,
      "specs/001-checkout/plan.md": "# Plan\n",
      "specs/001-checkout/tasks.md": `## Phase 3
- [ ] T001 [US1] Charge card (FR-001)
- [ ] T002 [US3] Unknown story (FR-009)
- [ ] Missing id
`,
      "specs/002-empty/plan.md": "# Plan only\n",
    });
    const r = specScan(root, cfg());
    expect(r.layouts).toEqual(["spec-kit"]);
    expect(rules(r)).toEqual(
      expect.arrayContaining([
        "spec/duplicate-id",
        "spec/feature-missing-spec",
        "spec/needs-clarification",
        "spec/placeholder",
        "spec/requirement-uncovered",
        "spec/spec-kit-missing-section",
        "spec/task-format",
        "spec/task-unknown-reference",
        "spec/user-story-missing-acceptance",
        "spec/user-story-missing-priority",
        "spec/vague-requirement",
      ]),
    );
    const st = specStatus(root, cfg());
    expect(st.workspaces[0].features.map((f) => f.id)).toEqual([
      "001-checkout",
      "002-empty",
    ]);
    expect(st.workspaces[0].features[1].next).toContain("spec.md");
    expect(() => specArchive(root, cfg(), "001-checkout")).toThrow(
      "not delta-based",
    );
  });

  test("suppressions, strict mode, gate, and human output", () => {
    const root = fixture({
      "specs/capabilities/a/spec.md":
        "# a\n\n## Purpose\n\nA capability whose purpose is long enough to satisfy the purpose rule.\n\n## Requirements\n\n### Requirement: R\nThe system should be fast.\n\n#### Scenario: S\n- **WHEN** x\n- **THEN** y\n",
      "specs/constitution.md": "# C\n",
    });
    const base = specScan(root, cfg());
    expect(base.status).toBe("warn");
    expect(specScan(root, cfg(), { strict: true }).status).toBe("fail");
    const sup = specScan(
      root,
      cfg({
        suppressions: [
          {
            rule: "spec/requirement-not-normative",
            reason: "legacy wording kept",
            expires: "2999-01-01",
          },
          {
            rule: "spec/vague-requirement",
            path: "specs/**",
            reason: "measured elsewhere",
            expires: "2999-01-01",
          },
        ],
      }),
    );
    expect(sup.findingCount).toBe(0);
    expect(sup.suppressed).toBe(2);
    const gated = quality(
      root,
      { ...defaults, spec: { gate: true, strict: true } },
      "run",
    ) as { gates: { id: string; status: string }[] };
    expect(gated.gates.find((g) => g.id === "spec")?.status).toBe("fail");
    const ungated = quality(root, defaults, "run") as {
      gates: { id: string }[];
    };
    expect(ungated.gates.some((g) => g.id === "spec")).toBe(false);
    expect(
      formatHuman(
        "spec",
        "validate",
        specScan(root, cfg(), { checks: ["structure"] }),
      ),
    ).toContain("Spec validate:");
    expect(formatHuman("spec", "status", specStatus(root, cfg()))).toContain(
      "Layout backstage",
    );
  });
});

describe("scaffolding, archive, and detection", () => {
  test("init and new plan first, never overwrite, and new changes validate as drafts", () => {
    const root = fixture({ "specs/constitution.md": "# Mine\n" });
    const plan = specInit(root, cfg());
    expect(plan.applied).toBe(false);
    expect(
      plan.files.find((f) => f.path === "specs/constitution.md")?.action,
    ).toBe("keep");
    expect(existsSync(join(root, "specs/glossary.md"))).toBe(false);
    specInit(root, cfg(), { apply: true });
    expect(readFileSync(join(root, "specs/constitution.md"), "utf8")).toBe(
      "# Mine\n",
    );
    expect(existsSync(join(root, "specs/glossary.md"))).toBe(true);
    expect(() => specNew(root, cfg(), "Bad Id")).toThrow("kebab-case");
    const dry = specNew(root, cfg(), "add-csv", { capability: "reports" });
    expect(dry.applied).toBe(false);
    expect(existsSync(join(root, "specs/changes/add-csv"))).toBe(false);
    specNew(root, cfg(), "add-csv", { capability: "reports", apply: true });
    expect(() => specNew(root, cfg(), "add-csv", { apply: true })).toThrow(
      "already exists",
    );
    const draft = specScan(root, cfg(), { change: "add-csv" });
    expect(rules(draft)).toContain("spec/placeholder");
    expect(rules(draft)).toContain("spec/proposal-missing-section");
    expect(rules(draft)).not.toContain("spec/rename-malformed");
    expect(rules(draft)).not.toContain("spec/delta-target-missing");
    expect(
      specStatus(root, cfg()).workspaces[0].changes[0].readyToArchive,
    ).toBe(false);
    const ok = fixture({ "openspec/config.yaml": "schema: spec-driven\n" });
    expect(() => specInit(ok, cfg())).toThrow("already uses openspec");
    const os = specNew(ok, cfg(), "add-thing", { apply: true });
    expect(os.files).toContain("openspec/changes/add-thing/.openspec.yaml");
    const sk = fixture({
      ".specify/memory/constitution.md": "# C\n",
      "specs/007-old/spec.md": "# x\n",
    });
    expect(specNew(sk, cfg(), "new-flow").directory).toBe("specs/008-new-flow");
  });

  test("archive merges RENAMED, REMOVED, MODIFIED, ADDED with a bound digest", () => {
    const root = fixture({
      "specs/constitution.md": "# C\n",
      "specs/capabilities/billing/spec.md": LIVING,
      "specs/changes/add-tax/proposal.md": PROPOSAL,
      "specs/changes/add-tax/tasks.md":
        "## 1. Tax\n- [x] 1.1 Add tax (covers: Tax lines, Totals)\n",
      "specs/changes/add-tax/specs/billing/spec.md": `## ADDED Requirements

### Requirement: Tax lines
The system SHALL show tax as a separate line.

#### Scenario: Taxed invoice
- **WHEN** tax applies
- **THEN** a tax line is shown

## MODIFIED Requirements

### Requirement: Totals
The system SHALL compute invoice totals from line items including tax.

#### Scenario: Sum of lines
- **WHEN** an invoice has two lines of 5 and 7
- **THEN** the total is 12

#### Scenario: Empty invoice
- **WHEN** an invoice has no lines
- **THEN** the total is 0

## REMOVED Requirements

### Requirement: Paper invoices
**Reason**: Email only.

## RENAMED Requirements

- FROM: \`### Requirement: Invoice totals\`
- TO: \`### Requirement: Totals\`
`,
      "specs/changes/new-cap/proposal.md": PROPOSAL,
      "specs/changes/new-cap/tasks.md": "- [ ] 1.1 Pending\n",
      "specs/changes/new-cap/specs/exports/spec.md":
        "## ADDED Requirements\n\n### Requirement: Export\nThe system SHALL export.\n\n#### Scenario: E\n- **WHEN** a\n- **THEN** b\n",
    });
    expect(specScan(root, cfg(), { change: "add-tax" }).findingCount).toBe(0);
    const preview = specArchive(root, cfg(), "add-tax");
    expect(preview.status).toBe("preview");
    expect(preview.updates[0].counts).toEqual({
      added: 1,
      modified: 1,
      removed: 1,
      renamed: 1,
    });
    expect(() =>
      specArchive(root, cfg(), "add-tax", { apply: true, approve: "wrong" }),
    ).toThrow("--approve");
    const done = specArchive(root, cfg(), "add-tax", {
      apply: true,
      approve: preview.approval as string,
    });
    expect(done.status).toBe("applied");
    const merged = readFileSync(
      join(root, "specs/capabilities/billing/spec.md"),
      "utf8",
    );
    expect(merged).toContain(
      "### Requirement: Totals\nThe system SHALL compute invoice totals from line items including tax.",
    );
    expect(merged).toContain("### Requirement: Tax lines");
    expect(merged).not.toContain("Paper invoices");
    expect(merged).not.toContain("Invoice totals");
    expect(merged).toContain(
      "## Notes\n\nUnrelated content that archive must keep.",
    );
    expect(merged.indexOf("Tax lines")).toBeLessThan(
      merged.indexOf("## Notes"),
    );
    expect(existsSync(join(root, "specs/changes/add-tax"))).toBe(false);
    expect(
      existsSync(join(root, `${done.destination}/specs/billing/spec.md`)),
    ).toBe(true);
    expect(specScan(root, cfg(), { checks: ["structure"] }).findingCount).toBe(
      0,
    );
    // Open tasks block the archive; a new capability gets a skeleton.
    const pending = specArchive(root, cfg(), "new-cap");
    expect(pending.status).toBe("blocked");
    expect(pending.blockers.join(" ")).toContain("unchecked task");
    expect(pending.updates[0].action).toBe("create");
  });

  test("mergeDelta creates a skeleton for new capabilities and reports conflicts", () => {
    const d = parseDelta(
      "## Purpose\n\nExports data for auditors in open formats.\n\n## ADDED Requirements\n\n### Requirement: CSV\nThe system SHALL export CSV.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    );
    const m = mergeDelta(null, d, "exports", "c1");
    expect(m.text).toStartWith(
      "# exports Specification\n\n## Purpose\n\nExports data for auditors",
    );
    expect(parseSpec(m.text).requirements.map((r) => r.name)).toEqual(["CSV"]);
    expect(mergeDelta(m.text, d, "exports", "c1").errors[0]).toContain(
      "already exists",
    );
  });

  test("scan detects spec layouts as repository profiles without new boundaries", () => {
    const root = fixture({
      "package.json": '{"name":"app"}',
      "openspec/specs/a/spec.md": "# a\n",
      ".specify/memory/constitution.md": "# c\n",
    });
    const s = scan(root);
    expect(s.profiles).toEqual(
      expect.arrayContaining(["spec", "openspec", "spec-kit"]),
    );
    expect(s.boundaries.map((b) => b.path)).toEqual(["."]);
  });

  test("CLI spec commands are read-only by default and validate config", async () => {
    const root = fixture({ "specs/constitution.md": "# C\n" });
    for (const sub of ["status", "validate", "analyze", "rules"])
      await main(["spec", sub, "--project", root, "--json"]);
    await main(["spec", "new", "x-y", "--project", root]);
    await main(["spec", "init", "--project", root]);
    expect(existsSync(join(root, ".backstage"))).toBe(false);
    expect(existsSync(join(root, "specs/changes"))).toBe(false);
    writeFileSync(
      join(root, "backstage.yaml"),
      "version: 1\nspec:\n  gate: true\n  suppressions:\n    - rule: spec/bogus\n      reason: test entry\n      expires: '2999-01-01'\n",
    );
    const v = (await main(["config", "validate", "--project", root])) as {
      errors: string[];
    };
    expect(v.errors).toContain("Unknown spec suppression rule: spec/bogus");
    writeFileSync(
      join(root, "backstage.yaml"),
      "version: 1\nspec:\n  layout: other\n",
    );
    await expect(main(["spec", "status", "--project", root])).rejects.toThrow(
      "Invalid",
    );
  });
});

describe("independent review regressions", () => {
  const BASE = {
    "specs/constitution.md": "# C\n",
    "specs/changes/chg/proposal.md": PROPOSAL,
    "specs/changes/chg/tasks.md": "- [x] 1.1 Done\n",
  };
  const cap = (body: string) =>
    `# cap Specification\n\n## Purpose\n\nA capability whose purpose is long enough for the purpose rule to pass.\n\n## Requirements\n\n${body}`;
  const REQ_B =
    "### Requirement: B\nThe system SHALL keep B.\n\n#### Scenario: Kept\n- **WHEN** x\n- **THEN** y\n";
  const archive = (root: string) => {
    const preview = specArchive(root, cfg(), "chg");
    return preview.approval
      ? specArchive(root, cfg(), "chg", {
          apply: true,
          approve: preview.approval,
        })
      : preview;
  };

  test("1: unclosed or nested fences and inline <!-- never hide following headers", () => {
    const fence = "```";
    const unclosed = fixture({
      ...BASE,
      "specs/capabilities/cap/spec.md": cap(
        `### Requirement: A\nThe system SHALL A.\n\n${fence}json\n{}\n\n${REQ_B}\n## Notes\n\nKeep.\n`,
      ),
      "specs/changes/chg/specs/cap/spec.md":
        "## REMOVED Requirements\n\n### Requirement: A\n**Reason**: x\n",
    });
    const blocked = specArchive(unclosed, cfg(), "chg");
    expect(blocked.status).toBe("blocked");
    expect(blocked.blockers.join(" ")).toContain("unclosed");
    expect(rules(specScan(unclosed, cfg()))).toContain("spec/unclosed-block");

    const nested = parseSpec(
      `### Requirement: A\nThe system SHALL A.\n\n${fence}\`markdown\n${fence}text\n### Requirement: Example\n${fence}\n${fence}\`\n\n${REQ_B}`,
    );
    expect(nested.requirements.map((r) => r.name)).toEqual(["A", "B"]);
    expect(nested.unclosed).toEqual([]);
    const infoClose = parseSpec(
      `${fence}\nx\n${fence}js\n### Requirement: Hidden\n${fence}\n${REQ_B}`,
    );
    expect(infoClose.requirements.map((r) => r.name)).toEqual(["B"]);
    const inline = parseSpec(
      `### Requirement: A\nThe system SHALL not emit \`<!--\` markers.\n\n${REQ_B}`,
    );
    expect(inline.requirements.map((r) => r.name)).toEqual(["A", "B"]);
    const commentFence = parseSpec(`<!--\n${fence}\n-->\n${REQ_B}`);
    expect(commentFence.requirements.map((r) => r.name)).toEqual(["B"]);
    expect(commentFence.unclosed).toEqual([]);
  });

  test("2: archive is blocked by consistency findings, singular delta headers, and broken specs of record", () => {
    const root = fixture({
      ...BASE,
      "specs/changes/chg/specs/cap/spec.md":
        "## ADDED Requirements\n\n### Requirement: Export\nThe system SHALL export [NEEDS CLARIFICATION: which formats?].\n\n#### Scenario: E\n- **WHEN** a\n- **THEN** b\n\n## ADDED Requirement\n\n### Requirement: Import\nThe system SHALL import.\n\n#### Scenario: I\n- **WHEN** a\n- **THEN** b\n",
    });
    const p = specArchive(root, cfg(), "chg");
    expect(p.status).toBe("blocked");
    const text = p.blockers.join(" ");
    expect(text).toContain("spec/needs-clarification");
    expect(text).toContain("spec/delta-unknown-section");
    expect(
      specStatus(root, cfg()).workspaces[0].changes[0].readyToArchive,
    ).toBe(false);
    const broken = fixture({
      ...BASE,
      "specs/capabilities/cap/spec.md": cap(
        "### Requirement: A\nThe system SHALL A.\n",
      ),
      "specs/changes/chg/specs/cap/spec.md":
        "## ADDED Requirements\n\n### Requirement: C\nThe system SHALL C.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    });
    expect(specArchive(broken, cfg(), "chg").blockers.join(" ")).toContain(
      "spec/requirement-without-scenario",
    );
  });

  test("3 and 4: archive moves bytes and modes exactly and leaves no ghost directories", () => {
    const root = fixture({
      ...BASE,
      "specs/changes/chg/specs/cap/spec.md":
        "## ADDED Requirements\n\n### Requirement: C\nThe system SHALL C.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x80]);
    writeFileSync(join(root, "specs/changes/chg/diagram.png"), png);
    writeFileSync(join(root, "specs/changes/chg/run.sh"), "#!/bin/sh\n", {
      mode: 0o755,
    });
    mkdirSync(join(root, "specs/changes/chg/empty"));
    const done = archive(root) as { status: string; destination: string };
    expect(done.status).toBe("applied");
    expect(
      readFileSync(join(root, done.destination, "diagram.png")).equals(png),
    ).toBe(true);
    // Windows has no POSIX permission bits; rename preserves them elsewhere.
    if (process.platform !== "win32")
      expect(
        statSync(join(root, done.destination, "run.sh")).mode & 0o777,
      ).toBe(0o755);
    expect(existsSync(join(root, "specs/changes/chg"))).toBe(false);
    expect(specStatus(root, cfg()).workspaces[0].changes).toEqual([]);
    expect(existsSync(join(root, ".backstage/spec/archive-pending.json"))).toBe(
      false,
    );
  });

  test("3b: symlinks block the archive and an interrupted archive is reported", () => {
    const root = fixture({
      ...BASE,
      "specs/changes/chg/specs/cap/spec.md":
        "## ADDED Requirements\n\n### Requirement: C\nThe system SHALL C.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    });
    symlinkSync("proposal.md", join(root, "specs/changes/chg/link.md"));
    expect(specArchive(root, cfg(), "chg").blockers.join(" ")).toContain(
      "symlink",
    );
    rmSync(join(root, "specs/changes/chg/link.md"));
    mkdirSync(join(root, ".backstage/spec"), { recursive: true });
    writeFileSync(
      join(root, ".backstage/spec/archive-pending.json"),
      '{"change":"chg"}',
    );
    expect(specStatus(root, cfg()).interruptedArchive).toEqual({
      change: "chg",
    });
    expect(specArchive(root, cfg(), "chg").blockers.join(" ")).toContain(
      "interrupted",
    );
  });

  test("5 and 6: spec new collision checks and Spec Kit numbering", () => {
    const root = fixture({
      "specs/capabilities/.gitkeep": "",
      "specs/changes/archive/2026-01-01-export-csv/proposal.md": "# x\n",
    });
    expect(specNew(root, cfg(), "csv").directory).toBe("specs/changes/csv");
    expect(() => specNew(root, cfg(), "export-csv")).toThrow("already exists");
    const sk = fixture({
      ".specify/memory/constitution.md": "# C\n",
      "specs/001-login/spec.md": "# x\n",
    });
    expect(() => specNew(sk, cfg(), "login")).toThrow("already exists");
    const ts = fixture({
      ".specify/memory/constitution.md": "# C\n",
      "specs/20250101-120000-login/spec.md": "# x\n",
    });
    expect(specNew(ts, cfg(), "signup").directory).toMatch(
      /^specs\/\d{8}-\d{6}-signup$/,
    );
  });

  test("7: case-only renames validate and merge", () => {
    const root = fixture({
      ...BASE,
      "specs/capabilities/cap/spec.md": cap(
        "### Requirement: user login\nThe system SHALL log in.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
      ),
      "specs/changes/chg/specs/cap/spec.md":
        "## RENAMED Requirements\n\n- FROM: `### Requirement: user login`\n- TO: `### Requirement: User Login`\n",
    });
    expect(specScan(root, cfg(), { change: "chg" }).findingCount).toBe(0);
    expect((archive(root) as { status: string }).status).toBe("applied");
    expect(
      readFileSync(join(root, "specs/capabilities/cap/spec.md"), "utf8"),
    ).toContain("### Requirement: User Login\n");
  });

  test("8: merge keeps CRLF and untouched code blocks byte-for-byte", () => {
    const fence = "```";
    const living = cap(
      `${REQ_B}\n${fence}\nexample\n\n\n\n## literal\n${fence}\n`,
    ).replace(/\n/g, "\r\n");
    const delta = parseDelta(
      "## ADDED Requirements\n\n### Requirement: C\nThe system SHALL C.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    );
    const m = mergeDelta(living, delta, "cap", "chg");
    expect(m.errors).toEqual([]);
    expect(m.text).not.toMatch(/[^\r]\n/);
    expect(m.text).toContain(
      `${fence}\r\nexample\r\n\r\n\r\n\r\n## literal\r\n${fence}`,
    );
    expect(m.text).toContain("### Requirement: C");
  });

  test("9: links, HTML elements, and generics are not placeholders", () => {
    const root = fixture({
      "specs/constitution.md": "# C\n",
      "specs/capabilities/cap/spec.md": cap(
        "### Requirement: Links\nThe system SHALL follow [RFC 7231](https://example.invalid) and the [README](../README.md) and return Promise<void> from save.\n\n#### Scenario: Form\n- **WHEN** the form shows a <button> element\n- **THEN** a <section> wraps it and [API][ref] is linked\n",
      ),
    });
    expect(rules(specScan(root, cfg()))).not.toContain("spec/placeholder");
  });

  test("10: closing hashes and indented headers parse", () => {
    const s = parseSpec(
      "## Requirements\n\n   ### Requirement: A ###\nThe system SHALL A.\n\n#### Scenario: S ##\n- **WHEN** a\n- **THEN** b\n",
    );
    expect(
      s.requirements.map((r) => [r.name, r.scenarios.map((x) => x.name)]),
    ).toEqual([["A", ["S"]]]);
  });

  test("covers values may contain commas when they name a requirement", () => {
    const root = fixture({
      ...BASE,
      "specs/changes/chg/tasks.md":
        "- [x] 1.1 Done (covers: Import, export, and sync)\n",
      "specs/changes/chg/specs/cap/spec.md":
        "## ADDED Requirements\n\n### Requirement: Import, export, and sync\nThe system SHALL sync.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    });
    expect(rules(specScan(root, cfg(), { change: "chg" }))).not.toContain(
      "spec/task-unknown-reference",
    );
  });
});

describe("archive journal and recovery", () => {
  const files = {
    "specs/constitution.md": "# C\n",
    "specs/capabilities/cap/spec.md":
      "# cap Specification\n\n## Purpose\n\nA capability whose purpose is long enough for the purpose rule to pass.\n\n## Requirements\n\n### Requirement: A\nThe system SHALL A.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    "specs/changes/chg/proposal.md": PROPOSAL,
    "specs/changes/chg/tasks.md": "- [x] 1.1 Done\n",
    "specs/changes/chg/specs/cap/spec.md":
      "## ADDED Requirements\n\n### Requirement: C\nThe system SHALL C.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    "specs/changes/chg/notes/empty.md": "",
  };
  const snapshot = (root: string) =>
    Object.fromEntries(
      Object.keys(files).map((f) => [
        f,
        existsSync(join(root, f)) ? readFileSync(join(root, f), "utf8") : null,
      ]),
    );

  // The fault is injected with a read-only folder, which blocks rename on POSIX
  // systems only; on Windows the rollback path is covered by the recover tests.
  test.skipIf(process.platform === "win32")(
    "a failure mid-archive rolls everything back automatically",
    () => {
      const root = fixture({
        ...files,
        "specs/changes/chg/zz/locked.md": "x\n",
      });
      const before = { ...snapshot(root), locked: "x\n" };
      const preview = specArchive(root, cfg(), "chg");
      expect(preview.status).toBe("preview");
      // A read-only folder makes the last rename fail after the specs were written
      // and the earlier files were already moved.
      chmodSync(join(root, "specs/changes/chg/zz"), 0o555);
      try {
        expect(() =>
          specArchive(root, cfg(), "chg", {
            apply: true,
            approve: preview.approval as string,
          }),
        ).toThrow("rolled back");
      } finally {
        chmodSync(join(root, "specs/changes/chg/zz"), 0o755);
      }
      expect({
        ...snapshot(root),
        locked: readFileSync(
          join(root, "specs/changes/chg/zz/locked.md"),
          "utf8",
        ),
      }).toEqual(before);
      expect(existsSync(join(root, preview.destination))).toBe(false);
      expect(
        existsSync(join(root, ".backstage/spec/archive-pending.json")),
      ).toBe(false);
    },
  );

  test("an existing archive destination of any kind blocks the preview", () => {
    const root = fixture(files);
    const preview = specArchive(root, cfg(), "chg");
    mkdirSync(join(root, "specs/changes/archive"), { recursive: true });
    writeFileSync(join(root, preview.destination), "not a directory");
    expect(specArchive(root, cfg(), "chg").blockers.join(" ")).toContain(
      "destination exists",
    );
  });

  test("recover --apply rolls back an archive interrupted after its writes", async () => {
    const root = fixture(files);
    const before = snapshot(root);
    const preview = specArchive(root, cfg(), "chg");
    const journal = {
      version: 1,
      change: "chg",
      source: "specs/changes/chg",
      destination: preview.destination,
      approval: preview.approval,
      started: new Date().toISOString(),
      specs: [
        {
          path: "specs/capabilities/cap/spec.md",
          before: before["specs/capabilities/cap/spec.md"],
          after: "",
        },
      ],
      moves: Object.keys(files)
        .filter((f) => f.startsWith("specs/changes/chg/"))
        .map((f) => ({
          from: f,
          to: `${preview.destination}${f.slice("specs/changes/chg".length)}`,
        })),
      dirs: [
        "specs/changes/chg",
        "specs/changes/chg/notes",
        "specs/changes/chg/specs",
        "specs/changes/chg/specs/cap",
      ],
    };
    specArchive(root, cfg(), "chg", {
      apply: true,
      approve: preview.approval as string,
    });
    journal.specs[0].after = readFileSync(
      join(root, "specs/capabilities/cap/spec.md"),
      "utf8",
    );
    mkdirSync(join(root, ".backstage/spec"), { recursive: true });
    writeFileSync(
      join(root, ".backstage/spec/archive-pending.json"),
      JSON.stringify(journal),
    );
    const inspect = (await main(["recover", "--project", root, "--json"])) as {
      specArchive: { pending: boolean; change: string };
    };
    expect(inspect.specArchive).toMatchObject({ pending: true, change: "chg" });
    expect(specStatus(root, cfg()).interruptedArchive?.change).toBe("chg");
    const done = (await main([
      "recover",
      "--apply",
      "--project",
      root,
      "--json",
    ])) as {
      specArchive: { restored: boolean };
    };
    expect(done.specArchive.restored).toBe(true);
    expect(snapshot(root)).toEqual(before);
    expect(existsSync(join(root, preview.destination))).toBe(false);
    expect(specArchive(root, cfg(), "chg").status).toBe("preview");
  });

  test("recovery refuses to overwrite edits made after the interruption", () => {
    const root = fixture(files);
    mkdirSync(join(root, ".backstage/spec"), { recursive: true });
    writeFileSync(
      join(root, ".backstage/spec/archive-pending.json"),
      JSON.stringify({
        version: 1,
        change: "chg",
        source: "specs/changes/chg",
        destination: "specs/changes/archive/2026-01-01-chg",
        approval: "x",
        started: "",
        specs: [
          {
            path: "specs/capabilities/cap/spec.md",
            before: "old",
            after: "new",
          },
        ],
        moves: [],
        dirs: [],
      }),
    );
    expect(() => specRecover(root, { apply: true })).toThrow("manual merge");
    expect(
      readFileSync(join(root, "specs/capabilities/cap/spec.md"), "utf8"),
    ).toBe(files["specs/capabilities/cap/spec.md"]);
    writeFileSync(
      join(root, ".backstage/spec/archive-pending.json"),
      JSON.stringify({
        version: 1,
        source: "specs/changes/chg",
        destination: "x",
        specs: [],
        moves: [{ from: "../etc/passwd", to: "x/y" }],
        dirs: [],
      }),
    );
    expect(() => specRecover(root)).toThrow("Invalid spec archive journal");
  });

  test("scan honors spec.root for the Backstage layout", () => {
    const root = fixture({
      "docs/specs/capabilities/a/spec.md": "# a\n",
      "package.json": "{}",
    });
    expect(scan(root).profiles).not.toContain("spec");
    expect(scan(root, [], { root: "docs/specs" }).profiles).toContain("spec");
  });
});

describe("skill review follow-ups", () => {
  test("superseded tasks are not open, covers ignores dependencies, assumptions are flagged", () => {
    const root = fixture({
      "specs/constitution.md": "# C\n",
      "specs/changes/chg/proposal.md": `${PROPOSAL}\nWe assume [ASSUMPTION: invoices are monthly].\n`,
      "specs/changes/chg/tasks.md":
        "- [x] 1.1 Build (covers: C; after 1.0)\n- [ ] ~~1.2 Old approach~~ superseded by 1.1\n",
      "specs/changes/chg/specs/cap/spec.md":
        "## Purpose\n\nA capability whose purpose is long enough for the purpose rule to pass.\n\n## ADDED Requirements\n\n### Requirement: C\nThe system SHALL C.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n",
    });
    const r = rules(specScan(root, cfg(), { change: "chg" }));
    expect(r).not.toContain("spec/task-unknown-reference");
    expect(r).toContain("spec/unconfirmed-assumption");
    const change = specStatus(root, cfg()).workspaces[0].changes[0];
    expect(change.tasks).toMatchObject({ done: 1, total: 1 });
    expect(change.next).toContain("--strict");
    expect(change.readyToArchive).toBe(true);
  });

  test("a fresh scaffold never suggests implementing, and its tasks name real commands", () => {
    const root = fixture({ "specs/constitution.md": "# C\n" });
    specNew(root, cfg(), "add-x", { apply: true });
    const change = specStatus(root, cfg()).workspaces[0].changes[0];
    expect(change.next).not.toContain("Implement task");
    const tasks = readFileSync(
      join(root, "specs/changes/add-x/tasks.md"),
      "utf8",
    );
    expect(tasks).not.toContain("backstage spec verify");
    expect(tasks).toContain("backstage-spec-verify");
  });
});
