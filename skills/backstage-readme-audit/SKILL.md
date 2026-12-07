---
name: backstage-readme-audit
description: Audit a README read-only against a newcomer rubric and the repository — structure, accuracy of commands, license and versions against manifests, badge and icon URLs, images and alt text, links and anchors, and prose — and report confirmed defects with file and line evidence plus the top three fixes by reader impact. Use when asked to review, grade, or check a README, before a release, or when a README change is in a pull request.
---

# Audit a README

## When to use

Reviewing a README for quality or accuracy, grading README health across a monorepo, checking a pull request that edits a README or the manifests it describes, or preparing a release.

## Procedure

1. Run `backstage readme scan --json` (add `--changed` to recheck only READMEs whose own text or manifests changed, `--workspace <dir>` for one package, `--check accuracy,badges` to focus). Each file gets a score, a grade, and an `elements` checklist.
2. Confirm each finding in source before reporting it. Rules by check:
   - **structure**: title, description, install path, usage, table of contents, empty sections, heading levels, length, license and contributing pointers, workspace READMEs.
   - **accuracy**: package scripts, make and just targets, package manager versus lockfile, license versus LICENSE and manifest, runtime versions versus engines and toolchain files, clone URL versus remote, pinned versions, missing paths, undocumented environment variables.
   - **badges**: retired or legacy routes, malformed static badges (unescaped dashes, raw spaces, bad colors or styles), placeholders, tokens, wrong repository, missing or non-default-branch workflows, wrong package names, missing alt text, noise, and unknown icon IDs.
   - **media**: missing or weak alt text, missing or oversized images, unpaired dark and light images, web projects with no screenshot.
   - **links**: broken relative links and anchors, absolute links into the same repository, weak link text, http links.
   - **content**: placeholders, credentials, agent-addressed instructions, code fences without a language, copy-hostile prompts, filler, marketing claims, time-sensitive wording, emoji headings, stripped inline styles.
3. Read the README top to bottom as a newcomer and answer the three first-screen questions: What is this? Does it solve my problem? Can I trust it? Then walk the install path in a clean checkout, or explain why you could not.
4. Report confirmed defects first (with `path:line` and rule ID), then editorial suggestions, then the **top three fixes** ranked by how much reader time each saves.
5. For a pack a reviewer can keep, run `backstage readme evidence` and attach the Markdown path.

## Gates and approvals

Strictly read-only. No URL is fetched; badges and icon rows are validated against their grammar and the repository. Accepted exceptions go into `readme.suppressions` in `backstage.yaml` with a reason, owner, and expiry date, never as silent skips; expired entries stop applying and are listed in the report.

## Evidence and exit criteria

The scan JSON or evidence pack, confirmed findings with locations, the newcomer read, and the top three fixes. A README passes when no finding is at or above `readme.failOn` and the install path was exercised or its gap recorded.

## Upstream and local fallback

- Built-in: `backstage readme scan`, `rules`, and `evidence`, plus `backstage docs validate` for the wider documentation set. Enable the gate with `readme.gate: true` so `backstage quality run` fails on README regressions.
