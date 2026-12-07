---
name: backstage-accessibility-documents
description: Audit document accessibility for PDF (tagged structure, PDF/UA, reading order), Word, PowerPoint, Excel, EPUB, Markdown, and generated documents against EN 301 549 clause 10 and WCAG-derived requirements. Use when publishing or generating reports, invoices, statements, slide decks, or docs. Not for web pages (use backstage-accessibility).
---

# Audit document accessibility

## When to use

Publishing downloadable documents, generating PDFs or Office files from code, or auditing a documentation or knowledge-base corpus.

## Procedure

1. Inventory the documents in scope (published files and generators in code such as PDF libraries or templating). Prefer fixing the source template or generator over individual files.
2. For each format verify:
   - Title and language metadata set; meaningful file names.
   - Real structure: headings, lists, tables with header rows, and reading order that matches visual order (PDF tags, Word styles, slide titles, sheet names).
   - Text alternatives for images and charts, with decorative images marked as such.
   - Link text that makes sense out of context; no information conveyed by color alone; sufficient contrast.
   - Forms in PDFs are labelled and keyboard operable, or replaced with web forms.
3. For PDFs, run a PDF/UA validator such as veraPDF through operator-approved, pinned tooling and record the version; automated checks do not judge alt-text quality or reading-order intent.
4. For Markdown docs, run `backstage docs validate` and check heading order, link text, image alt text, and descriptions for diagrams (keep diagram source and add a text summary).
5. For generators, add tagging and metadata options in code and a test that asserts the output declares title, language, and structure.
6. Give authors native-app fix steps (for example using the application's accessibility checker) alongside technical detail.
7. Record results per document with tool versions and manual checks.

## Gates and approvals

Never auto-generate alt text or reorder content without author review. Batch fixes are limited to metadata unless a person approves the changes.

## Evidence and exit criteria

Document inventory with per-format results, validator output with versions, generator changes with tests, and remaining manual items.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage docs validate` and `backstage docs audit` check Markdown structure and links offline; binary formats need operator-installed validators.
