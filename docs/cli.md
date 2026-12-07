<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="operations.md">Setup &amp; Operations</a> · <a href="skills.md">Skills &amp; Presets</a> · <a href="integrations.md">Integrations</a></p>

# CLI & Local MCP Reference

Every Backstage command that mutates the working tree defaults to a read-only plan unless `--apply` is explicitly supplied. High-impact or destructive operations additionally require `--approve DIGEST` matching the reviewed plan.

---

## Global Conventions

### Short & Global Flags

| Flag | Short | Purpose |
| --- | --- | --- |
| `--project <dir>` | `-p` | Target repository or package directory (defaults to current working directory) |
| `--agent <list>` | `-a` | Target AI client(s): `auto` or comma-separated `codex,claude,antigravity,copilot,copilot-cli,cursor,windsurf,opencode,gemini,zed,cline,continue,kiro,kilocode,aider,kimi` |
| `--json` | `-j` | Emit compact machine-readable JSON instead of human-readable tables |
| `--format <fmt>` | — | Structured output wire format: `json` (default) or `bcx` (lossless `BCX1` tab-delimited compact exchange format) |
| `--dry-run` | `-n` | Explicitly preview a plan without mutating files (default behavior when `--apply` is omitted) |
| `--apply` | — | Execute a reviewed write transaction |
| `--approve <digest>` | — | Confirm an operation bound to its exact SHA-256 scope digest |
| `--non-interactive` | — | Disable terminal prompts; applying a reviewed plan then requires `--approve DIGEST`. Approving a design, architecture, or critical task is never non-interactive (see [Human Approval](#human-approval)) |
| `--verbose` | `-v` | Include additional diagnostics where supported |
| `--help` | `-h` | Show global or per-command help (`backstage <command> --help`) |
| `--version` | `-V` | Print Backstage CLI version |

Terminal output respects `NO_COLOR` and provides typo suggestions for mistyped commands.

Arguments are strict for `workflows`, `tasks`, `quality`, `security`, `hooks`, `hook-dispatch`, `adr`, `memory`, `notebook`, and `ci`: an unexpected positional argument (for example an unquoted `--scope harden auth`), an unknown enum value (`--stage`, `--mode`, `--kind`), an unknown `--workspace`, or a flag the command does not use (`security scan --changed`) exits `2` with an error instead of being ignored.

### Human Approval

`backstage workflows approve` for **design, architecture, and critical** tasks records a human decision, so it cannot be satisfied by piping input or passing `--approve` alone:

- It reads from the controlling terminal (`/dev/tty`, or `CONIN$` on Windows), never stdin, and asks the reviewer to type `approve <first 8 digest characters> <one-time code>`. The code is random per prompt and is written only to that terminal.
- It is refused with `--non-interactive`, `--json`, `--dry-run` (which only previews), or when no controlling terminal exists.
- It is refused when the environment shows an AI client or CI runner: `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` (Claude Code), `CODEX_SANDBOX*`, `CODEX_THREAD_ID` (Codex CLI), `CURSOR_AGENT` (Cursor), `GEMINI_CLI` (Gemini CLI), `OPENCODE` (opencode), `WINDSURF_CASCADE_TERMINAL`, `COPILOT_AGENT*`, `CI`, and `GITHUB_ACTIONS`. Variable names other than the Claude Code ones are best-effort and may not match every client version; a client that sets none of them is not detected.
- With `backstage hooks agent-init`, Claude Code's `PreToolUse` hook denies any `Bash` call that runs `backstage workflows approve` or `tasks approve`, in every hook mode.
- `--approve DIGEST`, when given, must equal the current review digest; it is checked before the prompt.

Residual limits: this raises the bar but is not a security boundary against an agent with unrestricted shell access. Such an agent can unset the marker variables, drive a pseudo-terminal reactively (for example `expect`, a Python `pty`, or `tmux send-keys` into the user's own session), call the library API (`task(..., { interactive: true })`) directly, or edit `.backstage/tasks/*.json`, which is local, unsigned state. Treat approvals as a record of review in a cooperative workflow, and keep agents in a sandbox or permission mode that prompts before arbitrary shell commands. When an agent must not be able to complete a gated task on its own, turn on [Signed Approvals](#signed-approvals).

What an approval covers depends on the mode. **Design** approvals bind to the preview files. **Architecture** approvals bind to the reviewed plan (task scope, criteria, and workspace) and record the `HEAD` at approval; implementation, or a `spec archive --apply` whose digest is in the scope, happens after approval. **Critical** approvals review finished work: they bind to `HEAD` and the content of every changed, staged, or untracked file at approval time (outside Git, to every eligible file), and `workflows complete` refuses when either moved (re-approve after reviewing); the evidence file itself is exempt. Critical tasks also need a passing `backstage quality run` recorded **after** the approval, against the approved tree, that is not `--changed` and covers the task workspace (`workflows start --workspace DIR`). Quick and standard tasks need no approval; `workflows approve` on them is an error.

### Signed Approvals

**Threat model.** The terminal prompt is a cooperative control. An agent with shell access can drive a pseudo-terminal, call the library, or edit `.backstage/tasks/*.json`. No check that runs only on the developer's machine can stop it, because the agent can also edit whatever that check reads, including `backstage.yaml` and the allowed-signers file. With signing on, the boundary has two parts:

1. **A signature only the owner can produce.** Each approval is signed with the owner's SSH key. Use a FIDO key (`sk-ssh-ed25519`) that needs a touch, or a passphrase-protected key that is never loaded into an `ssh-agent` the agent's shell can reach. A key the agent can use without the owner is no boundary.
2. **Verification by a party the agent cannot change.** CI runs `backstage workflows verify-approvals` against an allowed-signers file committed to the repository. CODEOWNERS and branch protection require the owner's review for that file, for `backstage.yaml`, and for `.github/workflows/`.

**Configuration** (`backstage.yaml`, schema-validated):

```yaml
approvals:
  signing: ssh                                      # off (default) | ssh
  allowedSigners: .backstage-approvals/allowed_signers   # repo-relative, committed
  directory: .backstage-approvals                   # repo-relative, committed (never under .backstage/)
  key: ~/.ssh/id_ed25519_sk                         # optional: private key, or public key whose private half is in ssh-agent
  principal: owner@example.com                      # optional: defaults to git config user.email
```

Without `key`, Backstage uses Git's SSH signing key (`gpg.format=ssh` and `user.signingkey`, including the `key::` literal form). For a shared repository, leave `key` and `principal` out of `backstage.yaml` and let each approver set them in their own Git config (`user.signingkey`, `user.email`). A repository `approvals` block replaces the whole `approvals` block from personal preferences.

**Behavior with `signing: ssh`:**

- `workflows approve` runs the usual terminal confirmation, then signs a canonical payload with `ssh-keygen -Y sign -n backstage-approval`. The payload is JSON with sorted keys: `version`, `taskId`, `mode`, `workflow`, `scope`, `criteria`, `workspace`, `reviewDigest`, `artifactDigest` (approved tree for critical, preview hash for design, `null` for architecture), `approvedHead`, and `approvedAt`. ssh-keygen keeps the terminal, so it can ask for a passphrase or PIN and show the touch prompt. It is stopped after 120 seconds. The new signature is checked against the allowed-signers file before anything is recorded. The result is written to `<directory>/<taskId>.json` as `{payload, signature, principal}`.
- `workflows complete` refuses a gated task when that file is missing, malformed, signed for another task, signed by a key or principal that is not in the allowed-signers file, or does not match the task record (scope, criteria, mode, workspace, approval digest and time, or the approved tree). The existing checks still apply. The approvals directory is not part of the reviewed tree, so writing the file does not invalidate a critical approval.
- `backstage workflows verify-approvals [--task ID]` checks every `*.json` file in the approvals directory, or just one task's file. Each must be well formed and must verify for its principal with `ssh-keygen -Y verify -n backstage-approval`. When the task exists locally, the payload must also match the task record. When it does not (in CI, or in another clone), the command checks the signature, the payload shape, and the principal. It exits `1` if any file fails.
- `backstage ci init` adds a `workflows verify-approvals` step to the generated workflow.
- Without `ssh-keygen` (OpenSSH 8.2 or newer) on `PATH`, approve, complete, and verify-approvals stop with an error. Backstage never falls back to an unsigned approval. Signing never reads or prints key material; keys are passed to `ssh-keygen` by path.

**Setup:**

1. Create a FIDO key that needs a touch: `ssh-keygen -t ed25519-sk -O verify-required -C "owner@example.com"`. Or choose an existing passphrase-protected key that you do not cache in an agent-reachable `ssh-agent`.
2. Add a line to `.backstage-approvals/allowed_signers` for each approver: `owner@example.com namespaces="backstage-approval" sk-ssh-ed25519@openssh.com AAAA...` (the public key from the `.pub` file).
3. Set `approvals.signing: ssh` and run `backstage ci init --apply`. An existing workflow file that differs is never overwritten, so reconcile it by hand.
4. Protect the files in `CODEOWNERS`, for example `/.backstage-approvals/ @owner`, `/backstage.yaml @owner` and `/.github/ @owner`, and require code-owner review on the default branch.
5. Commit each approval file with the change it approves. For critical tasks, commit after `workflows complete`, because a commit moves `HEAD`.

**Residual limits.** Locally, the agent can turn signing off or edit the allowed-signers file. CI on a protected branch with code-owner review is what holds. CI checks that every committed approval is genuine. It cannot tell that a gated change *should* have one, because tasks live in the git-ignored `.backstage/`. Reviewers must expect an approval file for gated work. A pull request that changes `allowed_signers` is verified against its own copy of the file, so the code-owner review of that file is essential. A key held in an agent-reachable `ssh-agent`, or an unencrypted key file the agent can read, gives the agent the owner's signature.

### Exit Codes

| Code | Meaning |
| --- | --- |
| `0` | Success or clean dry-run plan |
| `1` | Failed check, gate, or verification |
| `2` | Invalid input, schema error, or unowned file conflict |
| `3` | Optional tool unavailable, skipped, or inconclusive comparison |

---

## Command Reference

### Setup, Configuration & Lifecycle

| Command | Summary |
| --- | --- |
| `backstage init [--interactive] [--agent auto\|CLIENT,...] [--preset NAME] [--profile P,...] [--apply]` | Initialize `backstage.yaml`, `backstage.lock`, and managed client instructions/skills; a dry run also lists `suggestedPresets` |
| `backstage scan [--workspace DIR] [--changed]` | Discover package boundaries, lockfile-resolved versions, scripts, detected profiles, file-name-only `heuristicProfiles`, repository `signals`, and `suggestedPresets` with confidence and the skills each adds ([Preset Suggestions](skills.md#preset-suggestions)) |
| `backstage status` | Report managed state, active config, and local task/index summary |
| `backstage validate` | Validate `backstage.yaml`, verify `backstage.lock` against `schemas/lock.schema.json`, and assert zero managed drift |
| `backstage sync [--scope project\|user] [--apply]` | Reconcile managed client files with `backstage.yaml` and `backstage.lock` (or preview/apply user-level MCP configs with `--scope user --apply --approve DIGEST`) |
| `backstage update [--apply]` | Show kit version delta and reconcile managed client files |
| `backstage configure [--agent ...] [--profile ...] [--preset NAME] [--apply]` | Update project-local settings in `backstage.yaml` (backs up previous YAML to `.backstage/config-backup/`) |
| `backstage config show\|diff\|validate` | Inspect resolved layered config, diff against defaults, or validate configured skill/profile/dependency IDs |
| `backstage doctor [--fix] [--bundle] [--verbose] [--apply]` | Probe runtimes (`bun`, `git`, `node`, `npm`), clients, optional tools, `.gitignore`, and export redacted diagnostics |
| `backstage rollback [--apply --approve DIGEST]` | Preview or revert the most recent managed transaction |
| `backstage uninstall [--apply --approve DIGEST]` | Preview or remove Backstage-owned files and managed sections (preserves `backstage.yaml` and unrelated edits) |
| `backstage recover [--apply]` | Inspect or recover an interrupted write-ahead journal transaction, and roll back an interrupted `spec archive` |
| `backstage completions bash\|zsh\|fish\|pwsh` | Print shell tab-completion script for Bash, Zsh, Fish, or PowerShell |

### Skills, Profiles, Registry & Plugins

| Command | Summary |
| --- | --- |
| `backstage skills list\|presets\|inspect <name>` | Browse all 123 built-in skills (including `backstage-cli`), inspect a skill, or view the 14 curated presets |
| `backstage skills enable <name>\|--preset <preset> [--apply]` | Enable individual skills or a preset in `backstage.yaml` |
| `backstage skills disable <name> [--apply]` | Disable a skill in `backstage.yaml` |
| `backstage skills update [--apply]` | Reconcile enabled skills after a Backstage update |
| `backstage profiles list\|detect\|inspect <name>` | Inspect all 51 profiles or show profiles auto-detected for the repository |
| `backstage profiles enable\|disable <name> [--apply]` | Explicitly enable or suppress a profile in `backstage.yaml` |
| `backstage registry list\|inspect <id>\|check-updates [id]` | Inspect the 68 SHA-pinned upstream sources or opt into checking upstream updates |
| `backstage plugins list` | List plugin-capable pinned entries (including `egm`, `superpowers`, `dotnet`, `vercel`, `astryx`, `mattpocock-skills`, and `interview-me`) |
| `backstage plugins plan\|install <id> --agent CLIENT [--apply --approve DIGEST]` | Inspect native host marketplace plans or install supported plugins (e.g., Codex EGM) |
| `backstage install [id] [--apply --approve DIGEST]` | Install isolated npm tool recipes (`skills`, `cspell`, `markdownlint`, `playwright-cli`, `mermaid`) with integrity locks |
| `backstage dependencies stage <id> --skill NAME --from CHECKOUT [--apply --approve DIGEST]` | Stage a portable upstream skill from a local checkout verified at its exact pinned SHA |

### Workflows, Tasks, Previews & ADRs

| Command | Summary |
| --- | --- |
| `backstage workflows list\|inspect <name>` | List all 121 workflow procedures or read a specific workflow |
| `backstage workflows start <name> --scope TEXT --criteria TEXT [--mode MODE] [--workspace DIR]` | Create a tracked task under `.backstage/tasks/` (quote multi-word values) |
| `backstage workflows status\|show\|resume <id\|@latest>` | Check digest/status, inspect details, or resume a task (accepts full UUID, 4+ char prefix, or `@latest`) |
| `backstage workflows note <id\|@latest> <text>` | Append a timestamped note to a task |
| `backstage workflows approve <id\|@latest> [--approve DIGEST]` | Record a human approval typed at the controlling terminal, bound to the preview (design) or HEAD and working tree (architecture, critical); see [Human Approval](#human-approval). With `approvals.signing: ssh` it also writes an SSH-signed approval file ([Signed Approvals](#signed-approvals)) |
| `backstage workflows complete <id\|@latest> --evidence PATH` | Complete a task, recording the evidence SHA-256 and the quality status (`pass`, `fail`, `skipped`, or `stale`/`partial`/`unrecorded` when the latest report predates the task or approval, ran on another tree, or does not cover the task); refuses if an approval no longer matches HEAD or the tree, and critical tasks need a passing report recorded after approval |
| `backstage workflows cancel <id\|@latest>` | Cancel an active task |
| `backstage workflows verify-approvals [--task ID]` | Verify committed SSH-signed approvals against the allowed-signers file (exit `1` on any failure); see [Signed Approvals](#signed-approvals) |
| `backstage workflows list-tasks` | Alias for listing workflow tasks |
| `backstage tasks list [--stage planned\|approved\|complete\|cancelled]` | Filter and list local project tasks (an unknown stage is an error) |
| `backstage tasks show\|note <id\|@latest> [text]` | Inspect or annotate a task |
| `backstage preview create [--task ID\|@latest] [--title TITLE] [--template form\|dashboard\|component\|landing] [--apply]` | Generate a standalone, offline HTML/CSS/JS review portal |
| `backstage preview serve [--task ID\|@latest] [--port 0]` | Serve a preview on loopback `127.0.0.1` with live reload |
| `backstage adr list` | List Architecture Decision Records under `docs/adr/` |
| `backstage adr new "<title>" [--task ID\|@latest] [--apply]` | Scaffold a numbered ADR under `docs/adr/NNNN-*.md` (numbered under the writer lock). Backstage maintains only the list between `<!-- backstage:adr-index:begin -->` and `<!-- backstage:adr-index:end -->` in `docs/adr/README.md`; a README without markers is left untouched (`indexStatus: skipped`). Closed tasks are not annotated |

### Search, Indexing & Architecture Mapping

| Command | Summary |
| --- | --- |
| `backstage search <query> [--mode hybrid\|text\|regex\|structural\|semantic\|graph] [--path DIR] [--workspace DIR] [--limit 20] [--format json\|bcx]` | Search eligible project source (default-on hybrid SQLite FTS5 + semantic concept fusion + HITS centrality + feedback reranking, worktree overlay aware) |
| `backstage context <query> [--budget 2000] [--etag TAG] [--format json\|bcx]` | Assemble a graded-fidelity `smart_context` bundle (focus source, 1-hop signatures, blast radius, tests, contracts, ADRs, memories) |
| `backstage contracts [check] [--kind KIND] [--verify]` | Query extracted HTTP routes, env vars, GraphQL, gRPC, ORM tables, queues, WebSockets, webhooks, feature flags, config keys, and Kubernetes manifests, or run `contracts check` to detect provider/consumer & OpenAPI drift |
| `backstage index build\|refresh\|status\|doctor\|enrich [--engine native\|semantic\|graph]` | Build, incrementally refresh, diagnose, or operator-gated LSP-enrich (`index enrich`) local SQLite and external retrieval indexes |
| `backstage index watch [--engine ...] [--once] [--rounds N]` | Perform bounded refresh checks for local indexes |
| `backstage index prune\|clear [--all] [--apply --approve DIGEST]` | Prune retained snapshots or clear freshness state and materialized caches |
| `backstage trace <symbol>` | Provenance-tiered call tracing (`lsp`, `ast`, `heuristic`, `nameOnlyCandidates`) with barrel re-export resolution |
| `backstage impact <symbol>` | Composite blast-radius analysis with depth-3 transitive reach, `testTargets`, `untestedSymbols`, and linked ADRs |
| `backstage flow <from> <to>` | Trace CPG-lite intra- and inter-procedural dataflow and call paths between two symbols |
| `backstage taint [--path FILE]` | Detect source-to-sink taint paths across indexed source files |
| `backstage concurrency [--path FILE]` | Audit concurrency, synchronization, and unsafe call patterns |
| `backstage diagnostics [--path FILE]` | Collect operator-gated LSP compiler diagnostics and read-only quick-fix previews (`diagnostics servers` lists installed language servers) |
| `backstage simulate --file PATH --content TEXT \| --edits FILE` | Run read-only in-memory shadow edit simulation (broken callers, broken `implements`, contract breaks, layer violations, and deterministic approval digest) |
| `backstage review [--base REF]` | Run deterministic graph-grounded PR review (verdict, risk score, blast radius, contract drift, CODEOWNERS, missing co-change partners) |
| `backstage verify-change [--base REF] [--path FILE]` | Post-edit verification of callers, contracts, architecture rules, and targeted tests |
| `backstage feedback record --query Q --symbol ID [--vote 1\|-1] \| feedback list` | Record or inspect persistent hybrid search ranking feedback stored in `.backstage/store.sqlite` |
| `backstage daemon start\|status\|stop [--host 127.0.0.1] [--port 0] [--watch]` | Manage the strictly loopback-only local daemon (Streamable HTTP `/mcp`, `/v1/*` JSON/BCX REST, `/v1/events` SSE, and offline Graph Explorer UI at `/`) |
| `backstage map architecture` | Map package/module boundaries and discovered code communities |
| `backstage architecture check` | Evaluate declarative `architecture:` layer, fan-out, and caller-boundary rules from `backstage.yaml` |
| `backstage audit-config` | Live-validate `AGENTS.md`, `CLAUDE.md`, rules, and hook configs against disk, scripts, and symbols |
| `backstage savings` | Show conservative local token-savings accounting (Today / 7d / All-time + estimated USD) |
| `backstage memory list\|query\|store\|delete [--kind KIND]` | Manage durable local SQLite memories (`--kind` must be `decision`, `invariant`, `gotcha`, `architecture`, or `convention`) |
| `backstage notebook list\|write <slug> --title T --body B [--kind KIND] [--apply --approve DIGEST]` | List or plan-first write git-committed team notebook entries under `docs/notebook/`; the digest covers the note content (not its timestamp) and the file's prior content |
| `backstage hooks agent-init [--client claude\|opencode] [--mode enrich\|nudge\|consult-unlock\|deny] [--apply --approve DIGEST]` | Merge Claude Code lifecycle hooks into `.claude/settings.json` or install the fail-open OpenCode JS plugin bridge (`.opencode/plugins/backstage.js`), journaled under `.backstage/agent-hooks/` |
| `backstage hooks agent-rollback [--client claude\|opencode] [--apply --approve DIGEST]` | Restore `.claude/settings.json` or `.opencode/plugins/backstage.js` to its content before the last `agent-init` write (refuses if edited since) |
| `backstage hook-dispatch --event PreToolUse\|PostToolUse\|SessionStart\|Stop [--mode MODE]` | Handle a Claude Code hook payload from stdin (see [Agent Hooks](#agent-hooks)) |

### Docs, Quality, Security, CI & Performance

| Command | Summary |
| --- | --- |
| `backstage docs validate` | Offline verification of relative links, balanced parentheses, reference links, and `#heading` anchors |
| `backstage docs audit` | Run `docs validate` plus available local `cspell`, `markdownlint-cli2`, and offline `lychee` checks |
| `backstage docs index` | Build a local searchable index of canonical Markdown documents under `.backstage/docs/index.json` |
| `backstage docs search <query> [--limit 30]` | Search indexed Markdown documentation |
| `backstage docs export <file.md> [--format html\|docx\|pdf]` | Export canonical Markdown via sandboxed Pandoc into `.backstage/docs/` |
| `backstage docs diagram <file.mmd>` | Render local declarative Mermaid flowcharts to SVG via `mmdc` |
| `backstage quality plan\|run\|report [--workspace DIR] [--changed] [--history] [--approve DIGEST]` | Discover and execute multi-ecosystem quality gates with redacted logs and trend history. An unknown `--workspace` is an error; `--changed` on a clean tree plans no file-scoped gates and says so. The approval digest also covers repo-local files the gates run (path arguments such as `./ci.sh`, and files named in the package.json scripts invoked), not files those programs load in turn. Timed-out gates report `timed out after N ms` |
| `backstage security scan [--workspace DIR] [--limit 200]` | Read-only scan of eligible files plus credential-named files (`.env*`, keys, `id_rsa*`, `credentials*` …) and every Git-tracked file, including tracked files a later `.gitignore` rule hides. Reports private keys, cloud/API tokens, URL credentials, and `secret-filename` findings for credential files that are tracked or not ignored (`.env.example`/`.sample`/`.template` are exempt; certificates are judged by content). Previews are redacted |
| `backstage compliance frameworks\|inspect <id>` | List the 23-framework fact base or show one framework's controls, citations, sources, and review date |
| `backstage compliance scan [--framework IDS] [--workspace DIR] [--changed] [--limit 500]` | Read-only privacy, security-control, license, and secret evidence mapped to confirmed framework controls (exit `1` at or above `compliance.failOn`) |
| `backstage compliance inventory [--workspace DIR]` | Personal-data field inventory, processors and trackers, consent tooling, mobile permissions, locales, and license summary |
| `backstage compliance evidence [--framework IDS]` | Write a Markdown and JSON evidence pack (with accessibility when a WCAG framework is in scope) to `.backstage/compliance/` |
| `backstage accessibility scan [--standard wcag20\|wcag21\|wcag22] [--workspace DIR] [--changed]` | Read-only WCAG checks over HTML, JSX, Vue, Svelte, Angular, Razor, and CSS with a per-criterion coverage matrix |
| `backstage accessibility criteria [--standard ...]` | List in-scope success criteria, their automated checks, and the manual test each still needs |
| `backstage hygiene scan [--check dead-code,dependencies,duplicates,migrations,debt] [--workspace DIR] [--changed] [--limit 500]` | Read-only codebase hygiene across JS/TS, Python, Go, Rust, .NET, and Java/Kotlin: unused files, modules, exports, imports, symbols, private members, internal packages, orphaned Rust modules, unresolved imports, and cycles; unused, unlisted, misplaced, and duplicate dependencies (npm, Cargo, Go, Python, NuGet); exact token clones and duplication percentage; Atlas-modelled migration lint with exact `atlas.sum` verification; focused/skipped tests, debugger leftovers, commented-out code, markers, and unused env vars (exit `1` at or above `hygiene.failOn`) |
| `backstage hygiene plan [--check ...] [--workspace DIR]` | Order removal candidates into reviewable batches (reachability gaps, safe edits, files, exports, dependencies, configuration) with a plan digest to record in a critical `hygiene-cleanup` task |
| `backstage hygiene rules [--check NAME] \| tools` | Rule catalog with upstream equivalents (knip, fallow, jscpd, Atlas codes, dotnet-unused), or availability and read-only commands for the upstream analyzers |
| `backstage hygiene evidence [--check ...] [--dry-run]` | Write a Markdown and JSON hygiene evidence pack with the removal plan to `.backstage/hygiene/` |
| `backstage spec status [change]` | Read-only overview of detected layouts (Backstage `specs/`, OpenSpec `openspec/`, Spec Kit `.specify/` + `specs/NNN-feature`), specs of record, active changes and features, task progress, blocking findings, readiness to archive, and the next step |
| `backstage spec validate [change] [--strict]` | Structural checks: requirements with SHALL/MUST and `#### Scenario:` blocks, WHEN/THEN, delta operations against the specs of record (missing targets, existing ADDED, conflicts, scenario loss, malformed renames), proposals, tasks, and Spec Kit stories, IDs, and task format (exit `1` at or above `spec.failOn`; `--strict` fails at medium) |
| `backstage spec analyze [change] [--check structure,consistency]` | Consistency checks: unresolved clarification markers, placeholders, vague requirements, requirement-to-task coverage, unknown references, and missing constitution |
| `backstage spec rules [--check NAME]` | Rule catalog with layouts and upstream equivalents (OpenSpec validate, Spec Kit analyze) |
| `backstage spec init [--apply]` | Plan or write `specs/README.md`, `constitution.md`, `glossary.md`, and directories for the Backstage layout (never overwrites) |
| `backstage spec new <change> [--capability CAP] [--title T] [--apply]` | Plan or scaffold a change (proposal, design, tasks, delta spec; `.openspec.yaml` for OpenSpec) or the next numbered Spec Kit feature (never overwrites) |
| `backstage spec archive <change> [--apply --approve DIGEST]` | Preview merging a change's deltas into the specs of record (RENAMED, REMOVED, MODIFIED, ADDED) and moving it to `changes/archive/YYYY-MM-DD-<change>/`; applying requires the preview digest and is blocked by open tasks or high findings; journaled, so a failed step rolls back automatically |
| `backstage spec recover [--apply]` | Inspect or roll back an interrupted spec archive from its journal (`backstage recover` does the same); refuses when files were edited after the interruption |
| `backstage spec evidence [change] [--dry-run]` | Write a Markdown and JSON spec evidence pack to `.backstage/spec/` |
| `backstage readme scan [--check structure,accuracy,badges,media,links,content] [--workspace DIR] [--changed] [--limit 500]` | Offline README audit of the root, declared workspace, and profile READMEs: structure, accuracy against manifests (scripts, make and just targets, package manager, license, runtime versions, clone URL), shields.io badges and tech-stack icon rows, images and alt text, links and anchors, and prose; per-file score, grade, and element checklist (exit `1` at or above `readme.failOn`) |
| `backstage readme facts [--workspace DIR]` | Evidence-backed project facts: commands with their source file, requirements, license, repository, workflows, publishable packages, community files, environment variable names, declared workspaces, and stack |
| `backstage readme rules [--check NAME]` | README rule catalog with severity, confidence, and remediation |
| `backstage readme badges [--style S] \| icons [--theme dark\|light] [--perline N] \| toc [path]` | Evidence-backed badges with confidence, an inventory of existing badges, a validated tech-stack icon row, or a table of contents with GitHub anchors |
| `backstage readme new [--template minimal\|standard\|full] [--style S] [--apply]` | Plan or write a README from verified facts with managed blocks (never overwrites) |
| `backstage readme sync [path] [--apply --approve DIGEST]` | Preview or rewrite `<!-- backstage:readme:<name> -->` blocks from current facts; the digest binds the file's content |
| `backstage readme evidence [--dry-run]` | Write a Markdown and JSON README evidence pack to `.backstage/readme/` |
| `backstage hooks init [--hook pre-commit,pre-push] [--apply --approve DIGEST]` | Scaffold bounded Git hooks in the directory Git runs (`git rev-parse --git-path hooks`, so `core.hooksPath` and worktrees are honoured; a hooks path outside the repository is advisory only). Defers with advisory snippets if Husky, Lefthook, or pre-commit is present. Hooks use `backstage` from PATH or `./node_modules/.bin`, and fail with an error when neither exists |
| `backstage ci init [--ref COMMIT_SHA] [--apply]` | Scaffold `.github/workflows/backstage-verify.yml` with SHA-pinned actions and Backstage pinned to a commit (`--ref`, else this Backstage checkout's HEAD). Without a resolvable commit it writes a `REPLACE_WITH_BACKSTAGE_COMMIT_SHA` placeholder and a step that fails until it is replaced. With `approvals.signing: ssh` it adds a `workflows verify-approvals` step |
| `backstage performance plan\|baseline\|compare\|report [--scenario NAME] [--approve DIGEST]` | Run deterministic command benchmarks and compare against baselines |
| `backstage benchmark list\|run [--scenario NAME] [--approve DIGEST]` | List or run built-in (`synthetic-startup`) or custom `backstage.yaml` benchmarks |
| `backstage load-test plan\|run\|report [--scenario NAME] [--approve DIGEST]` | Run loopback-only HTTP load tests (`127.0.0.1` / `localhost` only; remote URLs rejected) |

### Orchestration (Backstage 2)

See [Orchestration](orchestration.md) for the model behind these commands.

| Command | Purpose |
| --- | --- |
| `backstage route <request> [--explain] [--engine ID] [--execution P] [--path F] [--apply]` | Route a request; `--apply` issues a task-scoped consultation receipt |
| `backstage engines list \| inspect <id> \| validate` | The 27-engine registry and its validation |
| `backstage workflows plan <request> [--simulate]` · `workflows explain <engine>` | Composed lifecycle DAG for a request, or an engine across all profiles |
| `backstage workflows run <request> [--task ID] [--apply]` · `workflows runs` | Create a checkpointed run (dry run without `--apply`); list runs |
| `backstage workflows status\|show\|resume\|cancel run-ID` | Inspect, resume after an interruption, or cancel a run |
| `backstage workflows advance run-ID --stage S [--artifact F] [--evidence F] [--outcome start\|verified\|failed\|completed_with_limitations\|blocked] [--confirm-write] [--idempotency-key K]` | Record a stage transition |
| `backstage review record run-ID --stage S --artifact F [--findings F.json] [--reviewer-profile P] [--provider X] [--session ID --isolation TEXT] [--author-session ID]` | Record a Goldfish review round against the artifact's SHA-256 |
| `backstage review resolve run-ID <finding> --resolution fixed\|accepted\|rejected\|verified --note TEXT` · `review findings\|gate run-ID [--stage S]` | Resolve findings; inspect the ledger or the gate |
| `backstage skills status\|explain\|doctor\|verify [origin:skill]` · `skills plan-install <origin:skill> [--from CHECKOUT]` | Skill readiness and composition diagnostics |
| `backstage agents status\|capabilities\|doctor\|verify [--all]\|repair` | Client capability matrix and diagnostics (repair prints a plan) |
| `backstage research plan\|run <question> [--provider agent-reach\|fixture --file F] [--domains a,b] [--authenticated] [--refresh]` · `research sources` · `research cache clear [KEY]` | Scoped, cited research |
| `backstage simulation providers` · `simulation plan\|run --file request.json [--provider ID]` · `simulation status\|cancel\|report <id>` · `simulation compare <id> <id>` | Advisory simulation; `run` needs a human at the terminal |
| `backstage security authorize --file F [--apply]` · `security authorizations` · `security assess plan\|run [--authorization ID] [--target URL] [--approve DIGEST]` · `security import FILE --format sarif\|gitleaks` · `security register` | Authorized Strix assessment and the finding register |
| `backstage tools list [query] \| describe NAME \| health \| execute NAME [--args JSON] [--permissions a,b]` | Universal tool gateway (read permissions granted by default) |
| `backstage codemode run --file pipeline.json [--permissions a,b]` · `codemode isolation` | Declarative pipelines; model-written code is refused |
| `backstage benchmark routing` | Labeled routing benchmark (accuracy, latency) |
| `backstage studio serve [--port N] \| status \| stop` | Read-only local Studio pilot on 127.0.0.1 |

---

## Agent Hooks

`backstage hook-dispatch` follows Claude Code's command-hook contract:

- **Deny** (`deny` mode for raw discovery, `consult-unlock` before consultation, or any agent `workflows approve` command): on `PreToolUse`, `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}` on stdout with exit `0`, which blocks the call and shows the reason to the model as a denial. Other events block with exit code `2` and the reason on stderr.
- **Context** (`enrich`, `nudge`, PostToolUse test suggestions, SessionStart): `{"hookSpecificOutput":{"hookEventName":"<event>","additionalContext":"..."}}` on stdout. A Stop note becomes `{"systemMessage":"..."}`.
- **Allow** prints nothing and exits `0`. Backstage never emits `permissionDecision: "allow"`, which would bypass the user's permission prompts.
- A dispatcher error exits `1` (a visible, non-blocking hook error), so a broken hook never blocks every tool.

The `PreToolUse` matcher is the anchored regex `^(?:Grep|Glob|Read|Bash|Edit|Write|MultiEdit|NotebookEdit|mcp__backstage-local__.*)$`. Claude Code treats any matcher containing characters other than letters, digits, `_`, `-`, spaces, `,` and `|` as an unanchored regex, so without the anchors `Read` would also match `ReadMcpResourceTool`. Each generated hook sets `timeout: 30` (seconds; Claude Code's default is 600). A Backstage MCP call or a `backstage context|search|impact|trace|map|contracts|memory|docs search` shell command records consultation for the session; `consult-unlock` gates `Grep`, `Glob`, `Read`, raw shell discovery (`rg`, `grep`, `find`, `cat` …), and edits until then. `--mode` and `agentHooks.mode` must be one of `off`, `enrich`, `nudge`, `consult-unlock`, `workflow-required`, `strict`, `deny` (see [Orchestration](orchestration.md#clients-and-policy-modes)); `backstage route` also records consultation, and a valid consultation receipt from `backstage route "<request>" --apply` unlocks `consult-unlock`, `workflow-required`, and `strict`; and generated commands are shell-quoted. Output shapes, matcher rules, and the timeout unit were checked against the Claude Code hooks reference (code.claude.com/docs/en/hooks) on 2026-12-04; re-check them after Claude Code upgrades.

---

## Local MCP Server (`backstage mcp serve`)

Opt into local MCP by setting `localMcp: true` in `backstage.yaml` and running `backstage sync --apply`. Backstage writes portable client entries pointing to `backstage mcp serve` over stdio.

- **Protocol negotiation**: `2025-03-26` and `2024-11-05` (JSON-RPC 2.0, max request size 64 KiB).
- **Access model**: Effect-homogeneous by default — 19 read-only tools are exposed out of the box (keeping `tools/list` under 8 KiB); 4 local write tools (`store_memory`, `refresh_index`, `record_feedback`, `lsp_enrich`) require explicit operator opt-in (`BACKSTAGE_ALLOW_MCP_WRITES=1` or `~/.config/backstage/preferences.yaml`). Every tool response supports `max_tokens`, `cursor`, `format` (`json` | `bcx`), `if_none_match` ETag 304 short-circuiting, opt-in push notifications (`notifications/subscribe` or `BACKSTAGE_MCP_NOTIFY=1`), prompt-injection screening (`_meta.backstage_security`, opt-out via `BACKSTAGE_MCP_SANITIZE=0`), and automatic spillover into the session ring buffer (`response_slice`).

### MCP Tools (19 Read-Only Default + 4 Operator-Opt-In Writes)

| Tool | Effect Class | Purpose |
| --- | --- | --- |
| `smart_context` | `read` | Graded-fidelity context bundle (focus source, 1-hop signatures, blast radius, tests, contracts, ADRs, memories) |
| `search_source` | `read` | Search eligible project source (`hybrid`, `text`, `regex`, `structural`, `semantic`, or `graph`) |
| `search_docs` | `read` | Search the local Markdown documentation corpus |
| `project_scan` | `read` | Discover package boundaries, detected profiles, lockfile versions, and scripts |
| `trace_symbol` | `read` | Provenance-tiered call tracing (`ast`, `heuristic`, `nameOnlyCandidates`) |
| `impact_analysis` | `read` | Depth-3 blast radius, `testTargets`, `untestedSymbols`, and linked ADRs |
| `map_architecture` | `read` | Map architecture boundaries, communities, and graph overview |
| `workflow_status` | `read` | List local tasks or inspect a task by UUID |
| `route_task` | `read` | Deterministic route decision for a request (engines, profile, risk, skills, gates, simulation/research offers) plus the composed stage order |
| `quality_report` | `read` | Inspect the latest quality report or current quality plan |
| `registry_inspect` | `read` | List pinned registry entries or inspect one entry by ID |
| `audit_config` | `read` | Live-validate agent configs, paths, scripts, and hooks |
| `compliance_scan` | `read` | Privacy/compliance findings, WCAG findings, data inventory, or framework controls (`kind`: `privacy`, `accessibility`, `inventory`, `frameworks`) |
| `hygiene_scan` | `read` | Codebase hygiene findings, removal plan, rule catalog, or upstream tool status (`kind`: `scan`, `plan`, `rules`, `tools`; optional `check`, `path`, `limit`) |
| `spec_status` | `read` | Spec-driven changes and tasks, structural validation, consistency analysis, or the rule catalog (`kind`: `status`, `validate`, `analyze`, `rules`; optional `change`, `limit`) |
| `readme_audit` | `read` | README findings and score, evidence-backed project facts, suggested badges, or the rule catalog (`kind`: `scan`, `facts`, `badges`, `rules`; optional `check`, `path`, `limit`) |
| `recall_memory` | `read` | Query local durable memories and git-committed team notebook entries |
| `response_slice` | `read` | Inspect oversized buffered responses (`stats`, `peek`, `slice`, `grep`) by `ring_id` |
| `analyze` | `read` | Consolidated read-only intelligence router (`flow`, `taint`, `concurrency`, `contracts`, `simulate`, `review`, `verify`, `diagnostics`, `lsp_servers`, `feedback`) |
| `store_memory` | `local_write` | Store or delete local SQLite memories (operator opt-in only) |
| `refresh_index` | `local_write` | Rebuild or incrementally refresh `.backstage/store.sqlite` (operator opt-in only) |
| `record_feedback` | `local_write` | Record persistent hybrid search relevance feedback (operator opt-in only) |
| `lsp_enrich` | `local_write` | Upgrade call edges in `.backstage/store.sqlite` via installed language servers (operator opt-in only) |

### MCP Resources & Templates

| URI | MIME Type | Contents |
| --- | --- | --- |
| `backstage://config` | `application/json` | Resolved `backstage.yaml` configuration |
| `backstage://scan` | `application/json` | Discovered stack boundaries, profiles, versions, and scripts |
| `backstage://tasks` | `application/json` | Project-local tasks from `.backstage/tasks/` |
| `backstage://quality` | `application/json` | Latest quality report and trend history summary |
| `backstage://skills/{name}` | `text/markdown` | Resource template returning the `SKILL.md` procedure for any `backstage-*` skill |

### MCP Prompts

All **121 `backstage-*` skills** are exposed as MCP prompts with an optional `scope` argument so any MCP-capable client can invoke structured Backstage workflows directly.
