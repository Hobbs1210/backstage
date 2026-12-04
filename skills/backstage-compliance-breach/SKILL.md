---
name: backstage-compliance-breach
description: Prepare and verify breach readiness, including detection and audit logging, a breach register, and a notification clock matrix (GDPR Arts. 33–34 72 hours, HIPAA 60 days, PIPEDA s. 10.1, LGPD, GLBA 30 days, US state laws), plus a tested runbook. Use when building incident response for personal data, after a near miss, or before an audit. During a live incident, follow your incident commander and counsel first.
---

# Prepare breach response

## When to use

Designing or reviewing incident response for systems holding personal, health, payment, or financial data; after a security near miss; or when an auditor asks for breach procedures.

## Procedure

1. Start a task: `backstage workflows start compliance-breach --scope "<systems and data>" --criteria "<readiness verified>"`.
2. Run `backstage compliance scan --json` and confirm the `audit-logging` and `incident-runbook` signals. Check that logs record access to sensitive data, are protected from tampering, are retained long enough to investigate, and exclude secrets (`secret-in-logs` is a gap).
3. Build a notification matrix from the frameworks in scope (`backstage compliance inspect <id>` notes): who to notify (authority, individuals, card brands, partners, media), the clock start (awareness or discovery), the deadline, required content, and the owner. Mark any deadline you cannot verify as needs-evidence for counsel.
4. Define a breach register schema (timestamps, systems, data categories, subjects affected, risk assessment, decisions, notifications sent) and where it lives privately.
5. Write or update the runbook with `backstage-document-runbook`: containment, evidence preservation, risk assessment, decision points, notification templates with placeholders, and post-incident review.
6. Run a tabletop exercise against a synthetic scenario and record gaps and timings.
7. Obtain digest approval and complete with the runbook and `backstage compliance evidence`.

## Gates and approvals

Mandatory `critical` mode. Never place real incident details, personal data, or secrets in the repository; registers and drafts stay in private storage. Notification decisions belong to counsel and the incident owner.

## Evidence and exit criteria

Notification matrix with sources, runbook location, register schema, logging evidence, tabletop record with dates and gaps, and owners for every unverified deadline.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect privacy-compliance` (upstream content stays in its source repository).
- Local fallback: Framework notes from `backstage compliance inspect gdpr`, `hipaa`, `pipeda`, `lgpd`, and `glba` record breach clocks with citations offline.
