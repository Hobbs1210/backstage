// backstage-compliance-ignore-file: regulatory fact base whose prose matches signal patterns
import { criteriaFor, type WcagBaseline, wcagReference } from "./wcag";

/**
 * Versioned regulatory fact base. Control titles and verification steps are original
 * paraphrases (AICPA, ISO, and PCI SSC texts are licensed and are not reproduced).
 * Every framework records its source and the date it was last reviewed; reports flag
 * the fact base as stale after STALE_AFTER_DAYS.
 */
export const FACT_BASE_REVIEWED = "2026-12-03";
export const STALE_AFTER_DAYS = 180;

export type FrameworkKind =
  | "privacy"
  | "security"
  | "sector"
  | "accessibility"
  | "ai"
  | "licensing";

export interface Control {
  id: string;
  ref: string;
  title: string;
  verify: string;
  evidence: string;
  /** Scanner rules whose findings are gap evidence for this control. */
  rules?: string[];
  /** Scanner signals that provide evidence toward (never proof of) this control. */
  signals?: string[];
}

export interface Framework {
  id: string;
  name: string;
  kind: FrameworkKind;
  instrument: string;
  jurisdiction: string;
  source: string;
  reviewed: string;
  appliesWhen: string;
  notes?: string[];
  wcag?: WcagBaseline;
  controls: Control[];
}

const SECURITY_RULES = [
  "tls-verification-disabled",
  "cleartext-http-endpoint",
  "db-tls-disabled",
  "weak-cryptography",
  "password-hash-weak",
  "secret-in-logs",
  "secrets-detected",
  "iac-public-storage",
  "iac-encryption-disabled",
  "iac-open-ingress",
  "cookie-insecure-flags",
];
const TRANSIT_RULES = [
  "tls-verification-disabled",
  "cleartext-http-endpoint",
  "db-tls-disabled",
];
const ERASURE_RULES = ["fk-set-null-orphans", "soft-delete-without-purge"];
const NOTICE_RULES = ["privacy-notice-missing", "processor-undisclosed"];
const TRACKING_RULES = [
  "tracker-without-consent-manager",
  "session-replay-detected",
];

const wcagControls = (baseline: WcagBaseline): Control[] =>
  criteriaFor(baseline).map((c) => ({
    id: `wcag-${c.sc}`,
    ref: wcagReference(c.sc),
    title: c.name,
    verify: c.test,
    evidence:
      "Automated findings plus a recorded manual test (tester, assistive technology, browser, date).",
  }));

