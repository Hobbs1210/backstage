---
name: backstage-spec-tasks
description: Break an approved spec change into ordered, verifiable tasks — vertical tracer-bullet slices that each fit one focused session, tests written with the work they prove, explicit dependencies and parallel markers, and a covers reference back to every requirement or user story. Use when asked for a task list, tickets, or issues from an approved spec change, or before implementing one (for planning work that has no spec, use backstage-plan).
---

# Break a spec into ordered, verifiable tasks

## When to use

After the proposal (and design, if any) is approved and before any implementation, or when an existing task list is too coarse, untraceable, or ordered horizontally.

## Procedure

1. Read the change's proposal, deltas, design, and constitution gates. Start the plan with a short header: the goal, constraints copied verbatim from the spec and constitution, and a review focus listing the few failure modes most likely to slip through, each pinned by a test task.
2. Slice vertically: each task delivers a thin end-to-end piece that can be verified on its own and fits one focused session. Put enabling refactors first; sequence wide refactors as expand, migrate in batches, then contract.
3. Give every task its files, how it is verified (the test or command), and what it covers: `(covers: <Requirement name>)` for Backstage and OpenSpec, or `[US1]` labels and `FR-001` IDs for Spec Kit. Put the failing test in the same task as the code that makes it pass, never in a final testing group.
4. Use the layout's format so `backstage spec status` can track progress:
   - Backstage and OpenSpec: `## 1. Group` headings with `- [ ] 1.1 ...` items.
   - Spec Kit: `- [ ] T001 [P] [US1] Description with file path`, in phases Setup, Foundational, one phase per user story in priority order, then Polish; `[P]` only when the task touches different files and has no unfinished dependency.
5. State dependencies explicitly, outside the covers parentheses (`- [ ] 2.1 Export CSV (covers: CSV export) after 1.2`), and keep IDs sequential in execution order.
6. Run `backstage spec analyze <change> --json` until it reports no `spec/requirement-uncovered` or `spec/task-unknown-reference` and `notEvaluated` no longer lists coverage for the change (coverage is only computed once tasks cite what they cover), then ask the owner to approve the granularity and order. Publish tasks to an issue tracker only when asked, preserving the blocking edges.

## Gates and approvals

The owner approves the task list before implementation. Writes stay in the change's `tasks.md`. Never mark a task done while planning.

## Evidence and exit criteria

A traceable, ordered `tasks.md` in which every requirement or story is covered, with verification per task. `backstage spec status <change>` shows the first open task.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect mattpocock-skills` (upstream content stays in its source repository).
- Related pinned reference: `backstage registry inspect spec-kit`.
- Related pinned reference: `backstage registry inspect superpowers`.
- Local fallback: `backstage spec analyze` computes task coverage offline from `covers:` references, story labels, and requirement IDs.
