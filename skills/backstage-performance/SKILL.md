---
name: backstage-performance
description: Route a performance investigation using project-local Backstage workflows, verification gates, and evidence.
---

# Route a performance investigation

## When to use

Routing a performance investigation to the right profiler, benchmark, or load-testing workflow.

## Procedure

1. Run `backstage scan --json` and `backstage doctor` to identify detected runtimes and installed performance tools.
2. Clarify the concrete symptom (latency, throughput, memory, startup, browser, DB) and target workload.
3. Route to the matching specialist skill (`backstage-benchmark`, `backstage-load-test`, `backstage-web-quality`, `backstage-dotnet-performance`, `backstage-bun-benchmark`, `backstage-sql-performance`).
4. Compare equivalent baseline and candidate runs via `backstage performance compare`.

## Gates and approvals

Reject noisy or errored runs; enforce loopback-only targets for load tests.

## Evidence and exit criteria

Chosen measurement plan, workload definition, and reproducible metric artifacts in `.backstage/performance/`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect hyperfine` (upstream content stays in its source repository).
- Local fallback: Falls back to Backstage built-in `synthetic-startup` and `loopback-fixture` diagnostics.
