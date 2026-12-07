---
name: backstage-readme-badges
description: Choose, build, and maintain README badges that carry real signal — CI on the default branch, published version, coverage, license, minimum runtime — built in the shields.io URL grammar from repository evidence, validated offline for escaping, colors, styles, retired routes, wrong repositories, missing workflows, and package names, and kept current through a managed badges block. Use when adding, fixing, or pruning badges, or when the audit reports badge findings.
---

# Build and maintain README badges

## When to use

Adding badges to a README, replacing broken or retired ones, pruning a badge wall, standardizing badge style, or fixing `readme/badge-*` findings.

## Procedure

1. Run `backstage readme badges --json`. It returns:
   - `suggested`: badges backed by evidence, in signal order (CI for workflows that run on the default branch, registry version for each publishable package, static license from the LICENSE file, minimum runtime from engines or toolchain files), each with its `evidence` path and a confidence. Registry badges are `medium` because publication cannot be proven offline: confirm the package is published before keeping one.
   - `existing`: every badge already in the README with its kind and any problems.
   - `stack`: optional static tech-stack badges.
2. Keep three to eight informative badges, one line or one row, in this order: CI, version, coverage, license, runtime. Drop vanity and counter badges ("made with", visitor counters, stars, followers) unless the owner wants them.
3. Write each badge as a link so it is clickable: `[![<meaning>](<image>)](<target>)`. Alt text states the meaning (`CI status`, `License: MIT`, `npm version`), never a file name.
4. Static badge grammar, for hand-made badges: `https://img.shields.io/badge/<label>-<message>-<color>`. In the path, write a literal `-` as `--`, `_` as `__`, a space as `_` or `%20`, and percent-encode `%`, `#`, `?`, `/`. The last single-dash segment is always the color: a named color (`brightgreen`, `green`, `yellow`, `orange`, `red`, `blue`, `grey`, `lightgrey`, plus `success`, `important`, `critical`, `informational`, `inactive`), a hex value, or a CSS color. Styles: `flat` (default), `flat-square`, `plastic`, `for-the-badge`, `social`. `link=` only works inside `<object>`; use a Markdown link instead.
5. Current dynamic routes: `/github/actions/workflow/status/<owner>/<repo>/<workflow-file>.yml` (not the retired `/github/workflow/status/`), `/github/v/release/<owner>/<repo>`, `/npm/v/<package>`, `/pypi/v/<package>`, `/crates/v/<crate>`, `/nuget/v/<id>`, `/codecov/c/github/<owner>/<repo>`. Never put a token in a badge URL.
6. Put the chosen badges inside `<!-- backstage:readme:badges -->` … `<!-- /backstage:readme:badges -->` so `backstage readme sync` regenerates them when workflows, packages, the license, or runtime requirements change.
7. Run `backstage readme scan --check badges` and fix everything it reports.

## Gates and approvals

No badge without evidence: a CI badge needs a workflow in `.github/workflows/` that runs on the default branch; a version badge needs a manifest that declares the package; a license badge needs a LICENSE file whose license it names. Badge URLs are validated, never fetched.

## Evidence and exit criteria

The suggested badges with their evidence, the final badge block, and a clean `backstage readme scan --check badges`. Registry badges kept at medium confidence are noted for the owner to confirm publication.

## Upstream and local fallback

- Built-in: `backstage readme badges` (builder and inventory) and `backstage readme scan --check badges` (offline validator for escaping, colors, styles, parameters, retired and legacy routes, repository, workflow, and package consistency).
