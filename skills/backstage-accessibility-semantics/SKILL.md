---
name: backstage-accessibility-semantics
description: Fix names, roles, states, and structure exposed to assistive technology (WCAG 1.3.1, 2.4.6, 2.5.3, 4.1.2, 4.1.3), covering native-first markup, valid ARIA roles and attributes, landmarks, accessible names, live regions, and WAI-ARIA Authoring Practices patterns. Use for custom components, design-system work, icon buttons, status messages, or screen-reader bugs. Not for color or layout issues.
---

# Fix names, roles, and ARIA

## When to use

Building components, reviewing design-system primitives, fixing "screen reader says nothing" or "says the wrong thing" bugs, or adding notifications and status updates.

## Procedure

1. Run `backstage accessibility scan --json` and review `button-name-missing`, `link-name-missing`, `svg-img-name-missing`, `iframe-title-missing`, `aria-role-invalid`, `aria-attribute-invalid`, `aria-hidden-focusable`, and `duplicate-id`.
2. Prefer native semantics: `button`, `a href`, `nav`, `main`, `header`, `footer`, `ul`, `table`, `dialog`, `details`. Use ARIA only when no native element fits, and never add a role that conflicts with the element.
3. Accessible names: every control has a name; icon-only controls get `aria-label` or visually hidden text; visible labels appear in the accessible name (2.5.3); `aria-label` replaces descendant text, so do not hide meaningful content behind it.
4. States and relationships: expose `aria-expanded`, `aria-pressed`, `aria-selected`, `aria-current`, `aria-invalid`, and `aria-describedby` accurately, and keep referenced ids unique and present.
5. Status messages: create the live region (`role="status"` or `aria-live="polite"`, or `role="alert"` for urgent errors) before content changes, and announce results without moving focus (4.1.3).
6. Structure: one main landmark, labelled navigation regions when repeated, and headings that describe their sections (2.4.6).
7. Inspect the accessibility tree in browser developer tools to confirm name, role, and value; an inspector proves the name, a screen reader confirms the experience. Record screen-reader checks with assistive technology and browser versions.
8. Add role and name assertions in tests (`getByRole` with `name`).

## Gates and approvals

Changing roles or ids can break tests, styles, and automation: search all references before editing and keep the change minimal.

## Evidence and exit criteria

Fixed findings with criterion and file:line, accessibility-tree screenshots or notes, role-and-name tests, and screen-reader observations.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage accessibility scan` validates ARIA roles and attributes against WAI-ARIA 1.2 and finds unnamed controls offline.
