<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="skills.md">Skills &amp; Presets</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="workflows.md">Workflows</a></p>

# README Engineering

Backstage treats a README as a contract with the repository: every command, version, license, badge, and link in it should be provable from the code. The README toolkit is fully first-party, with no registry dependency. It has four parts:

- a native, offline, read-only engine (`backstage readme`) with 70 rules across six checks (structure, accuracy, badges, media, links, and content), an evidence-backed project-facts collector, a shields.io badge builder and validator, a tech-stack icon validator, a README generator, and managed-block sync;
- 10 skills in the `readme` domain: a router plus specialists for drafting, auditing, modernizing, badges, visuals, sync, monorepos, community files, and profile READMEs;
- integration points in quality gates, CI scaffolding, MCP, managed `AGENTS.md` instructions, a read-only reviewer sub-agent, presets, and the task, review, release, and documentation skills;
- CI-friendly exit codes: `backstage readme scan` exits 1 when findings reach `readme.failOn`.

> [!IMPORTANT]
> The engine never fetches a URL or runs a README command. Badges and icon rows are checked against their URL grammar and the repository; commands are compared with manifests. A clean scan means the README agrees with the repository, not that every command works. Run the install path once, and have a person read the README.

---

## Contract

1. **Evidence or nothing.** `backstage readme facts` records the source of every fact (`package.json#scripts.test`, `bun.lock`, `go.mod#go`, `.github/workflows/ci.yml`). The generator writes only facts; anything a person must supply is left as an HTML comment, which the audit keeps reporting until it is written.
2. **Read-only by default.** `scan`, `facts`, `rules`, `badges`, `icons`, and `toc` never write. `new` writes only a README that does not exist yet, and only with `--apply`. `sync` rewrites only managed blocks, only with `--apply` and the previewed digest. `evidence` writes only to private `.backstage/readme/`.
3. **Hand-written prose is preserved.** Generated regions live between `<!-- backstage:readme:<name> -->` and `<!-- /backstage:readme:<name> -->`; everything else is never touched. Unknown and unclosed blocks are reported, not rewritten.
4. **No secrets, no values.** Environment templates contribute variable names only. Credentials in Git remote URLs are stripped. Badge URLs carrying tokens are a critical finding. Previews are masked.
5. **Exceptions are visible and temporary.** Suppressions need a rule, reason, and expiry.

---

## Configure

```yaml
readme:
  checks: [structure, accuracy, badges, media, links, content]   # default: all
  gate: true                 # add a `readme` gate to `backstage quality run` and a scan step to `backstage ci init`
  failOn: high               # critical | high | medium | low (default high)
  files: [docs/guide/README.md]   # extra READMEs to audit (root and workspace READMEs are always included)
  workspaces: true           # audit declared workspace READMEs (default true)
  maxBadges: 8               # informative badges before badge-noise fires
  maxLines: 600              # length before too-long fires
  requiredSections: [Security]
  badgeStyle: flat-square    # flat | flat-square | plastic | for-the-badge | social
  style: standard            # template for `readme new`: minimal | standard | full
  stack: icons               # tech-stack rendering: icons | badges | none
  suppressions:
    - rule: readme/badge-noise
      reason: sponsor badge required by the foundation
      expires: 2027-06-30
```

The presence of a `readme` block also adds a README line to the managed `AGENTS.md` section: update the README in the same change as install, usage, configuration, script, license, runtime, or CI changes, and take commands and badges only from `backstage readme facts`.

---

## Commands

