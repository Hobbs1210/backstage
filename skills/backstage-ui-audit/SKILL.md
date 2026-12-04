---
name: backstage-ui-audit
description: Audit an existing interface using project-local Backstage workflows, verification gates, and evidence.
---

# Audit an existing interface

## When to use

Auditing an existing user interface for usability, layout, hierarchy, responsive, and feedback issues.

## Procedure

1. Walk primary user flows at both desktop and mobile viewports.
2. Check visual hierarchy, alignment, contrast, keyboard focus, loading/empty/error states, and responsive overflow.
3. Record concrete findings with severity, viewport, reproduction steps, and observed captures.
4. Route material redesigns through `backstage-design` and targeted fixes through `backstage-fix`.

## Gates and approvals

Audit is read-only; material UI changes require `backstage-design` preview approval.

## Evidence and exit criteria

Structured UI audit report separating verified defects from optional polish suggestions.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect impeccable` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect impeccable` for upstream UI audit checklists.
