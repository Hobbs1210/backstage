---
name: backstage-map
description: Map system architecture using project-local Backstage workflows, verification gates, and evidence.
---

# Map system architecture

## When to use

Producing an accurate architecture map of packages, boundaries, and dependencies.

## Procedure

1. Run `backstage map architecture` and `backstage scan --json` to enumerate concrete package boundaries and manifests.
2. Verify inter-module edges against imports and configuration files.
3. Represent unknown or dynamic relationships explicitly rather than guessing.
4. Optionally render a scoped diagram using `backstage-diagram` (`backstage docs diagram`).

## Gates and approvals

Read-only; cite actual source paths for every mapped boundary.

## Evidence and exit criteria

Boundary inventory with verified dependency edges and entry points.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect codebase-memory` (upstream content stays in its source repository).
- Local fallback: Combines `backstage scan` boundaries with native search when graph engines are absent.
