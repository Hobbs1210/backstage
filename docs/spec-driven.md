<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="skills.md">Skills &amp; Presets</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="integrations.md">Integrations</a></p>

# Spec-Driven Development

Backstage helps teams agree on behavior before writing code, then keeps the code and the agreed specs in step. The engine and skills are first-party and run with no external tool installed; six pinned upstream methods serve as references. It has four parts:

- a native engine (`backstage spec`) with 39 rules in two checks, structure and consistency. It reads three on-disk layouts: Backstage (`specs/`), and, for compatibility, OpenSpec (`openspec/`) and Spec Kit (`.specify/` plus `specs/NNN-feature/`). It also scaffolds changes without overwriting anything and merges accepted deltas into the specs of record only with a reviewed, journaled archive;
- 16 built-in skills in the `spec` domain covering the whole track: a router, interview, brainstorm, constitution, glossary, PRD, propose, clarify, design, tasks, analyze, implement, verify, correct-course, baseline, and archive;
- six pinned upstream methods, which stay in their own repositories: OpenSpec, Spec Kit, BMad Method, Matt Pocock skills, interview-me, and Superpowers;
- integration points in quality gates, MCP, managed instructions, a read-only adversarial reviewer sub-agent, detected profiles, presets, and the existing router skills.

> [!IMPORTANT]
> Static checks confirm structure and traceability. They do not show that the specified behavior is correct or implemented. Behavior is verified with tests and `backstage-spec-verify`, and every evidence pack says so.

## Quick start

```sh
backstage spec status                      # layouts, specs of record, active changes, next step
backstage spec init --dry-run              # plan specs/constitution.md, glossary.md, README.md
backstage spec init --apply
backstage spec new add-csv-export --capability reports --apply
backstage spec validate add-csv-export --strict   # structure: requirements, scenarios, delta operations
backstage spec analyze add-csv-export --strict    # consistency: clarifications, assumptions, placeholders, coverage
backstage spec archive add-csv-export      # preview the merge and its approval digest
backstage spec archive add-csv-export --apply --approve <digest>   # after the owner approves
backstage spec evidence                    # Markdown + JSON pack in .backstage/spec/
backstage recover --apply                  # roll back an interrupted archive (also spec recover)
```

`status`, `validate`, `analyze`, and `rules` are always read-only. `init` and `new` only plan unless `--apply` is given, and they never overwrite existing files. `archive` rewrites the specs of record, so it needs the digest from its own preview, recomputes the plan under the writer lock, and journals every step.

## Layouts

| Layout | Specs of record | Changes | Principles | Archive |
| --- | --- | --- | --- | --- |
| Backstage (`spec.root`, default `specs`) | `specs/capabilities/<capability>/spec.md` | `specs/changes/<id>/` with `proposal.md`, `design.md`, `tasks.md`, `specs/<capability>/spec.md` | `specs/constitution.md`, `specs/glossary.md` | `specs/changes/archive/YYYY-MM-DD-<id>/` |
| OpenSpec-compatible | `openspec/specs/<capability>/spec.md` | `openspec/changes/<id>/` (same files, optional `.openspec.yaml`) | `openspec/config.yaml` or `openspec/project.md` | `openspec/changes/archive/YYYY-MM-DD-<id>/` |
| Spec Kit-compatible | none (each feature is self-contained) | `specs/NNN-feature/` with `spec.md`, `plan.md`, `tasks.md`, research, data model, contracts | `.specify/memory/constitution.md` | not delta-based: mark the feature complete |

Every detected layout is read in place; none is converted into another. Set `spec.layout` to restrict Backstage to one layout. `backstage scan` adds the `spec`, `openspec`, and `spec-kit` profiles when it detects these layouts (honoring `spec.root` for the Backstage layout). Those profiles pin the matching upstream references. They are repository-level profiles and do not create a package boundary.

### Requirement grammar (Backstage and OpenSpec-compatible layouts)

