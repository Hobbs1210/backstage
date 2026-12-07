---
name: backstage-impact
description: Assess change impact using project-local Backstage workflows, verification gates, and evidence.
---

# Assess change impact

## When to use

Assessing blast radius, callers, external contracts, and affected tests before a change.

## Procedure

1. Run `backstage impact <symbol>` (or MCP `impact_analysis`) to discover inbound callers.
2. Cross-check graph candidates with `backstage search <symbol> --mode text` to catch dynamic or cross-language references.
3. Identify affected public APIs, schemas, docs, and test suites (`backstage-find-tests`).
4. List required verification commands before implementing the change.

## Gates and approvals

Read-only analysis. Escalate to `backstage-architecture` if breaking external contracts are discovered.

## Evidence and exit criteria

Complete caller list, affected test files, and risk classification.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect codebase-memory` (upstream content stays in its source repository).
- Local fallback: Degrades cleanly to native literal reference search when graph MCP is unavailable.
