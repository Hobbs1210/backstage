<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="skills.md">Skills &amp; Presets</a> · <a href="brand.md">Brand Identity</a></p>

# Workflow Walkthroughs

Backstage structures daily engineering work around tracked local tasks (`.backstage/tasks/`), concrete artifact digests, and verifiable evidence.

```mermaid
stateDiagram-v2
  [*] --> planned: workflows start
  planned --> approved: workflows approve (human at the terminal)
  planned --> complete: workflows complete --evidence FILE
  approved --> complete: workflows complete --evidence FILE
  planned --> cancelled: workflows cancel
  approved --> cancelled: workflows cancel
```

---

## Feature, Fix, Refactor & Architecture

Run `backstage workflows inspect feature` (or `fix`, `refactor`, `architecture`) to inspect a portable procedure, then start a task with an observable acceptance criterion:

```sh
backstage workflows start feature --scope 'CSV parser' --criteria 'Quoted cells round-trip'
backstage tasks list --stage planned
backstage tasks show @latest
backstage tasks note @latest "Verified RFC-4180 escaped quotes"
backstage search parseCsv --path src
backstage workflows status TASK_ID_OR_PREFIX
backstage workflows resume @latest
backstage workflows complete @latest --evidence docs/parser-check.md
backstage adr new "Adopt streaming CSV parser" --task @latest --apply
```

