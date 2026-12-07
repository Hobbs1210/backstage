---
name: backstage-debug
description: Investigate unexpected behavior using project-local Backstage workflows, verification gates, and evidence.
---

# Investigate unexpected behavior

## When to use

Investigating unexpected behavior, intermittent failures, or unclear root causes.

## Procedure

1. Record exact inputs, environment (`backstage doctor`), stack trace, and observed vs expected state.
2. Trace the real execution path with `backstage search` and `backstage trace <symbol>` rather than guessing.
3. Form one falsifiable hypothesis at a time and test it with an isolated probe or failing test.
4. Once root cause is proven, hand off to `backstage-fix` or record findings in a non-empty evidence file.

## Gates and approvals

Keep diagnostic probes read-only or isolated to temporary fixtures; never leave debug artifacts or secrets in the repo.

## Evidence and exit criteria

Confirmed reproduction steps, narrowed root cause with file/line citations, and disproved hypotheses.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Local fallback: Native `rg`/line search and local execution logs provide full traceability offline.
