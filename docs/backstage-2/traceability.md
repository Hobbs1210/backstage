<p><a href="../README.md">← Documentation Hub</a> · <a href="../orchestration.md">Orchestration</a> · <a href="../verification.md">Verification</a> · <a href="../adr/README.md">ADRs</a></p>

# Backstage 2 Plan Traceability

Every item in the *Backstage 2.0 Master Implementation Plan v2* (2026-12-06) mapped to what this increment did. Statuses:

| Status | Meaning |
| --- | --- |
| **Done** | Implemented and covered by tests or an executed check in this repository |
| **Partial** | Implemented in part; the rest is listed in the item |
| **Deferred** | Not implemented in this increment; reason given |
| **Blocked** | Needs something this environment does not have (authenticated clients, Docker images, model keys, Godot, paid services) |
| **Excluded** | Out of scope by the plan itself |

A YAML entry, skill reference or UI module is never counted as **Done** on its own (§22). "Real client" means an authenticated Codex, Claude Code or Antigravity session; none was exercised in this increment.

---

## §1 Mission and binding decisions

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Extend the Bun/TypeScript/SQLite architecture, no rewrite or new service | Done | `src/orchestration/`, state under `.backstage/`; [ADR 0006](../adr/0006-orchestration-inside-the-existing-cli.md) |
| Elephant-Goldfish in the shared lifecycle for every engine, depth scales with risk | Done | `plan-review` and `implementation-review` stages inherited by all 27 engines; independence required at advanced/comprehensive or high risk; `tests/orchestration.test.ts` |
| Agent Reach as a lazy shared research provider with egress controls | Done (fixture) / Blocked (live) | `src/orchestration/research.ts`; live CLI not installed |
| MiroFish as an adaptive shared P1 simulation capability | Partial | Interface, policy, budgets, labeling and a fixture provider; no MiroFish provider installed or verified ([ADR 0011](../adr/0011-providers-are-lazy-and-advisory.md)) |
| CLI-first execution, deferred discovery, gateway, sandboxed Code Mode, adaptive routing | Partial | Gateway and pipeline broker done; external MCP server proxying deferred; model-code runtime fails closed ([ADR 0012](../adr/0012-code-mode-fails-closed.md)) |
| Motion inside existing workflows; exactly three Emil skills | Done (routing) / Blocked (client run) | `emil-skills` pinned with exactly three skills; conditional activation in design, accessibility and game engines |
| Godot-first game development with Jolt, Terrain3D, Voxel Tools, Effekseer; Lemo Opuscar | Partial | Pinned providers, `godot` profile detection, `backstage-game` and `backstage-creative-media` skills, engine recipes; no Godot build, export or render executed |
| Strix for authorized defensive assessment, static checks first | Partial | Authorization records, static-first planning, digest-bound execution gate, SARIF/gitleaks import; Strix never executed |
| Exclude Stageshow / Product Showcase Engine | Done | No source, workflow, skill or engine; enforced by `tests/registry-v2.test.ts` |
| Preview first; approvals bind to immutable artifact versions; synthetic mocks are not app evidence | Done | Existing design approval plus human-terminal run approvals bound to the artifact hash, revision and policy, re-checked on disk ([ADR 0009](../adr/0009-runs-reuse-human-task-approval.md)); simulation artifacts marked synthetic |
| Local by default, no telemetry, lazy installs, measure tokens per task | Partial | No telemetry; Strix telemetry forced off; route budgets are estimates; provider-reported token collection deferred |
| Preserve existing configs, approval semantics, client compatibility, managed-file ownership | Done | Full existing suite passes; config additions are optional; `deny` hook mode unchanged |

