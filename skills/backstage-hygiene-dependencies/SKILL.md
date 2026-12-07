---
name: backstage-hygiene-dependencies
description: Audit unused, unlisted, misplaced, and duplicated dependencies across npm workspaces, Cargo, Go modules, Python, and NuGet, and prove each removal with the package manager and a clean install. Use when asked to remove unused packages, find undeclared imports, slim a lockfile, or check that a published library does not import devDependencies.
---

# Audit unused, unlisted, and misplaced dependencies

## When to use

Dependency cleanups, supply-chain reduction, monorepo hoisting problems, "works on my machine" imports, preparing a library release, or reviewing a change that adds or removes packages.

## Procedure

1. Run `backstage hygiene scan --check dependencies --json` and group findings: `unlisted-dependency` (imported but undeclared; breaks under strict installs), `dev-dependency-in-production` (published code imports a devDependency), `unused-dependency` / `unused-dev-dependency`, `duplicate-dependency`, and .NET `unused-package-reference` / `unused-project-reference`.
2. Fix unlisted and misplaced dependencies first; they are latent breakage, not waste.
3. For each unused candidate, gather evidence the scanner cannot see: ask the package manager why it is installed (`npm explain <pkg>`, `pnpm why`, `yarn why`, `bun pm ls`, `cargo tree -i <crate>`, `go mod why -m <module>`, `pip show`/`uv tree`, `dotnet list package --include-transitive`), and check config files that load plugins by short name, CI and hook scripts, generated code, build-only assets, and platform-specific optional dependencies.
4. Treat existing suppressions (`hygiene.ignoreDependencies`, knip `ignoreDependencies`, `[package.metadata.cargo-machete] ignored`) as evidence of intent; do not remove them without asking.
5. Remove only through the package manager (`npm uninstall`, `cargo remove`, `go mod tidy` after code removal, `uv remove`, `dotnet remove package`) inside a reviewed `hygiene-cleanup` batch. A transitive copy can mask a broken removal, so require a clean install, build, and tests, and a lockfile diff that shows only the intended removal. Check production-only installs separately.
6. Route ecosystem detail to the specialists: Python (DEP001-DEP005 equivalents) `backstage-hygiene-python`, Go modules `backstage-hygiene-go`, Cargo and workspace dependencies `backstage-hygiene-rust`, NuGet `backstage-hygiene-dotnet`, Maven/Gradle `backstage-hygiene-jvm` (build-tool analysis only).
7. Confirm with the upstream analyzers when installed: `knip --reporter json --no-progress`, `fallow dead-code --format json --quiet --no-cache`, `cargo machete`, `deptry .`, or `dotnet-unused <sln> --unused-packages --format json`.

## Gates and approvals

Read-only review. Dependency removal runs only in a reviewed batch from `backstage hygiene plan`; installs run lifecycle scripts and need network approval, bounded timeouts, and a lockfile diff review. Never upgrade versions as part of a removal.

## Evidence and exit criteria

Per-package decision (remove, keep with reason, move, declare) with the package-manager explanation, clean-install and build results, and the lockfile diff summary.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect rusticstack-skills` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene scan --check dependencies` checks npm manifests (imports, binaries in scripts and CI, config plugin names, peer dependencies), Cargo (cargo-machete heuristic), go.mod requirements, Python manifests (low confidence), and csproj references offline.
