<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="workflows.md">Workflows</a> · <a href="backstage-2/traceability.md">Plan Traceability</a> · <a href="adr/README.md">ADRs</a></p>

# Orchestration (Backstage 2)

You describe an outcome and Backstage works out the rest. It discovers context, classifies intent and risk, picks the smallest set of engines and skills, composes one task plan from a shared lifecycle, and gates each stage on evidence, independent review and human approval. Nothing here adds a service: routing and planning are local and deterministic, and run state lives in the private `.backstage/` directory next to your existing tasks.

> [!IMPORTANT]
> Managed instructions and agent hooks are cooperative, not a sandbox. An agent with an unrestricted shell can ignore them. `backstage agents capabilities` reports, for each client, which controls are **enforced** (a blocking hook Backstage installed) and which are **advisory**.

---

## The Flow

```mermaid
flowchart TD
  R["backstage route &lt;request&gt;\nintents · risk · profile · skills · gates"] --> P["backstage workflows plan\nshared lifecycle DAG"]
  P --> W["backstage workflows run --apply\ndurable run-xxxxxxxx"]
  W --> S["advance stages with artifacts and evidence"]
  S --> G["review record / resolve\nGoldfish findings"]
  S --> A["human approval\nworkflows approve run-ID (terminal)"]
  G --> S
  A --> S
  S --> V["verified · completed_with_limitations · blocked"]
```

