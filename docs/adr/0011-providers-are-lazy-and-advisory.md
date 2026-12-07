# 0011 — Research, simulation and Strix are lazy, opt-in providers

- Status: Accepted (Backstage 2 increment, 2026-12-07)
- Plan: Backstage 2 Master Implementation Plan v2, §8, §8.1, §11.12, §14

## Context

Agent Reach, MiroFish and Strix bring external network, model, credential and cost exposure. MiroFish and its alternatives are AGPL-3.0 and need an LLM API and, by default, Zep Cloud. Strix needs Docker and an LLM key and enables telemetry by default.

## Decision

Each is a provider behind a narrow interface with capability probes, an install plan and no automatic install. Research sends only the question (no repository content), denies authenticated channels unless the operator opts in, treats fetched text as data and caches by request hash. Simulation requires an approval receipt, an explicit budget and operator-approved endpoints, labels every report as hypothetical, and cannot satisfy any gate. Strix runs only with an authorization record, after static checks, with telemetry forced off and an approval bound to the plan digest. Repository config cannot widen egress (authenticated sources, simulation endpoints): those are operator-only settings.

## Consequences

No default MiroFish provider is marked verified, because none was installed or run. Non-simulation and non-research tasks carry no provider overhead beyond routing metadata.