```markdown
## ADDED Requirements

### Requirement: CSV export
The system SHALL export a monthly summary as CSV within 5 seconds for up to 10000 charges.

#### Scenario: Export a month
- **WHEN** an owner exports a month as CSV
- **THEN** the file has one row per charge with date, description, and amount

## MODIFIED Requirements      (whole block copied, header identical, scenarios kept)
## REMOVED Requirements       (header plus **Reason** and **Migration**)
## RENAMED Requirements
- FROM: `### Requirement: Summary access`
- TO: `### Requirement: Owner-only summary access`
```

Requirement headers are exactly `### Requirement: <name>` and are matched case-sensitively, as in OpenSpec. A misspelled or mis-cased level-3 header (`### Requirment: C`, `### requirement: E`, `### Requirement - D`), or any other level-3 subheading inside a delta section, is a high `spec/requirement-header-malformed` finding, because it would silently end the block above it. A requirement block ends at the next header of level 3 or less, at a thematic break (`---`), or, at the end of the file, before trailing link reference definitions; trailing blank lines and HTML comments stay outside the block. So a footer after `---` is never part of the last requirement, and notes after `---` in a delta are never merged. Under `## RENAMED Requirements` only FROM/TO lines count; a `### Requirement:` block there is a `spec/rename-malformed` finding and is not applied. Two renames that share a source or a target are a `spec/delta-conflict`.

A delta for a capability that has no spec of record yet should start with `## Purpose`, which becomes the new capability's Purpose on archive, Markdown included (subheadings and fenced code are kept). For a capability that already has a spec of record, a delta's Purpose is not applied; it is reported as a medium `spec/delta-purpose-ignored` finding, so edit the spec of record's Purpose directly instead.

Tasks are checkboxes under any list marker (`- [ ] 1.1 ...`, `* [ ]`, `+ [ ]`, `1. [ ]`, `1) [ ]`), done only when `[x]` or `[X]`. Every other state, including `[-]` (cancelled), `[~]`, `[/]`, and `[>]`, counts as open and blocks archive; Backstage does not interpret cancellation, so strike a dropped task through instead (see below). A task can cite what it covers with `(covers: CSV export, Monthly summary)`, which turns on requirement-to-task coverage; dependencies go outside the parentheses (`after 1.2`). A task superseded during re-planning is struck through (`- [ ] ~~1.3 Old task~~ superseded by 2.1`) and no longer counts as open. In the Spec Kit-compatible layout, tasks are written `- [ ] T001 [P] [US1] Description with file path`, and coverage is computed from the `[US#]` labels and `FR-###` IDs.

Fenced code follows CommonMark: a fence opens with three or more backticks or tildes indented at most three spaces relative to its container (so fences nested in list items count), and closes only on the same character, at least as long, with no info string; a fence in a list item also ends with the item. Fenced code, HTML comments, balanced inline code spans, and link text are ignored by every rule, so examples and message formats are never parsed as content. Clarification and assumption markers are found even inside quotes and on lines with an unmatched backtick, so an inch mark or a stray quote never hides one; quoted words such as "TODO" are still treated as mentions by the placeholder rule. A UTF-8 byte order mark is ignored when parsing and kept when a file is rewritten. An unclosed fence or comment is a high `spec/unclosed-block` finding, because it hides every header after it. A single parser serves validation, analysis, and archive, so validation never accepts something the merge would mishandle.

## Rules

Run `backstage spec rules` for the full catalog with layouts and upstream equivalents.

