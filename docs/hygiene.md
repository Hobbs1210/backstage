<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="skills.md">Skills &amp; Presets</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="integrations.md">Integrations</a></p>

# Codebase Hygiene

Backstage turns cleanup work into reviewable evidence before anything is deleted. It has four parts:

- a native, dependency-free, read-only engine (`backstage hygiene`) with 49 rules across five checks (dead code, dependencies, duplicates, migrations, and debt) and language analyzers for JS/TS, Python, Go, Rust, .NET, and Java/Kotlin;
- 12 skills in the `hygiene` domain (a router, five topic specialists, five language specialists, and a critical cleanup workflow) that route work to the engine, confirm findings with pinned upstream analyzers, and delete only through a digest-approved plan;
- 12 pinned upstream references (knip, fallow, jscpd, Atlas, dotnet-unused, vulture, deptry, staticcheck, cargo-machete, and three cleanup skill collections) that stay in their source repositories;
- integration points in quality gates, MCP, managed instructions, a read-only sub-agent, profiles, presets, and CI-friendly exit codes.

> [!IMPORTANT]
> Static analysis cannot see code reached only through reflection, dependency-injection scanning, string-built names, runtime plugins, or consumers outside the repository. A finding means "no static reference found", not "proven dead". Every removal needs source confirmation and a passing build and test run.

---

## Contract

1. **Read-only by default.** `scan`, `plan`, `rules`, and `tools` never write. `evidence` writes only to private `.backstage/hygiene/`. Backstage never runs an upstream analyzer or a fix mode for you.
2. **Confidence is explicit.** Every finding carries a severity and a `high`/`medium`/`low` confidence. Heuristics that cannot be sure lower confidence instead of reporting more.
3. **Negative space is evidence.** Reports list `checksRun` and `notEvaluated` (packages without entry points, executable configs not loaded, unknown SQL dialect, Roslyn-only checks, and every path the file walker skipped with its reason), so a missing finding is never mistaken for coverage. Skipped paths that could reference code (files over 512 KB, credential-named configuration such as `.mcp.json` or `secrets.yaml`, environment files, editor and agent configuration directories) cap the confidence of unused-file, unused-export, unused-symbol, unused-package, and unused-dependency findings they could cover (low, or medium for environment files and configuration directories), and those findings say "not conclusive".
4. **Approval covers the reviewed plan.** `backstage hygiene plan` returns a digest over the finding IDs, HEAD, and the working-tree content of every file the plan touches; a critical `hygiene-cleanup` task records it in its scope, so approval binds to exactly those candidates, that revision, and those file contents. Finding IDs are occurrence-indexed (two identical `debugger;` lines in one file get distinct IDs) and survive unrelated line shifts. Plans consider at most 10,000 ranked findings; when more exist the plan reports `truncated: true` with the total, and the digest covers that. Items revealed by a removal need a new plan.
5. **Exceptions are visible and temporary.** Config suppressions need a rule, reason, and expiry; inline markers (`backstage-hygiene-ignore-next-line [rule]`, `backstage-hygiene-ignore-file: <reason>`, `jscpd:ignore-start/end`, `-- atlas:nolint [codes]`, `@public`/`@internal`/`@beta`/`@alpha` tags) are honored and ignored files are listed in every report.
6. **No values echoed.** Previews are masked; env-var findings show only `KEY=…`; database URLs never appear in reports.

---

## Configure

```yaml
hygiene:
  checks: [dead-code, dependencies, duplicates, migrations, debt]   # default: all
  gate: true                     # add a `hygiene` gate to `backstage quality run`
  failOn: high                   # critical | high | medium | low (default high)
  entries: [src/workers/*.ts]    # extra JS/TS entry points (merged with knip.json entry)
  ignore: [vendor/**, "**/*.generated.ts"]
  ignoreDependencies: [sharp]
  duplicates: { minTokens: 50, minLines: 5, threshold: 5 }          # jscpd defaults; threshold in %
  migrations: { dialect: postgres, paths: [db/migrations] }
  suppressions:
    - rule: migration-drop-table
      path: db/migrations/20270101000000_drop_legacy.sql
      reason: Legacy table retired after the 2026-Q4 data export
      owner: data-platform
      expires: 2027-03-31
```

