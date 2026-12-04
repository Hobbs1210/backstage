---
name: backstage-hygiene-duplication
description: Measure copy-paste duplication with exact token-clone detection and a duplication threshold, then consolidate only clones whose copies change for the same reason. Use when asked to find duplicated code, run jscpd, set a duplication budget in CI, or DRY up repeated logic.
---

# Measure and consolidate duplicated code

## When to use

Measuring duplication before a refactor, adding a duplication gate, reviewing a change that copies code, or deciding which clones are worth merging.

## Procedure

1. Run `backstage hygiene scan --check duplicates --json`. Read `duplicates.percentage`, `duplicates.languages`, and each `duplicate-code` finding (the later copy, with `related` pointing at the first). Defaults follow jscpd (50 tokens, 5 lines); override with `hygiene.duplicates` or `.jscpd.json`, and set `hygiene.duplicates.threshold` to fail above a percentage.
2. Read both fragments in full and list every difference before deciding.
3. Consolidate only when the copies change for the same reason. Skip and record why when shapes match but meaning differs, the code is intentional boilerplate (DTOs, route tables, fixtures, config), it is generated, the shared abstraction would need a vague name, or the clone is small. Use the smallest construct, parameterize only values that actually differ, and turn a repeated literal into one named constant.
4. Update every call site, not just the two reported, through `backstage-refactor`; keep caller tests green.
5. Re-run with the same settings and compare percentages. For renamed or near-miss clones, use the upstream detector when installed: `jscpd --reporters json --output .backstage/hygiene/jscpd --silent .` (add `--ignore-identifiers` or `--similarity` for type-2/3 passes; do not gate CI on those) or `fallow dupes --format json --quiet --no-cache`.
6. Mark intentional duplicates with `jscpd:ignore-start` / `jscpd:ignore-end` (honored natively) or a reasoned, expiring suppression.

## Gates and approvals

Measurement is read-only. Consolidation is a behavior-preserving refactor: escalate to `backstage-architecture` if a shared module crosses a boundary or changes a public contract.

## Evidence and exit criteria

Before and after duplication percentage with identical settings, the clone pairs merged and skipped (with reasons), and passing caller tests.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect jscpd` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene scan --check duplicates` detects exact clones per language family natively, ignoring comments, whitespace, and import plumbing.
