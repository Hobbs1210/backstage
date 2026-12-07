---
name: backstage-design
description: Propose a material UI/UX interface change using project-local Backstage workflows, verification gates, and evidence.
---

# Propose a material interface change

## When to use

Proposing a material UI, layout, interaction, or design-system change.

## Procedure

1. Start a design-gated task: `backstage workflows start design --scope "<screen/flow>" --criteria "<UX criteria>"`.
2. Create an isolated standalone HTML preview: `backstage preview create --task <id> --title "<title>" --template <form|dashboard|component|landing> --apply`.
3. Inspect and exercise the preview in a browser (keyboard nav, mobile/desktop viewports, error states) and review `review.md`.
4. Show the owner the preview (`backstage workflows status <id>` prints its digest) and stop: the owner approves in their own terminal with `backstage workflows approve <id>` (it prompts for a one-time code; agents and CI cannot run it, and the agent hook denies it).
5. Only after approval, implement in application components (`backstage-frontend`) and complete with evidence.

## Motion

Activate one pinned motion skill (`backstage registry inspect emil-skills`): `emil-design-eng` when designing or building new UI, `improve-animations` when redesigning existing UI or auditing its animations and frontend performance, and `review-animations` for a change that affects motion and in final review. Define motion tokens (durations, easing, springs, distance, and a reduced-motion variant for each) and start from these durations, adapted to context: 80–120 ms press, 100–180 ms hover, 150–200 ms simple controls, 200–350 ms overlays, 250–400 ms page transitions. Prefer native CSS transitions, the Web Animations API, and View Transitions where supported; add a motion library only for complex layout, spring, or gesture needs. Every animation must honor `prefers-reduced-motion`, stay interruptible and reversible, never block input, animate compositor-friendly properties (`transform`, `opacity`) where possible, and clean up its timers, animations, and listeners.

Before approval, verify motion and record the results in `review.md`: reduced-motion emulation, keyboard and touch input, rapid reversal and interruption, a frame trace, and layout stability on representative devices. Target smooth 60 FPS where appropriate, not as a guarantee, and remove distracting or unnecessary motion.

## Gates and approvals

Mandatory `design` mode binds approval to the SHA-256 digest of every file in the preview directory; any preview edit invalidates prior approval.

With `approvals.signing: ssh`, the owner's approval is also a file signed with their key (`.backstage-approvals/<id>.json`). Never create, edit, copy, or delete it, or the `allowed_signers` file; `workflows complete` and CI refuse an approval without a valid signature.

## Evidence and exit criteria

Approved preview digest, review notes, and post-implementation comparison.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect hallmark` (upstream content stays in its source repository).
- Motion skills: `backstage registry inspect emil-skills` (`emil-design-eng`, `improve-animations`, `review-animations`; upstream content stays in its source repository).
- Local fallback: Standalone HTML/CSS previews work locally with zero build or external service dependencies.