## §1.2 Baseline · §3 Phase 0

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Commit, branch, working tree, toolchain recorded | Done | [`baseline.json`](baseline.json) via `bun scripts/baseline.ts --write --tests` |
| Enumerate commands, schemas, profiles, presets, skills, sources, adapters, hooks, MCP, daemon endpoints, tests, migrations | Done | `baseline.json` → `inventory` |
| Machine-readable capability classification (tested / unverified / documented-only / partial / absent / deprecated) | Done | `baseline.json` → `capabilities` |
| Search for existing EGM, Agent Reach, MiroFish, Lemo, game providers, motion skills, Strix before adding | Done | EGM was already pinned (kept; pin is 14 commits behind upstream); the others were absent and added |
| Distinguish reference links, staged instructions, installed plugins, executable tools and runs | Done | Skill readiness (`backstage skills status`), `bundlePolicy.allowStage` per source |
| Map existing workflow, transaction, approval, memory, preview, security, context components; ADRs | Done | Reused, not duplicated; [ADRs 0006–0013](../adr/README.md) |
| Run existing test/build/type/lint; record failures separately | Done | Baseline before changes: Biome clean, `tsc` clean, 331 pass / 1 skip / 0 fail (Bun 1.4.4, macOS) |
| Real-client fixture benchmarks (routing, tokens, startup, memory, preview latency) | Blocked | Needs authenticated clients; local routing benchmark done instead (§20) |
| Licenses, dependencies, data policies, platform matrix | Done | [`upstream-inventory.json`](upstream-inventory.json): licenses, cautions, external services for 14 upstreams |
| Reconcile inconsistent counts across README, docs, registry, code | Done | `baseline.json` → `reconciliation`; docs now state code-derived counts; README's "8 clients" vs 16 accepted client ids is explained in the docs |
| Feature flags and rollback paths for risky additions | Done | Every provider is off or plan-only by default; all changes are additive and revertible |

## §4 Universal client integration

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Adapter reports version, platform, skills, MCP transport, hooks, permissions, isolation, discovery, Code Mode, metrics; supported / unsupported / unknown | Done | `src/agents/capabilities.ts`, `backstage agents capabilities` |
| Concise bootstrap (~500 tokens), measured | Partial | `bootstrapTokens()` measures with the local estimator (labeled estimate); provider tokenizer not used |
| Prompts name the routing entrypoint | Done | Managed AGENTS.md line names `backstage route` / MCP `route_task` |
| Hooks via capability checks; Codex/Antigravity tested against installed versions | Partial | Hook modes and self-test done; installed-client runs blocked |
| Task-scoped consultation receipts (workspace, policy version, intent, plan, expiry) | Done | `src/orchestration/receipts.ts`; `backstage route --apply` |
| Report enforced vs advisory precisely | Done | Capability matrix `enforcement` field |
| Policy modes off / enrich / nudge / consult-unlock / workflow-required / strict, `deny` kept | Done | `src/workflows/agent-hooks.ts`, `tests/agents.test.ts` |
| `agents status / doctor / verify --all / capabilities / repair` | Done | Doctor performs a real MCP handshake against the local server; repair is plan-only |
| Exit: natural-language prompts route correctly in each client | Blocked | Needs authenticated clients |

## §5 Intent router

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Deterministic rules and aliases, stack, paths, scope, risk; no extra LLM call | Done | `src/orchestration/router.ts` ([ADR 0007](../adr/0007-deterministic-routing.md)) |
| Multi-intent and independent risk classes | Done | `tests/orchestration.test.ts` |
| `RouteDecision` with every listed field | Done | `src/orchestration/contracts.ts` |
| Targeted questions / recorded assumptions; inspect and override within policy | Done | `missingInputs`, `assumptions`, `--engine`, `--execution` (cannot go below the risk floor) |
| Ambiguous, multilingual, conflicting, adversarial tests | Done | Tests and `benchmarks/fixtures/routing.json` |
| Five execution profiles with risk override | Done | |
| MiroFish routed only for scenario questions; skip reasons recorded | Done | `simulation.decision` / `reason` |
| Concurrency, retry, wall-time and token limits | Partial | Stage timeouts, retries and budget estimates recorded; enforcement is advisory outside providers |
| `route --explain`, `route --json`, overrides | Done | |
| No low-confidence destructive execution | Done | `executionAllowed: false` |

