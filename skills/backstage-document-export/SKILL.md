---
name: backstage-document-export
description: Export canonical Markdown using project-local Backstage workflows, verification gates, and evidence.
---

# Export canonical Markdown

## When to use

Exporting canonical Markdown documents to HTML, DOCX, or PDF deliverables.

## Procedure

1. Validate the source Markdown first with `backstage docs validate --json`.
2. Choose a supported output format (`html`, `docx`, or `pdf`) and run `backstage docs export <input.md> --format <fmt>`.
3. Inspect the generated artifact under `.backstage/docs/exports/` for formatting, links, and headings.
4. Report `unavailable` cleanly if Pandoc is not installed rather than fabricating output.

## Gates and approvals

Outputs are written privately inside `.backstage/docs/exports/` and never overwrite canonical Markdown sources.

## Evidence and exit criteria

Generated export path and visual/structural check of the rendered output.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect pandoc` (upstream content stays in its source repository).
- Local fallback: Requires `pandoc` on PATH (`backstage doctor`); reports `unavailable` if absent.
