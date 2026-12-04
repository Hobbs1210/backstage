---
name: backstage-hygiene-dead-code
description: Find unused files, unused exports and types, unreferenced private members, unresolved imports, and runtime import cycles, then prove each candidate is dead before it reaches a removal plan. Use when asked to find dead code, unused files or exports, orphaned modules, or why a module is still bundled.
---

# Find unused files, exports, and members

## When to use

Auditing a repository for code nothing reaches; investigating an unresolved import or circular dependency; or preparing candidates for `backstage-hygiene-cleanup`. Native coverage: JS/TS module graph (unused files, exports, types, imports, cycles), Python (modules, imports, definitions), Go (unexported identifiers, internal packages), Rust (orphaned module files, private functions), and C#/Java/Kotlin private members. Hand language-specific confirmation to `backstage-hygiene-python`, `backstage-hygiene-go`, `backstage-hygiene-rust`, `backstage-hygiene-dotnet`, or `backstage-hygiene-jvm`.

## Procedure

1. Run `backstage hygiene scan --check dead-code --json`. Check `javascript.packages[].entrySource`: `manifest` means entries came from package.json `main`/`exports`/`bin`; `convention` means only framework or filename conventions were found (findings drop to low confidence); `none` means unused-file detection was skipped for that package. Declare missing entries in `knip.json` or `hygiene.entries` instead of ignoring findings. Read the `Not read (...)` lines in `notEvaluated`: files the walker skipped (larger than 512 KB, credential-named, private configuration directories) can reference code, so unused findings they could cover are capped at medium or low confidence and say "not conclusive".
2. Fix `unresolved-import` findings first: an unresolved import hides reachability, so files behind it look dead.
3. For every `unused-file`, build a liveness record before calling it dead. Search the path and basename (`backstage search "<basename>" --mode text`), then check each channel: dynamic `import()`/`require()` with built paths, `import.meta.glob`/`require.context`, framework conventions and auto-imports, package scripts, CI, Dockerfiles, IaC, configs, other platforms or build configurations, rarely run jobs, docs that act as code (MDX), and consumers outside the repository. A blank channel means keep.
4. Re-run after removing files: exports stay "used" while any file imports them, even a dead one. Then review `unused-export` and `unused-type`. Keep public API (package entry exports, `@public`/`@beta`/`@internal` tags), exports consumed by declaration files, and anything reached through decorators, reflection, or string-built names.
5. Treat `unused-private-member` (C#, Java, Kotlin) and `unused-symbol` (Python, Go, Rust) as leads: confirm with the compiler-grade analyzer (IDE0051/IDE0052, PMD/detekt, vulture, staticcheck U1000, `cargo check`) and check XAML, Razor, serializers, decorators, and reflection before acting. `unused-import` (JS/TS, Python) and `orphaned-source-file` (C#, Rust) are higher confidence. `unused-package` flags Go `internal/` packages nothing imports.
6. For `circular-dependency`, decide whether to break the cycle (extract shared code into a leaf module) or record it; type-only and dynamic imports are already excluded.
7. Confirm with the upstream analyzer when installed: `knip --reporter json --no-progress` (executes project config files) or `fallow dead-code --format json --quiet --no-cache` (static). Never pass `--fix`, `--fix-type`, or `--allow-remove-files` to knip during review; each one enables fix mode.
8. Hand proven candidates to `backstage hygiene plan` and `backstage-hygiene-cleanup`.

## Gates and approvals

Read-only discovery. Do not delete or un-export anything here; removal requires a reviewed plan digest under a critical `hygiene-cleanup` task. Classify each candidate as proven unused, live through indirect use, public surface, or deliberate artifact (DO-NOT-DELETE markers, reference implementations, ops tools).

## Evidence and exit criteria

Candidate list with rule, confidence, liveness record per channel, the upstream analyzer result (or "unavailable"), and items kept with what would settle them.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect knip` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene scan --check dead-code` builds the import graph natively from package.json entries, tsconfig paths, framework conventions, scripts, HTML entries, and globs.
