---
name: backstage-test
description: Find and run relevant tests using project-local Backstage workflows, verification gates, and evidence.
---

# Find and run relevant tests

## When to use

Discovering, running, or authoring tests for a change or module.

## Procedure

1. Discover package test runners and scripts via `backstage scan --json` and `backstage quality plan`.
2. Locate existing test files and fixtures for the touched symbols (`backstage-find-tests`).
3. Add focused tests covering both the public happy path and key failure/boundary paths.
4. Run the targeted suite and then `backstage quality run --approve <digest>` to verify full project health. Before trusting a green run, check `backstage hygiene scan --check debt --json` for focused (`.only`) or newly skipped tests. For spec-driven changes, read the change's delta specs (`backstage spec status <change> --json` lists their capabilities under `artifacts.deltas`; they live in `specs/<capability>/spec.md` inside the change), map each `#### Scenario:` to the test that proves it, and report scenarios with no test.

## Gates and approvals

Never execute untrusted repo scripts without reviewing `backstage quality plan` and supplying `--approve <digest>`.

## Evidence and exit criteria

Exact test command executed, pass/fail counts, and `.backstage/quality/report.json`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Local fallback: Supports JS/TS (Bun, Vitest, Jest), .NET, Rust, Go, Python, and custom `backstage.yaml` gates.
