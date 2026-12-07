# 0010 — Goldfish independence is recorded only when observed

- Status: Accepted (Backstage 2 increment, 2026-12-07)
- Plan: Backstage 2 Master Implementation Plan v2, §6.2, §6.3

## Context

Elephant-Goldfish is inherited by all workflows, and a same-session self-review must never be labeled independent.

## Decision

Backstage does not run reviewers itself; clients launch fresh subagents (the pinned upstream EGM plugin documents this). `backstage review record` stores findings against the SHA-256 of the immutable reviewed file. Independence is labeled `independent` only when a reviewer session id and isolation evidence are supplied and differ from the author session; otherwise `independent_review_unavailable` or `self-review`. Advanced and comprehensive profiles, and high-risk routes, require an independent review to pass the gate; others complete with limitations. Findings deduplicate, go stale when the artifact changes, need a reason to be rejected, and are capped at three rounds (fewer for micro and quick).

## Consequences

Isolation evidence is supplied by the client and is cooperative, not cryptographic; the record makes the claim explicit and auditable.
