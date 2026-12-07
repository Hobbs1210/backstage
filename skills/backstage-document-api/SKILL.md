---
name: backstage-document-api
description: Describe an API contract using project-local Backstage workflows, verification gates, and evidence.
---

# Describe an API contract

## When to use

Documenting CLI commands, MCP tools, HTTP endpoints, schemas, or module interfaces.

## Procedure

1. Verify exact signatures, parameters, schemas, permissions, exit codes, and error contracts against code and tests.
2. Document minimal request/response or invocation examples exercised against the live implementation.
3. Note compatibility guarantees, deprecations, and approval/safety gates.
4. Run `backstage docs validate --json` to verify links and anchors.

## Gates and approvals

Reject undocumented breaking changes; keep JSON schemas and API docs synchronized.

## Evidence and exit criteria

Verified API contract doc and passing `backstage docs validate` check.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect addy` (upstream content stays in its source repository).
- Local fallback: Local schema inspection and `docs validate` work offline.
