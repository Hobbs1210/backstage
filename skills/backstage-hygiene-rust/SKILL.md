---
name: backstage-hygiene-rust
description: Find dead Rust code and dependency drift - .rs files outside every crate target's module tree (never compiled), private free functions nothing calls, unused Cargo dependencies, and unused workspace dependencies - while protecting cfg features, proc macros, FFI exports, and trait impls. Use for Rust cleanup, cargo-machete/cargo-udeps/cargo-shear questions, or stale modules.
---

# Find dead Rust code and dependency drift

## When to use

Cleaning up a crate or Cargo workspace, trimming dependencies, finding files that were left behind after a module was removed, or preparing Rust candidates for `backstage-hygiene-cleanup`.

## Procedure

1. Run `backstage hygiene scan --check dead-code,dependencies --json` and read `languages.rust` plus findings for `orphaned-source-file`, `unused-symbol`, and `unused-dependency`.
2. `orphaned-source-file` is high confidence: the module tree is walked from every target (`src/lib.rs`, `src/main.rs`, `src/bin/*`, `examples/`, `tests/`, `benches/`, `build.rs`, and paths declared in `Cargo.toml`), following `mod` declarations, `#[path]`, inline modules, and `include!`. A file outside it is never compiled. Confidence drops to medium when macros generate modules or a `#[path]` target is missing.
3. `unused-symbol` covers column-zero private free functions with no other reference in the crate; anything with an attribute (`#[test]`, `#[no_mangle]`, `#[tokio::main]`, `#[cfg(...)]`) is skipped. The compiler is authoritative: run `cargo check --all-targets --all-features` and read `dead_code` and `unused_imports` warnings, which also cover methods, fields, and cfg-gated code.
4. For dependencies, check feature-only crates (enabling a feature or linking a native library without a `use`), proc-macro crates used through derives, and target-specific sections; record intentional ones in `[package.metadata.cargo-machete] ignored` (honored natively). Confirm with `cargo machete`, `cargo shear`, or `cargo +nightly udeps --all-targets` (compiles the crate).
5. Hand proven candidates to `backstage hygiene plan` and `backstage-hygiene-cleanup`; remove dependencies with `cargo remove`, then run `cargo build`, `cargo test`, and `cargo clippy` for every feature combination you ship.

## Gates and approvals

Read-only review. `cargo udeps` and `cargo check` run build scripts and proc macros, so run them only on trusted code; never run `cargo machete --fix` or `cargo shear --fix` outside a reviewed batch.

## Evidence and exit criteria

Candidate list with compiler or upstream confirmation, feature and target checks, and build, test, and clippy results after removal.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect cargo-machete` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene scan` walks crate module trees with a lifetime- and raw-string-aware lexer and parses Cargo.toml offline.
