---
name: backstage-privacy-rights
description: Verify data subject and consumer rights end to end, covering access and export, deletion propagation (processors, caches, search, analytics, backups), correction, opt-out of sale or sharing, GPC, and response clocks (GDPR one month, CCPA 45 days, LGPD). Use when building DSAR tooling, delete-account or export features, or auditing whether requests actually work. Not for handling a live individual request's legal judgement.
---

# Verify data subject rights

## When to use

Building or testing export, delete-account, correction, or opt-out features; auditing DSAR completeness; or responding to an audit question about rights fulfilment.

## Procedure

1. Start a task: `backstage workflows start privacy-rights --scope "<rights and systems>" --criteria "<rights re-performed on synthetic data>"`.
2. Run `backstage compliance scan --json`. Locate rights endpoints and jobs from the `dsar-endpoint` signal and source search; review `fk-set-null-orphans` and `soft-delete-without-purge` findings, which indicate erasure gaps.
3. Enumerate every store holding the person's data using `backstage-privacy-map` output: primary databases, replicas, caches, search indexes, analytics and product tools, logs, support and CRM systems, file storage, and backups.
4. Verify identity checks are proportionate, authorized agents are supported where required, and requests cannot leak another person's data.
5. Re-perform each right against synthetic accounts in a non-production environment: export completeness and format, deletion or anonymisation across stores and processors (with propagation to service providers), correction, and opt-out or GPC behaviour.
6. Verify clocks and extensions are tracked (GDPR one month plus two, CCPA 45 plus 45 days with 10-business-day acknowledgement, opt-outs within 15 business days) and that refusals record their legal ground.
7. Fix gaps with integration tests that create, delete, and assert absence across stores; obtain digest approval and complete with `backstage compliance evidence`.

## Gates and approvals

Mandatory `critical` mode. Never re-perform deletion or export against production or real people. Backups that cannot be purged need a documented restore-time suppression process.

## Evidence and exit criteria

Rights matrix (right, endpoint or process, stores covered, test result, clock), propagation test results, list of stores not covered with owners, and refusal-ground handling.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect jpeetz-skills` (upstream content stays in its source repository).
- Local fallback: `backstage compliance inspect gdpr` (Arts. 15–22) and `backstage compliance inspect ccpa` list obligations and clocks offline.
