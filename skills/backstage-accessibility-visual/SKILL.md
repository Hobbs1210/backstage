---
name: backstage-accessibility-visual
description: Check visual accessibility (WCAG 1.4.1, 1.4.3, 1.4.4, 1.4.10, 1.4.11, 1.4.12, 1.4.13, 2.2.2, 2.3.1, 2.5.8), covering text and non-text contrast in every theme, color-only meaning, 200% zoom, 320px reflow, text spacing, hover and focus content, motion and reduced-motion, flashing, and target size. Use for themes, design tokens, dark mode, layout, animation, or responsive work. Not for brand identity creation.
---

# Check contrast, reflow, and motion

## When to use

Changing colors, themes, design tokens, typography, layout, responsive breakpoints, tooltips, animation, or touch targets.

## Procedure

1. Run `backstage accessibility scan --json` and review `contrast-insufficient` (declared color pairs), `focus-outline-removed`, `viewport-zoom-disabled`, `motion-preference-unsupported`, `media-autoplay-audio`, and `blink-marquee`.
2. Contrast: text at least 4.5:1 (3:1 for 24px or 18.66px bold); control boundaries, focus indicators, and meaningful graphics at least 3:1 (1.4.11). Check every theme, state (hover, focus, disabled is exempt), and token pair, including colors from variables the scanner cannot resolve.
3. Color: never use color alone for errors, status, links in text, or chart series (1.4.1).
4. Zoom and reflow: at 200% text zoom nothing is lost (1.4.4); at 320 CSS px width content reflows without horizontal scrolling except for content that needs two dimensions (1.4.10). Never disable pinch zoom.
5. Text spacing: inject line height 1.5, paragraph spacing 2, letter spacing 0.12em, word spacing 0.16em, and confirm no clipping (1.4.12).
6. Hover and focus content is dismissible with Escape, hoverable, and persistent (1.4.13).
7. Motion: auto-moving content over 5 seconds can be paused (2.2.2); nothing flashes more than three times per second (2.3.1); respect `prefers-reduced-motion` as best practice.
8. Target size: pointer targets at least 24 by 24 CSS px or meeting the spacing exception (2.5.8).
9. Record measurements (colors, ratios, viewport, zoom level) and add visual or unit tests for token contrast where possible.

## Gates and approvals

Material visual changes require `backstage-design` preview approval before editing the application.

## Evidence and exit criteria

Contrast table per theme and state with ratios, reflow and zoom screenshots, motion review, target-size measurements, and fixed findings with file:line.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage accessibility scan` computes contrast for literal CSS and inline color pairs and detects zoom locks and removed focus outlines offline.