`hygiene.ignore` hides findings in matching files, but those files are still read: their imports and path references keep other code alive, and they are treated as live themselves. Files marked `backstage-hygiene-ignore-file` behave the same way.

`knip.json`/`.knip.json` (`entry`, `ignore`, `ignoreDependencies`, per-workspace settings), `.fallowrc.json`/`.fallowrc.jsonc`/`fallow.toml` (`entry`, `dynamicallyLoaded`, `ignorePatterns`, `ignoreDependencies`), `.jscpd.json` (`minTokens`, `minLines`, `threshold`), and `[package|workspace.metadata.cargo-machete]` (`ignored`, `renamed`) are read when present. Executable configs (`knip.ts`, `knip.config.*`) are never loaded and are reported as not evaluated. When `hygiene` is configured, `backstage sync` adds one line to the managed `AGENTS.md` section telling every client to remove code only through reviewed plans.

---

## Commands

| Command | What it does |
| --- | --- |
| `backstage hygiene scan [--check LIST] [--workspace DIR] [--changed] [--limit N]` | Run the selected checks and return findings, statistics (JS packages and entry sources, duplication, migration directories and `atlas.sum` status, markers), tool availability, and `notEvaluated` |
| `backstage hygiene plan [--check LIST] [--workspace DIR]` | Ordered removal batches with liveness guidance and a plan digest |
| `backstage hygiene rules [--check NAME]` | Every rule with check, severity, confidence, remediation, and upstream equivalents |
| `backstage hygiene tools` | Upstream analyzers found on `PATH` or in `node_modules/.bin`, each with its read-only command and cautions |
| `backstage hygiene evidence [--dry-run]` | Write `.backstage/hygiene/evidence-<timestamp>.md` and `.json` (findings, plan, tools, not evaluated, sign-off) |

`--changed` limits findings to uncommitted working-tree files (duplicate pairs stay when either side changed). Exit codes follow the CLI convention: `1` when findings at or above `failOn` exist. The MCP server exposes the same data read-only through `hygiene_scan` (`kind`: `scan`, `plan`, `rules`, `tools`); evidence writing is CLI-only.

### Continuous Integration

```yaml
      - name: Codebase hygiene
        run: bun x github:Hobbs1210/backstage hygiene scan --check dependencies,migrations,debt --json
```

Start with the high-confidence checks (`migrations`, `debt`, `dependencies`), then add `dead-code` and a duplication threshold once the baseline is clean or suppressed with expiries.

---

## Checks

### Dead code

