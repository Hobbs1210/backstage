---
name: backstage-index
description: Refresh local source discovery using project-local Backstage workflows, verification gates, and evidence.
---

# Refresh local source discovery

## When to use

Building, refreshing, pruning, or checking freshness of Backstage local search snapshots.

## Procedure

1. Check snapshot status and staleness with `backstage index status --engine <native|semantic|graph>` and `backstage index doctor`.
2. Build or refresh the bounded local snapshot: `backstage index build --engine native` (or `refresh`).
3. Verify exclusions in `backstage.yaml` keep secrets, `.git`, and build outputs out of the snapshot.
4. Prune old snapshots with `backstage index prune --apply --approve <digest>` or clear via `backstage index clear --apply --approve <digest>`.

## Gates and approvals

`prune` and `clear` require `--apply --approve <digest>`. Snapshots are stored privately in `.backstage/index/` and exclude secret files.

## Evidence and exit criteria

`backstage index status` reporting `stale: false` at the current revision.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect cocoindex` (upstream content stays in its source repository).
- Local fallback: Native index works offline with stat-cached hashing; semantic/graph engines degrade gracefully when `ccc` or `codebase-memory-mcp` are unavailable.
