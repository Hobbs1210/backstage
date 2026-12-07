---
name: backstage-resume
description: Resume a paused task using project-local Backstage workflows, verification gates, and evidence.
---

# Resume a paused task

## When to use

Continuing paused, interrupted, or multi-session Backstage task work.

## Procedure

1. List open tasks with `backstage tasks list --stage planned` and `backstage tasks list --stage approved`.
2. Inspect the target task via `backstage workflows resume <task-id>` to check `revision`, `approvalRequired`, and `reviewDigest`.
3. Verify `backstage status` and check whether `git status` or `.backstage/pending.json` requires `backstage recover --apply`.
4. Re-verify stale evidence or re-approve if the reviewed digest changed, then continue from the first incomplete step. For spec-driven work, `backstage spec status <change>` lists the open tasks and the next step; resume with the skill it names (for example `backstage-spec-implement`).

## Gates and approvals

If `approvalRequired` is true (e.g., preview or revision changed), obtain fresh interactive `--approve <digest>` before completing.

## Evidence and exit criteria

Updated task status and fresh verification output matching the current `HEAD` revision.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Local fallback: All task state and recovery journals are stored privately in `.backstage/`.
