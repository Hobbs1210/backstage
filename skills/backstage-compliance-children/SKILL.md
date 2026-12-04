---
name: backstage-compliance-children
description: Protect children's data under COPPA (16 CFR 312), GDPR Art. 8, the UK Age Appropriate Design Code, LGPD Art. 14, and CCPA rules for consumers under 16. Use when a service is directed to children, likely to be used by minors, adds age gates or parental consent, or shows advertising to young users. Not for age-rating content or legal determinations of audience.
---

# Protect children's data

## When to use

Products for children or teens, education and family apps, features likely to attract minors, or any change to age screening, parental consent, profiling, or advertising for young users.

## Procedure

1. Record the audience assessment: directed to children under 13, likely accessed by children, mixed audience with an age screen, or actual knowledge of child users. The assessment and its evidence decide which controls apply.
2. Start a task: `backstage workflows start compliance-children --scope "<service>" --criteria "<controls verified>"`.
3. Run `backstage compliance inventory --json` (look for `children` and `date-of-birth` categories and the `age-gate` signal) and `backstage compliance scan --framework coppa,uk-gdpr --json`.
4. Verify the age screen is neutral (does not hint at the qualifying age) and that verifiable parental consent happens before collection, including persistent identifiers used for advertising (16 CFR 312.5).
5. Verify high-privacy defaults: profiling, precise geolocation, behavioural advertising, public profiles, and session replay are off by default; trackers flagged by `tracker-without-consent-manager` are blocked for child users.
6. Verify parents can review and delete a child's data (312.6), collection is limited to what the activity needs (312.7), and a written retention policy is enforced by deletion jobs (312.10).
7. Fix confirmed gaps with tests using synthetic child accounts, obtain digest approval, and complete with `backstage compliance evidence --framework coppa`.

## Gates and approvals

Mandatory `critical` mode. Never use real children's data in fixtures or evidence. Note that 2025 COPPA Rule amendments and national GDPR Art. 8 ages vary; verify dates and thresholds with counsel.

## Evidence and exit criteria

Audience assessment, age-screen and consent flow evidence, default-settings review, retention policy and jobs, parental access paths, and a not-evaluated list (verification method adequacy, content moderation).

## Upstream and local fallback

- Pinned upstream reference: Built-in (no pinned upstream covers children's privacy in depth).
- Local fallback: `backstage compliance inspect coppa` and `backstage compliance inspect uk-gdpr` provide citations and verification steps offline.
