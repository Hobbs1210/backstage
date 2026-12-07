---
name: backstage-spec-propose
description: Propose a behavior change as a reviewable change folder — a proposal with why, what changes, affected capabilities, and impact, plus delta specs that ADD, MODIFY, REMOVE, or RENAME requirements, each with SHALL/MUST text and WHEN/THEN scenarios, validated before design and tasks. Use when asked to propose or spec a change, write requirements or acceptance scenarios, or update specs for a feature or fix.
---

# Propose a change with spec deltas

## When to use

Any change to observable behavior in a repository that keeps specs, or the first concrete step after an interview or PRD.

## Procedure

1. Read the specs of record for the capabilities involved (`backstage spec status`, then the `spec.md` files it lists) and the code paths (`backstage context`, `backstage trace <symbol>`).
2. Scaffold: `backstage spec new <change-id> --capability <capability> --dry-run`, then `--apply`. IDs are kebab-case verbs (`add-csv-export`, `remove-legacy-pdf`). The command never overwrites an existing change.
3. Write `proposal.md`: `## Why` (the problem and evidence, 50 to 1000 characters), `## What Changes` (bulleted, **BREAKING** marked), the new and modified capabilities, `## Impact` (code, APIs, data, operators, docs), and what is out of scope.
4. Write one delta per capability under `specs/<capability>/spec.md`:
   - `## ADDED Requirements` for new behavior.
   - `## MODIFIED Requirements` with the whole current block copied from the spec of record, the header text identical, every existing scenario kept unless its removal is intended and stated in the proposal, then edited.
   - `## REMOVED Requirements` with `**Reason**` and `**Migration**`.
   - `## RENAMED Requirements` as `- FROM: \`### Requirement: Old\`` and `- TO: \`### Requirement: New\``.
   - Write every header exactly `### Requirement: <name>` (case-sensitive, with the colon) and keep other `###` subheadings out of delta sections; a near miss silently ends the block above it, so validation reports it as high. RENAMED takes only FROM/TO lines: put changed text under MODIFIED with the new name. Separate any closing notes with `---`, which keeps them out of the merge.
5. Make each requirement one observable behavior stated with SHALL or MUST in its body (under 500 characters), named with glossary terms, with at least one `#### Scenario:` using `- **WHEN**` and `- **THEN**` bullets. Cover the success path, each failure path, and the edge cases from the interview.
6. For a capability that has no spec of record yet, start its delta with `## Purpose` (at least 50 characters) so archive creates the capability with a real Purpose. Leave Purpose out of deltas for existing capabilities: archive does not apply it, and validation reports it.
7. Run `backstage spec validate <change-id> --strict` until it reports `pass`, then `backstage spec analyze <change-id>`; send clarification markers and assumptions to `backstage-spec-clarify`.
8. For a tooling-only change with no behavior impact in the OpenSpec layout, declare `skip_specs: true` in `.openspec.yaml` and say why in the proposal instead of inventing requirements.

## Gates and approvals

The owner reviews and approves the proposal and deltas before design, tasks, or code. Writes stay inside the change directory; the specs of record change only through `backstage-spec-archive`.

## Evidence and exit criteria

A change folder with proposal, deltas, and a `pass` from `backstage spec validate <change-id> --strict`. Exit when the owner has approved the proposal.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect openspec` (upstream content stays in its source repository).
- Local fallback: `backstage spec new` scaffolds Backstage, OpenSpec, and Spec Kit layouts, and `backstage spec validate` enforces the delta grammar offline.
