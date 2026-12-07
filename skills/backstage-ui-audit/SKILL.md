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

## Motion

When the interface animates, audit it with `improve-animations` (`backstage registry inspect emil-skills`). Check durations against the motion tokens (starting points: 80–120 ms press, 100–180 ms hover, 150–200 ms simple controls, 200–350 ms overlays, 250–400 ms page transitions), `prefers-reduced-motion` support, interruptibility, input blocking, non-compositor properties (layout-triggering `width`, `top`, `height`), and leaked timers or listeners. Verify with reduced-motion emulation, keyboard and touch input, rapid reversal and interruption, a frame trace, and layout-stability checks on representative devices, and flag distracting or unnecessary motion. Report motion findings with the same severity and reproduction steps as other findings.

## Gates and approvals

Audit is read-only; material UI changes require `backstage-design` preview approval.

## Evidence and exit criteria

Structured UI audit report separating verified defects from optional polish suggestions.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect impeccable` (upstream content stays in its source repository).
- Motion skills: `backstage registry inspect emil-skills` (`emil-design-eng`, `improve-animations`, `review-animations`; upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect impeccable` for upstream UI audit checklists.
