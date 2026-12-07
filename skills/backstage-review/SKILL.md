---
name: backstage-review
description: Review a change using project-local Backstage workflows, verification gates, and evidence.
---

# Review a change

## When to use

Reviewing a diff, branch, or pull request for bugs, regressions, security issues, and contract drift.

## Procedure

1. Inspect changed files alongside nearby callers (`backstage impact`, `backstage search`) and tests.
2. Check correctness, edge cases, path containment, secret handling, error paths, and docs/schema alignment. When the diff touches personal data, trackers, payments, health data, or UI, run `backstage compliance scan --json` and `backstage accessibility scan --json` (add `--changed` when the change is still uncommitted), keep findings in the files the diff touches, and report only findings confirmed in source. Run `backstage hygiene scan --changed --json` (or a full scan for committed branches) to catch focused tests, unlisted dependencies, debugger leftovers, new duplication, and unsafe or edited migrations.
3. When the change implements a spec change, review on a separate spec axis: run `backstage spec validate <change>` and `backstage spec status <change>`, and check the diff against its scenarios for missing, partial, contradicting, and unrequested behavior (`backstage-spec-verify`). Keep spec findings separate from code-standard findings.
4. When the diff edits a README or changes what it describes (scripts, manifests, lockfiles, license, runtime versions, CI workflows, `.env.example`), run `backstage readme scan --changed --json` and report stale commands, wrong package managers, license or version mismatches, and broken badges, links, or images (`backstage-readme-audit`).
5. Report confirmed findings with severity, file path, line number, concrete consequence, and reproduction/evidence.
6. Label unverified suspicions separately from confirmed defects; record independent review only when actually observed.

## Motion

When the diff adds or changes animation or transitions, review it with `review-animations` (`backstage registry inspect emil-skills`). Check durations against the project's motion tokens (starting points: 80–120 ms press, 100–180 ms hover, 150–200 ms simple controls, 200–350 ms overlays, 250–400 ms page transitions), native-first implementation (CSS, Web Animations API, View Transitions), `prefers-reduced-motion` support, interruptibility, no input blocking, compositor-friendly properties, and cleanup of timers, animations, and listeners. Ask for reduced-motion, interruption, and frame-trace evidence instead of accepting "looks smooth".

## Gates and approvals

Code review is read-only. Do not modify code during review unless explicitly asked to fix findings.

## Evidence and exit criteria

Structured review summary distinguishing verified findings, residual risks, and verification commands run.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect addy` (upstream content stays in its source repository).
- Motion skills: `backstage registry inspect emil-skills` (`emil-design-eng`, `improve-animations`, `review-animations`; upstream content stays in its source repository).
- Local fallback: Uses local `git diff`, `backstage validate`, and native search without external review services.