An import graph is built for JS/TS (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`, and `<script>` blocks in `.vue`, `.svelte`, `.astro`) from these entry points:

- package.json `main`, `module`, `exports`, `bin`, `types`, `browser`, `source` (mapped from `dist/` to `src/`), with wildcard subpaths (`"./*": "./src/features/*.js"`) expanded against the file list;
- package scripts (`node`/`tsx`/`bun` file arguments, mapped from `dist/` to `src/`), HTML `<script src>`, `angular.json`, and shebang files;
- files named by path in Dockerfiles, CI workflows, YAML/JSON/TOML config, git hooks, and other languages' sources (their imports are live too);
- tests (including `*.cy.*`, `*.test-d.ts`, `*.bench.*`, `*.e2e.*`, `*.e2e-spec.*`, and `cypress/`, `playwright/`, `e2e/` directories), stories, configs, `scripts/`, `migrations/`, and framework conventions (Next.js including `proxy.ts`, `instrumentation-client.ts`, `mdx-components.tsx`, and `app/global-not-found.tsx`; Remix/React Router, SvelteKit, Nuxt, Astro, Gatsby, Docusaurus, Expo Router, Angular, NestJS, VitePress);
- `knip.json` entries and `hygiene.entries`.

Resolution covers relative paths, TypeScript ESM `.js`→`.ts` mapping, tsconfig `paths`/`baseUrl` from every `tsconfig*.json` (following `extends` chains into relative files and `node_modules` packages, solution-style `references`, and `${configDir}`), Node subpath imports (`#db`, `#db/*` through package.json `imports`, including conditions and patterns), workspace packages and their `exports` subpaths, bundler aliases declared in config files, and literal, `import.meta.glob`, and `require.context` dynamic imports. Partly literal specifiers (`import("./impl/" + name + ".js")`, `` import(`./impl/${name}.js`) ``, and the same in `require`) mark every file matching the literal prefix and suffix as reachable, and unreachable files in that package drop to low confidence. Comments, strings, template literals, and regex literals are masked so import-shaped text is never parsed.

| Rule | What it finds |
| --- | --- |
| `unused-file` | Files no entry reaches (skipped for packages with no entry points; low confidence with only conventional entries or non-literal dynamic imports) |
| `unused-export` / `unused-type` | Exports no module imports, with re-export (`export *`, `export { a as b }`) propagation; entry files, CJS modules, glob-loaded modules, and tagged exports are exempt |
| `unresolved-import` | Relative imports that resolve to nothing on disk (gitignored generated files are not reported) |
| `circular-dependency` | Runtime import cycles (Tarjan SCC; type-only and dynamic edges excluded; capped at 20) |
| `unused-private-member` | C# private members referenced nowhere else in a non-partial file, also checked against XAML/Razor markup (low confidence) |
| `orphaned-source-file` | C# files removed from compilation (`<Compile Remove>`) or missing from a legacy project's `<Compile Include>` list |

### Language coverage

| Language | Dead code | Dependencies | Notes |
| --- | --- | --- | --- |
| JS/TS (incl. Vue, Svelte, Astro) | `unused-file`, `unused-export`, `unused-type`, `unused-import`, `unresolved-import`, `circular-dependency` | `unused-dependency`, `unused-dev-dependency`, `unlisted-dependency`, `dev-dependency-in-production`, `duplicate-dependency` | Import graph from manifest, framework, script, HTML, and glob entries; knip and fallow config honored |
| Python | `unused-file`, `unused-import` (F401), `unused-symbol` (vulture style) | `unused-dependency` (DEP002, low), `unlisted-dependency` (DEP001), `dev-dependency-in-production` (DEP004), `stdlib-dependency` (DEP005) | String- and f-string-aware lexer; source roots inferred from imports; Django, Celery, Airflow, Alembic, pytest conventions; modules named by dotted path in config and string literals (`[project.scripts]`, `[project.gui-scripts]`, entry points, `console_scripts`) are reachability roots |
| Go | `unused-symbol` (U1000 rules), `unused-package` (`internal/`) | `unused-dependency` (go.mod direct requires) | Grouped by package clause; exported identifiers, methods, iota groups, `go:linkname`, `//export`, and cgo files are treated as used; `internal/` packages are checked against imports from every module in the repository, at low confidence when nested modules or `go.work` exist |
| Rust | `orphaned-source-file` (outside every target's module tree), `unused-symbol` (private free functions) | `unused-dependency` (crate and `[workspace.dependencies]`) | Lifetime- and raw-string-aware lexer; `#[path]`, inline modules, `include!`; build-script modules feed only build-dependencies; matches cargo-machete's own expected results |
| C# / .NET | `unused-private-member`, `orphaned-source-file` | `unused-package-reference`, `unused-project-reference` | Case-insensitive namespace matching with a map for packages whose namespace differs (`xunit`, `MSTest.TestFramework`, `Hangfire.Core`, `AWSSDK.*`, …); test infrastructure, analyzers, SourceLink, `PrivateAssets` references, and extension-style packages are never reported; Roslyn-only checks listed as not evaluated |
| Java / Kotlin | `unused-private-member` | build tools (`mvn dependency:analyze`, Gradle dependency-analysis) | Lombok, JPA, Spring, serialization, and annotated members are skipped; Kotlin string templates (`"$name"`, `"${name}"`) count as uses |
| Ruby, PHP, Elixir, Swift, Dart, and others | (use debride, PHPStan/Psalm, `mix xref`, Periphery, `dart analyze`) | n/a | Native duplication, debt, and migration checks apply |

Fixture, sample, demo, and corpus directories (`fixtures/`, `testdata/`, `examples/`, `demo-*`, `corpus/`) are skipped by the language analyzers and counted in `notEvaluated`, and each analyzer runs isolated so one failure is reported instead of aborting the scan.

### Dependencies

| Rule | Ecosystems | Evidence used |
| --- | --- | --- |
| `unused-dependency` / `unused-dev-dependency` | npm workspaces, Cargo, Go modules, Python | Imports; binaries in scripts, CI, hooks, Makefiles, Dockerfiles; config files that load plugins by short name (`eslint-plugin-*`, `@babel/preset-*`, …); tool config files; installed peer dependencies; `@types/*` pairing and ambient globals. Cargo follows the cargo-machete heuristic and honors `[package.metadata.cargo-machete] ignored`; Go checks direct `require`s and `tool` directives; Python is low confidence (distribution and import names differ) |
| `unlisted-dependency` | npm | Bare imports declared in no package.json up the tree and not a workspace, builtin, or alias |
| `dev-dependency-in-production` | npm (published packages) | Runtime imports of devDependencies reachable from `main`/`exports`/`bin` |
| `duplicate-dependency` | npm | Same package in `dependencies` and `devDependencies` |
| `unused-package-reference` / `unused-project-reference` | NuGet / MSBuild | Case-insensitive namespace evidence (`using`, `global using`, `@using`, `<Using>`, qualified names) with known package-to-namespace mappings, build-only and extension-style skip-lists, one-direction prefix matching (low confidence) |

Manifests with no source files or scripts (install wrappers such as vendored tool locks) are reported as not evaluated rather than flagged.

### Duplicates

Exact (type-1) token clones per language family, following jscpd's algorithm: Rabin-Karp windows of `minTokens` (default 50) verified token by token, extended forward and backward, kept when they span `minLines` (default 5). Comments, whitespace, and import plumbing are ignored; `jscpd:ignore-start/end` regions are skipped; generated files and migrations are excluded. Reports include per-language duplicated lines and percentage, and `duplication-threshold` fires when `hygiene.duplicates.threshold` is exceeded. Renamed and near-miss clones need jscpd or fallow.

### Migrations

Static checks modelled on Atlas analyzers (each rule lists its Atlas codes in `upstream`):

- **Destructive**: `migration-drop-schema` (DS101), `migration-drop-table` (DS102; skipped for tables created or rebuilt in the same file), `migration-drop-column` (DS103), `migration-truncate`, `migration-unbounded-dml` (DELETE without WHERE; UPDATE without WHERE at medium severity, since backfills are often intended). Dynamic SQL run with `EXECUTE` inside a `DO` block is listed in `notEvaluated` for manual review.
- **Backward-incompatible**: `migration-rename-table` (BC101), `migration-rename-column` (BC102), `migration-drop-constraint` (CD101–103), `migration-type-change` (PG301, MY130).
- **Data-dependent**: `migration-not-null-without-default` (MF103, MY101), `migration-set-not-null` (MF104; suppressed after an `UPDATE` backfill in the same file), `migration-add-unique` (MF101, PG105).
- **PostgreSQL locking**: `migration-index-not-concurrent` (PG101/102), `migration-concurrent-in-transaction` (PG103), `migration-constraint-validates` (PG305/306), `migration-volatile-default` (PG302); **MySQL**: `migration-inline-references` (MY102); **transactions**: `migration-nested-transaction` (TX201).
- **Integrity**: `migration-checksum-mismatch` recomputes `atlas.sum` exactly (cumulative SHA-256 over name and content, honoring `-- atlas:sum ignore` on the first line with Atlas's own matching, so a trailing space means the file is still hashed) from the migration directory as it is on disk, so files the scan skips (over 512 KB) or `hygiene.ignore` excludes are still hashed and listed as not linted; it names added, edited, and removed files, and reports `unverified` for directories with symlinked migrations or over the 256 MB read budget; `migration-duplicate-version`; `migration-out-of-order` and `migration-edited` (from git); `migration-missing-down` (golang-migrate, goose, dbmate).

Formats: Atlas, golang-migrate, goose (SQL and Go), Flyway, dbmate, sqlx, Diesel, Liquibase (SQL and XML/YAML changelogs), Prisma, Drizzle, plain SQL directories, EF Core, Rails, Django, Alembic, Knex/Sequelize/TypeORM, Laravel, Doctrine, and Ecto. Raw SQL embedded in ORM migrations (`migrationBuilder.Sql`, `RunSQL`, `op.execute`, `execute <<~SQL`, `DB::statement`, `addSql`, `tx.Exec`, `queryRunner.query`) gets the full SQL lint. Rollback sections (`Down`, `def down`, `downgrade`, `-- +goose Down`, `<rollback>`) are not linted. The statement splitter handles quotes, dollar quotes, `DELIMITER`, `GO`, and routine bodies. The dialect comes from `hygiene.migrations.dialect`, `atlas.hcl`, Prisma's provider, or dependencies.

Not evaluated statically: prior schema state, table sizes, existing NULLs or duplicates, lock duration, and drift. Use Atlas with a disposable dev database for those.

### Debt

`focused-test` (`.only`, `fit`, `fdescribe`, RSpec `fit`/`focus: true`, Ginkgo `FIt`/`FDescribe`), `skipped-test` (JS, pytest, xUnit/NUnit/MSTest, JUnit `@Disabled`/`@Ignore`, RSpec, PHPUnit, Go, Rust, ExUnit, XCTest, Dart), `debug-statement` (`debugger`, `breakpoint()`, `pdb.set_trace()`, `Debugger.Break()`, `dbg!`, `binding.pry`/`byebug`, `dd()`/`var_dump()`, `IEx.pry`), `todo!()`/`unimplemented!()`/`TODO()` left in production, `commented-out-code` (3+ comment lines that mostly parse as code, excluding directives and license headers), `debt-marker` (FIXME/HACK/XXX; TODO is counted in `markers` only), and `unused-env-var` (keys in `.env.example`-style files never read, checking ASP.NET `__`→`:` and case-insensitive settings variants). Dead feature flags, orphaned assets, and i18n keys are listed as not evaluated.

---

## Skills and Workflow

| Skill | Use it for | Mode |
| --- | --- | --- |
| `backstage-hygiene` | Routing any cleanup or hygiene request | standard |
| `backstage-hygiene-dead-code` | Unused files, exports, members, unresolved imports, cycles | standard |
| `backstage-hygiene-dependencies` | Unused, unlisted, misplaced dependencies across ecosystems | standard |
| `backstage-hygiene-duplication` | Measuring and consolidating clones | standard |
| `backstage-hygiene-schema` | Migration safety, `atlas.sum`, ordering, drift | standard |
| `backstage-hygiene-dotnet` | NuGet, project references, analyzers, dotnet-unused | standard |
| `backstage-hygiene-python` | Python modules, imports, definitions, and DEP001–DEP005 | standard |
| `backstage-hygiene-go` | U1000-style identifiers, `internal/` packages, go.mod | standard |
| `backstage-hygiene-rust` | Orphaned modules, private functions, Cargo and workspace deps | standard |
| `backstage-hygiene-jvm` | Java/Kotlin private members, disabled tests, build-tool dependency analysis | standard |
| `backstage-hygiene-debt` | Focused/skipped tests, leftovers, comments, env vars | standard |
| `backstage-hygiene-cleanup` | Deleting in reviewed batches | **critical** |

```sh
backstage hygiene scan
backstage hygiene plan                       # note the digest
backstage workflows start hygiene-cleanup --scope "hygiene plan <digest>: batch 3" --criteria "files removed; build and tests green; re-scan clean"
# apply exactly the approved items, run backstage quality run --approve <digest>, re-scan
backstage hygiene evidence
backstage workflows approve @latest          # the owner, in their own terminal
backstage quality run --approve <digest>     # full run after approval, required for critical tasks
backstage workflows complete @latest --evidence .backstage/hygiene/evidence-<timestamp>.md
```

Existing skills route here: `backstage-task` (cleanup requests), `backstage-review` (`hygiene scan --changed`), `backstage-release` (focused tests, unlisted dependencies, migration integrity), `backstage-refactor`, `backstage-database`, `backstage-migrate`, `backstage-modernize`, `backstage-test`, `backstage-find-duplicates`, and `backstage-cli`. With `subagents: true`, sync also emits the read-only `backstage-hygiene-reviewer` sub-agent.

---

## Upstream Analyzers

Run upstream tools only from a pinned project-local install through a reviewed quality gate (`gates:` in `backstage.yaml`), never via unpinned `npx`. `backstage hygiene tools` prints each command.

| Tool | Read-only command | Caution |
| --- | --- | --- |
| knip | `knip --reporter json --no-progress` | Executes project config files; never pass `--fix`, `--fix-type`, or `--allow-remove-files` in report mode |
| fallow | `fallow dead-code --format json --quiet --no-cache` · `fallow dupes --format json --quiet --no-cache` | Writes `.fallow/cache.bin` without `--no-cache`; do not install its agent hooks |
| jscpd | `jscpd --reporters json --output .backstage/hygiene/jscpd --silent .` | `--semantic` downloads a large model; `--changed` writes a baseline at the repo root |
| Atlas | `atlas migrate validate --dir file://<dir>` · `atlas migrate lint --dir file://<dir> --dev-url docker://postgres/16/dev --latest 1` | See below |
| dotnet-unused | `dotnet-unused <solution.sln> --format json --output .backstage/hygiene/dotnet-unused.json --unused-packages` | Runs MSBuild logic, analyzers, and source generators; `--fix` rewrites files |
| vulture | `vulture . --min-confidence 80` | Name-based; keep framework names in a whitelist |
| ruff | `ruff check --select F401,F841 --output-format json .` | `--fix` rewrites files |
| deptry | `deptry .` | Run inside the project's virtualenv |
| staticcheck | `staticcheck -checks U1000 ./...` | Type-checks packages |
| deadcode | `deadcode ./...` | Builds packages |
| cargo-machete / cargo-shear / cargo-udeps | `cargo machete` · `cargo shear` · `cargo +nightly udeps --all-targets` | `--fix` edits manifests; udeps compiles the crate |
| mvn / composer-unused / debride | `mvn -q dependency:analyze` · `composer-unused` · `debride app lib` | Maven runs the build lifecycle |

### Atlas

The `ariga/atlas` repository is Apache-2.0, but the binary most installers fetch is built with proprietary features under the Atlas MSA; in that build `migrate lint`, `schema test`, and drift detection need `atlas login` (Atlas Pro). The Apache-2.0 community build (`curl -sSf https://atlasgo.sh | sh -s -- --community`) runs `migrate lint` with the open-source analyzers (DS, BC101/102, CD101, MF, MY101/102, LT101) and needs no login. Both builds check for updates daily (disable with `ATLAS_NO_UPDATE_NOTIFIER`). `migrate lint` replays every file on a dev database (`docker://...` starts a container), so give it a disposable database and never production credentials.
