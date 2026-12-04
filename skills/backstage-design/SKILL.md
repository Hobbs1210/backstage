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

## Gates and approvals

Mandatory `design` mode binds approval to the SHA-256 digest of every file in the preview directory; any preview edit invalidates prior approval.

With `approvals.signing: ssh`, the owner's approval is also a file signed with their key (`.backstage-approvals/<id>.json`). Never create, edit, copy, or delete it, or the `allowed_signers` file; `workflows complete` and CI refuse an approval without a valid signature.

## Evidence and exit criteria

Approved preview digest, review notes, and post-implementation comparison.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect hallmark` (upstream content stays in its source repository).
- Local fallback: Standalone HTML/CSS previews work locally with zero build or external service dependencies.
