---
name: backstage-explore
description: Explore an application boundary using project-local Backstage workflows, verification gates, and evidence.
---

# Explore an application boundary

## When to use

Understanding how an application boundary flows from public entry points into domain logic.

## Procedure

1. Start with `backstage scan --json` and `backstage map architecture` to identify the boundary entry points.
2. Follow calls from entry point through adapters into core logic via `backstage trace <symbol>` and `backstage search`.
3. Verify every inferred edge against actual source imports and calls.
4. Document entry points, state owners, side effects, and test seams.

## Gates and approvals

Read-only exploration; never modify files during discovery.

## Evidence and exit criteria

Verified call-chain notes citing exact files and symbols.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect codebase-memory` (upstream content stays in its source repository).
- Local fallback: Falls back to native reference search when `codebase-memory-mcp` is unavailable.
