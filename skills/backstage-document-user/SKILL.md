---
name: backstage-document-user
description: Write a user tutorial using project-local Backstage workflows, verification gates, and evidence.
---

# Write a user tutorial

## When to use

Writing a step-by-step tutorial or getting-started guide for end users.

## Procedure

1. Start from a clean temporary fixture or fresh project checkout.
2. Write linear, task-oriented steps with explicit prerequisites and verifiable checkpoint outputs.
3. Execute every step verbatim on the clean fixture to confirm zero missing prerequisites.
4. Validate relative links and anchors via `backstage docs validate --json`.

## Gates and approvals

Every tutorial step must be rehearsed on a clean fixture before publishing.

## Evidence and exit criteria

Rehearsed tutorial transcript and passing `backstage docs validate`.

## Writing standards

- Write for one reader doing one task. Open by stating what they will have when they finish.
- Use the imperative and second person. Put one action in each numbered step.
- List prerequisites, with versions, before the first step.
- After any step that produces output, show the expected output so the reader can confirm it worked.
- Use the exact names shown in the CLI, API, or UI, formatted as code.
- Explain why only when it changes what the reader does next.
- Put troubleshooting next to the step it applies to, not in a distant appendix.
- Define each term on first use. Avoid "simply", "just", and "easy".

## Local fallback

Local fixtures and `docs validate` work fully offline.
