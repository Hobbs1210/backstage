---
name: backstage-dotnet-performance
description: Profile .NET workloads using project-local Backstage workflows, verification gates, and evidence.
---

# Profile .NET workloads

## When to use

Profiling .NET workloads, GC pressure, allocations, or async bottlenecks.

## Procedure

1. Confirm `.NET` projects and target frameworks via `backstage scan --json`.
2. Record Release build configuration, runtime version, and GC mode before capturing numbers.
3. Choose bounded counters or BenchmarkDotNet runs matching the hypothesis; bound trace duration and scrub sensitive data.
4. Validate improvements with `dotnet test` and repeatable Release benchmarks.

## Gates and approvals

Never benchmark Debug builds or commit raw diagnostic dumps containing secrets/PII.

## Evidence and exit criteria

Release benchmark output, runtime metadata, and verified `dotnet test` pass.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect dotnet-performance` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect dotnet-performance` for pinned profiling guidance.
