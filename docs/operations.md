<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="integrations.md">Integrations</a> · <a href="architecture.md">Architecture</a></p>

# Setup, Updates & Recovery

## Configuration

Start with `backstage init --dry-run` and apply the reviewed plan with `--apply`. The public JSON schema lives in [`schemas/config.schema.json`](../schemas/config.schema.json).

```yaml
version: 1
agents: [codex, claude, copilot]
profiles: [docs, performance]
skills: [backstage-task, backstage-fix]
dependencies: [web-quality]
exclude: ["fixtures/private/**"]
mandatoryGates: [local-links, test]
localMcp: false
preview: design-preview
regressionPercent: 10
snapshotRetention: 3
compliance:
  frameworks: [gdpr, ccpa, wcag22]
  accessibility: wcag22
  gate: true
  failOn: high
  suppressions:
    - rule: pii-in-logs
      path: src/legacy/**
      reason: Legacy logger replaced in the next release
      owner: platform-team
      expires: 2027-03-31
hygiene:
  checks: [dead-code, dependencies, duplicates, migrations, debt]
  gate: true
  duplicates: { threshold: 5 }
  migrations: { dialect: postgres }
spec:
  layout: backstage
  gate: true
  failOn: high
readme:
  gate: true
  badgeStyle: flat-square
  maxBadges: 6
```

The optional `hygiene` block selects native hygiene checks, adds a `hygiene` quality gate, and configures entries, ignores, duplication thresholds, the SQL dialect, and expiring suppressions. See [Codebase Hygiene](hygiene.md).

The optional `spec` block chooses which spec layout to read (by default every detected Backstage, OpenSpec, and Spec Kit layout), the Backstage layout root, the checks, a `spec` quality gate, the failure threshold or `strict` mode, extra vague terms, and expiring suppressions. Its presence also adds the spec-driven rule to the managed `AGENTS.md` section. See [Spec-Driven Development](spec-driven.md).

The optional `readme` block selects README checks, adds a `readme` quality gate (and a README step to `backstage ci init`), lists extra README files, sets the badge and line limits, required sections, badge style, draft template, and stack rendering, and records expiring suppressions. Its presence also adds the README rule to the managed `AGENTS.md` section. See [README Engineering](readme-engineering.md).

The optional `compliance` block confirms which frameworks apply (scans never add frameworks on their own), sets the WCAG baseline, opts into the built-in `privacy` and `accessibility` quality gates, and records reasoned, expiring suppressions. See [Compliance, Privacy & Accessibility](compliance.md).

### Resolution Order & Layering

Configuration resolves from lowest to highest precedence:

1. Built-in defaults
2. Optional user preferences (`~/.config/backstage/preferences.yaml`, or override via `BACKSTAGE_PREFERENCES`)
3. Git repository root `backstage.yaml`
4. Selected subproject config (`--project packages/site`)
5. Explicit CLI flags

Per-client `model` maps deep-merge across layers, while `exclude` patterns and `mandatoryGates` accumulate. Detected package profiles compose with explicit `profiles`, and `disableProfiles` suppresses unwanted profiles. The `model` preference records intent and surfaces in `backstage doctor` and `AGENTS.md`; client-side model selection and authentication remain under your control.

### Editing & Committing

- Edit `backstage.yaml` directly to preserve YAML comments.
- Explicit mutating commands (`configure`, `profiles enable|disable`, `skills enable|disable`) serialize only project-local settings (preserving `~/.config/backstage/preferences.yaml`) and back up the previous YAML under `.backstage/config-backup/`. Run `backstage sync --apply` afterward.
- **Commit**: `backstage.yaml`, `backstage.lock`, and intentional portable client instructions/skills.
- **Ignore**: `.backstage/` local state (use `backstage doctor --fix --apply` to add `.backstage/` safely to `.gitignore`).
- Generated MCP entries invoke `backstage mcp serve` so checked-in MCP configs remain portable across developer machines.

---

## Update & Validate

| Task | Command | Behavior |
| --- | --- | --- |
| Preview kit upgrade | `backstage update --dry-run` | Shows kit version changes and managed file hashes before applying (`--apply`) |
| Check pinned upstream updates | `backstage registry check-updates` | Opt-in check against pinned upstream Git/npm revisions |
| Validate config, lock & drift | `backstage validate` | Validates `backstage.yaml`, verifies `backstage.lock` against [`schemas/lock.schema.json`](../schemas/lock.schema.json), and confirms zero managed file drift |
| Validate configured IDs | `backstage config validate` | Confirms configured `skills`, `profiles`, and `dependencies` IDs exist |
| Diagnose environment | `backstage doctor [--fix] [--bundle] [--verbose]` | Probes `bun`, `git`, `node`, `npm`, host clients, `--agent auto` detection, `.gitignore`, optional CLIs, remediation hints, and optional offline redacted diagnostics bundle (`.backstage/diagnostics/bundle-*.json`) |

