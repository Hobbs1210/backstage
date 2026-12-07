---
name: backstage-sql-performance
description: Diagnose SQL Server performance using project-local Backstage workflows, verification gates, and evidence.
---

# Diagnose SQL Server performance

## When to use

Diagnosing slow SQL Server queries, index gaps, cardinality skew, or lock contention.

## Procedure

1. Collect redacted offline execution plans, IO/TIME statistics, and schema/index definitions.
2. Record SQL Server version, row-count estimates vs actuals, and parameter distribution.
3. Propose targeted index or query rewrites and validate them on a synthetic fixture.
4. Verify equivalent result sets and rollback safety before recommending production rollout.

## Gates and approvals

Never send production credentials or unredacted customer rows to external tools; test on synthetic fixtures first.

## Evidence and exit criteria

Redacted before/after execution plans, logical reads/CPU comparison, and synthetic validation results.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect mssql-performance` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect mssql-performance` for pinned diagnostic practices.
