---
name: backstage-security
description: Review defensive controls using project-local Backstage workflows, verification gates, and evidence.
---

# Review defensive controls

## When to use

Reviewing defensive controls, path containment, secret handling, subprocess safety, or dependency risks.

## Procedure

1. Start a critical-gated task: `backstage workflows start security --scope "<surface>" --criteria "<control verified>"`.
2. Inspect authorization boundaries, input validation, path containment (`scoped()`), secret redaction, subprocess bounds, and pinned dependencies.
3. Record verified weaknesses with reproduction evidence, apply minimal hardening fixes, and add regression tests. Map confirmed controls to SOC 2, ISO 27001, NIST, or PCI DSS with `backstage-compliance-audit` when an audit needs them.
4. With fixes and tests in place, then stop: the owner approves in their own terminal with `backstage workflows approve <id>` (it prompts for a one-time code; agents and CI cannot run it, and the agent hook denies it). The approval binds to the current tree, so make no further edits; then run a full `backstage quality run --approve <digest>` (not `--changed`) and complete with evidence.

## Gates and approvals

Mandatory `critical` mode cannot be downgraded. Never log, commit, or transmit real secrets; scrub evidence with redaction.

With `approvals.signing: ssh`, the owner's approval is also a file signed with their key (`.backstage-approvals/<id>.json`). Never create, edit, copy, or delete it, or the `allowed_signers` file; `workflows complete` and CI refuse an approval without a valid signature.

## Evidence and exit criteria

Verified security findings, regression tests proving containment, and recorded approval digest.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect security-audit` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect security-audit` for upstream audit patterns; local static and test checks run offline.
