---
name: backstage-load-test
description: Measure an isolated HTTP service using project-local Backstage workflows, verification gates, and evidence.
---

# Measure an isolated HTTP service

## When to use

Measuring HTTP latency, throughput, and error rate against an isolated loopback service.

## Procedure

1. Inspect configured loopback scenarios with `backstage load-test plan`.
2. Use the built-in `loopback-fixture` or a loopback-only (`127.0.0.1` / `localhost` / `[::1]`) scenario configured in `backstage.yaml` `loadTests`.
3. Run `backstage load-test run [--scenario <name> --approve <digest>]` and inspect `backstage load-test report`.
4. Verify zero unexpected HTTP errors and check p50/p95/p99 latency and throughput.

## Gates and approvals

Remote or non-loopback URLs are strictly refused. Custom loopback scenarios require `--approve <digest>`.

## Evidence and exit criteria

`.backstage/performance/load-test.json` recording status counts, error rate, and latency percentiles.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect oha` (upstream content stays in its source repository).
- Local fallback: Requires `oha` on PATH; reports `unavailable` cleanly without running unverified substitutes.
