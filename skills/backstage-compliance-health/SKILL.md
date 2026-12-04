---
name: backstage-compliance-health
description: Protect health information in code and infrastructure against HIPAA (45 CFR 164 Security, Privacy, and Breach Notification Rules), GDPR Art. 9, and consumer health-data laws such as Washington MHMDA. Use when a feature stores, logs, transmits, or shares diagnoses, medications, patient records, or wellness data. Not for clinical or legal determinations of covered-entity status.
---

# Protect health information

## When to use

Building or reviewing features that touch PHI or consumer health data: patient portals, telehealth, wearables, health analytics, or sending health data to vendors and AI providers.

## Procedure

1. Establish the regime: HIPAA applies to covered entities and business associates; consumer apps outside HIPAA may fall under state health-data laws or the FTC Health Breach Notification Rule. Record the conclusion and its basis.
2. Start a task: `backstage workflows start compliance-health --scope "<feature>" --criteria "<safeguards verified>"`.
3. Run `backstage compliance inventory --json` and confirm the `health`, `biometric`, and `date-of-birth` categories, then `backstage compliance scan --framework hipaa --json`.
4. Verify technical safeguards (45 CFR 164.312): unique user IDs, automatic logoff, encryption at rest and in transit, audit controls on PHI access, integrity protection, and authentication.
5. Verify minimum necessary (164.502(b)): PHI absent from logs, analytics events, error trackers, session replay, URLs, and support tooling. Treat `pii-in-logs` and `session-replay-detected` findings as high priority.
6. List every processor receiving PHI from `inventory.processors` (hosting, email, logging, analytics, AI) and confirm a BAA exists for each; record missing BAAs as needs-evidence, not as resolved.
7. For datasets described as de-identified, record the method (Safe Harbor removal of all 18 identifier types, or Expert Determination) and test with synthetic records only.
8. Fix confirmed gaps, add regression tests that assert PHI is masked, obtain digest approval, and complete with `backstage compliance evidence --framework hipaa`.

## Gates and approvals

Mandatory `critical` mode. Never copy real PHI into fixtures, logs, prompts, or evidence. Breach-related questions route to `backstage-compliance-breach`.

## Evidence and exit criteria

Safeguard checklist with file:line evidence, a PHI data-flow summary, processor list with BAA status, de-identification method record, and an explicit not-evaluated list (contracts, workforce training, physical safeguards).

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect jpeetz-skills` (upstream content stays in its source repository).
- Local fallback: `backstage compliance inspect hipaa` lists the controls, citations, and verification steps offline.
