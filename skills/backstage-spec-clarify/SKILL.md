---
name: backstage-spec-clarify
description: Resolve ambiguity in a spec before planning — scan for clarification markers, placeholders, vague requirements, and uncovered categories, ask the owner at most five high-impact questions one at a time with a recommended answer, and write each answer back into the artifact with a dated Clarifications log. Use when a spec has [NEEDS CLARIFICATION] markers or TODOs, when requirements are vague or unmeasurable, or before design and task breakdown.
---

# Resolve ambiguity and clarification markers

## When to use

After a proposal or PRD is drafted and before design or tasks, whenever `backstage spec analyze` reports `spec/needs-clarification`, `spec/placeholder`, or `spec/vague-requirement`, or when a reviewer finds an area underspecified.

## Procedure

1. Run `backstage spec analyze <change> --json` and list the clarification, placeholder, and vague-requirement findings with their locations.
2. Scan the spec against a fixed taxonomy and mark each area clear, partial, or missing: functional scope, data and lifecycle, user flow, non-functional targets, integrations and dependencies, failure and edge cases, constraints and trade-offs, terminology, and how completion is recognized.
3. Rank open items by impact: scope, then security and privacy, then user experience, then technical detail. Ask at most five questions in a session, one at a time. Offer multiple choice with a **Recommended** option and its reason, or ask for a short answer of a few words.
4. After each answer, update the artifact at once: replace the marker, rewrite the requirement or scenario, add the measurable threshold, and append `- Q: ... → A: ...` under `## Clarifications` / `### Session YYYY-MM-DD`.
5. Defer only implementation method, technology comparison, and task breakdown to `backstage-spec-design`; never defer a scope, security, or privacy decision to implementation.
6. Re-run `backstage spec analyze <change>` and repeat until no `spec/needs-clarification` or `spec/unconfirmed-assumption` finding remains. When the owner defers an item, replace its marker with a `- Deferred: <question> (owner: <name>, decide by: <date or milestone>)` entry under `## Clarifications`, or move it to a follow-up change; a marker left in place keeps blocking implementation and archive.

## Gates and approvals

Only the owner answers; never resolve a marker by guessing. Writes stay inside the change or feature directory.

## Evidence and exit criteria

An updated spec with a dated Clarifications log, no unresolved markers on in-scope work, and measurable thresholds in place of vague terms. `backstage spec analyze` shows the markers gone.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect spec-kit` (upstream content stays in its source repository).
- Local fallback: `backstage spec analyze` finds markers, placeholders, and vague terms offline; the Clarifications log is plain Markdown.
