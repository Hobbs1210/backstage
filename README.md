<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/backstage-hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/backstage-hero-light.svg" />
    <img alt="Backstage — Local-first engineering workflows, skills, and MCP for AI coding clients" src="docs/assets/backstage-hero-light.svg" width="100%" />
  </picture>

  <br />

  <p>
    <a href="https://bun.sh"><img src="https://img.shields.io/badge/Bun-%3E%3D1.3.14-0B0E14?style=flat-square&logo=bun&logoColor=F5F6F8" alt="Bun >= 1.3.14" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-2563EB?style=flat-square" alt="MIT License" /></a>
    <a href="#supported-ai-coding-clients"><img src="https://img.shields.io/badge/AI%20Clients-8%20Supported-111622?style=flat-square&labelColor=181F30" alt="8 AI Clients Supported" /></a>
    <a href="docs/skills.md"><img src="https://img.shields.io/badge/Portable%20Skills-123%20Built--in-2563EB?style=flat-square&labelColor=111622" alt="123 Portable Skills" /></a>
    <a href="docs/integrations.md"><img src="https://img.shields.io/badge/Registry-68%20SHA--Pinned-111622?style=flat-square&labelColor=181F30" alt="68 SHA-Pinned Upstream Sources" /></a>
    <a href="docs/verification.md"><img src="https://img.shields.io/badge/OS-macOS%20%7C%20Linux%20%7C%20Windows-111622?style=flat-square&labelColor=181F30" alt="macOS, Linux, Windows" /></a>
  </p>

  <p>
    <a href="#quickstart">Quickstart</a> ·
    <a href="#why-backstage">Why Backstage</a> ·
    <a href="#supported-ai-coding-clients">Clients &amp; MCP</a> ·
    <a href="#skills-presets-and-profiles">Skills &amp; Presets</a> ·
    <a href="#cli-highlights">CLI</a> ·
    <a href="#documentation">Docs</a> ·
    <a href="docs/brand.md">Brand Identity</a>
  </p>
</div>

---

**Backstage** is a local-first Bun CLI that prepares any existing codebase or new repository for structured, verifiable AI-assisted engineering. From a single `backstage.yaml`, it discovers package boundaries, previews setup plans, syncs bounded instructions, portable skills, and read-only local MCP configuration across **8 AI coding clients**, and provides built-in source search, design previews, canonical docs validation, secret scanning, privacy, compliance, and WCAG accessibility evidence, spec-driven development checks, quality gates, and benchmarking — with **no hosted index, subscription, or telemetry**.

> [!NOTE]
> This repository is **Backstage**, a local-first engineering workflow CLI and skill kit for AI coding clients. It is unrelated to Spotify's developer portal framework.

---

## Why Backstage

| Capability | What Backstage Does |
| --- | --- |
| **Plan-first & reversible** | Every write command defaults to a read-only dry-run plan. `--apply` acquires an exclusive writer lock, records a write-ahead journal, replaces files atomically, preserves user edits outside managed markers, and supports `rollback` and `recover`. |
| **One config, 8 AI clients** | Define agents, profiles, skills, and `localMcp` once in `backstage.yaml`. Sync tailored instruction headers, portable skill directories, and portable `backstage mcp serve` configs for Codex, Claude Code, Antigravity, Copilot, Cursor, Windsurf, OpenCode, and Gemini CLI. |
| **123 skills & 14 presets** | Enable curated presets (`starter`, `fullstack`, `backend`, `frontend-design`, `docs`, `security-ops`, `privacy`, `compliance`, `accessibility`, `hygiene`, `spec`, `readme`, `game`, `creative-media`) or individual MIT-licensed `backstage-*` workflows (including zero-schema `backstage-cli`, optional generated per-boundary repo skills, and scoped read-only sub-agents). |
| **SQLite intelligence & MCP** | Incremental `bun:sqlite` + FTS5 graph store with default-on hybrid search, linked worktree overlays, provenance-tiered tracing, depth-3 blast radius, graded `smart_context`, durable memory/notebook, and 19 read-only MCP tools (+ 4 opt-in local writes) with prompt-injection screening, token budgets, ETag caching, and `response_slice` ring buffer. |
| **Pinned supply chain** | 68 upstream registry sources are pinned to exact Git commits, 5 optional npm tool recipes use transitive integrity shrinkwraps with lifecycle scripts disabled, and `bun run build:binary` + `bun run release:checksums` produce verifiable single-file binaries. |
| **Scoped approvals, hooks & guards** | Plan-first `--apply --approve` mutations, declarative `architecture:` dependency rules, live `audit-config` validation, AI-client lifecycle hooks (`enrich`/`nudge`/`consult-unlock`/`deny`), operator-vs-repo trust boundaries, and conservative local token-savings accounting under `.backstage/`. |

