---
name: backstage-document-runbook
description: Write an operational runbook using project-local Backstage workflows, verification gates, and evidence.
---

# Write an operational runbook

## When to use

Authoring an operational, incident-response, or recovery runbook.

## Procedure

1. Structure around symptoms, read-only diagnostics, bounded remediation steps, verification checks, and rollback.
2. Use exact commands with safe dry-run/preview steps before destructive actions.
3. Rehearse safe diagnostic and recovery commands on an isolated fixture.
4. Run `backstage docs validate --json` to confirm all cross-references resolve.

## Gates and approvals

Never include unredacted credentials or unguarded destructive commands in runbooks.

## Evidence and exit criteria

Verified runbook with tested recovery commands and passing `docs validate`.

## Editorial standards

- Lead with the conclusion or the action; supporting detail follows.
- Make each sentence carry one claim the reader can act on or verify.
- Cut filler: hedges, intensifiers, introductions that restate the heading, and closing summaries that repeat the body.
- Prefer concrete nouns and active verbs, and name who or what acts.
- Use one name per concept throughout the document.
- Replace vague quantities with numbers, ranges, and units.
- Use lists for parallel items, tables for comparisons, and paragraphs for reasoning.
- Write each step so an on-call reader under pressure can run it without reading ahead.

## Local fallback

Offline validation via `backstage docs validate`.
