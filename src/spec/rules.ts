import type { Confidence, Severity } from "../compliance/common";

export type SpecCheck = "structure" | "consistency";
export const SPEC_CHECKS: SpecCheck[] = ["structure", "consistency"];

export interface SpecRule {
  id: string;
  check: SpecCheck;
  severity: Severity;
  confidence: Confidence;
  layouts: ("backstage" | "openspec" | "spec-kit")[];
  summary: string;
  remediation: string;
  /** Equivalent upstream check, when one exists. */
  upstream: string[];
}

const DELTA: SpecRule["layouts"] = ["backstage", "openspec"];
const ALL: SpecRule["layouts"] = ["backstage", "openspec", "spec-kit"];

export const SPEC_RULES: SpecRule[] = [
  {
    id: "spec/requirement-without-scenario",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "Requirement has no `#### Scenario:` block (REMOVED requirements are exempt)",
    remediation:
      "Add at least one `#### Scenario: <name>` with `- **WHEN** ...` and `- **THEN** ...` bullets under the requirement.",
    upstream: [
      "openspec validate: requirement must have at least one scenario",
    ],
  },
  {
    id: "spec/scenario-header-level",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "Scenario written with the wrong header level or as a bold bullet, so parsers and archive do not see it",
    remediation:
      "Write scenarios as exactly four hashes: `#### Scenario: <name>`.",
    upstream: ["openspec validate: scenario header format"],
  },
  {
    id: "spec/requirement-not-normative",
    check: "structure",
    severity: "medium",
    confidence: "high",
    layouts: DELTA,
    summary: "Requirement statement does not use SHALL or MUST",
    remediation:
      "State one observable behavior with SHALL or MUST in the body text (not only in the header).",
    upstream: [
      "openspec validate --strict: requirement must contain SHALL or MUST",
    ],
  },
  {
    id: "spec/requirement-too-long",
    check: "structure",
    severity: "low",
    confidence: "high",
    layouts: DELTA,
    summary:
      "Requirement statement exceeds 500 characters, which usually bundles several behaviors",
    remediation:
      "Split it into one requirement per behavior, each with its own scenarios.",
    upstream: ["openspec validate --strict: requirement text length"],
  },
  {
    id: "spec/scenario-missing-outcome",
    check: "structure",
    severity: "medium",
    confidence: "medium",
    layouts: DELTA,
    summary:
      "Scenario lacks a trigger (WHEN/GIVEN) or an outcome (THEN), so it cannot be tested",
    remediation:
      "Write `- **WHEN** <trigger>` and `- **THEN** <observable outcome>`; add `- **AND**` for more.",
    upstream: ["openspec validate --strict: scenario WHEN/THEN"],
  },
  {
    id: "spec/duplicate-requirement",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "The same requirement name appears twice in one spec or delta section",
    remediation: "Give each requirement a unique name within its capability.",
    upstream: ["openspec validate: duplicate requirement"],
  },
  {
    id: "spec/unclosed-block",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: ALL,
    summary:
      "Unclosed code fence or HTML comment hides every following header, so validation and archive would misread the rest of the file",
    remediation:
      "Close the fence with the same character and at least as many backticks or tildes as it opened with, or close the comment with `-->`.",
    upstream: ["openspec parser: code fences are masked before parsing"],
  },
  {
    id: "spec/capability-missing-purpose",
    check: "structure",
    severity: "low",
    confidence: "high",
    layouts: DELTA,
    summary:
      "Living capability spec has no `## Purpose`, or it is a placeholder shorter than 50 characters",
    remediation:
      "Describe what the capability is for in a sentence or two under `## Purpose`.",
    upstream: ["openspec validate: purpose length and placeholder"],
  },
  {
    id: "spec/delta-in-living-spec",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "A living (main) spec contains ADDED/MODIFIED/REMOVED/RENAMED sections, which belong only in a change",
    remediation:
      "Move the delta into `changes/<id>/specs/<capability>/spec.md` and archive it.",
    upstream: ["openspec validate: delta headers in main spec"],
  },
  {
    id: "spec/proposal-missing",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary: "Change folder has no proposal.md",
    remediation:
      "Write proposal.md with `## Why`, `## What Changes`, and `## Impact` before designing or coding.",
    upstream: ["openspec change schema: proposal required"],
  },
  {
    id: "spec/proposal-missing-section",
    check: "structure",
    severity: "medium",
    confidence: "high",
    layouts: DELTA,
    summary:
      "Proposal lacks a `## Why` or `## What Changes` section, or Why is under 50 characters",
    remediation:
      "Explain the problem in Why (50-1000 characters) and list concrete changes, marking **BREAKING** ones.",
    upstream: ["openspec change schema: why and what changes"],
  },
  {
    id: "spec/change-without-deltas",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "Change has no delta specs (or delta files with no recognized operation), so archive would change nothing",
    remediation:
      "Add `specs/<capability>/spec.md` with ADDED/MODIFIED/REMOVED/RENAMED Requirements, or declare `skip_specs: true` in .openspec.yaml for tooling-only changes.",
    upstream: ["openspec validate: change must have at least one delta"],
  },
  {
    id: "spec/delta-unknown-section",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "A `## ... Requirement(s)` section is not exactly ADDED, MODIFIED, REMOVED, or RENAMED Requirements, so archive ignores it",
    remediation: "Rename the section to one of the four delta operations.",
    upstream: ["openspec validate: unrecognized delta header"],
  },
  {
    id: "spec/delta-stray-requirement",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "A requirement in a delta sits outside any delta section and would be dropped by archive",
    remediation:
      "Move it under the matching `## ADDED|MODIFIED Requirements` section.",
    upstream: ["openspec validate: content archive would drop"],
  },
  {
    id: "spec/requirement-header-malformed",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "A level-3 header that is not exactly `### Requirement: <name>` (misspelled, mis-cased, or another separator) sits in a delta section or a Requirements section, so it silently ends the previous block and archive drops its content",
    remediation:
      "Write the header as `### Requirement: <name>` (case-sensitive, with a colon), or move other subheadings out of delta sections.",
    upstream: [
      "openspec parser: requirement header `### Requirement:` is matched case-sensitively",
    ],
  },
  {
    id: "spec/delta-purpose-ignored",
    check: "structure",
    severity: "medium",
    confidence: "high",
    layouts: DELTA,
    summary:
      "A delta has `## Purpose` but its capability already has a spec of record, so archive does not apply it",
    remediation:
      "Remove the Purpose from the delta and edit the spec of record's Purpose directly in the same change, or drop it.",
    upstream: ["openspec archive: deltas change requirements only"],
  },
  {
    id: "spec/unsafe-path",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: ALL,
    summary:
      "A file or folder name contains `:`, `\\`, or control characters (or is `.git`), so Backstage skips it and cannot move it safely",
    remediation:
      "Rename the entry using letters, digits, spaces, dots, hyphens, or underscores; archive stays blocked while such an entry sits in the change.",
    upstream: ["openspec archive: the change folder moves as a whole"],
  },
  {
    id: "spec/delta-conflict",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "The same requirement appears in two delta operations (for example MODIFIED and REMOVED), or two renames share a source or a target",
    remediation: "Keep exactly one operation per requirement in a change.",
    upstream: ["openspec validate: cross-section conflict"],
  },
  {
    id: "spec/rename-malformed",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "RENAMED entry is missing its FROM or TO line, or the section holds `### Requirement:` blocks that archive never applies",
    remediation:
      "Pair every rename as `- FROM: \\`### Requirement: Old\\`` followed by `- TO: \\`### Requirement: New\\``; put changed requirement text under MODIFIED with the new name.",
    upstream: ["openspec validate: rename pairing"],
  },
  {
    id: "spec/delta-target-missing",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "MODIFIED, REMOVED, or RENAMED names a requirement that the living spec does not contain",
    remediation:
      "Copy the requirement header exactly from the living spec, or use ADDED for new behavior.",
    upstream: ["openspec archive: target requirement not found"],
  },
  {
    id: "spec/delta-added-exists",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary: "ADDED names a requirement that already exists in the living spec",
    remediation: "Use MODIFIED with the full updated block instead.",
    upstream: ["openspec archive: requirement already exists"],
  },
  {
    id: "spec/delta-scenario-loss",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: DELTA,
    summary:
      "MODIFIED block drops scenarios that the living requirement still has, silently deleting accepted behavior",
    remediation:
      "Copy the whole current block, then edit it; remove a scenario only on purpose and say so in the proposal.",
    upstream: ["openspec validate: scenario loss on MODIFIED"],
  },
  {
    id: "spec/removed-without-reason",
    check: "structure",
    severity: "low",
    confidence: "medium",
    layouts: DELTA,
    summary: "REMOVED requirement gives no **Reason** or **Migration**",
    remediation: "State why the behavior goes away and how callers migrate.",
    upstream: ["openspec spec template: removal reason and migration"],
  },
  {
    id: "spec/tasks-missing",
    check: "structure",
    severity: "medium",
    confidence: "high",
    layouts: ALL,
    summary:
      "Change or feature has no tasks.md, so implementation has no checklist",
    remediation:
      "Break the work into small, independently verifiable checkbox tasks (see backstage-spec-tasks).",
    upstream: ["openspec artifact graph: tasks", "spec-kit /speckit.tasks"],
  },
  {
    id: "spec/task-duplicate-id",
    check: "structure",
    severity: "medium",
    confidence: "high",
    layouts: ALL,
    summary: "Two tasks share the same ID (T001 or 1.1)",
    remediation: "Number tasks uniquely and sequentially in execution order.",
    upstream: ["openspec validate: task numbering"],
  },
  {
    id: "spec/feature-missing-spec",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: ["spec-kit"],
    summary: "Spec Kit feature directory has a plan or tasks but no spec.md",
    remediation: "Write spec.md first; plan and tasks derive from it.",
    upstream: ["spec-kit check-prerequisites"],
  },
  {
    id: "spec/spec-kit-missing-section",
    check: "structure",
    severity: "medium",
    confidence: "high",
    layouts: ["spec-kit"],
    summary:
      "Spec Kit spec.md lacks a mandatory section (User Scenarios & Testing, Requirements, Success Criteria)",
    remediation:
      "Add the section; remove optional sections that do not apply rather than marking them N/A.",
    upstream: ["spec-kit spec template: mandatory sections"],
  },
  {
    id: "spec/user-story-missing-priority",
    check: "structure",
    severity: "medium",
    confidence: "high",
    layouts: ["spec-kit"],
    summary: "User story header has no `(Priority: P1)` marker",
    remediation:
      "Prioritize every story so each one is an independently testable slice delivered in order.",
    upstream: ["spec-kit spec template: user story priority"],
  },
  {
    id: "spec/user-story-missing-acceptance",
    check: "structure",
    severity: "medium",
    confidence: "medium",
    layouts: ["spec-kit"],
    summary: "User story has no Given/When/Then acceptance scenario",
    remediation:
      "Add numbered `**Given** ..., **When** ..., **Then** ...` acceptance scenarios.",
    upstream: ["spec-kit spec template: acceptance scenarios"],
  },
  {
    id: "spec/duplicate-id",
    check: "structure",
    severity: "high",
    confidence: "high",
    layouts: ["spec-kit"],
    summary:
      "A requirement or success-criterion ID (FR-001, SC-001) is defined twice",
    remediation: "Keep IDs unique and stable; never renumber accepted IDs.",
    upstream: ["spec-kit analyze: duplication"],
  },
  {
    id: "spec/task-format",
    check: "structure",
    severity: "low",
    confidence: "high",
    layouts: ["spec-kit"],
    summary: "Spec Kit task line lacks a sequential `T###` ID",
    remediation:
      "Write tasks as `- [ ] T001 [P] [US1] Description with file path`.",
    upstream: ["spec-kit tasks template: task format"],
  },
  {
    id: "spec/needs-clarification",
    check: "consistency",
    severity: "high",
    confidence: "high",
    layouts: ALL,
    summary:
      "Unresolved `[NEEDS CLARIFICATION: ...]` marker; planning and implementation must not guess",
    remediation:
      "Resolve it with the owner (backstage-spec-clarify) and record the answer under `## Clarifications`.",
    upstream: ["spec-kit /speckit.clarify", "spec-kit plan gate"],
  },
  {
    id: "spec/unconfirmed-assumption",
    check: "consistency",
    severity: "medium",
    confidence: "high",
    layouts: ALL,
    summary:
      "`[ASSUMPTION: ...]` marker the owner has not yet confirmed or rejected",
    remediation:
      "Ask the owner to confirm or correct it, then replace the marker with the decided statement (or move it to a Decisions Log entry).",
    upstream: ["bmad-method facilitation: assumption tags"],
  },
  {
    id: "spec/placeholder",
    check: "consistency",
    severity: "medium",
    confidence: "medium",
    layouts: ALL,
    summary: "Template placeholder or TODO/TBD/??? left in a spec artifact",
    remediation: "Replace it with the decided content or remove the section.",
    upstream: ["spec-kit analyze: ambiguity (placeholders)"],
  },
  {
    id: "spec/vague-requirement",
    check: "consistency",
    severity: "low",
    confidence: "low",
    layouts: ALL,
    summary:
      "Requirement or success criterion uses an unmeasurable adjective (fast, scalable, intuitive, robust...) with no number",
    remediation:
      "Replace the adjective with a measurable threshold, for example p95 under 300 ms or completes in under 3 minutes.",
    upstream: ["spec-kit analyze: ambiguity (vague adjectives)"],
  },
  {
    id: "spec/requirement-uncovered",
    check: "consistency",
    severity: "medium",
    confidence: "medium",
    layouts: ALL,
    summary:
      "Requirement, user story, or success criterion has no task that covers it",
    remediation:
      "Add a task citing it (`covers: <Requirement name>`, an FR/SC ID, or the `[US#]` label), or move it out of scope.",
    upstream: [
      "spec-kit analyze: coverage gaps",
      "bmad-method trace: uncovered IDs",
    ],
  },
  {
    id: "spec/task-unknown-reference",
    check: "consistency",
    severity: "medium",
    confidence: "high",
    layouts: ALL,
    summary:
      "Task cites a requirement, user story, or ID that the spec does not define",
    remediation:
      "Fix the reference or add the missing requirement to the spec.",
    upstream: [
      "spec-kit analyze: inconsistency",
      "bmad-method trace: dangling covers",
    ],
  },
  {
    id: "spec/constitution-missing",
    check: "consistency",
    severity: "info",
    confidence: "high",
    layouts: ALL,
    summary:
      "No constitution or project principles file, so plans have no explicit gates to check against",
    remediation:
      "Write one with backstage-spec-constitution (`backstage spec init`), or record that the project has none.",
    upstream: ["spec-kit /speckit.constitution"],
  },
  {
    id: "spec/archived-incomplete",
    check: "consistency",
    severity: "low",
    confidence: "high",
    layouts: DELTA,
    summary: "Archived change still has unchecked tasks",
    remediation:
      "Confirm the work shipped, or record why tasks were dropped in the archived proposal.",
    upstream: ["openspec validate --archived"],
  },
];

export function specRuleIds() {
  return SPEC_RULES.map((r) => r.id);
}
export function specRule(id: string) {
  const r = SPEC_RULES.find((x) => x.id === id);
  if (!r) throw Error(`Unknown spec rule: ${id}`);
  return r;
}
