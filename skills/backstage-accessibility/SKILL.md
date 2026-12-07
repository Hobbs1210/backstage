---
name: backstage-accessibility
description: Route an accessibility review against WCAG 2.2 Level AA (or the 2.0/2.1 baseline a law requires), combining automated checks, source confirmation, and recorded manual tests, then dispatching keyboard, semantics, forms, visual, content, document, mobile, testing, or conformance work. Use before shipping UI, when asked "is this accessible", or for ADA, Section 508, EN 301 549, or EAA questions.
---

# Route an accessibility review

## When to use

Reviewing or changing any user interface, validating keyboard and screen-reader behaviour, triaging accessibility issues, or preparing for an accessibility audit or procurement questionnaire.

## Procedure

1. Pick the baseline: `compliance.accessibility` in `backstage.yaml`, or the standard the obligation requires (Section 508 uses WCAG 2.0 AA; ADA Title II, EN 301 549 V3.2.1, and the EAA use WCAG 2.1 AA). Default to WCAG 2.2 AA.
2. Start a task: `backstage workflows start accessibility --scope "<screens or components>" --criteria "<criteria verified>"`.
3. Run `backstage accessibility scan --json` (add `--changed` to limit it to uncommitted working-tree files; for a committed branch, run the full scan and focus on files the diff touches) and `backstage accessibility criteria` for the manual test procedure of every criterion.
4. Confirm each automated finding in source and separate `basis: failure` (likely criterion failure) from `basis: advisory` (best practice or heuristic). Never report best practice as a WCAG failure.
5. Dispatch the fewest specialists that cover the change:
   - New or changed components: `backstage-accessibility-semantics` and `backstage-accessibility-keyboard`.
   - Forms, sign-in, checkout: `backstage-accessibility-forms`.
   - Color, themes, layout, motion: `backstage-accessibility-visual`.
   - Images, links, headings, language, media: `backstage-accessibility-content`.
   - PDFs and Office files: `backstage-accessibility-documents`; native apps: `backstage-accessibility-mobile`.
   - Regression coverage: `backstage-accessibility-testing`; ACR, VPAT, or statement: `backstage-accessibility-conformance`.
6. Run rendered checks in a real browser (axe-core or pa11y through operator-approved, pinned tooling, or `backstage-web-quality`) and record keyboard and screen-reader tests with tester, assistive technology, browser, and date.
7. Fix confirmed issues native-HTML first, add regression tests, and complete with the scan output plus the manual test record.

## Motion

For changes that affect motion, run `review-animations` (`backstage registry inspect emil-skills`) with `backstage-accessibility-visual`. Give auto-playing or looping motion a pause control and avoid flashing (WCAG 2.2.2 and 2.3.1, Level A). Honoring `prefers-reduced-motion` is a Backstage requirement for every animation; report it against WCAG 2.3.3 only as a Level AAA criterion, never as an AA failure. Motion must never block input or keyboard focus, and must be interruptible. Verify with reduced-motion emulation, keyboard and touch input, and rapid interruption, and record the result in the manual test record.

## Gates and approvals

Never claim conformance from automated checks; they cover a minority of criteria. Material visual redesigns go through `backstage-design` preview approval. Conformance claims go through `backstage-accessibility-conformance` (critical mode).

## Evidence and exit criteria

Automated findings with criterion, file:line, and fix; the coverage matrix (findings, no automated findings, manual only); manual test records; and an explicit list of criteria not yet tested.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Motion skills: `backstage registry inspect emil-skills` (`emil-design-eng`, `improve-animations`, `review-animations`; upstream content stays in its source repository).
- Local fallback: `backstage accessibility scan` and `backstage accessibility criteria` run offline over HTML, JSX, Vue, Svelte, Angular, Razor, and CSS.
