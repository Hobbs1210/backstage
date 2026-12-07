---
name: backstage-performance-regression
description: Evaluate a performance regression using project-local Backstage workflows, verification gates, and evidence.
---

# Evaluate a performance regression

## When to use

Evaluating whether a change introduced a statistically meaningful performance regression.

## Procedure

1. Confirm matched workload, tool versions, and hardware between baseline and candidate runs.
2. Run `backstage performance compare [--scenario <name>]` against the stored baseline.
3. Inspect absolute delta, percentage change, sample spread, and `regressionPercent` budget from `backstage.yaml`.
4. Treat `inconclusive` (high dispersion) separately from `fail` (confirmed regression) and gather cleaner samples before deciding.

## Gates and approvals

Do not ignore confirmed regressions (`status: "fail"`); either fix the regression or document an approved budget change.

## Evidence and exit criteria

`backstage performance report` JSON output with exact baseline/candidate medians, spread, and verdict.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect hyperfine` (upstream content stays in its source repository).
- Local fallback: Backstage regression policy evaluator runs completely offline on saved JSON samples.
