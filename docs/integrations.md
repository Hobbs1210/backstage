<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="skills.md">Skills &amp; Presets</a> · <a href="verification.md">Verification</a></p>

# Clients & Upstream Dependencies

Use `backstage registry inspect <id>` to inspect any entry's pinned source URL, recorded license, upstream skill paths, and native manifests. The 68-entry registry resolves against primary repository metadata and skill manifests. Because a source commit and an independently released package version describe different artifacts, always inspect the npm shrinkwrap for package integrity and review the license at the pinned path before commercial or redistribution use.

---

## Project Clients

| Client | Local Skill Path | Instructions / Rules | Optional MCP Config (`localMcp: true`) |
| --- | --- | --- | --- |
| **Codex** | `.agents/skills/` | `AGENTS.md` | `.codex/config.toml` |
| **Claude Code** | `.claude/skills/` | `CLAUDE.md` | `.mcp.json` |
| **Google Antigravity** | `.agents/skills/` | `.agents/rules/backstage.md` | `.agents/mcp_config.json` |
| **GitHub Copilot** | `.github/skills/` | `.github/copilot-instructions.md` | `.vscode/mcp.json` (`servers`) |
| **GitHub Copilot CLI** | `.github/skills/` | `.github/copilot-instructions.md` | `.copilot/mcp-config.json` |
| **Cursor** | `.cursor/skills/` | `.cursor/rules/backstage.mdc` | `.cursor/mcp.json` |
| **Windsurf** | `.windsurf/skills/` | `.windsurf/rules/backstage.md` | `.windsurf/mcp_config.json` |
| **OpenCode** | `.opencode/skills/` | `AGENTS.md` | `opencode.json` (`mcp`) |
| **Gemini CLI** | `.gemini/skills/` | `GEMINI.md` | `.gemini/settings.json` |
| **Zed** | `.agents/skills/` | `.rules` | `.zed/settings.json` (`context_servers`) |
| **Cline** | `.clinerules/skills/` | `.clinerules/backstage.md` | `.cline/mcp_settings.json` |
| **Continue** | `.continue/skills/` | `.continue/rules/backstage.md` | `.continue/mcpServers/backstage.json` |
| **Kiro** | `.kiro/skills/` | `.kiro/steering/backstage.md` | `.kiro/settings/mcp.json` |
| **Kilo Code** | `.kilocode/skills/` | `.kilocode/rules/backstage.md` | `.kilocode/mcp.json` |
| **Aider** | `.agents/skills/` | `CONVENTIONS.md` | `.aider.mcp.json` |
| **Kimi CLI** | `.kimi/skills/` | `AGENTS.md` | `.kimi/mcp.json` |

### Local Read-Only MCP (`backstage mcp serve` & `backstage daemon start`)

Set `localMcp: true` in trusted project config, preview `backstage sync`, and apply to opt into Backstage's read-only stdio MCP server (`2025-03-26` / `2024-11-05`) or start the loopback-only HTTP daemon (`backstage daemon start`, serving Streamable HTTP `/mcp`, `/v1/*` JSON/BCX REST, `/v1/events` SSE, and the offline Graph Explorer Web UI at `/`):

- **19 read-only tools (default)**: `smart_context`, `search_source`, `search_docs`, `project_scan`, `trace_symbol`, `impact_analysis`, `map_architecture`, `workflow_status`, `route_task`, `quality_report`, `registry_inspect`, `audit_config`, `compliance_scan`, `hygiene_scan`, `spec_status`, `readme_audit`, `recall_memory`, `response_slice`, and `analyze` (with 4 operator-opt-in local write tools: `store_memory`, `refresh_index`, `record_feedback`, `lsp_enrich`).
- **MCP resources**: `backstage://config`, `backstage://scan`, `backstage://tasks`, `backstage://quality`, and the `backstage://skills/{name}` template.
- **MCP prompts**: all 121 `backstage-*` workflows with an optional `scope` argument.
- **Generated repo skills & sub-agents**: Enable `generatedSkills: true` (emits per-boundary repo `SKILL.md` files, canonical `AGENTS.md` routing table, and `@AGENTS.md` in `CLAUDE.md`) and `subagents: true` (emits scoped read-only `backstage-explore`, `backstage-impact`, `backstage-privacy-reviewer`, `backstage-accessibility-reviewer`, `backstage-hygiene-reviewer`, `backstage-spec-reviewer`, and `backstage-readme-reviewer` sub-agents for Claude, Copilot, and strict 4-key Codex TOML).

