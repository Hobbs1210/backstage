---
name: backstage-component
description: Design a shared component using project-local Backstage workflows, verification gates, and evidence.
---

# Design a shared component

## When to use

Designing or evolving a reusable UI component primitive.

## Procedure

1. Inventory existing primitives, design tokens, and framework semantics via `backstage scan` and `backstage search`.
2. Start a `design` task and render all states/variants (default, hover, focus, active, disabled, error, loading) in a standalone preview (`backstage preview create --task <id> --template component --apply`).
3. Verify ARIA semantics, keyboard navigation, and focus management (`backstage-accessibility`).
4. Obtain preview digest approval before integrating the component and adding unit/accessibility tests.

## Gates and approvals

Requires `design` preview approval for new or materially changed shared primitives.

## Evidence and exit criteria

Approved component gallery preview, API/props contract, and passing component tests.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect astryx` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect astryx` for upstream component system practices.