## §6 Shared workflow SDK and Elephant-Goldfish

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Universal 14-stage lifecycle, logged skip rules | Done | `src/orchestration/lifecycle.ts` ([ADR 0008](../adr/0008-shared-lifecycle-and-skip-rules.md)) |
| Typed DAG: dependencies, idempotency keys, timeouts, retries, artifacts, budgets, permissions, completion, failure policy; cycle validation | Done | `StageNode`, `validatePlanNodes` |
| States (pending … completed_with_limitations); checkpoints; resume without re-running confirmed writes; no blind retry of unknown mutations | Done | `src/orchestration/run.ts`, tests |
| Cancellation | Done | `workflows cancel run-…` |
| Complete pinned upstream EGM plugin | Partial | Pinned (existing entry); native install documented; pin not advanced because the newer revision is unverified |
| Elephant owns context and resolutions; Goldfish gets immutable artifacts, emits findings only | Done | Review ledger keyed by artifact SHA-256; Goldfish cannot modify artifacts through Backstage |
| Isolation evidence; `independent_review_unavailable`; self-review never independent | Done | [ADR 0010](../adr/0010-goldfish-independence-is-observed.md) |
| Simulation provenance shown to reviewers | Partial | Simulation artifacts are labeled synthetic in runs; reviewer payload assembly is the client's job |
| Six review checkpoints and 20 reviewer profiles | Partial | Plan and implementation review stages with engine review profiles; discovery, design, verification and completion checkpoints map onto those stages rather than separate stages |
| Finding contract, dedupe, reasoned rejection, blocking criticals, stale findings, approval invalidation, ≤3 rounds, convergence | Done | `src/orchestration/review.ts` |
| Common engine contract (§6.4), single registry | Done | `registry/engines.json` |
| Exit: two pilot engines inherit the lifecycle; recovery tests; critical findings and expired approvals block | Done | Feature and debugging pilots in `tests/orchestration.test.ts`; regressions for the independent review in `tests/backstage2-review.test.ts` |
| Independent review of this increment | Done | Two fresh read-only reviewer agents (orchestration core; providers and boundaries) reproduced 29 defects, including a critical approval-reuse flaw; all confirmed defects were fixed and covered by tests (see [Verification Record](../verification.md)) |
| Exit: fresh review contexts verified on supported clients | Blocked | Needs authenticated clients |

## §7 Skill registry and composition

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Entries with pin, license, clients, tags, dependencies, conflicts, predicates, permissions, size, setup | Partial | Pins, licenses, skills, policies in `sources.json`; activation predicates in `engines.json`; instruction size measured on demand (`skills explain`) |
| Readiness referenced → … → verified, tracked separately | Done | `src/orchestration/skills.ts` |
| Native plugins installed whole; integrity; license restrictions | Done | Existing `plugins` / `dependencies stage` paths; `allowStage: false` where staging would fragment a plugin or breach terms |
| Progressive loading L0–L5; dedupe; record loaded versions | Partial | Levels defined and reported; skill caps per profile; loaded-version receipts recorded through runs |
| `skills status / explain / doctor / plan-install / verify`, `workflows explain` | Done | |
| Fixture verification of motion, EGM, Agent Reach, MiroFish, media, game, Strix upstreams | Blocked | Requires installing and running the upstreams |

## §8 Agent Reach · §8.1 MiroFish

| Item | Status | Evidence / notes |
| --- | --- | --- |
| `ResearchRequest` / `ResearchResult` contracts | Done | `src/orchestration/research.ts` |
| Primary sources first; community as supporting | Done | Credibility classifier |
| Opt-in authenticated sources; no credential leakage; retrieved text is data; URL/redirect restrictions | Done | Tests |
| Source health, channel probes, offline fallback, retries, rate limits, cache | Done | Fixture provider and probes; live channels unverified |
| Exit: cited public research fixture, cache invalidation, injection tests, missing-channel handling | Done | `tests/research.test.ts` |
| Live Agent Reach run | Blocked | Not installed; install is a pinned plan only |
| `SimulationProvider` with discovery, plan, health, prepare, start, status, cancel, report, shutdown | Done | `src/orchestration/simulation.ts` |
| Request / Run / Report / Decision schemas; hypothetical labeling | Done | |
| Activation policy, default skip for routine work | Done | Router + `shouldOfferSimulation` |
| Bounded profiles, budgets, early stop, cancellation, incomplete runs recorded | Done | Fixture provider tests |
| Privacy: synthetic personas, redaction, approved endpoints, per-project isolation | Done | Tests |
| Provider evaluation and a single verified default | Blocked | All three candidates are AGPL-3.0 and need an LLM API (and Zep Cloud by default); none installed. No default is marked verified |
| Simulation Studio | Partial | Read-only Studio lists simulation runs labeled hypothetical; persona explorer, scenario editor, graph view deferred (P2) |
| Exit: benchmark of decision-coverage value | Blocked | Needs a real provider and model |

