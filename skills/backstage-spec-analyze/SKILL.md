---
name: backstage-spec-analyze
description: Check a spec change for implementation readiness before coding — run the structural and consistency checks, then review across artifacts for duplication, ambiguity, underspecification, constitution conflicts, coverage gaps, and inconsistent terms, entities, or ordering, and give a ready, ready-with-risks, or not-ready verdict. Use before implementing a change, when asked whether a spec or plan is ready, or for an adversarial review of a proposal, design, or task list.
---

# Check cross-artifact consistency and readiness

## When to use

After tasks exist and before implementation, after any substantial edit to a proposal, design, or task list, or when an owner wants an independent, adversarial read of a spec.

## Procedure

1. Run `backstage spec validate <change> --json` and `backstage spec analyze <change> --json` and read `findings`, `byCheck`, and `notEvaluated`. Static checks cover structure, markers, placeholders, vague terms, and task coverage; the rest of this procedure covers what they cannot.
2. Review the proposal, deltas, design, tasks, constitution, and glossary together, read-only, in six passes:
   - Duplication: requirements or tasks that say the same thing twice.
   - Ambiguity: terms or thresholds a builder would have to guess.
   - Underspecification: missing failure paths, limits, permissions, data lifecycle, or rollout.
   - Constitution alignment: any conflict with a MUST principle is critical.
   - Coverage: requirements, scenarios, or success criteria without a task, and tasks without a requirement.
   - Inconsistency: terminology drift from the glossary, entity or field mismatches, task ordering against dependencies, and conflicting technology choices.
3. Read adversarially: look for what is absent, not only what is wrong. When sub-agents are enabled, ask `backstage-spec-reviewer` for an independent read and merge its findings, recording independent review only when it actually ran.
4. Judge readiness: every task is actionable, logically ordered, testable, complete, sufficient for the requirement it covers, and coherent with the design.
5. Report a table (ID, category, severity, location, summary, recommendation) capped at 50 rows, with coverage percentages and a verdict of ready, ready with risks, or not ready. Offer remediation, but edit nothing unless the owner asks.

## Gates and approvals

Analysis is strictly read-only. A not-ready verdict blocks `backstage-spec-implement`; the owner decides whether ready-with-risks proceeds.

## Evidence and exit criteria

A findings table with severities and locations, coverage metrics, the static scan results, and a verdict. Save the report as a Markdown file in the change directory (for example `analysis.md`); `backstage spec evidence <change>` records only the static scan and status, so attach both when the analysis gates a tracked task.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect spec-kit` (upstream content stays in its source repository).
- Related pinned reference: `backstage registry inspect bmad-method`.
- Local fallback: `backstage spec validate` and `backstage spec analyze` run offline; the read-only `backstage-spec-reviewer` sub-agent is emitted when `subagents: true`.
