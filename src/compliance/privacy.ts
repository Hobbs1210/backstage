// backstage-compliance-ignore-file: rule catalog with vendor hosts, detection regexes, and sample markup
import { basename } from "node:path";
import {
  COLLECTION_CAP,
  type Confidence,
  codeOnly,
  type Finding,
  fingerprinter,
  ignoreReason,
  isCommentLine,
  isLikelyPan,
  isTestPath,
  maskSensitive,
  PREVIEW_INPUT_CAP,
  readText,
  type Severity,
} from "./common";

export interface PrivacyRule {
  id: string;
  severity: Severity;
  confidence: Confidence;
  summary: string;
  remediation: string;
}

export const PRIVACY_RULES: PrivacyRule[] = [
  {
    id: "pii-in-logs",
    severity: "high",
    confidence: "medium",
    summary: "Personal data passed to a log or print call",
    remediation:
      "Log stable pseudonymous IDs instead of personal data, or mask/hash fields before logging; confirm log retention and access.",
  },
  {
    id: "secret-in-logs",
    severity: "high",
    confidence: "medium",
    summary: "Credential or token passed to a log or print call",
    remediation:
      "Never log passwords, tokens, or keys; redact at the logger and rotate anything already written.",
  },
  {
    id: "pii-literal-ssn",
    severity: "high",
    confidence: "medium",
    summary: "US Social Security number pattern in source or fixtures",
    remediation:
      "Replace with synthetic values (e.g., the 9xx range) and purge real identifiers from history if present.",
  },
  {
    id: "pii-literal-card",
    severity: "critical",
    confidence: "high",
    summary:
      "Card number that passes Luhn and IIN checks (not a published test number)",
    remediation:
      "Remove the PAN, use processor test numbers, rotate affected cards with the issuer if real, and scrub repository history.",
  },
  {
    id: "pii-literal-email",
    severity: "low",
    confidence: "low",
    summary: "Email address in code or data fixtures",
    remediation:
      "Use reserved example domains (example.com) for fixtures and keep real contact data out of source.",
  },
  {
    id: "card-security-code-stored",
    severity: "critical",
    confidence: "medium",
    summary: "Schema stores card verification code, track data, or PIN block",
    remediation:
      "Never persist sensitive authentication data after authorization; remove the column and rely on the payment processor.",
  },
  {
    id: "pan-field-stored",
    severity: "high",
    confidence: "medium",
    summary: "Schema field appears to store a full card number",
    remediation:
      "Store processor tokens or last-four only; if PAN storage is unavoidable, render it unreadable (tokenization or strong cryptography) and scope the CDE.",
  },
  {
    id: "government-id-field-plaintext",
    severity: "medium",
    confidence: "low",
    summary:
      "Government identifier field without an encryption or tokenization marker",
    remediation:
      "Apply field-level encryption or tokenization, restrict access, and confirm collection is necessary.",
  },
  {
    id: "tracker-without-consent-manager",
    severity: "high",
    confidence: "low",
    summary:
      "Client-side tracking detected with no consent manager or consent mode",
    remediation:
      "Load analytics, advertising, and replay tags only after consent (or document why consent is not required); verify in a clean browser that nothing fires before a choice.",
  },
  {
    id: "session-replay-detected",
    severity: "medium",
    confidence: "medium",
    summary: "Session replay tooling records user interactions",
    remediation:
      "Mask all inputs and personal data by default, gate on consent, disclose in the notice, and review wiretap and health-data exposure.",
  },
  {
    id: "gpc-signal-unhandled",
    severity: "medium",
    confidence: "low",
    summary:
      "Advertising or cross-context tracking without Global Privacy Control handling",
    remediation:
      "Treat navigator.globalPrivacyControl / Sec-GPC as an opt-out of sale or sharing where state law requires it.",
  },
  {
    id: "prechecked-consent",
    severity: "medium",
    confidence: "medium",
    summary: "Consent or marketing checkbox is pre-checked",
    remediation:
      "Leave consent and marketing choices unchecked by default so consent is an affirmative act.",
  },
  {
    id: "remote-font-transfer",
    severity: "low",
    confidence: "medium",
    summary: "Fonts loaded from a third-party font CDN at runtime",
    remediation:
      "Self-host fonts (or load after consent) to avoid transferring visitor IP addresses to the font provider.",
  },
  {
    id: "processor-undisclosed",
    severity: "medium",
    confidence: "low",
    summary:
      "Detected processor is not named in the repository's privacy notice",
    remediation:
      "Disclose the processor (or its category, where permitted) in the privacy notice, or remove the integration.",
  },
  {
    id: "privacy-notice-missing",
    severity: "low",
    confidence: "low",
    summary:
      "Personal data or processors detected but no privacy notice found in this repository",
    remediation:
      "Confirm where the privacy notice is published and that it reflects the detected data and processors.",
  },
  {
    id: "cleartext-http-endpoint",
    severity: "medium",
    confidence: "medium",
    summary: "Cleartext http:// endpoint to a non-local host",
    remediation:
      "Use https:// with certificate validation for every external endpoint.",
  },
  {
    id: "tls-verification-disabled",
    severity: "high",
    confidence: "high",
    summary: "TLS certificate verification disabled",
    remediation:
      "Remove the override; trust a private CA explicitly if needed instead of disabling verification.",
  },
  {
    id: "db-tls-disabled",
    severity: "medium",
    confidence: "high",
    summary: "Database connection disables TLS or trusts any certificate",
    remediation:
      "Require TLS (sslmode=verify-full, Encrypt=True without TrustServerCertificate) for database connections.",
  },
  {
    id: "weak-cryptography",
    severity: "medium",
    confidence: "medium",
    summary: "Weak or deprecated cryptographic algorithm or mode",
    remediation:
      "Use AES-GCM or ChaCha20-Poly1305 with unique nonces, and SHA-256 or better for integrity.",
  },
  {
    id: "password-hash-weak",
    severity: "high",
    confidence: "medium",
    summary: "Password hashed with a fast general-purpose hash",
    remediation:
      "Use Argon2id, scrypt, bcrypt, or PBKDF2 with a per-user salt and current work factors.",
  },
  {
    id: "cookie-insecure-flags",
    severity: "medium",
    confidence: "medium",
    summary:
      "Cookie explicitly set without Secure or HttpOnly, or a token written via document.cookie",
    remediation:
      "Set Secure, HttpOnly, and an explicit SameSite on session and auth cookies; keep tokens out of script-readable cookies.",
  },
  {
    id: "csp-report-only",
    severity: "medium",
    confidence: "medium",
    summary: "Content-Security-Policy is report-only with no enforced policy",
    remediation:
      "Enforce a Content-Security-Policy once violations are triaged.",
  },
  {
    id: "payment-script-without-sri",
    severity: "medium",
    confidence: "low",
    summary:
      "Third-party script on a payment page without Subresource Integrity",
    remediation:
      "Inventory and authorize payment-page scripts, add integrity attributes or a strict CSP, and monitor for tampering.",
  },
  {
    id: "iac-public-storage",
    severity: "high",
    confidence: "medium",
    summary: "Infrastructure code allows public access to storage",
    remediation:
      "Block public access and grant least-privilege access to named principals.",
  },
  {
    id: "iac-open-ingress",
    severity: "medium",
    confidence: "low",
    summary: "Ingress rule open to the whole internet",
    remediation:
      "Restrict ingress to required ports and known source ranges; front services with a load balancer or WAF.",
  },
  {
    id: "iac-encryption-disabled",
    severity: "high",
    confidence: "medium",
    summary: "Infrastructure code disables encryption or allows outdated TLS",
    remediation:
      "Enable encryption at rest (managed keys at minimum) and require TLS 1.2 or later.",
  },
  {
    id: "fk-set-null-orphans",
    severity: "low",
    confidence: "low",
    summary: "Foreign key to a person-like table uses ON DELETE SET NULL",
    remediation:
      "Confirm erasure removes or anonymizes dependent rows; SET NULL can leave personal data orphaned.",
  },
  {
    id: "soft-delete-without-purge",
    severity: "low",
    confidence: "low",
    summary: "Soft delete markers with no purge or retention job found",
    remediation:
      "Add a scheduled hard-delete or anonymization job aligned with the retention schedule.",
  },
  {
    id: "unsubscribe-header-missing",
    severity: "low",
    confidence: "low",
    summary: "Marketing email sending without List-Unsubscribe headers",
    remediation:
      "Add List-Unsubscribe and List-Unsubscribe-Post (RFC 8058) headers and honor opt-outs on the next send.",
  },
  {
    id: "ios-privacy-manifest-missing",
    severity: "medium",
    confidence: "medium",
    summary: "iOS project without a PrivacyInfo.xcprivacy privacy manifest",
    remediation:
      "Add a privacy manifest declaring collected data types and required-reason API usage.",
  },
];

const RULE = new Map(PRIVACY_RULES.map((r) => [r.id, r]));

type VendorCategory =
  | "analytics"
  | "cookieless-analytics"
  | "product-analytics"
  | "session-replay"
  | "advertising"
  | "attribution"
  | "error-monitoring"
  | "customer-messaging"
  | "email"
  | "payments"
  | "ai"
  | "identity"
  | "maps"
  | "fonts"
  | "captcha"
  | "video-embed"
  | "feature-flags"
  | "consent-manager";

interface Vendor {
  id: string;
  name: string;
  category: VendorCategory;
  /** Packages that run in the browser or app (device storage, network calls from the user). */
  client?: string[];
  /** Server-side SDKs (no device storage, still a processor). */
  server?: string[];
  hosts?: string[];
  snippets?: RegExp[];
  aliases?: string[];
}

