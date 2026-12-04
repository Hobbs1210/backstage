---
name: backstage-update
description: Update managed integrations using project-local Backstage workflows, verification gates, and evidence.
---

# Update managed integrations

## When to use

Refreshing managed client instructions, checking pinned upstream revisions, or upgrading Backstage managed files.

## Procedure

1. Preview managed changes and kit version delta with `backstage update --dry-run`.
2. Optionally check pinned upstream repositories for newer revisions (opt-in network read): `backstage registry check-updates`.
3. Resolve any user-edit conflicts reported in managed files before applying.
4. Apply updates with `backstage update --apply`, then confirm convergence with `backstage validate --json`.

## Gates and approvals

Never overwrites conflicting user edits; requires `--apply` to write. Roll back with `backstage rollback --apply --approve <digest>`.

## Evidence and exit criteria

Empty second `backstage sync --dry-run` plan and `backstage validate --json` returning `status: "pass"`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect skills` (upstream content stays in its source repository).
- Local fallback: `backstage update` operates offline against the installed Backstage version; only `registry check-updates` touches remotes.
