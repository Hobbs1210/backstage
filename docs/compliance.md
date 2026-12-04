<p><a href="README.md">← Documentation Hub</a> · <a href="../README.md">Repository Home</a> · <a href="skills.md">Skills &amp; Presets</a> · <a href="cli.md">CLI &amp; MCP</a> · <a href="workflows.md">Workflows</a></p>

# Compliance, Privacy & Accessibility

Backstage turns compliance, privacy, and accessibility reviews into repeatable engineering evidence. It has four parts:

- a versioned fact base of 23 frameworks with citations, sources, and review dates;
- read-only scanners for privacy, security controls, licenses, and WCAG;
- 25 skills in three domains that route work to the scanners and the task approval flow;
- integration points in quality gates, MCP, managed instructions, sub-agents, and CI-friendly exit codes.

> [!IMPORTANT]
> Output is engineering evidence, not legal advice, an audit opinion, or a compliance attestation. Automated checks cover a subset of any obligation. Confirm applicability and conclusions with counsel, your DPO, QSA, auditor, or accessibility specialist.

---

## Honest-Reporting Contract

Every scan, report, and evidence pack follows the same rules:

1. **Scope comes from you.** Frameworks apply only when listed in `compliance.frameworks` or passed with `--framework`. Scans suggest frameworks from code signals (health fields, card fields, trackers, AI SDKs, locales) and explain why, but never add them. Hosting location never decides applicability.
2. **No compliance claims.** Controls read `gap`, `evidence-toward`, or `needs-evidence`, and WCAG criteria read `findings`, `no-automated-findings`, or `manual-only` (only `basis: failure` findings count against a criterion). The overall `status` of a compliance scan, accessibility scan, or evidence pack is `gap` (findings at or above `failOn`), `needs-evidence` (only findings below `failOn`, or advisory findings), or `no-automated-findings`; it is never `pass`. A clean scan is reported as "no automated findings; manual verification still required".
3. **Negative space is evidence.** Each report lists `checksRun`, `notEvaluated`, and `uncoveredRegimes`, so a missing finding is never mistaken for coverage.
4. **No personal data echoed.** Every preview, message, license string, ignore reason, and suppression reason is masked. Secrets are masked by the same `redact()` that protects process output (key-named values such as `DB_PASSWORD=…`, quoted and JSON values, Basic and Bearer auth, URL userinfo, credential query parameters, and token formats). Personal data masking covers emails, IBANs, card-like numbers, phone numbers (`+` and `00` international forms, and 555-010-0100, (555) 010-0199, 555.010.0100), and SSNs (dashed or spaced 3-2-4 groups, and bare nine-digit runs only after an SSN keyword such as `ssn`, `social security`, `itin`, or `tin`, so order and account numbers stay readable). Masking reads at most 2,000 characters of a line and runs in linear time. Inventories list field names and locations, never values.
5. **Best practice is not failure.** Accessibility findings carry `basis: failure` or `basis: advisory`. Only failures inside the selected baseline affect status.
6. **Exceptions are visible and temporary.** Suppressions need a rule, a reason of at least two words, and an expiry that is a real calendar date no more than one year ahead. The expiry applies through the end of that day in the local time of the machine running the scan. Entries that break these rules never apply and are listed as `invalidSuppressions`; expired entries stop applying and are listed as `expiredSuppressions`; every active entry is listed as `activeSuppressions` (rule, path, masked reason, owner, expiry, and findings hidden) in scan JSON and in the evidence pack. File-level ignore markers (`backstage-compliance-ignore-file: <reason>` in the first 10 lines) need a reason of at least two words on the marker's own line, are masked, and appear in every report.
7. **Facts age.** The fact base records its review date (`2026-12-03`). Reports flag it as stale after 180 days. Date-sensitive items (AI Act timelines, COPPA amendments, ADA Title II dates) carry "verify" notes instead of firm deadlines.

---

## Configure Scope

