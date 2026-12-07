---
name: backstage-refactor
description: Restructure code while preserving behavior using project-local Backstage workflows, verification gates, and evidence.
---

# Restructure code while preserving behavior

## When to use

Restructuring code for clarity, maintainability, or modularity while preserving external behavior.

## Procedure

1. Map all consumers and public contracts via `backstage impact <symbol>` and `backstage search <symbol>`.
2. Verify existing characterization and integration tests pass before making structural edits. Run `backstage hygiene scan --check dead-code,duplicates --json` on the area: remove proven dead code through `backstage-hygiene-cleanup` instead of restructuring it, and consolidate clones per `backstage-hygiene-duplication`.
3. Apply incremental, behavior-preserving edits without mixing unrelated feature changes.
4. Re-run `backstage quality run --approve <digest>` and confirm external interfaces and test assertions remain green.

## Gates and approvals

If a public contract or schema must change, escalate to `backstage-architecture` before editing.

## Evidence and exit criteria

Pre- and post-refactor test pass comparison and zero unintended public API diff.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Local fallback: Use native exact/regex search to verify all call sites when graph indexing is unavailable.
