# 0013 — Motion is a capability; Stageshow is excluded

- Status: Accepted (Backstage 2 increment, 2026-12-07)
- Plan: Backstage 2 Master Implementation Plan v2, §1.1, §11.1, §16

## Context

The plan integrates exactly three Emil Kowalski skills inside existing workflows and excludes Stageshow and any Stageshow-specific showcase engine.

## Decision

`emil-skills` is pinned with only `emil-design-eng`, `improve-animations` and `review-animations`; the router activates them as conditional skills of the design, accessibility and game engines. There is no motion engine. No source, workflow, skill or engine references Stageshow; tests enforce this. A license file path inside the existing `agent-browser` pin that contains the word stageshow is upstream content, not an integration.

## Consequences

The other 18 upstream Emil skills are intentionally not registered.
