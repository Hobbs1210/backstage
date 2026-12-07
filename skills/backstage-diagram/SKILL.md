---
name: backstage-diagram
description: Render a technical diagram using project-local Backstage workflows, verification gates, and evidence.
---

# Render a technical diagram

## When to use

Rendering a technical architecture, sequence, or workflow diagram from Mermaid source.

## Procedure

1. Author a focused `.mmd` source file matching verified code boundaries or flows.
2. Render with `backstage docs diagram <input.mmd>` (uses strict security level and writes SVG to `.backstage/docs/diagrams/`).
3. Inspect the generated `.svg` artifact and verify labels, edges, and readability.
4. If rendering fails, inspect the redacted `detail` field and fix Mermaid syntax.

## Gates and approvals

Uses strict Mermaid security config and bounded subprocess timeout; outputs stay inside `.backstage/docs/diagrams/`.

## Evidence and exit criteria

Rendered `.svg` artifact path and verified match against source architecture.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect mermaid` (upstream content stays in its source repository).
- Local fallback: Install `mermaid` via `backstage install mermaid --apply` or system `mmdc`; reports `unavailable` cleanly when missing.
