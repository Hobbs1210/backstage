---
name: backstage-document-sync
description: Check documentation drift using project-local Backstage workflows, verification gates, and evidence.
---

# Check documentation drift

## When to use

Detecting and repairing documentation drift after code, CLI, or schema changes.

## Procedure

1. Identify changed commands, config keys, schemas, and behaviors from recent commits or diffs.
2. Search canonical docs with `backstage docs search <term>` to locate every affected reference.
3. Update stale sections, examples, and tables, then verify examples against the live implementation. For READMEs, run `backstage readme scan --changed` to find stale commands, versions, and badges, and refresh managed blocks with `backstage readme sync` (`backstage-readme-sync`).
4. Run `backstage docs validate --json` and `backstage docs index` to refresh the local corpus.

## Gates and approvals

Keep documentation strictly aligned with shipped behavior; remove obsolete flags rather than leaving dead references.

## Evidence and exit criteria

Passing `backstage docs validate --json` and updated docs index.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect addy` (upstream content stays in its source repository).
- Local fallback: Runs completely offline using local docs search and validation.
