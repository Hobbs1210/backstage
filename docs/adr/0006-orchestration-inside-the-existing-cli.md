# 0006 — Orchestration lives inside the existing CLI and state

- Status: Accepted (Backstage 2 increment, 2026-12-07)
- Plan: Backstage 2 Master Implementation Plan v2, §1.1, §2, §17

## Context

The plan calls for routing, a shared lifecycle, providers and a Studio on top of the existing Bun/TypeScript/SQLite product, with no big-bang rewrite, competing registry, separate database or mandatory hosted backend.

## Decision

Add one module, `src/orchestration/` (contracts, engines, router, lifecycle, run, review, skills, research, simulation, gateway, codemode, receipts, benchmark), and one declarative registry file, `registry/engines.json`. Run state, review ledgers, research cache, simulation runs, gateway traces and receipts are JSON files under the existing private `.backstage/` directory, written with the existing `atomic` and `locked` helpers. No directories were moved to match the plan's logical layout (§17 allows this).

## Consequences

A simple CLI invocation still starts nothing extra. Run records are durable and crash-safe because they reuse the writer lock and atomic rename. SQLite stays authoritative for the index and memory; orchestration state is file-based because it is per-task, small and must be human-inspectable.
