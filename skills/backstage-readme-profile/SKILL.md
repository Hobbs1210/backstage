---
name: backstage-readme-profile
description: Write a GitHub profile README for a person (the owner/owner repository) or an organization (profile/README.md in the .github repository) — a short introduction, current focus, pinned work with links, a validated tech-stack icon row, and contact links — accessible, fast, and free of trackers. Use when asked to create or improve a personal or organization profile README.
---

# Write a profile README

## When to use

A personal profile repository (repository name equals the owner, such as `octo/octo`) or an organization's `.github` repository with `profile/README.md`. Backstage detects both and skips install, license, and vanity-badge checks that do not apply to profiles.

## Procedure

1. Ask the owner for what only they know: how they want to be introduced, current focus, the three to six projects to feature, and which contact links to show. Never invent achievements, employers, or metrics.
2. Structure, top to bottom:
   - One H1 with the person's or organization's name, and one or two sentences of introduction.
   - Current focus as a short list.
   - Featured work: each item a link with a one-line description of what it does.
   - Tech stack: run `backstage readme icons --json` in a representative project, or pick IDs the validator accepts, and render one `skillicons.dev` row with alt text naming the technologies.
   - Contact or community links with descriptive link text.
3. Dynamic cards (statistics, streaks, typing banners, visitor counters) load from third-party services on every view. Add them only if the owner asks, give each alt text, and never use counters that track visitors.
4. Keep it short: a profile README is read in seconds. Prefer text and one icon row over image walls; check it on a phone-width window.
5. Run `backstage readme scan` (it audits `profile/README.md` and owner/owner READMEs with profile rules) and fix alt text, link, and icon findings.

## Gates and approvals

All personal details come from the owner. No tracking pixels or visitor counters by default. Organization profiles describe the organization's public work, not internal projects.

## Evidence and exit criteria

The owner's confirmed content, the written profile README, and a clean `backstage readme scan`.

## Upstream and local fallback

- Built-in: `backstage readme icons` (validated icon rows) and `backstage readme scan` with profile detection.
