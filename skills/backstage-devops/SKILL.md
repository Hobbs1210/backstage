---
name: backstage-devops
description: Inspect delivery infrastructure using project-local Backstage workflows, verification gates, and evidence.
---

# Inspect delivery infrastructure

## When to use

Configuring CI workflows, build pipelines, packaging, or delivery guardrails.

## Procedure

1. Inspect manifests, ownership, and existing workflows with `backstage scan --json`.
2. Scaffold or verify Backstage CI checks safely: `backstage ci init` (preview), then `backstage ci init --apply`.
3. Pin external GitHub Actions by full commit SHA, set minimal `permissions: { contents: read }`, and enforce timeouts.
4. Validate offline and test packaging/build scripts before pushing.

## Gates and approvals

`backstage ci init` refuses to overwrite modified workflows and requires `--apply`. Production deployments require separate approval.

## Evidence and exit criteria

Validated workflow YAML, passing local build/smoke checks, and pinned action digests.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect addy` (upstream content stays in its source repository).
- Local fallback: CI scaffolding and local smoke verification run fully offline.