const FRAMEWORKS: Framework[] = [
  {
    id: "gdpr",
    name: "EU General Data Protection Regulation",
    kind: "privacy",
    instrument: "Regulation (EU) 2016/679",
    jurisdiction: "EU/EEA",
    source: "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Processing personal data in the context of an EU/EEA establishment, or offering goods/services to or monitoring the behaviour of people in the Union (Art. 3). Server location does not decide applicability.",
    notes: [
      "Supervisory-authority breach notification is due without undue delay and, where feasible, within 72 hours of awareness (Art. 33).",
      "National laws may lower the Art. 8 age of digital consent from 16 to as low as 13.",
    ],
    controls: [
      {
        id: "gdpr-5-1-c",
        ref: "GDPR Art. 5(1)(c)",
        title: "Data minimisation",
        verify:
          "Each collected field, log attribute, and analytics property is necessary for a stated purpose.",
        evidence:
          "Field-level inventory with purpose per field; minimisation decisions.",
        rules: ["pii-in-logs"],
      },
      {
        id: "gdpr-5-1-e",
        ref: "GDPR Art. 5(1)(e)",
        title: "Storage limitation",
        verify:
          "Retention periods are defined per data category and enforced by deletion or anonymisation jobs, including logs and backups.",
        evidence:
          "Retention schedule; TTL/purge job code; backup expiry settings.",
        rules: ["soft-delete-without-purge"],
        signals: ["retention-control"],
      },
      {
        id: "gdpr-6",
        ref: "GDPR Art. 6",
        title: "Lawful basis per purpose",
        verify:
          "A single documented lawful basis exists for each processing purpose; legitimate interests are backed by a balancing test.",
        evidence: "Record of processing with basis per purpose; LIA documents.",
      },
      {
        id: "gdpr-7",
        ref: "GDPR Arts. 4(11), 7",
        title: "Valid, demonstrable consent",
        verify:
          "Consent is affirmative, granular, informed, as easy to withdraw as to give, and recorded with text version and timestamp.",
        evidence: "Consent records schema; consent UI review; withdrawal flow.",
        rules: ["prechecked-consent", ...TRACKING_RULES],
        signals: ["consent-manager"],
      },
      {
        id: "gdpr-8",
        ref: "GDPR Art. 8",
        title: "Children's consent for online services",
        verify:
          "Where consent is the basis for information-society services offered to children, age assurance and parental authorisation apply below the national threshold.",
        evidence: "Age gate design; parental consent flow.",
        signals: ["age-gate"],
      },
      {
        id: "gdpr-9",
        ref: "GDPR Art. 9",
        title: "Special categories of personal data",
        verify:
          "Health, biometric, genetic, racial/ethnic, religious, political, union, sex-life or orientation data has an Art. 9(2) condition and heightened safeguards.",
        evidence:
          "Art. 9 condition per purpose; DPIA reference; access controls.",
      },
      {
        id: "gdpr-12-14",
        ref: "GDPR Arts. 12–14",
        title: "Transparency at collection",
        verify:
          "The notice names controller, purposes, bases, recipients/processors, transfers, retention, and rights, and matches what the code actually does.",
        evidence: "Published notice; processor inventory reconciliation.",
        rules: NOTICE_RULES,
        signals: ["privacy-notice"],
      },
      {
        id: "gdpr-15-22",
        ref: "GDPR Arts. 15–22",
        title: "Data subject rights",
        verify:
          "Access/export, rectification, erasure (propagated to processors, caches, search indexes, analytics, and backups), restriction, portability, and objection are operable within one month (extendable by two).",
        evidence:
          "DSAR runbook; export/delete endpoints; propagation tests on synthetic data.",
        rules: ERASURE_RULES,
        signals: ["dsar-endpoint"],
      },
      {
        id: "gdpr-25",
        ref: "GDPR Art. 25",
        title: "Data protection by design and by default",
        verify:
          "Defaults collect and expose the minimum; privacy-protective settings are on by default.",
        evidence: "Design review notes; default configuration.",
        rules: ["pii-in-logs", "prechecked-consent"],
      },
      {
        id: "gdpr-28",
        ref: "GDPR Art. 28",
        title: "Processors under contract",
        verify:
          "Every processor receiving personal data has an Art. 28(3) agreement and sub-processor flow-down.",
        evidence: "Processor inventory with DPA status.",
      },
      {
        id: "gdpr-30",
        ref: "GDPR Art. 30",
        title: "Records of processing activities",
        verify:
          "A RoPA lists purposes, categories of data and subjects, recipients, transfers, retention, and security measures.",
        evidence: "RoPA document cross-linked to the code inventory.",
        signals: ["ropa-record"],
      },
      {
        id: "gdpr-32",
        ref: "GDPR Art. 32",
        title: "Security of processing",
        verify:
          "Encryption in transit and at rest, pseudonymisation where appropriate, access control, resilience, and regular testing.",
        evidence: "Security controls evidence; test results.",
        rules: SECURITY_RULES,
        signals: ["encryption-library", "mfa-support"],
      },
      {
        id: "gdpr-33-34",
        ref: "GDPR Arts. 33–34",
        title: "Breach notification",
        verify:
          "Breaches can be detected, assessed, logged, and notified to the authority within 72 hours where feasible, and to individuals when high risk.",
        evidence: "Incident runbook; breach register; audit logs.",
        signals: ["audit-logging", "incident-runbook"],
      },
      {
        id: "gdpr-35",
        ref: "GDPR Art. 35",
        title: "Data protection impact assessment",
        verify:
          "Likely high-risk processing (e.g., large-scale special categories, systematic monitoring, profiling with significant effects) has a DPIA before launch.",
        evidence: "DPIA screening record (negative results recorded too).",
        signals: ["dpia-record"],
      },
      {
        id: "gdpr-44-49",
        ref: "GDPR Arts. 44–49",
        title: "International transfers",
        verify:
          "Each transfer outside the EEA relies on adequacy (including the EU-US Data Privacy Framework for certified recipients), SCCs with a transfer impact assessment, BCRs, or a narrow Art. 49 derogation.",
        evidence: "Transfer map per processor and region.",
        rules: ["remote-font-transfer"],
      },
    ],
  },
  {
    id: "uk-gdpr",
    name: "UK GDPR, Data Protection Act 2018 and PECR",
    kind: "privacy",
    instrument:
      "UK GDPR (retained Regulation (EU) 2016/679); Data Protection Act 2018; Privacy and Electronic Communications (EC Directive) Regulations 2003",
    jurisdiction: "United Kingdom",
    source: "https://www.legislation.gov.uk/ukpga/2018/12/contents",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Processing in the context of a UK establishment, or targeting/monitoring people in the UK.",
    notes: [
      "The Data (Use and Access) Act 2025 amends parts of UK data protection law; verify commencement of provisions you rely on.",
      "International transfers use UK adequacy regulations, the IDTA, or the UK Addendum to EU SCCs.",
    ],
    controls: [
      {
        id: "ukgdpr-principles",
        ref: "UK GDPR Art. 5",
        title: "Principles (minimisation, storage limitation, security)",
        verify:
          "Same engineering checks as the EU principles: necessity per field, enforced retention, appropriate security.",
        evidence: "Inventory, retention schedule, security evidence.",
        rules: ["pii-in-logs", "soft-delete-without-purge", ...SECURITY_RULES],
        signals: ["retention-control"],
      },
      {
        id: "ukgdpr-transparency",
        ref: "UK GDPR Arts. 13–14",
        title: "Transparency",
        verify: "Notice content matches collected data and processors.",
        evidence: "Notice reconciliation.",
        rules: NOTICE_RULES,
        signals: ["privacy-notice"],
      },
      {
        id: "ukgdpr-rights",
        ref: "UK GDPR Arts. 15–22",
        title: "Data subject rights",
        verify:
          "Rights requests are fulfilled within one month, including erasure propagation.",
        evidence: "DSAR runbook and endpoints.",
        rules: ERASURE_RULES,
        signals: ["dsar-endpoint"],
      },
      {
        id: "ukgdpr-breach",
        ref: "UK GDPR Art. 33",
        title: "Breach reporting to the ICO",
        verify:
          "Reportable breaches reach the ICO within 72 hours where feasible.",
        evidence: "Incident runbook.",
        signals: ["incident-runbook", "audit-logging"],
      },
      {
        id: "pecr-6",
        ref: "PECR Reg. 6",
        title: "Cookies and similar technologies",
        verify:
          "Non-essential cookies, pixels, and local storage are set only after consent.",
        evidence:
          "Consent manager configuration; clean-browser network capture before consent.",
        rules: TRACKING_RULES,
        signals: ["consent-manager"],
      },
      {
        id: "pecr-22",
        ref: "PECR Reg. 22",
        title: "Electronic marketing",
        verify:
          "Marketing email/SMS requires consent or the soft opt-in, with a simple opt-out in every message.",
        evidence:
          "Opt-in records; unsubscribe handling honoured on the next send.",
        rules: ["unsubscribe-header-missing"],
        signals: ["unsubscribe-header"],
      },
      {
        id: "uk-aadc",
        ref: "DPA 2018 s. 123 (Age Appropriate Design Code)",
        title: "Children's code",
        verify:
          "Services likely to be accessed by children use high-privacy defaults, geolocation off by default, no nudge techniques, and minimal profiling.",
        evidence: "Child-likelihood assessment; default settings review.",
        signals: ["age-gate"],
      },
    ],
  },
  {
    id: "eprivacy",
    name: "EU ePrivacy Directive",
    kind: "privacy",
    instrument: "Directive 2002/58/EC as amended by Directive 2009/136/EC",
    jurisdiction: "EU/EEA (national transpositions)",
    source: "https://eur-lex.europa.eu/eli/dir/2002/58/oj",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Storing or accessing information on users' devices, or sending electronic marketing, to people in the EU.",
    controls: [
      {
        id: "eprivacy-5-3",
        ref: "ePrivacy Directive Art. 5(3)",
        title: "Prior consent for device storage and access",
        verify:
          "Only strictly necessary storage runs before consent; analytics, advertising, and replay tags wait for an affirmative choice, and rejecting is as easy as accepting.",
        evidence:
          "Network and cookie capture in a clean browser before and after consent.",
        rules: TRACKING_RULES,
        signals: ["consent-manager"],
      },
      {
        id: "eprivacy-13",
        ref: "ePrivacy Directive Art. 13",
        title: "Unsolicited communications",
        verify:
          "Electronic marketing has prior consent (or the existing-customer exception) and an opt-out in every message.",
        evidence: "Opt-in records; unsubscribe flow.",
        rules: ["unsubscribe-header-missing"],
        signals: ["unsubscribe-header"],
      },
    ],
  },
  {
    id: "ccpa",
    name: "California Consumer Privacy Act (as amended by CPRA)",
    kind: "privacy",
    instrument:
      "Cal. Civ. Code §1798.100 et seq.; CCPA Regulations, Cal. Code Regs. tit. 11, §7000 et seq.",
    jurisdiction: "California, USA",
    source: "https://cppa.ca.gov/regulations/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "For-profit businesses meeting a §1798.140(d) threshold (inflation-adjusted revenue, volume of consumers/households, or majority revenue from selling/sharing personal information).",
    notes: [
      "Regulations on risk assessments, cybersecurity audits, and automated decision-making technology phase in from 2026; verify the dates that apply to you.",
      "Consumer request responses are due within 45 days (extendable once by 45); opt-out requests must be honoured within 15 business days.",
    ],
    controls: [
      {
        id: "ccpa-100",
        ref: "Cal. Civ. Code §1798.100; 11 CCR §7012",
        title: "Notice at collection",
        verify:
          "Categories, purposes, retention, and sale/share status are disclosed at or before collection.",
        evidence:
          "Notice at collection placement; reconciliation with the inventory.",
        rules: NOTICE_RULES,
        signals: ["privacy-notice"],
      },
      {
        id: "ccpa-105",
        ref: "Cal. Civ. Code §1798.105",
        title: "Right to delete",
        verify:
          "Deletion removes or de-identifies the consumer's data and notifies service providers and contractors.",
        evidence: "Deletion propagation test on synthetic data.",
        rules: ERASURE_RULES,
        signals: ["dsar-endpoint"],
      },
      {
        id: "ccpa-106-115",
        ref: "Cal. Civ. Code §§1798.106, 1798.110, 1798.115",
        title: "Rights to correct and to know",
        verify:
          "Correction and access requests can be verified and fulfilled across stores.",
        evidence: "Request workflow; export coverage.",
        signals: ["dsar-endpoint"],
      },
      {
        id: "ccpa-120-135",
        ref: "Cal. Civ. Code §§1798.120, 1798.135",
        title: "Opt-out of sale or sharing",
        verify:
          "Cross-context behavioural advertising and data sales stop after a 'Do Not Sell or Share' choice or alternative opt-out link.",
        evidence: "Opt-out link; tag behaviour after opt-out.",
        rules: TRACKING_RULES,
      },
      {
        id: "ccpa-7025",
        ref: "11 CCR §7025",
        title: "Opt-out preference signals (Global Privacy Control)",
        verify:
          "A GPC signal is treated as a valid opt-out of sale/sharing for that browser or device.",
        evidence:
          "Code handling navigator.globalPrivacyControl or the Sec-GPC header; test with GPC enabled.",
        rules: ["gpc-signal-unhandled"],
        signals: ["gpc-handling"],
      },
      {
        id: "ccpa-121",
        ref: "Cal. Civ. Code §1798.121",
        title: "Limit use of sensitive personal information",
        verify:
          "Sensitive PI (precise geolocation, government IDs, account credentials, health, biometrics, etc.) is used only for permitted purposes or a 'Limit' option is offered.",
        evidence: "Sensitive-PI inventory and purpose map.",
      },
      {
        id: "ccpa-7004",
        ref: "11 CCR §7004",
        title: "Symmetry in choice; no dark patterns",
        verify:
          "Privacy choices are equally easy, with no pre-selected or confusing options.",
        evidence: "UI review of consent and opt-out flows.",
        rules: ["prechecked-consent"],
      },
      {
        id: "ccpa-150",
        ref: "Cal. Civ. Code §§1798.81.5, 1798.150",
        title: "Reasonable security",
        verify:
          "Reasonable security procedures protect personal information; failures enable a private right of action for certain breaches.",
        evidence: "Security controls evidence.",
        rules: SECURITY_RULES,
        signals: ["encryption-library", "mfa-support"],
      },
    ],
  },
  {
    id: "us-state-privacy",
    name: "US comprehensive state privacy laws and sector statutes",
    kind: "privacy",
    instrument:
      "e.g., Virginia CDPA, Colorado CPA, Connecticut CTDPA, Texas TDPSA, Oregon OCPA; Illinois BIPA (740 ILCS 14); Washington My Health My Data Act (RCW 19.373)",
    jurisdiction: "United States (state by state)",
    source:
      "https://iapp.org/resources/article/us-state-privacy-legislation-tracker/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Thresholds differ per state (consumers processed, revenue from sales). BIPA and MHMDA have no revenue threshold.",
    notes: [
      "Laws and amendments change frequently; confirm the current list and thresholds for each state where you have consumers.",
    ],
    controls: [
      {
        id: "state-rights",
        ref: "State consumer-rights provisions",
        title: "Access, correction, deletion, portability",
        verify:
          "Rights requests are verifiable and fulfilled within the statutory window (commonly 45 days), with an appeal process where required.",
        evidence: "Request workflow and appeal path.",
        rules: ERASURE_RULES,
        signals: ["dsar-endpoint"],
      },
      {
        id: "state-optout",
        ref: "State opt-out provisions",
        title: "Opt-out of targeted advertising, sale, and profiling",
        verify:
          "Targeted advertising and sales stop after opt-out; universal opt-out mechanisms are honoured where required (e.g., Colorado, Connecticut).",
        evidence: "Opt-out handling; GPC behaviour.",
        rules: ["gpc-signal-unhandled", ...TRACKING_RULES],
        signals: ["gpc-handling"],
      },
      {
        id: "state-sensitive",
        ref: "State sensitive-data provisions",
        title: "Opt-in consent for sensitive data",
        verify:
          "Sensitive data (health, biometrics, precise geolocation, children's data, etc.) is processed only with consent where required.",
        evidence: "Consent records for sensitive categories.",
      },
      {
        id: "state-dpa",
        ref: "State data protection assessment provisions",
        title: "Data protection assessments",
        verify:
          "Targeted advertising, sales, sensitive-data processing, and risky profiling have documented assessments.",
        evidence: "Assessment records.",
        signals: ["dpia-record"],
      },
      {
        id: "bipa-15",
        ref: "740 ILCS 14/15",
        title: "Biometric identifiers (Illinois BIPA)",
        verify:
          "Written notice and release before collection, a public retention and destruction schedule, and no sale or profit from biometric data.",
        evidence: "Biometric consent records; published retention schedule.",
      },
      {
        id: "mhmda",
        ref: "RCW 19.373",
        title: "Consumer health data (Washington MHMDA)",
        verify:
          "A separate consumer health data privacy policy, consent before collection and sharing, and a valid signed authorization before any sale.",
        evidence: "Health data policy; consent and authorization records.",
      },
    ],
  },
  {
    id: "lgpd",
    name: "Brazil General Data Protection Law (LGPD)",
    kind: "privacy",
    instrument: "Lei nº 13.709/2018",
    jurisdiction: "Brazil",
    source:
      "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Processing in Brazil, offering goods/services to people in Brazil, or personal data collected in Brazil (Art. 3).",
    notes: [
      "ANPD Resolution CD/ANPD nº 15/2024 sets incident communication to the ANPD and data subjects within 3 business days of knowledge, subject to its criteria.",
    ],
    controls: [
      {
        id: "lgpd-6-7",
        ref: "LGPD Arts. 6–7",
        title: "Principles and legal bases",
        verify:
          "Each purpose maps to one of the Art. 7 legal bases; necessity and purpose limitation hold.",
        evidence: "Processing record with basis per purpose.",
        rules: ["pii-in-logs"],
      },
      {
        id: "lgpd-11",
        ref: "LGPD Art. 11",
        title: "Sensitive personal data",
        verify:
          "Sensitive data processing meets an Art. 11 basis with specific safeguards.",
        evidence: "Sensitive data inventory and basis.",
      },
      {
        id: "lgpd-14",
        ref: "LGPD Art. 14",
        title: "Children and adolescents",
        verify:
          "Processing serves the child's best interest; children's data requires specific parental consent.",
        evidence: "Age gate and consent flow.",
        signals: ["age-gate"],
      },
      {
        id: "lgpd-18",
        ref: "LGPD Art. 18",
        title: "Data subject rights",
        verify:
          "Confirmation, access, correction, anonymisation/blocking/deletion, portability, and information about sharing are operable.",
        evidence: "Rights workflow.",
        rules: ERASURE_RULES,
        signals: ["dsar-endpoint"],
      },
      {
        id: "lgpd-37-38",
        ref: "LGPD Arts. 37–38",
        title: "Processing records and impact report (RIPD)",
        verify:
          "Operations are recorded and a data protection impact report exists where required.",
        evidence: "Records; RIPD.",
        signals: ["ropa-record", "dpia-record"],
      },
      {
        id: "lgpd-46-48",
        ref: "LGPD Arts. 46, 48",
        title: "Security and incident communication",
        verify:
          "Technical and administrative measures protect data; relevant incidents are communicated to the ANPD and data subjects.",
        evidence: "Security evidence; incident runbook.",
        rules: SECURITY_RULES,
        signals: ["incident-runbook"],
      },
      {
        id: "lgpd-33",
        ref: "LGPD Arts. 33–36",
        title: "International transfers",
        verify:
          "Transfers rely on adequacy, standard contractual clauses, or another Art. 33 mechanism.",
        evidence: "Transfer map.",
      },
    ],
  },
  {
    id: "pipeda",
    name: "Canada PIPEDA",
    kind: "privacy",
    instrument:
      "Personal Information Protection and Electronic Documents Act, S.C. 2000, c. 5 (Schedule 1 principles; s. 10.1 breach reporting)",
    jurisdiction:
      "Canada (federal; provincial laws such as Quebec Law 25 may also apply)",
    source: "https://laws-lois.justice.gc.ca/eng/acts/P-8.6/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Private-sector organizations collecting, using, or disclosing personal information in the course of commercial activity, except where substantially similar provincial law applies.",
    controls: [
      {
        id: "pipeda-4-2-4-4",
        ref: "PIPEDA Sch. 1, Principles 4.2–4.4",
        title: "Identify purposes, consent, limit collection",
        verify:
          "Purposes are identified at or before collection, meaningful consent is obtained, and collection is limited to those purposes.",
        evidence: "Purpose map; consent flows.",
        rules: ["pii-in-logs", "prechecked-consent", ...TRACKING_RULES],
      },
      {
        id: "pipeda-4-5",
        ref: "PIPEDA Sch. 1, Principle 4.5",
        title: "Limit use, disclosure, and retention",
        verify:
          "Data is retained only as long as necessary and destroyed or anonymised afterwards.",
        evidence: "Retention schedule and jobs.",
        rules: ERASURE_RULES,
        signals: ["retention-control"],
      },
      {
        id: "pipeda-4-7",
        ref: "PIPEDA Sch. 1, Principle 4.7",
        title: "Safeguards",
        verify: "Security safeguards are appropriate to sensitivity.",
        evidence: "Security evidence.",
        rules: SECURITY_RULES,
      },
      {
        id: "pipeda-4-8-4-9",
        ref: "PIPEDA Sch. 1, Principles 4.8–4.9",
        title: "Openness and individual access",
        verify:
          "Policies are available and individuals can access and correct their information.",
        evidence: "Published policy; access workflow.",
        rules: NOTICE_RULES,
        signals: ["privacy-notice", "dsar-endpoint"],
      },
      {
        id: "pipeda-10-1",
        ref: "PIPEDA s. 10.1",
        title: "Breach of security safeguards",
        verify:
          "Breaches posing a real risk of significant harm are reported to the OPC and individuals as soon as feasible, and all breaches are recorded and kept for 24 months.",
        evidence: "Breach register; incident runbook.",
        signals: ["incident-runbook"],
      },
    ],
  },
  {
    id: "hipaa",
    name: "HIPAA Privacy, Security, and Breach Notification Rules",
    kind: "sector",
    instrument: "45 CFR Parts 160 and 164",
    jurisdiction: "United States",
    source: "https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Covered entities (health plans, clearinghouses, providers conducting standard electronic transactions) and their business associates handling protected health information.",
    notes: [
      "A 2025 proposed rule would remove the distinction between required and addressable Security Rule specifications; verify its current status.",
      "Consumer health apps outside HIPAA may fall under the FTC Health Breach Notification Rule or state health-data laws.",
    ],
    controls: [
      {
        id: "hipaa-312-a",
        ref: "45 CFR §164.312(a)",
        title: "Access control",
        verify:
          "Unique user identification, emergency access, automatic logoff, and encryption/decryption of ePHI at rest where reasonable and appropriate.",
        evidence:
          "Auth and session configuration; storage encryption evidence.",
        rules: [
          "iac-public-storage",
          "iac-encryption-disabled",
          "secrets-detected",
        ],
        signals: ["encryption-library"],
      },
      {
        id: "hipaa-312-b",
        ref: "45 CFR §164.312(b)",
        title: "Audit controls",
        verify: "Activity in systems containing ePHI is recorded and examined.",
        evidence: "Audit log design and retention.",
        signals: ["audit-logging"],
      },
      {
        id: "hipaa-312-c",
        ref: "45 CFR §164.312(c)",
        title: "Integrity",
        verify: "ePHI is protected from improper alteration or destruction.",
        evidence: "Integrity controls (checksums, immutable logs, backups).",
      },
      {
        id: "hipaa-312-d",
        ref: "45 CFR §164.312(d)",
        title: "Person or entity authentication",
        verify: "Users and systems are authenticated before accessing ePHI.",
        evidence: "Authentication and MFA configuration.",
        signals: ["mfa-support"],
      },
      {
        id: "hipaa-312-e",
        ref: "45 CFR §164.312(e)",
        title: "Transmission security",
        verify:
          "ePHI in transit is protected against interception, with encryption where reasonable and appropriate.",
        evidence: "TLS configuration evidence.",
        rules: TRANSIT_RULES,
      },
      {
        id: "hipaa-308-a-1",
        ref: "45 CFR §164.308(a)(1)",
        title: "Risk analysis and management",
        verify:
          "An accurate, thorough risk analysis exists and risks are reduced to reasonable levels.",
        evidence: "Risk analysis document.",
      },
      {
        id: "hipaa-308-a-6-7",
        ref: "45 CFR §164.308(a)(6)–(7)",
        title: "Incident procedures and contingency plan",
        verify:
          "Security incidents are handled and documented; data backup and disaster recovery plans exist.",
        evidence: "Incident runbook; backup configuration.",
        signals: ["incident-runbook", "backup-config"],
      },
      {
        id: "hipaa-502-b",
        ref: "45 CFR §§164.502(b), 164.514(d)",
        title: "Minimum necessary",
        verify:
          "Uses and disclosures of PHI, including logs, analytics, and support tooling, are limited to the minimum necessary.",
        evidence: "Data flow review of logs and third-party tools.",
        rules: ["pii-in-logs", "session-replay-detected"],
      },
      {
        id: "hipaa-514-b",
        ref: "45 CFR §164.514(b)",
        title: "De-identification",
        verify:
          "Datasets treated as de-identified meet Safe Harbor (all 18 identifier types removed, no actual knowledge) or Expert Determination.",
        evidence: "De-identification method record.",
      },
      {
        id: "hipaa-504-e",
        ref: "45 CFR §§164.502(e), 164.504(e), 164.314(a)",
        title: "Business associate agreements",
        verify:
          "Every vendor creating, receiving, maintaining, or transmitting PHI has a BAA (including hosting, logging, email, analytics, and AI providers).",
        evidence: "Processor inventory with BAA status.",
      },
      {
        id: "hipaa-404-408",
        ref: "45 CFR §§164.404–164.408",
        title: "Breach notification",
        verify:
          "Individuals are notified without unreasonable delay and no later than 60 days after discovery; HHS and, for over 500 residents of a state, media notice follow the rule's timelines.",
        evidence: "Breach runbook and decision log.",
        signals: ["incident-runbook"],
      },
    ],
  },
  {
    id: "pci-dss",
    name: "PCI DSS v4.0.1",
    kind: "sector",
    instrument:
      "Payment Card Industry Data Security Standard v4.0.1 (PCI SSC, 2024)",
    jurisdiction: "Global (contractual, via card brands and acquirers)",
    source: "https://www.pcisecuritystandards.org/document_library/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Entities that store, process, or transmit cardholder data or sensitive authentication data, or can affect its security. Tokenized or redirect/iframe payment flows reduce but do not remove scope.",
    notes: [
      "Requirements that were future-dated best practices became mandatory on 31 March 2025.",
    ],
    controls: [
      {
        id: "pci-3-2-1",
        ref: "PCI DSS Req. 3.2.1",
        title: "Minimize stored account data",
        verify:
          "Account data storage is limited to what is needed, with defined retention and secure deletion.",
        evidence: "Data inventory; retention jobs.",
        rules: ["soft-delete-without-purge"],
        signals: ["retention-control"],
      },
      {
        id: "pci-3-3-1",
        ref: "PCI DSS Req. 3.3.1",
        title: "No sensitive authentication data after authorization",
        verify:
          "Card verification codes, full track data, and PIN blocks are never retained after authorization, even encrypted.",
        evidence: "Schema and log review.",
        rules: ["card-security-code-stored"],
      },
      {
        id: "pci-3-4-1",
        ref: "PCI DSS Req. 3.4.1",
        title: "Mask PAN when displayed",
        verify:
          "Displays show at most the BIN and last four digits unless a business need is documented.",
        evidence: "UI and report masking review.",
      },
      {
        id: "pci-3-5-1",
        ref: "PCI DSS Req. 3.5.1",
        title: "Render stored PAN unreadable",
        verify:
          "Stored PAN uses tokenization, truncation, keyed hashing, or strong cryptography.",
        evidence: "Storage design; tokenization provider evidence.",
        rules: ["pan-field-stored", "pii-literal-card"],
        signals: ["encryption-library"],
      },
      {
        id: "pci-4-2-1",
        ref: "PCI DSS Req. 4.2.1",
        title: "Strong cryptography in transmission",
        verify:
          "PAN sent over open, public networks uses strong cryptography with trusted certificates.",
        evidence: "TLS configuration evidence.",
        rules: TRANSIT_RULES,
      },
      {
        id: "pci-6-3-3",
        ref: "PCI DSS Req. 6.3.3",
        title: "Patch known vulnerabilities",
        verify:
          "Critical security patches are installed within one month of release.",
        evidence: "Dependency automation and patch records.",
        signals: ["dependency-automation"],
      },
      {
        id: "pci-6-4-3",
        ref: "PCI DSS Req. 6.4.3",
        title: "Payment page script management",
        verify:
          "Every script on payment pages is authorized, its integrity is assured, and an inventory with justification exists.",
        evidence: "Script inventory; SRI or CSP evidence.",
        rules: ["payment-script-without-sri", "csp-report-only"],
      },
      {
        id: "pci-8-4-2",
        ref: "PCI DSS Req. 8.4.2",
        title: "MFA into the cardholder data environment",
        verify: "MFA is required for all access into the CDE.",
        evidence: "Identity provider configuration.",
        signals: ["mfa-support"],
      },
      {
        id: "pci-10-2-1",
        ref: "PCI DSS Req. 10.2.1",
        title: "Audit logs",
        verify:
          "Audit logs capture access to cardholder data, admin actions, and authentication events, without logging PAN or SAD.",
        evidence: "Log schema review.",
        rules: ["pii-in-logs", "secret-in-logs"],
        signals: ["audit-logging"],
      },
      {
        id: "pci-11-6-1",
        ref: "PCI DSS Req. 11.6.1",
        title: "Payment page change and tamper detection",
        verify:
          "Unauthorized changes to payment page scripts and security-impacting headers are detected and alerted.",
        evidence: "Tamper-detection tooling evidence.",
        rules: ["payment-script-without-sri"],
      },
    ],
  },
  {
    id: "glba",
    name: "GLBA Safeguards Rule",
    kind: "sector",
    instrument:
      "16 CFR Part 314 (FTC Standards for Safeguarding Customer Information)",
    jurisdiction:
      "United States (non-bank financial institutions under FTC jurisdiction)",
    source:
      "https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-314",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Financial institutions under FTC jurisdiction (e.g., lenders, brokers, tax preparers, some fintechs) holding customer information.",
    controls: [
      {
        id: "glba-314-4-c-3",
        ref: "16 CFR §314.4(c)(3)",
        title: "Encryption in transit and at rest",
        verify:
          "Customer information is encrypted in transit over external networks and at rest, or compensating controls are approved.",
        evidence: "Encryption evidence.",
        rules: [...TRANSIT_RULES, "iac-encryption-disabled"],
        signals: ["encryption-library"],
      },
      {
        id: "glba-314-4-c-5",
        ref: "16 CFR §314.4(c)(5)",
        title: "Multi-factor authentication",
        verify: "MFA protects any individual accessing information systems.",
        evidence: "Identity configuration.",
        signals: ["mfa-support"],
      },
      {
        id: "glba-314-4-c-6",
        ref: "16 CFR §314.4(c)(6)",
        title: "Secure disposal",
        verify:
          "Customer information is disposed of no later than two years after last use unless retention is necessary.",
        evidence: "Retention jobs.",
        rules: ERASURE_RULES,
        signals: ["retention-control"],
      },
      {
        id: "glba-314-4-c-8",
        ref: "16 CFR §314.4(c)(8)",
        title: "Activity monitoring and logging",
        verify: "User activity is monitored and unauthorized access detected.",
        evidence: "Audit logging.",
        signals: ["audit-logging"],
      },
      {
        id: "glba-314-4-j",
        ref: "16 CFR §314.4(j)",
        title: "Notification of security events to the FTC",
        verify:
          "Notification events involving the information of at least 500 consumers are reported to the FTC within 30 days of discovery.",
        evidence: "Incident runbook.",
        signals: ["incident-runbook"],
      },
    ],
  },
  {
    id: "coppa",
    name: "Children's Online Privacy Protection Act (COPPA)",
    kind: "privacy",
    instrument: "15 U.S.C. §§6501–6506; 16 CFR Part 312",
    jurisdiction: "United States",
    source:
      "https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-312",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Operators of sites or services directed to children under 13, or with actual knowledge of collecting personal information from them.",
    notes: [
      "The FTC amended the COPPA Rule in 2025 (including a written data retention policy and separate consent for certain third-party disclosures); verify effective and compliance dates.",
    ],
    controls: [
      {
        id: "coppa-312-4",
        ref: "16 CFR §312.4",
        title: "Notice to parents",
        verify:
          "Online and direct notices describe collection, use, and disclosure of children's information.",
        evidence: "Published children's privacy notice.",
        rules: NOTICE_RULES,
      },
      {
        id: "coppa-312-5",
        ref: "16 CFR §312.5",
        title: "Verifiable parental consent",
        verify:
          "Consent is verified before collecting, using, or disclosing a child's personal information, including persistent identifiers used for advertising.",
        evidence: "Age screen and consent mechanism.",
        rules: TRACKING_RULES,
        signals: ["age-gate"],
      },
      {
        id: "coppa-312-6",
        ref: "16 CFR §312.6",
        title: "Parental review and deletion",
        verify:
          "Parents can review, refuse further collection, and delete their child's information.",
        evidence: "Parental dashboard or request workflow.",
        signals: ["dsar-endpoint"],
      },
      {
        id: "coppa-312-7",
        ref: "16 CFR §312.7",
        title: "No excess collection as a condition of participation",
        verify:
          "Participation does not require more information than reasonably necessary.",
        evidence: "Form and field review.",
      },
      {
        id: "coppa-312-8",
        ref: "16 CFR §312.8",
        title: "Confidentiality, security, integrity",
        verify:
          "Reasonable procedures protect children's information, including with service providers.",
        evidence: "Security evidence.",
        rules: SECURITY_RULES,
      },
      {
        id: "coppa-312-10",
        ref: "16 CFR §312.10",
        title: "Retention and deletion",
        verify:
          "Children's information is kept only as long as reasonably necessary under a written retention policy, then deleted.",
        evidence: "Retention policy and jobs.",
        rules: ERASURE_RULES,
        signals: ["retention-control"],
      },
    ],
  },
  {
    id: "soc2",
    name: "SOC 2 (AICPA Trust Services Criteria)",
    kind: "security",
    instrument:
      "AICPA TSP Section 100, 2017 Trust Services Criteria (revised points of focus, 2022)",
    jurisdiction: "Global (attestation framework)",
    source: "https://www.aicpa-cima.com/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Service organizations seeking a SOC 2 Type I or II report. Repository evidence supports, but cannot replace, auditor testing of operating effectiveness.",
    controls: [
      {
        id: "soc2-cc6-1",
        ref: "SOC 2 CC6.1",
        title: "Logical access security",
        verify:
          "Access to data and systems is restricted, authenticated, and protected with encryption where appropriate.",
        evidence: "Identity, authorization, and encryption configuration.",
        rules: [
          "iac-public-storage",
          "iac-encryption-disabled",
          "secrets-detected",
          "weak-cryptography",
          "password-hash-weak",
        ],
        signals: ["mfa-support", "encryption-library"],
      },
      {
        id: "soc2-cc6-6",
        ref: "SOC 2 CC6.6",
        title: "Boundary protection",
        verify:
          "Threats from outside system boundaries are mitigated (network rules, exposure).",
        evidence: "Network and ingress configuration.",
        rules: ["iac-open-ingress"],
        signals: ["security-headers"],
      },
      {
        id: "soc2-cc6-7",
        ref: "SOC 2 CC6.7",
        title: "Protection in transmission",
        verify: "Data movement is restricted and protected in transit.",
        evidence: "TLS evidence.",
        rules: [...TRANSIT_RULES, "cookie-insecure-flags"],
      },
      {
        id: "soc2-cc7-1",
        ref: "SOC 2 CC7.1",
        title: "Vulnerability and configuration detection",
        verify: "Configuration changes and new vulnerabilities are detected.",
        evidence: "Dependency and configuration scanning.",
        signals: ["dependency-automation"],
      },
      {
        id: "soc2-cc7-2",
        ref: "SOC 2 CC7.2",
        title: "Monitoring for anomalies",
        verify: "System components are monitored for anomalous behaviour.",
        evidence: "Logging and alerting design.",
        rules: ["secret-in-logs"],
        signals: ["audit-logging"],
      },
      {
        id: "soc2-cc7-3-5",
        ref: "SOC 2 CC7.3–CC7.5",
        title: "Incident evaluation, response, and recovery",
        verify:
          "Security events are evaluated, responded to, and recovered from under a defined program.",
        evidence: "Incident runbook; post-incident reviews.",
        signals: ["incident-runbook"],
      },
      {
        id: "soc2-cc8-1",
        ref: "SOC 2 CC8.1",
        title: "Change management",
        verify:
          "Changes are authorized, tested, reviewed, and approved before deployment.",
        evidence: "CI pipeline, code owners, branch protection records.",
        signals: ["ci-pipeline", "code-owners"],
      },
      {
        id: "soc2-cc9-2",
        ref: "SOC 2 CC9.2",
        title: "Vendor risk management",
        verify: "Vendors and business partners are assessed and monitored.",
        evidence: "Processor inventory with risk review.",
      },
      {
        id: "soc2-a1-2",
        ref: "SOC 2 A1.2",
        title: "Backup and recovery",
        verify:
          "Backups and recovery infrastructure support availability commitments.",
        evidence: "Backup configuration and restore tests.",
        signals: ["backup-config"],
      },
      {
        id: "soc2-c1-2",
        ref: "SOC 2 C1.1–C1.2",
        title: "Confidential information retention and disposal",
        verify:
          "Confidential information is identified, retained per policy, and disposed of.",
        evidence: "Retention schedule and deletion jobs.",
        rules: ERASURE_RULES,
        signals: ["retention-control"],
      },
      {
        id: "soc2-p",
        ref: "SOC 2 P1–P8",
        title: "Privacy criteria (when in scope)",
        verify:
          "Notice, choice and consent, collection, use/retention/disposal, access, disclosure, quality, and monitoring.",
        evidence: "Privacy program evidence.",
        rules: [...NOTICE_RULES, ...TRACKING_RULES, "pii-in-logs"],
        signals: ["privacy-notice", "dsar-endpoint"],
      },
    ],
  },
  {
    id: "iso27001",
    name: "ISO/IEC 27001:2022 Annex A",
    kind: "security",
    instrument:
      "ISO/IEC 27001:2022 (Annex A controls aligned to ISO/IEC 27002:2022)",
    jurisdiction: "Global (certification standard)",
    source: "https://www.iso.org/standard/27001",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Organizations operating or certifying an ISMS; the Statement of Applicability decides which controls apply.",
    controls: [
      {
        id: "iso-5-32",
        ref: "ISO/IEC 27001:2022 A.5.32",
        title: "Intellectual property rights",
        verify:
          "Third-party software licenses are tracked and their obligations met.",
        evidence: "License inventory; notices.",
        rules: [
          "license-strong-copyleft",
          "license-source-available",
          "license-unknown",
        ],
        signals: ["sbom", "license-declared"],
      },
      {
        id: "iso-5-34",
        ref: "ISO/IEC 27001:2022 A.5.34",
        title: "Privacy and protection of PII",
        verify:
          "PII obligations are identified and met in systems and processes.",
        evidence: "Privacy inventory and controls.",
        rules: [
          "pii-in-logs",
          "pii-literal-ssn",
          "pii-literal-card",
          ...NOTICE_RULES,
        ],
      },
      {
        id: "iso-8-5",
        ref: "ISO/IEC 27001:2022 A.8.5",
        title: "Secure authentication",
        verify:
          "Authentication uses strong mechanisms, including MFA where appropriate.",
        evidence: "Auth configuration.",
        rules: ["password-hash-weak"],
        signals: ["mfa-support"],
      },
      {
        id: "iso-8-8",
        ref: "ISO/IEC 27001:2022 A.8.8",
        title: "Management of technical vulnerabilities",
        verify:
          "Vulnerabilities are identified and remediated in a timely way.",
        evidence: "Dependency automation; patch records.",
        signals: ["dependency-automation"],
      },
      {
        id: "iso-8-9",
        ref: "ISO/IEC 27001:2022 A.8.9",
        title: "Configuration management",
        verify:
          "Security configurations, including infrastructure as code, are defined and reviewed.",
        evidence: "IaC review.",
        rules: [
          "iac-public-storage",
          "iac-open-ingress",
          "iac-encryption-disabled",
          "csp-report-only",
        ],
      },
      {
        id: "iso-8-10",
        ref: "ISO/IEC 27001:2022 A.8.10",
        title: "Information deletion",
        verify: "Information is deleted when no longer required.",
        evidence: "Deletion jobs; erasure propagation.",
        rules: ERASURE_RULES,
        signals: ["retention-control"],
      },
      {
        id: "iso-8-11-8-12",
        ref: "ISO/IEC 27001:2022 A.8.11–A.8.12",
        title: "Data masking and leakage prevention",
        verify:
          "Sensitive data is masked in logs, displays, and non-production environments, and leakage paths are controlled.",
        evidence: "Log redaction; fixture review.",
        rules: [
          "pii-in-logs",
          "secret-in-logs",
          "pii-literal-ssn",
          "pii-literal-card",
          "pii-literal-email",
        ],
      },
      {
        id: "iso-8-13",
        ref: "ISO/IEC 27001:2022 A.8.13",
        title: "Information backup",
        verify: "Backups are taken and restore-tested per policy.",
        evidence: "Backup configuration.",
        signals: ["backup-config"],
      },
      {
        id: "iso-8-15",
        ref: "ISO/IEC 27001:2022 A.8.15",
        title: "Logging",
        verify:
          "Logs record relevant events, are protected, and exclude secrets and unnecessary PII.",
        evidence: "Log design.",
        rules: ["secret-in-logs", "pii-in-logs"],
        signals: ["audit-logging"],
      },
      {
        id: "iso-8-20",
        ref: "ISO/IEC 27001:2022 A.8.20",
        title: "Networks security",
        verify: "Networks are secured and exposure minimized.",
        evidence: "Network rules.",
        rules: ["iac-open-ingress"],
      },
      {
        id: "iso-8-24",
        ref: "ISO/IEC 27001:2022 A.8.24",
        title: "Use of cryptography",
        verify:
          "Cryptography and key management follow defined rules; weak algorithms and disabled verification are absent.",
        evidence: "Crypto usage review.",
        rules: [
          "weak-cryptography",
          "password-hash-weak",
          ...TRANSIT_RULES,
          "iac-encryption-disabled",
        ],
        signals: ["encryption-library"],
      },
      {
        id: "iso-8-25-8-28",
        ref: "ISO/IEC 27001:2022 A.8.25, A.8.28",
        title: "Secure development and coding",
        verify:
          "Secure development life cycle and secure coding principles are applied.",
        evidence: "CI gates and review evidence.",
        signals: ["ci-pipeline", "code-owners"],
      },
      {
        id: "iso-8-32",
        ref: "ISO/IEC 27001:2022 A.8.32",
        title: "Change management",
        verify: "Changes are controlled through review and approval.",
        evidence: "CI and code-owner evidence.",
        signals: ["ci-pipeline", "code-owners"],
      },
      {
        id: "iso-8-33",
        ref: "ISO/IEC 27001:2022 A.8.33",
        title: "Test information",
        verify:
          "Test data is selected and protected; production personal data is not copied into tests or fixtures.",
        evidence: "Fixture review.",
        rules: ["pii-literal-ssn", "pii-literal-card", "pii-literal-email"],
      },
    ],
  },
  {
    id: "nist-csf",
    name: "NIST Cybersecurity Framework 2.0",
    kind: "security",
    instrument: "NIST CSWP 29 (CSF 2.0, February 2024)",
    jurisdiction: "Global (voluntary framework)",
    source: "https://www.nist.gov/cyberframework",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Organizations using CSF profiles to describe current and target cybersecurity outcomes.",
    controls: [
      {
        id: "csf-id-am",
        ref: "NIST CSF 2.0 ID.AM (incl. ID.AM-07)",
        title: "Asset and data inventory",
        verify:
          "Inventories of systems, software, and designated data types are maintained.",
        evidence: "Data and dependency inventory.",
        signals: ["sbom"],
      },
      {
        id: "csf-pr-aa",
        ref: "NIST CSF 2.0 PR.AA",
        title: "Identity management, authentication, and access control",
        verify:
          "Identities are managed and access is authenticated and authorized.",
        evidence: "Identity configuration.",
        rules: ["secrets-detected", "password-hash-weak"],
        signals: ["mfa-support"],
      },
      {
        id: "csf-pr-ds-01",
        ref: "NIST CSF 2.0 PR.DS-01",
        title: "Data at rest",
        verify:
          "Confidentiality, integrity, and availability of data at rest are protected.",
        evidence: "Storage encryption evidence.",
        rules: [
          "iac-encryption-disabled",
          "iac-public-storage",
          "card-security-code-stored",
          "pan-field-stored",
        ],
        signals: ["encryption-library"],
      },
      {
        id: "csf-pr-ds-02",
        ref: "NIST CSF 2.0 PR.DS-02",
        title: "Data in transit",
        verify:
          "Confidentiality and integrity of data in transit are protected.",
        evidence: "TLS evidence.",
        rules: TRANSIT_RULES,
      },
      {
        id: "csf-pr-ds-11",
        ref: "NIST CSF 2.0 PR.DS-11",
        title: "Backups",
        verify: "Backups are created, protected, maintained, and tested.",
        evidence: "Backup configuration.",
        signals: ["backup-config"],
      },
      {
        id: "csf-pr-ps-04",
        ref: "NIST CSF 2.0 PR.PS-04",
        title: "Log records",
        verify:
          "Log records are generated and available for continuous monitoring.",
        evidence: "Logging design.",
        rules: ["secret-in-logs"],
        signals: ["audit-logging"],
      },
      {
        id: "csf-id-ra",
        ref: "NIST CSF 2.0 ID.RA",
        title: "Risk assessment and vulnerabilities",
        verify: "Vulnerabilities are identified, validated, and recorded.",
        evidence: "Vulnerability management.",
        signals: ["dependency-automation"],
      },
      {
        id: "csf-gv-sc",
        ref: "NIST CSF 2.0 GV.SC",
        title: "Supply chain risk management",
        verify: "Suppliers and third-party components are known and assessed.",
        evidence: "Processor and dependency inventories.",
        rules: ["license-unknown"],
        signals: ["sbom"],
      },
      {
        id: "csf-rs-ma",
        ref: "NIST CSF 2.0 RS.MA, RS.CO",
        title: "Incident management and communication",
        verify:
          "Incidents are managed and reported to stakeholders as required.",
        evidence: "Incident runbook.",
        signals: ["incident-runbook"],
      },
    ],
  },
  {
    id: "nist-800-53",
    name: "NIST SP 800-53 Rev. 5 (selected controls)",
    kind: "security",
    instrument: "NIST Special Publication 800-53 Revision 5",
    jurisdiction:
      "United States federal systems and contractors (FedRAMP baselines build on it)",
    source: "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Federal information systems, FedRAMP cloud services, or organizations adopting 800-53 baselines.",
    controls: [
      {
        id: "800-53-ac-3-6",
        ref: "NIST SP 800-53 AC-3, AC-6",
        title: "Access enforcement and least privilege",
        verify: "Authorization is enforced and privileges are minimal.",
        evidence: "Authorization design.",
        rules: ["iac-public-storage"],
      },
      {
        id: "800-53-au",
        ref: "NIST SP 800-53 AU-2, AU-9, AU-11",
        title: "Event logging, protection, retention",
        verify:
          "Relevant events are logged, protected from tampering, and retained per policy.",
        evidence: "Logging design.",
        rules: ["secret-in-logs", "pii-in-logs"],
        signals: ["audit-logging"],
      },
      {
        id: "800-53-ia-2-5",
        ref: "NIST SP 800-53 IA-2, IA-5",
        title: "Identification, authentication, authenticator management",
        verify:
          "Users are uniquely identified with MFA where required; authenticators are stored securely.",
        evidence: "Identity configuration; password hashing.",
        rules: ["password-hash-weak", "secrets-detected"],
        signals: ["mfa-support"],
      },
      {
        id: "800-53-sc-8-13",
        ref: "NIST SP 800-53 SC-8, SC-13",
        title: "Transmission confidentiality and cryptographic protection",
        verify: "Transmitted data is protected with approved cryptography.",
        evidence: "TLS and crypto evidence.",
        rules: [...TRANSIT_RULES, "weak-cryptography"],
      },
      {
        id: "800-53-sc-28",
        ref: "NIST SP 800-53 SC-28",
        title: "Protection of information at rest",
        verify: "Information at rest is protected.",
        evidence: "Storage encryption.",
        rules: [
          "iac-encryption-disabled",
          "pan-field-stored",
          "government-id-field-plaintext",
        ],
        signals: ["encryption-library"],
      },
      {
        id: "800-53-si-2-ra-5",
        ref: "NIST SP 800-53 SI-2, RA-5",
        title: "Flaw remediation and vulnerability scanning",
        verify: "Flaws are remediated and vulnerabilities scanned.",
        evidence: "Dependency automation.",
        signals: ["dependency-automation"],
      },
      {
        id: "800-53-cm-6-8",
        ref: "NIST SP 800-53 CM-6, CM-8",
        title: "Configuration settings and component inventory",
        verify:
          "Secure configuration baselines and component inventories exist.",
        evidence: "IaC review; SBOM.",
        rules: ["iac-open-ingress", "csp-report-only"],
        signals: ["sbom"],
      },
      {
        id: "800-53-cp-9",
        ref: "NIST SP 800-53 CP-9",
        title: "System backup",
        verify: "Backups are taken and protected.",
        evidence: "Backup configuration.",
        signals: ["backup-config"],
      },
      {
        id: "800-53-pt",
        ref: "NIST SP 800-53 PT-2, PT-3, PT-5, SI-12",
        title: "PII processing, transparency, and retention",
        verify:
          "Authority and purposes for PII processing are documented, notices provided, and information retained per requirements.",
        evidence: "Privacy notices; retention.",
        rules: [...NOTICE_RULES, ...ERASURE_RULES],
        signals: ["privacy-notice", "retention-control"],
      },
    ],
  },
  {
    id: "eu-ai-act",
    name: "EU Artificial Intelligence Act",
    kind: "ai",
    instrument: "Regulation (EU) 2024/1689",
    jurisdiction:
      "EU/EEA (extraterritorial for providers and deployers whose output is used in the Union)",
    source: "https://eur-lex.europa.eu/eli/reg/2024/1689/oj",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Providers, deployers, importers, and distributors of AI systems placed on the EU market or whose output is used in the Union.",
    notes: [
      "Prohibitions (Art. 5) and AI literacy (Art. 4) apply from 2 February 2025; general-purpose AI obligations from 2 August 2025.",
      "Application dates for transparency and high-risk obligations were subject to the 2025 Digital Omnibus proposal; verify the current timeline on EUR-Lex before relying on dates.",
    ],
    controls: [
      {
        id: "aia-5",
        ref: "EU AI Act Art. 5",
        title: "Prohibited practices screen",
        verify:
          "The system does not perform manipulative techniques, exploitation of vulnerabilities, social scoring, untargeted facial-image scraping, workplace/education emotion recognition, or other Art. 5 practices; negative screens are recorded.",
        evidence: "Dated Art. 5 screening record.",
      },
      {
        id: "aia-6",
        ref: "EU AI Act Art. 6, Annex III",
        title: "High-risk classification",
        verify:
          "Use cases are checked against Annex I products and Annex III areas (biometrics, critical infrastructure, education, employment, essential services, law enforcement, migration, justice); Art. 6(3) exemptions are documented.",
        evidence: "Classification memo with role (provider/deployer).",
      },
      {
        id: "aia-9-15",
        ref: "EU AI Act Arts. 9–15",
        title: "High-risk requirements (if applicable)",
        verify:
          "Risk management, data governance, technical documentation, automatic logging, transparency to deployers, human oversight, accuracy, robustness, and cybersecurity.",
        evidence: "Technical file; logging design.",
        signals: ["audit-logging"],
      },
      {
        id: "aia-26-27",
        ref: "EU AI Act Arts. 26–27",
        title: "Deployer duties and fundamental rights impact assessment",
        verify:
          "Deployers follow instructions, assign human oversight, keep logs, inform affected workers, and perform a FRIA where required.",
        evidence: "Deployment procedures; FRIA.",
        signals: ["dpia-record"],
      },
      {
        id: "aia-50",
        ref: "EU AI Act Art. 50",
        title: "Transparency obligations",
        verify:
          "People are told when they interact with an AI system, synthetic content is marked in a machine-readable way, deepfakes are disclosed, and emotion recognition or biometric categorisation is notified.",
        evidence:
          "UI disclosures; content provenance (e.g., C2PA) implementation.",
        signals: ["ai-disclosure"],
      },
      {
        id: "aia-53",
        ref: "EU AI Act Arts. 53–55",
        title: "General-purpose AI model obligations (providers)",
        verify:
          "Model providers maintain technical documentation, a copyright policy, and a training-content summary; systemic-risk models meet additional duties.",
        evidence:
          "Model documentation (applies to model providers, not most API consumers).",
      },
    ],
  },
  {
    id: "nist-ai-rmf",
    name: "NIST AI Risk Management Framework 1.0",
    kind: "ai",
    instrument:
      "NIST AI 100-1 (January 2023) and Generative AI Profile NIST AI 600-1 (July 2024)",
    jurisdiction: "Global (voluntary framework)",
    source: "https://www.nist.gov/itl/ai-risk-management-framework",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Organizations designing, developing, deploying, or using AI systems that adopt the voluntary framework.",
    controls: [
      {
        id: "airmf-govern",
        ref: "NIST AI RMF GOVERN",
        title: "Govern",
        verify:
          "Accountability, policies, and risk tolerance for AI are defined.",
        evidence: "AI policy and ownership.",
      },
      {
        id: "airmf-map",
        ref: "NIST AI RMF MAP",
        title: "Map",
        verify:
          "Context, intended use, data sources, and impacts are documented.",
        evidence: "System card; data flow to model providers.",
      },
      {
        id: "airmf-measure",
        ref: "NIST AI RMF MEASURE",
        title: "Measure",
        verify:
          "Risks (accuracy, bias, robustness, privacy, security) are measured with documented evaluations.",
        evidence: "Evaluation results.",
      },
      {
        id: "airmf-manage",
        ref: "NIST AI RMF MANAGE",
        title: "Manage",
        verify:
          "Risks are prioritized, treated, monitored, and incidents handled.",
        evidence: "Monitoring and incident records.",
        signals: ["audit-logging", "incident-runbook"],
      },
    ],
  },
  {
    id: "oss-licenses",
    name: "Open-source license obligations",
    kind: "licensing",
    instrument:
      "License texts identified by SPDX identifiers (spdx.org/licenses)",
    jurisdiction: "Global (copyright and contract)",
    source: "https://spdx.org/licenses/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Distributing software, container images, mobile or desktop binaries, or (for network copyleft such as AGPL) offering modified software over a network.",
    notes: [
      "LGPL permits static linking when the conditions for relinking (or object files) are met; AGPL §13 source duties attach to modified versions offered over a network.",
      "Manifest license fields can differ from file-level license texts; reconcile with a file-level scanner before release decisions.",
    ],
    controls: [
      {
        id: "oss-inventory",
        ref: "SPDX license inventory",
        title: "Every dependency has a known license",
        verify:
          "Direct and transitive dependencies resolve to SPDX expressions; unknown or missing licenses are investigated.",
        evidence: "License inventory; SBOM.",
        rules: ["license-unknown"],
        signals: ["sbom"],
      },
      {
        id: "oss-copyleft",
        ref: "Copyleft obligations (GPL, AGPL, LGPL, MPL, EPL)",
        title: "Copyleft obligations understood",
        verify:
          "Copyleft components are reviewed against the distribution model and linking boundaries.",
        evidence: "Legal review record.",
        rules: ["license-strong-copyleft"],
      },
      {
        id: "oss-source-available",
        ref: "Source-available and non-commercial licenses",
        title: "Use restrictions honored",
        verify:
          "Source-available (e.g., BUSL, SSPL, Elastic) and non-commercial licenses are permitted for the intended use.",
        evidence: "Approval record.",
        rules: ["license-source-available"],
      },
      {
        id: "oss-attribution",
        ref: "Notice and attribution requirements",
        title: "Attribution shipped",
        verify:
          "Required notices, license texts, and NOTICE files ship in every distributed artifact.",
        evidence: "Third-party notices file; build step.",
      },
      {
        id: "oss-own-license",
        ref: "Project license declaration",
        title: "Project license declared",
        verify:
          "The project declares its own license consistently in manifests and a LICENSE file.",
        evidence: "LICENSE file and manifest field.",
        signals: ["license-declared"],
      },
    ],
  },
  {
    id: "wcag22",
    name: "WCAG 2.2 Level AA",
    kind: "accessibility",
    instrument:
      "W3C Web Content Accessibility Guidelines 2.2 (W3C Recommendation)",
    jurisdiction: "Global (referenced by laws and procurement)",
    source: "https://www.w3.org/TR/WCAG22/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Web content and, through WCAG2ICT, non-web documents and software where a law, contract, or policy adopts it.",
    wcag: "wcag22",
    controls: wcagControls("wcag22"),
  },
  {
    id: "section508",
    name: "Section 508 (Revised 508 Standards)",
    kind: "accessibility",
    instrument: "36 CFR Part 1194, Appendices A, C, and D (2017)",
    jurisdiction: "United States federal agencies and their ICT vendors",
    source: "https://www.access-board.gov/ict/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "ICT developed, procured, maintained, or used by US federal agencies; vendors document conformance in an ACR (VPAT).",
    notes: [
      "E205.4 and E207.2 incorporate WCAG 2.0 Level A and AA for web content and software; functional performance criteria (Chapter 3) and support documentation (Chapter 6) also apply.",
    ],
    wcag: "wcag20",
    controls: [
      ...wcagControls("wcag20"),
      {
        id: "508-302",
        ref: "Section 508 Chapter 3 (302)",
        title: "Functional performance criteria",
        verify:
          "Usable without vision, with limited vision, without color perception, without hearing, without speech, with limited manipulation, reach, or cognition.",
        evidence: "Functional testing records.",
      },
      {
        id: "508-502",
        ref: "Section 508 Chapter 5 (502)",
        title: "Interoperability with assistive technology",
        verify:
          "Software exposes platform accessibility services (names, roles, states, focus).",
        evidence: "Accessibility inspector results.",
      },
      {
        id: "508-602",
        ref: "Section 508 Chapter 6 (602)",
        title: "Support documentation",
        verify:
          "Documentation lists accessibility features and is available in accessible formats.",
        evidence: "Accessible documentation.",
      },
    ],
  },
  {
    id: "en301549",
    name: "EN 301 549",
    kind: "accessibility",
    instrument:
      "EN 301 549 V3.2.1 (2021-03), harmonised standard for Directive (EU) 2016/2102",
    jurisdiction:
      "European Union (public sector under Directive (EU) 2016/2102; widely used as the technical reference for the EAA)",
    source:
      "https://www.etsi.org/deliver/etsi_en/301500_301599/301549/03.02.01_60/en_301549v030201p.pdf",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "Public-sector websites and apps under the Web Accessibility Directive and public procurement; for EAA products and services it is the common technical reference (verify which harmonised standards are cited for the EAA).",
    notes: [
      "Clause 9 maps to WCAG 2.1 Level AA; clauses 10 (non-web documents), 11 (software), and 12 (documentation and support) also apply. A revised edition aligned with WCAG 2.2 is in preparation; verify the edition you must meet.",
    ],
    wcag: "wcag21",
    controls: [
      ...wcagControls("wcag21"),
      {
        id: "en-10",
        ref: "EN 301 549 clause 10",
        title: "Non-web documents",
        verify:
          "PDFs and office documents meet the WCAG-derived requirements (tags, reading order, alternatives).",
        evidence: "Document accessibility checks.",
      },
      {
        id: "en-11",
        ref: "EN 301 549 clause 11",
        title: "Software",
        verify:
          "Native and mobile software meets the WCAG-derived and platform requirements.",
        evidence: "Platform accessibility testing.",
      },
      {
        id: "en-12",
        ref: "EN 301 549 clause 12",
        title: "Documentation and support services",
        verify:
          "Documentation and support channels are accessible and describe accessibility features.",
        evidence: "Support documentation review.",
      },
    ],
  },
  {
    id: "ada",
    name: "Americans with Disabilities Act (digital accessibility)",
    kind: "accessibility",
    instrument:
      "ADA Title II (28 CFR Part 35, Subpart H, 2024 rule) and Title III (42 U.S.C. §12181 et seq.)",
    jurisdiction: "United States",
    source: "https://www.ada.gov/resources/2024-03-08-web-rule/",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "State and local governments (Title II, technical standard WCAG 2.1 AA) and public accommodations (Title III, no codified web standard; WCAG is the common benchmark).",
    notes: [
      "Title II compliance dates depend on entity size; verify the current dates and any amendments.",
    ],
    wcag: "wcag21",
    controls: wcagControls("wcag21"),
  },
  {
    id: "eaa",
    name: "European Accessibility Act",
    kind: "accessibility",
    instrument:
      "Directive (EU) 2019/882 (national transpositions applicable from 28 June 2025)",
    jurisdiction: "European Union",
    source: "https://eur-lex.europa.eu/eli/dir/2019/882/oj",
    reviewed: FACT_BASE_REVIEWED,
    appliesWhen:
      "In-scope products and services (e.g., e-commerce, consumer banking, e-books, electronic communications, passenger transport services) placed on the EU market; microenterprises providing services are exempt.",
    wcag: "wcag21",
    controls: [
      ...wcagControls("wcag21"),
      {
        id: "eaa-annex-v",
        ref: "EAA Art. 13 and Annex V",
        title: "Accessibility information for services",
        verify:
          "Service providers publish how the service meets accessibility requirements, in accessible formats.",
        evidence: "Published accessibility information/statement.",
        signals: ["accessibility-statement"],
      },
    ],
  },
];