1. **Route.** `backstage route "add an invoices endpoint" --explain` returns the engines, execution profile (`micro`, `quick`, `standard`, `advanced`, `comprehensive`), risk flags, required and conditional skills, evidence and approval gates, missing inputs, assumptions, and whether simulation or research is worth offering. Routing is deterministic: no model call ([ADR 0007](adr/0007-deterministic-routing.md)).
2. **Plan.** `backstage workflows plan "<request>"` composes the [shared lifecycle](#shared-lifecycle) with each engine's domain stages and shows the order and every skipped stage with its rule.
3. **Run.** `backstage workflows run "<request>" --apply` writes a checkpointed run. Advance stages with `backstage workflows advance run-ID --stage S --artifact FILE` (model work) or `--evidence FILE` (checks). Mutating stages are started with `--outcome start` first.
4. **Review.** A fresh-context reviewer records findings against the exact recorded artifact (the plan for plan review, the implementation for implementation review): `backstage review record run-ID --stage plan-review --artifact plan.md --findings findings.json --session REVIEWER_SESSION --isolation "fresh subagent"`. A round against any other file is refused. Resolve with `backstage review resolve run-ID FINDING --resolution fixed --note "..."`.
5. **Approve.** `backstage workflows status run-ID` shows the pending approval digest. Only a human at the controlling terminal can run `backstage workflows approve run-ID`; the digest covers the run, the request, the proposal (or plan) hash, the base revision and the policy version. Editing the approved file, moving HEAD before implementation, a policy change or the 24-hour expiry drops the approval, and a human must approve again. With signed approvals configured, link a signed, approved task with `--task`.
6. **Resume.** After an interruption, `backstage workflows resume run-ID` re-checks approvals, revision and expiry, and blocks any mutating stage that was left running.

Agents call the same router through MCP (`route_task`) and the managed `AGENTS.md` line tells them to route non-trivial work before broad search or edits.

---

## Execution Profiles and Risk

| Profile | Example | What runs |
| --- | --- | --- |
| `micro` | Rename a local variable | Context, implementation, checks, final evidence |
| `quick` | Small CSS fix | Adds a plan; reviewers only when risk demands |
| `standard` | New endpoint | Requirements, plan, independent plan and implementation review |
| `advanced` | Auth feature, major refactor | Everything, plus independent review is mandatory |
| `comprehensive` | New app, redesign | Everything, all stages |

Risk is classified separately from size: **destructive**, **external-network**, **production**, **sensitive-data**, **public-api**, **untrusted-dependency**, **active-security-test**, and **prompt-injection**. Any risk raises the profile to at least `standard`; critical risk raises it to `advanced`. You can raise a profile with `--execution`, but not lower it below the risk floor. Requests with injection patterns, and low-confidence destructive requests, cannot start a run (`executionAllowed: false`).

---

## Shared Lifecycle

Every engine inherits these 14 stages ([ADR 0008](adr/0008-shared-lifecycle-and-skip-rules.md)):

`intake → context → requirements → plan → simulation → plan-review → proposal → approval → implementation → checks → implementation-review → remediation → final-evidence → memory-update`

- A stage is skipped only by a logged rule (for example `R-MICRO-05 no extra reviewer unless risk demands`). Risk and required approvals re-enable review and approval stages.
- Engine stages attach to a phase (for example `debugging.reproduce` in `context`). Recipes cannot reuse a lifecycle stage id or attach to a gate; `backstage engines validate` rejects it.
- Checks need evidence files; model stages need an artifact or evidence; review stages pass only through the review gate bound to the stage's current artifact; the approval stage completes only by human approval. Re-running a completed stage resets everything downstream.
- Replaying a recorded transition is a no-op (idempotency keys). A mutating stage interrupted mid-write becomes `blocked` and is never retried blindly: confirm with `--confirm-write` or record `--outcome failed` ([ADR 0009](adr/0009-runs-reuse-human-task-approval.md)).

### Elephant-Goldfish review

The agent drafting the work (the Elephant) owns the plan and the resolutions. A reviewer in a fresh context (the Goldfish) gets the immutable artifact and emits findings only ([ADR 0010](adr/0010-goldfish-independence-is-observed.md)).

- A review is labeled **independent** only when a reviewer session id and isolation evidence are recorded and differ from the author session. Otherwise it is `independent_review_unavailable` or `self-review`.
- `advanced` and `comprehensive` runs, and high-risk routes, require an independent review. Other profiles complete the stage `completed_with_limitations`.
- Equivalent findings merge. Findings on an older artifact become `stale`. Rejections need a reason. Open critical or high findings block. Reviews stop at three rounds (one for micro, two for quick); reaching the limit escalates to you instead of passing.
- Install the complete upstream plugin for client-side review loops: `backstage registry inspect egm`.

---

## Engines

27 domain engines live in [`registry/engines.json`](../registry/engines.json). `backstage engines list`, `engines inspect ID`, and `workflows explain ID` show their triggers, skills, stages, artifacts, review profiles and gates.

| Status | Engines |
| --- | --- |
| **Pilot** (executed end to end in tests) | `feature`, `debugging` |
| **Recipe** (routed, composed and run by the agent under the shared lifecycle) | `design-preview`, `requirements`, `scaffolding`, `architecture`, `performance`, `cleanup`, `refactoring`, `testing`, `database`, `security`, `documentation`, `code-review`, `feature-discovery`, `devops`, `api`, `accessibility`, `dependencies`, `privacy-compliance`, `reliability`, `release`, `observability`, `cost`, `i18n`, `game`, `creative-media` |

Motion is not an engine. The design, accessibility and game engines activate exactly three upstream skills when motion is in scope: `emil-design-eng` (new UI), `improve-animations` (existing motion) and `review-animations` (motion review) — `backstage registry inspect emil-skills`. Research and simulation are shared providers, not engines.

The game engine loads only when a Godot project is detected (`project.godot` or `*.gd`) or the request is clearly about a game; web and API projects never pull in game providers.

---

## Skills: Readiness

`backstage skills status` tracks seven separate transitions for every referenced skill: **referenced → staged → installed → available → activated → executed → verified**. A routed skill is *activated*, not *executed*: execution and verification come only from runs that used it. `skills explain origin:skill` shows which engines use a skill and its size; `skills doctor` lists name collisions and unresolved references; `skills plan-install origin:skill --from CHECKOUT` previews staging.

---

## Providers

All providers are optional, installed only by an operator, and off for routine work ([ADR 0011](adr/0011-providers-are-lazy-and-advisory.md)).

### Research (Agent Reach)

`backstage research plan|run|sources` asks a scoped question and returns cited results ranked primary first (official docs, releases, advisories, repositories), with community posts as supporting evidence. Only the question leaves the machine, never repository content; questions containing secrets are refused. Fetched text is screened and treated as data. Channels that need a login or a key are denied unless the operator sets `orchestration.research.authenticatedSources: opt-in` in their own preferences (a repository cannot). When no provider is installed, the result says so and labels current-version information as unverified.

### Simulation (MiroFish)

`backstage simulation providers|plan|run|status|cancel|report|compare` explores hypothetical stakeholder, user or player reactions. It runs only when the route offers it and you accept it, with an approval receipt, an explicit budget, and model and graph endpoints that the operator listed in `orchestration.simulation.approvedEndpoints`. Every report is labeled hypothetical, never counts as evidence, and cannot satisfy a security, compliance, performance or release gate. MiroFish, MiroFish Local and Go-MiroFish are pinned for evaluation; all three are AGPL-3.0 and need an LLM API (and Zep Cloud by default). None is marked verified.

### Security assessment (Strix)

`backstage security authorize` records the operator, an explicit target allowlist, an ownership statement, the environment, an expiry (≤ 7 days) and a budget. Production, wildcard and unowned public targets are refused. `backstage security assess plan` always lists static checks first, then each prerequisite for an active Strix run (enabled in config, authorization, `strix` installed, Docker running, an LLM provider configured) and the exact command with `STRIX_TELEMETRY=0`. Running it needs the plan digest. `backstage security import FILE --format sarif|gitleaks` normalizes scanner output into the shared finding register; `security register` shows whether an open critical blocks a release. Static checks never count as a penetration test.

---

## Gateway and Code Mode

`backstage tools list` returns compact tool metadata (no schemas); `tools describe NAME` returns one descriptor; `tools health` probes executables; `tools execute NAME --args JSON` validates arguments and checks permissions on every call, whatever the tool claims about itself. Outputs are bounded and redacted, and traces go to `.backstage/gateway/`.

`backstage codemode run FILE` executes a declarative pipeline of gateway calls (references between steps, parallel read-only groups, projection, limits, cancellation). Model-written code is refused until a verified isolated runtime exists; `backstage codemode isolation` lists unverified candidates ([ADR 0012](adr/0012-code-mode-fails-closed.md)).

---

## Clients and Policy Modes

`backstage agents status|capabilities|doctor|verify|repair` reports each client's installed version, managed files, MCP registration, synced skills and hooks. `doctor` performs a real MCP handshake with the local server. Capabilities are `supported`, `unsupported` or `unknown`, each marked `documented` or `observed`. `repair` prints a plan and writes nothing.

`agentHooks.mode` selects enforcement. Enforcement is on by default (`workflow-required`); `backstage doctor` reports a missing hook as a failure with an approval-gated install command, and nothing is written to host settings until you run it with `--apply --approve`. Set `off` explicitly to opt out.


| Mode | Effect |
| --- | --- |
| `off` | No enrichment or gating (agent approval of gated tasks is still refused) |
| `enrich` | Attach graded context to raw searches |
| `nudge` | Suggest Backstage search |
| `consult-unlock` | Raw search and edits unlock after one consultation or a valid receipt |
| `workflow-required` (default) | Edits need a valid consultation receipt, an active task or an active run; reads stay open |
| `strict` | `workflow-required`, plus raw discovery needs a receipt or consultation |
| `deny` | Legacy: refuse raw discovery in favor of Backstage search |

`backstage route "<request>" --apply` issues a task-scoped consultation receipt bound to the workspace, policy version, route and expiry.

---

## Studio

`backstage studio serve` starts a read-only local pilot on `127.0.0.1` (Overview, Workflow, Agents & Skills, Simulation, Security, Memory & Analytics). It checks the Host and Origin headers, requires a per-process token, serves a strict CSP and accepts only GET. Approvals still happen only in the terminal. `studio status` and `studio stop` manage the process.

---

## Configuration

Everything lives under one optional `orchestration:` block in `backstage.yaml`. `enabled` means available, never run automatically.

```yaml
agentHooks:
  mode: consult-unlock          # off | enrich | nudge | consult-unlock | workflow-required | strict | deny
orchestration:
  routing: adaptive             # or off
  consultationTtlMinutes: 120
  elephantGoldfish: { maxRounds: 3, freshContext: required }
  research: { provider: agent-reach, activation: adaptive, cacheHours: 24 }
  simulation:
    enabled: true
    provider: mirofish          # mirofish | mirofish-local | go-mirofish | fixture
    externalFallback: require-approval
    budget: { maxTokens: 200000, maxCostUsd: 5, maxWallSeconds: 900 }
  gateway: { maxOutputBytes: 65536 }
  codeMode: { runtime: isolated, timeoutSeconds: 30, maxToolCalls: 32, maxParallelOperations: 4 }
  security: { strix: { enabled: false, budgetMinutes: 30 } }
  studio: { enabled: false, port: 0 }
```

Operator-only settings (`research.authenticatedSources: opt-in`, `simulation.approvedEndpoints`) are dropped when they come from a repository's `backstage.yaml`; set them in `~/.config/backstage/preferences.yaml`. Names differ from the plan's conceptual §15 where the existing schema already had a concept (enforcement is `agentHooks.mode`).

---

## Limits

- Real-client acceptance (routing, hooks, fresh reviews in authenticated Codex, Claude Code and Antigravity sessions) has not been run.
- No upstream provider (Agent Reach, MiroFish, Strix, Godot, Lemo Opuscar, the Emil skills) was installed or executed. Their pins, licenses and cautions were verified by reading the pinned repositories.
- 25 of 27 engines are recipes without native domain handlers.
- Proxying external MCP servers through the gateway and executing model-written code are not implemented.
- The routing benchmark uses fixtures labeled by the implementer.
- Run and task state under `.backstage/` is local and unsigned unless [signed approvals](cli.md#signed-approvals) are configured; operator-only settings guard against cloned repository config, not against an agent with an unrestricted shell.

See the [plan traceability matrix](backstage-2/traceability.md) for every plan item and the [Verification Record](verification.md) for what was executed.
