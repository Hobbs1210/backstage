---
name: backstage-search
description: Find a reusable implementation using project-local Backstage workflows, verification gates, and evidence.
---

# Find a reusable implementation

## When to use

Finding implementations, definitions, patterns, or reusable helpers in a project.

## Procedure

1. Select the narrowest effective mode: `text` (literal), `regex`, `structural` (ast-grep), `semantic` (CocoIndex), or `graph` (codebase-memory).
2. Run `backstage search "<query>" --mode <mode> [--path <dir>] [--limit 20]` (or MCP `search_source`).
3. Confirm candidate hits directly in source files and state which engine produced the results.
4. If semantic or graph reports `fallback`, note that native search was used.

## Gates and approvals

Strictly read-only; automatically excludes private paths and files containing secret patterns.

## Evidence and exit criteria

Verified file paths, line numbers, and engine provenance.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect cocoindex` (upstream content stays in its source repository).
- Local fallback: Always falls back safely to native exact/regex search when optional external engines are unavailable.
