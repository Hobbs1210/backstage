<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="workflows.md">Workflows</a> · <a href="integrations.md">Integrations</a></p>

# Skills, Presets & Profiles Catalog

Backstage ships **121 portable first-party skills** (`skills/backstage-*/SKILL.md`), **14 curated presets** (`registry/presets.json`), and **50 stack & capability profiles** (`registry/profiles.json`). All skills are MIT licensed and sync identically across every configured AI client.

```sh
backstage skills presets
backstage skills enable --preset fullstack --apply
backstage sync --apply
```

---

## Curated Presets (14)

| Preset | Skills | Focus | Included Skills |
| --- | :---: | --- | --- |
| `starter` | 7 | Core daily workflow essentials for any repository | `backstage-setup`, `backstage-task`, `backstage-plan`, `backstage-feature`, `backstage-fix`, `backstage-test`, `backstage-review` |
| `fullstack` | 15 | End-to-end web app engineering, UI review, testing, and README | `backstage-task`, `backstage-plan`, `backstage-spec`, `backstage-feature`, `backstage-fix`, `backstage-debug`, `backstage-refactor`, `backstage-hygiene`, `backstage-test`, `backstage-review`, `backstage-design`, `backstage-frontend`, `backstage-accessibility`, `backstage-document`, `backstage-readme` |
| `backend` | 15 | Services, APIs, databases, architecture, and performance | `backstage-task`, `backstage-plan`, `backstage-spec`, `backstage-feature`, `backstage-fix`, `backstage-debug`, `backstage-architecture`, `backstage-database`, `backstage-migrate`, `backstage-hygiene-schema`, `backstage-performance`, `backstage-benchmark`, `backstage-load-test`, `backstage-security`, `backstage-observability` |
| `frontend-design` | 7 | UI/UX previews, components, brand identity, and accessibility | `backstage-design`, `backstage-brand-identity`, `backstage-ui-audit`, `backstage-component`, `backstage-frontend`, `backstage-accessibility`, `backstage-web-quality` |
| `docs` | 15 | Canonical technical documentation, ADRs, diagrams, audits, and README audits and sync | `backstage-document`, `backstage-document-feature`, `backstage-document-api`, `backstage-document-architecture`, `backstage-document-user`, `backstage-document-runbook`, `backstage-document-review`, `backstage-document-sync`, `backstage-document-audit`, `backstage-document-export`, `backstage-diagram`, `backstage-adr`, `backstage-readme`, `backstage-readme-audit`, `backstage-readme-sync` |
| `security-ops` | 7 | Security controls, CI/CD delivery, observability, and release readiness | `backstage-security`, `backstage-observability`, `backstage-devops`, `backstage-release`, `backstage-doctor`, `backstage-update`, `backstage-adr` |
| `privacy` | 10 | Data mapping, rights, consent, retention, notices, impact assessments, children, and breach readiness | `backstage-compliance`, `backstage-privacy`, `backstage-privacy-map`, `backstage-privacy-impact`, `backstage-privacy-rights`, `backstage-privacy-retention`, `backstage-privacy-consent`, `backstage-privacy-notice`, `backstage-compliance-children`, `backstage-compliance-breach` |
| `compliance` | 12 | Control-framework evidence, regulated data, licenses, AI governance, security, and conformance reporting | `backstage-compliance`, `backstage-compliance-audit`, `backstage-compliance-health`, `backstage-compliance-payments`, `backstage-compliance-licenses`, `backstage-compliance-ai`, `backstage-compliance-breach`, `backstage-privacy`, `backstage-privacy-map`, `backstage-security`, `backstage-accessibility-conformance`, `backstage-adr` |
| `accessibility` | 12 | WCAG 2.2 AA audits and remediation, regression tests, and conformance reports | `backstage-accessibility`, `backstage-accessibility-keyboard`, `backstage-accessibility-semantics`, `backstage-accessibility-forms`, `backstage-accessibility-visual`, `backstage-accessibility-content`, `backstage-accessibility-documents`, `backstage-accessibility-mobile`, `backstage-accessibility-testing`, `backstage-accessibility-conformance`, `backstage-ui-audit`, `backstage-frontend` |
| `hygiene` | 15 | Dead code, dependencies, duplication, migration safety, and debt across JS/TS, Python, Go, Rust, .NET, and Java/Kotlin, with reviewed removal batches | `backstage-hygiene`, `backstage-hygiene-dead-code`, `backstage-hygiene-dependencies`, `backstage-hygiene-duplication`, `backstage-hygiene-schema`, `backstage-hygiene-dotnet`, `backstage-hygiene-python`, `backstage-hygiene-go`, `backstage-hygiene-rust`, `backstage-hygiene-jvm`, `backstage-hygiene-debt`, `backstage-hygiene-cleanup`, `backstage-find-duplicates`, `backstage-refactor`, `backstage-test` |
| `spec` | 18 | Spec-driven development from interview to reviewed archive, reading Backstage, OpenSpec, and Spec Kit layouts | `backstage-spec`, `backstage-spec-interview`, `backstage-spec-brainstorm`, `backstage-spec-constitution`, `backstage-spec-glossary`, `backstage-spec-prd`, `backstage-spec-propose`, `backstage-spec-clarify`, `backstage-spec-design`, `backstage-spec-tasks`, `backstage-spec-analyze`, `backstage-spec-implement`, `backstage-spec-verify`, `backstage-spec-correct-course`, `backstage-spec-baseline`, `backstage-spec-archive`, `backstage-review`, `backstage-adr` |
| `readme` | 14 | README drafting from verified facts, audits, modernization, badges, visuals and tech-stack icons, monorepo indexes, community files, profile READMEs, and managed-block sync | `backstage-readme`, `backstage-readme-create`, `backstage-readme-audit`, `backstage-readme-modernize`, `backstage-readme-badges`, `backstage-readme-visuals`, `backstage-readme-sync`, `backstage-readme-monorepo`, `backstage-readme-community`, `backstage-readme-profile`, `backstage-document`, `backstage-document-review`, `backstage-diagram`, `backstage-brand-identity` |
| `game` | 4 | Godot-first game development: design document, provider selection, playable vertical slice, engine measurements, tests, and export validation | `backstage-game`, `backstage-performance`, `backstage-test`, `backstage-design` |
| `creative-media` | 3 | Code-driven creative media: brief, storyboard, independent review, approved draft, and final render with playback and license checks | `backstage-creative-media`, `backstage-design`, `backstage-brand-identity` |

