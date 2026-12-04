---
name: backstage-privacy
description: Review how code collects, logs, stores, shares, and transfers personal data against privacy-by-design and the confirmed regimes (GDPR, UK GDPR, CCPA/CPRA, US state laws, LGPD, PIPEDA). Use for privacy reviews of features or pull requests, PII-in-logs concerns, new fields or vendors, or "are we handling personal data correctly". Not for drafting policies (use backstage-privacy-notice) or legal advice.
---

# Review personal-data handling

## When to use

Reviewing a feature, pull request, or service that touches personal data: new fields, telemetry events, logging, vendor integrations, exports, or cross-border processing.

## Procedure

1. Confirm scope from `compliance.frameworks`; if unset, route through `backstage-compliance` first. Start a task: `backstage workflows start privacy --scope "<feature or PR>" --criteria "<obligations checked>"`.
2. Run `backstage compliance scan --json` (`--changed` limits it to uncommitted working-tree files; for a committed branch, run the full scan and focus on files the diff touches). Read findings, `inventory.dataCategories`, `inventory.processors`, and `notEvaluated`.
3. For each category, walk the lifecycle (collect, notify, store, use, disclose, transfer, retain, destroy) and record the purpose, lawful basis or business purpose, and whether each field is necessary. Prefer pseudonymous IDs over direct identifiers.
4. Confirm every `pii-in-logs` and `secret-in-logs` finding in source. Remove or mask the data at the logger, and check error trackers, analytics events, URLs and query strings, client storage, and debug output for the same data.
5. Check security of processing: TLS verification, encryption at rest for sensitive categories, field-level protection for government IDs and financial data, least-privilege access, and no production personal data in fixtures (`pii-literal-*` findings).
6. For each processor, confirm the notice discloses it, a processor agreement exists, and the transfer basis is recorded; route notice drift to `backstage-privacy-notice` and transfers to `backstage-privacy-map`.
7. Escalate: special-category, children's, biometric, or precise-location data to `backstage-privacy-impact`; health to `backstage-compliance-health`; card data to `backstage-compliance-payments`.
8. Fix confirmed issues with regression tests that assert masking, obtain digest approval, and complete with `backstage compliance evidence`.

## Gates and approvals

Mandatory `critical` mode. Cite file:line and field names only; never echo personal data or secrets in notes, reports, or prompts. Report one finding once and cite every regime it affects.

## Evidence and exit criteria

Findings with obligation citations, why each applies (including exemptions considered), concrete testable fixes, a per-field minimisation decision, and counts by severity per regime, plus scope assumptions and questions for counsel.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect privacy-compliance` (upstream content stays in its source repository).
- Local fallback: `backstage compliance scan` and `backstage compliance inspect <framework>` run offline with the built-in fact base.
