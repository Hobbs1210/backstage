---
name: backstage-benchmark
description: Measure command runtime using project-local Backstage workflows, verification gates, and evidence.
---

# Measure command runtime

## When to use

Measuring command or workload execution time with repeatable statistical samples.

## Procedure

1. Inspect available scenarios with `backstage benchmark list` (includes built-in `synthetic-startup` plus `backstage.yaml` `benchmarks`).
2. Verify warmup count, repetition count, and correctness of the benchmarked command.
3. Capture a baseline (`backstage performance baseline --scenario <name> [--approve <digest>]`) and compare after changes (`backstage performance compare --scenario <name>`).
4. Inspect dispersion and verdict (`pass`, `fail`, `inconclusive`) in `backstage performance report`.

## Gates and approvals

Custom `backstage.yaml` benchmarks require `--approve <digest>` from `backstage performance plan`. Failed commands invalidate the run.

## Evidence and exit criteria

`.backstage/performance/baseline.json` and `report.json` with median, dispersion, and environment metadata.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect hyperfine` (upstream content stays in its source repository).
- Local fallback: Install `hyperfine` (`backstage install hyperfine` or system package manager); Backstage reports `unavailable` honestly when absent.
