<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="architecture.md">Architecture</a> · <a href="verification.md">Verification</a></p>

# Local Retrieval & Privacy

Choose a project or package with `--project` (or `--workspace`). Backstage ships an incremental native `bun:sqlite` + FTS5 intelligence store (`.backstage/store.sqlite`) with zero-download hybrid search, linked Git worktree overlays, provenance-tiered call tracing, precomputed depth-3 blast radius, framework contracts, and graded-fidelity `smart_context` — plus optional external `ripgrep`, `ast-grep`, `cocoindex-code`, and `codebase-memory-mcp` providers. All retrieval runs locally with strict secret/symlink exclusion.

| Mode | Engine / Prerequisite | Best For |
| --- | --- | --- |
| `hybrid` (built-in) | Native `bun:sqlite` FTS5 + zero-download dense vectors | Default conceptual + identifier search with query-shape alpha, identifier equivalence (`fooBar` ≡ `foo_bar`), generated-file demotion, source-over-test lift, and dedicated `docs` channel |
| `text` | `ripgrep` or bounded literal fallback | Fast exact identifier and phrase lookup |
| `regex` | `ripgrep` | Regular-expression search across eligible files |
| `structural` | `ast-grep` | Syntax-aware AST pattern matching across supported languages |
| `semantic` | Native hybrid or `cocoindex-code[full]==0.2.44` (local CPU) | Natural-language conceptual code search |
| `graph` | Native SQLite graph or optional `codebase-memory-mcp` | Provenance-tiered call tracing (`trace`), depth-3 blast radius & test targeting (`impact`), contracts (`contracts`), and community maps (`map architecture`) |

```sh
backstage index build --engine native
backstage index status
backstage search verify_access_token --mode hybrid
backstage context verifyAccessToken --budget 2000
backstage trace verifyAccessToken
backstage impact verifyAccessToken
backstage contracts --kind http_route
backstage map architecture
```

### Freshness & Live Overlays

The native store indexes the same eligible files as text search (secret-named files, private directories, `.gitignore` paths, `exclude` globs, generated output, and files over 512 KB are left out, inside or outside Git), plus content checks: a file that becomes binary or gains a secret is dropped from the store and reported under `filesUnindexed`. A file that fails to index is dropped too, listed under `failedPaths`, and the build reports `partial` instead of fresh.

`index status --engine native` and hybrid search use one freshness check: each eligible file's content hash (read through the `mtime` + `ctime` + size stat cache, so a same-size edit with a restored `mtime` is still caught) is compared with the store. The store is `missing` until a build runs, `stale` when any file was added, changed, or removed or the last build failed on a file, and `fresh` otherwise. Hybrid results carry this `freshness`; changed files (up to 2,000) are evaluated live and marked `live`, deleted files are never served, and when more files changed than the live overlay evaluates, search falls back to labeled source search. `--path` is applied inside the query, before the result limit.

### How Symbol Scoring Scales

Hybrid search scores symbols in two steps. Symbols whose canonical name equals the query (`fooBar` ≡ `foo_bar`) are always fetched through the `canonical_name` index. The vector channel then depends on how many symbols the store holds inside the `--path` scope:

| Constant | Value | Effect |
| --- | --- | --- |
| `FULL_SCAN_LIMIT` | 50,000 symbols | At or below this, every symbol vector is scored on each query (exact results). |
| `CANDIDATE_LIMIT` | 5,000 symbols | Above `FULL_SCAN_LIMIT`, only this many symbols are scored: the best BM25 matches in the `symbol_terms` index for the query's subwords. |

`symbol_terms` (store schema v3) holds, for each symbol, the identifier subwords of the same text its vector is built from (file path, name, signature, and body preview, split on camelCase, snake_case, and digits, plus stems), and the symbol's whole canonical name. A symbol is a candidate when any of its terms starts with a query subword. Builds and refreshes keep the index in step with `symbols`: rows for deleted, oversize, binary, secret-bearing, and failed files are removed with their symbols. The `--path` scope is applied inside the candidate query, before the cap.

