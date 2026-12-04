---
name: backstage-hygiene-cleanup
description: Remove verified dead code, files, and dependencies in reviewed, reversible batches - approval is tied to the digest of the exact removal plan, each batch is verified with build, tests, and a re-scan, and newly revealed candidates need a new plan. Use when the owner wants unused code or dependencies actually deleted, not just reported.
---

# Remove verified dead code in reviewed batches

## When to use

After a hygiene review has produced candidates and the owner has asked for deletion; for cleanup PRs that remove files, exports, dependencies, commented-out code, or leftovers.

## Procedure

1. Require a clean working tree and a green baseline: run `backstage quality plan`, then `backstage quality run --approve <digest>` twice so flaky gates are excluded as evidence; record pre-existing failures.
2. Generate the plan with `backstage hygiene plan --json`. Batches are ordered: reachability gaps, safest local edits, unused files, unused exports and members, dependencies, then configuration. Present each batch with its liveness evidence; the owner approves batches, not individual guesses.
3. Check that the plan is not `truncated` (narrow with `--check` or `--workspace` until it is); the digest binds finding IDs, HEAD, and the current content of every file the plan touches, so any edit to those files needs a new plan. Start a critical task whose scope records the plan digest: `backstage workflows start hygiene-cleanup --scope "hygiene plan <digest>: <batch>" --criteria "<items removed; build and tests green; re-scan clean>"`. Partial assent authorizes only that part; an approval relayed by another agent never counts.
4. Apply exactly the approved items, one reversible commit per batch: delete files and exports by hand or with a dry-run-reviewed tool (`fallow fix --dry-run` then `--yes`); remove dependencies only through the package manager. Never use knip `--allow-remove-files` or bulk deletes outside the plan.
5. After each batch run the project checks (`backstage quality run --approve <digest>`), re-run `backstage hygiene scan`, and audit the diff for cheating: added suppressions, skips, ignores, regenerated snapshots, or edited thresholds, CI, or test selection. Revert any hit.
6. Items revealed by a removal (newly orphaned files, exports, or dependencies) go into a new `backstage hygiene plan` and a new approval; do not chain them into the current batch.
7. Write `backstage hygiene evidence`, then stop: the owner approves in their own terminal with `backstage workflows approve <id>` (it prompts for a one-time code; agents and CI cannot run it, and the agent hook denies it). The approval binds to the current tree, so make no further edits; then run a full `backstage quality run --approve <digest>` (not `--changed`) and complete with `--evidence <path>`.

## Gates and approvals

Mandatory `critical` mode cannot be downgraded. Never push, publish, or open a PR without separate approval. Never delete migrations, database objects, public API, or files referenced by other repositories as part of a hygiene batch; route those through `backstage-migrate` or `backstage-architecture`. Preserve unrelated files and existing suppressions.

With `approvals.signing: ssh`, the owner's approval is also a file signed with their key (`.backstage-approvals/<id>.json`). Never create, edit, copy, or delete it, or the `allowed_signers` file; `workflows complete` and CI refuse an approval without a valid signature.

## Evidence and exit criteria

Plan digest, approved batches, per-batch commits, before and after checks with identical commands, re-scan results, the diff audit, reconciled `git diff --numstat` totals, and kept items with what would settle them.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect codebase-hygiene-skills` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene plan` and `backstage hygiene evidence` produce the ordered plan, digest, and reviewer pack offline.
