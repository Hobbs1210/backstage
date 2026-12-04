---
name: backstage-document-review
description: Review technical writing using project-local Backstage workflows, verification gates, and evidence.
---

# Review technical writing

## When to use

Reviewing technical documentation for accuracy, clarity, completeness, and broken links.

## Procedure

1. Run `backstage docs validate --json` and `backstage docs audit` to catch broken links, missing anchors, and lint/spelling findings.
2. Check claims, CLI flags, code examples, and prerequisites against current code.
3. Apply concise editorial improvements that increase clarity without changing technical meaning.
4. Re-run `backstage docs validate --json` after edits.

## Gates and approvals

Preserve factual accuracy; flag unverified technical claims instead of silently guessing.

## Evidence and exit criteria

Clean `docs validate` report and list of verified/corrected claims.

## Editorial standards

- Lead with the conclusion or the action; supporting detail follows.
- Make each sentence carry one claim the reader can act on or verify.
- Cut filler: hedges, intensifiers, introductions that restate the heading, and closing summaries that repeat the body.
- Prefer concrete nouns and active verbs, and name who or what acts.
- Use one name per concept throughout the document.
- Replace vague quantities with numbers, ranges, and units.
- Use lists for parallel items, tables for comparisons, and paragraphs for reasoning.
- When reviewing, quote the passage, label the finding as accuracy, clarity, or completeness, and propose the replacement text.

## Local fallback

Built-in link and anchor checks run offline even when `cspell`/`markdownlint-cli2`/`lychee` are unavailable.
