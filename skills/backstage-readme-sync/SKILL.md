---
name: backstage-readme-sync
description: Keep a README current as the code changes — regenerate managed blocks (badges, table of contents, requirements, install, usage, development, configuration, packages, stack, tree, license) from manifests through a reviewed digest, recheck READMEs whose manifests changed, and gate regressions in quality runs and CI. Use after changing scripts, dependencies, runtime versions, license, CI workflows, or workspace layout, or when setting up README drift checks.
---

# Keep a README in sync

## When to use

A change touches `package.json` scripts or engines, lockfiles, `pyproject.toml`, `Cargo.toml`, `go.mod`, a Makefile or justfile, the LICENSE, `.github/workflows/`, `.env.example`, or workspace layout; or the team wants README drift caught automatically.

## Procedure

1. Recheck what the change could have made stale: `backstage readme scan --changed`. A changed manifest rechecks the README in its directory even when the README itself is untouched.
2. Preview managed blocks: `backstage readme sync` (or `backstage readme sync docs/guide/README.md` for another file). Each block reports `update`, `current`, `empty` (no facts to render), `unknown` (unrecognized name, left alone), or `unclosed`. Supported names: `badges`, `toc`, `requirements`, `install`, `usage`, `development`, `configuration`, `packages`, `stack`, `tree`, `license`.
3. Review the preview (`--json` includes the full updated text), then apply with `backstage readme sync --apply --approve <digest>`. The digest binds the file's current content: an edit after the preview invalidates it.
4. Fix anything outside the blocks by hand: prose that mentions old commands, versions, or paths, then re-run `backstage readme scan`.
5. To catch drift continuously, set in `backstage.yaml`:
   ```yaml
   readme:
     gate: true      # backstage quality run fails on README findings at or above failOn
     failOn: high
   ```
   With the gate on, `backstage ci init` adds a `backstage readme scan` step to the generated CI workflow; `backstage quality run` runs the same check locally.
6. To add a block to an existing README, wrap the region by hand — `<!-- backstage:readme:install -->` on the line before and `<!-- /backstage:readme:install -->` on the line after — then preview the sync.

## Gates and approvals

Only content between matching markers is rewritten, and only with the previewed digest; text outside the blocks, unknown blocks, and unclosed blocks are never touched. A README change ships in the same pull request as the code change that caused it.

## Evidence and exit criteria

The sync preview, the approved digest, and a passing `backstage readme scan`; with the gate enabled, a passing `backstage quality run`.

## Upstream and local fallback

- Built-in: `backstage readme sync`, `backstage readme scan --changed`, and the `readme` quality gate.
