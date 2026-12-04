---
name: backstage-accessibility-conformance
description: Prepare an accessibility conformance report (ACR using the VPAT format for WCAG, Section 508, EN 301 549, or INT editions) or an accessibility statement (EAA Annex V, W3C model), where every criterion row cites automated and manual evidence and anything untested is marked Not Evaluated. Use for procurement questionnaires, public-sector requirements, or EAA publication. Not for testing itself (use backstage-accessibility).
---

# Prepare an accessibility conformance report

## When to use

Responding to procurement or customer requests for a VPAT or ACR, publishing an accessibility statement, or preparing for European Accessibility Act, Section 508, or EN 301 549 obligations.

## Procedure

1. Confirm the edition, standard, and product scope (version, platforms, included features, third-party content). Start a critical task: `backstage workflows start accessibility-conformance --scope "<product and version>" --criteria "<edition and criteria evidenced>"`.
2. Gather evidence: `backstage accessibility scan --json` for the matching baseline (`--standard wcag20` for Section 508, `wcag21` for EN 301 549 V3.2.1, ADA Title II, and the EAA, `wcag22` otherwise), the coverage matrix, and dated manual test records from the specialist workflows.
3. For every criterion choose Supports, Partially Supports, Does Not Support, Not Applicable (with reason), or Not Evaluated. A criterion needs a manual test record to be marked Supports; automated results alone never justify it. Record 4.1.1 Parsing as satisfied by W3C errata for 2.0 and 2.1 editions.
4. Write remarks that describe user impact and known exceptions, and list planned fixes without promising dates the team has not committed to.
5. For a statement, include the conformance status (full, partial, or non-conformant), known limitations, the feedback and contact mechanism, the enforcement or complaints route where the law requires one, and the date and method of the last review.
6. Generate `backstage compliance evidence --framework <wcag22|section508|en301549|ada|eaa>` and attach it to the report's evidence index.
7. Obtain interactive digest approval and complete the task; publication requires owner sign-off.

## Gates and approvals

Mandatory `critical` mode. Never mark a criterion as supported without recorded evidence, never invent test dates or testers, and never call the product compliant or certified. Legal timelines (ADA, EAA, EN 301 549 editions) change; verify with counsel.

## Evidence and exit criteria

Completed ACR or statement with an evidence index linking each criterion to automated results and manual records, a Not Evaluated list, the generated evidence pack, and blank sign-off fields until reviewed.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage accessibility criteria --standard <baseline>` and `backstage compliance inspect section508|en301549|ada|eaa` provide criteria and obligations offline.
