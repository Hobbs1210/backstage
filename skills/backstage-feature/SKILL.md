---
name: backstage-feature
description: Implement a feature using project-local Backstage workflows, verification gates, and evidence.
---

# Implement a feature

## When to use

Implementing a scoped product or library feature end-to-end.

## Procedure

1. Start a task: `backstage workflows start feature --scope "<scope>" --criteria "<observable outcome>"`. If `backstage spec status` shows a spec layout, or the feature's behavior is not yet agreed, run it through `backstage-spec` instead: the approved change is implemented with `backstage-spec-implement`, which tracks its own `spec-implement` task, so do not also start a `feature` task.
2. Search existing implementations and callers (`backstage search`, `backstage impact`) to reuse established patterns.
3. Implement the smallest complete vertical slice while preserving unrelated files and host settings.
4. Inspect `backstage quality plan`, approve and run `backstage quality run --approve <digest>`, and verify targeted + integration tests.
5. For spec-driven changes, verify against the scenarios with `backstage-spec-verify` and merge with `backstage-spec-archive`.
6. Record non-empty verification evidence and run `backstage workflows complete <id> --evidence <path>`.

## Gates and approvals

Project scripts only run via `backstage quality run --approve <digest>` after reviewing the manifest-bound plan.

## Evidence and exit criteria

Passing test and quality report (`.backstage/quality/report.json`) plus a concise evidence file referencing verified outputs.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Local fallback: Run ecosystem test/lint commands directly if a custom gate is not configured in `backstage.yaml`.
