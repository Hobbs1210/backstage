---
name: backstage-spec-correct-course
description: Re-plan a spec change after a mid-flight surprise — stop implementing, record the trigger, map the blast radius across requirements, scenarios, design decisions, and tasks, lay out adjust, split, roll back, or pause options for the owner, and apply the chosen one while keeping IDs and completed work traceable. Use when implementation reveals the spec or design is wrong, the owner changes scope during a change, or an external constraint invalidates the plan.
---

# Re-plan after a mid-flight scope change

## When to use

Any time during design or implementation that the approved spec, design, or tasks no longer match reality, or the owner changes direction.

## Procedure

1. Stop implementing and write down the trigger: what was discovered or requested, with evidence (failing test, code reference, owner message).
2. Map the blast radius with `backstage spec status <change>` and `backstage spec analyze <change>`: which requirements, scenarios, decisions, and tasks it invalidates, and whether checked tasks are affected. Check other active changes that touch the same capabilities.
3. Lay out the options for the owner, with cost and risk each: adjust within the change, split the new scope into a separate change (`backstage spec new`), roll back finished work, or pause.
4. Apply the chosen option:
   - Edit the deltas and design, keeping requirement names and IDs stable where the behavior is the same.
   - Mark obsolete tasks as superseded in place by striking them through, `- [ ] ~~1.3 Old task~~ superseded by 2.1 (see Change log)`, rather than deleting them; struck-through tasks no longer count as open. Do not mark them `[-]` or `[~]`: only `[x]` counts as done, and every other state still blocks the archive. Add new tasks after them.
   - Never uncheck or rewrite completed tasks to hide the change.
5. Append a dated decision line to the proposal (`## Change log`: date, trigger, decision, owner) and update the Decisions Log if there is one.
6. Re-run `backstage spec validate <change> --strict` and `backstage spec analyze <change> --strict`, then get the owner's re-approval of the updated change. Task approvals do not follow spec edits on their own: if a `spec-archive` preview was already approved, preview the archive again, start a new task with the new digest, and get a fresh approval.

## Gates and approvals

The owner decides the course; agents propose options only. No implementation resumes until the updated change is validated and re-approved.

## Evidence and exit criteria

A change log entry, updated artifacts with superseded tasks visible, a clean validate and analyze run, and the owner's re-approval. Hand back to `backstage-spec-implement`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect bmad-method` (upstream content stays in its source repository).
- Local fallback: `backstage spec status` and `backstage spec analyze` map the impact offline.