| Command | What it does |
| --- | --- |
| `backstage readme scan [--check …] [--workspace DIR] [--changed]` | Audits the root README, declared workspace READMEs, organization profile READMEs, and configured files. Returns a score and grade per file, an `elements` checklist (title, description, badges, visual, install, usage, table of contents, configuration, contributing, license, documentation), and ranked findings. `--changed` rechecks READMEs whose own text or whose manifests (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, Makefile, justfile, LICENSE, workflows) changed. |
| `backstage readme facts [--workspace DIR]` | Name, description, version, license (file SPDX and manifest declaration), repository, languages, ecosystems, commands with evidence, requirements, binaries, publishable packages, workflows (and whether they run on the default branch), community files, docs, environment variable names, declared workspaces, stack, assets, and a file tree. |
| `backstage readme rules [--check badges]` | The rule catalog with severity, confidence, summary, and remediation. |
| `backstage readme badges [--style S]` | Evidence-backed badges in signal order (CI, version, license, runtime), each with its source and confidence; optional static stack badges; and an inventory of existing badges with problems. |
| `backstage readme icons [--theme dark\|light] [--perline N]` | A validated tech-stack icon row for the detected stack. |
| `backstage readme toc [path]` | A table of contents with GitHub anchors for an existing README. |
| `backstage readme new [--template minimal\|standard\|full] [--style S] [--apply]` | Drafts a README from facts with managed blocks; previews by default; never overwrites. |
| `backstage readme sync [path] [--apply --approve DIGEST]` | Regenerates managed blocks from current facts. The digest binds the file's content, so an edit after the preview invalidates it. |
| `backstage readme evidence` | Writes a Markdown and JSON reviewer pack to `.backstage/readme/`. |

Supported managed blocks: `badges`, `toc`, `requirements`, `install`, `usage`, `development`, `configuration`, `packages`, `stack`, `tree`, and `license`.

---

## What the facts collector reads

| Ecosystem | Evidence | Commands it can prove |
| --- | --- | --- |
| JavaScript / TypeScript | `package.json` (scripts, bin, engines, packageManager, workspaces, private), lockfile precedence `bun.lock` › `pnpm-lock.yaml` › `yarn.lock` › `package-lock.json`, `.nvmrc` | install with the proven manager; dev, build, test, start, lint, format, typecheck from scripts |
| Deno | `deno.json` tasks and workspace | `deno task <name>` |
| Python | `pyproject.toml` (PEP 621, Poetry, dependency groups, tool config), `uv.lock`, `poetry.lock`, `pdm.lock`, `Pipfile`, `requirements*.txt`, `pytest.ini`, `conftest.py`, `.python-version` | `uv sync`, `poetry install`, `pdm install`, `pipenv install`, `pip install -r …`; pytest, tox, ruff, mypy through the right runner |
| Rust | `Cargo.toml` (package, bin, rust-version, publish, workspace), `rust-toolchain(.toml)` | `cargo build --release`, `cargo test` (when tests exist), `cargo run` (binaries), `cargo clippy` |
| Go | `go.mod`, `go.work`, `main.go`, `cmd/*/main.go`, `*_test.go` | `go build ./...`, `go test ./...`, `go run`, `go install …@latest` |
| JVM | `pom.xml`, `mvnw`, `build.gradle(.kts)`, `gradlew` | Maven or Gradle build, test (when `src/test/` exists), run (application plugin) |
| .NET | `*.sln`, `*.csproj`, `global.json`, test SDK references, `PackageId` | `dotnet restore`, `build`, `test`, `run --project` |
| Ruby, PHP, Elixir, Swift, Dart/Flutter, C/C++ | `Gemfile`, `.rspec`, `composer.json`, `phpunit.xml`, `mix.exs`, `Package.swift`, `pubspec.yaml`, `CMakeLists.txt` | the ecosystem's install, build, and test commands |
| Task runners and containers | Makefile, justfile, Dockerfile, compose files, `.tool-versions` | `make`/`just` targets with conventional names, `docker build`, `docker compose up` |

Workspaces come only from declarations (`package.json` workspaces, `pnpm-workspace.yaml`, Cargo `[workspace].members`, `go.work`, deno `workspace`), so fixtures and vendored packages are never mistaken for packages.

---

## Rules

| Check | Rules | Highlights |
| --- | :---: | --- |
| `structure` | 23 | title, description, install path and its position, usage, license and contributing pointers, table of contents (missing, unneeded, incomplete), empty sections, heading levels, length and GitHub's 500 KiB truncation, unclosed fences and managed blocks, required sections, workspace READMEs and monorepo index |
| `accuracy` | 9 | package scripts and deno tasks, make and just targets, package manager versus lockfile, license versus LICENSE and manifest, runtime versions versus engines and toolchain files, clone URL versus remote, pinned versions, missing paths, undocumented environment variables |
| `badges` | 16 | retired routes and dead hosts, malformed static badges (unescaped dashes, raw spaces, colors, styles), placeholders, tokens, wrong repository, missing or non-default-branch workflows, wrong package names, missing alt text, noise and badge walls, legacy routes, http, ignored parameters, unknown or duplicate icon IDs and invalid icon parameters |
| `media` | 6 | missing or weak alt text, missing and oversized images, unpaired dark and light images, web projects without a screenshot |
| `links` | 6 | broken relative links and anchors (including anchors in other Markdown files), absolute links into the same repository, weak link text, http links, empty links |
| `content` | 10 | placeholders, credentials, agent-addressed instructions, fences without a language, copy-hostile prompts, filler, marketing claims, time-sensitive wording, emoji headings, stripped inline styles |