| Check | Rules |
| --- | --- |
| `structure` (31) | Fences and comments must be closed. Requirements need a `#### Scenario:` (wrong-level or bold-bullet scenarios are flagged) and SHALL/MUST in the body, at most 500 characters. Scenarios need WHEN/GIVEN and THEN. Also checked: duplicate requirements; missing or placeholder Purpose; delta headers in a spec of record; a missing proposal, Why, or What Changes; a change without deltas (unless `skip_specs: true`); unknown delta sections and stray requirements; malformed or misspelled requirement headers; cross-operation conflicts and renames sharing a source or target; malformed renames and requirement blocks under RENAMED; a delta Purpose for an existing capability; file or folder names with `:`, `\`, or control characters, which are skipped rather than read; MODIFIED, REMOVED, or RENAMED targets missing from the spec of record; ADDED requirements that already exist; MODIFIED blocks that drop existing scenarios; REMOVED without a reason; missing `tasks.md`; duplicate task IDs. For Spec Kit-compatible features: a feature without `spec.md`, missing mandatory sections, stories without a priority or Given/When/Then, duplicate FR/SC IDs, and task lines without `T###` |
| `consistency` (8) | Unresolved `[NEEDS CLARIFICATION: ...]` markers; unconfirmed `[ASSUMPTION: ...]` markers; placeholders (`TODO`, `TBD`, `???`, `[PLACEHOLDER]`, `<value>`) where they stand in for content; unmeasurable adjectives (fast, scalable, intuitive, ...) in requirements without a number (extend the list with `spec.vagueTerms`); requirements, stories, or FR IDs that no task covers, and tasks citing unknown ones; a missing constitution (info); archived changes with unchecked tasks |

Severity follows the kit-wide scale. Scans fail at `high` by default; `spec.failOn` changes the threshold, and `--strict` or `spec.strict: true` fails at `medium`. The spec skills treat a `--strict` pass of both checks as the readiness gate, and `backstage spec status` keeps pointing at the remaining findings until it is reached. Accepted findings go in `spec.suppressions`; each entry needs a reason and an expiry date, and expired entries are reported.

When tasks carry no coverage references, coverage is listed under `notEvaluated` rather than reported as a pass.

## Archive

`backstage spec archive <change>` applies each capability delta in a fixed order: RENAMED, then REMOVED, MODIFIED, and ADDED.

- Only the touched requirement blocks change; every other byte of the file is preserved: each line's own line ending, a byte order mark, blank-line runs around replaced blocks, sections that are not requirements (such as `## Notes`), footers after `---`, link reference definitions, and the file ending (including a missing final newline). New lines use the file's dominant line ending. ADDED requirements go after the last requirement of `## Requirements`, before any footer.
- New capabilities get a skeleton whose Purpose comes from the delta. When the delta has none, a TBD placeholder is used, which the next validation reports.
- Files move to the dated archive by rename, so binary attachments and file modes are preserved, and empty folders are removed.

These conditions block an archive: unchecked tasks; any high finding (structure or consistency, such as an unresolved clarification marker or a misspelled delta header) in the change or in a spec of record it touches, always computed with both checks whatever `spec.checks` or `--check` selects; merge conflicts; a delta outside a capability folder (`specs/spec.md`); symlinks, special files, or names Backstage cannot move safely in the change folder; an existing archive destination; or an earlier interrupted archive.

The approval digest covers the destination, the content of every spec of record before and after the merge, and the content of every moved file. Any edit after the preview invalidates it, even one inside a block the merge replaces. Track the archive under the `architecture`-mode `spec-archive` workflow, which the owner approves in an interactive terminal before the archive is applied.

The archive is journaled like other Backstage writes. Before anything changes, `.backstage/spec/archive-pending.json` records each spec of record's previous and new content and every planned move. If any step fails, the archive rolls back automatically: moved files return to the change folder and the specs get their previous content. If the process dies mid-archive, `backstage spec status` reports the interrupted archive, further archives are blocked, and `backstage recover --apply` (or `backstage spec recover --apply`) rolls it back. Recovery refuses, changing nothing, when a file was edited after the interruption, so later work is never overwritten, and when the journal names a path where that archive could not have written: the source must be `<layout>/changes/<change>`, the destination `<layout>/changes/archive/YYYY-MM-DD-<change>`, every spec a `spec.md` under that layout's specs folder, and every move must map a file of the change to the same path in the destination.

