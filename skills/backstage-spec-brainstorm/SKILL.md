---
name: backstage-spec-brainstorm
description: Compare two or three genuinely different approaches before committing to a design — explore context, lay out trade-offs, recommend one, let the owner choose, play the design back in short sections, and run a builder check before any code. Use when a feature has several plausible designs, before writing design.md, or when asked to brainstorm, explore options, or prototype a question.
---

# Compare approaches before committing to a design

## When to use

A change has more than one reasonable design, the owner wants options, or a risky assumption needs a throwaway prototype before the spec is written. Skip it when the request is already fully specified.

## Procedure

1. Understand the why first: read the interview notes or request, the specs of record (`backstage spec status`), and the code paths involved (`backstage context`, `backstage impact <symbol>`). Ask open questions one at a time only for what the repository cannot answer.
2. Propose two or three approaches that differ in kind, not in detail. For each give the shape, what it costs, what it risks, how reversible it is, and how it fits the constitution (`backstage-spec-constitution`). Recommend one and say why, in a message of its own, and let the owner choose.
3. When one question decides the choice, answer it with a throwaway prototype on a `prototype/<name>` branch or in a scratch directory. Keep it out of the main branch and record only what it proved.
4. Play the chosen design back in short sections (a few hundred words each) and get agreement on each before moving on. Size the write-up to the work: a paragraph for a small change, a full `design.md` for a new capability.
5. Run a builder check: give the design to a fresh reviewer (the `backstage-spec-reviewer` sub-agent when available) who reads it as an implementer who cannot ask questions. Sort its questions into already answered, minor (decide, and mark it as your call), and the owner's (ask them all in one round).
6. Record the outcome in the change's `design.md` under Decisions with the alternatives rejected. Offer an ADR (`backstage adr new "<title>" --task @latest`) only when the decision is hard to reverse, surprising without context, and the result of a real trade-off.

## Gates and approvals

Nothing is built (no code, scaffolding, or dependency) until the owner approves the chosen design. Prototypes never merge. Escalate boundary, schema, or public-contract choices to `backstage-architecture`.

## Evidence and exit criteria

The approaches considered with their trade-offs, the owner's choice, the builder-check questions and how each was resolved, and an updated `design.md` (plus an ADR when warranted). Hand off to `backstage-spec-propose` or `backstage-spec-design`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Related pinned reference: `backstage registry inspect mattpocock-skills`.
- Local fallback: Native search, `backstage impact`, and `backstage adr` support the comparison; the design lives in the change directory.
