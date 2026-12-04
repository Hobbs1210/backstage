---
name: backstage-profile
description: Choose project guidance using project-local Backstage workflows, verification gates, and evidence.
---

# Choose project guidance

## When to use

Selecting compatible Backstage stack profiles and pinned dependencies for a repository.

## Procedure

1. Run `backstage profiles detect` and `backstage profiles list` to inspect detected frameworks and resolved versions.
2. Inspect any candidate profile dependency routing with `backstage profiles inspect <profile>`.
3. Enable or disable explicit overrides via `backstage profiles enable|disable <profile> --apply`.
4. Re-run `backstage sync --dry-run` and `backstage config validate --json` to verify compatibility.

## Gates and approvals

Config edits require `--apply` and write only project-local `backstage.yaml` (preserving user preferences).

## Evidence and exit criteria

`backstage config validate --json` passing with clean `backstage scan` alignment.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect addy` (upstream content stays in its source repository).
- Local fallback: Profile routing is driven locally by `registry/profiles.json`.
