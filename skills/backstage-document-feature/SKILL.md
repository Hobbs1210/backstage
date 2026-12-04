---
name: backstage-document-feature
description: Explain a feature using project-local Backstage workflows, verification gates, and evidence.
---

# Explain a feature

## When to use

Explaining a newly built or updated user-facing feature.

## Procedure

1. Exercise the feature end-to-end through its public CLI/API/UI entry point.
2. Document prerequisites, realistic task example, expected output, and failure/recovery notes.
3. Link to related reference pages using relative paths and verified `#heading` anchors.
4. Validate with `backstage docs validate --json` and `backstage docs search`.

## Gates and approvals

Every example must match verified public entry-point behavior.

## Evidence and exit criteria

Updated feature doc plus passing `backstage docs validate` output.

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

All validation and indexing run locally without external tools.
