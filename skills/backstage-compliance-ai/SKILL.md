---
name: backstage-compliance-ai
description: Govern an AI feature against the EU AI Act (Regulation (EU) 2024/1689), NIST AI RMF, GDPR Art. 22, and processor obligations, covering prohibited-practice screens, high-risk classification, Art. 50 transparency, logging, human oversight, and data sent to model providers. Use when adding LLM features, chatbots, automated decisions, biometric or emotion analysis, or synthetic media. Not for model training research or legal classification opinions.
---

# Govern an AI feature

## When to use

Introducing or changing features that call model providers, generate content, rank or decide about people, analyse biometrics or emotions, or interact with users as an assistant.

## Procedure

1. Record the role (provider, deployer, importer, distributor) and the intended purpose in one paragraph; classification depends on purpose, not technology.
2. Start a task: `backstage workflows start compliance-ai --scope "<AI feature>" --criteria "<screens and controls recorded>"`.
3. Run `backstage compliance inventory --json` to list AI processors and the personal data reaching them, then `backstage compliance scan --framework eu-ai-act,nist-ai-rmf --json`.
4. Screen Art. 5 prohibited practices and record a dated negative result when none apply. Check Annex III areas (biometrics, critical infrastructure, education, employment, essential services, law enforcement, migration, justice); document any Art. 6(3) exemption with evidence.
5. Verify Art. 50 transparency in the product: users are told they are interacting with AI, synthetic content carries machine-readable marking where required, and deepfakes are disclosed. The `ai-disclosure` signal is evidence toward, not proof.
6. Verify data protection for prompts and outputs: minimisation before sending, provider data-retention and training settings, processor agreements, transfer basis, logging without secrets or unnecessary personal data, and a human-review path for decisions with legal or similar effects (GDPR Art. 22).
7. For high-risk systems, track Arts. 9–15 artifacts (risk management, data governance, technical documentation, logging, human oversight, accuracy, robustness, cybersecurity) as needs-evidence with owners.
8. Obtain digest approval and complete with `backstage compliance evidence --framework eu-ai-act`.

## Gates and approvals

Mandatory `critical` mode. AI Act application dates were subject to amendment proposals; verify the current timeline before stating deadlines. Never send real personal data to a model during testing; use synthetic prompts.

## Evidence and exit criteria

Role and purpose memo, Art. 5 and Annex III screening records, transparency evidence (screens per locale), data-flow summary to providers with retention settings, oversight design, and an owner-assigned obligation list.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect jpeetz-skills` (upstream content stays in its source repository).
- Local fallback: `backstage compliance inspect eu-ai-act` lists articles, notes, and verification steps offline.
