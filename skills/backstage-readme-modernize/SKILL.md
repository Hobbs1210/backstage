---
name: backstage-readme-modernize
description: Bring a stale README back in line with the project — detect drift between what it says and what manifests, lockfiles, CI, and the tree prove, restructure it into a newcomer's reading order, replace retired badges, and adopt managed blocks for generated regions — while preserving the owner's voice, branding, and hand-written prose. Use when a README describes an older version of the project, after a rename, toolchain switch, or repository move, or when the audit shows accuracy or badge findings.
---

# Modernize a stale README

## When to use

The README predates a package-manager switch (npm to bun or pnpm), a runtime bump, a license change, a repository move or rename, a restructure into workspaces, a CI migration, or a retired badge service; or `backstage-readme-audit` reports accuracy, badge, or link findings across the file.

## Procedure

1. Baseline: run `backstage readme scan --json` and `backstage readme facts --json`; keep the score. List every accuracy, badge, and link finding: these are drift.
2. Build an inventory before editing: for each section, mark it **keep** (accurate), **fix** (drifted claim, with the fact and its evidence), **move** (reference material that belongs in `docs/`), or **drop** (obsolete). Tag anything you could not verify as `[UNVERIFIED]` in your notes; never write a guess into the README.
3. Fix drift from evidence:
   - Commands: use scripts that exist and the lockfile's package manager (`backstage readme facts` lists both with sources).
   - Versions and license: quote engines, `requires-python`, `rust-version`, `go.mod`, `global.json`, and the LICENSE file; make the README, LICENSE, and manifest agree.
   - Badges: replace retired routes with the current ones the finding names; drop badges with no signal; regenerate with `backstage-readme-badges`.
   - Links and images: switch absolute links into the same repository to relative links, fix moved paths, add alt text.
4. Restructure into the reading order (title, description, visual, install path, usage, configuration, development, documentation, contributing, license) without rewriting the owner's prose. Move sections longer than about 60 lines, or tables and lists over 15 items, into `docs/<topic>.md` and leave a two- to four-line summary with a link.
5. Adopt managed blocks for the regions that should track the code: wrap the badges, requirements, install, development, packages, and table-of-contents regions in `<!-- backstage:readme:<name> -->` … `<!-- /backstage:readme:<name> -->`, then run `backstage readme sync` and review its preview.
6. Apply with `backstage readme sync --apply --approve <digest>` and re-run `backstage readme scan`; the score should rise and accuracy findings reach zero.
7. Note in the change what was removed and why (dropped versus deferred), so the owner can restore anything they still want.

## Gates and approvals

Preserve branding, logos, tone, and hand-written sections; change claims, not voice. Managed blocks are rewritten only through the previewed digest. Content moved to `docs/` is never deleted without a link back. A rename or repository move also updates badges, clone URLs, and links in the same change.

## Evidence and exit criteria

Before and after scan scores, the keep/fix/move/drop inventory, the sync digest that was approved, and a passing scan. Any `[UNVERIFIED]` items are listed for the owner rather than written into the README.

## Upstream and local fallback

- Built-in: `backstage readme scan`, `facts`, `badges`, `toc`, and `sync`; `backstage docs validate` checks the pages content moved into.
