---
name: backstage-release
description: Prepare a release using project-local Backstage workflows, verification gates, and evidence.
---

# Prepare a release

## When to use

Preparing, verifying, and cutting a software or package release.

## Procedure

1. Run full verification: lint, typecheck, test suite, build, and clean-consumer package smoke test.
2. Verify `backstage validate --json`, `backstage docs validate --json`, and version consistency across manifests and CLI output. When `compliance` is configured, attach `backstage compliance evidence` output and resolve license findings before distributing artifacts. Run `backstage hygiene scan --json` and resolve focused tests, unlisted and production devDependencies, and migration integrity findings before tagging.
3. When the project keeps specs, run `backstage spec status` and `backstage spec validate`: every change shipping in the release is verified (`backstage-spec-verify`) and archived into the specs of record (`backstage-spec-archive`), and none is left with unchecked tasks.
4. Run `backstage readme scan --json` and `backstage readme sync`: badges, install commands, runtime requirements, and version pins in the README match the release, and any managed blocks are current (`backstage-readme-sync`).
5. Record compatibility limits, migration notes, and rollback steps in release notes/evidence.
6. Obtain separate explicit publication approval before tagging or publishing to any registry.

## Gates and approvals

Never publish, tag, or push release artifacts without explicit publication approval and green clean-fixture smoke tests.

## Evidence and exit criteria

Passing full verification log, clean-consumer smoke test result, and version/changelog check.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Local fallback: Local `bun pm pack` / clean-directory smoke tests verify releases offline prior to publication.
