---
name: backstage-privacy-retention
description: Enforce retention and deletion so personal data is kept only as long as needed (GDPR Art. 5(1)(e), PIPEDA 4.5, COPPA 312.10, GLBA 314.4(c)(6), PCI DSS 3.2.1), covering TTLs, purge jobs, soft deletes, logs, backups, and legal holds. Use when defining a retention schedule, adding soft deletes, configuring log or bucket lifecycle, or auditing indefinite storage. Not for records-management policy outside engineering systems.
---

# Enforce retention and deletion

## When to use

Defining or reviewing retention periods, adding soft deletes or archives, configuring log, bucket, or database lifecycle, or answering "how long do we keep this and how is it deleted".

## Procedure

1. Start a task: `backstage workflows start privacy-retention --scope "<data stores>" --criteria "<retention enforced and tested>"`.
2. Run `backstage compliance scan --json`. Review `soft-delete-without-purge` and `fk-set-null-orphans` findings and the `retention-control` and `backup-config` signals.
3. Build a retention schedule per data category (from `backstage compliance inventory`): period, trigger (account closure, last activity, transaction date), legal hold exceptions, and the deletion method (hard delete, anonymisation, aggregation).
4. Verify enforcement in code and infrastructure: scheduled purge jobs, database TTLs, object lifecycle rules, log retention settings at the provider, analytics and replay retention, and search index cleanup. A soft-delete flag alone is not deletion.
5. Verify backups expire on a defined schedule and that restores re-apply deletions made since the backup was taken.
6. Where statutory retention conflicts with erasure, restrict processing (flag and exclude) instead of deleting, and record the legal ground.
7. Add tests that create aged synthetic records and assert they are purged or anonymised. Obtain digest approval and complete with `backstage compliance evidence`.

## Gates and approvals

Mandatory `critical` mode. Deletion jobs need dry-run output reviewed before enabling, scoped batches, and a rollback plan; never run them first against production.

## Evidence and exit criteria

Retention schedule mapped to stores, job and lifecycle configuration evidence with file:line, backup expiry evidence, purge test results, and legal-hold handling.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect privacy-compliance` (upstream content stays in its source repository).
- Local fallback: `backstage compliance scan` detects soft deletes, retention markers, orphaning foreign keys, and backup settings offline.
