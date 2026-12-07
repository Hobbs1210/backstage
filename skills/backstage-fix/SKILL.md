---
name: backstage-fix
description: Correct a defect using project-local Backstage workflows, verification gates, and evidence.
---

# Correct a defect

## When to use

Fixing a confirmed defect or regression in code or configuration.

## Procedure

1. Start a task: `backstage workflows start fix --scope "<defect>" --criteria "<regression test passes>"`.
2. Write or capture a minimal failing reproducer that demonstrates the exact broken behavior.
3. Trace the first incorrect state (`backstage search`, `backstage trace`) and apply a surgical root-cause fix.
4. Re-run the reproducer, neighboring tests, and `backstage quality run --approve <digest>`.
5. Complete the task with `backstage workflows complete <id> --evidence <path>`.

## Gates and approvals

Never mask failures with silent catches or skipped assertions; keep changes scoped to the defect.

## Evidence and exit criteria

Before/after reproducer proof and passing regression + quality gate results.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Local fallback: Uses native search and project test runners without requiring external indexers.
