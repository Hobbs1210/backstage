---
name: backstage-spec-constitution
description: Establish or amend the project's constitution — testable principles and gates every plan and change is checked against, derived from evidence in the repository, versioned, and amended only by reviewed change. Use when starting spec-driven development, when plans keep re-litigating the same standards, when asked for project principles or engineering rules, or before a large initiative.
---

# Establish project principles and gates

## When to use

Starting spec-driven work in a repository, formalizing standards the team already follows, or amending a principle that a design needs to break.

## Procedure

1. Find the principles already in force before writing new ones: existing constitution files (`specs/constitution.md`, `openspec/project.md` or `openspec/config.yaml`, `.specify/memory/constitution.md`), `AGENTS.md`, contributing guides, lint and type settings, CI gates (`backstage quality plan`), and architecture rules (`backstage architecture check`).
2. Scaffold only when none exists: `backstage spec init --dry-run`, then `--apply` writes `specs/constitution.md` and never overwrites. For OpenSpec put project context and rules in `openspec/config.yaml` or `openspec/project.md`; for Spec Kit use `.specify/memory/constitution.md`.
3. Write each principle as a rule, the reason it exists, and how a reviewer can tell it was followed. Prefer a few enforceable principles (test-first, simplicity, explicit contracts, security and privacy defaults, observability) over aspirations.
4. Map gates to commands: what `backstage spec validate`, `backstage spec analyze`, and `backstage quality run` must show before a change is implemented, verified, and archived.
5. Version it (MAJOR when a principle is removed or redefined, MINOR when one is added, PATCH for wording) with ratified and amended dates, and list the templates, docs, and skills an amendment affects.
6. Require designs that break a principle to justify it in a complexity table (violation, why it is needed, simpler alternative rejected) inside `design.md`.

## Gates and approvals

The constitution is amended only through a reviewed change proposal approved by its listed owners; never weaken a principle silently to get a change through. Scaffolding writes new files only, and only with `--apply`.

## Evidence and exit criteria

A versioned constitution with testable principles, gates tied to commands, governance, and owners. `backstage spec analyze` no longer reports `spec/constitution-missing`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect spec-kit` (upstream content stays in its source repository).
- Local fallback: `backstage spec init` scaffolds the Backstage layout offline; existing OpenSpec and Spec Kit principles are read in place.
