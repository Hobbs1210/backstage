---
name: backstage-compliance-audit
description: Map repository evidence to control frameworks (SOC 2 Trust Services Criteria, ISO/IEC 27001:2022 Annex A, NIST CSF 2.0, NIST SP 800-53, GLBA Safeguards) and produce a gap matrix with evidence pointers. Use for audit readiness, control mapping of a change, or answering auditor evidence requests. Not a substitute for an auditor's test of operating effectiveness.
---

# Map evidence to control frameworks

## When to use

Preparing for a SOC 2 or ISO 27001 audit, mapping a pull request or architecture change to control IDs, or assembling evidence for a control owner.

## Procedure

1. Confirm the framework set and the system boundary (services, environments, data stores, vendors). Start a task: `backstage workflows start compliance-audit --scope "<boundary>" --criteria "<frameworks and control families>"`.
2. Read the controls with `backstage compliance inspect soc2` (or `iso27001`, `nist-csf`, `nist-800-53`, `glba`). Select only controls relevant to the boundary and list ruled-out controls with a one-line reason.
3. Run `backstage compliance scan --framework <ids> --json`. For each control row read `status` (`gap`, `evidence-toward`, `needs-evidence`) and `automated` (`gap-found`, `no-gap-found`, `not-automated`).
4. Confirm every gap in source before reporting it. Typical repository evidence: TLS and certificate verification, encryption flags in infrastructure code, public storage and open ingress, password hashing, secrets in code and logs, audit logging, MFA libraries, dependency automation, CI pipelines, CODEOWNERS, backup settings, and incident runbooks.
5. For `needs-evidence` rows, name the artifact that would demonstrate the control (policy, ticket, console screenshot, access review record) and its owner; do not fabricate it.
6. Fix confirmed engineering gaps with minimal changes and regression tests, routing secrets and injection issues to `backstage-security`.
7. Generate `backstage compliance evidence --framework <ids>`, obtain interactive digest approval, and complete the task with the pack.

## Gates and approvals

Mandatory `critical` mode. AICPA, ISO, and PCI texts are licensed: cite control IDs with paraphrased titles only. Repository evidence shows design, not operating effectiveness over a period.

## Evidence and exit criteria

Control matrix per framework with gap, evidence-toward, and needs-evidence counts; confirmed gaps with file:line, fix, and test; an evidence request list with owners; ruled-out controls with reasons. Report "provides evidence toward CC6.1", never "meets" or "compliant".

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect jpeetz-skills` (upstream content stays in its source repository).
- Local fallback: `backstage compliance scan --framework soc2,iso27001 --json` runs offline against the built-in fact base.
