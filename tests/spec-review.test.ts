import { afterEach, describe, expect, test } from "bun:test";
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
import { type Config, defaults } from "../src/core/config";
import { docs } from "../src/docs/pipeline";
import {
  fenceTracker,
  maskFences,
  parseDelta,
  parseSpec,
  parseTasks,
} from "../src/spec/parse";
import {
  mergeDelta,
  specArchive,
  specConfigErrors,
  specRecover,
  specScan,
  specStatus,
} from "../src/spec/report";

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "backstage-spec-review-")));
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
const cfg = (spec: Config["spec"] = {}): Config => ({ ...defaults, spec });
const rules = (r: { findings: { rule: string }[] }) =>
  [...new Set(r.findings.map((f) => f.rule))].sort();
const fence = "```";

const PROPOSAL = `# Proposal

## Why

Customers asked for itemized tax on invoices; finance currently patches totals by hand every month.

## What Changes

- Add tax lines
`;
const PURPOSE =
  "A capability whose purpose is long enough for the purpose rule to pass.";
const cap = (body: string) =>
  `# cap Specification\n\n## Purpose\n\n${PURPOSE}\n\n## Requirements\n\n${body}`;
const req = (name: string, extra = "") =>
  `### Requirement: ${name}\nThe system SHALL ${name}${extra}.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b\n`;
const BASE = {
  "specs/constitution.md": "# C\n",
  "specs/changes/chg/proposal.md": PROPOSAL,
  "specs/changes/chg/tasks.md": "- [x] 1.1 Done\n",
};
const DELTA = "specs/changes/chg/specs/cap/spec.md";
const LIVING = "specs/capabilities/cap/spec.md";
const preview = (root: string, c: Config = cfg()) =>
  specArchive(root, c, "chg");
const archive = (root: string, c: Config = cfg()) => {
  const p = preview(root, c);
  return p.approval
    ? specArchive(root, c, "chg", { apply: true, approve: p.approval })
    : p;
};
const living = (root: string) => readFileSync(join(root, LIVING), "utf8");

