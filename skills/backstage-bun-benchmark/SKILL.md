---
name: backstage-bun-benchmark
description: Measure Bun workloads using project-local Backstage workflows, verification gates, and evidence.
---

# Measure Bun workloads

## When to use

Measuring Bun runtime workloads, startup time, memory usage, or I/O throughput.

## Procedure

1. Confirm Bun version (`backstage doctor`) and isolate the target workload with representative input sizes.
2. Warm the JIT/module cache, run repeated samples, and verify output correctness on every iteration.
3. Track both median runtime, dispersion, heap vs RSS, and backpressure behavior.
4. Compare baseline vs candidate using `backstage performance baseline` / `compare`.

## Gates and approvals

Discard runs with non-zero exits or unverified output; mark high-variance runs `inconclusive`.

## Evidence and exit criteria

Repeated Bun benchmark statistics and saved `.backstage/performance/report.json`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect bun-benchmark` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect bun-benchmark` and use built-in `Bun.nanoseconds()` timing harnesses locally.