const VENDORS: Vendor[] = [
  {
    id: "google-analytics",
    name: "Google Analytics / Tag Manager",
    category: "analytics",
    client: [
      "react-ga",
      "react-ga4",
      "vue-gtag",
      "@next/third-parties",
      "ga-4-react",
      "@analytics/google-analytics",
      "react-gtm-module",
    ],
    hosts: [
      "googletagmanager.com",
      "google-analytics.com",
      "analytics.google.com",
    ],
    snippets: [
      /\bgtag\(\s*['"](?:config|event)['"]/,
      /\bGTM-[A-Z0-9]{5,8}\b/,
      /\bUA-\d{4,10}-\d{1,4}\b/,
    ],
    aliases: ["google analytics", "google tag manager", "google"],
  },
  {
    id: "adobe-analytics",
    name: "Adobe Analytics",
    category: "analytics",
    client: ["@adobe/alloy"],
    hosts: ["omtrdc.net", "2o7.net", "assets.adobedtm.com"],
    aliases: ["adobe"],
  },
  {
    id: "matomo",
    name: "Matomo",
    category: "analytics",
    client: [
      "@datapunt/matomo-tracker-react",
      "matomo-tracker",
      "@jonkoops/matomo-tracker-react",
    ],
    snippets: [/\b_paq\.push\(/],
    aliases: ["matomo", "piwik"],
  },
  {
    id: "plausible",
    name: "Plausible",
    category: "cookieless-analytics",
    client: ["plausible-tracker", "next-plausible"],
    hosts: ["plausible.io"],
  },
  {
    id: "fathom",
    name: "Fathom Analytics",
    category: "cookieless-analytics",
    client: ["fathom-client"],
    hosts: ["cdn.usefathom.com"],
    aliases: ["fathom"],
  },
  {
    id: "segment",
    name: "Segment",
    category: "product-analytics",
    client: [
      "@segment/analytics-next",
      "analytics.js",
      "@segment/analytics-react-native",
    ],
    server: [
      "@segment/analytics-node",
      "analytics-node",
      "analytics-python",
      "segment-analytics-python",
    ],
    hosts: ["cdn.segment.com", "api.segment.io"],
    aliases: ["segment.io", "segment.com", "twilio segment", "twilio"],
  },
  {
    id: "mixpanel",
    name: "Mixpanel",
    category: "product-analytics",
    client: ["mixpanel-browser", "mixpanel-react-native"],
    server: ["mixpanel"],
    hosts: ["cdn.mxpnl.com", "api-js.mixpanel.com", "api.mixpanel.com"],
  },
  {
    id: "amplitude",
    name: "Amplitude",
    category: "product-analytics",
    client: [
      "@amplitude/analytics-browser",
      "amplitude-js",
      "@amplitude/analytics-react-native",
    ],
    server: ["@amplitude/analytics-node", "amplitude-analytics"],
    hosts: ["api2.amplitude.com", "cdn.amplitude.com"],
  },
  {
    id: "posthog",
    name: "PostHog",
    category: "product-analytics",
    client: ["posthog-js", "posthog-react-native"],
    server: ["posthog-node", "posthog"],
    hosts: ["app.posthog.com", "us.i.posthog.com", "eu.i.posthog.com"],
    snippets: [/\bposthog\.init\(/],
  },
  {
    id: "heap",
    name: "Heap",
    category: "product-analytics",
    client: ["reactjs-heap", "@heap/react-native-heap"],
    hosts: ["cdn.heapanalytics.com"],
    aliases: ["heap analytics", "heap.io"],
  },
  {
    id: "hotjar",
    name: "Hotjar",
    category: "session-replay",
    client: ["@hotjar/browser", "react-hotjar"],
    hosts: ["static.hotjar.com", "script.hotjar.com"],
    snippets: [/\bhj\(\s*['"](?:identify|event|stateChange)/],
  },
  {
    id: "fullstory",
    name: "FullStory",
    category: "session-replay",
    client: ["@fullstory/browser", "@fullstory/react-native"],
    hosts: ["edge.fullstory.com", "fullstory.com/s/fs.js"],
  },
  {
    id: "logrocket",
    name: "LogRocket",
    category: "session-replay",
    client: ["logrocket", "logrocket-react"],
    hosts: ["cdn.logrocket.io", "cdn.lr-ingest.io"],
  },
  {
    id: "smartlook",
    name: "Smartlook",
    category: "session-replay",
    client: ["smartlook-client"],
    hosts: ["web-sdk.smartlook.com"],
  },
  {
    id: "mouseflow",
    name: "Mouseflow",
    category: "session-replay",
    hosts: ["cdn.mouseflow.com"],
  },
  {
    id: "clarity",
    name: "Microsoft Clarity",
    category: "session-replay",
    client: ["@microsoft/clarity"],
    hosts: ["clarity.ms"],
    aliases: ["microsoft clarity", "microsoft"],
  },
  {
    id: "sentry-replay",
    name: "Sentry Session Replay",
    category: "session-replay",
    snippets: [/\breplayIntegration\(|new\s+(?:Sentry\.)?Replay\(/],
    aliases: ["sentry"],
  },
  {
    id: "datadog-replay",
    name: "Datadog RUM Session Replay",
    category: "session-replay",
    snippets: [/sessionReplaySampleRate\s*:\s*[1-9]/],
    aliases: ["datadog"],
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "error-monitoring",
    client: [
      "@sentry/browser",
      "@sentry/react",
      "@sentry/nextjs",
      "@sentry/vue",
      "@sentry/angular",
      "@sentry/svelte",
      "@sentry/react-native",
    ],
    server: [
      "@sentry/node",
      "@sentry/bun",
      "sentry-sdk",
      "sentry-ruby",
      "github.com/getsentry/sentry-go",
      "Sentry.AspNetCore",
      "Sentry",
    ],
    hosts: ["ingest.sentry.io", "browser.sentry-cdn.com"],
  },
  {
    id: "datadog",
    name: "Datadog",
    category: "error-monitoring",
    client: ["@datadog/browser-rum", "@datadog/browser-logs"],
    server: ["dd-trace", "ddtrace", "datadog"],
    hosts: ["browser-intake-datadoghq.com"],
  },
  {
    id: "bugsnag",
    name: "Bugsnag",
    category: "error-monitoring",
    client: ["@bugsnag/js", "@bugsnag/browser", "@bugsnag/react-native"],
    server: ["@bugsnag/node", "bugsnag"],
    hosts: ["sessions.bugsnag.com"],
  },
  {
    id: "rollbar",
    name: "Rollbar",
    category: "error-monitoring",
    client: ["rollbar"],
    hosts: ["api.rollbar.com"],
  },
  {
    id: "newrelic",
    name: "New Relic",
    category: "error-monitoring",
    client: ["@newrelic/browser-agent"],
    server: ["newrelic"],
    hosts: ["js-agent.newrelic.com", "bam.nr-data.net"],
    aliases: ["new relic", "newrelic"],
  },
  {
    id: "intercom",
    name: "Intercom",
    category: "customer-messaging",
    client: ["@intercom/messenger-js-sdk", "react-use-intercom"],
    server: ["intercom-client"],
    hosts: ["widget.intercom.io", "js.intercomcdn.com"],
  },
  {
    id: "zendesk",
    name: "Zendesk",
    category: "customer-messaging",
    client: ["react-zendesk"],
    hosts: ["static.zdassets.com"],
  },
  {
    id: "drift",
    name: "Drift",
    category: "customer-messaging",
    hosts: ["js.driftt.com"],
    aliases: ["drift.com", "salesloft"],
  },
  {
    id: "crisp",
    name: "Crisp",
    category: "customer-messaging",
    client: ["crisp-sdk-web"],
    hosts: ["client.crisp.chat"],
    aliases: ["crisp chat", "crisp.chat"],
  },
  {
    id: "hubspot",
    name: "HubSpot",
    category: "customer-messaging",
    server: ["@hubspot/api-client"],
    hosts: ["js.hs-scripts.com", "js.hsforms.net", "track.hubspot.com"],
  },
  {
    id: "tawk",
    name: "tawk.to",
    category: "customer-messaging",
    client: ["@tawk.to/tawk-messenger-react"],
    hosts: ["embed.tawk.to"],
    aliases: ["tawk"],
  },
  {
    id: "meta-pixel",
    name: "Meta Pixel",
    category: "advertising",
    client: ["react-facebook-pixel"],
    hosts: ["connect.facebook.net"],
    snippets: [/\bfbq\(\s*['"](?:init|track)/],
    aliases: ["meta pixel", "meta platforms", "facebook"],
  },
  {
    id: "tiktok-pixel",
    name: "TikTok Pixel",
    category: "advertising",
    hosts: ["analytics.tiktok.com"],
    snippets: [/\bttq\.(?:load|page|track)\(/],
    aliases: ["tiktok"],
  },
  {
    id: "linkedin-insight",
    name: "LinkedIn Insight Tag",
    category: "advertising",
    hosts: ["snap.licdn.com", "px.ads.linkedin.com"],
    snippets: [/_linkedin_partner_id/],
    aliases: ["linkedin"],
  },
  {
    id: "x-pixel",
    name: "X (Twitter) Pixel",
    category: "advertising",
    hosts: ["static.ads-twitter.com"],
    snippets: [/\btwq\(\s*['"](?:config|event|init)/],
    aliases: ["twitter", "x corp"],
  },
  {
    id: "pinterest-tag",
    name: "Pinterest Tag",
    category: "advertising",
    hosts: ["s.pinimg.com/ct"],
    snippets: [/\bpintrk\(/],
    aliases: ["pinterest"],
  },
  {
    id: "reddit-pixel",
    name: "Reddit Pixel",
    category: "advertising",
    hosts: ["redditstatic.com/ads"],
    snippets: [/\brdt\(\s*['"](?:init|track)/],
    aliases: ["reddit"],
  },
  {
    id: "snap-pixel",
    name: "Snap Pixel",
    category: "advertising",
    hosts: ["sc-static.net/scevent"],
    snippets: [/\bsnaptr\(/],
    aliases: ["snap inc", "snapchat"],
  },
  {
    id: "google-ads",
    name: "Google Ads / DoubleClick",
    category: "advertising",
    hosts: ["googleadservices.com", "googlesyndication.com", "doubleclick.net"],
    snippets: [/['"]AW-\d{6,}['"]/],
    aliases: ["google ads", "doubleclick", "google"],
  },
  {
    id: "criteo",
    name: "Criteo",
    category: "advertising",
    hosts: ["static.criteo.net"],
  },
  {
    id: "appsflyer",
    name: "AppsFlyer",
    category: "attribution",
    client: [
      "react-native-appsflyer",
      "appsflyer-react-native",
      "appsflyer_sdk",
      "AppsFlyerFramework",
    ],
    hosts: ["appsflyer.com"],
  },
  {
    id: "adjust",
    name: "Adjust",
    category: "attribution",
    client: [
      "react-native-adjust",
      "adjust_sdk",
      "com.adjust.sdk:adjust-android",
      "Adjust",
    ],
    aliases: ["adjust gmbh", "adjust.com"],
  },
  {
    id: "branch",
    name: "Branch",
    category: "attribution",
    client: [
      "react-native-branch",
      "branch-sdk",
      "io.branch.sdk.android:library",
    ],
    hosts: ["cdn.branch.io", "api2.branch.io"],
    aliases: ["branch metrics", "branch.io"],
  },
  {
    id: "firebase-analytics",
    name: "Google Analytics for Firebase",
    category: "attribution",
    client: [
      "@react-native-firebase/analytics",
      "firebase_analytics",
      "com.google.firebase:firebase-analytics",
      "Firebase/Analytics",
    ],
    snippets: [/\bgetAnalytics\(/],
    aliases: ["firebase", "google"],
  },
  {
    id: "sendgrid",
    name: "SendGrid",
    category: "email",
    server: ["@sendgrid/mail", "sendgrid"],
    aliases: ["sendgrid", "twilio"],
  },
  {
    id: "mailgun",
    name: "Mailgun",
    category: "email",
    server: ["mailgun.js", "mailgun-js"],
  },
  {
    id: "postmark",
    name: "Postmark",
    category: "email",
    server: ["postmark", "postmarker"],
    aliases: ["postmarkapp", "activecampaign"],
  },
  { id: "resend", name: "Resend", category: "email", server: ["resend"] },
  {
    id: "aws-ses",
    name: "Amazon SES",
    category: "email",
    server: ["@aws-sdk/client-ses", "@aws-sdk/client-sesv2"],
    aliases: ["amazon", "aws"],
  },
  {
    id: "mailchimp",
    name: "Mailchimp",
    category: "email",
    server: [
      "@mailchimp/mailchimp_marketing",
      "@mailchimp/mailchimp_transactional",
      "mailchimp3",
    ],
    aliases: ["mailchimp", "intuit"],
  },
  {
    id: "customerio",
    name: "Customer.io",
    category: "email",
    server: ["customerio-node"],
    aliases: ["customer.io"],
  },
  { id: "braze", name: "Braze", category: "email", client: ["@braze/web-sdk"] },
  {
    id: "smtp",
    name: "SMTP via Nodemailer (provider not identified)",
    category: "email",
    server: ["nodemailer"],
    aliases: ["email service provider", "email provider", "smtp"],
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "payments",
    client: ["@stripe/stripe-js", "@stripe/react-stripe-js"],
    server: [
      "stripe",
      "stripe-python",
      "Stripe.net",
      "com.stripe:stripe-java",
      "github.com/stripe/stripe-go",
    ],
    hosts: ["js.stripe.com"],
  },
  {
    id: "braintree",
    name: "Braintree",
    category: "payments",
    client: ["braintree-web"],
    server: ["braintree"],
    aliases: ["braintree", "paypal"],
  },
  {
    id: "adyen",
    name: "Adyen",
    category: "payments",
    client: ["@adyen/adyen-web"],
    server: ["@adyen/api-library", "Adyen"],
  },
  {
    id: "paypal",
    name: "PayPal",
    category: "payments",
    client: ["@paypal/react-paypal-js", "@paypal/paypal-js"],
    server: ["@paypal/checkout-server-sdk", "paypalrestsdk"],
    hosts: ["paypal.com/sdk/js"],
  },
  {
    id: "square",
    name: "Square",
    category: "payments",
    client: ["@square/web-sdk"],
    server: ["square", "squareup"],
    aliases: ["squareup", "square, inc", "block, inc"],
  },
  {
    id: "openai",
    name: "OpenAI",
    category: "ai",
    server: [
      "openai",
      "@ai-sdk/openai",
      "@langchain/openai",
      "langchain-openai",
      "OpenAI",
    ],
    hosts: ["api.openai.com"],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    category: "ai",
    server: [
      "@anthropic-ai/sdk",
      "anthropic",
      "@ai-sdk/anthropic",
      "@langchain/anthropic",
      "langchain-anthropic",
    ],
    hosts: ["api.anthropic.com"],
  },
  {
    id: "google-ai",
    name: "Google Gemini / Vertex AI",
    category: "ai",
    server: [
      "@google/generative-ai",
      "@google/genai",
      "google-generativeai",
      "google-genai",
      "@ai-sdk/google",
      "@google-cloud/vertexai",
      "google-cloud-aiplatform",
    ],
    hosts: ["generativelanguage.googleapis.com"],
    aliases: ["gemini", "vertex", "google"],
  },
  {
    id: "azure-openai",
    name: "Azure OpenAI",
    category: "ai",
    server: ["@azure/openai", "Azure.AI.OpenAI", "@ai-sdk/azure"],
    hosts: ["openai.azure.com"],
    aliases: ["azure", "microsoft"],
  },
  {
    id: "aws-bedrock",
    name: "Amazon Bedrock",
    category: "ai",
    server: ["@aws-sdk/client-bedrock-runtime", "@ai-sdk/amazon-bedrock"],
    aliases: ["bedrock", "amazon", "aws"],
  },
  {
    id: "cohere",
    name: "Cohere",
    category: "ai",
    server: ["cohere-ai", "cohere"],
  },
  {
    id: "mistral",
    name: "Mistral AI",
    category: "ai",
    server: ["@mistralai/mistralai", "mistralai"],
    aliases: ["mistral"],
  },
  {
    id: "huggingface",
    name: "Hugging Face Inference",
    category: "ai",
    server: ["@huggingface/inference", "huggingface_hub"],
    aliases: ["hugging face", "huggingface"],
  },
  { id: "replicate", name: "Replicate", category: "ai", server: ["replicate"] },
  {
    id: "auth0",
    name: "Auth0",
    category: "identity",
    client: [
      "@auth0/auth0-react",
      "@auth0/auth0-spa-js",
      "@auth0/nextjs-auth0",
      "auth0-js",
    ],
    server: ["auth0"],
    aliases: ["auth0", "okta"],
  },
  {
    id: "clerk",
    name: "Clerk",
    category: "identity",
    client: ["@clerk/nextjs", "@clerk/clerk-react", "@clerk/clerk-js"],
    server: ["@clerk/backend", "@clerk/express"],
  },
  {
    id: "okta",
    name: "Okta",
    category: "identity",
    client: ["@okta/okta-auth-js", "@okta/okta-react"],
    server: ["@okta/okta-sdk-nodejs"],
  },
  {
    id: "firebase",
    name: "Google Firebase",
    category: "identity",
    client: [
      "firebase",
      "@react-native-firebase/app",
      "@react-native-firebase/auth",
    ],
    server: ["firebase-admin"],
    aliases: ["firebase", "google"],
  },
  {
    id: "supabase",
    name: "Supabase",
    category: "identity",
    client: ["@supabase/supabase-js", "@supabase/ssr"],
  },
  {
    id: "cognito",
    name: "Amazon Cognito",
    category: "identity",
    client: ["amazon-cognito-identity-js", "@aws-amplify/auth"],
    aliases: ["cognito", "amazon", "aws"],
  },
  {
    id: "google-maps",
    name: "Google Maps Platform",
    category: "maps",
    client: [
      "@googlemaps/js-api-loader",
      "@react-google-maps/api",
      "@vis.gl/react-google-maps",
    ],
    hosts: ["maps.googleapis.com"],
    aliases: ["google maps", "google"],
  },
  {
    id: "mapbox",
    name: "Mapbox",
    category: "maps",
    client: ["mapbox-gl", "react-map-gl"],
    hosts: ["api.mapbox.com"],
  },
  {
    id: "google-fonts",
    name: "Google Fonts (remote)",
    category: "fonts",
    hosts: ["fonts.googleapis.com", "fonts.gstatic.com"],
    aliases: ["google fonts", "google"],
  },
  {
    id: "adobe-fonts",
    name: "Adobe Fonts (remote)",
    category: "fonts",
    hosts: ["use.typekit.net"],
    aliases: ["adobe", "typekit"],
  },
  {
    id: "recaptcha",
    name: "Google reCAPTCHA",
    category: "captcha",
    client: ["react-google-recaptcha", "react-google-recaptcha-v3"],
    hosts: ["google.com/recaptcha", "recaptcha.net"],
    aliases: ["recaptcha", "google"],
  },
  {
    id: "hcaptcha",
    name: "hCaptcha",
    category: "captcha",
    client: ["@hcaptcha/react-hcaptcha"],
    hosts: ["hcaptcha.com"],
  },
  {
    id: "turnstile",
    name: "Cloudflare Turnstile",
    category: "captcha",
    client: ["@marsidev/react-turnstile"],
    hosts: ["challenges.cloudflare.com"],
    aliases: ["cloudflare"],
  },
  {
    id: "youtube",
    name: "YouTube embeds",
    category: "video-embed",
    client: ["react-youtube", "react-player"],
    hosts: ["youtube.com/embed", "youtube.com/iframe_api"],
    aliases: ["youtube", "google"],
  },
  {
    id: "vimeo",
    name: "Vimeo embeds",
    category: "video-embed",
    client: ["@vimeo/player"],
    hosts: ["player.vimeo.com"],
  },
  {
    id: "launchdarkly",
    name: "LaunchDarkly",
    category: "feature-flags",
    client: ["launchdarkly-js-client-sdk", "launchdarkly-react-client-sdk"],
    server: [
      "@launchdarkly/node-server-sdk",
      "launchdarkly-node-server-sdk",
      "launchdarkly-server-sdk",
    ],
    hosts: ["clientstream.launchdarkly.com"],
  },
  {
    id: "optimizely",
    name: "Optimizely",
    category: "feature-flags",
    client: ["@optimizely/optimizely-sdk", "@optimizely/react-sdk"],
    hosts: ["cdn.optimizely.com"],
  },
];

const CONSENT_MANAGERS: Vendor[] = [
  {
    id: "onetrust",
    name: "OneTrust",
    category: "consent-manager",
    hosts: ["cdn.cookielaw.org", "optanon.blob.core.windows.net"],
    snippets: [/OptanonWrapper|OneTrust\./],
  },
  {
    id: "cookiebot",
    name: "Cookiebot",
    category: "consent-manager",
    client: ["react-cookiebot"],
    hosts: ["consent.cookiebot.com"],
    snippets: [/\bCookiebot\b/],
  },
  {
    id: "usercentrics",
    name: "Usercentrics",
    category: "consent-manager",
    client: ["@usercentrics/cmp-browser-sdk"],
    hosts: ["app.usercentrics.eu", "web.cmp.usercentrics.eu"],
  },
  {
    id: "didomi",
    name: "Didomi",
    category: "consent-manager",
    client: ["@didomi/react"],
    hosts: ["sdk.privacy-center.org"],
  },
  {
    id: "osano",
    name: "Osano",
    category: "consent-manager",
    hosts: ["cmp.osano.com"],
  },
  {
    id: "iubenda",
    name: "iubenda",
    category: "consent-manager",
    hosts: ["cdn.iubenda.com"],
  },
  {
    id: "termly",
    name: "Termly",
    category: "consent-manager",
    hosts: ["app.termly.io"],
  },
  {
    id: "cookieyes",
    name: "CookieYes",
    category: "consent-manager",
    hosts: ["cdn-cookieyes.com"],
  },
  {
    id: "trustarc",
    name: "TrustArc",
    category: "consent-manager",
    hosts: ["consent.trustarc.com"],
  },
  {
    id: "sourcepoint",
    name: "Sourcepoint",
    category: "consent-manager",
    hosts: ["sp-prod.net"],
  },
  {
    id: "klaro",
    name: "Klaro",
    category: "consent-manager",
    client: ["klaro"],
  },
  {
    id: "cookieconsent",
    name: "Cookie Consent library",
    category: "consent-manager",
    client: [
      "vanilla-cookieconsent",
      "cookieconsent",
      "react-cookie-consent",
      "@segment/consent-manager",
      "tarteaucitronjs",
    ],
  },
  {
    id: "iab-tcf",
    name: "IAB TCF API",
    category: "consent-manager",
    client: ["@iabtcf/core", "@iabtcf/cmpapi"],
    snippets: [/__tcfapi\(/],
  },
  {
    id: "consent-mode",
    name: "Google Consent Mode",
    category: "consent-manager",
    snippets: [/gtag\(\s*['"]consent['"]\s*,\s*['"](?:default|update)/],
  },
  {
    id: "shopify-privacy",
    name: "Shopify Customer Privacy API",
    category: "consent-manager",
    snippets: [
      /customerPrivacy\.(?:setTrackingConsent|analyticsProcessingAllowed)/,
    ],
  },
];

const TRACKING: VendorCategory[] = [
  "analytics",
  "product-analytics",
  "session-replay",
  "advertising",
  "attribution",
];

/** Vendor names that are ordinary words; a notice must name them more specifically. */
const COMMON_WORDS = new Set([
  "adjust",
  "segment",
  "branch",
  "square",
  "clarity",
  "snap",
  "heap",
  "drift",
  "crisp",
  "resend",
  "postmark",
  "replicate",
  "meta",
  "x corp",
  "turnstile",
  "smtp",
]);

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whole-word, case-insensitive mention check for notice reconciliation. */
const mentions = (text: string, alias: string) =>
  new RegExp(
    `(?<![\\w-])${escapeRegex(alias.trim().toLowerCase())}(?![\\w-])`,
    "i",
  ).test(text);

export interface DataCategory {
  id: string;
  label: string;
  sensitive: boolean;
  pattern: RegExp;
}

/** Ordered: the first matching category wins. Patterns run on snake_case field names. */
export const DATA_CATEGORIES: DataCategory[] = [
  {
    id: "credentials",
    label: "Account credentials and secrets",
    sensitive: true,
    pattern:
      /(?:^|_)(?:password|passwd|pwd|password_hash|secret|api_key|access_token|refresh_token|private_key|otp_secret|mfa_secret|totp_secret)(?:_|$)/,
  },
  {
    id: "payment-card",
    label: "Payment card data",
    sensitive: true,
    pattern:
      /(?:^|_)(?:(?:card|cc|credit_card)_(?:number|num|no|exp|expiry|expiration|cvv|cvc)|credit_card|pan|primary_account_number|cvv2?|cvc2?|csc|card_security_code|security_code|card_verification(?:_value|_code)?|track_?(?:1|2|data)|pin_block)(?:_|$)/,
  },
  {
    id: "financial",
    label: "Financial account data",
    sensitive: true,
    pattern:
      /(?:^|_)(?:iban|bic|swift_code|account_number|acct_number|routing_number|sort_code|bank_account|salary|income|credit_score|tax_return)(?:_|$)/,
  },
  {
    id: "government-id",
    label: "Government identifiers",
    sensitive: true,
    pattern:
      /(?:^|_)(?:ssn|social_security(?:_number)?|sin_number|national_id|national_insurance(?:_number)?|nino|passport(?:_number|_no)?|drivers?_licen[cs]e(?:_number)?|driving_licen[cs]e|tax_id|tin|tfn|itin|aadhaar|cpf|curp|voter_id)(?:_|$)/,
  },
  {
    id: "health",
    label: "Health information",
    sensitive: true,
    pattern:
      /(?:^|_)(?:diagnos[ie]s|diagnosis_code|medical(?:_(?:record|records|history|condition|conditions|notes|data|info))?|health_(?:record|records|condition|conditions|data|status|history|info|insurance|plan)|medications?|prescriptions?|allerg(?:y|ies)|blood_type|icd_?10(?:_code)?|patient(?:_(?:id|name|record|records|notes|dob))?|mrn|symptoms?|disabilit(?:y|ies)|pregnan(?:t|cy)|mental_health|therapy_notes|insurance_member_id)(?:_|$)/,
  },
  {
    id: "biometric",
    label: "Biometric data",
    sensitive: true,
    pattern:
      /(?:^|_)(?:biometric\w*|face_(?:template|embedding|print|vector)|faceprint|voiceprint|voice_print|retina\w*|iris_(?:scan|template)|palm_print|fingerprint_template)(?:_|$)/,
  },
  {
    id: "special-category",
    label: "Special-category data (GDPR Art. 9)",
    sensitive: true,
    pattern:
      /^(?:race|ethnicity|religion|dna)$|(?:^|_)(?:racial_origin|ethnic_origin|religious_(?:belief|beliefs|affiliation)|political_(?:opinion|opinions|affiliation|party)|union_membership|trade_union_member(?:ship)?|sexual_orientation|sex_life|genetic_(?:data|test|tests|marker|markers|profile))(?:_|$)/,
  },
  {
    id: "precise-location",
    label: "Precise geolocation",
    sensitive: true,
    pattern:
      /(?:^|_)(?:latitude|longitude|lat|lng|lon|geo_?location|gps\w*|geohash|location_history)(?:_|$)/,
  },
  {
    id: "children",
    label: "Children's data markers",
    sensitive: true,
    pattern:
      /(?:^|_)(?:is_minor|minor_status|child_(?:name|age|dob|birth_date|first_name|last_name|email)|guardian_(?:name|email|phone|consent)|parental_consent|parent_consent|under_13|coppa_consent|age_verified)(?:_|$)/,
  },
  {
    id: "date-of-birth",
    label: "Date of birth",
    sensitive: false,
    pattern: /(?:^|_)(?:date_of_birth|dob|birth_?date|birthday)(?:_|$)/,
  },
  {
    id: "online-identifier",
    label: "Online and device identifiers",
    sensitive: false,
    pattern:
      /(?:^|_)(?:ip_address|ip_addr|ip|device_id|advertising_id|idfa|gaid|aaid|user_agent|cookie_id|device_fingerprint|imei|mac_address|push_token)(?:_|$)/,
  },
  {
    id: "contact",
    label: "Contact and identity details",
    sensitive: false,
    pattern:
      /(?:^|_)(?:email|e_mail|email_address|phone|phone_number|mobile|telephone|address|street|street_address|postal_code|post_code|zip|zip_code|first_name|last_name|full_name|given_name|family_name|surname|maiden_name)(?:_|$)/,
  },
];

export const toSnake = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[-\s]+/g, "_")
    .toLowerCase();

/** Names that describe data about a value (IDs, flags, brands, checks), not the value itself. */
const NON_VALUE_FIELD =
  /^(?:has|is|can|should|show|allow|require)_|_(?:check|checks|brand|verified|enabled|present|provided|count|result|network|funding|required|visible|label|placeholder|format|length)$/;

export function classifyField(name: string) {
  const snake = toSnake(name);
  if (NON_VALUE_FIELD.test(snake) && !/^is_minor$/.test(snake))
    return undefined;
  const category = DATA_CATEGORIES.find((c) => c.pattern.test(snake));
  // Foreign keys reference card or contact records; they are not the values.
  if (
    category &&
    /_ids?$/.test(snake) &&
    ["payment-card", "contact"].includes(category.id)
  )
    return undefined;
  return category;
}

const CODE =
  /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rb|go|java|kt|kts|cs|php|rs|swift|m|scala|dart|ex|exs|clj|groovy)$/i;
const MARKUP =
  /\.(?:html?|jsx|tsx|vue|svelte|astro|razor|cshtml|hbs|ejs|erb|njk|liquid|twig|php)$/i;
const CONFIG =
  /\.(?:json|ya?ml|toml|xml|plist|properties|ini|conf|cfg|env\.example|config)$/i;
const IAC =
  /\.(?:tf|tfvars|bicep|hcl)$|(?:^|\/)(?:template|cloudformation|serverless)[\w.-]*\.(?:ya?ml|json)$/i;
const SCHEMA =
  /\.(?:sql|prisma|graphql|gql|proto)$|(?:^|\/)(?:migrations?|models?|entities|entity|schema|schemas|db)\/|(?:^|\/)(?:models\.py|schema\.rb|structure\.sql)$/i;
const DOC = /\.(?:md|mdx|txt|rst|adoc)$/i;
const LOCAL_HOST =
  /^(?:localhost|127\.|0\.0\.0\.0|\[?::1\]?|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|host\.docker\.internal|[^./:]+(?::\d+)?$)|\.(?:local|localhost|test|example|invalid|internal|svc|cluster\.local)(?::\d+)?$|(?:^|\.)example\.(?:com|org|net)(?::\d+)?$/i;
const SCHEMA_HOSTS =
  /^(?:www\.)?(?:w3\.org|www\.w3\.org|schemas\.xmlsoap\.org|schemas\.microsoft\.com|schemas\.android\.com|json-schema\.org|purl\.org|ns\.adobe\.com|xmlns\.com|apache\.org|www\.apache\.org|opensource\.org|xml\.org|java\.sun\.com|maven\.apache\.org|relaxng\.org|docbook\.org|ogp\.me|schema\.org|exslt\.org|tempuri\.org|microsoft\.com\/schemas)/i;
const EXAMPLE_EMAIL =
  /@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid|localhost|local|users\.noreply\.github\.com|noreply\.github\.com|domain\.(?:com|tld)|company\.com|acme\.\w+|yourdomain\.\w+|your-domain\.\w+|foo\.\w+|bar\.\w+|sentry\.io|ingest\.sentry\.io)$/i;
const FILE_TLD =
  /\.(?:md|mdx|js|mjs|cjs|ts|tsx|jsx|json|ya?ml|png|jpe?g|gif|svg|webp|css|scss|html?|txt|lock|sh|py|go|rs|java|kt|cs|rb|php|xml|toml|ini|cfg|log|vue|svelte|astro|map|d\.ts)$/i;
const LOG_CALL =
  /\b(?:console\.(?:log|info|warn|error|debug|trace)|(?:logger|log|_logger|this\.logger|this\.log|Log|LOG|logging|slog|tracing)\s*[.:]+\s*(?:info|warn|warning|error|debug|trace|fatal|critical|exception|log|verbose|Information|Warning|Error|Debug|Verbose|Fatal|Critical|Trace|Printf|Println|Print|Infof|Errorf|Warnf|Debugf|i|d|e|w|v)\b|System\.(?:out|err)\.print(?:ln|f)?|\bfmt\.(?:Print|Printf|Println)|\bprintln!|\beprintln!|\bprint\(|\bputs\s|\bRails\.logger\.|\berror_log\(|\bvar_dump\(|\bprint_r\()/;
const PII_TOKEN =
  /\b(?:e[-_]?mail(?:address)?|emailAddress|ssn|social[-_]?security|passport\w*|date[-_]?of[-_]?birth|dob|birth[-_]?date|phone(?:[-_]?number)?|phoneNumber|credit[-_]?card|card[-_]?number|cardNumber|cvv|cvc|iban|account[-_]?number|accountNumber|tax[-_]?id|national[-_]?id|ip[-_]?address|ipAddress|first[-_]?name|firstName|last[-_]?name|lastName|full[-_]?name|fullName|home[-_]?address|street[-_]?address|diagnos\w*|medical\w*|patient\w*|health[-_]?record|biometric\w*)\b/i;
const SECRET_TOKEN =
  /\b(?:password|passwd|pwd|secret|client[-_]?secret|clientSecret|api[-_]?key|apiKey|access[-_]?token|accessToken|refresh[-_]?token|refreshToken|auth[-_]?token|authToken|bearer|private[-_]?key|privateKey|session[-_]?id|sessionId)\b/i;
const MASKED =
  /\b(?:mask\w*|redact\w*|hash(?:ed|es|ing)?\w*|anonymi[sz]\w*|pseudonymi[sz]\w*|scrub\w*|sanitiz\w*|obfuscat\w*|truncat\w*|last4|lastFour|exists|isValid|has[A-Z]\w*)\b|\.(?:length|count|size)\b/;
const CONSENT_WORDS =
  /consent|marketing|newsletter|subscribe|opt-?in|promotion|partners|third[- ]part|share my|offers/i;
const MARKETING_WORDS =
  /\b(?:newsletters?|marketing|campaigns?|promotional|drip)\b/i;
const SOFT_DELETE =
  /\b(?:deleted_at|deletedAt|is_deleted|isDeleted|paranoid\s*:\s*true|@DeleteDateColumn|SoftDeletes|acts_as_paranoid|soft_delete|softDelete)\b/;
const PURGE =
  /\b(?:purge\w*|hard[-_]?delete\w*|forceDelete|really_destroy\w*|data[-_]?retention|retention[-_]?(?:policy|period|days|job)|expireAfterSeconds|delete_older_than|deleteOlderThan|prune(?:Old|Expired)\w*|cleanup(?:Old|Expired)\w*|lifecycle_rule|ObjectExpiration)\b/i;
const SENSITIVE_ANDROID =
  /android\.permission\.(ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION|ACCESS_BACKGROUND_LOCATION|READ_CONTACTS|WRITE_CONTACTS|CAMERA|RECORD_AUDIO|READ_SMS|RECEIVE_SMS|READ_CALL_LOG|READ_PHONE_STATE|READ_PHONE_NUMBERS|BODY_SENSORS|ACTIVITY_RECOGNITION|READ_CALENDAR|READ_MEDIA_IMAGES|READ_MEDIA_VIDEO|READ_EXTERNAL_STORAGE|BLUETOOTH_SCAN|NEARBY_WIFI_DEVICES|USE_BIOMETRIC|POST_NOTIFICATIONS)/g;
const LOCALE_PATH =
  /(?:^|\/)(?:locales?|i18n|lang|langs|translations|messages|l10n)\/([a-z]{2}(?:[-_][A-Za-z]{2})?)(?:\/|\.(?:json|ya?ml|po|ts|js|properties|xlf|arb)$)/;
const EU_LANGS = new Set([
  "de",
  "fr",
  "es",
  "it",
  "nl",
  "pl",
  "sv",
  "da",
  "fi",
  "pt",
  "cs",
  "el",
  "hu",
  "ro",
  "sk",
  "sl",
  "bg",
  "hr",
  "et",
  "lv",
  "lt",
  "ga",
  "mt",
  "nb",
  "no",
  "is",
]);

type Evidence = { path: string; line: number };

export interface PrivacyInventory {
  dataCategories: {
    id: string;
    label: string;
    sensitive: boolean;
    count: number;
    fields: { field: string; path: string; line: number }[];
  }[];
  processors: {
    id: string;
    name: string;
    category: string;
    clientSide: boolean;
    evidence: (Evidence & { via: string })[];
  }[];
  consentManagers: { id: string; name: string; evidence: Evidence[] }[];
  permissions: {
    platform: "android" | "ios";
    permission: string;
    path: string;
    line: number;
  }[];
  locales: string[];
}

export interface PrivacyScanResult {
  findings: Finding[];
  inventory: PrivacyInventory;
  signals: Record<string, Evidence[]>;
  scannedFiles: number;
  truncated: boolean;
  suggestions: { id: string; reasons: string[] }[];
  notEvaluated: string[];
  ignoredFiles: { path: string; reason: string }[];
}

const PATH_SIGNALS: [string, RegExp][] = [
  [
    "privacy-notice",
    /(?:^|\/)privacy(?:[-_ ]?(?:policy|notice|statement))?(?:\/(?:index|page|\+page))?\.(?:md|mdx|html?|astro|vue|svelte|txt|cshtml|razor|html\.erb|erb|blade\.php|hbs|njk|liquid|twig)$|(?:^|\/)(?:pages|app|routes|views)\/(?:.*\/)?privacy(?:[-_ ]?(?:policy|notice|statement))?(?:\/(?:index|page|\+page))?\.[jt]sx?$/i,
  ],
  [
    "cookie-notice",
    /(?:^|\/)cookies?[-_ ]?(?:policy|notice)(?:\/(?:index|page|\+page))?\.(?:md|mdx|html?|tsx|jsx|astro|vue|svelte|txt|cshtml|razor|html\.erb|erb|blade\.php|hbs|njk|liquid|twig)$/i,
  ],
  [
    "accessibility-statement",
    /(?:^|\/)accessibility(?:[-_ ]?statement)?(?:\/(?:index|page))?\.(?:md|mdx|html?|tsx|jsx|astro|vue|svelte|txt)$/i,
  ],
  ["security-policy", /(?:^|\/)(?:SECURITY\.md|\.well-known\/security\.txt)$/i],
  [
    "sbom",
    /(?:^|\/)(?:sbom|bom)(?:\.[\w-]+)?\.(?:json|xml|spdx)$|\.cdx\.json$|\.spdx(?:\.json)?$/i,
  ],
  ["license-declared", /^(?:LICENSE|LICENCE|COPYING)(?:\.md|\.txt)?$/i],
  ["ios-privacy-manifest", /(?:^|\/)PrivacyInfo\.xcprivacy$/],
  [
    "dependency-automation",
    /(?:^|\/)(?:\.github\/dependabot\.ya?ml|renovate\.json5?|\.renovaterc(?:\.json)?)$/,
  ],
  [
    "ci-pipeline",
    /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|azure-pipelines\.ya?ml|Jenkinsfile|\.circleci\/config\.yml|bitbucket-pipelines\.yml)$/,
  ],
  ["code-owners", /^(?:\.github\/|docs\/)?CODEOWNERS$/],
  [
    "incident-runbook",
    /(?:incident|breach|disaster[-_]?recovery|runbook)[^/]*\.(?:md|mdx|txt)$/i,
  ],
  [
    "ropa-record",
    /(?:ropa|records?[-_]of[-_]processing|processing[-_]activities|data[-_]map|data[-_]inventory)[^/]*\.(?:md|mdx|csv|xlsx|json|ya?ml)$/i,
  ],
  [
    "dpia-record",
    /(?:dpia|privacy[-_]impact|ripd|fria|data[-_]protection[-_]impact)[^/]*\.(?:md|mdx|txt|docx|pdf)$/i,
  ],
];

const CONTENT_SIGNALS: [string, RegExp, RegExp][] = [
  [
    "dsar-endpoint",
    /(?:export|download)[-_/]?(?:my[-_/]?)?data\b|data[-_/]?export|delete[-_/]?(?:my[-_/]?)?account|account[-_/]?deletion|\berasure\b|\bdsar\b|data[-_/]?subject|right[-_/]?to[-_/]?(?:be[-_/]?forgotten|erasure|access)|privacy[-_/]?request/i,
    CODE,
  ],
  ["retention-control", PURGE, /./],
  [
    "audit-logging",
    /audit[_-]?log|auditLog|AuditTrail|audit_trail|@Audited|auditlog|paper_trail|activity[_-]?log\b/i,
    CODE,
  ],
  [
    "security-headers",
    /\bhelmet\(|Content-Security-Policy|Strict-Transport-Security|secure_headers|django-csp|X-Frame-Options/,
    /./,
  ],
  [
    "mfa-support",
    /\botplib\b|\bspeakeasy\b|@simplewebauthn|\bwebauthn\b|\bpyotp\b|django-otp|devise-two-factor|\brotp\b|\bfido2\b|\bTOTP\b|two[_-]?factor|\bmfa\b/i,
    /./,
  ],
  [
    "encryption-library",
    /createCipheriv\(\s*['"]aes-(?:256|128)-gcm|KMSClient|@aws-sdk\/client-kms|DataProtection|Fernet\(|libsodium|\bsodium\b|aes-256-gcm|AesGcm|@google-cloud\/kms|KeyVault|pgcrypto|attr_encrypted|\bencrypts\s+:/,
    /./,
  ],
  ["gpc-handling", /globalPrivacyControl|sec-gpc/i, /./],
  ["unsubscribe-header", /List-Unsubscribe/i, /./],
  [
    "age-gate",
    /age[_-]?gate|ageVerification|verifyAge|parental[_-]?consent|\bunder[_-]?13\b|\bisMinor\b|\bis_minor\b|\bCOPPA\b/i,
    /./,
  ],
  [
    "ai-disclosure",
    /AI[- ]generated|generated (?:by|with) AI|you(?:'re| are) (?:chatting|talking) with (?:an? )?(?:AI|assistant|bot)|\bc2pa\b|content[_-]?credentials/i,
    /./,
  ],
  [
    "backup-config",
    /backup_retention_period|point_in_time_recovery|backupRetention|aws_backup_plan|backup_policy|geo_redundant_backup|BackupPolicy/i,
    IAC,
  ],
];

/** Every signal the scanner can emit; framework controls may only reference these. */
export const SIGNAL_IDS = [
  ...PATH_SIGNALS.map(([id]) => id),
  ...CONTENT_SIGNALS.map(([id]) => id),
  "consent-manager",
];

function manifestPackages(
  path: string,
  text: string,
): { name: string; line: number }[] {
  const name = basename(path);
  const out: { name: string; line: number }[] = [];
  const lines = text.split("\n");
  const add = (pkg: string, idx: number) =>
    pkg && out.push({ name: pkg, line: idx + 1 });
  if (name === "package.json") {
    try {
      const pkg = JSON.parse(text) as Record<
        string,
        Record<string, string> | undefined
      >;
      for (const key of [
        "dependencies",
        "optionalDependencies",
        "peerDependencies",
      ])
        for (const dep of Object.keys(pkg[key] ?? {})) {
          const idx = lines.findIndex((l) => l.includes(`"${dep}"`));
          add(dep, Math.max(0, idx));
        }
    } catch {}
    return out;
  }
  lines.forEach((l, idx) => {
    let m: RegExpExecArray | null = null;
    if (/^requirements.*\.txt$/.test(name))
      m = /^\s*([A-Za-z0-9_.-]+)/.exec(l.split("#")[0] ?? "");
    else if (name === "pyproject.toml")
      m = /^\s*["']?([A-Za-z0-9_.-]+)\s*(?:[<>=~!;[]|["']\s*,?\s*$)/.exec(l);
    else if (name === "Gemfile") m = /^\s*gem\s+['"]([^'"]+)['"]/.exec(l);
    else if (name === "go.mod")
      m = /^\s*(?:require\s+)?([a-z0-9.-]+\.[a-z]{2,}\/[^\s]+)\s+v/.exec(l);
    else if (/^build\.gradle(?:\.kts)?$/.test(name))
      m = /(?:implementation|api|compile)\s*\(?\s*['"]([\w.-]+:[\w.-]+)/.exec(
        l,
      );
    else if (name === "pom.xml") {
      const a = /<artifactId>([^<]+)<\/artifactId>/.exec(l);
      const g = /<groupId>([^<]+)<\/groupId>/.exec(lines[idx - 1] ?? "");
      if (a) add(g ? `${g[1]}:${a[1]}` : a[1], idx);
      return;
    } else if (name === "Podfile") m = /^\s*pod\s+['"]([^'"]+)['"]/.exec(l);
    else if (name === "pubspec.yaml") m = /^\s{2}([a-z0-9_]+):/.exec(l);
    else if (name.endsWith(".csproj"))
      m = /PackageReference\s+Include="([^"]+)"/.exec(l);
    else if (name === "composer.json")
      m = /^\s*"([a-z0-9_.-]+\/[a-z0-9_.-]+)"\s*:/.exec(l);
    if (m) add(m[1], idx);
  });
  return out;
}

const MANIFEST =
  /(?:^|\/)(?:package\.json|requirements[^/]*\.txt|pyproject\.toml|Gemfile|go\.mod|build\.gradle(?:\.kts)?|pom\.xml|Podfile|pubspec\.yaml|[^/]+\.csproj|composer\.json)$/;

const FIELD_PATTERNS: RegExp[] = [
  /^\s*[`"[]?([A-Za-z_]\w*)[`"\]]?\s+(?:var)?(?:character(?:\s+varying)?|char|text|varchar|nvarchar|nchar|int|integer|bigint|smallint|date|timestamp\w*|datetime\w*|numeric|decimal|boolean|bool|uuid|jsonb?|blob|bytea|float|double|real|money|inet|citext|serial|bigserial)\b/i,
  /\bADD\s+(?:COLUMN\s+)?[`"[]?([A-Za-z_]\w*)[`"\]]?\s+\w+/i,
  /^\s*([A-Za-z_]\w*)\s+(?:String|Int|BigInt|DateTime|Boolean|Bytes|Json|Decimal|Float)\b/,
  /^\s*(?:readonly\s+|public\s+|private\s+|protected\s+)?([A-Za-z_]\w*)\s*[?!]?\s*:\s*(?:string|number|Date|boolean|bigint|String|Int|ID|Float|Boolean|DateTime|EmailStr|str|int|date|datetime|Optional\[str\])\b/,
  /^\s*([A-Za-z_]\w*)\s*:\s*(?:varchar|text|integer|timestamp|date|uuid|boolean|serial|json|char|bigint|real|numeric)\(/,
  /^\s*([A-Za-z_]\w*)\s*(?::\s*[\w[\]., ]+)?\s*=\s*(?:models|db|sa|fields|serializers|peewee)\.\w+\(/,
  /^\s*([A-Za-z_]\w*)\s*(?::\s*Mapped\[[^\]]+\])?\s*=\s*(?:Column|mapped_column)\(/,
  /^\s*public\s+[\w<>?,\s[\]]+?\s+([A-Za-z_]\w*)\s*\{\s*get;/,
  /^\s*private\s+(?:final\s+)?[\w<>,\s]+?\s+([A-Za-z_]\w*)\s*;/,
  /^\s*(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*(?:String|Int|Long|LocalDate|Instant)\??/,
  /^\s*([A-Z]\w*)\s+(?:\*?string|int\d*|time\.Time|bool|float\d*)\b.*`json:"([^",]+)/,
  /^\s*(?:optional\s+|repeated\s+)?(?:string|int32|int64|bytes|bool|double|float)\s+([A-Za-z_]\w*)\s*=\s*\d+\s*;/,
  /^\s*([A-Za-z_]\w*)\s*:\s*\{\s*type\s*:\s*(?:String|Number|Date|Boolean)/,
  /^\s*t\.(?:string|text|integer|bigint|date|datetime|decimal|boolean|binary|json|jsonb|uuid|citext)\s+[:"']([A-Za-z_]\w*)/,
  /\badd_column\s+:\w+\s*,\s*:([A-Za-z_]\w*)/,
];

function fieldName(line: string): string | null {
  for (const p of FIELD_PATTERNS) {
    const m = p.exec(line);
    if (m) return m[2] ?? m[1];
  }
  return null;
}

export function privacyScan(root: string, files: string[]): PrivacyScanResult {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const signals: Record<string, Evidence[]> = {};
  const fields = new Map<
    string,
    { field: string; path: string; line: number }[]
  >();
  const processors = new Map<string, PrivacyInventory["processors"][number]>();
  const cmps = new Map<
    string,
    { id: string; name: string; evidence: Evidence[] }
  >();
  const permissions: PrivacyInventory["permissions"] = [];
  const locales = new Set<string>();
  const notices: { path: string; text: string }[] = [];
  let truncated = false;
  let scanned = 0;
  let softDelete: Evidence | null = null;
  let marketingSeen = false;
  let cspReportOnly: Evidence | null = null;
  let cspEnforced = false;
  let iosProject: Evidence | null = null;
  const ignoredFiles: { path: string; reason: string }[] = [];
  let longLines = 0;

  const signal = (id: string, ev: Evidence) => {
    const list = signals[id] ?? [];
    if (list.length < 25) list.push(ev);
    signals[id] = list;
  };
  const issue = fingerprinter();
  const push = (
    ruleId: string,
    path: string,
    line: number,
    raw: string,
    message?: string,
  ) => {
    const rule = RULE.get(ruleId);
    if (!rule) return;
    const detail = message ? maskSensitive(message) : "";
    const key = `${ruleId}\0${path}\0${line}\0${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (findings.length >= COLLECTION_CAP) {
      truncated = true;
      return;
    }
    const id = issue(ruleId, path, detail ? `${raw}\0${detail}` : raw);
    findings.push({
      id,
      rule: ruleId,
      severity: rule.severity,
      confidence: rule.confidence,
      path,
      line,
      message: detail ? `${rule.summary}: ${detail}` : rule.summary,
      preview: maskSensitive(raw),
      remediation: rule.remediation,
      references: [],
    });
  };
  const addProcessor = (
    v: Vendor,
    ev: Evidence,
    via: string,
    clientSide: boolean,
  ) => {
    const target = v.category === "consent-manager" ? null : v;
    if (!target) {
      signal("consent-manager", ev);
      const cur = cmps.get(v.id) ?? { id: v.id, name: v.name, evidence: [] };
      if (cur.evidence.length < 10) cur.evidence.push(ev);
      cmps.set(v.id, cur);
      return;
    }
    const cur = processors.get(v.id) ?? {
      id: v.id,
      name: v.name,
      category: v.category,
      clientSide: false,
      evidence: [],
    };
    cur.clientSide ||= clientSide;
    if (cur.evidence.length < 10) cur.evidence.push({ ...ev, via });
    processors.set(v.id, cur);
  };
  const allVendors = [...VENDORS, ...CONSENT_MANAGERS];

  for (const path of files) {
    for (const [id, re] of PATH_SIGNALS)
      if (re.test(path) && !isTestPath(path)) signal(id, { path, line: 1 });
    const locale = LOCALE_PATH.exec(path);
    if (locale) locales.add(locale[1].replace("_", "-"));
    const base = basename(path);
    if (
      base === "Info.plist" ||
      path.endsWith(".xcodeproj/project.pbxproj") ||
      base === "Podfile"
    )
      iosProject ??= { path, line: 1 };
    const relevant =
      CODE.test(path) ||
      MARKUP.test(path) ||
      CONFIG.test(path) ||
      IAC.test(path) ||
      SCHEMA.test(path) ||
      DOC.test(path) ||
      MANIFEST.test(path) ||
      /\.(?:css|scss|sql)$/i.test(path) ||
      base === "Dockerfile";
    if (!relevant) continue;
    const text = readText(root, path);
    if (text === null) continue;
    const ignored = ignoreReason(text);
    if (ignored) {
      ignoredFiles.push({ path, reason: ignored });
      continue;
    }
    scanned++;
    const lines = text.split("\n");
    const isDoc = DOC.test(path);
    const test = isTestPath(path);

    if (MANIFEST.test(path))
      for (const pkg of manifestPackages(path, text))
        for (const v of allVendors) {
          const client = v.client?.includes(pkg.name);
          const server = v.server?.includes(pkg.name);
          if (client || server)
            addProcessor(
              v,
              { path, line: pkg.line },
              `package ${pkg.name}`,
              Boolean(client),
            );
        }

    const isNotice =
      PATH_SIGNALS[0][1].test(path) || PATH_SIGNALS[1][1].test(path);
    if (isNotice) notices.push({ path, text });
    if (isDoc) continue;

    for (const [id, re, scope] of CONTENT_SIGNALS)
      if (scope.test(path) && !test) {
        const idx = lines.findIndex((l) => re.test(l));
        if (idx >= 0) signal(id, { path, line: idx + 1 });
      }
    if (!test && MARKETING_WORDS.test(text) && CODE.test(path))
      marketingSeen = true;
    if (!softDelete && SCHEMA.test(path) && SOFT_DELETE.test(text)) {
      const idx = lines.findIndex((l) => SOFT_DELETE.test(l));
      softDelete = { path, line: idx + 1 };
    }

    if (base === "AndroidManifest.xml")
      lines.forEach((l, idx) => {
        for (const m of l.matchAll(SENSITIVE_ANDROID))
          permissions.push({
            platform: "android",
            permission: m[1],
            path,
            line: idx + 1,
          });
      });
    if (base === "Info.plist")
      lines.forEach((l, idx) => {
        const m = /<key>(NS\w+UsageDescription)<\/key>/.exec(l);
        if (m)
          permissions.push({
            platform: "ios",
            permission: m[1],
            path,
            line: idx + 1,
          });
      });

    const isMarkup = MARKUP.test(path);
    const isIac =
      IAC.test(path) ||
      (/\.ya?ml$/i.test(path) &&
        /\b(?:AWS::|Microsoft\.|resource\s|kind:\s*(?:Service|Ingress|NetworkPolicy))/.test(
          text,
        ));
    const schemaFile = SCHEMA.test(path);
    const paymentPage = /checkout|payment|billing|\bpay\b|cart/i.test(path);

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (raw.length > 2000) {
        longLines++;
        continue;
      }
      const ln = i + 1;
      const comment = isCommentLine(raw);

      if (!isNotice && !comment)
        for (const v of allVendors) {
          if (v.hosts?.some((h) => raw.includes(h)))
            addProcessor(v, { path, line: ln }, "host reference", true);
          else if (v.snippets?.some((s) => s.test(raw)))
            addProcessor(v, { path, line: ln }, "code snippet", true);
        }
      if (/Content-Security-Policy-Report-Only/i.test(raw))
        cspReportOnly ??= { path, line: ln };
      else if (
        /Content-Security-Policy|contentSecurityPolicy|helmet\.contentSecurityPolicy/i.test(
          raw,
        )
      )
        cspEnforced = true;

      if (!comment && LOG_CALL.test(raw)) {
        let call = raw.slice(raw.search(LOG_CALL));
        for (let k = 1; k <= 6 && i + k < lines.length; k++) {
          const opens = (call.match(/\(/g) ?? []).length;
          const closes = (call.match(/\)/g) ?? []).length;
          if (opens <= closes) break;
          call += ` ${lines[i + k].trim()}`;
        }
        const code = codeOnly(call).replace(/\{\}|%[sdifjo]/g, "");
        if (!MASKED.test(code)) {
          if (SECRET_TOKEN.test(code)) push("secret-in-logs", path, ln, raw);
          else if (PII_TOKEN.test(code)) push("pii-in-logs", path, ln, raw);
        }
      }
      for (const m of raw.matchAll(
        /(?<![\w-])(\d{3})-(\d{2})-(\d{4})(?![\w-])/g,
      )) {
        const [area, group, serial] = [m[1], m[2], m[3]];
        if (
          area === "000" ||
          area === "666" ||
          area.startsWith("9") ||
          group === "00" ||
          serial === "0000"
        )
          continue;
        if (["123-45-6789", "078-05-1120", "219-09-9999"].includes(m[0]))
          continue;
        push("pii-literal-ssn", path, ln, raw);
      }
      for (const m of raw.matchAll(
        /(?<![\w.-])(?:\d[ -]?){12,18}\d(?![\w.-])/g,
      ))
        if (isLikelyPan(m[0])) push("pii-literal-card", path, ln, raw);
      if (
        !isMarkup &&
        !isDoc &&
        !MANIFEST.test(path) &&
        !comment &&
        (CODE.test(path) || /\.(?:json|csv|sql|ya?ml)$/i.test(path)) &&
        !/(?:^|\/)(?:package\.json|composer\.json|[^/]*lock[^/]*|CODEOWNERS|AUTHORS|\.mailmap)$/i.test(
          path,
        )
      )
        for (const m of raw.matchAll(
          // A colon may precede the address only as `mailto:` (not URL userinfo such as user:pw@host).
          /(?<![\\\w/.@-])(?<!(?<!mailto):)[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}(?![\w.(-])/g,
        ))
          if (
            !EXAMPLE_EMAIL.test(m[0]) &&
            !FILE_TLD.test(m[0]) &&
            /@[a-z0-9.-]+$/.test(m[0]) &&
            !/^(?:noreply|no-reply|support|info|hello|contact|privacy|security|admin|team|sales|legal|dpo|abuse|postmaster|webmaster|notifications?|git)@/i.test(
              m[0],
            )
          ) {
            push("pii-literal-email", path, ln, raw);
            break;
          }

      if (!comment) {
        if (
          /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED['"]?\s*[\]:=]\s*['"]?0|InsecureSkipVerify\s*:\s*true|ServerCertificateCustomValidationCallback\s*=[^;]*=>\s*true|DangerousAcceptAnyServerCertificateValidator|ssl\._create_unverified_context|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)|strictSSL\s*:\s*false|\b(?:TrustAll(?:Certs|Manager)|trustAllCerts|ALLOW_ALL_HOSTNAME_VERIFIER|NoopHostnameVerifier)\b|\bverify\s*=\s*False\b|\bcurl\b[^\n]*\s(?:-k|--insecure)\b/.test(
            raw,
          )
        )
          push("tls-verification-disabled", path, ln, raw);
        if (
          /sslmode=disable|\bssl\s*[:=]\s*false\b|Encrypt\s*=\s*(?:False|no|Optional)\b|TrustServerCertificate\s*=\s*(?:True|yes)\b|useSSL=false/i.test(
            raw,
          )
        )
          push("db-tls-disabled", path, ln, raw);
        if (
          /createCipher\(|createCipheriv\(\s*['"](?:des|des3|des-ede3?|rc4|bf|blowfish|aes-\d+-ecb)[-'"]|Cipher\.getInstance\(\s*"(?:DES|DESede|RC4|Blowfish|AES\/ECB|AES")|\bMODE_ECB\b|CipherMode\.ECB|\b(?:DESCryptoServiceProvider|RC2CryptoServiceProvider|TripleDESCryptoServiceProvider|MD5CryptoServiceProvider|SHA1Managed)\b|\bDES\.new\(|\bARC4\.new\(/.test(
            raw,
          )
        )
          push("weak-cryptography", path, ln, raw);
        if (
          /(?:createHash\(\s*['"](?:md5|sha1)['"]\)|hashlib\.(?:md5|sha1)\(|\bmd5\(|\bsha1\(|MD5\.Create\(|SHA1\.Create\(|DigestUtils\.(?:md5|sha1)|MessageDigest\.getInstance\(\s*"(?:MD5|SHA-?1)")/i.test(
            raw,
          ) &&
          /pass(?:word|wd)?|pwd/i.test(raw)
        )
          push("password-hash-weak", path, ln, raw);
        if (
          /(?:\.cookie\(|cookies?\.set\(|setcookie\(|set_cookie\(|CookieOptions|HttpCookie|Set-Cookie)/i.test(
            raw,
          ) &&
          /(?:httpOnly|HttpOnly|httponly)\s*[:=]\s*(?:false|False)|\bsecure\s*[:=]\s*(?:false|False)\b/.test(
            raw,
          )
        )
          push("cookie-insecure-flags", path, ln, raw);
        if (/document\.cookie\s*=\s*[^;]*(?:token|session|auth|jwt)/i.test(raw))
          push(
            "cookie-insecure-flags",
            path,
            ln,
            raw,
            "token written to a script-readable cookie",
          );
        if (!isDoc)
          for (const m of raw.matchAll(/\bhttp:\/\/([^\s"'`<>)\\/]+)/g)) {
            const host = m[1]
              .replace(/^.*@/, "")
              .replace(/[?#;].*$/, "")
              .toLowerCase();
            if (
              !host ||
              /[${}<%]/.test(host) ||
              LOCAL_HOST.test(host) ||
              SCHEMA_HOSTS.test(host) ||
              /xmlns|DOCTYPE|schemaLocation/i.test(raw)
            )
              continue;
            push("cleartext-http-endpoint", path, ln, raw, host.slice(0, 80));
            break;
          }
      }

      if (isMarkup) {
        if (
          /type\s*=\s*["']checkbox["']/i.test(raw) &&
          /(?<![:\w.[-])(?:checked(?:\s*=\s*(?:"(?:checked|true)?"|'(?:checked|true)?'|\{\s*true\s*\}))?|defaultChecked(?:\s*=\s*\{\s*true\s*\})?)(?=[\s/>]|$)/.test(
            raw,
          )
        ) {
          const context = lines.slice(Math.max(0, i - 2), i + 3).join(" ");
          if (CONSENT_WORDS.test(context))
            push("prechecked-consent", path, ln, raw);
        }
        if (
          paymentPage &&
          /<script[^>]+src\s*=\s*["']https?:\/\//i.test(raw) &&
          !/integrity\s*=/.test(raw)
        )
          push("payment-script-without-sri", path, ln, raw);
        if (/fonts\.googleapis\.com|use\.typekit\.net/.test(raw))
          push("remote-font-transfer", path, ln, raw);
      } else if (
        /\.(?:css|scss)$/i.test(path) &&
        /@import\s+url\(\s*['"]?https:\/\/(?:fonts\.googleapis\.com|use\.typekit\.net)/.test(
          raw,
        )
      )
        push("remote-font-transfer", path, ln, raw);

      if (isIac && !comment) {
        if (
          /\bacl\s*=\s*"public-read(?:-write)?"|block_public_(?:acls|policy)\s*=\s*false|restrict_public_buckets\s*=\s*false|ignore_public_acls\s*=\s*false|allow_(?:nested_items_to_be_public|blob_public_access)\s*=\s*true|allowBlobPublicAccess\s*:\s*true|"allUsers"|'allUsers'|PublicAccessBlockConfiguration[^\n]*false|public_access_prevention\s*=\s*"inherited"/.test(
            raw,
          )
        )
          push("iac-public-storage", path, ln, raw);
        if (
          /(?:cidr_blocks|ipv6_cidr_blocks|source_address_prefix(?:es)?|sourceAddressPrefix|CidrIp(?:v6)?|cidrIp)\s*[:=]\s*\[?\s*(?:["']?(?:0\.0\.0\.0\/0|::\/0)["']?|["'](?:\*|Internet)["'])/.test(
            raw,
          )
        ) {
          // Direction comes from the nearest preceding (or same-block) keyword.
          const window = lines.slice(Math.max(0, i - 12), i + 6);
          const here = Math.min(i, 12);
          let direction: "in" | "out" | null = null;
          for (let k = here; k >= 0 && !direction; k--) {
            const l = window[k] ?? "";
            if (
              /\begress\b|SecurityGroupEgress|direction\s*[:=]\s*["']?Outbound/i.test(
                l,
              )
            )
              direction = "out";
            else if (
              /\bingress\b|SecurityGroupIngress|direction\s*[:=]\s*["']?Inbound/i.test(
                l,
              )
            )
              direction = "in";
          }
          if (!direction)
            for (const l of window.slice(here + 1)) {
              if (/direction\s*[:=]\s*["']?Outbound/i.test(l)) {
                direction = "out";
                break;
              }
              if (/direction\s*[:=]\s*["']?Inbound/i.test(l)) {
                direction = "in";
                break;
              }
              if (/^\s*\}/.test(l)) break;
            }
          if (direction === "in") push("iac-open-ingress", path, ln, raw);
        }
        if (
          /\b(?:encrypted|storage_encrypted|encryption_enabled|enable_encryption|kms_encrypted|server_side_encryption_enabled)\s*[:=]\s*false\b|enable_https_traffic_only\s*=\s*false|https_only\s*=\s*false|min(?:imum)?_?tls_?version\s*[:=]\s*["'](?:TLS1_0|TLS1_1|1\.0|1\.1)["']|minimumTlsVersion\s*:\s*'(?:TLS1_0|TLS1_1)'/i.test(
            raw,
          )
        )
          push("iac-encryption-disabled", path, ln, raw);
      }

      if (
        !path.endsWith(".d.ts") &&
        (schemaFile ||
          CODE.test(path) ||
          /\.(?:graphql|gql|proto|prisma)$/.test(path))
      ) {
        const name = fieldName(raw);
        if (name) {
          const cat = classifyField(name);
          if (cat) {
            const list = fields.get(cat.id) ?? [];
            if (list.length < 40) list.push({ field: name, path, line: ln });
            fields.set(cat.id, list);
            if (schemaFile && !test) {
              const snake = toSnake(name);
              const protectedName =
                /token|last_?4|last_four|masked|hash|fingerprint|encrypted|cipher|bin\b|_enc$|digest/.test(
                  snake,
                ) ||
                /_(?:id|ids|type|status|country|exp_month|exp_year)$/.test(
                  snake,
                );
              if (
                cat.id === "payment-card" &&
                !protectedName &&
                /cvv|cvc|csc|security_code|card_verification|track|pin_block/.test(
                  snake,
                )
              )
                push("card-security-code-stored", path, ln, raw, name);
              else if (
                cat.id === "payment-card" &&
                /card_number|cc_number|credit_card|(?:^|_)pan(?:_|$)|primary_account/.test(
                  snake,
                ) &&
                !protectedName
              )
                push("pan-field-stored", path, ln, raw, name);
              else if (cat.id === "government-id" && !protectedName)
                push("government-id-field-plaintext", path, ln, raw, name);
            }
          }
        }
      }
      if (
        /\.sql$/i.test(path) &&
        /REFERENCES\s+[`"[]?(?:\w+\.)?(?:users?|accounts?|customers?|members?|profiles?|people|persons?|patients?)\b[^;]*ON\s+DELETE\s+SET\s+NULL/i.test(
          raw,
        )
      )
        push("fk-set-null-orphans", path, ln, raw);
      if (
        /\.prisma$/.test(path) &&
        /@relation\([^)]*onDelete:\s*SetNull/.test(raw) &&
        /\b(?:User|Account|Customer|Member|Profile|Person|Patient)\b/.test(raw)
      )
        push("fk-set-null-orphans", path, ln, raw);
    }
  }

  const processorList = [...processors.values()];
  const trackers = processorList.filter(
    (p) => TRACKING.includes(p.category as VendorCategory) && p.clientSide,
  );
  const firstEvidence = (list: { evidence: Evidence[] }[]) =>
    list[0]?.evidence[0];
  // Same 2000-character cap as the line-based rules, so previews never mask huge lines.
  const lineAt = (ev: Evidence) =>
    ((readText(root, ev.path) ?? "").split("\n")[ev.line - 1] ?? "").slice(
      0,
      PREVIEW_INPUT_CAP,
    );

  if (trackers.length && cmps.size === 0) {
    const ev = firstEvidence(trackers);
    if (ev)
      push(
        "tracker-without-consent-manager",
        ev.path,
        ev.line,
        lineAt(ev),
        trackers.map((t) => t.name).join(", "),
      );
  }
  for (const p of processorList.filter(
    (x) => x.category === "session-replay",
  )) {
    const ev = p.evidence[0];
    if (ev)
      push("session-replay-detected", ev.path, ev.line, lineAt(ev), p.name);
  }
  const sharing = processorList.filter((p) =>
    ["advertising", "attribution", "session-replay"].includes(p.category),
  );
  if (sharing.length && !signals["gpc-handling"]) {
    const ev = firstEvidence(sharing);
    if (ev)
      push(
        "gpc-signal-unhandled",
        ev.path,
        ev.line,
        lineAt(ev),
        sharing.map((s) => s.name).join(", "),
      );
  }
  if (cspReportOnly && !cspEnforced)
    push(
      "csp-report-only",
      cspReportOnly.path,
      cspReportOnly.line,
      lineAt(cspReportOnly),
    );
  if (softDelete && !signals["retention-control"])
    push(
      "soft-delete-without-purge",
      softDelete.path,
      softDelete.line,
      lineAt(softDelete),
    );
  const mail = processorList.filter((p) => p.category === "email");
  if (mail.length && marketingSeen && !signals["unsubscribe-header"]) {
    const ev = firstEvidence(mail);
    if (ev) push("unsubscribe-header-missing", ev.path, ev.line, lineAt(ev));
  }
  if (iosProject && !signals["ios-privacy-manifest"])
    push("ios-privacy-manifest-missing", iosProject.path, iosProject.line, "");

  const personal = [...fields.keys()].filter((k) => k !== "credentials");
  const notEvaluated: string[] = [];
  const noticeText = notices.map((n) => n.text.toLowerCase()).join("\n");
  if (
    notices.length &&
    noticeText.replace(/<[^>]+>|\{[^}]*\}/g, "").length >= 400
  ) {
    for (const p of processorList) {
      const derived = [
        p.name.toLowerCase().replace(/\s*\(.*\)$/, ""),
        p.id.replace(/-/g, " "),
      ].filter((a) => !COMMON_WORDS.has(a));
      const aliases = [
        ...derived,
        ...(VENDORS.find((v) => v.id === p.id)?.aliases ?? []),
      ].filter((a) => !COMMON_WORDS.has(a.trim().toLowerCase()));
      if (!aliases.some((a) => mentions(noticeText, a))) {
        const ev = p.evidence[0];
        if (ev)
          push("processor-undisclosed", ev.path, ev.line, lineAt(ev), p.name);
      }
    }
  } else if (notices.length) {
    notEvaluated.push(
      "Privacy notice files were found but contain little static text (likely loaded from a CMS); processor disclosure was not reconciled.",
    );
  } else if (processorList.length || personal.length) {
    const ev =
      processorList[0]?.evidence[0] ??
      (personal.length ? fields.get(personal[0])?.[0] : undefined);
    if (ev) push("privacy-notice-missing", ev.path, ev.line, lineAt(ev));
  }

  const has = (id: string) => fields.has(id);
  const suggestions = new Map<string, Set<string>>();
  const suggest = (id: string, reason: string) => {
    const set = suggestions.get(id) ?? new Set<string>();
    set.add(reason);
    suggestions.set(id, set);
  };
  if (has("health")) {
    suggest(
      "hipaa",
      "health-related fields detected (applies only to covered entities and business associates)",
    );
    suggest(
      "us-state-privacy",
      "health-related fields detected (consumer health data laws such as Washington MHMDA)",
    );
    suggest(
      "gdpr",
      "health data is a GDPR Art. 9 special category when EU data subjects are in scope",
    );
  }
  if (has("payment-card"))
    suggest("pci-dss", "payment card fields detected in schemas or code");
  if (processorList.some((p) => p.category === "payments"))
    suggest(
      "pci-dss",
      "payment processor SDK detected (confirm SAQ scope for hosted fields or redirects)",
    );
  if (has("biometric")) {
    suggest("us-state-privacy", "biometric fields detected (Illinois BIPA)");
    suggest(
      "eu-ai-act",
      "biometric processing can fall under AI Act prohibitions or high-risk categories",
    );
  }
  if (has("children") || signals["age-gate"]) {
    suggest("coppa", "children's data or age-gate markers detected");
    suggest(
      "uk-gdpr",
      "children's data markers (UK Age Appropriate Design Code)",
    );
  }
  if (trackers.length) {
    suggest(
      "eprivacy",
      `client-side tracking detected (${trackers.map((t) => t.name).join(", ")})`,
    );
    suggest(
      "ccpa",
      "tracking or advertising may constitute selling or sharing under the CCPA if thresholds are met",
    );
  }
  if (processorList.some((p) => p.category === "ai")) {
    suggest(
      "eu-ai-act",
      "AI provider SDK detected (classify the system and check Art. 50 transparency)",
    );
    suggest("nist-ai-rmf", "AI provider SDK detected");
  }
  if (mail.length && marketingSeen)
    suggest("eprivacy", "marketing email sending detected (Art. 13)");
  for (const l of locales) {
    const [lang, region] = l.toLowerCase().split("-");
    if (EU_LANGS.has(lang) && region !== "br")
      suggest("gdpr", `locale ${l} suggests EU/EEA users`);
    if (l.toLowerCase() === "en-gb")
      suggest("uk-gdpr", "locale en-GB suggests UK users");
    if (l.toLowerCase() === "pt-br")
      suggest("lgpd", "locale pt-BR suggests Brazilian users");
    if (["en-ca", "fr-ca"].includes(l.toLowerCase()))
      suggest("pipeda", `locale ${l} suggests Canadian users`);
    if (l.toLowerCase() === "en-us")
      suggest(
        "ccpa",
        "locale en-US suggests US users (check state thresholds)",
      );
  }

  if (longLines)
    notEvaluated.push(
      `${longLines} line(s) longer than 2000 characters (minified or generated content) were skipped by line-based rules.`,
    );
  if (!files.some((f) => MANIFEST.test(f)))
    notEvaluated.push(
      "No dependency manifests found; processor detection relied on source references only.",
    );

  return {
    findings,
    inventory: {
      dataCategories: DATA_CATEGORIES.filter((c) => fields.has(c.id)).map(
        (c) => {
          const list = fields.get(c.id) ?? [];
          return {
            id: c.id,
            label: c.label,
            sensitive: c.sensitive,
            count: list.length,
            fields: list.slice(0, 15),
          };
        },
      ),
      processors: processorList.sort(
        (a, b) =>
          a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
      ),
      consentManagers: [...cmps.values()],
      permissions: permissions.slice(0, 100),
      locales: [...locales].sort(),
    },
    signals,
    scannedFiles: scanned,
    truncated,
    suggestions: [...suggestions.entries()].map(([id, reasons]) => ({
      id,
      reasons: [...reasons],
    })),
    notEvaluated,
    ignoredFiles,
  };
}
