---
name: backstage-find-tests
description: Find tests for a symbol using project-local Backstage workflows, verification gates, and evidence.
---

# Find tests for a symbol

## When to use

Locating existing unit, integration, or contract tests for a symbol or module.

## Procedure

1. Search imports, symbol references, and fixture names with `backstage search <symbol> --path tests` (or repo-wide).
2. Inspect package test scripts via `backstage scan --json` and `backstage quality plan`.
3. Read the matched test assertions to verify whether the behavior is already covered or has gaps.
4. Confirm discovery using the project native test runner.

## Gates and approvals

Read-only search; running test commands requires reviewing the command or `backstage quality run --approve <digest>`.

## Evidence and exit criteria

Exact test file paths, matching test names, and coverage gap notes.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect ripgrep` (upstream content stays in its source repository).
- Local fallback: Native `rg` / line search finds test files without external indexers.
