---
name: backstage-frontend
description: Implement an approved screen using project-local Backstage workflows, verification gates, and evidence.
---

# Implement an approved screen

## When to use

Implementing an approved screen, layout, or interactive frontend feature.

## Procedure

1. Confirm the design task is approved (`backstage workflows status <id>` shows `approvalRequired: false`).
2. Inspect package framework version (`backstage scan --json`) and reuse existing design tokens and components.
3. Implement the approved responsive states, semantic HTML, and error/loading feedback.
4. Verify against the approved preview and run `backstage quality run --approve <digest>` before completing the task.

## Gates and approvals

Do not implement unapproved material UI changes; verify preview digest matches current preview files.

## Evidence and exit criteria

Verified responsive/state parity with approved preview and passing frontend lint/typecheck/tests.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect vercel` (upstream content stays in its source repository).
- Local fallback: Inspect `backstage registry inspect vercel` (for React/Next) or framework-matched profiles locally.