### Preset Suggestions

`backstage scan` and `backstage init --dry-run` list presets that fit the detected stack and still have skills that are not enabled. Suggestions are read-only: nothing is enabled until you run `backstage skills enable --preset <name> --apply`, which adds to the current skills. (`init --preset` and `configure --preset` replace the skill set instead.)

| Suggested preset | Recommended when | Shown as "consider" when |
| --- | --- | --- |
| `frontend-design`, `accessibility` | A UI stack, component file (`.vue`, `.svelte`, `.astro`), `index.html`, mobile or desktop shell, or design-system library is detected | The only evidence is a file name: another `.html` page or a `DESIGN.md` or tokens file |
| `fullstack` | A confirmed UI plus a server framework, database, or server runtime | The UI side is only a file-name hint |
| `backend` | A server framework, API layer, database, or ORM | — |
| `spec` | A Backstage, OpenSpec, or Spec Kit layout | — |
| `security-ops` | Containers, Kubernetes, Terraform, Bicep, or an auth library | Only a CI system is detected |
| `privacy`, `compliance` | — | Analytics SDKs, cookie consent, payments, or personal-data columns in `schema.prisma` or `.sql` files |
| `game` | Godot | Unity, Phaser, PixiJS, Bevy, or pygame |
| `creative-media` | — | Remotion, Motion Canvas, p5, or three.js |
| `readme` | Code without a root README | — |
| `docs` | — | Five or more Markdown pages under `docs/` |
| `hygiene` | — | 500 or more code files, or a monorepo |
| `starter` | — | Code without any test files |

`scan` reports file-name-only matches under `heuristicProfiles`. They feed suggestions but never select upstream dependencies. Design previews (`preview`, default `design-preview/`) are skipped. To silence a suggestion permanently:

```yaml
suggestions:
  ignorePresets: [creative-media, starter]
```

A `recommended` suggestion that is neither enabled nor ignored is *unresolved*. `backstage route` (plain, `--explain` and `--apply`) lists unresolved presets as `unresolvedPresets` with the command that enables each one, and `backstage doctor` reports them too (with `--fix` they appear under `remediation`). Route still returns its decision and receipt, so nothing is blocked; the list is there so the preset is enabled or ignored before work starts. `consider`-tier hints are never reported as unresolved.

---

## Built-In Skills (123 across 15 Domains)

Each skill routes work to project-local Backstage commands and verification gates, and, where one exists, references an optional pinned upstream source (`backstage registry inspect <upstream>`). Skills marked Built-in carry their own standards and have no upstream.

