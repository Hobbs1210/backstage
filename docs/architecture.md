<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="operations.md">Setup &amp; Operations</a> · <a href="implementation.md">Implementation</a> · <a href="verification.md">Verification</a></p>

# Architecture & Decisions

The Backstage CLI validates arguments, resolves layered configuration, and scans the target project. Discovery inspects eligible manifests, lockfiles, project scripts, and framework signals. Registry selection composes detected and explicit profiles, each client adapter emits desired instructions, portable skills, and optional MCP entries, and the transaction engine reconciles those desired entries against the local ownership ledger and live filesystem.

```mermaid
flowchart TD
  CLI["CLI Argument & Schema Validation"] --> Scan["Project Discovery\nmanifests · lockfiles · scripts · signals"]
  Scan --> Resolve["Registry & Profile Composition\n50 profiles · 121 skills · 55 pinned sources"]
  Resolve --> Adapters["Client Adapters (8 AI Clients)\nbounded instructions · skills · sub-agents · optional MCP"]
  Adapters --> Plan["Read-Only Plan\nSHA-256 content diff vs ledger & disk"]
  Plan -->|--apply| Lock["Acquire .backstage/writer.lock"]
  Lock --> Journal["Write-Ahead Journal\nbackup prior state"]
  Journal --> Rename["Atomic Same-Directory Rename"]
  Rename --> Ledger["Update Local Ownership Ledger"]
```

---

## ADR 1 — Separate Discovery, Planning, and Mutation

A read-only plan compares desired contents and SHA-256 hashes against disk without modifying files. Applying a plan acquires a per-project exclusive writer lock (`.backstage/writer.lock`), re-checks live file contents before replacement, writes a private write-ahead journal preserving previous state, and replaces each file via same-directory atomic rename followed by a directory fsync. The lock records PID, host, and a random token: a lock left by an exited process on the same host is reclaimed, and a writer removes the lock only while it still holds its token. The ledger and journal reference file contents by SHA-256 under `.backstage/blobs/`, so their size does not grow with the managed files, and the journal records how far the write got. Crash recovery (`backstage recover`) reverts only files the interrupted write reached, keeps user edits to files it never reached, and pauses for human merge when a file it did write was edited afterwards. Matching ignores CRLF/LF differences, writes keep each file's line endings, and MCP entries in JSON or JSONC settings are inserted and removed as text so the rest of the file keeps its bytes.

## ADR 2 — Separate Lifetimes for Project Config and Local Evidence

`backstage.yaml` and the desired source lock (`backstage.lock`) belong in version control. Ownership ledgers, pending write journals, config backups, index snapshots, redacted logs, and task evidence live in gitignored `.backstage/` local state. Uninstall and rollback consult local ownership and preserve compatible external files. Fresh clones reuse matching checked-in instructions, while conflicting unowned files halt for explicit reconciliation.

## ADR 3 — Isolate Code Sent to Optional Indexers

External retrieval provider inputs are materialized from eligible text files under `.backstage/`. Worktree location, revision, and file content feed a freshness fingerprint. Each materialized snapshot initializes its own Git root so the provider does not inherit `.backstage/` ignore rules. Graph providers receive an explicit worktree-scoped project name, semantic providers run a pinned local model on CPU with offline flags, and unavailable or stale providers fall back cleanly to labeled source search.

## ADR 4 — Bind Approvals to Concrete Artifact Digests

Design tasks record a SHA-256 digest over task identity, scope, acceptance criteria, and preview files; any file modification invalidates prior approval. Architecture changes, rollback, uninstall, hooks, and quality executions similarly bind `--approve DIGEST` to the exact reviewed scope or revision. While the CLI enforces its own state transitions, external editors and AI clients must honor project instructions for changes made outside Backstage.

## ADR 5 — Report Compliance Evidence, Never Compliance

Privacy, compliance, and accessibility support is split into a versioned fact base (`src/compliance/frameworks.ts`, 23 frameworks with sources and review dates), deterministic read-only scanners, and skills that route work to them, so regulatory facts change in one tested place instead of in every skill. Framework scope comes only from `compliance.frameworks` in `backstage.yaml` or an explicit `--framework` flag; scans suggest frameworks from code signals but never widen scope. Every output masks personal data and secrets, lists checks run, areas not evaluated, and regimes not modelled, and uses the statuses gap, evidence toward, and needs evidence instead of pass or compliant. Suppressions require a reason and an expiry date, and file-level ignore markers require a stated reason and are listed in every report. Privacy and compliance workflows declare `mode: critical` in `registry/workflows.json`, so completion requires an approval bound to the reviewed scope and commit.

Codebase hygiene (`src/hygiene/`) follows the same pattern without a fact base: a read-only engine (JS/TS, Python, Go, Rust, .NET, and JVM analyzers for reachability, unused code, and dependency evidence; token-clone detection; Atlas-modelled migration lint with exact `atlas.sum` verification, and debt checks) produces fingerprinted findings with confidence levels; `backstage hygiene plan` orders removal candidates and returns a digest that a critical `hygiene-cleanup` task records in its scope, so approval binds to the reviewed plan. Upstream analyzers (knip, fallow, jscpd, Atlas, dotnet-unused) are pinned references that Backstage reports on but never executes.

Spec-driven development (`src/spec/`) applies ADR 4 to the specs of record. One parser (fences, comments, requirement and scenario blocks, deltas, tasks, Spec Kit stories and IDs) serves validation, analysis, and archive, so validation never accepts a layout that the merge would mishandle. Existing OpenSpec and Spec Kit layouts are read in place rather than converted. `backstage spec archive` returns a digest over the destination, every merged spec, and every moved file, recomputes the plan under the writer lock before writing, and runs under an `architecture`-mode `spec-archive` task, so approval binds to exactly the reviewed merge. The archive is journaled (previous and new content of each spec of record plus every move), rolls back automatically on failure, and is rolled back by `backstage recover --apply` after a crash. Upstream methods (OpenSpec, Spec Kit, BMad Method, Matt Pocock skills, interview-me, Superpowers) are pinned references; Backstage never runs their CLIs or scripts.

README engineering (`src/readme/`) is fully first-party and offline. A facts collector reads manifests, lockfiles, CI workflows, and community files and records the source of every command, version, and license; the generator, badge builder, and managed-block renderer write only those facts, and the audit compares the README against the same facts, so drafting and checking cannot disagree. Badge and icon URLs are validated against vendored grammars (shields.io paths, escaping, colors, styles, and retired routes; the skill-icons ID list) and never fetched. `backstage readme sync` rewrites only `<!-- backstage:readme:<name> -->` blocks, and its digest covers the file's current and proposed content, so an edit after review invalidates the approval.

---

## Review Evidence

The implementation ships with fixture, process, Chromium browser, and fresh-consumer packaging checks. Independent architecture review and full authenticated client acceptance remain separate release gates tracked in [Verification Record](verification.md).

