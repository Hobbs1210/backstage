---
name: backstage-find-duplicates
description: Investigate duplicate behavior using project-local Backstage workflows, verification gates, and evidence.
---

# Investigate duplicate behavior

## When to use

Detecting duplicated logic, divergent helpers, or structural copy-paste before consolidation.

## Procedure

1. For exact copy-paste, run `backstage hygiene scan --check duplicates --json` and hand measurement and consolidation decisions to `backstage-hygiene-duplication`. This skill covers behavior duplicated with different code, which token clone detection misses.
2. Search candidate patterns using `backstage search "<pattern>" --mode structural` (or `semantic`/`regex`).
3. Compare inputs, edge cases, error handling, and caller contracts across all candidates.
4. Verify whether apparent duplicates intentionally diverge before merging them.
5. If consolidating, follow `backstage-refactor` and keep all caller tests green.

## Gates and approvals

Read-only discovery; do not consolidate without verifying identical behavior across all callers.

## Evidence and exit criteria

List of duplicate sites with behavioral comparison and consolidation recommendation.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect ast-grep` (upstream content stays in its source repository).
- Local fallback: Falls back to native regex/text search when `ast-grep` or CocoIndex are absent; `backstage hygiene scan --check duplicates` detects exact clones offline.
