---
name: backstage-spec-archive
description: Merge an accepted, verified spec change into the specs of record — preview how its ADDED, MODIFIED, REMOVED, and RENAMED requirements apply to each capability, check blockers (open tasks, validation errors, conflicts), apply only with the previewed digest under an architecture-mode task, and move the change to the dated archive. Use after a change is implemented and verified, when asked to archive or sync specs, or before a release.
---

# Merge accepted deltas into the specs of record

## When to use

A change's tasks are all checked and `backstage-spec-verify` passed, and the specs of record should now describe the shipped behavior.

## Procedure

1. Preview: `backstage spec archive <change>`. Read every capability update (counts per operation), the destination `changes/archive/YYYY-MM-DD-<change>/`, and any blockers: unchecked tasks, high validation findings, missing targets, existing requirements, or an archive destination that already exists.
2. Resolve blockers by finishing tasks, fixing deltas, or running `backstage-spec-correct-course`; never edit the specs of record by hand to make a merge succeed.
3. Track it under the architecture-mode workflow: `backstage workflows start spec-archive --scope "spec change <change> archive <digest>" --criteria "Specs of record updated; backstage spec validate clean"`. The archive digest goes in the scope, so any later edit to the change or the specs, or a preview on a different day, produces a new digest; cancel the task and start a new one with the new digest.
4. Show the owner the preview and stop. The owner reviews it and approves the task in their own terminal (`backstage workflows status @latest` shows the `reviewDigest`; the owner runs `backstage workflows approve @latest`, which prompts for a one-time code at their terminal; agents cannot run it). Never approve on the owner's behalf.
5. Only after that approval, apply with the previewed digest: `backstage spec archive <change> --apply --approve <digest>`. Merges run in a fixed order (RENAMED, REMOVED, MODIFIED, ADDED). Unrelated sections are preserved. A new capability gets a skeleton whose Purpose comes from the delta's `## Purpose`, or a TBD placeholder that validation reports when the delta has none. The plan is recomputed under the writer lock, so any edit since the preview voids the approval, and a failed step rolls back automatically (`backstage recover --apply` rolls back an interrupted archive).
6. Run `backstage spec validate`, then close the task with `backstage workflows complete @latest --evidence <file>` (for example the `markdown` path from `backstage spec evidence`), and commit the updated specs of record, the archived change, and the code together.
7. In the OpenSpec layout the merge follows that layout's archive conventions, so the folder stays readable by OpenSpec tooling. Spec Kit features are not delta-based: set the feature's `Status` to complete and keep the directory.

## Gates and approvals

Archiving rewrites the specs of record, so it runs only after the owner has approved the `architecture`-mode `spec-archive` task, and only with the previewed digest. Any change to the change folder or the specs after the preview invalidates the digest.

With `approvals.signing: ssh`, the owner's approval is also a file signed with their key (`.backstage-approvals/<id>.json`). Never create, edit, copy, or delete it, or the `allowed_signers` file; `workflows complete` and CI refuse an approval without a valid signature.

## Evidence and exit criteria

Updated specs of record, the dated archive directory, a clean `backstage spec validate`, and the completed task with the digest in its scope.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect openspec` (upstream content stays in its source repository).
- Local fallback: `backstage spec archive` merges the delta grammar (shared with the OpenSpec layout) natively and offline.
