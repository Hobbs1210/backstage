<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="workflows.md">Workflows</a> · <a href="architecture.md">Architecture</a></p>

# Brand Identity & Design System

Backstage uses the **Back-Fold Ribbon × Parallax Cobalt** identity — a standalone sculptural lowercase **`b`** whose cobalt ribbon loop tucks behind its foreground stem with a crisp 45° fold shadow crease.

> [!NOTE]
> Backstage (this repository) is a local-first Bun CLI and engineering toolkit for AI coding clients. Its visual identity is intentionally distinct from Spotify Backstage.

---

## Mark & Lockup System

All canonical vector assets live under `docs/assets/brand/` alongside machine-readable design tokens ([`tokens.css`](assets/brand/tokens.css) and [`tokens.json`](assets/brand/tokens.json)).

### Horizontal Lockups

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/backstage-lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/backstage-lockup-light.svg" />
    <img alt="Backstage horizontal lockup" src="assets/brand/backstage-lockup-light.svg" height="56" />
  </picture>
</div>

### Standalone Marks & App Tile

| Variant | Preview | Asset Path | Intended Surface |
| --- | :---: | --- | --- |
| Primary (Dark) | <img src="assets/brand/backstage-mark-dark.svg" alt="Backstage mark dark" width="40" height="40" /> | `docs/assets/brand/backstage-mark-dark.svg` | Dark UI, terminal docs, dark-mode headers (`#0B0E14` / `#111622`) |
| Primary (Light) | <img src="assets/brand/backstage-mark-light.svg" alt="Backstage mark light" width="40" height="40" /> | `docs/assets/brand/backstage-mark-light.svg` | Light UI, light-mode docs, documentation sheets (`#F6F7FA` / `#FFFFFF`) |
| Monochrome (Dark) | <img src="assets/brand/backstage-mark-mono-dark.svg" alt="Backstage monochrome mark dark" width="40" height="40" /> | `docs/assets/brand/backstage-mark-mono-dark.svg` | Single-ink white stamps over photography or dark surfaces |
| Monochrome (Light) | <img src="assets/brand/backstage-mark-mono-light.svg" alt="Backstage monochrome mark light" width="40" height="40" /> | `docs/assets/brand/backstage-mark-mono-light.svg` | Single-ink obsidian stamps, print, and monochrome exports |
| App Tile / Favicon | <img src="assets/brand/backstage-mark-tile.svg" alt="Backstage app tile" width="40" height="40" /> | `docs/assets/brand/backstage-mark-tile.svg` | Favicons, launcher tiles, package avatars, social cards |
| Hero Banner (Dark / Light) | — | `docs/assets/backstage-hero-dark.svg` · `backstage-hero-light.svg` | GitHub `<picture>` theme-switching README headers |

### Usage Rules

- **Minimum size**: `16px × 16px` for the standalone mark (`viewBox="0 0 64 64"`).
- **Clear space**: Maintain at least `0.25×` mark height around all sides of the mark or lockup.
- **GitHub theme switching**: Embed lockups and hero banners using `<picture>` with `prefers-color-scheme: dark` and `prefers-color-scheme: light` `<source>` rules so GitHub renders the right contrast polarity automatically.
- **Avoid distortion**: Do not recolor the fold crease with unrelated gradients, add drop-shadow glows, or place the dark mark on light surfaces.

---

## Parallax Cobalt Color System

Canonical tokens are defined in [`docs/assets/brand/tokens.css`](assets/brand/tokens.css) and [`docs/assets/brand/tokens.json`](assets/brand/tokens.json).

### Brand Accents

| Token | Hex | Role |
| --- | --- | --- |
| `brand.cobaltDark` | `#3B82F6` | Ribbon loop fill on dark surfaces |
| `brand.cobaltLight` | `#2563EB` | Ribbon loop fill on light surfaces and solid action accent |
| `brand.foldDark` | `#1D4ED8` | 45° fold shadow crease on dark surfaces |
| `brand.foldLight` | `#1E40AF` | 45° fold shadow crease on light surfaces |
| `brand.obsidian` | `#111318` | Foreground stem and primary light-mode ink |
| `brand.chalk` | `#F5F6F8` | Foreground stem and primary dark-mode ink |
| `brand.slate` | `#6B768B` | Architectural neutral reference |

### Dark & Light Surface Tokens

| Role | Dark Theme | Light Theme | Usage |
| --- | --- | --- | --- |
| `bgCanvas` | `#0B0E14` | `#F6F7FA` | Page canvas background |
| `bgSurface` | `#111622` | `#FFFFFF` | Primary cards and panels |
| `bgElevated` | `#181F30` | `#EDF0F7` | Elevated headers, code frames, and hover states |
| `borderSubtle` | `#232C42` | `#DCE2EE` | Hairline rules and card boundaries |
| `borderStrong` | `#33415C` | `#B8C3D9` | Active frames and emphasized inputs |
| `inkPrimary` | `#F5F6F8` | `#111318` | Headings and primary copy |
| `inkSecondary` | `#9BA6BC` | `#4B5568` | Supporting copy and metadata |
| `inkMuted` | `#8491AB` | `#525E75` | Captions and secondary labels |
| `accentSolid` | `#2563EB` | `#2563EB` | Primary button and active indicator background |
| `accentOnSolid` | `#FFFFFF` | `#FFFFFF` | Foreground ink on solid accent |
| `accentText` | `#60A5FA` | `#1D4ED8` | Inline links and interactive labels |
| `ok` | `#4ADE80` | `#15803D` | Passing gates and healthy status |
| `warn` | `#FBBF24` | `#A16207` | Advisory notices and drift warnings |
| `err` | `#F87171` | `#B91C1C` | Failed checks and blocking conflicts |

---

## Typography Scale

- **Sans**: `-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Inter', 'Segoe UI', system-ui, sans-serif`
- **Mono**: `ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace`

| Role | Size | Line Height | Weight | Tracking |
| --- | --- | --- | --- | --- |
| Display | `44px` | `1.08` | `700` | `-0.032em` |
| H1 | `32px` | `1.15` | `680` | `-0.026em` |
| H2 | `22px` | `1.25` | `650` | `-0.020em` |
| Body | `15px` | `1.58` | `400` | `0` |
| Small | `13px` | `1.50` | `400` | `0` |
| Code | `13px` | `1.55` | `500` | `0` |

---

## Verification Evidence

The identity system was generated and verified using Backstage's own `backstage-brand-identity` workflow:

- **WCAG 2.1 contrast**: 20/20 foreground/background pairs pass AA (`>= 4.5:1`); 12/20 exceed AAA (`>= 7.0:1`).
- **Offline CSP**: Verified with strict `default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'` and zero remote requests.
- **Responsive checks**: Verified in headless Chromium at `1440×900`, `1280×800`, `768×1024`, and `390×844` with zero console/page errors and zero horizontal overflow.
