---
name: backstage-privacy-impact
description: Screen and assess privacy impact before launch using GDPR Art. 35 DPIA criteria, LGPD RIPD, US state data protection assessments, CCPA risk assessments, and AI Act FRIA linkage. Use when a feature involves profiling, large-scale or special-category data, children, biometrics, precise location, systematic monitoring, new technology, or data matching. Not a substitute for DPO sign-off.
---

# Assess privacy impact

## When to use

Before building or launching processing that may be high risk, when a regulator-facing assessment is required, or when a screening must be recorded even if the result is negative.

## Procedure

1. Start a task: `backstage workflows start privacy-impact --scope "<processing activity>" --criteria "<screening and assessment recorded>"`.
2. Run `backstage compliance inventory --json` and `backstage compliance scan --json` to ground the description in what the code actually collects and shares.
3. Screen: record which high-risk indicators apply (evaluation or scoring, automated decisions with legal or similar effect, systematic monitoring, sensitive or highly personal data, large scale, matching datasets, vulnerable subjects, innovative technology, blocking access to a service). Where several apply, an assessment is likely required; record the reasoning either way. A negative screening is a valid deliverable.
4. If required, describe nature, scope, context, and purposes; assess necessity and proportionality (less intrusive alternatives, minimisation, retention); identify risks to people as likelihood times severity; choose measures; and state residual risk.
5. Link related assessments: AI Act FRIA for in-scope deployers, transfer impact assessments, and security risk analysis.
6. Feed measures back as tracked tasks (for example minimisation changes or default-off settings) and add tests where measures are technical.
7. Leave the residual-risk acceptance and DPO or owner sign-off blank for a person to complete. Obtain digest approval and complete with the assessment and `backstage compliance evidence`.

## Gates and approvals

Mandatory `critical` mode. If residual risk stays high, prior consultation with the supervisory authority may be required (GDPR Art. 36); escalate to the DPO rather than deciding.

## Evidence and exit criteria

Dated screening record, assessment document (when required) with measures traced to tasks, residual-risk statement awaiting sign-off, and the next review trigger.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect jpeetz-skills` (upstream content stays in its source repository).
- Local fallback: `backstage compliance inspect gdpr` (Art. 35 control) and `backstage compliance inspect us-state-privacy` provide criteria offline.
