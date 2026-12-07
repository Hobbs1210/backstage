---
name: backstage-spec-implement
description: Implement an approved spec change task by task, test-first — for each open task write the failing test for its scenario at the agreed seam, watch it fail, make it pass with the smallest change, run the project checks, and check the task off with evidence, stopping to re-plan when the spec turns out wrong. Use when asked to implement, apply, or build a spec change or task list.
---

# Implement spec tasks test-first

## When to use

A change has an approved proposal and task list and `backstage-spec-analyze` found it ready.

## Procedure

1. Confirm readiness: `backstage spec validate <change> --strict` and `backstage spec analyze <change> --strict` both report `pass`, and `backstage spec status <change>` lists the open tasks. Start or resume the tracked task: `backstage workflows start spec-implement --scope "spec change <change>" --criteria "All tasks checked; every scenario has a passing test"`.
2. Agree the test seams with the owner before the first test: test as high in the stack as is practical and through public interfaces, not internals.
3. Work one task at a time in order, loading only that task, the requirements and scenarios it covers, and the interfaces it touches:
   - Write the test for the scenario and run it to see it fail for the expected reason.
   - Write the minimal code that makes it pass; run the test, then the affected project checks (`backstage-test`, `backstage quality run --changed`).
   - Mark the task `[x]` only after the checks pass, and note the evidence: `backstage tasks note @latest "1.2: <test> passes"`.
4. Do not widen scope. If the spec, design, or a task proves wrong or incomplete, stop and run `backstage-spec-correct-course` instead of quietly diverging; log small judgement calls as `Ruling: what, why, cost if wrong`.
5. Tasks marked `[P]` can go to parallel sub-agents in separate worktrees, each given only its task brief and pointers to the artifacts, never the whole plan. Review each result against its scenarios before merging, with a capped number of fix rounds.
6. After the last task, review the whole change (`backstage-review`), then hand off to `backstage-spec-verify`.

## Gates and approvals

Implement only tasks from the approved change. Never check off a task without a passing check, never delete or weaken a test to get to green, and never edit the specs of record directly; they change only through `backstage-spec-archive`.

## Evidence and exit criteria

All tasks checked in `tasks.md`, task notes with the test and check evidence, and a clean `backstage quality run`. `backstage spec status <change>` shows `next` as "Verify, then archive"; `readyToArchive` only means nothing blocks the archive, so verification still comes first. Complete the `spec-implement` task with the evidence file.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Related pinned reference: `backstage registry inspect mattpocock-skills`.
- Related pinned reference: `backstage registry inspect openspec`.
- Local fallback: `backstage spec status` tracks progress from the checkboxes, and tests run through `backstage-test` and `backstage quality run`.
