# 0012 — Code Mode runs declarative pipelines; model code fails closed

- Status: Accepted (Backstage 2 increment, 2026-12-07)
- Plan: Backstage 2 Master Implementation Plan v2, §9.2

## Context

Ordinary Bun workers, eval and process isolation are not security boundaries, and the plan requires failing closed when isolation is unavailable.

## Decision

The broker executes declarative JSON pipelines of gateway tool calls (references, parallel read-only groups, projection, limits, cancellation) with a permission check on every call. Model-written TypeScript is refused until a verified isolated runtime exists; detected candidates (bwrap, sandbox-exec, containers) are reported as unverified.

## Consequences

Multi-tool composition works today without an OS sandbox because no model code executes. Arbitrary code composition is unavailable in this increment.
