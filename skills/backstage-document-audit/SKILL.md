---
name: backstage-document-audit
description: Audit a documentation set using project-local Backstage workflows, verification gates, and evidence.
---

# Audit a documentation set

## When to use

Running a full-repository documentation quality, link, spelling, and freshness audit.

## Procedure

1. Run `backstage docs validate --json` to check all relative links, `#heading` anchors, and case-insensitive `.md`/`.mdx` references.
2. Run `backstage docs audit` to invoke available local linters (`cspell`, `markdownlint-cli2`, `lychee` offline).
3. Run `backstage readme scan --json` for the root and workspace READMEs: accuracy against manifests, badges, images, links, and prose (`backstage-readme-audit`).
4. Inventory stale examples, missing prerequisites, and orphaned pages.
5. Report confirmed defects separately from optional tool unavailability.

## Gates and approvals

Strictly read-only; remote URLs are never fetched during offline audits.

## Evidence and exit criteria

`docs validate` + `docs audit` JSON reports and prioritized remediation list.

## Editorial standards

- Lead with the conclusion or the action; supporting detail follows.
- Make each sentence carry one claim the reader can act on or verify.
- Cut filler: hedges, intensifiers, introductions that restate the heading, and closing summaries that repeat the body.
- Prefer concrete nouns and active verbs, and name who or what acts.
- Use one name per concept throughout the document.
- Replace vague quantities with numbers, ranges, and units.
- Use lists for parallel items, tables for comparisons, and paragraphs for reasoning.

## Local fallback

Built-in Markdown link/anchor validation always runs even if external audit CLIs are not installed.