```yaml
compliance:
  frameworks: [gdpr, ccpa, pci-dss, wcag22]   # authoritative; validated by `backstage config validate`
  accessibility: wcag22                        # wcag20 | wcag21 | wcag22 baseline for accessibility scans
  gate: true                                   # add privacy and accessibility gates to `backstage quality run`
  failOn: high                                 # critical | high | medium | low (default high)
  suppressions:
    - rule: soft-delete-without-purge
      path: services/legacy/**
      reason: Purge job ships with the retention project
      owner: data-platform
      expires: 2027-02-28                      # real date, at most one year ahead, inclusive (local time)
```

When `compliance` is configured, `backstage sync` adds one line to the managed `AGENTS.md` section that tells every client the confirmed scope and reporting rules. Existing projects without the block see no change.

---

## Commands

| Command | What it does |
| --- | --- |
| `backstage compliance frameworks` | List the fact base: ID, kind, jurisdiction, instrument, and control count |
| `backstage compliance inspect <id>` | Show one framework's controls with citation, verification step, expected evidence, mapped rules and signals, source, and notes |
| `backstage compliance scan [--framework IDS] [--workspace DIR] [--changed] [--limit N]` | Privacy, security-control, license, and secret findings with control references, inventory, signals, control matrix, suggestions, and limits |
| `backstage compliance inventory` | Field-level personal-data inventory, processors and trackers (client or server side), consent managers, mobile permissions, locales, and license summary |
| `backstage compliance evidence [--framework IDS]` | Write `.backstage/compliance/evidence-<timestamp>.md` and `.json` for review and task completion |
| `backstage accessibility scan [--standard wcag20\|wcag21\|wcag22] [--changed]` | WCAG findings across HTML, JSX/TSX, Vue, Svelte, Astro, Angular, Razor, templates, and CSS, plus the coverage matrix |
| `backstage accessibility criteria [--standard ...]` | Every in-scope criterion with its automated checks and the manual test it still needs |

`--changed` limits a scan to uncommitted working-tree files (`git status`), which suits local pre-commit checks. Exit codes follow the CLI convention: `1` when the status is `gap`, meaning findings at or above `failOn` exist (for accessibility, only `basis: failure` findings inside the baseline count), `0` for `needs-evidence` and `no-automated-findings`, and `2` for invalid input such as an unknown framework.

Findings carry framework references only for frameworks in scope. Without `compliance.frameworks` or `--framework`, findings carry no references and no control matrix is produced.

### Continuous Integration

The scaffolded `backstage ci init` workflow is unchanged. To gate pull requests, add full-scan steps to your own workflow (or set `compliance.gate: true` and run `backstage quality run` with an approved plan). Do not use `--changed` in CI: it limits scans to uncommitted working-tree files, which are empty after a checkout.

```yaml
      - name: Privacy and compliance evidence
        run: bun x github:Hobbs1210/backstage compliance scan --json
      - name: WCAG checks
        run: bun x github:Hobbs1210/backstage accessibility scan --json
```

The MCP server exposes the same data read-only through `compliance_scan` (`kind`: `privacy`, `accessibility`, `inventory`, or `frameworks`). Evidence writing is CLI-only.

---

## Frameworks

