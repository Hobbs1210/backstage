---
name: backstage-compliance-licenses
description: Audit open-source license obligations, including SPDX classification of dependencies, copyleft and source-available risks, unknown licenses, attribution notices, and SBOM evidence. Use before a release, when adding dependencies, when distributing binaries or containers, or when asked about GPL, AGPL, LGPL, BUSL, or SSPL. Not a legal opinion on license compatibility.
---

# Audit open-source licenses

## When to use

Adding or upgrading dependencies, preparing a distributed release (binary, container, mobile app, SDK), offering modified software as a network service, or answering a customer's license questionnaire.

## Procedure

1. Record the distribution model (internal only, SaaS, distributed binary, library, mobile app) because obligations depend on it.
2. Start a task: `backstage workflows start compliance-licenses --scope "<release or dependency change>" --criteria "<license decisions recorded>"`.
3. Run `backstage compliance scan --framework oss-licenses --json` and read `licenses.counts`, `licenses.packages`, `licenses.unresolved`, and `notEvaluated` (other ecosystems and transitive dependencies).
4. Resolve every `license-unknown` finding from the package's own files or upstream; treat a missing license as all rights reserved until resolved.
5. Review each `license-strong-copyleft` and `license-source-available` finding against the distribution model. Note common errors: LGPL allows static linking when relinking is possible, and AGPL network-source duties attach to modified versions offered over a network.
6. For full coverage, generate an SBOM (CycloneDX or SPDX) and run a file-level scanner (ScanCode, ORT) through the operator's approved tooling; reconcile manifest licenses with file-level results.
7. Ensure third-party notices and license texts ship in every artifact, and that the project's own license is declared in `LICENSE` and manifests.
8. Record decisions (accept, replace, or seek a grant) with owners, obtain digest approval, and complete with `backstage compliance evidence --framework oss-licenses`.

## Gates and approvals

Mandatory `critical` mode. Never install license tooling automatically; use approved, pinned tools with bounded runs. Do not paste license texts into skills or reports beyond identifiers.

## Evidence and exit criteria

License inventory by class, decisions for every flagged dependency, SBOM location, notices file location, and an explicit list of ecosystems not evaluated locally.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect jpeetz-skills` (upstream content stays in its source repository).
- Local fallback: `backstage compliance inventory --json` classifies installed npm dependencies offline and names the tool to use for other ecosystems.
