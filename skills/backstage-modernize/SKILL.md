---
name: backstage-modernize
description: Modernize an existing system using project-local Backstage workflows, verification gates, and evidence.
---

# Modernize an existing system

## When to use

Upgrading runtimes, dependencies, APIs, or deprecated patterns across a codebase.

## Procedure

1. Inventory runtimes, lockfile-resolved versions, and boundaries with `backstage scan --json`.
2. Identify compatibility constraints and select one reversible modernization slice at a time. Clear unused and unlisted dependencies first (`backstage-hygiene-dependencies`) so upgrades touch only what is used.
3. Exercise existing consumers and integration tests before and after the upgrade.
4. Update directly related docs and configuration schemas, then run `backstage validate` and `backstage quality run --approve <digest>`.

## Gates and approvals

Major contract or runtime boundary shifts require `backstage-architecture` approval.

## Evidence and exit criteria

Updated manifest/lockfile diff, compatibility notes, and passing verification outputs.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect addy` (upstream content stays in its source repository).
- Local fallback: Offline scan and lockfile parsing work across npm, Bun, pnpm, yarn, .NET, Rust, Go, and Python.