### Core (7)

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-setup` | Initialize a repository | `ripgrep` |
| `backstage-cli` | Zero-schema CLI retrieval and intelligence | `ripgrep` |
| `backstage-task` | Route an engineering request | `addy` |
| `backstage-plan` | Plan implementation work | `superpowers` |
| `backstage-resume` | Resume a paused task | `superpowers` |
| `backstage-doctor` | Diagnose setup problems | Built-in |
| `backstage-update` | Update managed integrations | `skills` |

### Engineering (10)

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-feature` | Implement a feature | `superpowers` |
| `backstage-fix` | Correct a defect | `superpowers` |
| `backstage-debug` | Investigate unexpected behavior | `superpowers` |
| `backstage-refactor` | Restructure code while preserving behavior | `superpowers` |
| `backstage-architecture` | Change a system boundary | `egm` |
| `backstage-optimize` | Improve measured performance | `hyperfine` |
| `backstage-review` | Review a change | `addy` |
| `backstage-test` | Find and run relevant tests | `superpowers` |
| `backstage-modernize` | Modernize an existing system | `addy` |
| `backstage-migrate` | Plan and verify a migration | `egm` |

### Search & Codebase Intelligence (12)

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-inspect` | Inspect an unfamiliar repository | `ripgrep` |
| `backstage-find-tests` | Find tests for a symbol | `ripgrep` |
| `backstage-index` | Refresh local source discovery | `cocoindex` |
| `backstage-search` | Find a reusable implementation | `cocoindex` |
| `backstage-context` | Assemble a narrow evidence set | `ripgrep` |
| `backstage-explore` | Explore an application boundary | `codebase-memory` |
| `backstage-impact` | Assess change impact | `codebase-memory` |
| `backstage-trace` | Trace execution | `codebase-memory` |
| `backstage-map` | Map system architecture | `codebase-memory` |
| `backstage-find-duplicates` | Investigate duplicate behavior | `ast-grep` |
| `backstage-profile` | Choose project guidance | `addy` |
| `backstage-database` | Inspect a data change | `mssql-performance` |

### Design & Frontend (5)

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-design` | Propose a material interface change | `hallmark` |
| `backstage-brand-identity` | Create or review a brand identity | `brand-identity` |
| `backstage-ui-audit` | Audit an existing interface | `impeccable` |
| `backstage-component` | Design a shared component | `astryx` |
| `backstage-frontend` | Implement an approved screen | `vercel` |

### Accessibility (10)

Accessibility workflows run in `standard` mode except `backstage-accessibility-conformance`, which requires `critical` approval. See [Compliance, Privacy & Accessibility](compliance.md).

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-accessibility` | Route an accessibility review | `accessibility-agents` |
| `backstage-accessibility-keyboard` | Verify keyboard and focus behavior | `accessibility-agents` |
| `backstage-accessibility-semantics` | Fix names, roles, and ARIA | `accessibility-agents` |
| `backstage-accessibility-forms` | Make forms and authentication accessible | `accessibility-agents` |
| `backstage-accessibility-visual` | Check contrast, reflow, and motion | `accessibility-agents` |
| `backstage-accessibility-content` | Review text alternatives, links, and media | `accessibility-agents` |
| `backstage-accessibility-documents` | Audit document accessibility | `accessibility-agents` |
| `backstage-accessibility-mobile` | Audit native mobile accessibility | `accessibility-agents` |
| `backstage-accessibility-testing` | Add accessibility regression tests | `accessibility-agents` |
| `backstage-accessibility-conformance` | Prepare an accessibility conformance report | `accessibility-agents` |

### Documentation & ADRs (12)

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-document` | Document a verified behavior | Built-in |
| `backstage-document-feature` | Explain a feature | Built-in |
| `backstage-document-api` | Describe an API contract | `addy` |
| `backstage-document-architecture` | Explain system architecture | `egm` |
| `backstage-document-user` | Write a user tutorial | Built-in |
| `backstage-document-runbook` | Write an operational runbook | Built-in |
| `backstage-document-review` | Review technical writing | Built-in |
| `backstage-document-sync` | Check documentation drift | `addy` |
| `backstage-document-audit` | Audit a documentation set | Built-in |
| `backstage-document-export` | Export canonical Markdown | `pandoc` |
| `backstage-diagram` | Render a technical diagram | `mermaid` |
| `backstage-adr` | Record an architecture decision | `egm` |