## The skill track

`backstage-spec` sizes the work by blast radius and picks the lightest track that keeps decisions explicit:

| Track | When | Skills |
| --- | --- | --- |
| Quick | No observable behavior change | `backstage-task` (`quick` mode), no spec |
| Change | Bounded change in one capability | propose → clarify → tasks → analyze → implement → verify → archive |
| Feature | New capability or several capabilities | interview → brainstorm → PRD → propose → clarify → design → tasks → analyze → implement → verify → archive |
| Initiative | Several features or teams | interview and PRD, check against the constitution, then one feature track per change |
| Brownfield | Touching a capability with no spec | baseline the touched capability first, then the change track |

| Skill | Purpose | Upstream |
| --- | --- | --- |
| `backstage-spec` | Route spec-driven work | `openspec` |
| `backstage-spec-interview` | Interview one question at a time, with a coverage map, recommended answers, pushback, hard blocks, and a stable Decisions Log | `interview-me` |
| `backstage-spec-brainstorm` | Compare two or three approaches, then a design approval gate and a builder check | `superpowers` |
| `backstage-spec-constitution` | Testable, versioned principles and gates | `spec-kit` |
| `backstage-spec-glossary` | Ubiquitous language with avoided synonyms and drift checks | `mattpocock-skills` |
| `backstage-spec-prd` | Brief and thin PRD with prioritized stories, FR/SC IDs, assumptions, and a slice map | `bmad-method` |
| `backstage-spec-propose` | Change proposal with delta specs | `openspec` |
| `backstage-spec-clarify` | At most five prioritized questions, a dated Clarifications log, and explicit deferrals | `spec-kit` |
| `backstage-spec-design` | Technical design or plan, research, data model, contracts, and a constitution check | `spec-kit` |
| `backstage-spec-tasks` | Vertical, verifiable, traceable tasks | `mattpocock-skills` |
| `backstage-spec-analyze` | Six-pass readiness review and verdict | `spec-kit` |
| `backstage-spec-implement` | Test-first, task by task, checked off with evidence | `superpowers` |
| `backstage-spec-verify` | Completeness, correctness, and coherence, with a primed and a blind pass | `openspec` |
| `backstage-spec-correct-course` | Re-plan a mid-flight scope change while keeping IDs and finished work visible | `bmad-method` |
| `backstage-spec-baseline` | Specify current behavior of touched capabilities with characterization tests | `openspec` |
| `backstage-spec-archive` | Owner-approved, journaled merge into the specs of record | `openspec` |

Planning phases record their decisions in the change's files. Only the phases that change code or the specs of record track a task: `spec-implement` (completed with the verification report) and `spec-archive` (approved by the owner before the archive runs).

The router skills hand off to this family:

- `backstage-task` routes spec, PRD, proposal, and ambiguous feature requests to it;
- `backstage-plan` and `backstage-feature` start from an approved change;
- `backstage-review` adds a separate spec axis;
- `backstage-test` maps each scenario to the test that proves it;
- `backstage-resume` reads `backstage spec status`;
- `backstage-release` requires verified, archived changes;
- `backstage-architecture` captures boundary changes as spec changes.

## Integration

