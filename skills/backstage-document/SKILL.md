---
name: backstage-document
description: Document a verified behavior using project-local Backstage workflows, verification gates, and evidence.
---

# Document a verified behavior

## When to use

Writing or updating canonical Markdown documentation for verified behavior.

## Procedure

1. Identify the target audience and canonical documentation file under `docs/` or `README.md`. For README work (drafting, audits, badges, visuals, monorepo indexes, community files), follow `backstage-readme`; READMEs take commands and badges from `backstage readme facts`.
2. Verify every command, flag, and output against the live implementation or a fixture.
3. Write concise, task-oriented Markdown with valid relative links and heading anchors.
4. Run `backstage docs validate --json` and `backstage docs index` to confirm links, anchors, and searchability.

## Gates and approvals

Do not document unimplemented or unverified behavior; keep `backstage docs validate` green.

## Evidence and exit criteria

Passing `backstage docs validate --json` and verified command/example outputs.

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

`backstage docs validate`, `index`, and `search` run completely offline.
