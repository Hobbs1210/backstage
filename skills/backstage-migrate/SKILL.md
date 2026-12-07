---
name: backstage-migrate
description: Plan and verify a migration using project-local Backstage workflows, verification gates, and evidence.
---

# Plan and verify a migration

## When to use

Migrating schemas, storage layouts, API versions, or deployment configurations.

## Procedure

1. Map current vs target schemas, mixed-version compatibility windows, rollout sequence, and rollback steps.
2. For database migrations, run `backstage hygiene scan --check migrations --json` and follow `backstage-hygiene-schema` for every destructive, backward-incompatible, or locking finding.
3. Rehearse forward migration and rollback on an isolated synthetic fixture.
4. Start a gated task (`backstage workflows start migrate --mode architecture`) if persistence or public contracts change.
5. Verify data integrity and consumer behavior after migration, then record evidence.

## Gates and approvals

Rehearse rollback on synthetic data before touching live state; require explicit approval for breaking migrations.

## Evidence and exit criteria

Migration checklist, synthetic forward+rollback rehearsal transcript, and passing verification checks.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect egm` (upstream content stays in its source repository).
- Local fallback: Uses isolated temporary fixtures and local verification scripts.
