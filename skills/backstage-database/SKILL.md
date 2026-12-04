---
name: backstage-database
description: Inspect a data change using project-local Backstage workflows, verification gates, and evidence.
---

# Inspect a data change

## When to use

Inspecting or planning schema migrations, query changes, or transaction boundary updates.

## Procedure

1. Identify the database engine, migration tool, and schema files via `backstage scan` and `backstage search`.
2. Run `backstage hygiene scan --check migrations --json` and resolve integrity findings (atlas.sum, duplicate, out-of-order, or edited migrations) before review; follow `backstage-hygiene-schema` for destructive, data-dependent, and lock-heavy statements.
3. Review backward/forward compatibility for rolling deploys and transaction isolation boundaries.
4. Rehearse both forward migration and rollback on a local synthetic database or fixture.
5. Document rollback triggers and validation queries before approving live execution.

## Gates and approvals

Never run unreviewed migrations against production data; treat breaking schema changes as `architecture` mode.

## Evidence and exit criteria

Migration diff, synthetic forward+rollback verification output, and compatibility checklist.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect mssql-performance` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect mssql-performance` or provider docs locally.