See the full protocol details in [CLI & Local MCP Reference](cli.md#local-mcp-server-backstage-mcp-serve).

### Host Adapter Notes

- Each adapter emits tailored instruction headers inside its bounded managed section (Cursor MDC `alwaysApply: true`, Windsurf `trigger: always_on`, Copilot `applyTo: "**"`, and host skill directory notes).
- Reload the client, inspect its tool/resource/prompt list, and issue a known fixture query to confirm activation. A generated config file alone does not verify an authenticated host session.
- Backstage only writes Git hooks when explicitly requested via `backstage hooks init --apply --approve DIGEST` (and defers with advisory snippets when `.husky`, `lefthook.yml`, or `.pre-commit-config.yaml` is present).
- The standalone Antigravity editor has different native plugin and fresh-context reviewer support: [Antigravity rules](https://antigravity.google/docs/rules) · [Skills](https://antigravity.google/docs/skills) · [MCP](https://antigravity.google/docs/mcp) · [Plugins](https://antigravity.google/docs/build-plugins).

---

## Full Plugins

Run `backstage plugins list` to see all plugin-capable pinned entries (including `egm`, `superpowers`, `dotnet`, `vercel`, `astryx`, `mattpocock-skills`, and `interview-me`), and `backstage plugins plan <id> --agent <client>` to inspect marketplace and CLI activation details.

- **Codex + EGM**: A compatible Codex CLI can register a pinned marketplace and install the complete plugin via `backstage plugins install egm --agent codex --apply --approve DIGEST`. Existing registrations remain under their original ownership. Review partial progress if the second step fails, and verify personas, standards, and independent review capability in a fresh client session.
- **Claude Code & Antigravity**: `plugins plan` reports native activation instructions and runtime limitations. A partial skill copy cannot provide a full plugin's resources. See [EGM harness guide](https://github.com/google/elephant-goldfish-model/blob/41e31c5b748f8cfabd3a4c8030c2a5c6b8dbffaf/docs/harnesses.md) and [Superpowers](https://github.com/obra/superpowers).

---

## Stage a Portable Dependency

1. Run `backstage install skills`, review its exact npm lock and scope, and repeat with `--apply --approve DIGEST`.
2. Inspect the upstream entry (`backstage registry inspect <id>`) and obtain a local checkout at the exact recorded SHA.
3. Run `backstage dependencies stage web-quality --skill performance --from PATH_TO_CHECKOUT`. Review the files, source, and digest, then repeat with `--apply --approve DIGEST`.
4. Add `web-quality` to `dependencies` in `backstage.yaml`, preview `backstage sync`, and apply. Backstage verifies the installed skill from an isolated Vercel skills CLI staging run with telemetry disabled and preserves bundled references and license text.
5. Remove the dependency and run `backstage sync --apply` to remove owned host files. Name collisions across origins halt installation before overwriting either skill.

The isolated npm installer supports **skills**, **CSpell**, **markdownlint-cli2**, **Playwright CLI**, and **Mermaid CLI** using pinned transitive locks with lifecycle scripts disabled. Browser binaries, PDF engines, native executables, .NET profiling tools, hosted Microsoft Learn, Grounded Docs, and deep security audits require their documented operator setup. No hosted SQL connector is configured.

---

## Brand Identity

Use `backstage workflows inspect brand-identity` for logos, typography, or color palettes. The upstream skill compares identity concepts, measures contrast and small-size legibility, and exports guidelines for the approved direction. It requires Python 3.10+ and a Chromium-based browser (upstream recommends `uv` for Python dependencies).

Install the full bundle from the pinned checkout so scripts, references, and compressed language data are preserved:

```sh
git clone https://github.com/fatihaydost/brand-identity-skill.git
git -C brand-identity-skill checkout --detach f58b2a497c8486ef841402ac71169d5972631ff2
cd /path/to/your-project
npx skills@1.10.0 add /path/to/brand-identity-skill --skill brand-identity --agent codex claude-code antigravity --copy --yes
```

Keep the `--agent` values for the clients you use. Codex and Antigravity share `.agents/skills/brand-identity`; Claude Code uses `.claude/skills/brand-identity`. Backstage tracks the pin when `brand-identity` is listed in `backstage.yaml` `dependencies`.

Verify prerequisites with `python3 .agents/skills/brand-identity/scripts/brand.py check` (or `.claude/skills/...` for Claude Code). The first run may resolve packages through PyPI, and identity work can download font metadata or visit user-supplied URLs. [Pinned upstream documentation and MIT license](https://github.com/fatihaydost/brand-identity-skill/tree/f58b2a497c8486ef841402ac71169d5972631ff2)

---

## Dimensional Drawing

Use the static `dimensional-drawing` skill when a component needs a technical handoff sheet (for example, showing a settings dialog's scrim layer, viewport margins, and inset radii). Measure from the component or its running story and mark unknowns as `[TBD]`. The `backstage-component` workflow routes to this skill when dimensional specs are requested.

Follow [Stage a portable dependency](#stage-a-portable-dependency) with the pinned upstream checkout:

```sh
git clone https://github.com/enesozturk/dimensional-drawing.git /path/to/dimensional-drawing
git -C /path/to/dimensional-drawing checkout --detach 5c457437c8c83524308aad3b7443e81adcc13153
backstage dependencies stage dimensional-drawing --skill dimensional-drawing --from /path/to/dimensional-drawing
```

Repeat with `--apply --approve DIGEST`, add `dimensional-drawing` to `backstage.yaml` `dependencies`, and run `backstage sync --apply`. The bundle includes the original MIT license and two example HTML sheets (which request Arimo from Google Fonts and declare local sans-serif fallbacks). [Pinned upstream skill and examples](https://github.com/enesozturk/dimensional-drawing/tree/5c457437c8c83524308aad3b7443e81adcc13153/skills/dimensional-drawing)

---

## Compliance, Privacy, and Accessibility References

Five pinned references back the `privacy`, `compliance`, and `accessibility` profiles and the first-party skills that cite them. Their content stays in the source repositories; Backstage's skills, scanners, and fact base are original. Each entry was reviewed at the recorded commit, and every pin was confirmed against the live remote with `git ls-remote`. Staging is disabled for all five until a staging run is observed, so `backstage dependencies stage` refuses them.

| Registry ID | Source and pin | License | Staging policy |
| --- | --- | --- | --- |
| `accessibility-agents` | [Community-Access/accessibility-agents](https://github.com/Community-Access/accessibility-agents/tree/44594ff1f61b8c8ff3fd1a26dd6744655a9204dd/accessibility-agents) at the build commit listed by [awesome-copilot](https://awesome-copilot.github.com/plugin/accessibility-agents/) | MIT | Full plugin with hooks and a bundled MCP server; remote document tools can upload files. Review isolation before a native install (`backstage plugins plan accessibility-agents --agent <client>`). |
| `privacy-compliance` | [PGScully/privacy-compliance](https://github.com/PGScully/privacy-compliance/tree/16fac7878fed0446b99da7cd52878309ed7f39e4) | MIT (license file inside the skill directory) | Reference content; staging not yet exercised. |
| `jpeetz-skills` | [JPeetz/agent-skills compliance-legal](https://github.com/JPeetz/agent-skills/tree/de425b41b0fd234b0909a565a1d4c3023223aedc/skills/compliance-legal) | Per-skill MIT, no repository license | Reference only; independent review found dated citations and a scanner that echoes matched personal data. |
| `site-risk-check` | [kobimantzur/agent-skills](https://github.com/kobimantzur/agent-skills/tree/7ac0ce9d4d520bf0387d3da3646a1a4c0a792ee0) | MIT | Bundles a network-fetching scanner; run only against sites you own. |
| `compliance-auditor` | [FuzulsFriend/compliance-auditor](https://github.com/FuzulsFriend/compliance-auditor/tree/1ae483b2aa6a53111078eccfe8c9b1a786d70099) | Modified MIT text (`NOASSERTION`) | Reference only; the upstream workflow edits pages, writes host memory, and pushes commits. |

Enable the matching guidance with `backstage profiles enable privacy` (or `compliance`, `accessibility`) and preview `backstage sync`; the lock records each pinned source. Host activation of these upstreams has not been verified.

## Codebase Hygiene References

Twelve pinned references back the `hygiene` and `migrations` profiles and the `backstage-hygiene-*` skills. Backstage never runs them for you: `backstage hygiene tools` reports which are installed and the bounded read-only command to run through a reviewed quality gate, and the native `backstage hygiene` engine covers the same ground offline. Every entry is reference-only (`allowStage: false`).

| Registry ID | Source and pin | License | Staging policy |
| --- | --- | --- | --- |
| `knip` | [webpro-nl/knip](https://github.com/webpro-nl/knip/tree/2e9ee8c63c3d3b66801bdff9ee65e3fcc805d8f9) | ISC | Executes project config files; `--fix`, `--fix-type`, and `--allow-remove-files` each enable fix mode and the last deletes files. Use a pinned project-local install, report mode only. |
| `fallow` | [fallow-rs/fallow](https://github.com/fallow-rs/fallow/tree/c9913631b013684f7cded00de1db069d3effb1a7) | MIT (shipped skills carry frontmatter only) | Ships active Claude hooks and an MCP server with destructive and networked tools; never stage `.claude/`, `.codex/`, `.agents/`, or `server.json`, and do not run `fallow agent install`. |
| `jscpd` | [kucherenko/jscpd](https://github.com/kucherenko/jscpd/tree/45390947bd3c77ed2c0a9a5863852197505a6821) (v5 Rust binary) | MIT | Upstream skills use unpinned `npx`; `--semantic-download` fetches a large model. |
| `atlas` | [ariga/atlas](https://github.com/ariga/atlas/tree/ebac23a152204aef7b769e7239a27e4fb53e9026) | Apache-2.0 source; standard binary under the Atlas MSA | Skills drive live and Docker dev databases and gate lint/test/drift behind `atlas login`; prefer the community build. See [Atlas](hygiene.md#atlas). |
| `dotnet-unused` | [mkokkerametla/dotnet-unused](https://github.com/mkokkerametla/dotnet-unused/tree/607530859237e2b98b5fd525889b59fe49717a1e) | MIT | Loading a solution runs MSBuild logic, analyzers, and source generators; `--fix` rewrites files. Trusted code only. |
| `dead-code-cleanup` | [nanzhi84/dead-code-cleanup](https://github.com/nanzhi84/dead-code-cleanup/tree/96adafb91de313b6b7324baf8203cf5f3c6b6ed0) | MIT | Reference only: its script creates branches and worktrees in the target repo and the skill deletes code and pushes by default. |
| `codebase-hygiene-skills` | [Dudude-bit/codebase-hygiene-skills](https://github.com/Dudude-bit/codebase-hygiene-skills/tree/389c74d61a3e8119a3b5bd22fd85d0dc1e86588b) | MIT (holder kirillinakin) | Markdown-only and approval-gated, but staging is not yet exercised; never run `scripts/release.sh`. |
| `vulture` | [jendrikseipp/vulture](https://github.com/jendrikseipp/vulture/tree/5a68d467e78b35c57258e09a06db9573f6440938) | MIT | Operator-installed CLI; name-based, so framework names belong in a whitelist file. |
| `deptry` | [fpgmaas/deptry](https://github.com/fpgmaas/deptry/tree/258e669be6b6ae05825ef63cb31f6df4b1bd14df) | MIT | Operator-installed CLI; reads metadata from the active virtualenv. |
| `staticcheck` | [dominikh/go-tools](https://github.com/dominikh/go-tools/tree/8371db75e9daf10073dc2ba684c2a24a1d6ead95) | MIT | Operator-installed CLI; type-checks packages (U1000 for unused code). |
| `cargo-machete` | [bnjbvr/cargo-machete](https://github.com/bnjbvr/cargo-machete/tree/0d7b0dba9fa90eff25b0af9b787bd31f1062e10a) | MIT | Operator-installed CLI; `--fix` edits Cargo.toml. |
| `rusticstack-skills` | [RusticStack/skills](https://github.com/RusticStack/skills/tree/a67c23eb342bdbc5f93788d06a612cf78eb5f372) | MIT | Reference only: deletes after a single upfront question and reinstalls packages over the network; four of five skills report no trial run. |

Enable the matching guidance with `backstage profiles enable hygiene` (Atlas joins automatically through the detected `migrations` profile, and `selected()` adds knip/fallow for JS/TS stacks, vulture and deptry for Python, staticcheck for Go, cargo-machete for Rust, and dotnet-unused for .NET); `backstage plugins plan atlas --agent <client>` and `backstage plugins plan codebase-hygiene-skills --agent <client>` show native plugin routes for review.

## Spec-Driven Development References

Six pinned references back the `spec`, `openspec`, and `spec-kit` profiles and the `backstage-spec-*` skills. Backstage's skills and the native `backstage spec` engine are original; upstream content stays in its source repository, and Backstage never runs upstream CLIs or scripts. Shallow clones on 2026-12-04 recorded each commit (Superpowers was already pinned at its current head), and each repository was reviewed read-only at that commit. Every entry is reference-only (`allowStage: false`).

| Registry ID | Source and pin | License | Staging policy |
| --- | --- | --- | --- |
| `openspec` | [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec/tree/7413e4142d8e1639f03dd718f654b771cc2b874d) | MIT | Skills drive the `openspec` CLI, whose documented install is unpinned `npx openspec@latest`, and archive rewrites the specs of record. Backstage validates and archives the same delta grammar natively. |
| `spec-kit` | [github/spec-kit](https://github.com/github/spec-kit/tree/2a559c5e4517902884f021ca1b0d2cbfd6226c09) | MIT | No portable skill bundle: `specify init` renders command templates per agent, and helper scripts create branches and directories and run extension hooks. |
| `bmad-method` | [bmad-code-org/BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD/tree/c978bf8542c3f13f734dc70356266d40514c3a94) (v7) | MIT; `TRADEMARK.md` excludes the BMad names from the grant | Skills depend on module records, layered TOML configuration, and Python helpers installed by the external `npx` installer. Backstage does not use the BMad names. |
| `mattpocock-skills` | [mattpocock/skills](https://github.com/mattpocock/skills/tree/e4d08bbd9e963d9c2ffabefe892a6b2e7f3d1ed1) | MIT | Native Claude plugin (`backstage plugins plan mattpocock-skills --agent claude`); skills compose with each other, the setup skill writes tracker configuration, and `implement-spec` dispatches background sub-agents in worktrees. |
| `interview-me` | [Sorbh/interview-me](https://github.com/Sorbh/interview-me/tree/ad9e1a886396095989d05381519bc479df01db87) | MIT | Native Claude plugin (`backstage plugins plan interview-me --agent claude`); Claude Code specific, reads issues through `gh`, writes git-tracked interview state, and can post to the issue. |
| `superpowers` | [obra/superpowers](https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7) | MIT | Native plugin across hosts; its session-start hook injects the bootstrap skill. |

`backstage scan` detects the `openspec` and `spec-kit` profiles from their layouts, and `selected()` pins the matching reference. Enable all six with `backstage profiles enable spec`. Host activation of these plugins has not been verified. See [Spec-Driven Development](spec-driven.md).

---

## Backstage 2 Provider References

These 13 sources were added for [Orchestration](orchestration.md). Pins, licenses, license files, manifests and skill paths were confirmed on 2026-12-07 by `git ls-remote` and shallow clones of the pinned commits (nothing was executed); the full record is in [`backstage-2/upstream-inventory.json`](backstage-2/upstream-inventory.json). None of them has been installed or run by Backstage. Inspect any entry with `backstage registry inspect <id>`.

| ID | Role | License | Staging | Cautions |
| --- | --- | --- | --- | --- |
| `agent-reach` | Shared research provider (`agent-reach` CLI) | MIT | No | Install pinned with `uv tool install git+https://github.com/Panniantong/Agent-Reach@<revision>`; the PyPI package of the same name is a different project. Login channels copy browser cookies, so they are operator opt-in. Web search uses Exa's hosted MCP |
| `mirofish` | Simulation provider candidate | AGPL-3.0 | No | Needs an OpenAI-compatible LLM API and Zep Cloud; Python 3.11–3.12 backend, Vue frontend |
| `mirofish-local` | Simulation provider candidate | AGPL-3.0 | No | Default branch is a feature branch; inactive since 2026-03; "local" Graphiti mode still calls remote LLM and embedding APIs by default |
| `go-mirofish` | Simulation provider candidate | AGPL-3.0 | No | Go gateway fork; Docker; LLM and Zep keys on the default path, Ollama documented |
| `emil-skills` | Motion skills: `emil-design-eng`, `improve-animations`, `review-animations` only | MIT | Yes (the three skills) | The other 18 upstream skills are intentionally not registered |
| `strix` | Authorized security assessment (`strix` CLI) | Apache-2.0 | No | Needs running Docker and an LLM key; telemetry is on by default upstream (Backstage forces `STRIX_TELEMETRY=0`); authorized targets only; its offensive skills are not exposed |
| `godot` | Game engine | MIT | No | Built-in Jolt since 4.4; verify the editor and export-template version |
| `jolt-physics` | Physics reference | MIT | No | Prefer Godot's built-in Jolt; no duplicate plugin by default |
| `terrain3d` | Heightmap terrain (GDExtension) | MIT | No | Requires Godot 4.6 or later |
| `godot-voxel` | Voxel worlds | MIT | No | Primary edition is a custom engine build; the GDExtension edition is newer and less tested |
| `effekseer` | VFX tooling | MIT | No | Upstream says master is a development branch; the pin is a reference, not a production build |
| `effekseer-godot4` | Effekseer runtime for Godot 4 | MIT | No | Effekseer core is a submodule; a build pin needs its revision too |
| `lemo-opuscar` | Creative media (Claude plugin) | NOASSERTION (code MIT, docs and prompts CC-BY-NC-4.0, films CC-BY-4.0) | No | "Built for Claude… Other models may not reproduce the styles well"; the plugin's setup fetches upstream `main` at runtime, so the pin does not control what runs; needs Node 20+, ffmpeg 7+, Python 3.11+ |

The `egm` pin (`41e31c5`) is 14 commits behind upstream (`ca1b27a`, which changes every skill and adds `egm-in-chat`). It is kept until the newer revision is verified, because the registry revision and its integration evidence must change together.
