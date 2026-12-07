---
name: backstage-accessibility-testing
description: Add accessibility regression tests and CI gates, including role-and-name queries, keyboard and focus tests, scoped axe-core checks in component, end-to-end, or Storybook tests, contrast tests for tokens, and the Backstage accessibility quality gate with suppressions that expire. Use after fixing accessibility bugs or when adding accessibility checks to CI. Not a replacement for manual screen-reader testing.
---

# Add accessibility regression tests

## When to use

Locking in accessibility fixes, adding automated checks to a test suite or CI, or tightening an existing gate without blocking on legacy debt.

## Procedure

1. Find the existing test runner with `backstage-test` (`backstage scan --json` lists Jest, Vitest, and Playwright profiles).
2. Unit and component tests: query by role and accessible name (`getByRole("button", { name: "Save" })`) so tests fail when names or roles regress; assert `aria-invalid` and `aria-describedby` on error states.
3. Keyboard tests: simulate Tab, Enter, Space, Escape, and arrow keys; assert focus moves into and back out of dialogs and that route changes move focus.
4. Automated rule checks: add axe-core through an existing, pinned dependency (for example the runner's axe integration) scoped to the component or page under test. JSDOM cannot compute contrast; run contrast checks in a real browser or as token unit tests using the WCAG luminance formula.
5. CI gate: set `compliance.accessibility` and `compliance.gate: true` in `backstage.yaml` so `backstage quality run` includes the `accessibility` gate, or run the full `backstage accessibility scan --json` in pull-request CI (`--changed` only sees uncommitted working-tree files, which are empty after a CI checkout). For accepted legacy findings, add `compliance.suppressions` entries with rule, path, a reason of at least two words, owner, and an expiry date no more than one year ahead (inclusive, local time); expired suppressions stop applying automatically, invalid ones never apply, and every active one is listed in scan output and the evidence pack.
6. Keep a manual test record for criteria automation cannot cover, generated from `backstage accessibility criteria`.
7. Run the suite, confirm the new tests fail before the fix and pass after, and record evidence.

## Gates and approvals

Do not install new tooling without approval; prefer dependencies already in the lockfile. Suppressions require a justification and an expiry, and are reviewed like code.

## Evidence and exit criteria

New tests with fail-before and pass-after evidence, CI configuration diff, suppression entries with owners and expiry dates, and the manual test record.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage accessibility scan` and the `accessibility` quality gate run offline without browser dependencies.