describe("spec review regressions", () => {
  test("1: near-miss requirement headers are errors that block archive", () => {
    const root = fixture({
      ...BASE,
      [LIVING]: cap(`${req("A")}\n### requirment: Z\nThe system SHALL Z.\n`),
      [DELTA]: `## ADDED Requirements\n\n${req("B")}\n### Requirment: C\nThe system SHALL C.\n\n### Requirement - D\nThe system SHALL D.\n\n### requirement: E\nThe system SHALL E.\n`,
    });
    const scan = specScan(root, cfg(), { change: "chg", strict: true });
    const malformed = scan.findings.filter(
      (f) => f.rule === "spec/requirement-header-malformed",
    );
    expect(malformed.map((f) => f.line)).toEqual([10, 13, 16]);
    expect(scan.status).toBe("fail");
    const p = preview(root);
    expect(p.status).toBe("blocked");
    expect(p.blockers.join(" ")).toContain("spec/requirement-header-malformed");
    // The spec of record's own near miss is reported too.
    expect(
      specScan(root, cfg()).findings.some(
        (f) =>
          f.path === LIVING && f.rule === "spec/requirement-header-malformed",
      ),
    ).toBe(true);
  });

  test("2: archive runs every blocking check even when spec.checks is structure only", () => {
    const root = fixture({
      ...BASE,
      [DELTA]: `## ADDED Requirements\n\n### Requirement: Export\nThe system SHALL export [NEEDS CLARIFICATION: which formats?].\n\n#### Scenario: E\n- **WHEN** a\n- **THEN** b\n`,
    });
    const c = cfg({ checks: ["structure"] });
    expect(rules(specScan(root, c, { change: "chg" }))).not.toContain(
      "spec/needs-clarification",
    );
    const p = preview(root, c);
    expect(p.status).toBe("blocked");
    expect(p.blockers.join(" ")).toContain("spec/needs-clarification");
    const status = specStatus(root, c).workspaces[0].changes[0];
    expect(status.blocking).toBeGreaterThan(0);
    expect(status.readyToArchive).toBe(false);
  });

  test("3: trailing footers, link definitions, and delta notes stay out of requirement blocks", () => {
    const footer =
      "\n---\n\nMaintained by the billing team.\n\n[rfc]: https://example.invalid/rfc\n";
    const spec = cap(`${req("A")}\n${req("B")}${footer}`);
    const parsed = parseSpec(spec);
    expect(parsed.requirements.at(-1)?.raw).toBe(req("B").trimEnd());
    const lastOnly = parseSpec(`${req("A")}\n[ref]: https://example.invalid\n`);
    expect(lastOnly.requirements[0].raw).toBe(req("A").trimEnd());

    const modified = mergeDelta(
      spec,
      parseDelta(
        `## MODIFIED Requirements\n\n${req("B", " now")}\n---\n\nDelta note that must not merge.\n`,
      ),
      "cap",
      "chg",
    );
    expect(modified.errors).toEqual([]);
    expect(modified.text).toBe(
      cap(`${req("A")}\n${req("B", " now")}${footer}`),
    );

    const added = mergeDelta(
      spec,
      parseDelta(`## ADDED Requirements\n\n${req("C")}`),
      "cap",
      "chg",
    );
    expect(added.text).toBe(
      cap(`${req("A")}\n${req("B")}\n${req("C")}${footer}`),
    );

    const removed = mergeDelta(
      spec,
      parseDelta(
        "## REMOVED Requirements\n\n### Requirement: B\n**Reason**: gone.\n",
      ),
      "cap",
      "chg",
    );
    expect(removed.text).toBe(cap(`${req("A")}${footer}`));
  });

  test("4: the approval digest binds the prior content of every spec of record", () => {
    const root = fixture({
      ...BASE,
      [LIVING]: cap(req("A")),
      [DELTA]: `## MODIFIED Requirements\n\n${req("A", " better")}`,
    });
    const first = preview(root);
    expect(first.status).toBe("preview");
    // Edit the block the merge replaces: the merged output is identical.
    writeFileSync(
      join(root, LIVING),
      cap(req("A")).replace("SHALL A.", "SHALL A, edited after review."),
    );
    const second = preview(root);
    expect(second.approval).not.toBe(first.approval);
    expect(() =>
      specArchive(root, cfg(), "chg", {
        apply: true,
        approve: first.approval as string,
      }),
    ).toThrow("--approve");
  });

  test("5: every list marker and every non-x state counts as an open task", () => {
    const tasks = parseTasks(
      "+ [ ] 1.1 Plus\n1. [ ] 1.2 Ordered\n1) [ ] 1.3 Paren\n- [-] 1.4 Cancelled\n- [~] 1.5 Tilde\n* [x] 1.6 Done\n- [X] 1.7 Done\n- [P] not a checkbox\n",
    );
    expect(tasks.map((t) => [t.id, t.done])).toEqual([
      ["1.1", false],
      ["1.2", false],
      ["1.3", false],
      ["1.4", false],
      ["1.5", false],
      ["1.6", true],
      ["1.7", true],
    ]);
    const root = fixture({
      ...BASE,
      "specs/changes/chg/tasks.md": "- [x] 1.1 Done\n- [-] 1.2 Cancelled\n",
      [DELTA]: `## ADDED Requirements\n\n${req("A")}`,
    });
    expect(preview(root).blockers.join(" ")).toContain("1 unchecked task");
  });

  test("6: requirement blocks under RENAMED are errors and count as no operation", () => {
    const delta = parseDelta(`## RENAMED Requirements\n\n${req("New name")}`);
    expect(delta.ops.RENAMED).toEqual([]);
    expect(delta.renamedBlocks.map((r) => r.name)).toEqual(["New name"]);
    const root = fixture({
      ...BASE,
      [LIVING]: cap(req("A")),
      [DELTA]: `## RENAMED Requirements\n\n${req("New name")}`,
    });
    const found = rules(specScan(root, cfg(), { change: "chg" }));
    expect(found).toContain("spec/rename-malformed");
    expect(found).toContain("spec/change-without-deltas");
    expect(specStatus(root, cfg()).workspaces[0].changes[0].deltas).toEqual({
      renamed: 0,
      removed: 0,
      modified: 0,
      added: 0,
    });
    expect(preview(root).status).toBe("blocked");
  });

  test("7: quotes and stray backticks never hide clarification markers", () => {
    const lines = [
      'Render a 5" thumbnail [NEEDS CLARIFICATION: confirm the "exact" size]',
      "Say “hello [NEEDS CLARIFICATION: greeting?]",
      "A stray ` tick [NEEDS CLARIFICATION: which tick?] and `code`",
      "Mentions in code: `[NEEDS CLARIFICATION: example]` are ignored",
    ];
    const root = fixture({
      ...BASE,
      "specs/changes/chg/proposal.md": `${PROPOSAL}\n${lines.join("\n\n")}\n`,
      [DELTA]: `## ADDED Requirements\n\n${req("A")}`,
    });
    // PROPOSAL ends with a newline, then a blank line precedes the first case.
    const offset = PROPOSAL.split("\n").length + 1;
    const found = specScan(root, cfg(), { change: "chg" })
      .findings.filter((f) => f.rule === "spec/needs-clarification")
      .map((f) => f.line);
    expect(found).toEqual([offset, offset + 2, offset + 4]);
    // Quoted template words are still mentions, not placeholders.
    const quoted = fixture({
      ...BASE,
      "specs/changes/chg/proposal.md": `${PROPOSAL}\nWe never ship "TODO" or “[PLACEHOLDER]” text.\n`,
      [DELTA]: `## ADDED Requirements\n\n${req("A")}`,
    });
    expect(rules(specScan(quoted, cfg(), { change: "chg" }))).not.toContain(
      "spec/placeholder",
    );
  });

  // Windows cannot create a file name containing ":".
  test.skipIf(process.platform === "win32")(
    "8: unsafe entry names are reported and block archive instead of throwing",
    () => {
      const root = fixture({
        ...BASE,
        [DELTA]: `## ADDED Requirements\n\n${req("A")}`,
        "specs/changes/chg/notes/meeting 10:30.md": "minutes\n",
        "specs/capabilities/other/notes/a:b.md": "x\n",
      });
      const scan = specScan(root, cfg());
      const unsafe = scan.findings.filter((f) => f.rule === "spec/unsafe-path");
      expect(unsafe.map((f) => f.path).sort()).toEqual([
        "specs/capabilities/other/notes",
        "specs/changes/chg/notes",
      ]);
      expect(() => specStatus(root, cfg())).not.toThrow();
      const p = preview(root);
      expect(p.status).toBe("blocked");
      expect(p.blockers.join(" ")).toContain("meeting 10:30.md");
    },
  );

  test("9: docs fence tracking follows CommonMark", () => {
    const t = fenceTracker();
    const inFence = [
      `${fence}${fence[0]}md`,
      fence,
      "~~~",
      `${fence}js`,
      `${fence}${fence[0]}`,
      "after",
    ].map((l, i) => t.step(l, i + 1));
    expect(inFence).toEqual([true, true, true, true, true, false]);
    const root = fixture({
      "README.md": [
        "# Guide",
        "",
        `${fence}${fence[0]}markdown`,
        fence,
        "[hidden](missing-inside.md)",
        "## Not A Heading",
        `${fence}${fence[0]}`,
        "",
        "  ~~~",
        "  ```",
        "  [hidden too](missing-tilde.md)",
        "  ~~~",
        "",
        "[visible](missing-outside.md) and [anchor](#not-a-heading)",
      ].join("\n"),
    });
    const r = docs(root, defaults, "validate") as {
      broken: { target: string }[];
    };
    expect(r.broken.map((b) => b.target).sort()).toEqual([
      "#not-a-heading",
      "missing-outside.md",
    ]);
  });

  test("10: heading anchors match GitHub slugs", () => {
    const root = fixture({
      "README.md": [
        "# Skills & Presets",
        "## Setup",
        "## Setup",
        "## `code` and [link](x.md)",
        "",
        "[a](#skills--presets) [b](#setup) [c](#setup-1) [d](#code-and-link)",
        "[bad](#skills-presets) [bad2](#setup-2)",
      ].join("\n"),
    });
    const r = docs(root, defaults, "validate") as {
      broken: { target: string }[];
    };
    expect(r.broken.map((b) => b.target).sort()).toEqual([
      "#setup-2",
      "#skills-presets",
      "x.md",
    ]);
  });

  test("11: a delta Purpose is reported for existing capabilities and kept raw for new ones", () => {
    const root = fixture({
      ...BASE,
      [LIVING]: cap(req("A")),
      [DELTA]: `## Purpose\n\nA new purpose that archive would not apply to the existing spec.\n\n## ADDED Requirements\n\n${req("B")}`,
    });
    expect(rules(specScan(root, cfg(), { change: "chg" }))).toContain(
      "spec/delta-purpose-ignored",
    );
    const purpose = `Exports data for auditors.\n\n### Background\n\nAuditors asked for it.\n\n${fence}text\nexample\n${fence}`;
    const d = parseDelta(
      `## Purpose\n\n${purpose}\n\n## ADDED Requirements\n\n${req("CSV")}`,
    );
    expect(d.purpose).toBe(purpose);
    expect(mergeDelta(null, d, "exports", "c1").text).toContain(
      `## Purpose\n\n${purpose}\n\n## Requirements`,
    );
    expect(
      parseDelta("## Purpose\n\n<!-- write the purpose -->\n").purpose,
    ).toBeNull();
  });

  test("12: renames sharing a source or a target fail validation", () => {
    const root = fixture({
      ...BASE,
      [LIVING]: cap(`${req("A")}\n${req("B")}`),
      [DELTA]:
        "## RENAMED Requirements\n\n- FROM: `### Requirement: A`\n- TO: `### Requirement: C`\n- FROM: `### Requirement: A`\n- TO: `### Requirement: D`\n- FROM: `### Requirement: B`\n- TO: `### Requirement: C`\n",
    });
    const conflicts = specScan(root, cfg(), {
      change: "chg",
      checks: ["structure"],
      strict: true,
    }).findings.filter((f) => f.rule === "spec/delta-conflict");
    expect(conflicts.map((f) => f.message)).toEqual([
      expect.stringContaining('"A" is the source of two renames'),
      expect.stringContaining('"C" is the target of two renames'),
    ]);
    expect(preview(root).status).toBe("blocked");
  });

  test("13: merges preserve every untouched byte", () => {
    const before = "# cap Specification\r\n\r\n## Purpose\n\n";
    const a =
      "### Requirement: A\nThe system SHALL A.\n\n#### Scenario: S\n- **WHEN** a\n- **THEN** b";
    const after = "\n\n\n\n## Notes\n\nKeep   this.\n\n\n";
    const spec = `${before}${PURPOSE}\n\n## Requirements\n\n${a}${after}`;
    const delta = parseDelta(
      `## MODIFIED Requirements\n\n${a.replace("SHALL A.", "SHALL A twice.")}\n`,
    );
    const m = mergeDelta(spec, delta, "cap", "chg");
    expect(m.text).toBe(spec.replace("SHALL A.", "SHALL A twice."));
    // No final newline stays absent; CRLF files stay CRLF.
    const crlf = cap(req("A")).replace(/\n/g, "\r\n").replace(/\r\n$/, "");
    const added = mergeDelta(
      crlf,
      parseDelta(`## ADDED Requirements\n\n${req("B")}`),
      "cap",
      "chg",
    );
    expect(added.text).toBe(
      `${crlf}\r\n\r\n${req("B").trimEnd().replace(/\n/g, "\r\n")}`,
    );
    const removed = mergeDelta(
      cap(`${req("A")}\n${req("B")}`).trimEnd(),
      parseDelta(
        "## REMOVED Requirements\n\n### Requirement: B\n**Reason**: x\n",
      ),
      "cap",
      "chg",
    );
    expect(removed.text).toBe(cap(req("A")).trimEnd());
  });

  test("14: misplaced deltas and absolute spec.root become blockers and config errors", () => {
    const root = fixture({
      ...BASE,
      "specs/changes/chg/specs/spec.md": `## ADDED Requirements\n\n${req("A")}`,
    });
    const p = preview(root);
    expect(p.status).toBe("blocked");
    expect(p.blockers.join(" ")).toContain("capability folder");
    for (const bad of ["/abs", "C:/specs", "a/../b", "a//b", "a:b"]) {
      expect(specConfigErrors(cfg({ root: bad }))).toHaveLength(1);
      expect(() => specScan(root, cfg({ root: bad }))).toThrow(
        "spec.root must be a project-relative directory",
      );
    }
    expect(specConfigErrors(cfg({ root: "./docs/specs/" }))).toEqual([]);
  });

  test("15: list-nested fences hide checkboxes and a BOM never changes parsing", () => {
    const tasks = parseTasks(
      `1. [x] 1.1 Document the format\n    ${fence}md\n    - [ ] not a task\n    ${fence}\n- [ ] 1.2 Real\n`,
    );
    expect(tasks.map((t) => t.id)).toEqual(["1.1", "1.2"]);
    expect(
      maskFences(`- item\n\n      ${fence}\n      - [ ] code\n`),
    ).toContain("- [ ] code");
    const bom = "\ufeff";
    const d = parseDelta(
      `${bom}## MODIFIED Requirements\n\n${req("A", " again")}`,
    );
    expect(d.ops.MODIFIED.map((r) => r.name)).toEqual(["A"]);
    expect(d.unknownSections).toEqual([]);
    const m = mergeDelta(`${bom}${cap(req("A"))}`, d, "cap", "chg");
    expect(m.text).toBe(`${bom}${cap(req("A", " again"))}`);
    const root = fixture({
      ...BASE,
      [LIVING]: `${bom}${cap(req("A"))}`,
      [DELTA]: `${bom}## MODIFIED Requirements\n\n${req("A", " again")}`,
    });
    expect(specScan(root, cfg(), { change: "chg" }).findingCount).toBe(0);
    expect((archive(root) as { status: string }).status).toBe("applied");
    expect(living(root)).toBe(`${bom}${cap(req("A", " again"))}`);
  });

  test("16: recovery refuses journal paths outside the change and archive folders", () => {
    const root = fixture({ ...BASE, [LIVING]: cap(req("A")) });
    const good = {
      version: 1,
      change: "chg",
      source: "specs/changes/chg",
      destination: "specs/changes/archive/2026-01-01-chg",
      approval: "x",
      started: new Date().toISOString(),
      specs: [{ path: LIVING, before: cap(req("A")), after: "" }],
      moves: [
        {
          from: "specs/changes/chg/tasks.md",
          to: "specs/changes/archive/2026-01-01-chg/tasks.md",
        },
      ],
      dirs: ["specs/changes/chg"],
    };
    const write = (j: unknown) => {
      mkdirSync(join(root, ".backstage/spec"), { recursive: true });
      writeFileSync(
        join(root, ".backstage/spec/archive-pending.json"),
        JSON.stringify(j),
      );
    };
    write(good);
    expect(specRecover(root)).toMatchObject({ pending: true, change: "chg" });
    const bad = [
      { ...good, source: "src", moves: [], dirs: [] },
      { ...good, source: "specs/changes/other" },
      { ...good, destination: "specs/capabilities/2026-01-01-chg" },
      { ...good, destination: "specs/changes/archive/2026-01-01-evil" },
      { ...good, specs: [{ path: "src/spec.md", before: "", after: "" }] },
      {
        ...good,
        moves: [{ from: "specs/changes/chg/tasks.md", to: "src/tasks.md" }],
      },
      { ...good, dirs: ["specs/capabilities"] },
      { ...good, change: "archive", source: "specs/changes/archive" },
    ];
    for (const j of bad) {
      write(j);
      expect(() => specRecover(root, { apply: true })).toThrow(
        "Invalid spec archive journal",
      );
    }
    expect(existsSync(join(root, "specs/changes/chg/tasks.md"))).toBe(true);
    // With a configuration, the layout must be the configured root or openspec.
    write({
      ...good,
      source: "docs/changes/chg",
      destination: "docs/changes/archive/2026-01-01-chg",
      specs: [],
      moves: [],
      dirs: [],
    });
    expect(() => specRecover(root, {}, cfg())).toThrow("outside");
  });
});
