# 0008 — One inherited lifecycle; profiles skip stages only by logged rules

- Status: Accepted (Backstage 2 increment, 2026-12-07)
- Plan: Backstage 2 Master Implementation Plan v2, §6.1, §6.4

## Context

Every engine must inherit the same lifecycle, and recipes must not bypass review, approval or evidence stages.

## Decision

The 14 lifecycle stages are fixed in `src/orchestration/lifecycle.ts`. Engine stages attach to a phase and are namespaced; they cannot reuse a lifecycle stage id or attach to the approval or review gates (registry validation rejects it). Profiles skip stages only through rule ids (R-MICRO-*, R-QUICK-*, R-STD-*, R-SIM-*, R-PHASE-*, R-WHEN-*), and risk or a required approval re-enables approval and review stages. Identical actions across engines are deduplicated.

## Consequences

Engines cannot carry bespoke review logic. A cheap profile cannot hide a risky change. The cost is that domain stages are coarse: most engines are recipes that the agent executes with Backstage evidence, not native handlers.
