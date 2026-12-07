---
name: backstage-spec-design
description: Write the technical design for an approved spec change (not UI design) — context from the live code, goals and non-goals, decisions with rejected alternatives, interfaces, contracts and data model, risks with mitigations, migration and rollback, a constitution check, and research for unknowns. Use when a change needs design.md or a Spec Kit plan.md, research.md, data-model.md, or contracts, or when builders could diverge without a decision.
---

# Write the technical design for a spec change

## When to use

After the proposal is approved and clarified, for changes that cross modules, introduce contracts or data, carry migration risk, or leave room for builders to diverge. Small single-module changes can skip it. For visual interface work use `backstage-design` instead.

## Procedure

1. Read the live code first: `backstage map architecture`, `backstage impact <symbol>`, `backstage contracts`, and `backstage search`. The code is the truth about the current state; the design fixes only the decisions that would otherwise make builders diverge.
2. Check the constitution before designing and again when done. Any principle the design breaks goes in a complexity table (violation, why it is needed, simpler alternative rejected).
3. Research each unknown and record decision, rationale, and alternatives with primary sources (`backstage search --mode docs`, official documentation); mark anything only the owner can settle `[NEEDS CLARIFICATION: ...]`.
4. Write the design: context, goals and non-goals, decisions (each with the options rejected), interfaces and seams tests will exercise (signatures, routes, events, schemas), data model and migrations, risks with mitigations, migration and rollback, and open questions.
5. Place it by layout: `design.md` in the change directory (Backstage, OpenSpec), or `plan.md`, `research.md`, `data-model.md`, `contracts/`, and `quickstart.md` in the Spec Kit feature directory.
6. Escalate public contract, storage, or boundary changes to `backstage-architecture` and record hard-to-reverse decisions with `backstage adr new "<title>" --task @latest --apply`.
7. Ask a fresh reviewer (`backstage-spec-reviewer` when available) to read the design as a builder who cannot ask questions, resolve what it raises, and then hand off to `backstage-spec-tasks`.

## Gates and approvals

Design is read-only for application code. Boundary and contract changes follow `backstage-architecture` approval. The owner approves the design before tasks are written.

## Evidence and exit criteria

A design or plan with decisions and alternatives, interfaces, data, risks, rollback, a passed or justified constitution check, and linked ADRs. `backstage spec analyze <change>` reports no new clarification markers.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect spec-kit` (upstream content stays in its source repository).
- Related pinned reference: `backstage registry inspect openspec`.
- Related pinned reference: `backstage registry inspect bmad-method`.
- Local fallback: Native architecture map, impact, contracts, and search provide the current-state evidence offline.
