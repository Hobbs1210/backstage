---
name: backstage-document-architecture
description: Explain system architecture using project-local Backstage workflows, verification gates, and evidence.
---

# Explain system architecture

## When to use

Documenting system boundaries, data flow, ownership models, and architectural invariants.

## Procedure

1. Run `backstage map architecture` and `backstage scan --json` to verify actual module boundaries.
2. Trace data ownership, persistence locations, trust boundaries, and failure recovery flows in source.
3. Cite the relevant ADR for each consequential architectural decision and render diagrams via `backstage-diagram` if helpful.
4. Validate links and anchors with `backstage docs validate --json`.

## Gates and approvals

Describe observed architecture honestly; distinguish implemented guarantees from planned work.

## Evidence and exit criteria

Updated architecture doc with verified source references and passing `docs validate`.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect egm` (upstream content stays in its source repository).
- Local fallback: Offline `map architecture` and `docs validate` require no external services.
