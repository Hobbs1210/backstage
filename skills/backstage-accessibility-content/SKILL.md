---
name: backstage-accessibility-content
description: Review text alternatives and content structure (WCAG 1.1.1, 1.2.1–1.2.5, 1.3.1, 1.4.5, 2.4.2, 2.4.4, 3.1.1, 3.1.2), covering image alt text quality, decorative images, link purpose, headings, page titles, language, tables, captions, transcripts, and audio description. Use for content pages, marketing sites, documentation, image-heavy or media features. Not for document files such as PDF (use backstage-accessibility-documents).
---

# Review text alternatives, links, and media

## When to use

Publishing or reviewing pages with images, icons, charts, links, headings, tables, embedded video or audio, or multilingual content.

## Procedure

1. Run `backstage accessibility scan --json` and review `img-alt-missing`, `svg-img-name-missing`, `link-name-missing`, `link-text-generic` (advisory), `html-lang-missing`, `page-title-missing`, `table-headers-missing` (advisory), `heading-level-skipped` (advisory), `video-captions-missing` (advisory), and `meta-refresh-timed`.
2. Alt text: describe the purpose, not the pixels; use `alt=""` for decorative images; charts get a summary plus a data table; never use file names, "image of", or placeholder text. Ask the content owner when meaning is unclear rather than guessing.
3. Links: link text describes the destination, or programmatic context (list item, table cell, paragraph, `aria-describedby`) makes it clear (2.4.4). Identify links that open new windows or download files.
4. Structure: descriptive page titles that update on route change (2.4.2); headings that reflect the outline; data tables with `th` and `scope` or headers; lists marked up as lists.
5. Language: `lang` on the root (3.1.1) and on passages in other languages (3.1.2).
6. Media: captions for prerecorded audio in video (1.2.2), live captions where applicable (1.2.4), audio description or a full text alternative for visual-only information (1.2.3, 1.2.5), transcripts for audio-only content (1.2.1), and accessible player controls.
7. Avoid images of text except logos (1.4.5).
8. Record decisions for each image group and media item and add tests for page titles and language where the framework supports them.

## Gates and approvals

Content meaning belongs to its owner: propose alt text and captions for review instead of publishing guesses.

## Evidence and exit criteria

Image inventory with alt decisions, link review notes, media alternatives checklist, and fixed findings with file:line.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage accessibility scan` finds missing alternatives, unnamed links, missing language and titles, header-less tables, and caption-less video markup offline.
