<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="architecture.md">Architecture</a> · <a href="verification.md">Verification</a></p>

# Implementation Record

Backstage is a local-first Bun CLI for configuring existing and new repositories for AI-assisted engineering. Every release preserves these core invariants:

- **Plan-first & idempotent**: A developer can inspect a clean dry-run plan, apply once, and repeat `sync` with zero diff.
- **Non-destructive & reversible**: Unrelated edits and host settings are preserved, and owned changes can be rolled back or recovered.
- **Explicit prerequisites & provenance**: Optional external capabilities report observable prerequisites, pin immutable upstream identifiers, and keep third-party licenses distinct.

---

## Acceptance Sequence

1. Validate typed configuration (`schemas/config.schema.json`), discover package boundaries, and execute bounded local commands.
2. Resolve pinned source revisions, registry provenance, and compatible skills/profiles.
3. Generate first-party skills and bounded instructions for selected AI clients.
4. Restrict retrieval to eligible, non-secret files under the selected project.
5. Persist local workflow state and bind design decisions to concrete artifact SHA-256 hashes.
6. Render a standalone review portal and exercise it in a real browser.
7. Validate, audit, and export canonical Markdown documentation.
8. Exercise multi-ecosystem quality gates and bounded performance scenarios.
9. Verify package installation and CLI workflows from the packed artifact in a fresh consumer directory.

See [Verification Record](verification.md) for locally executed checks and integration limitations.

