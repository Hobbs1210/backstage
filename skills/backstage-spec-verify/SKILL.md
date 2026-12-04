---
name: backstage-spec-verify
description: Verify an implementation against its spec before archive or release — check completeness (every task and scenario implemented and tested), correctness (behavior matches each scenario, with removed behavior gone and renamed behavior kept), and coherence (design followed, nothing unrequested), with a primed and a blind pass and file:line evidence for every gap. Use when asked to verify a change against its spec, check for spec drift, or confirm a feature is done.
---

# Verify an implementation against its spec

## When to use

After all tasks are checked and before archive or release, or when auditing whether the code still matches the specs of record.

## Procedure

1. Run `backstage spec status <change>` and `backstage spec validate <change>`; every task must be checked and no high findings may remain.
2. Primed pass (spec to code): for each ADDED or MODIFIED requirement and each scenario, find the implementing code and the test (`backstage trace <symbol>`, `backstage-find-tests`), run the test, and cite file:line. For REMOVED requirements confirm the behavior is gone; for RENAMED ones confirm it is preserved under the new name.
3. Blind pass (code to spec): inventory what the change actually did from the diff (`git diff <base>...HEAD`) without looking at the spec, then reconcile the two passes.
4. Classify every gap as missing, partial, contradicts, unrequested, or unverifiable, with its severity. A gap without file:line or test evidence is dropped, not reported.
5. Check coherence: design decisions and constitution gates were followed, and new behavior that no requirement asked for is either removed or proposed as its own change.
6. Turn gaps into new traceable tasks, or into `backstage-spec-correct-course` when the spec itself must change. Re-verify after fixes.
7. Save the verification report as `verification.md` in the change directory, run `backstage spec evidence <change>` for the static scan (it returns the `markdown` path of `.backstage/spec/evidence-<stamp>.md`), and complete the `spec-implement` task with the report: `backstage workflows complete <task-id> --evidence <change-dir>/verification.md`.

## Gates and approvals

Verification is read-only for code; it only adds gap tasks to `tasks.md` and writes the report. Archive and release wait for a clean verification; record independent verification only when someone other than the implementer actually ran it.

## Evidence and exit criteria

A verification report covering completeness, correctness, and coherence with evidence per requirement and scenario, test output, and a spec evidence pack. Exit when no critical or high gaps remain.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect openspec` (upstream content stays in its source repository).
- Related pinned reference: `backstage registry inspect interview-me`.
- Related pinned reference: `backstage registry inspect spec-kit`.
- Related pinned reference: `backstage registry inspect mattpocock-skills`.
- Local fallback: Native trace, find-tests, and `backstage spec evidence` produce the report offline.