### Performance & Benchmarking (8)

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-performance` | Route a performance investigation | `hyperfine` |
| `backstage-benchmark` | Measure command runtime | `hyperfine` |
| `backstage-load-test` | Measure an isolated HTTP service | `oha` |
| `backstage-web-quality` | Assess browser performance | `web-quality` |
| `backstage-dotnet-performance` | Profile .NET workloads | `dotnet-performance` |
| `backstage-bun-benchmark` | Measure Bun workloads | `bun-benchmark` |
| `backstage-sql-performance` | Diagnose SQL Server performance | `mssql-performance` |
| `backstage-performance-regression` | Evaluate a performance regression | `hyperfine` |

### Security & Operations (4)

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-security` | Review defensive controls | `security-audit` |
| `backstage-observability` | Improve operational diagnostics | `addy` |
| `backstage-devops` | Inspect delivery infrastructure | `addy` |
| `backstage-release` | Prepare a release | `superpowers` |

### Privacy (7)

Privacy workflows require `critical` approval bound to the reviewed scope and commit.

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-privacy` | Review personal-data handling | `privacy-compliance` |
| `backstage-privacy-map` | Map personal data and processors | `privacy-compliance` |
| `backstage-privacy-impact` | Assess privacy impact | `jpeetz-skills` |
| `backstage-privacy-rights` | Verify data subject rights | `jpeetz-skills` |
| `backstage-privacy-retention` | Enforce retention and deletion | `privacy-compliance` |
| `backstage-privacy-consent` | Audit consent and tracking | `site-risk-check` |
| `backstage-privacy-notice` | Reconcile privacy notices with code | `compliance-auditor` |

### Compliance (8)

Compliance workflows require `critical` approval and report gaps and evidence toward controls, never compliance.

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-compliance` | Route a compliance review | `privacy-compliance` |
| `backstage-compliance-audit` | Map evidence to control frameworks | `jpeetz-skills` |
| `backstage-compliance-health` | Protect health information | `jpeetz-skills` |
| `backstage-compliance-payments` | Reduce payment card scope | `jpeetz-skills` |
| `backstage-compliance-children` | Protect children's data | Built-in |
| `backstage-compliance-licenses` | Audit open-source licenses | `jpeetz-skills` |
| `backstage-compliance-ai` | Govern an AI feature | `jpeetz-skills` |
| `backstage-compliance-breach` | Prepare breach response | `privacy-compliance` |

### Hygiene (12)

Hygiene workflows run the native `backstage hygiene` checks read-only and confirm findings against pinned upstream analyzers. Deletions run only in `backstage-hygiene-cleanup`, which requires `critical` approval of a reviewed plan digest. See [Codebase Hygiene](hygiene.md).

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-hygiene` | Route a codebase hygiene review | `fallow` |
| `backstage-hygiene-dead-code` | Find unused files, exports, and members | `knip` |
| `backstage-hygiene-dependencies` | Audit unused, unlisted, and misplaced dependencies | `rusticstack-skills` |
| `backstage-hygiene-duplication` | Measure and consolidate duplicated code | `jscpd` |
| `backstage-hygiene-schema` | Lint migrations and schema changes | `atlas` |
| `backstage-hygiene-dotnet` | Find unused .NET code and packages | `dotnet-unused` |
| `backstage-hygiene-python` | Find dead Python code and dependency drift | `vulture` |
| `backstage-hygiene-go` | Find dead Go code | `staticcheck` |
| `backstage-hygiene-rust` | Find dead Rust code and dependency drift | `cargo-machete` |
| `backstage-hygiene-jvm` | Find dead Java and Kotlin code | Built-in |
| `backstage-hygiene-debt` | Triage leftover debt and test hygiene | `dead-code-cleanup` |
| `backstage-hygiene-cleanup` | Remove verified dead code in reviewed batches | `codebase-hygiene-skills` |

### Spec-Driven Development (16)

Spec workflows run the native `backstage spec` checks and read Backstage (`specs/`), OpenSpec (`openspec/`), and Spec Kit (`.specify/`, `specs/NNN-feature`) layouts in place. Merging into the specs of record runs only in `backstage-spec-archive`, which requires `architecture` approval of the previewed digest. See [Spec-Driven Development](spec-driven.md).

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-spec` | Route spec-driven work | `openspec` |
| `backstage-spec-interview` | Interview the owner to a shared understanding | `interview-me` |
| `backstage-spec-brainstorm` | Compare approaches before committing to a design | `superpowers` |
| `backstage-spec-constitution` | Establish project principles and gates | `spec-kit` |
| `backstage-spec-glossary` | Maintain the project's ubiquitous language | `mattpocock-skills` |
| `backstage-spec-prd` | Write a product brief and requirements | `bmad-method` |
| `backstage-spec-propose` | Propose a change with spec deltas | `openspec` |
| `backstage-spec-clarify` | Resolve ambiguity and clarification markers | `spec-kit` |
| `backstage-spec-design` | Write the technical design for a spec change | `spec-kit` |
| `backstage-spec-tasks` | Break a spec into ordered, verifiable tasks | `mattpocock-skills` |
| `backstage-spec-analyze` | Check cross-artifact consistency and readiness | `spec-kit` |
| `backstage-spec-implement` | Implement spec tasks test-first | `superpowers` |
| `backstage-spec-verify` | Verify an implementation against its spec | `openspec` |
| `backstage-spec-correct-course` | Re-plan after a mid-flight scope change | `bmad-method` |
| `backstage-spec-baseline` | Capture existing behavior as baseline specs | `openspec` |
| `backstage-spec-archive` | Merge accepted deltas into the specs of record | `openspec` |