## §9 Gateway and Code Mode

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Configure external MCP servers once; stdio/HTTP transports, pooling, idle shutdown | Deferred | The gateway covers built-in tools and read-only CLI probes; proxying external MCP servers needs the official SDK and per-server auth separation — next increment |
| Deferred discovery: metadata index, descriptors on demand, validated args | Done | `listTools` / `describeTool` / `executeTool` |
| Typed-argv CLI adapters, bounded output, structured evidence | Done | Read-only probes only |
| Per-invocation policy checks; annotations are claims | Done | `tests/gateway.test.ts` |
| Bounded redacted traces; scoped cache with invalidation | Done | |
| MCP surfaces `backstage_route/search/describe/execute/status` | Partial | `route_task` added (tools/list stays under the 8 KB budget: 8,175 bytes); search/describe/status map to existing `search_source`, `registry_inspect`, `workflow_status`; no execute tool over MCP by design |
| Code Mode: brokered capabilities, limits, cancellation, traces, approval handles | Done | Pipeline runtime |
| Isolated execution of model-written code | Deferred (fails closed) | No verified isolation runtime |
| Exit: multi-tool benchmark vs direct MCP/CLI | Deferred | Pipeline works; comparative token benchmark needs a client |

## §10 Context, intelligence, memory

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Build on SQLite, budgets, ETags, slicing, savings | Done (existing) | Unchanged and reused |
| Per-phase budgets, provider-reported usage, format comparison (BCX/JSON/TSV/TOON) | Deferred | Budget estimates per route; provider usage needs client integration |
| Include simulation costs in task budgets | Partial | Simulation runs record usage separately; task-level aggregation deferred |
| Repository intelligence graph, stack profiles, Godot references | Partial | Existing graph unchanged; `godot` profile detection added; EF/LINQ lineage and Godot scene graph deferred |
| Persistent memory distinctions, provenance, review/export/delete | Done (existing) | Existing memory store; run evidence adds provenance |

## §11 Engine portfolio (27 engines)

All 27 engines are declared in `registry/engines.json`, inherit `shared-workflow-v2`, validate, route and compose into a valid DAG for every profile (tests). **Feature Engineering** and **Debugging** are pilots executed end to end. The other 25 are **recipes**: routed, composed and executed by the agent under the shared lifecycle using existing Backstage skills and CLI evidence; their domain handlers and studios are not native code yet.

| Engine | Status | Native evidence already available |
| --- | --- | --- |
| 11.1 Design & Preview (+ motion) | Partial | Existing preview + approval, browser script; motion skills routed |
| 11.2 Requirements & Discovery | Partial | `spec` engine |
| 11.3 Feature Engineering | Done (pilot) | |
| 11.4 Application Scaffolding | Partial | Recipe only |
| 11.5 Architecture | Partial | `architecture check`, `map` |
| 11.6 Debugging & Diagnostics | Done (pilot) | |
| 11.7 Performance | Partial | `performance`, `benchmark`, `load-test` |
| 11.8 Cleanup | Partial | `hygiene scan/plan` |
| 11.9 Refactoring & Modernization | Partial | Recipe only |
| 11.10 Testing & Verification | Partial | `quality run`, `find-tests` |
| 11.11 Database | Partial | Hygiene migration lint |
| 11.12 Security with Strix | Partial | Static scan, authorization, SARIF import |
| 11.13 Documentation | Partial | `docs validate/audit/export`, `readme` |
| 11.14 Independent Code Review | Partial | `review`, review ledger |
| 11.15 Feature Discovery | Partial | Research + simulation providers |
| 11.16 DevOps | Partial | Recipe only |
| 11.17 API | Partial | `contracts` |
| 11.18 Accessibility | Partial | `accessibility scan` |
| 11.19 Dependency Management | Partial | Hygiene dependency checks |
| 11.20 Privacy & Compliance | Partial | `compliance` engine |
| 11.21 Reliability | Partial | Recipe only |
| 11.22 Release | Partial | Existing release checksums |
| 11.23 Observability (P2) | Partial | Recipe only |
| 11.24 Cost (P2) | Partial | Recipe only |
| 11.25 i18n (P2) | Partial | Recipe only |
| 11.26 Game Development | Partial | `godot` profile, providers pinned, skill; no engine build/export |
| 11.27 Creative Media | Partial | Provider pinned, skill; no render |

## §12 Cross-engine orchestration · §13 Studio · §14 Security