Candidate mode returns the same scores and order as a full scan, except it leaves out symbols that share no subword with the query. Those symbols can only score through the 64-dimension hashed vector (feature-hash collisions and character trigrams), so they carry no lexical match. A query with no indexed subwords returns no vector-only symbol hits on a large store. Results report `symbolScan` (`full`, `candidates`, or `skipped` for `--channel docs`) and `symbolsScanned`, the stored symbol rows read beyond exact-name matches. A store built before v3 has its index tables rebuilt on the next `index build` or `index refresh` (memories and savings history are kept). Until then, read-only search on it always uses the full scan.

When run inside a linked Git worktree, Backstage detects the primary checkout (`git rev-parse --git-common-dir`), opens the primary `.backstage/store.sqlite` read-only, and evaluates only added/modified/deleted worktree files on the fly (honoring `exclude`) without duplicating the full index.

### Operator-vs-Repo Trust Separation

Cloned repositories cannot silently opt into local external binaries (`externalProviders.allowLocal`) or MCP local write tools (`localMcpWrite`). Those gates require explicit operator opt-in via `~/.config/backstage/preferences.yaml` or `BACKSTAGE_ALLOW_LOCAL_PROVIDERS=1` / `BACKSTAGE_ALLOW_MCP_WRITES=1`.

```mermaid
flowchart LR
  S["Eligible Source Files\n(secrets, symlinks & ignores excluded)"] --> N["Native Freshness Inventory\n(mtime + ctime + size cache)"]
  S --> SN["Isolated Filtered Snapshot\n(own Git root in .backstage/)"]
  SN --> G["Graph Engine\ncodebase-memory-mcp"]
  SN --> M["Semantic Engine\ncocoindex-code + local CPU model"]
  N --> F["Labeled Text Fallback\n(when external index is stale/absent)"]
```

For graph retrieval, `codebase-memory-mcp` must be on `PATH`. Backstage runs it against an isolated, filtered snapshot whose explicit project name includes the worktree fingerprint. Interpret returned nodes, calls, and architecture maps as candidates (dynamic edges and incomplete indexing can affect results) and verify with a compiler or native test suite. `impact` currently queries inbound callers for a symbol.

---

## Semantic Search (Local CPU)

The verified integration uses `cocoindex-code[full]==0.2.44` with local `sentence-transformers` on CPU. On a machine where you approve downloading the public model, cache its pinned revision locally via the Hugging Face CLI:

```sh
uv tool install 'cocoindex-code[full]==0.2.44'
hf download Snowflake/snowflake-arctic-embed-xs \
  --revision d8c86521100d3556476a063fc2342036d45c106f \
  --include '*.json' '*.txt' '*.safetensors'
backstage index build --engine semantic
backstage search 'parse project configuration' --mode semantic
```

The adapter honors `HF_HOME` and `HF_HUB_CACHE`, selects the pinned local snapshot, disables provider telemetry, and enforces offline model flags. Changed files, renames, or a different revision invalidate the inventory; rebuild with `backstage index refresh --engine semantic`. A stale or absent index falls back to labeled text search. `backstage index watch` performs three bounded refresh checks.

---

## Privacy & Storage Boundaries

> [!IMPORTANT]
> Search excludes symlinks, `.gitignore` paths, known secret filenames, private keys, common token patterns, caches, and build outputs. Secret detection is heuristic — add project-specific confidential paths to `exclude` in `backstage.yaml`, and review your AI client's own model data boundary separately.

- **Read-only status & search**: `index status` and `search` never mutate `.backstage/`. The native inventory stores path hashes with an `(mtime, ctime, size)` stat cache only during index builds.
- **Snapshot contents**: External provider snapshots and indexes hold plaintext source for eligible text files (including `.razor`, `.cshtml`, `.html`, `.css`, `.tf`, `.bicep`, `.yaml`, `.toml`, `.json`, `.sh`, `Dockerfile`, `Makefile`, and code files) under gitignored `.backstage/` state.
- **Retention & cleanup**: Backstage keeps the active snapshot plus the most recent `snapshotRetention` snapshots (default `2`, configurable in `backstage.yaml`).
  - Prune old snapshots: `backstage index prune --apply --approve DIGEST`
  - Clear freshness state (and materialized caches with `--all`): `backstage index clear [--all] --apply --approve DIGEST`
- **Disabled by design**: Cross-repository search, remote embeddings, and index publication are disabled.

