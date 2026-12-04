---
name: backstage-readme-monorepo
description: Structure READMEs across a monorepo — a root README that indexes every declared workspace package with one install path, and short package READMEs that state purpose, usage, and how to work on the package from the root without repeating root install steps. Use when a repository declares workspaces (package.json workspaces, pnpm-workspace.yaml, Cargo workspace members, go.work, deno workspace) or the audit reports workspace or monorepo-index findings.
---

# Structure monorepo READMEs

## When to use

A repository with declared workspaces needs a root index, packages without READMEs, package READMEs that contradict the root, or `readme/workspace-missing-readme` and `readme/monorepo-no-index` findings.

## Procedure

1. Run `backstage readme facts --json`: `workspaces` lists each declared member with its name and README path (or null). Run `backstage readme scan` to see every package README's score.
2. **Root README.** One install path for the whole repository, then a Packages table generated into a managed block:
   ```markdown
   ## Packages

   <!-- backstage:readme:packages -->
   <!-- /backstage:readme:packages -->
   ```
   Run `backstage readme sync` to fill it (package name linked to its README, and its path). Add a one-line purpose column by hand outside the block if the team wants one.
3. **Package READMEs.** Draft missing ones with `backstage readme new --workspace <path> --template minimal`. Each states what the package is for, how to use it (import, command, or endpoint), and how to build or test it from the root (`<pm> --filter <name> test`, `cargo test -p <crate>`, `go test ./<dir>/...`). Link back to the root for installation instead of repeating it.
4. Keep package names, versions, and badges in each package README pointed at that package (registry badges must name the package's own manifest).
5. Exclude private or internal packages from the index only with a stated reason in the README or in `readme.suppressions`.
6. Re-run `backstage readme scan` until root and package READMEs pass.

## Gates and approvals

Package READMEs never copy the root's install steps or license text; they link to them. Generated tables live in managed blocks and change only through a reviewed `backstage readme sync` digest.

## Evidence and exit criteria

Every declared workspace is listed in the root index and has a README (or a recorded reason), and `backstage readme scan` passes for all of them.

## Upstream and local fallback

- Built-in: `backstage readme facts` (declared workspace detection), `backstage readme new --workspace`, `backstage readme sync` (packages block), and `backstage readme scan`.