---

## Quickstart

### 1. Preview and initialize with `bunx`

With [Bun `>= 1.3.14`](https://bun.sh) installed, run Backstage directly from GitHub inside the project you want to configure. Preview the plan first:

```sh
bun x github:Hobbs1210/backstage init --dry-run
```

Inspect the proposed files, then apply when ready:

```sh
bun x github:Hobbs1210/backstage init --apply
```

Prefer guided onboarding or auto-detecting installed clients?

```sh
bun x github:Hobbs1210/backstage init --interactive
# or auto-detect clients with the starter preset:
bun x github:Hobbs1210/backstage init --agent auto --preset starter --dry-run
```

### 2. Or install from source

```sh
git clone https://github.com/hobbs1210/backstage.git
cd backstage
bun install --frozen-lockfile --ignore-scripts
bun link
backstage --version
```

You can also run `bun src/cli.ts` directly from the checkout. Ensure Bun's global bin directory is on your `PATH` to invoke `backstage`.

### 3. Verify zero drift on an existing or new project

```sh
mkdir example-app
backstage scan --project example-app
backstage init --project example-app --agent codex,claude,antigravity --dry-run
backstage init --project example-app --agent codex,claude,antigravity --apply
backstage validate --project example-app
backstage sync --project example-app --dry-run   # empty plan = zero drift
```

### What `init` creates

```text
your-repo/
├── backstage.yaml                  # Committed project config (validated by schemas/config.schema.json)
├── backstage.lock                  # Committed desired source & managed-entry lock
├── AGENTS.md / CLAUDE.md / ...     # Bounded managed sections (unrelated user content preserved)
├── .agents/skills/ (or client dir) # Synced portable backstage-* skills
└── .backstage/                     # Gitignored private local state (ledger, journal, tasks, logs, indexes)
```

---

## How It Works

```mermaid
flowchart LR
  A["backstage.yaml + Repo Scan"] --> B["Profile & Skill Resolver\n51 profiles · 123 skills · 68 pinned sources"]
  B --> C["Client Adapters\n8 AI coding clients · skills · sub-agents"]
  B --> D["Local MCP & SQLite Engine\n19 read-only tools · 4 resources · 123 prompts"]
  C --> E["Transaction Engine\nPlan → Writer Lock → Journal → Atomic Rename"]
  E --> F["Committed Workspace Files\nbounded instructions · portable skills"]
  E --> G["Private .backstage/ State\nownership · tasks · quality history · indexes"]
```

- **Read-only by default**: `scan`, `status`, `validate`, `search`, `docs validate`, `security scan`, `compliance scan`, `accessibility scan`, `spec status|validate|analyze`, and dry-run plans never mutate the working tree.
- **Separate lifetimes**: Config (`backstage.yaml`) and desired lock (`backstage.lock`) belong in Git; ownership ledgers, write-ahead journals, task evidence, redacted failure logs, and search snapshots stay private in `.backstage/`. See [Architecture & Decisions](docs/architecture.md).

---

## Supported AI Coding Clients

Backstage emits tailored instruction headers inside bounded managed sections (such as Cursor MDC `alwaysApply: true`, Windsurf `trigger: always_on`, and Copilot `applyTo: "**"`) and deduplicates shared paths automatically.

| Client | Instruction / Rules File | Portable Skills Path | Optional Local MCP Config (`localMcp: true`) |
| --- | --- | --- | --- |
| **Codex** | `AGENTS.md` | `.agents/skills/` | `.codex/config.toml` |
| **Claude Code** | `CLAUDE.md` | `.claude/skills/` | `.mcp.json` |
| **Google Antigravity** | `.agents/rules/backstage.md` | `.agents/skills/` | `.agents/mcp_config.json` |
| **GitHub Copilot** | `.github/copilot-instructions.md` | `.github/skills/` | `.vscode/mcp.json` (`servers`) |
| **Cursor** | `.cursor/rules/backstage.mdc` | `.cursor/skills/` | `.cursor/mcp.json` |
| **Windsurf** | `.windsurf/rules/backstage.md` | `.windsurf/skills/` | `.windsurf/mcp_config.json` |
| **OpenCode** | `AGENTS.md` | `.opencode/skills/` | `opencode.json` (`mcp`) |
| **Gemini CLI** | `GEMINI.md` | `.gemini/skills/` | `.gemini/settings.json` |

> [!NOTE]
> These 8 clients have documented, fixture-tested adapters. `--agent` also accepts `copilot-cli`, `zed`, `cline`, `continue`, `kiro`, `kilocode`, `aider`, and `kimi` through the same adapter model with less verification; `backstage agents capabilities` reports what is supported, unsupported, or unknown for each.

### Built-in Local MCP Server (`backstage mcp serve`)

Enable `localMcp: true` in `backstage.yaml` and sync to give any MCP-capable client read-only stdio access (`2025-03-26` / `2024-11-05`) to:

- **19 read-only tools (default)**: `smart_context`, `search_source`, `search_docs`, `project_scan`, `trace_symbol`, `impact_analysis`, `map_architecture`, `workflow_status`, `route_task`, `quality_report`, `registry_inspect`, `audit_config`, `compliance_scan`, `hygiene_scan`, `spec_status`, `readme_audit`, `recall_memory`, `analyze`, and `response_slice` (plus 4 operator-opt-in local write tools: `store_memory`, `refresh_index`, `record_feedback`, `lsp_enrich`)
- **4 resources + 1 template**: `backstage://config`, `backstage://scan`, `backstage://tasks`, `backstage://quality`, and `backstage://skills/{name}`
- **123 prompts**: every `backstage-*` workflow exposed with an optional `scope` parameter

See [Clients & Upstream Dependencies](docs/integrations.md) and [CLI & Local MCP Reference](docs/cli.md#local-mcp-server-backstage-mcp-serve) for native plugin plans (`egm`, `superpowers`, `dotnet`, `vercel`, `astryx`) and staging upstream skills.

---

## Orchestration (Backstage 2)

Describe an outcome and let Backstage route it. `backstage route "<request>" --explain` picks engines from 27 declarative domain engines, an execution profile (`micro` → `comprehensive`), risk flags, skills, and gates without a model call. `backstage workflows run "<request>" --apply` then executes one checkpointed plan built from a shared 14-stage lifecycle that every engine inherits, with fresh-context Elephant-Goldfish review, digest-bound human approval, and evidence at each stage. Agent Reach research, MiroFish simulation (advisory only), and Strix security assessment (authorized targets only) are optional providers. A gateway, a pipeline-only Code Mode, client capability doctoring, consultation receipts, and a read-only local Studio round it out. Two engines are executed end to end in tests; the others are recipes. See [Orchestration](docs/orchestration.md) and the [plan traceability matrix](docs/backstage-2/traceability.md).

## Skills, Presets, and Profiles

Activate an opinionated preset in one command, then sync across all configured clients:

```sh
backstage skills presets
backstage skills enable --preset fullstack --apply
backstage sync --apply
```

| Preset | Skills | Best For |
| --- | :---: | --- |
| `starter` | 7 | Core daily workflows (`setup`, `task`, `plan`, `feature`, `fix`, `test`, `review`) |
| `fullstack` | 15 | End-to-end web apps, spec routing, debugging, refactoring, codebase hygiene, UI previews, accessibility, docs, and README |
| `backend` | 15 | Services, APIs, spec routing, databases, architecture, migrations and migration linting, benchmarks, load tests, and security |
| `frontend-design` | 7 | Standalone UI previews, brand identity, shared components, UI audits, and web quality |
| `docs` | 15 | Canonical technical docs, API/architecture/runbook writing, drift sync, diagrams, ADRs, and README audits and sync |
| `security-ops` | 7 | Security controls, observability, DevOps, release readiness, diagnostics, and ADRs |
| `privacy` | 10 | Data mapping, rights, consent, retention, notices, impact assessments, children, and breach readiness |
| `compliance` | 12 | Control-framework evidence, health and payment data, licenses, AI governance, security, and conformance reports |
| `accessibility` | 12 | WCAG 2.2 AA audits across keyboard, semantics, forms, visual, content, documents, mobile, tests, and ACRs |
| `hygiene` | 15 | Dead code, unused and unlisted dependencies, duplication, migration safety, and debt for JS/TS, Python, Go, Rust, .NET, and Java/Kotlin, with reviewed removal batches |
| `spec` | 18 | Spec-driven development: interviews, principles, PRDs, change proposals with spec deltas, clarification, design, tasks, readiness analysis, test-first implementation, verification, and reviewed archive (reads Backstage, OpenSpec, and Spec Kit layouts) |
| `readme` | 14 | README drafting from verified facts, audits, modernization, evidence-backed badges, visuals and validated tech-stack icons, monorepo indexes, community health files, profile READMEs, and managed-block sync |
| `game` | 4 | Godot-first game development: design document, provider selection (Jolt, Terrain3D, Voxel Tools, Effekseer), playable vertical slice, engine measurements, and export validation |
| `creative-media` | 3 | Code-driven creative media with Lemo Opuscar: brief, storyboard, independent review, approved draft, and final render with playback and license checks |

<details>
<summary><strong>Browse all 123 built-in portable skills across 15 domains</strong> (or view the full <a href="docs/skills.md">Skills &amp; Profiles Catalog</a>)</summary>

| Domain | Count | Skill IDs |
| --- | :---: | --- |
| **Core** | 7 | `backstage-setup`, `backstage-cli`, `backstage-task`, `backstage-plan`, `backstage-resume`, `backstage-doctor`, `backstage-update` |
| **Engineering** | 10 | `backstage-feature`, `backstage-fix`, `backstage-debug`, `backstage-refactor`, `backstage-architecture`, `backstage-optimize`, `backstage-review`, `backstage-test`, `backstage-modernize`, `backstage-migrate` |
| **Search & Intelligence** | 12 | `backstage-inspect`, `backstage-find-tests`, `backstage-index`, `backstage-search`, `backstage-context`, `backstage-explore`, `backstage-impact`, `backstage-trace`, `backstage-map`, `backstage-find-duplicates`, `backstage-profile`, `backstage-database` |
| **Design & Frontend** | 5 | `backstage-design`, `backstage-brand-identity`, `backstage-ui-audit`, `backstage-component`, `backstage-frontend` |
| **Accessibility** | 10 | `backstage-accessibility`, `backstage-accessibility-keyboard`, `backstage-accessibility-semantics`, `backstage-accessibility-forms`, `backstage-accessibility-visual`, `backstage-accessibility-content`, `backstage-accessibility-documents`, `backstage-accessibility-mobile`, `backstage-accessibility-testing`, `backstage-accessibility-conformance` |
| **Documentation & ADRs** | 12 | `backstage-document`, `backstage-document-feature`, `backstage-document-api`, `backstage-document-architecture`, `backstage-document-user`, `backstage-document-runbook`, `backstage-document-review`, `backstage-document-sync`, `backstage-document-audit`, `backstage-document-export`, `backstage-diagram`, `backstage-adr` |
| **Performance** | 8 | `backstage-performance`, `backstage-benchmark`, `backstage-load-test`, `backstage-web-quality`, `backstage-dotnet-performance`, `backstage-bun-benchmark`, `backstage-sql-performance`, `backstage-performance-regression` |
| **Security & Ops** | 4 | `backstage-security`, `backstage-observability`, `backstage-devops`, `backstage-release` |
| **Privacy** | 7 | `backstage-privacy`, `backstage-privacy-map`, `backstage-privacy-impact`, `backstage-privacy-rights`, `backstage-privacy-retention`, `backstage-privacy-consent`, `backstage-privacy-notice` |
| **Compliance** | 8 | `backstage-compliance`, `backstage-compliance-audit`, `backstage-compliance-health`, `backstage-compliance-payments`, `backstage-compliance-children`, `backstage-compliance-licenses`, `backstage-compliance-ai`, `backstage-compliance-breach` |
| **Hygiene** | 12 | `backstage-hygiene`, `backstage-hygiene-dead-code`, `backstage-hygiene-dependencies`, `backstage-hygiene-duplication`, `backstage-hygiene-schema`, `backstage-hygiene-dotnet`, `backstage-hygiene-python`, `backstage-hygiene-go`, `backstage-hygiene-rust`, `backstage-hygiene-jvm`, `backstage-hygiene-debt`, `backstage-hygiene-cleanup` |
| **Spec-Driven Development** | 16 | `backstage-spec`, `backstage-spec-interview`, `backstage-spec-brainstorm`, `backstage-spec-constitution`, `backstage-spec-glossary`, `backstage-spec-prd`, `backstage-spec-propose`, `backstage-spec-clarify`, `backstage-spec-design`, `backstage-spec-tasks`, `backstage-spec-analyze`, `backstage-spec-implement`, `backstage-spec-verify`, `backstage-spec-correct-course`, `backstage-spec-baseline`, `backstage-spec-archive` |
| **README** | 10 | `backstage-readme`, `backstage-readme-create`, `backstage-readme-audit`, `backstage-readme-modernize`, `backstage-readme-badges`, `backstage-readme-visuals`, `backstage-readme-sync`, `backstage-readme-monorepo`, `backstage-readme-community`, `backstage-readme-profile` |
| **Game** | 1 | `backstage-game` |
| **Creative Media** | 1 | `backstage-creative-media` |

</details>

### Automatic Stack Discovery (51 Profiles)

`backstage scan` reads workspace manifests and lockfiles (`npm`, `Bun`, `pnpm`, `Yarn`) to compose relevant guidance automatically:

- **UI stacks**: React, Next.js, TanStack Start, Angular, Vue, Nuxt, Svelte, SvelteKit, Astro, Remix, Solid / SolidStart, Preact, Blazor / MudBlazor, and standalone HTML
- **Services & languages**: TypeScript, Bun, Node.js, .NET / ASP.NET Core / EF Core / SQL Server, Rust, Go, Java / Kotlin, Python, Azure, and infrastructure-as-code
- **Test runners**: Vitest, Jest, and Playwright
- **Opt-in guidance**: `privacy`, `compliance`, `accessibility`, and `hygiene` profiles pin their upstream references when enabled with `backstage profiles enable <name>`; `migrations` is detected from `atlas.hcl`, `atlas.sum`, or Flyway config; `spec`, `openspec`, and `spec-kit` are detected from `specs/`, `openspec/`, and `.specify/` layouts

---

## CLI Highlights

All commands output clean human-readable tables by default (respecting `NO_COLOR`) and accept `--json` (`-j`) for automation. Short flags (`-p`, `-a`, `-j`, `-n`, `-v`, `-h`, `-V`), per-command `--help`, typo suggestions, and shell completions (`backstage completions bash|zsh|fish|pwsh`) are built in.

| Task | Command |
| --- | --- |
| Guided onboarding or auto-detect clients | `backstage init --interactive` or `backstage init --agent auto --preset starter --dry-run` |
| Inspect stack boundaries & profiles | `backstage scan` · `backstage profiles detect` |
| Start, inspect, annotate, or complete tasks | `backstage workflows start feature --scope ... --criteria ...` · `backstage tasks show @latest` · `backstage tasks note @latest "..."` |
| Search source (text, regex, AST, semantic, graph) | `backstage search parseConfig --path src` · `backstage search 'console.log($A)' --mode structural` |
| Trace callers & map architecture | `backstage trace parseConfig` · `backstage impact parseConfig` · `backstage map architecture` |
| Create & serve standalone UI previews | `backstage preview create --template dashboard --apply` · `backstage preview serve` |
| Validate, audit, or export canonical docs | `backstage docs validate` · `backstage docs audit` · `backstage docs export README.md --format html` |
| Scaffold Architecture Decision Records | `backstage adr list` · `backstage adr new "Adopt local MCP resources" --apply` |
| Scan for accidental secrets | `backstage security scan` |
| Privacy, compliance & license evidence | `backstage compliance scan --framework gdpr,soc2` · `backstage compliance inventory` · `backstage compliance evidence` |
| WCAG accessibility checks | `backstage accessibility scan --changed` · `backstage accessibility criteria --standard wcag21` |
| Dead code, dependencies, duplication, migration safety & debt | `backstage hygiene scan --check dead-code,dependencies` · `backstage hygiene plan` · `backstage hygiene evidence` |
| Spec-driven changes: status, checks, scaffolds, and reviewed archive | `backstage spec status` · `backstage spec validate` · `backstage spec analyze` · `backstage spec new add-csv-export --apply` · `backstage spec archive add-csv-export` |
| README accuracy, badges, icons, drafting & managed-block sync | `backstage readme scan` · `backstage readme facts` · `backstage readme badges` · `backstage readme new --template standard --apply` · `backstage readme sync` |
| Run quality gates & track trends | `backstage quality plan --workspace packages/app` · `backstage quality report --history` |
| Benchmark commands & loopback HTTP | `backstage performance baseline` · `backstage performance compare` · `backstage load-test run` |
| Scaffold Git hooks & SHA-pinned CI | `backstage hooks init` · `backstage ci init` |
| Inspect pinned registry & updates | `backstage registry list` · `backstage registry inspect cocoindex` · `backstage registry check-updates` |
| Diagnose, fix `.gitignore`, or rollback | `backstage doctor --fix --bundle --apply` · `backstage rollback` |

**Exit codes**: `0` success or clean plan · `1` failed check · `2` invalid input or conflict · `3` unavailable, skipped, or inconclusive check. See the complete [CLI & Local MCP Reference](docs/cli.md).

---

## Design Previews & Brand Identity

Backstage includes a standalone, offline HTML/CSS/JS review portal (`form`, `dashboard`, `component`, `landing` templates) served strictly on `127.0.0.1` with live reload. Human approvals are cryptographically bound to the task scope and preview file digest — any edit invalidates the prior approval until re-reviewed.

<p align="center">
  <img src="docs/screenshots/review-1280.png" alt="Synthetic service request design preview captured at 1280 by 800" width="92%" />
</p>

Backstage's own **Back-Fold Ribbon × Parallax Cobalt** visual identity (dark/light marks, monochrome variants, app tile, horizontal lockups, [CSS](docs/assets/brand/tokens.css)/[JSON](docs/assets/brand/tokens.json) design tokens, and WCAG 2.1 AA/AAA verification) is documented in [**Brand Identity & Design System**](docs/brand.md).

---

## Safety, Supply Chain & Privacy

- **Zero hosted dependencies**: Source indexing, docs validation, secret scanning, design previews, and `backstage mcp serve` run locally with telemetry disabled.
- **Evidence, never compliance claims**: Privacy, compliance, and accessibility scans mask personal data in every output, map findings only to frameworks you confirm in `backstage.yaml`, list what was not evaluated, and never report a project as compliant. See [Compliance, Privacy & Accessibility](docs/compliance.md).
- **Automatic secret & symlink exclusion**: Search and indexing skip symlinks, `.gitignore` paths, secret filenames, private keys, common token patterns, caches, and build outputs. Add custom exclusions in `backstage.yaml`.
- **Pinned upstream provenance**: Every one of the 55 upstream registry entries is pinned to an immutable Git commit SHA, keeping upstream skill content and licenses in their source repositories. Host-native plugins, external binaries, and local embedding models have explicit opt-in verification paths documented in [Verification Record](docs/verification.md).

---

## Documentation

Browse the [**Documentation Hub**](docs/README.md) or jump straight to any guide:

| Guide | What You'll Find |
| --- | --- |
| [**Setup, Updates & Recovery**](docs/operations.md) | `backstage.yaml` schema, config layering, `sync`/`update`, `doctor`, `rollback`, `uninstall`, and journal recovery |
| [**Clients & Upstream Dependencies**](docs/integrations.md) | 8 AI client adapters, `localMcp`, full plugin plans, staging portable dependencies, Brand Identity, and Dimensional Drawing |
| [**CLI & Local MCP Reference**](docs/cli.md) | All 50 commands, flags, exit codes, completions, and `backstage mcp serve` tools/resources/prompts |
| [**Skills, Presets & Profiles**](docs/skills.md) | Complete catalog of 14 presets, 123 built-in skills, and 51 profiles |
| [**Compliance, Privacy & Accessibility**](docs/compliance.md) | 23-framework fact base, scanners, control matrices, evidence packs, suppressions, gates, and the honest-reporting contract |
| [**Codebase Hygiene**](docs/hygiene.md) | Native dead-code, dependency, duplication, migration-safety, and debt checks for JS/TS, Python, Go, Rust, .NET, and Java/Kotlin; removal plans, evidence packs, and the pinned upstream analyzers (knip, fallow, jscpd, Atlas, dotnet-unused, vulture, deptry, staticcheck, cargo-machete) |
| [**Spec-Driven Development**](docs/spec-driven.md) | First-party spec engine and 16 skills from interview to archive; Backstage, OpenSpec, and Spec Kit layouts read in place; 39 validation and analysis rules; journaled delta archive with recovery; gate, MCP, and reviewer sub-agent; and the six pinned upstream methods (OpenSpec, Spec Kit, BMad Method, Matt Pocock skills, interview-me, Superpowers) |
| [**README Engineering**](docs/readme-engineering.md) | First-party README engine and 10 skills: evidence-backed project facts, 70 offline rules (structure, accuracy against manifests, shields.io badges and tech-stack icons, media, links, prose), README drafting, managed-block sync, gate, CI step, MCP, and reviewer sub-agent |
| [**Workflow Walkthroughs**](docs/workflows.md) | Feature/fix/refactor tasks, design approvals, docs pipeline, quality gates, secrets, hooks/CI, and performance |
| [**Local Retrieval & Privacy**](docs/retrieval.md) | Text, regex, structural (`ast-grep`), semantic (`cocoindex-code`), and call-graph (`codebase-memory-mcp`) retrieval |
| [**Architecture & Decisions**](docs/architecture.md) | Execution pipeline and ADRs 1–4 |
| [**Verification Record**](docs/verification.md) | Locally exercised checks across OSes, Chromium, external adapters, and known limitations |
| [**Implementation Record**](docs/implementation.md) | Core invariants and 9-step release acceptance sequence |
| [**Brand Identity & Design System**](docs/brand.md) | Back-Fold Ribbon SVGs, Parallax Cobalt tokens, typography, and WCAG 2.1 contrast evidence |

---

## Develop & Verify

Requires **Bun `1.3.14`** (or a verified compatible version) and Git:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run lint
bun run typecheck
bun test
bun run build
bun scripts/package-smoke.ts
```

- **Browser smoke check**: Set `BACKSTAGE_CHROMIUM` to a local Chromium executable and run `bun scripts/browser.ts`.
- **Performance integration test**: With `hyperfine` and `oha` on `PATH`, set `BACKSTAGE_PERF_TESTS=1` before running `bun test`.
- **Documentation gate**: Run `bun src/cli.ts docs validate --json` after editing Markdown files.

## License

Backstage's first-party code, CLI, and 123 built-in skills are released under the [MIT License](LICENSE). Pinned upstream dependencies retain their own licensing and attribution; inspect any entry with `backstage registry inspect <id>`.

