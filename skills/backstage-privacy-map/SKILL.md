---
name: backstage-privacy-map
description: Map personal data and processors from code into a field-level inventory, data-flow summary, transfer map, and records-of-processing (GDPR Art. 30, LGPD Art. 37) draft. Use when building or refreshing a data map, RoPA, sub-processor list, or answering "what personal data do we hold and who receives it". Not for deciding lawful bases without the data owner.
---

# Map personal data and processors

## When to use

Creating or refreshing a data inventory, RoPA, sub-processor list, or transfer impact assessment input; onboarding a new system; or preparing for a DSAR or audit.

## Procedure

1. Start a task: `backstage workflows start privacy-map --scope "<systems>" --criteria "<inventory reviewed with data owner>"`.
2. Run `backstage compliance inventory --json`. It reports `dataCategories` (field names with file:line, sensitivity), `processors` (SDKs and hosts with evidence and whether they run client-side), `consentManagers`, mobile `permissions`, and `locales`.
3. Confirm each field in source and add stores the scanner cannot see: databases without schema files, data warehouses, logs, backups, caches, search indexes, support tools, and spreadsheets. Mark scanner misses and false positives explicitly.
4. For each category record: source, purpose, lawful basis or business purpose (from the owner, not inferred), recipients, storage location and region, retention period, access roles, and transfer mechanism.
5. Build the transfer map: for every processor outside the data's home region, record the basis (adequacy or the EU-US Data Privacy Framework for certified recipients, SCCs with a transfer impact assessment, UK IDTA or Addendum, BCRs). Unknowns are needs-evidence.
6. Draft the RoPA and sub-processor list in the team's canonical docs location with `backstage-document`, using placeholders for unknowns; never invent contacts, regions, or contracts.
7. Obtain digest approval and complete with the inventory document and `backstage compliance evidence`.

## Gates and approvals

Mandatory `critical` mode. Inventories list field names and locations, never values. Store drafts with personal contact details outside the repository if the team requires it.

## Evidence and exit criteria

Field-level inventory with sensitivity and purpose, processor list with category, region, agreement status, and transfer basis, a data-flow summary, a RoPA draft, and a list of stores not visible in code.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect privacy-compliance` (upstream content stays in its source repository).
- Local fallback: `backstage compliance inventory` classifies fields and detects processors offline across npm, Python, Ruby, Go, JVM, .NET, PHP, Swift, and Dart manifests.