Profile READMEs (an `owner/owner` repository or an organization's `profile/README.md`) skip install, usage, license, vanity-badge, and screenshot checks. Workspace package READMEs are not required to repeat the root install path.

Scores start at 100 and lose 25, 10, 5, 2, or 0.5 points per critical, high, medium, low, or info finding; grades are A (90+), B (80+), C (70+), D (60+), and F.

---

## Badges and icon rows

Static badges follow the shields.io grammar `https://img.shields.io/badge/<label>-<message>-<color>`: in the path, a literal `-` is `--`, `_` is `__`, and a space is `_` or `%20`; the last single-dash segment is the color (a named color, hex, or CSS color). Styles are `flat`, `flat-square`, `plastic`, `for-the-badge`, and `social`. The validator knows the retired routes (for example `/github/workflow/status/`, replaced by `/github/actions/workflow/status/<owner>/<repo>/<workflow-file>`) and dead badge hosts, and checks each badge's owner, repository, workflow file, and package name against the facts.

Tech-stack rows use `https://skillicons.dev/icons?i=<id,…>[&theme=dark|light][&perline=1-50]`. The service renders unknown IDs as empty slots instead of failing, so the engine validates every ID against the full icon list, resolves aliases (`ts`, `py`, `go`, `k8s`, …), and suggests the nearest ID for typos. Set `readme.stack: badges` to render static shields badges instead.

---

## Skills

| Skill | Purpose |
| --- | --- |
| `backstage-readme` | Route README work by project type and README health |
| `backstage-readme-create` | Draft a README from verified facts |
| `backstage-readme-audit` | Read-only audit against the newcomer rubric and the repository |
| `backstage-readme-modernize` | Bring a stale README in line with the project while preserving voice |
| `backstage-readme-badges` | Choose, build, and maintain informative badges |
| `backstage-readme-visuals` | Logo and hero, screenshots and recordings, Mermaid diagrams, icon rows, alt text |
| `backstage-readme-sync` | Keep managed blocks current; gate drift in quality runs and CI |
| `backstage-readme-monorepo` | Root package index and package READMEs |
| `backstage-readme-community` | LICENSE, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, templates, CHANGELOG |
| `backstage-readme-profile` | Personal and organization profile READMEs |

Enable them with `backstage skills enable --preset readme`. The `docs` preset includes the router, audit, and sync skills; `fullstack` includes the router.

---

## Integrations

- **Quality gate**: `readme.gate: true` adds a `readme` gate to `backstage quality run`.
- **CI**: with the gate on, `backstage ci init` adds a `backstage readme scan --json` step to the generated workflow.
- **MCP**: the read-only `readme_audit` tool (`kind`: `scan`, `facts`, `badges`, `rules`).
- **Sub-agent**: with `subagents: true`, `backstage-readme-reviewer` reads the README as a newcomer and checks it against the repository.
- **Skills**: `backstage-task` routes README requests to `backstage-readme`; `backstage-review` scans READMEs when a diff touches them or their manifests; `backstage-release` checks badges, commands, and managed blocks before a release; `backstage-document`, `backstage-document-audit`, and `backstage-document-sync` hand README work to the family; `backstage-brand-identity` hands approved marks to `backstage-readme-visuals`.

---

## Limits

- Commands are matched against manifests, not executed; runtime behavior needs `backstage quality run` or a manual run.
- External links and badge images are never fetched, so an upstream outage or a renamed package on a registry is not detected. Registry badges carry medium confidence because publication cannot be proven offline.
- Only Markdown READMEs are parsed; reStructuredText and plain-text READMEs are listed as not evaluated.
- Prose rules (filler, marketing claims, time-sensitive wording) are deliberately informational; tone needs a person.
