---
name: backstage-spec-baseline
description: Capture the current behavior of an existing capability as baseline specs before changing it — read the code and tests, write observed behavior as SHALL requirements with WHEN/THEN scenarios backed by characterization tests, mark uncertainties, and land it as a reviewed no-behavior-change proposal. Use in brownfield codebases without specs, before the first spec-driven change to a capability, or when asked to document what a module currently does as a spec.
---

# Capture existing behavior as baseline specs

## When to use

A change will touch a capability that has no spec of record yet. Baseline only the capabilities the next change touches, never the whole system at once.

## Procedure

1. Pick the capability and its boundary with `backstage map architecture`, `backstage trace <symbol>`, `backstage contracts`, and `backstage-find-tests`. The live code and its tests are the truth; the baseline records contracts and behavior, not a prose tour of the code.
2. Create a change for it: `backstage spec new baseline-<capability> --capability <capability> --apply` (for a nested capability such as `billing/invoices`, replace `/` with `-` in the change ID: `baseline-billing-invoices`). State in the proposal that it introduces no behavior change, and start the delta with `## Purpose` (at least 50 characters) describing what the capability is for.
3. Write observed behavior as `## ADDED Requirements` with SHALL statements and `#### Scenario:` cases derived from existing tests, routes, and error handling. Cite where each behavior lives in an HTML comment (`<!-- source: src/x.ts:42 -->`) so reviewers can check it.
4. Mark behavior you could not confirm `[NEEDS CLARIFICATION: ...]` and ask the owner whether it is intended or a bug. Record a bug as a bug; never bless it into the spec silently.
5. Where a scenario has no test, add a characterization test as a task that pins current behavior without changing it.
6. Add discovered domain terms to the glossary, run `backstage spec validate` and `backstage spec analyze`, have the owner confirm it describes reality, then archive it with `backstage-spec-archive` before proposing the real change.

## Gates and approvals

Baselining changes no application behavior; characterization tests must pass against unmodified code. The owner confirms the baseline matches intended behavior before it becomes the spec of record.

## Evidence and exit criteria

An archived baseline change for each touched capability, characterization tests for previously untested scenarios, and a clean `backstage spec validate`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect openspec` (upstream content stays in its source repository).
- Related pinned reference: `backstage registry inspect bmad-method`.
- Local fallback: Native architecture map, trace, contracts, and find-tests support discovery; `backstage spec new` and `backstage spec archive` work offline.
