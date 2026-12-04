---
name: backstage-cli
description: Zero-schema CLI guide for Backstage code intelligence, hybrid search, blast-radius impact, durable memories, architecture checks, and token savings without loading MCP tool schemas.
---

# Backstage CLI (Zero-Schema Mode)

Use this skill when working in a shell-enabled coding agent without paying MCP `tools/list` schema overhead. All read commands are non-mutating and support `--json`.

## Core Retrieval & Context

1. Build or incrementally refresh the local SQLite code intelligence index:
   ```sh
   backstage index refresh --apply --json
   ```
2. Assemble graded-fidelity context (focus source + 1-hop signatures + distant outline + blast radius + linked memories) under one token budget:
   ```sh
   backstage context "<query or symbol>" --budget 2400 --json
   ```
3. Hybrid lexical + semantic search (default-on, zero download, worktree-aware):
   ```sh
   backstage search "<query>" --mode hybrid --limit 15 --json
   backstage search "<query>" --mode docs --limit 10 --json
   ```
4. Trace callers/callees with provenance tiers (`lsp`/`ast`/`heuristic`) and `nameOnlyCandidates`:
   ```sh
   backstage search "<symbol>" --mode graph --operation trace --json
   ```
5. Compute blast radius, affected files, test targets, and untested symbols:
   ```sh
   backstage search "<symbol or path>" --mode graph --operation impact --json
   ```
6. Inspect extracted HTTP routes, env vars, GraphQL/gRPC/ORM/K8s contracts:
   ```sh
   backstage contracts --query "<filter>" --json
   ```

## Guardrails, Memory & Savings

- Enforce declarative `architecture:` rules from `backstage.yaml`:
  ```sh
  backstage architecture check --json
  ```
- Find dead code, unused or unlisted dependencies, duplication, unsafe migrations, and leftover debt, then order removals into a reviewed plan:
  ```sh
  backstage hygiene scan --json
  backstage hygiene plan --json
  ```
- Check spec-driven changes: layouts, active changes, open tasks, structure, and consistency (Backstage, OpenSpec, and Spec Kit layouts):
  ```sh
  backstage spec status --json
  backstage spec validate <change> --json
  backstage spec analyze <change> --json
  ```
- Audit `AGENTS.md`, `CLAUDE.md`, rules, and hook runtimes against the live repo:
  ```sh
  backstage audit-config --json
  ```
- Recall or record durable symbol/file-linked memories (and git-committed team notebook entries):
  ```sh
  backstage memory query "<topic>" --json
  backstage memory store --kind decision --title "..." --body "..." --anchor src/foo.ts
  ```
- Inspect conservative local token savings:
  ```sh
  backstage savings --json
  ```
