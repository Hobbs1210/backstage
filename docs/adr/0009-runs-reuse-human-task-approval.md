# 0009 — Runs need a human terminal approval bound to the artifact; unknown mutations are never retried

- Status: Accepted (Backstage 2 increment, 2026-12-07)
- Plan: Backstage 2 Master Implementation Plan v2, §6.1, §12, §14

## Context

The plan requires durable checkpoints, resumable runs, idempotent replay, and approvals bound to artifact hashes, while reusing the existing approval and transaction implementation with no new bypass.

## Decision

A run's approval stage completes only through `backstage workflows approve run-ID`, which uses the same controlling-terminal challenge as task approval and refuses `--non-interactive`, `--json` and agent tool calls (the agent hooks also deny any approve command). The human approves a digest over the run id, the request, the SHA-256 of the latest proposal (or plan) artifact, the base revision and the policy version; the agent cannot complete the approval stage with `advance`. Before every transition the run re-hashes the approved file on disk and re-checks the revision, policy version and 24-hour expiry; any change drops the approval, resets downstream stages and requires a new human approval. With SSH-signed approvals configured, a run additionally needs a linked task whose signed approval verifies. Re-running a completed stage resets everything downstream of it. Review stages pass only for a review round recorded against the stage's current artifact (plan for plan review, implementation for implementation review). A mutating stage left running when `workflows resume` is called becomes `blocked` with an unknown mutation, stays blocked through later invalidations, and needs `--confirm-write` or `--outcome failed`.

An earlier version of this decision linked runs to an approved Backstage task; an independent review showed that the task digest did not cover the run's request or artifact, so one approval could be reused across runs and re-established after invalidation. That design was replaced.

## Consequences

Approval of runs and tasks shares one human-terminal mechanism. Local run state is unsigned like task state: an agent with unrestricted shell access can edit `.backstage/`, which is why signed approvals remain the boundary that holds in CI. Resume must be called explicitly after an interruption; status calls do not guess.