| ID | Framework | Kind | Instrument | Controls |
| --- | --- | --- | --- | ---: |
| `gdpr` | [EU General Data Protection Regulation](https://eur-lex.europa.eu/eli/reg/2016/679/oj) | privacy | Regulation (EU) 2016/679 | 15 |
| `uk-gdpr` | [UK GDPR, Data Protection Act 2018 and PECR](https://www.legislation.gov.uk/ukpga/2018/12/contents) | privacy | UK GDPR (retained Regulation (EU) 2016/679); Data Protection Act 2018; Privacy and Electronic Communications (EC Directive) Regulations 2003 | 7 |
| `eprivacy` | [EU ePrivacy Directive](https://eur-lex.europa.eu/eli/dir/2002/58/oj) | privacy | Directive 2002/58/EC as amended by Directive 2009/136/EC | 2 |
| `ccpa` | [California Consumer Privacy Act (as amended by CPRA)](https://cppa.ca.gov/regulations/) | privacy | Cal. Civ. Code §1798.100 et seq.; CCPA Regulations, Cal. Code Regs. tit. 11, §7000 et seq. | 8 |
| `us-state-privacy` | [US comprehensive state privacy laws and sector statutes](https://iapp.org/resources/article/us-state-privacy-legislation-tracker/) | privacy | e.g., Virginia CDPA, Colorado CPA, Connecticut CTDPA, Texas TDPSA, Oregon OCPA; Illinois BIPA (740 ILCS 14); Washington My Health My Data Act (RCW 19.373) | 6 |
| `lgpd` | [Brazil General Data Protection Law (LGPD)](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm) | privacy | Lei nº 13.709/2018 | 7 |
| `pipeda` | [Canada PIPEDA](https://laws-lois.justice.gc.ca/eng/acts/P-8.6/) | privacy | Personal Information Protection and Electronic Documents Act, S.C. 2000, c. 5 (Schedule 1 principles; s. 10.1 breach reporting) | 5 |
| `hipaa` | [HIPAA Privacy, Security, and Breach Notification Rules](https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C) | sector | 45 CFR Parts 160 and 164 | 11 |
| `pci-dss` | [PCI DSS v4.0.1](https://www.pcisecuritystandards.org/document_library/) | sector | Payment Card Industry Data Security Standard v4.0.1 (PCI SSC, 2024) | 10 |
| `glba` | [GLBA Safeguards Rule](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-314) | sector | 16 CFR Part 314 (FTC Standards for Safeguarding Customer Information) | 5 |
| `coppa` | [Children's Online Privacy Protection Act (COPPA)](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-312) | privacy | 15 U.S.C. §§6501–6506; 16 CFR Part 312 | 6 |
| `soc2` | [SOC 2 (AICPA Trust Services Criteria)](https://www.aicpa-cima.com/) | security | AICPA TSP Section 100, 2017 Trust Services Criteria (revised points of focus, 2022) | 11 |
| `iso27001` | [ISO/IEC 27001:2022 Annex A](https://www.iso.org/standard/27001) | security | ISO/IEC 27001:2022 (Annex A controls aligned to ISO/IEC 27002:2022) | 14 |
| `nist-csf` | [NIST Cybersecurity Framework 2.0](https://www.nist.gov/cyberframework) | security | NIST CSWP 29 (CSF 2.0, February 2024) | 9 |
| `nist-800-53` | [NIST SP 800-53 Rev. 5 (selected controls)](https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final) | security | NIST Special Publication 800-53 Revision 5 | 9 |
| `eu-ai-act` | [EU Artificial Intelligence Act](https://eur-lex.europa.eu/eli/reg/2024/1689/oj) | ai | Regulation (EU) 2024/1689 | 6 |
| `nist-ai-rmf` | [NIST AI Risk Management Framework 1.0](https://www.nist.gov/itl/ai-risk-management-framework) | ai | NIST AI 100-1 (January 2023) and Generative AI Profile NIST AI 600-1 (July 2024) | 4 |
| `oss-licenses` | [Open-source license obligations](https://spdx.org/licenses/) | licensing | License texts identified by SPDX identifiers (spdx.org/licenses) | 5 |
| `wcag22` | [WCAG 2.2 Level AA](https://www.w3.org/TR/WCAG22/) | accessibility | W3C Web Content Accessibility Guidelines 2.2 (W3C Recommendation) | 55 |
| `section508` | [Section 508 (Revised 508 Standards)](https://www.access-board.gov/ict/) | accessibility | 36 CFR Part 1194, Appendices A, C, and D (2017) | 41 |
| `en301549` | [EN 301 549](https://www.etsi.org/deliver/etsi_en/301500_301599/301549/03.02.01_60/en_301549v030201p.pdf) | accessibility | EN 301 549 V3.2.1 (2021-03), harmonised standard for Directive (EU) 2016/2102 | 53 |
| `ada` | [Americans with Disabilities Act (digital accessibility)](https://www.ada.gov/resources/2024-03-08-web-rule/) | accessibility | ADA Title II (28 CFR Part 35, Subpart H, 2024 rule) and Title III (42 U.S.C. §12181 et seq.) | 50 |
| `eaa` | [European Accessibility Act](https://eur-lex.europa.eu/eli/dir/2019/882/oj) | accessibility | Directive (EU) 2019/882 (national transpositions applicable from 28 June 2025) | 51 |


Regimes not modelled (always listed in reports): China PIPL, India DPDP Act 2023, Japan APPI, Singapore PDPA, South Africa POPIA, Australia Privacy Act 1988, New Zealand Privacy Act 2020, Switzerland revFADP, Quebec Law 25 (beyond PIPEDA notes), US FERPA, the FTC Health Breach Notification Rule, the EU Data Act, NIS2 and DORA, Ontario AODA and the Accessible Canada Act, the UK Public Sector Bodies Accessibility Regulations 2018, and sector regulators such as FINRA, MAS TRM, and HKMA.

---

## Privacy, Security-Control & License Rules

The Example references column lists what a finding cites when every framework is in scope; reports cite only the selected frameworks.

Detection runs over code, templates, schemas and migrations (SQL, Prisma, GraphQL, Protobuf, ORM models), infrastructure code (Terraform, Bicep, CloudFormation, Kubernetes), dependency manifests (npm, Python, Ruby, Go, Gradle, Maven, CocoaPods, Dart, NuGet, Composer), mobile manifests, and privacy notices. Validators reduce false positives: card numbers must pass Luhn and a card-brand IIN check and must not be published test numbers, SSNs exclude invalid and well-known sample ranges, emails exclude reserved example domains and role mailboxes (real providers such as mail.com and email.com are not exempt, and `mailto:` addresses are detected while URL userinfo is not), log rules ignore message text and masked values, and endpoint rules ignore localhost, private networks, and XML namespaces.

| Rule | Severity | Confidence | Detects | Example references |
| --- | --- | --- | --- | --- |
| `pii-in-logs` | high | medium | Personal data passed to a log or print call | GDPR Art. 5(1)(c); GDPR Art. 25; UK GDPR Art. 5 (+9) |
| `secret-in-logs` | high | medium | Credential or token passed to a log or print call | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+9) |
| `pii-literal-ssn` | high | medium | US Social Security number pattern in source or fixtures | ISO/IEC 27001:2022 A.5.34; ISO/IEC 27001:2022 A.8.11–A.8.12; ISO/IEC 27001:2022 A.8.33 |
| `pii-literal-card` | critical | high | Card number that passes Luhn and IIN checks (not a published test number) | PCI DSS Req. 3.3.1; PCI DSS Req. 3.5.1; ISO/IEC 27001:2022 A.5.34 (+2) |
| `pii-literal-email` | low | low | Email address in code or data fixtures | ISO/IEC 27001:2022 A.8.11–A.8.12; ISO/IEC 27001:2022 A.8.33 |
| `card-security-code-stored` | critical | medium | Schema stores card verification code, track data, or PIN block | PCI DSS Req. 3.3.1; NIST CSF 2.0 PR.DS-01 |
| `pan-field-stored` | high | medium | Schema field appears to store a full card number | PCI DSS Req. 3.5.1; NIST CSF 2.0 PR.DS-01; NIST SP 800-53 SC-28 |
| `government-id-field-plaintext` | medium | low | Government identifier field without an encryption or tokenization marker | NIST SP 800-53 SC-28 |
| `tracker-without-consent-manager` | high | low | Client-side tracking detected with no consent manager or consent mode | GDPR Arts. 4(11), 7; PECR Reg. 6; ePrivacy Directive Art. 5(3) (+5) |
| `session-replay-detected` | medium | medium | Session replay tooling records user interactions | GDPR Arts. 4(11), 7; PECR Reg. 6; ePrivacy Directive Art. 5(3) (+6) |
| `gpc-signal-unhandled` | medium | low | Advertising or cross-context tracking without Global Privacy Control handling | 11 CCR §7025; State opt-out provisions |
| `prechecked-consent` | medium | medium | Consent or marketing checkbox is pre-checked | GDPR Arts. 4(11), 7; GDPR Art. 25; 11 CCR §7004 (+1) |
| `remote-font-transfer` | low | medium | Fonts loaded from a third-party font CDN at runtime | GDPR Arts. 44–49 |
| `processor-undisclosed` | medium | low | Detected processor is not named in the repository's privacy notice | GDPR Arts. 12–14; UK GDPR Arts. 13–14; Cal. Civ. Code §1798.100; 11 CCR §7012 (+5) |
| `privacy-notice-missing` | low | low | Personal data or processors detected but no privacy notice found in this repository | GDPR Arts. 12–14; UK GDPR Arts. 13–14; Cal. Civ. Code §1798.100; 11 CCR §7012 (+5) |
| `cleartext-http-endpoint` | medium | medium | Cleartext http:// endpoint to a non-local host | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+10) |
| `tls-verification-disabled` | high | high | TLS certificate verification disabled | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+10) |
| `db-tls-disabled` | medium | high | Database connection disables TLS or trusts any certificate | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+10) |
| `weak-cryptography` | medium | medium | Weak or deprecated cryptographic algorithm or mode | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+6) |
| `password-hash-weak` | high | medium | Password hashed with a fast general-purpose hash | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+8) |
| `cookie-insecure-flags` | medium | medium | Cookie explicitly set without Secure or HttpOnly, or a token written via document.cookie | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+4) |
| `csp-report-only` | medium | medium | Content-Security-Policy is report-only with no enforced policy | PCI DSS Req. 6.4.3; ISO/IEC 27001:2022 A.8.9; NIST SP 800-53 CM-6, CM-8 |
| `payment-script-without-sri` | medium | low | Third-party script on a payment page without Subresource Integrity | PCI DSS Req. 6.4.3; PCI DSS Req. 11.6.1 |
| `iac-public-storage` | high | medium | Infrastructure code allows public access to storage | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+8) |
| `iac-open-ingress` | medium | low | Ingress rule open to the whole internet | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+7) |
| `iac-encryption-disabled` | high | medium | Infrastructure code disables encryption or allows outdated TLS | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+10) |
| `fk-set-null-orphans` | low | low | Foreign key to a person-like table uses ON DELETE SET NULL | GDPR Arts. 15–22; UK GDPR Arts. 15–22; Cal. Civ. Code §1798.105 (+8) |
| `soft-delete-without-purge` | low | low | Soft delete markers with no purge or retention job found | GDPR Art. 5(1)(e); GDPR Arts. 15–22; UK GDPR Art. 5 (+11) |
| `unsubscribe-header-missing` | low | low | Marketing email sending without List-Unsubscribe headers | PECR Reg. 22; ePrivacy Directive Art. 13 |
| `ios-privacy-manifest-missing` | medium | medium | iOS project without a PrivacyInfo.xcprivacy privacy manifest | Platform policy (not mapped) |
| `license-strong-copyleft` | medium (high for AGPL/SSPL) | medium | Direct dependency under a strong copyleft license (SPDX `OR` takes the least restrictive option, `AND` the most restrictive; severity follows that choice) | ISO/IEC 27001:2022 A.5.32; Copyleft obligations (GPL, AGPL, LGPL, MPL, EPL) |
| `license-source-available` | medium (high for SSPL) | medium | Direct dependency under a source-available or non-commercial license | ISO/IEC 27001:2022 A.5.32; Source-available and non-commercial licenses |
| `license-unknown` | low | medium | Direct dependency with a missing or unrecognized license | ISO/IEC 27001:2022 A.5.32; NIST CSF 2.0 GV.SC; SPDX license inventory |
| `secrets-detected` | high | medium | Secret patterns from `backstage security scan`, values redacted | GDPR Art. 32; UK GDPR Art. 5; Cal. Civ. Code §§1798.81.5, 1798.150 (+7) |


Signals are supporting evidence, never proof. They come from file paths (privacy notice, cookie notice, accessibility statement, SECURITY.md, SBOM, LICENSE, iOS privacy manifest, dependency automation, CI pipelines, CODEOWNERS, incident runbooks, RoPA and DPIA records) and content (DSAR routes, retention jobs, audit logging, security headers, MFA, field encryption, GPC handling, List-Unsubscribe, age gates, AI disclosures, backup settings, consent managers).

---

## Accessibility Rules

The scanner tokenizes markup with JSX braces, spreads, and Angular, Vue, Svelte, and Blazor bindings in mind. Elements with spread props, dynamic ids, or components it cannot resolve are skipped rather than guessed, and test and story files are excluded. Contrast is computed only for literal opaque color pairs declared together, using the WCAG luminance formula and the large-text threshold.

| Rule | WCAG | Severity | Basis | Detects |
| --- | --- | --- | --- | --- |
| `img-alt-missing` | 1.1.1 | high | failure | Image has no alt attribute |
| `svg-img-name-missing` | 1.1.1 | high | failure | SVG with role=img has no accessible name |
| `control-label-missing` | 1.3.1, 3.3.2, 4.1.2 | high | failure | Form control has no programmatic label |
| `button-name-missing` | 4.1.2 | high | failure | Button has no accessible name |
| `link-name-missing` | 2.4.4, 4.1.2 | high | failure | Link has no accessible name |
| `link-text-generic` | 2.4.4 | low | advisory | Link text is generic |
| `html-lang-missing` | 3.1.1 | medium | failure | Document root has no lang attribute |
| `page-title-missing` | 2.4.2 | medium | failure | HTML document has no <title> |
| `click-handler-non-interactive` | 2.1.1, 4.1.2 | high | failure | Click handler on a non-interactive element without keyboard support |
| `tabindex-positive` | 2.4.3 | medium | failure | Positive tabindex overrides the natural focus order |
| `aria-hidden-focusable` | 4.1.2 | high | failure | aria-hidden content is keyboard focusable |
| `aria-role-invalid` | 4.1.2 | medium | failure | Unknown or abstract ARIA role |
| `aria-attribute-invalid` | 4.1.2 | medium | failure | Unknown aria-* attribute (often a misspelling such as aria-labeledby) |
| `media-autoplay-audio` | 1.4.2 | medium | failure | Media autoplays with sound |
| `video-captions-missing` | 1.2.2 | medium | advisory | Video element has no captions track in markup |
| `viewport-zoom-disabled` | 1.4.4 | high | failure | Viewport disables or limits zoom |
| `focus-outline-removed` | 2.4.7 | medium | failure | Focus outline removed without a visible replacement |
| `contrast-insufficient` | 1.4.3 | high | failure | Declared text and background colors fall below the contrast minimum |
| `motion-preference-unsupported` | 2.2.2 | low | advisory | Animations without any prefers-reduced-motion handling |
| `heading-level-skipped` | 1.3.1 | low | advisory | Heading levels skip in this document |
| `iframe-title-missing` | 4.1.2 | medium | failure | iframe has no accessible name |
| `autocomplete-missing` | 1.3.5 | low | advisory | Personal-data field without an autocomplete token |
| `paste-blocked` | 3.3.8 | high | failure | Paste is blocked on an authentication field (password, `autocomplete` credential or one-time-code token, or a name/id such as password, otp, pin, or login) |
| `paste-blocked-field` | — | low | advisory | Paste is blocked on any other input (best practice; 3.3.8 covers authentication only) |
| `table-headers-missing` | 1.3.1 | low | advisory | Table markup has no header cells |
| `blink-marquee` | 2.2.2 | medium | failure | Obsolete moving element (<marquee>/<blink>) |
| `meta-refresh-timed` | 2.2.1 | medium | failure | Timed meta refresh or redirect |
| `duplicate-id` | 1.3.1, 4.1.2 | low | advisory | Duplicate id in one HTML document |


Automated checks cover 18 of 55 WCAG 2.2 A and AA criteria. The rest are `manual-only`, and every criterion keeps a manual test procedure. 4.1.1 Parsing appears only in 2.0 and 2.1 baselines, recorded as satisfied by W3C errata.

---

## Evidence Packs and Task Approval

`backstage compliance evidence` writes a reviewer-facing pack into private `.backstage/compliance/` state. It contains:

- project, commit (with an uncommitted-changes count), timestamp, Backstage version, fact-base date, frameworks and their source, and scope;
- ranked findings with control references;
- a control matrix per framework;
- accessibility coverage with manual tests, when a WCAG-based framework or baseline is in scope;
- the personal-data inventory, processors, consent tooling, and licenses;
- applicability suggestions, checks run, areas not evaluated, regimes not modelled, ignored files with their reasons, and every active suppression (rule, path, reason, owner, expiry, findings hidden) for both compliance and accessibility, plus expired and invalid entries;
- blank review and sign-off fields that are never filled automatically.

Privacy and compliance workflows declare `mode: critical` in `registry/workflows.json`, so the flow is: start, scan, fix, write evidence, the owner runs `workflows approve` in their own terminal (it binds to the current tree), a full `quality run` after approval, then `workflows complete --evidence <pack>`. The task records the SHA-256 of the pack.

---

## Skills Map

| Domain | Router | Specialists |
| --- | --- | --- |
| Compliance (critical) | `backstage-compliance` | `backstage-compliance-audit`, `backstage-compliance-health`, `backstage-compliance-payments`, `backstage-compliance-children`, `backstage-compliance-licenses`, `backstage-compliance-ai`, `backstage-compliance-breach` |
| Privacy (critical) | `backstage-privacy` | `backstage-privacy-map`, `backstage-privacy-impact`, `backstage-privacy-rights`, `backstage-privacy-retention`, `backstage-privacy-consent`, `backstage-privacy-notice` |
| Accessibility (standard; conformance is critical) | `backstage-accessibility` | `backstage-accessibility-keyboard`, `backstage-accessibility-semantics`, `backstage-accessibility-forms`, `backstage-accessibility-visual`, `backstage-accessibility-content`, `backstage-accessibility-documents`, `backstage-accessibility-mobile`, `backstage-accessibility-testing`, `backstage-accessibility-conformance` |

Presets: `privacy` (10 skills), `compliance` (12), and `accessibility` (12). Profiles: `privacy`, `compliance`, and `accessibility` pin the upstream references described in [Clients & Upstream Dependencies](integrations.md#compliance-privacy-and-accessibility-references). The `backstage-task`, `backstage-review`, `backstage-security`, and `backstage-release` skills route to these domains where relevant.

---

## Design Lessons from the Reviewed Upstreams

Five upstream projects were reviewed in depth at their pinned commits. Backstage adopts their strongest ideas in original form and avoids the failure modes the reviews found:

| Adopted | Avoided |
| --- | --- |
| Scope-first applicability with an authoritative project config | Inferring jurisdictions from hosting or silently widening scope |
| Pinpoint citations with source URLs and review dates kept apart from skill prose | Facts copied into skills that drift, or references that disagree with code |
| Checks-run and not-evaluated lists, refusing to call anything compliant | Banners or green scores that read as a pass |
| Router plus specialist skills with one shared findings schema and WCAG criterion validation | Best practice reported as WCAG failure; specialists with contradictory guidance |
| Luhn and IIN validation, masked previews, and field-name inventories | Scanners that print matched personal data or secrets |
| Expiring suppressions, approvals bound to the reviewed change, and independent review lanes | Session-wide unlocks, automatic commits and pushes, and unpinned `npx` at scan time |
| Code-versus-notice reconciliation in both directions | Treating "a consent banner exists" as proof that trackers are gated |

---

## Maintaining the Fact Base

1. Edit `src/compliance/frameworks.ts`. Paraphrase control text, cite pinpoint provisions, and update `FACT_BASE_REVIEWED` only after re-checking the sources.
2. Keep rules and controls linked: tests fail if a control references an unknown rule or signal, or if a rule maps to no control (except listed platform policies).
3. Add fixtures for new rules to `tests/compliance.test.ts`, including false-positive cases.
4. Run `bun run lint`, `bun run typecheck`, `bun test`, `bun run build`, and `bun scripts/package-smoke.ts`, then regenerate the tables in this guide.
