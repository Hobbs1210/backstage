---
name: backstage-accessibility-mobile
description: Audit native mobile accessibility for iOS (SwiftUI, UIKit), Android (Compose, Views), React Native, Flutter, and .NET MAUI, covering accessibility labels, traits and roles, focus order and grouping, Dynamic Type and font scaling, touch targets, contrast, orientation, motion, and VoiceOver and TalkBack testing (WCAG via WCAG2ICT, EN 301 549 clause 11). Use for mobile screens or components. Not for responsive web (use backstage-accessibility-visual).
---

# Audit native mobile accessibility

## When to use

Building or reviewing native or cross-platform mobile screens, custom controls, gestures, or design-system components for apps.

## Procedure

1. Identify the platform and framework, then confirm the equivalent properties: iOS `accessibilityLabel`, traits, and `accessibilityElements`; Android `contentDescription`, roles, and `importantForAccessibility`; React Native `accessibilityLabel`, `accessibilityRole`, and `accessibilityState`; Flutter `Semantics`; MAUI `SemanticProperties`.
2. Every interactive element has a name, role, and state; decorative images are hidden from assistive technology; related content is grouped so one swipe reads one meaningful unit.
3. Focus and reading order follow the visual order; custom gestures have a button alternative (2.5.1, 2.5.7); motion-triggered features can be disabled (2.5.4).
4. Text scales with Dynamic Type or font scale up to the largest setting without truncation; layouts work in both orientations (1.3.4).
5. Touch targets meet platform guidance (44 by 44 points on iOS, 48 by 48 dp on Android), which exceeds the WCAG 2.5.8 minimum.
6. Contrast meets 4.5:1 for text and 3:1 for controls in light and dark modes; reduce-motion and bold-text settings are respected.
7. Test with VoiceOver on a real iOS device and TalkBack on Android, plus Accessibility Inspector or Accessibility Scanner; record device, OS, and app versions. Add UI tests that query by accessibility label or role.

## Gates and approvals

Shared component changes need component-owner review. An inspector proves names and roles; only a screen-reader pass confirms the experience.

## Evidence and exit criteria

Per-screen checklist with platform properties, screen-reader test records, font-scale and orientation screenshots, target measurements, and UI tests.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage compliance inventory` lists declared mobile permissions; native accessibility checks require platform tools.
