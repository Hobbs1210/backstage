---
name: backstage-trace
description: Trace execution using project-local Backstage workflows, verification gates, and evidence.
---

# Trace execution

## When to use

Tracing outbound execution flow, side effects, and state mutations from a specific entry point.

## Procedure

1. Run `backstage trace <symbol>` (or MCP `trace_symbol`) starting from the public entry point.
2. Follow each step in source to confirm control flow, error paths, I/O, and subprocess boundaries.
3. Explicitly mark dynamic dispatch, callbacks, or unresolved edges.
4. Corroborate with a targeted test or runtime log where ambiguity remains.

## Gates and approvals

Read-only; keep any runtime corroboration inside isolated test runs.

## Evidence and exit criteria

Ordered execution trace citing file paths, line numbers, and side effects.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect codebase-memory` (upstream content stays in its source repository).
- Local fallback: Falls back to native reference search when graph tracing is unavailable.
