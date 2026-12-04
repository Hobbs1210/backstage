---
name: backstage-doctor
description: Diagnose setup problems using project-local Backstage workflows, verification gates, and evidence.
---

# Diagnose setup problems

## When to use

Diagnosing missing executables, client setup drift, broken lockfiles, or unavailable optional tools.

## Procedure

1. Run `backstage doctor --fix --verbose` to check core binaries (`bun`, `git`, `node`, `npm`), configured clients, optional CLI tools, and pinned dependencies.
2. Run `backstage validate --json` and `backstage config validate --json` to detect schema errors, unknown skill/profile IDs, or managed file drift.
3. Separate missing host executables, unverified client activation, and working-tree conflicts before suggesting fixes.
4. If `.backstage/pending.json` exists from an interrupted write, inspect `backstage recover` and run `backstage recover --apply`.

## Gates and approvals

`doctor`, `status`, and `validate` are strictly read-only. Any remediation (`init`, `install`, `recover`) requires explicit `--apply`.

## Evidence and exit criteria

Diagnostic summary separating verified passes, unavailable optional tools, and actionable remediation commands.

## Reporting style

- Open with a one-line verdict: healthy, degraded, or blocked.
- Order findings by impact: blockers, then warnings, then optional tools.
- Give each finding its own bullet: the problem, the evidence (command and the relevant output), and the exact fix.
- End with at most three numbered next steps, each runnable as written.
- Keep the detail needed to act (paths, versions, exit codes). Drop narration and repeated output.
- State plainly what was not checked.

## Local fallback

Core Backstage workflows continue with local fallbacks even when optional tools (`rg`, `ast-grep`, `hyperfine`, `oha`, `pandoc`, `mmdc`) are absent.