Interactive terminals can run `backstage init --interactive` for guided onboarding or confirm reviewed digests inline when `--approve` is omitted. CI, `--non-interactive`, and `--json` strictly require explicit `--approve DIGEST`.

Shared Codex and Antigravity skill paths (`.agents/skills/`) are deduplicated automatically. On a fresh clone, matching checked-in files are reused; if a newer desired entry conflicts with an unowned file, compare and reconcile the files before retrying.

### Index Freshness & Benchmarks

- **Native index**: `backstage index status --engine native` reports `missing`, `stale` (with added, modified, deleted, and failed counts), or `fresh` by comparing file content hashes with `.backstage/store.sqlite`. A build that could not index a file reports `stale` and lists the file under `store.failedPaths`; run `backstage index refresh --apply` after fixing it. See [Local Retrieval & Privacy](retrieval.md#freshness--live-overlays).
- **Benchmark time limit**: a `hyperfine` run may take 30 s plus 20 s for every warmup and measured run, capped at 30 minutes. A run that exceeds it is reported as a timeout with that budget; lower `runs` or `warmups`, or shorten the command.
- **Commands**: custom benchmark arguments are passed to `hyperfine --shell=none` single-quoted, so spaces, quotes, `$`, and trailing backslashes reach the command unchanged.
- **Comparisons**: `performance compare` uses a 95% Welch interval with Student's t critical values (5 to 50 runs per sample), reported under `confidence`.

---

## Recover & Remove

> [!IMPORTANT]
> Destructive or state-reverting operations (`rollback`, `uninstall`) always display a plan first and require supplying the exact SHA-256 scope digest via `--apply --approve DIGEST`.

### Rollback & Uninstall

- **Revert last managed transaction**: Run `backstage rollback`, inspect the diff, then run `backstage rollback --apply --approve DIGEST`. Reapply your intended YAML before the next `sync` if desired settings also changed.
- **Remove Backstage-managed files**: Run `backstage uninstall`, then confirm with `--apply --approve DIGEST`.
- **Preservation rules**: User edits to managed entries are flagged as conflicts rather than overwritten. Content outside marked sections, unrelated MCP entries, `backstage.yaml`, local task evidence, and tool caches survive uninstall.
- **Settings files**: The `backstage-local` MCP entry is inserted and removed as text, so comments, trailing commas (JSONC, such as `.vscode/mcp.json`), number spellings, and the order and layout of other keys keep their exact bytes; uninstalling right after installing restores the original file. A settings file that is not valid JSON or JSONC is refused with a message instead of being rewritten. In `.codex/config.toml`, an `mcp_servers` declared as an inline table (`mcp_servers = { ... }`) or with root-level dotted keys (`mcp_servers.<name>.command = ...`) is refused, because a `[mcp_servers.backstage-local]` table cannot be added to it; convert it to `[mcp_servers.<name>]` tables or add the entry by hand. Every TOML result is parsed before it is written.
- **Line endings**: Managed sections and files match regardless of CRLF or LF, so a `core.autocrlf` checkout reuses committed files, and writes keep the line-ending style the file already uses.
- **File modes**: Project files are created with the usual permissions (0666/0777 minus your umask) and keep their existing mode when replaced; upstream bundle files recorded as executable stay executable. Local state under `.backstage/` (including `store.sqlite`) is owner-only.

### Interrupted Writes & Lock Recovery

A live writer holds `.backstage/writer.lock`, which records its PID, host name, and a random token. If a process is interrupted:

1. A lock whose recorded process has exited on this host is reclaimed automatically by the next command, including `recover`; you do not need to delete it. A lock recorded on another host (for example a shared network drive) cannot be checked from here: confirm that writer has stopped, then delete the file by hand.
2. Run `backstage recover` to inspect the private write-ahead journal.
3. Run `backstage recover --apply` to restore consistency. The journal records which files the interrupted write had reached; files it never wrote are left as they are, including any edits you made to them since, and are listed as `preserved`.
4. Resolve any intervening user edits that `recover` reports in files the interrupted write had already changed, then retry.

If an operation fails and its automatic rollback also fails, the error reports both causes; resolve the rollback cause, then run `backstage recover --apply`.

The ownership ledger (`.backstage/ownership.json`) and the journal (`.backstage/pending.json`) refer to file contents by SHA-256 under `.backstage/blobs/`, so they stay small however large the managed files are. Ledgers written by earlier releases (version 1, contents inline) are still read; an earlier release refuses to read a version 2 ledger rather than misreading it.

The local index database (`.backstage/store.sqlite`) is refused if a newer Backstage release wrote it. Upgrade Backstage, or delete the file to rebuild the index; deleting it also discards local memories and savings history.

The same commands cover an interrupted `backstage spec archive`: `backstage recover` shows the change, the specs of record it touched, and the planned moves from `.backstage/spec/archive-pending.json`, and `--apply` moves the files back into the change folder and restores each spec of record. A step that fails while the archive is running is rolled back immediately. See [Spec-Driven Development](spec-driven.md#archive).

Private backups under `.backstage/` can contain previous local settings and must remain gitignored.

