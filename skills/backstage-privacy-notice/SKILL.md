---
name: backstage-privacy-notice
description: Reconcile privacy and cookie notices with what the code actually does, in both directions (undisclosed processors, data, or regions, and promises the code does not keep), and draft evidence-backed notice updates with a coverage table (GDPR Arts. 13–14, CCPA notice at collection, LGPD, PIPEDA). Use when a notice is stale, a vendor is added, or before publishing a policy. Not for producing ready-to-sign legal text.
---

# Reconcile privacy notices with code

## When to use

Adding a processor, data category, region, or tracking tool; preparing a new or revised privacy or cookie notice; or responding to a "does our policy match reality" question.

## Procedure

1. Start a task: `backstage workflows start privacy-notice --scope "<notice and product>" --criteria "<claims reconciled with code>"`.
2. Run `backstage compliance scan --json`. Review `processor-undisclosed` and `privacy-notice-missing` findings, the processor and data inventories, and `notEvaluated` (notices loaded from a CMS are not reconciled automatically).
3. Split the current notice into atomic claims (data collected, purposes, bases, recipients, regions, retention, rights, contact routes, cookies). Classify each claim as supported by code (file:line), contradicted, not verifiable statically, or over-disclosed.
4. Check the other direction: every detected processor, data category, client-side tracker, and transfer appears in the notice or is documented as covered by a category disclosure.
5. Draft changes in the canonical docs location with `backstage-document`: only state what evidence supports, use placeholders for unknown contacts, representatives, addresses, and periods, and include a coverage table mapping each required element (for example GDPR Art. 13(1)–(2) items or CCPA notice-at-collection items) to its section.
6. List code or UI fixes where the product does not keep a promise (for example an export the notice promises but no endpoint provides), and route them to the owning workflow.
7. Obtain digest approval and complete with the draft and `backstage compliance evidence`. Publication requires owner and counsel review.

## Gates and approvals

Mandatory `critical` mode. Never invent mailboxes, regulators, certifications, or "reviewed by counsel" claims. Drafting never edits published pages or commits without the owner's explicit approval of the exact diff.

## Evidence and exit criteria

Claims table with status and evidence, undisclosed-item list, draft with coverage table and open questions, and a punch list of code or UI changes with owners.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect compliance-auditor` (upstream content stays in its source repository).
- Local fallback: `backstage compliance scan` reconciles detected processors against notice files offline.
