---
name: backstage-architecture
description: Change a system boundary using project-local Backstage workflows, verification gates, and evidence.
---

# Change a system boundary

## When to use

Changing module boundaries, persistence formats, security models, public protocols, or multi-package contracts.

## Procedure

1. Start an architecture-gated task: `backstage workflows start architecture --scope "<boundary>" --criteria "<contract>"`.
2. Run `backstage map architecture` and `backstage scan --json` to inventory current boundaries and dependencies.
3. For spec-driven projects, capture the boundary change as a spec change (`backstage-spec-propose`) with its technical design (`backstage-spec-design`). Draft an ADR (`backstage-adr`) covering context, alternatives, chosen contract, migration cost, and rollback plan.
4. Present the ADR/spec and stop: the owner approves in their own terminal with `backstage workflows approve <id>` (it prompts for a one-time code; agents and CI cannot run it, and the agent hook denies it). The approval binds to the task scope and criteria, so record the contract there.
5. Only after approval, implement behind verified tests, run `backstage quality run --approve <digest>`, and complete with evidence.

## Gates and approvals

Mandatory `architecture` mode cannot be downgraded. Explicit human approval of the plan is enforced by `backstage workflows complete`; changing the scope or criteria needs a new approval.

With `approvals.signing: ssh`, the owner's approval is also a file signed with their key (`.backstage-approvals/<id>.json`). Never create, edit, copy, or delete it, or the `allowed_signers` file; `workflows complete` and CI refuse an approval without a valid signature.

## Evidence and exit criteria

Approved ADR/spec, recorded approval digest, independent review status, and passing verification suite.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect egm` (upstream content stays in its source repository).
- Local fallback: All architecture mapping and approval digests work locally without external services.
