<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/backstage-lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/backstage-lockup-light.svg" />
    <img alt="Backstage" src="assets/brand/backstage-lockup-light.svg" height="44" />
  </picture>
  <p><strong>Documentation Hub</strong> — Local-first engineering workflows, portable skills, and MCP for AI coding clients</p>
  <p><a href="../README.md">Repository Home</a> · <a href="operations.md">Setup &amp; Operations</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="skills.md">Skills &amp; Presets</a> · <a href="workflows.md">Workflows</a> · <a href="brand.md">Brand Identity</a></p>
</div>

---

## Start Here

Choose a reading path based on what you are trying to do:

| Goal | Recommended Guide |
| --- | --- |
| Install Backstage and configure a repository | [README Quickstart](../README.md#quickstart) → [Setup, Updates & Recovery](operations.md) |
| Connect Codex, Claude Code, Antigravity, Copilot, Cursor, Windsurf, OpenCode, or Gemini CLI | [Clients & Upstream Dependencies](integrations.md) |
| Pick a skill preset or browse all 123 built-in skills and 51 profiles | [Skills, Presets & Profiles Catalog](skills.md) |
| Look up CLI commands, flags, exit codes, or MCP tools/resources | [CLI & Local MCP Reference](cli.md) |
| Run feature, design preview, docs, quality, security, or performance flows | [Workflow Walkthroughs](workflows.md) |
| Review privacy, compliance controls, licenses, or WCAG accessibility | [Compliance, Privacy & Accessibility](compliance.md) |
| Find dead code, unused dependencies, duplication, unsafe migrations, or leftover debt | [Codebase Hygiene](hygiene.md) |
| Interview, write specs and PRDs, propose changes, check readiness, and archive into the specs of record | [Spec-Driven Development](spec-driven.md) |
| Draft, audit, or refresh a README; build evidence-backed badges and tech-stack icons; keep it in sync with the code | [README Engineering](readme-engineering.md) |
| Configure local search, semantic embeddings, call-graph tracing, and privacy rules | [Local Retrieval & Privacy](retrieval.md) |
| Route a request, run the shared lifecycle with independent review, and use research, simulation, security assessment, the gateway, or the Studio | [Orchestration (Backstage 2)](orchestration.md) → [Plan Traceability](backstage-2/traceability.md) |
| Understand the transaction engine, ownership ledger, and ADRs | [Orchestration (Backstage 2)](orchestration.md) | Deterministic router, 27-engine registry, shared lifecycle, durable runs, Elephant-Goldfish review, research, simulation, Strix, gateway, Code Mode, client doctor, policy modes, Studio, configuration, and limits |
| [Plan Traceability](backstage-2/traceability.md) | Every Backstage 2 plan item with its status and evidence; [baseline](backstage-2/baseline.json) and [upstream inventory](backstage-2/upstream-inventory.json) |
| [Backstage 2 ADRs](adr/README.md) | ADRs 0006–0013 for orchestration placement, routing, lifecycle, approvals, review independence, providers, Code Mode, and motion scope |
| [Architecture & Decisions](architecture.md) |
| Inspect executed checks, browser verification, and known limitations | [Verification Record](verification.md) · [Implementation Record](implementation.md) |
| Use the Back-Fold Ribbon mark, lockups, and Parallax Cobalt tokens | [Brand Identity & Design System](brand.md) |

---

## Documentation Map

| Document | Scope |
| --- | --- |
| [Setup, Updates & Recovery](operations.md) | `backstage.yaml` schema, config layering, `init`/`sync`/`update`, `doctor`, `rollback`, `uninstall`, and crash recovery |
| [Clients & Upstream Dependencies](integrations.md) | All 8 AI client adapters, `localMcp`, native plugin plans, portable skill staging, Brand Identity, and Dimensional Drawing |
| [CLI & Local MCP Reference](cli.md) | Complete CLI reference, global/short flags, exit codes, shell completions, and `backstage mcp serve` tools/resources/prompts |
| [Skills, Presets & Profiles Catalog](skills.md) | All 14 curated presets, 121 portable `backstage-*` skills across 15 groups, and 51 stack/guidance profiles |
| [Compliance, Privacy & Accessibility](compliance.md) | 23-framework fact base, privacy and WCAG scanners, control matrices, evidence packs, suppressions, gates, and limits |
| [Codebase Hygiene](hygiene.md) | Native dead-code, dependency, duplication, migration-safety, and debt engine; removal plans and evidence packs; pinned upstream analyzers and their cautions |
| [Spec-Driven Development](spec-driven.md) | First-party spec engine and 16 skills; Backstage, OpenSpec, and Spec Kit layouts; 39 structure and consistency rules; journaled delta archive with recovery; gate, MCP, reviewer sub-agent, and pinned upstream methods |
| [README Engineering](readme-engineering.md) | First-party README engine and 10 skills; evidence-backed project facts; 70 offline rules for structure, accuracy, badges and icons, media, links, and prose; drafting, managed-block sync, gate, CI step, MCP, and reviewer sub-agent |
| [Workflow Walkthroughs](workflows.md) | End-to-end guides for tasks, design previews, canonical docs, quality gates, secret scanning, hooks/CI, benchmarks, and loopback load tests |
| [Local Retrieval & Privacy](retrieval.md) | Text, regex, structural (`ast-grep`), semantic (`cocoindex-code`), and call-graph (`codebase-memory-mcp`) retrieval plus privacy boundaries |
| [Architecture & Decisions](architecture.md) | Core execution model and ADRs 1–5 covering planning/mutation separation, state lifetimes, isolated indexing, scoped approvals, and compliance evidence |
| [Verification Record](verification.md) | Locally exercised checks across Linux/macOS/Windows, browser verification, external adapter runs, and remaining acceptance work |
| [Implementation Record](implementation.md) | Core invariants and the 9-step acceptance sequence for Backstage CLI releases |
| [Brand Identity & Design System](brand.md) | Back-Fold Ribbon mark system, dark/light lockups, Parallax Cobalt tokens, WCAG 2.1 contrast results, and asset catalog |

---

## Keeping Documentation Verified

Backstage dogfoods its own documentation gates. After editing any Markdown file in this repository, run:

```sh
backstage docs validate --json
backstage docs index
```

`docs validate` verifies all relative file links and `#heading` anchors completely offline without touching external URLs. See [Workflow Walkthroughs](workflows.md#documentation) for optional spelling, Markdown linting, and Pandoc export checks.
