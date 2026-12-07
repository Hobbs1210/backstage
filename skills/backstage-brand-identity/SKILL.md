---
name: backstage-brand-identity
description: Create or review a brand identity using project-local Backstage workflows, verification gates, and evidence.
---

# Create or review a brand identity

## When to use

Creating, refreshing, or auditing brand identity tokens, typography, color systems, and guidelines.

## Procedure

1. Start a design task (`backstage workflows start design`) and gather the brief, existing assets, audience, and surfaces to preserve.
2. Build comparable preview directions (`backstage preview create --task <id> --apply`) showing logo, typography, and palette together, including small-size renders.
3. Separate measurable checks (contrast ratios, legibility, token completeness) from subjective design judgment.
4. Show the owner the previews and stop: the owner approves in their own terminal with `backstage workflows approve <id>` (it prompts for a one-time code; agents and CI cannot run it, and the agent hook denies it). Export guidelines or modify project assets only after that approval.
5. After approval, export README-ready marks (an SVG logo or hero with dark and light variants) and place them with `backstage-readme-visuals`, which wires them into a `<picture>` header with alt text.

## Gates and approvals

Design approval digest is required before applying brand tokens to application assets.

With `approvals.signing: ssh`, the owner's approval is also a file signed with their key (`.backstage-approvals/<id>.json`). Never create, edit, copy, or delete it, or the `allowed_signers` file; `workflows complete` and CI refuse an approval without a valid signature.

## Evidence and exit criteria

Approved identity preview digest, measured contrast/legibility checks, and token mapping.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect brand-identity` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect brand-identity` for upstream reference tooling; HTML previews work offline.
