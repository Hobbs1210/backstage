---
name: backstage-optimize
description: Improve measured performance using project-local Backstage workflows, verification gates, and evidence.
---

# Improve measured performance

## When to use

Improving latency, throughput, memory usage, or startup cost for a concrete workload.

## Procedure

1. Define the target workload and correctness invariant; start a task via `backstage workflows start optimize`.
2. Capture a reproducible baseline with `backstage performance baseline` (or a configured `benchmarks` scenario).
3. Apply one justified optimization at a time and re-verify correctness tests.
4. Compare with `backstage performance compare` and verify improvement exceeds noise/dispersion thresholds.
5. Record before/after metrics and complete the task with evidence.

## Gates and approvals

Custom benchmark scenarios require reviewing `backstage performance plan` and supplying `--approve <digest>`.

## Evidence and exit criteria

Saved `.backstage/performance/baseline.json` and `report.json` showing statistically clear improvement with passing tests.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect hyperfine` (upstream content stays in its source repository).
- Local fallback: Built-in `synthetic-startup` and local timing probes work when `hyperfine` is not installed.
