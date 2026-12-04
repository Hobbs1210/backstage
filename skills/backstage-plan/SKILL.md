---
name: backstage-plan
description: Plan implementation work using project-local Backstage workflows, verification gates, and evidence.
---

# Plan implementation work

## When to use

Breaking down non-trivial work across multiple files, boundaries, or risk gates before writing code.

## Procedure

1. Run `backstage scan --json` and `backstage map architecture` to identify package boundaries and entry points. When scope is still unclear, interview first with `backstage-spec-interview`; when the project keeps specs (`backstage spec status`) or the work changes observable behavior across capabilities, plan through `backstage-spec` and derive the plan from the change's approved `tasks.md` (`backstage-spec-tasks`) instead of a parallel plan.
2. Locate callers and contracts using `backstage search <symbol>`, `backstage trace <symbol>`, and `backstage impact <symbol>`.
3. Sequence changes into small, independently testable increments with explicit rollback boundaries and verification commands.
4. Start or update a tracked task (`backstage workflows start plan --scope "..." --criteria "..."`) and capture open decisions.

## Gates and approvals

Planning is read-only unless creating a `.backstage/tasks/` record. Escalate to `backstage-architecture` if a public contract or storage boundary changes.

## Evidence and exit criteria

Written implementation plan listing touched files, test commands, rollback steps, and acceptance checks.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect superpowers` (upstream content stays in its source repository).
- Local fallback: Uses native search and `backstage scan` when graph/semantic engines are not installed.
