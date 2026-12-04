---
name: backstage-spec-prd
description: Write a product brief and a thin requirements document that works as a decision contract — problem and evidence, measurable outcomes, scope and non-goals, invariants, prioritized user stories with acceptance scenarios, stable requirement and success-criterion IDs, and the slices that become separate changes. Use when asked for a PRD, product brief, or requirements doc, when stakeholders need to align before engineering, or when a feature spans several capabilities.
---

# Write a product brief and requirements

## When to use

A new product capability or initiative needs agreement on what and why before any change proposal, or stakeholders outside engineering must sign off on scope and outcomes.

## Procedure

1. Start from the interview (`backstage-spec-interview`) and evidence. Separate facts from guesses: mark every unverified claim `[ASSUMPTION: ...]` and every owner-only decision `[NEEDS CLARIFICATION: ...]` (at most three left open while drafting).
2. Write a one-page brief first: problem, who has it, evidence, desired outcome, and what happens if nothing is done. Get the owner's agreement before expanding it.
3. Expand into the PRD, keeping only decisions a builder cannot make alone:
   - Problem and users; outcomes with measurable targets.
   - Scope and explicit non-goals; invariants that must never break.
   - User stories ordered by priority (`P1`, `P2`, ...), each independently testable and valuable on its own, each with Given/When/Then acceptance scenarios and edge cases.
   - Functional requirements with stable IDs (`FR-001`) and success criteria (`SC-001`) that are measurable and technology-neutral (for example "completes checkout in under 3 minutes", not "API under 200 ms").
   - Key entities and shared nouns (feed them to `backstage-spec-glossary`).
   - A slice map: which capability each story touches and which change will deliver it.
   - Deferred decisions with owners, and risks.
4. Place it where the layout expects it: for Spec Kit, `backstage spec new <slug> --apply` creates `specs/NNN-<slug>/spec.md` in the PRD shape; for Backstage or OpenSpec keep `prd.md` in the change directory when the PRD has a single slice, and in `specs/initiatives/<slug>.md` whenever it spans several changes (a PRD inside one change would move to the archive with that slice).
5. Before sign-off, walk the owner through every `[ASSUMPTION: ...]` marker (`backstage spec analyze` reports them as `spec/unconfirmed-assumption`) and replace each with the confirmed statement. Finish by naming the three lowest-confidence decisions for the owner, then run an adversarial read (`backstage-spec-reviewer` or `backstage-spec-analyze`) that looks for what is missing, not only what is wrong.
6. Turn each slice into its own change with `backstage-spec-propose`, keeping the IDs verbatim so tasks can trace back to them.

## Gates and approvals

No file paths, code, or technology choices in the PRD except constraints the owner imposes. Never renumber accepted IDs. Stakeholder sign-off is recorded by the owner; do not record approval that did not happen.

## Evidence and exit criteria

An agreed brief, a PRD with prioritized stories, FR and SC IDs, non-goals, and a slice map, and no unresolved clarification markers on P1 scope. `backstage spec validate` passes and `backstage spec analyze` reports no `spec/needs-clarification` or `spec/unconfirmed-assumption` for P1 work.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect bmad-method` (upstream content stays in its source repository).
- Related pinned reference: `backstage registry inspect mattpocock-skills`.
- Related pinned reference: `backstage registry inspect spec-kit`.
- Local fallback: The Spec Kit template from `backstage spec new` and plain Markdown elsewhere; `backstage spec validate` checks IDs, priorities, and acceptance scenarios, and `backstage spec analyze` checks clarification markers, assumptions, and vague success criteria, all offline.