- **Configuration**: an optional `spec` block in `backstage.yaml`, covered by `schemas/config.schema.json`:

  ```yaml
  spec:
    layout: backstage        # backstage | openspec | spec-kit (default: every detected layout)
    root: specs              # Backstage layout root (also used by backstage scan detection)
    gate: true               # add a "spec" gate to backstage quality run
    failOn: high
    strict: false
    vagueTerms: [snappy]
    suppressions:
      - rule: spec/vague-requirement
        path: specs/capabilities/legacy/**
        reason: Legacy wording kept until the rewrite change lands
        expires: 2027-06-30
  ```

  `backstage config validate` rejects unknown spec suppression rules. `spec.root` must be a project-relative folder (no absolute path, `..`, `:`, `\`, or empty segment); otherwise every spec command stops with a configuration error.
- **Quality gate**: `spec.gate: true` adds a `spec` gate that runs both checks.
- **MCP**: the read-only `spec_status` tool accepts a `kind` of `status`, `validate`, `analyze`, or `rules`, an optional `change`, and a `limit`. All 16 skills are also exposed as prompts.
- **Managed instructions**: with a `spec` block, synced `AGENTS.md` gains a spec-driven rule: interview, propose, validate and analyze, implement approved tasks, verify, and archive only by digest.
- **Sub-agent**: with `subagents: true`, sync emits the read-only `backstage-spec-reviewer` for Claude Code, Copilot, and Codex. It is an adversarial reviewer that looks for what is missing. Record independent review only when it actually ran.
- **Presets**: `spec` (the 16 skills plus `backstage-review` and `backstage-adr`). `fullstack` and `backend` include the `backstage-spec` router.

## Upstream references

| ID | Repository | License | What Backstage takes from it |
| --- | --- | --- | --- |
| `openspec` | [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec/tree/7413e4142d8e1639f03dd718f654b771cc2b874d) | MIT | Living specs plus change deltas, the requirement and scenario grammar, validation rules, merge order, archive layout, and verification dimensions |
| `spec-kit` | [github/spec-kit](https://github.com/github/spec-kit/tree/2a559c5e4517902884f021ca1b0d2cbfd6226c09) | MIT | Constitution gates, prioritized user stories with FR/SC IDs, capped clarification markers and the clarify loop, plan artifacts, the task line format, and the six-pass analysis |
| `bmad-method` | [bmad-code-org/BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD/tree/c978bf8542c3f13f734dc70356266d40514c3a94) | MIT; trademark notice in `TRADEMARK.md` | Scale by blast radius, the PRD as a decision contract, assumption tags, re-planning on scope change, readiness standards, and adversarial review. The BMad names are trademarks of BMad Code, LLC and are not used by Backstage skills |
| `mattpocock-skills` | [mattpocock/skills](https://github.com/mattpocock/skills/tree/e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1) | MIT | Rounds of questions with recommended answers, splitting facts from decisions, a living glossary and the ADR test, tracer-bullet tasks with blocking edges, seam-first TDD, and two-axis review |
| `interview-me` | [Sorbh/interview-me](https://github.com/Sorbh/interview-me/tree/ad9e1a886396095989d05381519bc479df01db87) | MIT | One question at a time, a visible coverage map as the stopping rule, pushback, security hard blocks, a stable Decisions Log, and the primed and blind drift audit |
| `superpowers` | [obra/superpowers](https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7) | MIT | Approaches before design, the design approval gate, the builder check, the plan header with review focus, test-first tasks, and verification before completion |

Backstage's skills are original MIT-licensed text; no upstream prose or templates are copied. None of the six bundles is staged (`bundlePolicy.allowStage: false`), because each depends on its own CLI, installer, host-specific tools, or plugin composition. Install them through their native routes when you want them alongside Backstage: `backstage plugins plan mattpocock-skills --agent claude` and `backstage plugins plan interview-me --agent claude`; OpenSpec and Spec Kit come from their own CLIs.

## Limits

- Coverage is evaluated only when tasks cite requirements, stories, or IDs; otherwise it is listed as not evaluated.
- Vague-term detection is a low-confidence heuristic. Tune it with `spec.vagueTerms` or reasoned suppressions.
- Spec Kit-compatible features are checked for structure and coverage, but nothing is merged, because the layout keeps no specs of record.
- In OpenSpec-compatible folders, configurable schemas and `.openspec.yaml` keys other than `skip_specs` are not interpreted.
- Archive recovery rolls back; it does not resume a half-finished archive.
- A footer paragraph after the last requirement belongs to that requirement unless a heading or a thematic break (`---`) separates it; link reference definitions at the end of a file never do. Link definitions written at the end of a delta are not merged.