### README (10)

README workflows run the native `backstage readme` engine: evidence-backed project facts, an offline audit of structure, accuracy against manifests, shields.io badges and tech-stack icons, media, links, and prose, drafting that never overwrites, and digest-approved sync of `<!-- backstage:readme:<name> -->` blocks. No registry source backs this family. See [README Engineering](readme-engineering.md).

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-readme` | Route README work | Built-in |
| `backstage-readme-create` | Draft a README from verified facts | Built-in |
| `backstage-readme-audit` | Audit a README | Built-in |
| `backstage-readme-modernize` | Modernize a stale README | Built-in |
| `backstage-readme-badges` | Build and maintain README badges | Built-in |
| `backstage-readme-visuals` | Add README visuals | Built-in |
| `backstage-readme-sync` | Keep a README in sync | Built-in |
| `backstage-readme-monorepo` | Structure monorepo READMEs | Built-in |
| `backstage-readme-community` | Add community health files | Built-in |
| `backstage-readme-profile` | Write a profile README | Built-in |

### Game (1)

Godot-first game development under the shared lifecycle: game design document, provider selection, playable vertical slice approved in a design task, engine measurements, headless tests, and export validation. Providers (Godot, Jolt, Terrain3D, Voxel Tools, Effekseer, EffekseerForGodot4) are pinned references installed by the operator. See [Orchestration](orchestration.md#engines).

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-game` | Build a Godot game feature from design document to verified export | `godot` |

### Creative Media (1)

Code-driven motion graphics, explainers and trailers with a storyboard approved in a design task, an independent creative review, a draft render, and a final render with playback, synchronization and license checks. Lemo Opuscar is Claude-first; other clients are labeled as untested for style fidelity.

| Skill ID | Procedure | Pinned Upstream Reference |
| --- | --- | --- |
| `backstage-creative-media` | Produce a reviewed, license-checked creative render | `lemo-opuscar` |

---

## Detection & Guidance Profiles (51)

Backstage auto-detects profiles during `backstage scan` and composes them with explicit `profiles` / `disableProfiles` settings in `backstage.yaml`.

| Category | Profiles |
| --- | --- |
| **Workflow & Core** | `core`, `engineering`, `search`, `architecture`, `security`, `docs`, `performance`, `design`, `frontend`, `browser`, `infrastructure` |
| **UI Frameworks** | `react`, `nextjs`, `tanstack-start`, `angular`, `vue`, `nuxt`, `solid`, `solidstart`, `svelte`, `sveltekit`, `preact`, `astro`, `remix`, `html` |
| **Testing** | `playwright`, `vitest`, `jest` |
| **Runtimes & Languages** | `typescript`, `node`, `bun`, `rust`, `python`, `go`, `java` |
| **.NET & Data** | `dotnet`, `aspnet`, `blazor`, `mudblazor`, `ef-core`, `sql-server`, `azure` |
| **Compliance & Accessibility (opt-in)** | `privacy`, `compliance`, `accessibility` |
| **Hygiene & Migrations** | `hygiene` (opt-in), `migrations` (detected from `atlas.hcl`, `atlas.sum`, `flyway.conf`, `flyway.toml`) |
| **Game** | `godot` (detected from `project.godot` or `*.gd`; game plugins stay on demand and never load for web or API projects) |
| **Spec-Driven Development** | `spec` (detected from any spec layout, or opt-in), `openspec` (detected from `openspec/`), `spec-kit` (detected from `.specify/` or `specs/NNN-feature/spec.md`) |

Inspect any profile's mapped dependencies with `backstage profiles inspect <name>` or see what applies to your repository with `backstage profiles detect`.
