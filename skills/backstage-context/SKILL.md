---
name: backstage-context
description: Assemble a narrow evidence set using project-local Backstage workflows, verification gates, and evidence.
---

# Assemble a narrow evidence set

## When to use

Assembling a minimal, high-signal evidence set for a decision, review, or prompt.

## Procedure

1. Use `backstage search`, `backstage docs search`, and `backstage scan` to locate only the relevant source lines, contracts, and tests.
2. Verify no secret files, credentials, or private `.backstage/` state are included in shared excerpts.
3. Group excerpts by boundary (implementation, contract/schema, test) with exact file paths and line ranges.
4. Identify explicitly if any context would leave the local machine.

## Gates and approvals

Read-only; secret-bearing files are automatically excluded by Backstage retrieval.

## Evidence and exit criteria

Curated list of file paths, line ranges, and verified contract citations.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect ripgrep` (upstream content stays in its source repository).
- Local fallback: Local search and file inspection work entirely offline.
