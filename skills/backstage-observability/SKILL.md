---
name: backstage-observability
description: Improve operational diagnostics using project-local Backstage workflows, verification gates, and evidence.
---

# Improve operational diagnostics

## When to use

Improving structured logs, error diagnostics, metrics, or failure-path visibility.

## Procedure

1. Trace a real failure path through existing logs, exit codes, and error payloads (`backstage-trace`).
2. Add minimal, structured, high-signal diagnostics while ensuring credentials and tokens are redacted.
3. Test the failure path explicitly so the new signal is proven to fire and scrub secrets.
4. Verify zero performance or noise regression across `backstage quality run --approve <digest>`.

## Gates and approvals

All logs and saved failure artifacts must redact secrets/tokens and stay within `.backstage/` or configured sinks.

## Evidence and exit criteria

Failure-path test proving diagnostic output and secret redaction.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect addy` (upstream content stays in its source repository).
- Local fallback: Local structured JSON outputs and `.backstage/quality/logs/` work offline.
