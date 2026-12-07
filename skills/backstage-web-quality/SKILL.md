---
name: backstage-web-quality
description: Assess browser performance using project-local Backstage workflows, verification gates, and evidence.
---

# Assess browser performance

## When to use

Auditing browser rendering, Core Web Vitals, bundle weight, and asset delivery.

## Procedure

1. Scan frontend frameworks and build scripts with `backstage scan --json`.
2. Measure a representative production build at named desktop and mobile viewports.
3. Separate synthetic lab metrics (LCP, CLS, TBT, asset sizes) from real-user field telemetry.
4. Record concrete bottleneck evidence (blocking scripts, layout shifts, oversized assets) before optimizing.

## Gates and approvals

Always measure production builds, never dev-mode bundles, when claiming performance improvements.

## Evidence and exit criteria

Viewport-labeled build metrics, asset sizes, and reproducible measurement commands.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect web-quality` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect web-quality` for upstream audit recipes; use local build stats if Lighthouse/browser tools are absent.
