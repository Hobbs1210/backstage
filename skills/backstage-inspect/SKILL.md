---
name: backstage-inspect
description: Inspect an unfamiliar repository using project-local Backstage workflows, verification gates, and evidence.
---

# Inspect an unfamiliar repository

## When to use

Orienting inside an unfamiliar repository or package boundary before proposing changes.

## Procedure

1. Run `backstage scan --json` to list package boundaries, manifests, detected profiles, and scripts.
2. Read root instructions (`AGENTS.md`, `README.md`) and run `backstage index status` to check source inventory freshness.
3. Read at least one concrete implementation file and one corresponding test file in the target boundary.
4. Summarize verified structure, entry points, and test commands before planning edits.

## Gates and approvals

Inspection is strictly read-only and never writes to `.backstage/` or the working tree.

## Evidence and exit criteria

Verified list of boundaries, entry points, and observed test/lint commands.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect ripgrep` (upstream content stays in its source repository).
- Local fallback: Works completely offline with `backstage scan` and native file reading.