- **Task identifiers**: Task commands accept full UUIDs, unique short prefixes (4+ characters), or `@latest`.
- **Completion evidence**: Supply a real, non-empty project-relative evidence file; `complete` records its SHA-256 digest (`evidenceHashes`) and the status of `.backstage/quality/report.json` only when that report is newer than the task (or its approval), is a full run covering the task workspace, and ran against the same tree; otherwise the recorded status is `stale`, `partial`, or `unrecorded`.
- **Approvals**: design, architecture, and critical tasks are approved by a human typing a one-time phrase at the controlling terminal (see [Human Approval](cli.md#human-approval)); AI clients, CI, `--non-interactive`, and piped stdin cannot approve them. Architecture approvals bind to the reviewed plan (scope and criteria), so they come before implementation. Critical approvals bind to `HEAD` and the working tree, so they come after the work is done; anything but the evidence file changing before `complete` needs re-approval, and a passing full `quality run` must follow the approval.
- **Signed approvals (optional)**: with `approvals.signing: ssh` in `backstage.yaml`, `workflows approve` also signs the approval with the owner's SSH key (ideally a FIDO key that needs a touch) into the committed `.backstage-approvals/<id>.json`. `workflows complete` refuses a gated task unless that signature verifies against the committed `allowed_signers` file and matches the task. CI runs `backstage workflows verify-approvals` so an agent cannot complete gated work without the owner's key. Protect the approvals directory, `backstage.yaml`, and `.github/` with CODEOWNERS. See [Signed Approvals](cli.md#signed-approvals) for the threat model and setup.
- **Strict arguments**: quote multi-word values (`--scope 'CSV parser'`); extra words, unknown `--stage` values, and flags a command does not use are errors.
- **Workflow routing**:
  - *Fixes*: capture the failing input and add a regression test.
  - *Refactors*: map consumers (`impact` / `trace`) and compare behavior before and after.
  - *Consequential architecture*: scaffold a numbered ADR under `docs/adr/NNNN-*.md` with `backstage adr new`, inspect the EGM plan, record independent review status, and obtain scope approval. Superpowers owns implementation guidance when installed, while first-party Backstage skills route work to the relevant integration.

---

## Design Review

Start a design task and generate a standalone offline HTML review portal (`form`, `dashboard`, `component`, or `landing` template):

```sh
backstage workflows start design --scope 'Request form' --criteria 'Keyboard submission and clear errors'
backstage preview create --task @latest --title 'Request form' --template form --apply
backstage preview serve --task @latest
backstage workflows status @latest
backstage workflows approve @latest --approve DIGEST
```

- Omit `--apply` on `preview create` to inspect the target path without writing.
- `preview serve` binds strictly to loopback `127.0.0.1` with live reload on file changes (or open `index.html` directly).
- Approvals bind to the exact SHA-256 digest of the task scope and preview files — any change to the preview invalidates the prior approval until a human re-approves it at the terminal.
- The bundled preview is synthetic with no production baseline; AI hosts must honor the recorded decision before editing application UI.

---

## Documentation

```sh
backstage docs index
backstage docs search 'rollback' --limit 20
backstage docs validate
backstage docs audit
backstage docs export README.md --format html
```

- **Offline link & anchor validation**: `docs validate` skips inline code spans and fenced blocks, validates balanced-parenthesis and reference-style links, checks `#heading` anchors, and resolves `.md`/`.mdx` paths case-insensitively without network access.
- **Audit**: `docs audit` additionally runs any locally available `cspell`, `markdownlint-cli2`, and offline `lychee` tools.
- **Export**: `docs export` uses a temporary directory, Pandoc sandboxing, and a restricted Markdown reader. The DOCX writer receives a resource-free document tree while preserving image descriptions. Missing PDF engines or Mermaid browsers return redacted diagnostics. Generated artifacts are written under `.backstage/docs/`.

---

## Quality, Security, Hooks & CI

### Multi-Ecosystem Quality Gates

`backstage quality plan` discovers checks across JS/TS packages (root and workspace boundaries), `.NET`, Rust, Go, Python, and custom `gates` in `backstage.yaml`.

```sh
backstage quality plan --workspace packages/app
backstage quality plan --changed
backstage quality run --approve DIGEST
backstage quality report --history
```

Every run executes the read-only `local-links` and `secrets` gates, saves redacted failure logs under `.backstage/quality/logs/<id>.log`, and appends a trend record to `.backstage/quality/history.jsonl` for pass-rate and flaky-gate reporting. The report records its workspace, whether it was `--changed`, and the `HEAD` and changed-file content it ran against, which task completion checks. An unknown `--workspace` is an error, `--changed` on a clean tree plans no project gates, and the approval digest covers repo-local scripts the gates run (`scripts/test.sh` named in a package.json script, `./ci.sh` in a custom gate). A gate that exceeds its timeout is stopped with its process tree and reported as `timed out after N ms`.

### Secret Scanning

```sh
backstage security scan
backstage security scan --workspace packages/app
```

Scans eligible files, credential-named files (`.env*`, `*.key`, `id_rsa*`, `credentials*` …), and every Git-tracked file (including tracked files a later `.gitignore` rule hides) for private keys, cloud/GitHub/Slack/Stripe/API tokens, and URL credentials, with redacted previews. A credential file that is tracked or not ignored is itself a `secret-filename` finding; templates such as `.env.example` are exempt.

### Git Hooks & GitHub Actions CI

- **Git hooks**: `backstage hooks init` (and `--apply --approve DIGEST`) wires bounded `pre-commit` / `pre-push` checks into the hooks directory Git actually runs (`core.hooksPath` and linked worktrees are honoured; a hooks path outside the repository gets advisory snippets instead), deferring with advisory snippets if `.husky`, `lefthook.yml`, or `.pre-commit-config.yaml` is present. The hooks run `backstage` from PATH or `./node_modules/.bin` and fail the commit or push with an error when the CLI is missing, rather than skipping checks.
- **CI scaffolding**: `backstage ci init [--ref COMMIT_SHA]` (preview) and `--apply` generate `.github/workflows/backstage-verify.yml` with SHA-pinned actions and Backstage pinned to a commit, running `validate`, `docs validate`, and `quality plan`. Without a resolvable commit the file carries a `REPLACE_WITH_BACKSTAGE_COMMIT_SHA` placeholder and a step that fails until it is replaced. With `readme.gate: true` it also runs `readme scan`, and with `approvals.signing: ssh` it also runs `workflows verify-approvals`.
- **Agent hooks**: `backstage hooks agent-init --mode enrich|nudge|consult-unlock|deny` merges Claude Code hooks into `.claude/settings.json` without touching user hooks, and `backstage hooks agent-rollback` restores the previous file. See [Agent Hooks](cli.md#agent-hooks).

---

## Compliance, Privacy & Accessibility

Confirm scope first, then gather evidence. Frameworks listed in `compliance.frameworks` are authoritative; scans only suggest additions.

```sh
backstage compliance inventory                       # data map, processors, suggested frameworks
backstage compliance frameworks                      # 23-framework fact base
backstage workflows start privacy --scope 'Signup flow' --criteria 'No personal data in logs; consent before tracking'
backstage compliance scan --framework gdpr,eprivacy --changed   # uncommitted files only
backstage accessibility scan --changed
backstage compliance evidence --framework gdpr,eprivacy,wcag22
backstage workflows status @latest
backstage workflows approve @latest                  # typed by a human in their own terminal
backstage quality run --approve DIGEST               # passing full run after the approval
backstage workflows complete @latest --evidence .backstage/compliance/evidence-<timestamp>.md
```

- **Critical by design**: privacy and compliance workflows (and `accessibility-conformance`) declare `mode: critical`, so completion requires a human approval bound to the scope, criteria, `HEAD`, and working tree, plus a passing full quality run recorded after that approval against the same tree.
- **Control matrix**: with frameworks confirmed, each control reads `gap` (automated finding), `evidence-toward` (supporting signal still needing review), or `needs-evidence` (manual verification). Nothing reads as compliant.
- **Accessibility coverage**: every WCAG criterion in the baseline appears as `findings`, `no-automated-findings`, or `manual-only`, with the manual test it still needs (`backstage accessibility criteria`).
- **Gates**: set `compliance.gate: true` to add `privacy` and `accessibility` gates to `backstage quality run`; tune the threshold with `compliance.failOn` and record accepted legacy findings as reasoned, expiring `compliance.suppressions`.
- **Independent review**: with `subagents: true`, sync emits read-only `backstage-privacy-reviewer` and `backstage-accessibility-reviewer` sub-agents. Record independent review only when one actually ran.

See [Compliance, Privacy & Accessibility](compliance.md) for every rule, framework, and limitation.

---

## Codebase Hygiene and Reviewed Cleanup

```sh
backstage hygiene scan --check dead-code,dependencies,duplicates,migrations,debt
backstage hygiene plan
backstage workflows start hygiene-cleanup --scope "hygiene plan <digest>: batch 3" --criteria "Files removed; build and tests green; re-scan clean"
backstage hygiene evidence
backstage workflows approve @latest                  # human, after the removals are in the tree
backstage quality run --approve DIGEST               # must pass after the approval
backstage workflows complete @latest --evidence .backstage/hygiene/evidence-<timestamp>.md
```

- **Review is read-only**: `scan`, `plan`, `rules`, and `tools` never write; confirm candidates in source and, where installed, with the pinned upstream analyzer (`backstage hygiene tools`).
- **Deletion is critical**: `backstage-hygiene-cleanup` declares `mode: critical`, and the task scope records the plan digest, so approval binds to exactly the reviewed candidates, `HEAD`, and working tree, and completion needs a passing quality run after approval. Revealed orphans need a new plan.
- **Order matters**: fix unresolved imports and focused tests first, then remove files, re-scan, then exports and members, then dependencies through the package manager with a clean install.
- **Gates**: set `hygiene.gate: true` to add a `hygiene` gate to `backstage quality run`; tune with `hygiene.failOn` and record accepted findings as reasoned, expiring `hygiene.suppressions`.
- **Independent review**: with `subagents: true`, sync emits the read-only `backstage-hygiene-reviewer` sub-agent. Record independent review only when one actually ran.

See [Codebase Hygiene](hygiene.md) for every rule, format, and limitation.

---

## Spec-Driven Changes

```sh
backstage spec status                                   # layout, specs of record, active changes, next step
backstage workflows start spec --scope "spec change add-csv-export" --criteria "CSV export scenarios pass"
backstage spec new add-csv-export --capability reports --apply
backstage spec validate add-csv-export && backstage spec analyze add-csv-export
backstage workflows start spec-implement --scope "spec change add-csv-export" --criteria "All tasks checked; every scenario has a passing test"
backstage spec status add-csv-export                    # next open task while implementing
backstage spec archive add-csv-export                   # preview merge + digest
backstage workflows start spec-archive --scope "spec change add-csv-export archive <digest>" --criteria "Specs of record updated; validate clean"
backstage spec archive add-csv-export --apply --approve DIGEST
backstage spec evidence
backstage workflows approve @latest                  # human, at the terminal
backstage workflows complete @latest --evidence .backstage/spec/evidence-<timestamp>.md
```

- **Agree before building**: `backstage-spec` sizes the work. Ambiguous requests start with `backstage-spec-interview` (one question at a time, with a coverage map and a Decisions Log); options get compared in `backstage-spec-brainstorm` before any design is approved.
- **Readiness is checked, not assumed**: `validate` covers structure and `analyze` covers consistency and coverage. `backstage-spec-analyze` adds a six-pass review and a verdict, and with `subagents: true` the read-only `backstage-spec-reviewer` gives an independent, adversarial read. Record independent review only when one actually ran.
- **Test-first implementation**: `backstage-spec-implement` checks off one task at a time with evidence, and `backstage-spec-correct-course` handles surprises without silently rewriting completed work.
- **Merging is reviewed**: `spec-archive` declares `mode: architecture`, and the archive digest covers every merged spec and moved file, so approval binds to exactly the reviewed merge.
- **Gates**: set `spec.gate: true` to add a `spec` gate to `backstage quality run`.

See [Spec-Driven Development](spec-driven.md) for layouts, rules, and limits.

---

## README Drafting, Audits, and Sync

```sh
backstage readme scan                                   # score, grade, elements, findings for every README
backstage readme facts                                  # commands, versions, license, and badge evidence
backstage readme new --template standard                # preview a draft (never overwrites)
backstage readme new --apply
backstage readme badges --style flat-square             # evidence-backed badges with confidence
backstage readme icons                                  # validated tech-stack icon row
backstage readme sync                                   # preview managed-block refresh + digest
backstage readme sync --apply --approve DIGEST
backstage readme evidence
```

- **Evidence or nothing**: commands come from manifest scripts, Makefile and justfile targets, and the lockfile's package manager; versions from engines and toolchain files; the license from the LICENSE file and manifest. What only a person knows is left as a comment the audit keeps reporting.
- **Drift is caught where it starts**: `backstage readme scan --changed` rechecks a README when its manifests, LICENSE, or workflows change, and `backstage-review` runs it on diffs that touch them.
- **Generated regions are fenced**: `<!-- backstage:readme:<name> -->` blocks are the only text `sync` rewrites, and only with the previewed digest.
- **Gates**: set `readme.gate: true` to add a `readme` gate to `backstage quality run` and a README step to `backstage ci init`.

See [README Engineering](readme-engineering.md) for rules, badges, icons, and limits.

---

## Performance & Load Testing

Enable the `performance` profile to select relevant benchmarking tools:

```sh
backstage performance plan
backstage benchmark list
backstage performance baseline
backstage performance compare
backstage performance report
```

- **Command benchmarks**: The built-in `synthetic-startup` scenario runs a deterministic Bun startup fixture (2 warmups, 8 timed runs, verified result). Custom `benchmarks` declared in `backstage.yaml` require `--approve DIGEST`. Noisy comparisons report as inconclusive rather than forcing a pass/fail.
- **Loopback HTTP load tests**: `backstage load-test run [--scenario NAME]` executes the private loopback fixture (20 requests, concurrency 2, 10 req/s) or a loopback-only scenario declared under `loadTests` in `backstage.yaml` (`--approve DIGEST`). Remote URLs are rejected, redirects are disabled, and timeouts are enforced. Inspect distributions and status counts with `backstage load-test report`.
- **Specialized guidance**: Inspect `dotnet-performance` (Release builds, GC/CPU evidence), `bun-benchmark`, `sql-performance` (offline redacted plans and IO/time), and `web-quality` (separating lab from field data). See [`templates/performance-report.md`](../templates/performance-report.md).

