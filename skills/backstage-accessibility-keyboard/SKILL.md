---
name: backstage-accessibility-keyboard
description: Verify keyboard operation and focus management (WCAG 2.1.1, 2.1.2, 2.1.4, 2.4.1, 2.4.3, 2.4.7, 2.4.11, 3.2.1), covering tab order, visible focus, skip links, dialogs and popovers, route changes, roving tabindex, and shortcut conflicts. Use for menus, dialogs, custom widgets, single-page navigation, or focus bugs. Not for screen-reader wording (use backstage-accessibility-semantics).
---

# Verify keyboard and focus behavior

## When to use

Building or reviewing interactive components (menus, tabs, comboboxes, dialogs, carousels, grids), client-side routing, drag-and-drop, or keyboard shortcuts.

## Procedure

1. Run `backstage accessibility scan --json` and review `click-handler-non-interactive`, `tabindex-positive`, `aria-hidden-focusable`, and `focus-outline-removed` findings; confirm each in source.
2. Replace clickable `div` and `span` elements with native `button` or `a href`. If a custom widget is unavoidable, follow the matching WAI-ARIA Authoring Practices keyboard pattern (arrow keys within composite widgets, Tab between widgets, Home and End where expected).
3. Walk every flow with Tab, Shift+Tab, Enter, Space, Escape, and arrow keys. Focus order must match meaning (2.4.3), focus must never be trapped (2.1.2), and every function must work without a pointer (2.1.1).
4. Dialogs: move focus into the dialog on open, keep it inside while modal (native `dialog` with `showModal()` or `inert` on the background), close on Escape, and return focus to the trigger on every dismissal path.
5. Route changes: move focus to the new page heading or main region and update the document title.
6. Focus visibility: a visible indicator in every theme with at least 3:1 contrast, and focused elements not fully hidden by sticky headers or banners (2.4.11).
7. Single-character shortcuts can be disabled or remapped, or only work when the component has focus (2.1.4). Provide a skip link or landmarks to bypass repeated blocks (2.4.1).
8. Add keyboard tests (see `backstage-accessibility-testing`) and record the manual walk-through.

## Gates and approvals

Behaviour changes to shared components need review by component owners; prefer native elements over ARIA re-implementations.

## Evidence and exit criteria

Per-component keyboard map, fixed findings with file:line, focus-management tests, and a dated manual walk-through record.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage accessibility scan` detects non-interactive click handlers, positive tabindex, focusable hidden content, and removed outlines offline.
