---
name: backstage-setup
description: Initialize a repository using project-local Backstage workflows, verification gates, and evidence.
---

# Initialize a repository

## When to use

Initializing Backstage in a repository, onboarding an additional agent client, or repairing managed file drift.

## Procedure

1. Run `backstage scan --json` to detect package boundaries, runtimes, framework versions, and candidate profiles.
2. Preview managed writes without mutating the repository: `backstage init --dry-run --agent <clients>` (supported: `codex`, `claude`, `antigravity`, `copilot`, `cursor`, `windsurf`, `opencode`, `gemini`).
3. Inspect the returned `plan` paths and hashes to confirm no unmanaged user files or settings will be overwritten.
4. Apply once reviewed: `backstage init --apply --agent <clients>`.
5. Re-run `backstage sync --dry-run` and `backstage validate --json` to confirm an empty diff and a valid `backstage.lock`.

## Gates and approvals

Requires `--apply` to write files. Never edits outside managed section markers or permitted client paths. Use `backstage rollback --apply --approve <digest>` to revert.

## Evidence and exit criteria

Clean `backstage validate --json` output with `status: "pass"` and zero pending actions.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect ripgrep` (upstream content stays in its source repository).
- Local fallback: All client file generation, lockfile creation, and local MCP wiring work completely offline without external network calls.
