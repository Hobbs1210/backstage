---
name: backstage-readme-visuals
description: Add the visuals that make a README land — a logo or hero that works in dark and light mode, a screenshot or reproducible terminal recording near the top, architecture diagrams in Mermaid, and a validated tech-stack icon row — each with alt text that carries its information and file sizes that keep the page fast. Use when a README needs a logo, hero, screenshot, GIF, demo, diagram, or tech-stack icons, or when the audit reports media or icon findings.
---

# Add README visuals

## When to use

Adding or fixing a logo, hero banner, screenshot, demo GIF or recording, architecture diagram, or tech-stack icon row; or fixing `readme/image-*`, `readme/theme-image-unpaired`, `readme/no-visual`, or `readme/icon-*` findings.

## Procedure

1. **Logo or hero.** Use the project's existing brand assets (`backstage readme facts` lists detected logos; `backstage-brand-identity` owns brand work). For dark and light variants use `<picture>` with an `<img>` fallback:
   `<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg"><img src="docs/assets/logo-light.svg" alt="<Project> logo" width="160"></picture>`.
   Prefer SVG. Use `width`, `height`, and `align` attributes; GitHub strips `style`.
2. **Screenshot or demo.** Show the result the reader wants, placed right after the description. Store images under `docs/assets/` or `.github/assets/` and link them relatively. Keep each file under 5 MB: crop, compress, or convert long GIFs to MP4 or WebP. Make terminal demos reproducible from a committed script (for example a recorder tape file) so they can be re-recorded when output changes.
3. **Diagrams.** Write architecture and flow diagrams as Mermaid fenced blocks (` ```mermaid `), which GitHub renders and diffs as text; render static images with `backstage docs diagram` only where Mermaid is not rendered. Pair each diagram with a one-sentence summary of what it shows.
4. **Tech-stack icons.** Run `backstage readme icons --json`: it maps the detected stack to icon IDs and builds `https://skillicons.dev/icons?i=<id,…>[&theme=dark|light][&perline=1-50]`. Unknown IDs render as empty slots, so only use IDs it validates (aliases such as `ts`, `py`, `go`, `k8s` resolve to canonical IDs). Prefer `stack: badges` in `backstage.yaml` for static shields badges instead. Keep the row in a `<!-- backstage:readme:stack -->` block so `backstage readme sync` refreshes it.
5. **Alt text.** Describe what the image tells the reader (`Dashboard listing three failing checks with their owners`), not its file name or the word "screenshot". Decorative separators get `alt=""`. Icon rows name the technologies.
6. Run `backstage readme scan --check media,badges` and fix every finding.

## Gates and approvals

Use only images the project owns or may redistribute. Never embed tracking pixels or third-party counters. Brand changes go through `backstage-brand-identity`; UI screenshots that reveal personal data are replaced with synthetic data first.

## Evidence and exit criteria

The added files with their sizes, alt text for each image, the icon URL from `backstage readme icons`, and a clean media and badge scan.

## Upstream and local fallback

- Built-in: `backstage readme icons` (offline icon-ID validation and URL builder), `backstage readme scan --check media`, and `backstage docs diagram` for Mermaid rendering.
