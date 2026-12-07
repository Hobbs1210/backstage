---
name: backstage-adr
description: Record an architecture decision using project-local Backstage workflows, verification gates, and evidence.
---

# Record an architecture decision

## When to use

Recording a consequential architectural or design decision for future maintainers.

## Procedure

1. Capture context, constraints, considered alternatives, adopted contract, consequences, and reversal/rollback conditions.
2. Cite concrete code paths, benchmarks, or test evidence supporting the chosen option.
3. Record independent review status honestly (`unreviewed` vs observed reviewer/date).
4. Validate relative links and anchors with `backstage docs validate --json`.

## Gates and approvals

Never fabricate review sign-off; tie breaking boundary decisions to an `backstage-architecture` task.

## Evidence and exit criteria

Committed ADR Markdown file passing `backstage docs validate`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect egm` (upstream content stays in its source repository).
- Local fallback: Authored and validated completely offline in Markdown.
