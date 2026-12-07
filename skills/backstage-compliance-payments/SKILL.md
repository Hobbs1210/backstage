---
name: backstage-compliance-payments
description: Reduce and verify payment card scope against PCI DSS v4.0.1, covering stored account data, sensitive authentication data, PAN masking, transmission security, payment-page script integrity (6.4.3, 11.6.1), MFA, and audit logs. Use when code touches checkout, card fields, payment SDKs, or payment pages. Not a substitute for a QSA assessment or SAQ attestation.
---

# Reduce payment card scope

## When to use

Adding or changing checkout flows, payment SDKs, card storage, payment page scripts, or logging around payments.

## Procedure

1. Identify the integration model (redirect, hosted fields or iframe, direct API, or card storage) because it decides scope; record the assumed SAQ type as needs-evidence for the QSA.
2. Start a task: `backstage workflows start compliance-payments --scope "<payment surface>" --criteria "<requirements verified>"`.
3. Run `backstage compliance scan --framework pci-dss --json`. Treat `card-security-code-stored` and `pii-literal-card` as critical: sensitive authentication data must never be retained after authorization (3.3.1).
4. Confirm stored PAN is unreadable (3.5.1) through processor tokens or last-four only, displays mask PAN (3.4.1), and logs never contain PAN or SAD (10.2.1).
5. Confirm transmission uses TLS with verification enabled (4.2.1); fix any `tls-verification-disabled` or `cleartext-http-endpoint` finding on payment paths.
6. On payment pages, inventory every script with justification, add integrity attributes or a strict enforced CSP (6.4.3), and confirm tamper detection exists (11.6.1); `payment-script-without-sri` and `csp-report-only` are gaps.
7. Prefer scope reduction: move card entry into the processor's hosted fields, delete PAN columns, and replace with tokens.
8. Add tests that card data never reaches logs or storage, obtain digest approval, and complete with `backstage compliance evidence --framework pci-dss`.

## Gates and approvals

Mandatory `critical` mode. Use published processor test card numbers only. A real PAN found in history requires issuer notification through the owner and repository history cleanup.

## Evidence and exit criteria

Scope statement with integration model, requirement-by-requirement status with file:line evidence, script inventory for payment pages, scope-reduction changes, and needs-evidence items for the QSA (network segmentation, ASV scans, policies).

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect jpeetz-skills` (upstream content stays in its source repository).
- Local fallback: `backstage compliance inspect pci-dss` lists requirements, citations, and verification steps offline.
