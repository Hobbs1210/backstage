---
name: backstage-hygiene-go
description: Find dead Go code - unexported package-level functions, types, variables, and constants nothing references (staticcheck U1000 rules), internal packages nothing imports, and direct go.mod requirements no package uses - while protecting interfaces, build tags, cgo exports, and go:linkname. Use for Go cleanup, U1000/deadcode questions, or go.mod tidying.
---

# Find dead Go code

## When to use

Cleaning up a Go module or monorepo, removing stale `internal/` packages, reviewing `go.mod` drift, or preparing Go candidates for `backstage-hygiene-cleanup`.

## Procedure

1. Run `backstage hygiene scan --check dead-code,dependencies --json` and read `languages.go` plus findings for `unused-symbol`, `unused-package`, and `unused-dependency`.
2. `unused-package` flags an `internal/` package that no package in any module of the repository imports. Go allows any package under the parent of `internal/` to import it, including nested modules (a `go.mod` in a subdirectory, `go.work` workspaces), so imports from every module count, and the finding is high confidence only in a single-module repository without `go.work`; otherwise it is low confidence because replace directives and workspaces outside the scan may import it. A work-in-progress package someone is about to wire in is also not dead.
3. `unused-symbol` follows staticcheck U1000: exported identifiers in library packages and all methods are treated as used, iota constant groups are skipped, and `//go:linkname`, `//export`, and `//lint:ignore`/`//nolint` comments keep identifiers alive. Files for every build tag are read together, so an identifier used only on another platform stays alive; still check `//go:build` constraints and `go:generate` outputs before deleting.
4. For `unused-dependency`, run `go mod why -m <module>`; remove with `go mod tidy` only after the code that imported it is gone, and review the `go.mod`/`go.sum` diff.
5. Confirm with the upstream analyzers when installed: `staticcheck -checks U1000 ./...` (type-aware, also finds unused methods and fields) and `deadcode ./...` (whole-program reachability from `main`).
6. Hand proven candidates to `backstage hygiene plan` and `backstage-hygiene-cleanup`, then run `go build ./...`, `go vet ./...`, and `go test ./...` for every relevant `GOOS`/`GOARCH` and build tag.

## Gates and approvals

Read-only review. `go mod tidy` is an edit, not a report; run it only inside a reviewed batch. Exported identifiers in library modules may have external consumers; do not remove them without the owner's decision.

## Evidence and exit criteria

Candidate list with U1000/deadcode confirmation, build-tag and reflection checks, and build, vet, and test results after removal.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect staticcheck` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene scan` reads package declarations, imports, and go.mod offline without compiling.