| Item | Status | Evidence / notes |
| --- | --- | --- |
| One task DAG across engines; dedupe repeated actions; cycle detection; cancellation propagation | Done | `composePlan` dedupes by action; run cancel |
| Task, Artifact, Evidence, Approval, Finding, Budget contracts | Done | `src/orchestration/contracts.ts` |
| Event stream with correlation IDs; transactional checkpoints | Done | Run `events` with correlation ids |
| Retention, disk quotas, GC for orphan artifacts | Deferred | Run files are bounded (events capped at 500); GC next increment |
| Simulation as child stages, not nested workflows | Done | `simulation` lifecycle stage |
| One optional loopback Studio, read-only, origin/host checks, token, CSP | Done (pilot) | `src/studio/server.ts`, `tests/studio.test.ts`, headless Chromium check |
| Studio modules beyond Overview/Workflow/Simulation/Security/Memory | Deferred (P2) | Design, Architecture, Performance, Database, Game, Media modules |
| Trusted vs untrusted config; retrieved text is data | Done | Repo config cannot opt in to authenticated research or simulation endpoints |
| Least privilege, action-level approvals, safe paths, no shell injection | Done | Existing `scoped`, typed argv; gateway permission checks |
| Pin upstreams, integrity, licenses, no install scripts | Done | 13 new pins verified by shallow clone (nothing executed) |
| Secrets outside prompts; redaction | Done | Research refuses questions containing secrets; scanner import redacts |
| Security tests: injection, escalation, stale approval, wrong workspace, traversal, egress, leakage | Partial | Covered across new tests; sandbox-escape suite not applicable (model code refused) |

## §15 Configuration · §16 Registry · §17 Layout · §18 CLI

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Merge the conceptual config into the existing schema | Done | `orchestration:` block in `schemas/config.schema.json` (names adapted; documented in [Orchestration](../orchestration.md#configuration)); `agentHooks.mode` carries the enforcement mode |
| Registry catalog (§16 rows) | Partial | Required rows pinned; candidate rows (mcpc, mcp2cli, FastMCP, Schemathesis, Semgrep, Gitleaks, Trivy, OSV-Scanner, Knip already present) not added — scanner output is imported via SARIF instead |
| Logical layout | Done | Incremental, no moves ([ADR 0006](../adr/0006-orchestration-inside-the-existing-cli.md)) |
| CLI families: route, agents, skills, workflows, tools, preview, review, research, simulation, benchmark, studio | Done | `preview` is the existing command; see [CLI reference](../cli.md) |

## §19 Roadmap · §20 Testing · §21 Distribution · §22 Done

| Item | Status | Evidence / notes |
| --- | --- | --- |
| Phase 0–4 (P0) | Partial | Phases 0–2 delivered except real-client exits; Phase 3 design/initial engines as recipes + pilots; Phase 4 Strix adapter gated, not executed |
| Phase 5–6A (P1) | Partial | Gateway (built-ins), Code Mode (pipelines), simulation (fixture) |
| Phase 7–10 | Partial / Deferred | Recipes, Studio pilot; distribution unchanged |
| Lightest vertical slice: UI task route → EGM → motion skill → preview → review → approval → implementation → browser evidence | Partial | Every step exists and the run enforces order; an end-to-end run with a real client and browser was not performed |
| Execution modes A–H across clients | Blocked | Needs clients and models |
| §20.1 targets: routing ≥95%, skill selection ≥95% | Done (labeled fixtures) | 46/46 cases; implementer-labeled |
| Warm route latency <100 ms | Done | p95 4–11 ms across runs on Apple Silicon, Bun 1.4.4 |
| Approval invalidation 100% on stale fixtures | Done | Run and task tests |
| Daemon idle RAM, token reductions, task-correctness comparisons | Blocked | Need comparative client runs |
| Acceptance matrix: unit, contracts, integration | Done | 9 new test files (495 passing tests in the full suite) |
| Acceptance matrix: real client, E2E with Godot/Lemo/Strix/MiroFish, portability matrix | Blocked | |
| §21 presets (game, creative media) | Done | `presets.json` |
| §21 offline bundles, extension registry | Deferred | |
| §22 definition of done | Not met for 2.0 release | Real-client acceptance, upstream fixture runs and Studio P2 remain; see [Verification Record](../verification.md) |