/** Regimes intentionally not modelled; reports list them so silence is never read as coverage. */
export const UNCOVERED_REGIMES = [
  "China PIPL",
  "India DPDP Act 2023",
  "Japan APPI",
  "Singapore PDPA",
  "South Africa POPIA",
  "Australia Privacy Act 1988",
  "New Zealand Privacy Act 2020",
  "Switzerland revFADP",
  "Quebec Law 25 (beyond PIPEDA notes)",
  "US FERPA",
  "US FTC Health Breach Notification Rule",
  "EU Data Act",
  "EU NIS2 and DORA",
  "Ontario AODA and the Accessible Canada Act",
  "UK Public Sector Bodies Accessibility Regulations 2018",
  "Sector regulators (e.g., FINRA, MAS TRM, HKMA)",
];

export function frameworks() {
  return FRAMEWORKS;
}

export function framework(id: string) {
  const f = FRAMEWORKS.find((x) => x.id === id);
  if (!f) throw Error(`Unknown compliance framework: ${id}`);
  return f;
}

export const frameworkIds = () => FRAMEWORKS.map((f) => f.id);

export function factBaseStatus(today = new Date()) {
  const ageDays = Math.floor(
    (today.getTime() - Date.parse(`${FACT_BASE_REVIEWED}T00:00:00Z`)) /
      86_400_000,
  );
  return {
    reviewed: FACT_BASE_REVIEWED,
    ageDays,
    stale: ageDays > STALE_AFTER_DAYS,
  };
}
