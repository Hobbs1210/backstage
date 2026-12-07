---
name: backstage-hygiene-schema
description: Lint database migrations and schema changes for destructive, backward-incompatible, data-dependent, and lock-heavy operations, verify atlas.sum integrity, and catch duplicate, out-of-order, or edited migrations across SQL tools and ORMs (Atlas, Flyway, goose, golang-migrate, dbmate, sqlx, Diesel, Prisma, Drizzle, EF Core, Rails, Django, Alembic, Knex/TypeORM/Sequelize, Laravel, Doctrine, Ecto, Liquibase), including raw SQL embedded in ORM migrations. Use before merging a migration, when asked whether a schema change is safe, or for drift and migration-integrity questions.
---

# Lint migrations and schema changes

## When to use

Reviewing a new or changed migration, planning a destructive schema change, adding migration checks to CI, or investigating a checksum, ordering, or drift problem.

## Procedure

1. Run `backstage hygiene scan --check migrations --json` (`--changed` for uncommitted migrations). Read `migrations.directories` (format and `atlasSum`: `verified`, `mismatch`, `missing`, `absent`, or `unverified` when the directory holds symlinked migrations or exceeds the read budget; `atlas.sum` is recomputed from the directory on disk, so files the scan skips or `hygiene.ignore` excludes are still hashed and listed in `notEvaluated` as not linted), `migrations.dialect` and its source, and `notEvaluated`. Set `hygiene.migrations.dialect` when it is unknown so PostgreSQL and MySQL checks run.
2. Treat integrity findings as blockers: `migration-checksum-mismatch`, `migration-duplicate-version`, `migration-out-of-order`, and `migration-edited`. Never edit an applied migration; write a corrective one.
3. Review destructive and incompatible findings against the deploy sequence (rules cite Atlas codes such as DS102, BC102, MF103, PG101):
   - Drops (`migration-drop-*`, `migration-truncate`, `migration-unbounded-dml`): confirm backups, emptiness checks, and that no running version still reads the object; prefer renaming to `drop_*` and dropping in a later release.
   - Renames and type changes: use expand/contract (add, dual-write, backfill, switch readers, drop later) or a compatibility view.
   - Data-dependent changes (`migration-not-null-without-default`, `migration-set-not-null`, `migration-add-unique`): check existing NULLs or duplicates on a copy of production-shaped data before shipping.
   - PostgreSQL locking (`migration-index-not-concurrent`, `migration-concurrent-in-transaction`, `migration-constraint-validates`, `migration-volatile-default`): build indexes `CONCURRENTLY` outside a transaction, add constraints `NOT VALID` then `VALIDATE` separately.
4. Rehearse forward and rollback on an isolated database through `backstage-migrate` (architecture mode for breaking changes). For semantic linting and drift, use Atlas when installed and licensed: `atlas migrate validate --dir file://<dir>` (offline integrity) and `atlas migrate lint --dir file://<dir> --dev-url docker://postgres/16/dev --latest 1` (replays files on a disposable dev database).
5. Suppress an intentional finding only with owner approval, using `-- atlas:nolint <code>` on the line above the statement (honored natively) or a reasoned, expiring `hygiene.suppressions` entry.

## Gates and approvals

Read-only review. Never run `atlas migrate apply`, `schema apply`, `migrate hash`, `migrate set`, or any migration against shared or production databases from this skill; destructive changes require explicit approval and a rehearsed rollback. Database URLs and credentials never go into reports.

## Evidence and exit criteria

Migration findings with codes, the atlas.sum status, decisions for each destructive or data-dependent change, rehearsal output, and the checks that need a live or dev database (prior schema state, table sizes, lock duration, drift).

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect atlas` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene scan --check migrations` lints SQL statically, recomputes atlas.sum exactly, and reads ORM migration DSLs without a database.
