---
name: backstage-hygiene-debt
description: Triage leftover debt - focused tests that silently skip suites, skipped tests, debugger statements, commented-out code, FIXME/HACK/XXX markers, unused documented env vars - and decide what to delete, fix, or ticket without losing load-bearing comments. Use when asked to clean up TODOs, remove commented-out code, find skipped or .only tests, or tidy env examples.
---

# Triage leftover debt and test hygiene

## When to use

Pre-merge cleanup, CI that passes suspiciously fast, a backlog of FIXME markers, commented-out blocks, or env examples that drifted from code.

## Procedure

1. Run `backstage hygiene scan --check debt --json`. Fix `focused-test` findings immediately: `.only`, `fit`, `fdescribe`, RSpec `fit`/`focus: true`, and Ginkgo `FIt`/`FDescribe` make CI run a subset and report success. Checks cover JS/TS, Python, Go, Rust, C#, Java, Kotlin, Ruby, PHP, Elixir, Swift, and Dart.
2. Remove `debug-statement` findings (`debugger`, `breakpoint()`, `pdb.set_trace()`, `Debugger.Break()`, `dbg!`, `binding.pry`/`byebug`, `dd()`/`var_dump()`, `IEx.pry`), and resolve `todo!()`/`unimplemented!()`/`TODO()` that would panic in production.
3. For `skipped-test`, keep skips that record a known bug with a reason or ticket; fix or delete the rest. Never delete or skip a test to make a build green.
4. For `commented-out-code`, delete blocks that git history already preserves unless a TODO or ticket references them. Keep load-bearing comments: tool directives (eslint, ts-expect-error, noqa, pragma, nolint, goose/dbmate/sqlc markers), license headers, and examples in docs.
5. For `debt-marker` (FIXME/HACK/XXX) and the TODO counts in `markers`, resolve, link to a ticket, or delete when the work is done; age alone is not evidence.
6. For `unused-env-var`, confirm deployment manifests, secret stores, and framework config binding (`__` to `:` in ASP.NET, case-insensitive settings classes) before removing a variable from examples.
7. Batch removals through `backstage hygiene plan` and `backstage-hygiene-cleanup`.

## Gates and approvals

Read-only triage. Edits run in reviewed batches; after applying, check the diff for added suppressions, new skips, regenerated snapshots, or edited thresholds and revert any found. Never edit agent instruction files (AGENTS.md, CLAUDE.md, rules) as part of debt cleanup without separate approval.

## Evidence and exit criteria

Counts before and after, decisions per finding (deleted, fixed, ticketed, kept with reason), and a passing test run that executes the full suite.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect dead-code-cleanup` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene scan --check debt` detects focused and skipped tests, debugger leftovers, commented-out code, markers, and unused env vars offline.
