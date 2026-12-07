// backstage-compliance-ignore-file: synthetic fixtures intentionally contain violations
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { desired, portable } from "../src/agents/clients";
import { renderSubagentsForClient } from "../src/agents/subagents";
import { main } from "../src/cli";
import { formatHuman } from "../src/cli/format";
import {
  A11Y_RULES,
  accessibilityScan,
  contrastRatio,
  parseColor,
  tokenize,
} from "../src/compliance/accessibility";
import {
  applySuppressions,
  type Finding,
  isLikelyPan,
  maskSensitive,
} from "../src/compliance/common";
import {
  factBaseStatus,
  frameworks,
  UNCOVERED_REGIMES,
} from "../src/compliance/frameworks";
import { classifyLicense } from "../src/compliance/licenses";
import { classifyField, SIGNAL_IDS } from "../src/compliance/privacy";
import {
  CHECKS_RUN,
  complianceRuleIds,
  complianceScan,
  PLATFORM_POLICY_RULES,
} from "../src/compliance/report";
import { criteriaFor, WCAG } from "../src/compliance/wcag";
import { type Config, defaults } from "../src/core/config";
import { kit } from "../src/core/io";
import { run } from "../src/core/process";
import { quality } from "../src/quality/gates";
import { catalog, profileCatalog, skillPresets } from "../src/registry/catalog";
import { task, workflows } from "../src/workflows/tasks";

const SSN = "512-34-6789";
const PAN = "4532015112830366";
const EMAIL = "jane.doe@northwind-traders.io";

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "backstage-compliance-")));
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});

const PRIVACY_FILES: Record<string, string> = {
  "package.json": JSON.stringify(
    {
      name: "shop",
      version: "1.0.0",
      license: "MIT",
      dependencies: {
        "posthog-js": "1.0.0",
        "@hotjar/browser": "1.0.0",
        "@sendgrid/mail": "8.0.0",
        openai: "4.0.0",
        stripe: "14.0.0",
        "gpl-lib": "1.0.0",
      },
    },
    null,
    2,
  ),
  "node_modules/gpl-lib/package.json":
    '{"name":"gpl-lib","license":"GPL-3.0-only"}',
  "node_modules/posthog-js/package.json":
    '{"name":"posthog-js","license":"MIT"}',
  "src/user.ts": [
    "export function signup(user: { email: string }, accessToken: string, logger: any) {",
    '  logger.info("signup", { email: user.email });',
    '  console.log("token", accessToken);',
    '  logger.info("email sent");',
    '  logger.info("masked", maskEmail(user.email));',
    "}",
    `export const seed = { id: "${SSN}", card: "${PAN}", contact: "${EMAIL}" };`,
    'export const safe = { id: "123-45-6789", card: "4242 4242 4242 4242", contact: "support@example.com" };',
  ].join("\n"),
  "src/http.ts": [
    'import https from "node:https";',
    "export const agent = new https.Agent({ rejectUnauthorized: false });",
    'export const partner = "http://api.partner-service.com/v1/orders";',
    'export const local = "http://localhost:3000/health";',
    'export const digestOf = (password: string) => crypto.createHash("md5").update(password).digest("hex");',
    'export const legacy = crypto.createCipheriv("des-ede3-cbc", key, iv);',
  ].join("\n"),
  "src/newsletter.ts": 'export const campaign = "weekly newsletter";\n',
  "db/schema.sql": [
    "CREATE TABLE payments (",
    "  id SERIAL PRIMARY KEY,",
    "  card_number VARCHAR(19),",
    "  cvv VARCHAR(4),",
    "  ssn TEXT,",
    "  email VARCHAR(255),",
    "  user_id INT REFERENCES users(id) ON DELETE SET NULL,",
    "  deleted_at TIMESTAMP",
    ");",
  ].join("\n"),
  "index.html": [
    "<!doctype html>",
    '<html lang="en"><head><title>Shop</title>',
    '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">',
    "</head><body>",
    '<label><input type="checkbox" name="marketing" checked> Send me marketing offers</label>',
    "</body></html>",
  ].join("\n"),
  "infra/main.tf": [
    'resource "aws_s3_bucket_acl" "logs" {',
    '  acl = "public-read"',
    "}",
    'resource "aws_db_instance" "db" {',
    "  storage_encrypted = false",
    "}",
    'resource "aws_security_group" "web" {',
    "  ingress {",
    "    from_port   = 22",
    '    cidr_blocks = ["0.0.0.0/0"]',
    "  }",
    "}",
  ].join("\n"),
  "PRIVACY.md": `# Privacy Notice\n\n${"We use PostHog for product analytics and Stripe to process payments. ".repeat(8)}\n`,
  "locales/de.json": '{"hello":"Hallo"}',
};

const A11Y_FILES: Record<string, string> = {
  "page.html": [
    "<!doctype html>",
    "<html>",
    '<head><meta name="viewport" content="width=device-width, user-scalable=no"><meta http-equiv="refresh" content="5;url=/next"></head>',
    "<body>",
    "<h1>Store</h1>",
    "<h3>Deals</h3>",
    '<img src="hero.png">',
    '<img src="divider.png" alt="">',
    '<input type="text" placeholder="Name">',
    '<label for="email">Email</label><input id="email" type="email" autocomplete="email">',
    '<label>City <input type="text" name="town"></label>',
    '<button><svg viewBox="0 0 10 10"><path d="M0 0"/></svg></button>',
    '<button aria-label="Search"><svg viewBox="0 0 10 10"></svg></button>',
    '<a href="/cart"></a>',
    '<a href="/more">Read more</a>',
    '<div onclick="go()">Go</div>',
    '<span tabindex="3">Skip</span>',
    '<div role="buton">Bad role</div>',
    '<div aria-labeledby="x">Typo</div>',
    '<video src="promo.mp4" autoplay></video>',
    '<iframe src="https://maps.example.com"></iframe>',
    '<input type="password" aria-label="Password" onpaste="return false">',
    "<table><tr><td>1</td></tr></table>",
    "<marquee>Sale</marquee>",
    '<p id="dup">a</p><p id="dup">b</p>',
    "</body>",
    "</html>",
  ].join("\n"),
  "styles.css": [
    ".muted { color: #999999; background-color: #ffffff; }",
    ".ok { color: #595959; background: #fff; }",
    ".big { color: #8a8a8a; background-color: #ffffff; font-size: 24px; }",
    "button:focus { outline: none; }",
    "@keyframes spin { from { opacity: 0; } to { opacity: 1; } }",
  ].join("\n"),
  "src/App.tsx": [
    "export const viewport = { maximumScale: 1 };",
    "export function App({ logo, t, save, props, id, v, c }: any) {",
    "  return (",
    "    <main>",
    "      <div onClick={() => setOpen(true)}>Open</div>",
    "      <img src={logo} />",
    "      <img {...props} />",
    '      <button onClick={save}>{t("save")}</button>',
    '      <button type="button"><CloseIcon /></button>',
    "      <input value={v} onChange={(e) => c(e)} />",
    "      <input id={id} />",
    '      <Image src="/a.png" />',
    "    </main>",
    "  );",
    "}",
  ].join("\n"),
  "src/Comp.vue":
    '<template>\n  <img :src="src" :alt="alt">\n  <button @click="go">Go</button>\n</template>\n',
  "tests/fixture.html": '<img src="ignored-in-tests.png">',
};

const rules = (list: { rule: string }[]) => new Set(list.map((f) => f.rule));
const count = (
  list: { rule: string; path?: string }[],
  rule: string,
  path?: string,
) => list.filter((f) => f.rule === rule && (!path || f.path === path)).length;

describe("registry, skills, and fact-base integrity", () => {
  test("every workflow has a skill and every skill has a workflow, presets, profiles, and upstreams resolve", () => {
    const skills = portable();
    const ids = workflows.map((w) => w.id);
    expect([...ids].sort()).toEqual(skills);
    const governed = new Set(
      workflows
        .filter((w) =>
          ["privacy", "compliance", "accessibility"].includes(w.group),
        )
        .map((w) => w.id),
    );
    expect(governed.size).toBe(25);
    for (const id of skills) {
      const body = readFileSync(join(kit, "skills", id, "SKILL.md"), "utf8");
      const front = /^---\n([\s\S]*?)\n---\n/.exec(body);
      expect(front).not.toBeNull();
      const meta = Bun.YAML.parse(front?.[1] ?? "") as {
        name: string;
        description: string;
      };
      expect(meta.name).toBe(id);
      expect(meta.description.length).toBeGreaterThan(40);
      if (!governed.has(id)) continue;
      for (const section of [
        "## When to use",
        "## Procedure",
        "## Gates and approvals",
        "## Evidence and exit criteria",
        "## Upstream and local fallback",
      ])
        expect(body).toContain(section);
      expect(body).not.toMatch(/\bis compliant\b|\bfully compliant\b/i);
    }
    const sourceIds = new Set(catalog.map((s) => s.id));
    for (const w of workflows as { upstream?: string }[])
      if (w.upstream) expect(sourceIds.has(w.upstream)).toBe(true);
    for (const preset of Object.values(skillPresets))
      for (const s of preset.skills) expect(skills).toContain(s);
    for (const p of Object.values(profileCatalog))
      for (const d of p.dependencies) expect(sourceIds.has(d)).toBe(true);
    for (const id of ["privacy", "compliance", "accessibility"]) {
      expect(skillPresets[id]).toBeDefined();
      expect(profileCatalog[id]).toBeDefined();
    }
    for (const id of [
      "accessibility-agents",
      "privacy-compliance",
      "jpeetz-skills",
      "site-risk-check",
      "compliance-auditor",
    ]) {
      const s = catalog.find((x) => x.id === id);
      expect(s?.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(
        (s as { bundlePolicy?: { allowStage: boolean } }).bundlePolicy
          ?.allowStage,
      ).toBe(false);
    }
  });

  test("framework controls reference only real rules and signals; every rule maps to a control", () => {
    const known = new Set(complianceRuleIds());
    const signals = new Set(SIGNAL_IDS);
    const mapped = new Set<string>();
    for (const f of frameworks()) {
      expect(f.source).toStartWith("https://");
      expect(f.reviewed).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(f.controls.length).toBeGreaterThan(0);
      for (const c of f.controls) {
        for (const r of c.rules ?? []) {
          expect(known.has(r)).toBe(true);
          mapped.add(r);
        }
        for (const s of c.signals ?? []) expect(signals.has(s)).toBe(true);
      }
    }
    const unmapped = CHECKS_RUN.filter((r) => !mapped.has(r));
    expect(unmapped).toEqual(PLATFORM_POLICY_RULES);
    expect(frameworks()).toHaveLength(23);
    expect(UNCOVERED_REGIMES.length).toBeGreaterThan(5);
    expect(factBaseStatus(new Date("2026-12-10")).stale).toBe(false);
    expect(factBaseStatus(new Date("2028-01-01")).stale).toBe(true);
  });

  test("WCAG catalog covers 55 A/AA criteria with version baselines and every rule cites real criteria", () => {
    expect(WCAG).toHaveLength(55);
    expect(criteriaFor("wcag22")).toHaveLength(55);
    expect(criteriaFor("wcag21")).toHaveLength(50);
    expect(criteriaFor("wcag20")).toHaveLength(38);
    expect(criteriaFor("wcag22").some((c) => c.sc === "4.1.1")).toBe(false);
    for (const c of WCAG) expect(c.test.length).toBeGreaterThan(20);
    const scs = new Set(WCAG.map((c) => c.sc));
    for (const r of A11Y_RULES)
      for (const sc of r.sc) expect(scs.has(sc)).toBe(true);
  });

  test("privacy, compliance, and conformance workflows force critical mode; accessibility stays standard", () => {
    const root = fixture({ "a.txt": "x" });
    const cfg = { ...defaults };
    for (const name of [
      "privacy",
      "compliance-audit",
      "privacy-consent",
      "accessibility-conformance",
      "security",
    ]) {
      expect(
        (
          task(root, cfg, "start", {
            name,
            scope: "s",
            criteria: "c",
            dryRun: true,
          }) as { mode: string }
        ).mode,
      ).toBe("critical");
      expect(() =>
        task(root, cfg, "start", {
          name,
          scope: "s",
          criteria: "c",
          mode: "standard",
          dryRun: true,
        }),
      ).toThrow("Invalid workflow mode");
    }
    expect(
      (
        task(root, cfg, "start", {
          name: "architecture",
          scope: "s",
          criteria: "c",
          dryRun: true,
        }) as { mode: string }
      ).mode,
    ).toBe("architecture");
    expect(
      (
        task(root, cfg, "start", {
          name: "accessibility-keyboard",
          scope: "s",
          criteria: "c",
          dryRun: true,
        }) as { mode: string }
      ).mode,
    ).toBe("standard");
    expect(
      (
        task(root, cfg, "start", {
          name: "design",
          scope: "s",
          criteria: "c",
          dryRun: true,
        }) as { mode: string }
      ).mode,
    ).toBe("design");
  });
});

describe("privacy and compliance scanning", () => {
  test("detects the seeded issues, honors negatives, and never echoes personal data", () => {
    const root = fixture(PRIVACY_FILES);
    const report = complianceScan(root, defaults);
    const found = rules(report.findings);
    for (const r of [
      "pii-in-logs",
      "secret-in-logs",
      "pii-literal-ssn",
      "pii-literal-card",
      "pii-literal-email",
      "tls-verification-disabled",
      "cleartext-http-endpoint",
      "password-hash-weak",
      "weak-cryptography",
      "card-security-code-stored",
      "pan-field-stored",
      "government-id-field-plaintext",
      "fk-set-null-orphans",
      "soft-delete-without-purge",
      "tracker-without-consent-manager",
      "session-replay-detected",
      "gpc-signal-unhandled",
      "unsubscribe-header-missing",
      "remote-font-transfer",
      "prechecked-consent",
      "iac-public-storage",
      "iac-encryption-disabled",
      "iac-open-ingress",
      "processor-undisclosed",
      "license-strong-copyleft",
    ])
      expect({ rule: r, found: found.has(r) }).toEqual({
        rule: r,
        found: true,
      });
    expect(count(report.findings, "pii-in-logs")).toBe(1);
    expect(count(report.findings, "cleartext-http-endpoint")).toBe(1);
    expect(count(report.findings, "pii-literal-ssn")).toBe(1);
    expect(count(report.findings, "pii-literal-card")).toBe(1);
    expect(count(report.findings, "pii-literal-email")).toBe(1);
    const undisclosed = report.findings
      .filter((f) => f.rule === "processor-undisclosed")
      .map((f) => f.message)
      .join(" ");
    expect(undisclosed).toContain("Hotjar");
    expect(undisclosed).not.toContain("PostHog");
    expect(undisclosed).not.toContain("Stripe");
    const serialized = JSON.stringify(report);
    for (const secret of [SSN, PAN, EMAIL])
      expect(serialized).not.toContain(secret);
    expect(report.status).toBe("gap");
    expect(report.frameworks.source).toBe("unconfirmed");
    expect(report.controls).toHaveLength(0);
    const cats = report.inventory.dataCategories.map((c) => c.id);
    expect(cats).toEqual(
      expect.arrayContaining(["payment-card", "government-id", "contact"]),
    );
    const posthog = report.inventory.processors.find((p) => p.id === "posthog");
    expect(posthog?.clientSide).toBe(true);
    expect(
      report.inventory.processors.find((p) => p.id === "sendgrid")?.clientSide,
    ).toBe(false);
    const suggested = report.suggestedFrameworks.map((s) => s.id);
    expect(suggested).toEqual(
      expect.arrayContaining(["pci-dss", "eu-ai-act", "gdpr", "eprivacy"]),
    );
    expect(report.licenses.counts["strong-copyleft"]).toBe(1);
    expect(report.checksRun).toContain("pii-in-logs");
    expect(report.notEvaluated.length).toBeGreaterThan(3);
    expect(report.disclaimer).toContain("not legal advice");
  });

  test("confirmed frameworks produce control matrices and scoped references", () => {
    const root = fixture(PRIVACY_FILES);
    const report = complianceScan(root, defaults, {
      frameworks: ["gdpr", "pci-dss"],
    });
    expect(report.frameworks).toEqual({
      selected: ["gdpr", "pci-dss"],
      source: "--framework",
    });
    const row = (id: string) => report.controls.find((c) => c.control === id);
    expect(row("gdpr-32")?.status).toBe("gap");
    expect(row("pci-3-3-1")?.status).toBe("gap");
    expect(row("gdpr-30")?.status).toBe("needs-evidence");
    const sad = report.findings.find(
      (f) => f.rule === "card-security-code-stored",
    );
    expect(sad?.references).toContain("PCI DSS Req. 3.3.1");
    expect(sad?.references.some((r) => r.startsWith("HIPAA"))).toBe(false);
    expect(report.controlSummary.gdpr.total).toBe(
      report.controls.filter((c) => c.framework === "gdpr").length,
    );
    expect(() =>
      complianceScan(root, defaults, { frameworks: ["gdpx"] }),
    ).toThrow("Unknown compliance framework");
    const fromConfig = complianceScan(root, {
      ...defaults,
      compliance: { frameworks: ["ccpa"] },
    });
    expect(fromConfig.frameworks.source).toBe("backstage.yaml");
  });

  test("suppressions need reasons and expire; ignore markers are reported", () => {
    const root = fixture({
      ...PRIVACY_FILES,
      "src/catalog.ts": `// backstage-compliance-ignore-file: vendor catalog used for detection\nexport const s = "${SSN}";\n`,
    });
    const cfg: Config = {
      ...defaults,
      compliance: {
        suppressions: [
          {
            rule: "pii-in-logs",
            path: "src/user.ts",
            reason: "Legacy logger removed next sprint",
            // Compliance suppressions may run at most one year ahead.
            expires: new Date(Date.now() + 30 * 86_400_000)
              .toISOString()
              .slice(0, 10),
          },
          {
            rule: "cleartext-http-endpoint",
            path: "src/**",
            reason: "Expired exception for partner",
            expires: "2000-01-01",
          },
        ],
      },
    };
    const report = complianceScan(root, cfg);
    expect(count(report.findings, "pii-in-logs")).toBe(0);
    expect(report.suppressed).toBe(1);
    expect(count(report.findings, "cleartext-http-endpoint")).toBe(1);
    expect(report.expiredSuppressions).toEqual([
      {
        rule: "cleartext-http-endpoint",
        path: "src/**",
        expires: "2000-01-01",
      },
    ]);
    expect(report.ignoredFiles).toEqual([
      { path: "src/catalog.ts", reason: "vendor catalog used for detection" },
    ]);
    const f = { rule: "x", path: "a/b.ts" } as Finding;
    expect(
      applySuppressions(
        [f],
        [
          {
            rule: "x",
            path: "a/**",
            reason: "glob scope check",
            expires: "2999-01-01",
          },
        ],
      ).kept,
    ).toHaveLength(0);
  });

  test("helpers validate PANs, mask personal data, classify fields and licenses", () => {
    expect(isLikelyPan(PAN)).toBe(true);
    expect(isLikelyPan("4242424242424242")).toBe(false);
    expect(isLikelyPan("1234567812345678")).toBe(false);
    expect(isLikelyPan("4532015112830367")).toBe(false);
    const masked = maskSensitive(`ssn ${SSN} card ${PAN} mail ${EMAIL}`);
    for (const v of [SSN, PAN, EMAIL]) expect(masked).not.toContain(v);
    expect(classifyField("cardNumber")?.id).toBe("payment-card");
    expect(classifyField("date_of_birth")?.id).toBe("date-of-birth");
    expect(classifyField("passwordHash")?.id).toBe("credentials");
    expect(classifyField("latitude")?.id).toBe("precise-location");
    expect(classifyField("createdAt")).toBeUndefined();
    expect(classifyLicense("MIT")).toBe("permissive");
    expect(classifyLicense("(MIT OR GPL-3.0-only)")).toBe("permissive");
    expect(classifyLicense("MIT AND GPL-3.0-only")).toBe("strong-copyleft");
    expect(classifyLicense("LGPL-2.1-or-later")).toBe("weak-copyleft");
    expect(classifyLicense("BUSL-1.1")).toBe("source-available");
    expect(classifyLicense("Apache-2.0 WITH LLVM-exception")).toBe(
      "permissive",
    );
    expect(classifyLicense("UNLICENSED")).toBe("unknown");
  });
});

describe("noise controls found on real-world code", () => {
  test("template hosts, typings, minified bundles, and HTML strings in plain JS stay quiet", () => {
    const root = fixture({
      "src/server.ts": [
        // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text
        "export const prefix = `http://${resolvedHost}:${port}`;",
        'export const html = "<html></html>";',
        "export function render() { return html; }",
      ].join("\n"),
      "types/lib.d.ts": "interface Script { ScriptFullName: string; }\n",
      "public/assets/bundle.js": `const a = "${"x".repeat(3500)}"; const b = (<div onClick={go}>x</div>);`,
    });
    const privacy = complianceScan(root, defaults);
    expect(count(privacy.findings, "cleartext-http-endpoint")).toBe(0);
    expect(privacy.inventory.dataCategories).toHaveLength(0);
    expect(count(privacy.findings, "privacy-notice-missing")).toBe(0);
    const a11y = accessibilityScan(root, defaults);
    expect(a11y.findings).toHaveLength(0);
    expect(a11y.notEvaluated.some((n) => n.includes("minified"))).toBe(true);
  });
});

describe("changed mode keeps whole-repo context", () => {
  test("only changed files report findings, but unchanged files still provide consent and motion context", () => {
    const root = fixture({
      "src/consent.ts": "window.OptanonWrapper = () => {};\n",
      "src/motion.css":
        "@media (prefers-reduced-motion: reduce) { * { animation: none; } }\n",
      "src/old.ts":
        'export const log = (logger: any, u: any) => logger.info("x", { email: u.email });\n',
    });
    run("git", ["init", "-q"], root);
    run("git", ["add", "-A"], root);
    run(
      "git",
      [
        "-c",
        "user.email=t@example.com",
        "-c",
        "user.name=t",
        "commit",
        "-qm",
        "base",
      ],
      root,
    );
    writeFileSync(join(root, "src/tracking.ts"), "posthog.init('key');\n");
    writeFileSync(
      join(root, "src/spin.css"),
      "@keyframes spin { to { opacity: 1; } }\n.btn:focus { outline: none; }\n",
    );
    const privacy = complianceScan(root, defaults, { changed: true });
    expect(count(privacy.findings, "pii-in-logs")).toBe(0);
    expect(count(privacy.findings, "tracker-without-consent-manager")).toBe(0);
    expect(privacy.inventory.consentManagers.map((c) => c.id)).toContain(
      "onetrust",
    );
    expect(
      complianceScan(root, defaults).findings.some(
        (f) => f.rule === "pii-in-logs",
      ),
    ).toBe(true);
    const a11y = accessibilityScan(root, defaults, { changed: true });
    expect(count(a11y.findings, "motion-preference-unsupported")).toBe(0);
    expect(count(a11y.findings, "focus-outline-removed")).toBe(1);
  });
});

describe("independent review regressions", () => {
  test("status, ranking, and truncation use every finding before the limit applies", () => {
    const root = fixture({
      "src/a.ts": Array.from(
        { length: 6 },
        (_, i) => `export const c${i} = "user${i}@northwind-traders.io";`,
      ).join("\n"),
      "src/z.ts": 'export const key = "AKIAABCDEFGHIJKLMNOP";\n',
      "b/page.html":
        '<input type="email" name="email"><input type="tel" name="phone"><img src="logo.png">',
    });
    const report = complianceScan(root, defaults, { limit: 5 });
    expect(report.status).toBe("gap");
    expect(report.findings).toHaveLength(5);
    expect(report.findings[0].severity).toBe("high");
    expect(report.findingCount).toBe(7);
    expect(report.truncated).toBe(true);
    const a11y = accessibilityScan(root, defaults, { limit: 2 });
    expect(a11y.status).toBe("gap");
    expect(a11y.findings.map((f) => f.severity)).toEqual(["high", "high"]);
    expect(a11y.truncated).toBe(true);
  });

  test("credentials never reach messages or previews", () => {
    const root = fixture({
      "src/net.ts": [
        'export const a = "http://admin:hunter2@api.partner-corp.io/v1";',
        'export const b = "http://reports.partner-corp.io?api_key=sk_live_abc123";',
        'export const c = "postgres://app:Sup3rS3cret@db:5432/app?sslmode=disable";',
        "export const d = `curl -k -u admin:Sup3rS3cret https://api.partner-corp.io`;",
      ].join("\n"),
    });
    const report = complianceScan(root, defaults);
    const text = JSON.stringify(report);
    for (const secret of ["hunter2", "sk_live_abc123", "Sup3rS3cret"])
      expect(text).not.toContain(secret);
    expect(
      report.findings
        .filter((f) => f.rule === "cleartext-http-endpoint")
        .map((f) => f.message)
        .join(" "),
    ).toContain("api.partner-corp.io");
    expect(count(report.findings, "db-tls-disabled")).toBe(1);
    expect(count(report.findings, "tls-verification-disabled")).toBe(1);
  });

  test("log rules ignore message text and placeholders but follow wrapped calls", () => {
    const root = fixture({
      "src/log.ts": [
        // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text
        "logger.info(`Password reset requested for user ${user.id}`);",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text
        "console.log(`Sending email to user ${user.id}`);",
        'logger.info("signup", { email: user.email, country: user.country });',
        "console.log(",
        "  'profile',",
        "  user.phoneNumber,",
        ");",
      ].join("\n"),
      "app/log.py": 'logger.info(f"Password changed for user {user.id}")\n',
      "src/Log.java":
        'class A { void f() { log.info("Password reset email sent for user {}", userId); } }\n',
    });
    const report = complianceScan(root, defaults);
    expect(count(report.findings, "secret-in-logs")).toBe(0);
    expect(
      report.findings
        .filter((f) => f.rule === "pii-in-logs")
        .map((f) => f.line)
        .sort(),
    ).toEqual([3, 4]);
  });

  test("repeated and same-line issues stay distinct findings with distinct ids", () => {
    const root = fixture({
      "one.html": `<!doctype html><html lang="en"><head><title>x</title></head><body>${'<img src="a.png"> '.repeat(8)}</body></html>`,
      "form.html":
        '<html lang="en"><head><title>f</title></head><body>\n<input type="text" name="q">\n<input type="text" name="q">\n<p>x</p>\n<input type="text" name="q">\n</body></html>',
      "src/csp.ts":
        'export const csp = "script-src static.hotjar.com cdn.logrocket.io edge.fullstory.com";\n',
    });
    const a11y = accessibilityScan(root, defaults);
    expect(count(a11y.findings, "img-alt-missing", "one.html")).toBe(8);
    const inputs = a11y.findings.filter(
      (f) => f.rule === "control-label-missing" && f.path === "form.html",
    );
    expect(inputs.map((f) => f.line)).toEqual([2, 3, 5]);
    expect(new Set(inputs.map((f) => f.id)).size).toBe(3);
    expect(
      count(complianceScan(root, defaults).findings, "session-replay-detected"),
    ).toBe(3);
  });

  test("CSS parsing is linear and catches universal outline removal", () => {
    const vars = Array.from(
      { length: 4000 },
      (_, i) => `$spacing-${i}: ${i}px;`,
    ).join("\n");
    const root = fixture({
      "styles/vars.scss": vars,
      "styles/reset.css": "* { outline: none }\n",
    });
    const started = performance.now();
    const a11y = accessibilityScan(root, defaults);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(
      count(a11y.findings, "focus-outline-removed", "styles/reset.css"),
    ).toBe(1);
  });

  test("consent, ingress, card, schema, category, and email heuristics avoid reported false positives", () => {
    const root = fixture({
      "src/Form.tsx": [
        "export const F = ({ marketingOptIn, newsletter }: any) => (<form>",
        '  <label><input type="checkbox" checked={marketingOptIn} /> Marketing emails</label>',
        "</form>);",
      ].join("\n"),
      "src/Sub.vue":
        '<template><label><input type="checkbox" :checked="form.newsletter"> Newsletter</label></template>\n',
      "infra/sg.tf":
        'resource "aws_security_group" "a" {\n  ingress {\n    from_port = 443\n    cidr_blocks = ["10.0.0.0/8"]\n  }\n  egress {\n    from_port = 0\n    cidr_blocks = ["0.0.0.0/0"]\n  }\n}\n',
      "infra/nsg.tf":
        'resource "azurerm_network_security_rule" "out" {\n  security_rule {\n    direction = "Outbound"\n    source_address_prefix = "*"\n  }\n}\n',
      "infra/template.yaml":
        "Resources:\n  Web:\n    Type: AWS::EC2::SecurityGroup\n    Properties:\n      SecurityGroupIngress:\n        - IpProtocol: tcp\n          CidrIp: 0.0.0.0/0\n",
      "db/cards.sql":
        "CREATE TABLE cards (\n  cvc_check VARCHAR(16),\n  credit_card_id INTEGER,\n  has_credit_card BOOLEAN,\n  credit_card_brand VARCHAR(20)\n);\n",
      "src/config.ts":
        "interface ServiceConfig { healthCheckPath: string; childCount: number; diagnostics: boolean; treatment: string; childNodes: number; race_condition: boolean }\n",
      "android/Main.kt":
        "class Main { fun go() { this@MainActivity.startActivity(intent) } }\n",
      ".github/workflows/ci.yml":
        "steps:\n  - run: git clone git@github.com:acme/repo.git\n",
      "src/meta.ts":
        'export const imds = "http://169.254.169.254/latest/meta-data/";\nexport const ean = "4000010007033";\n',
      "package.json": '{"name":"x","dependencies":{"nodemailer":"6.0.0"}}',
    });
    const report = complianceScan(root, defaults);
    for (const rule of [
      "prechecked-consent",
      "card-security-code-stored",
      "pan-field-stored",
      "pii-literal-email",
      "cleartext-http-endpoint",
      "pii-literal-card",
    ])
      expect({ rule, n: count(report.findings, rule) }).toEqual({ rule, n: 0 });
    const mailRoot = fixture({
      "src/mail.ts":
        'import nodemailer from "nodemailer";\nexport const send = () => transport.sendMail({ subject: "Receipt" });\nexport const sum = createHash("sha256").update(x).digest("hex");\n',
      "package.json": '{"name":"x","dependencies":{"nodemailer":"6.0.0"}}',
    });
    expect(
      count(
        complianceScan(root, defaults).findings,
        "unsubscribe-header-missing",
      ),
    ).toBe(1);
    expect(
      count(
        complianceScan(mailRoot, defaults).findings,
        "unsubscribe-header-missing",
      ),
    ).toBe(0);
    expect(
      report.findings
        .filter((f) => f.rule === "iac-open-ingress")
        .map((f) => f.path),
    ).toEqual(["infra/template.yaml"]);
    expect(report.inventory.dataCategories).toHaveLength(0);
    expect(report.suggestedFrameworks.map((s) => s.id)).not.toContain("hipaa");
    expect(report.suggestedFrameworks.map((s) => s.id)).not.toContain("coppa");
  });

  test("Django, Rails, and pg_dump schemas are inventoried", () => {
    const root = fixture({
      "accounts/models.py":
        "class Customer(models.Model):\n    ssn = models.CharField(max_length=11)\n    cvv = models.CharField(max_length=4)\n",
      "db/schema.rb":
        'create_table "customers" do |t|\n  t.string "ssn"\nend\n',
      "db/migrate/001_add_passport.rb":
        "add_column :customers, :passport_number, :string\n",
      "db/structure.sql":
        "CREATE TABLE people (\n    ssn character varying(11)\n);\n",
    });
    const report = complianceScan(root, defaults);
    const gov = report.findings
      .filter((f) => f.rule === "government-id-field-plaintext")
      .map((f) => f.path)
      .sort();
    expect(gov).toEqual([
      "accounts/models.py",
      "db/migrate/001_add_passport.rb",
      "db/schema.rb",
      "db/structure.sql",
    ]);
    expect(
      count(report.findings, "card-security-code-stored", "accounts/models.py"),
    ).toBe(1);
  });

  test("notice reconciliation matches whole words and specific names", () => {
    const root = fixture({
      "package.json":
        '{"name":"x","dependencies":{"react-native-adjust":"1.0.0"}}',
      "web/index.html": "<script>fbq('init', '123');</script>\n",
      "app/Views/Home/Privacy.cshtml": `<h1>Privacy</h1>\n<p>${"We collect device metadata and may adjust this policy from time to time. ".repeat(10)}</p>\n`,
    });
    const report = complianceScan(root, defaults);
    expect(report.signals["privacy-notice"]?.[0]?.path).toBe(
      "app/Views/Home/Privacy.cshtml",
    );
    const undisclosed = report.findings
      .filter((f) => f.rule === "processor-undisclosed")
      .map((f) => f.message)
      .join(" ");
    expect(undisclosed).toContain("Meta Pixel");
    expect(undisclosed).toContain("Adjust");
  });

  test("framework syntax, content directives, docs, and comments do not create name failures", () => {
    const root = fixture({
      "src/Img.svelte":
        "<img {src} {alt} />\n<div on:click|preventDefault={go}>Go</div>\n",
      "src/Html.vue": '<template><button v-html="label"></button></template>\n',
      "src/Link.tsx":
        'export const L = ({ h }: any) => (<a href="/x" dangerouslySetInnerHTML={{ __html: h }} />);\n',
      "src/btn.component.html":
        '<button class="x"><ng-content></ng-content></button>\n<mat-form-field><mat-label>Name</mat-label><input matInput></mat-form-field>\n',
      "docs/guide.mdx":
        '# Guide\n\n```html\n<img src="/logo.png">\n```\n\nUse `<img src="x">` carefully.\n',
      "src/Doc.tsx":
        '/**\n * @example <img src={url} />\n */\nexport const D = () => (<img onClick={() => go() /* user\'s avatar */} src="a.png" />);\n',
    });
    const a11y = accessibilityScan(root, defaults);
    const byFile = (p: string) =>
      a11y.findings.filter((f) => f.path === p).map((f) => f.rule);
    expect(byFile("src/Img.svelte")).toEqual(["click-handler-non-interactive"]);
    expect(byFile("src/Html.vue")).toEqual([]);
    expect(byFile("src/Link.tsx")).toEqual([]);
    expect(byFile("src/btn.component.html")).toEqual([]);
    expect(byFile("docs/guide.mdx")).toEqual([]);
    expect(byFile("src/Doc.tsx")).toEqual(
      expect.arrayContaining(["img-alt-missing"]),
    );
    expect(
      a11y.findings
        .filter((f) => f.path === "src/Doc.tsx" && f.rule === "img-alt-missing")
        .map((f) => f.line),
    ).toEqual([4]);
  });

  test("SPDX precedence, PAN lengths, long-line notes, and advisory-only wording", () => {
    expect(classifyLicense("GPL-3.0-only AND (MIT OR Apache-2.0)")).toBe(
      "strong-copyleft",
    );
    expect(classifyLicense("(MIT OR GPL-2.0-only) AND LGPL-2.1-only")).toBe(
      "weak-copyleft",
    );
    expect(isLikelyPan("4000010007033")).toBe(false);
    const root = fixture({
      "data/seed.json": `{"blob":"${"a".repeat(2100)}"}`,
      "page.html":
        '<html lang="en"><head><title>t</title></head><body><input type="email" name="email" aria-label="Email"></body></html>',
    });
    expect(
      complianceScan(root, defaults).notEvaluated.some((n) =>
        n.includes("longer than 2000"),
      ),
    ).toBe(true);
    const a11y = accessibilityScan(root, defaults);
    expect(a11y.status).toBe("needs-evidence");
    expect(a11y.findings.length).toBeGreaterThan(0);
    expect(formatHuman("accessibility", "scan", a11y)).toContain(
      "only advisory or below-threshold findings",
    );
  });
});

describe("accessibility scanning", () => {
  test("finds WCAG issues across HTML, CSS, JSX, and Vue with negatives respected", () => {
    const root = fixture(A11Y_FILES);
    const report = accessibilityScan(root, defaults);
    const found = rules(report.findings);
    for (const r of [
      "html-lang-missing",
      "page-title-missing",
      "viewport-zoom-disabled",
      "meta-refresh-timed",
      "heading-level-skipped",
      "img-alt-missing",
      "control-label-missing",
      "button-name-missing",
      "link-name-missing",
      "link-text-generic",
      "click-handler-non-interactive",
      "tabindex-positive",
      "aria-role-invalid",
      "aria-attribute-invalid",
      "media-autoplay-audio",
      "video-captions-missing",
      "iframe-title-missing",
      "paste-blocked",
      "table-headers-missing",
      "blink-marquee",
      "duplicate-id",
      "contrast-insufficient",
      "focus-outline-removed",
      "motion-preference-unsupported",
    ])
      expect({ rule: r, found: found.has(r) }).toEqual({
        rule: r,
        found: true,
      });
    expect(count(report.findings, "img-alt-missing", "page.html")).toBe(1);
    expect(count(report.findings, "img-alt-missing", "src/App.tsx")).toBe(2);
    expect(count(report.findings, "button-name-missing", "page.html")).toBe(1);
    expect(count(report.findings, "button-name-missing", "src/App.tsx")).toBe(
      1,
    );
    expect(count(report.findings, "control-label-missing", "page.html")).toBe(
      1,
    );
    expect(count(report.findings, "control-label-missing", "src/App.tsx")).toBe(
      1,
    );
    expect(count(report.findings, "contrast-insufficient")).toBe(1);
    expect(
      count(report.findings, "viewport-zoom-disabled", "src/App.tsx"),
    ).toBe(1);
    expect(
      report.findings.filter((f) => f.path === "src/Comp.vue"),
    ).toHaveLength(0);
    expect(
      report.findings.filter((f) => f.path.startsWith("tests/")),
    ).toHaveLength(0);
    expect(
      report.findings.find((f) => f.rule === "heading-level-skipped")?.basis,
    ).toBe("advisory");
    expect(
      report.findings.find(
        (f) => f.rule === "control-label-missing" && f.path === "page.html",
      )?.message,
    ).toContain("placeholder");
    expect(report.status).toBe("gap");
    expect(report.coverage.rows).toHaveLength(55);
    expect(report.coverage.rows.find((r) => r.sc === "1.3.4")?.result).toBe(
      "manual-only",
    );
    expect(report.coverage.rows.find((r) => r.sc === "1.1.1")?.result).toBe(
      "findings",
    );
    const legacy = accessibilityScan(root, defaults, { standard: "wcag20" });
    expect(legacy.coverage.rows).toHaveLength(38);
    expect(
      legacy.findings.find((f) => f.rule === "paste-blocked")?.inBaseline,
    ).toBe(false);
  });

  test("contrast math and tokenizer handle real-world syntax", () => {
    const white = parseColor("#fff");
    const grey = parseColor("#999999");
    expect(white && grey ? contrastRatio(grey, white) : 0).toBeCloseTo(2.85, 2);
    expect(parseColor("rgba(0, 0, 0, 0.5)")).toBeNull();
    expect(parseColor("var(--fg)")).toBeNull();
    const [tag] = tokenize(
      '<div onClick={() => go(a > b)} {...rest} aria-label="x" data-k={{a: 1}}>',
    );
    expect(tag.attrs.has("onclick")).toBe(true);
    expect(tag.spread).toBe(true);
    expect(tag.attrs.get("aria-label")?.value).toBe("x");
    const [ng] = tokenize('<img [alt]="caption" (click)="open()">');
    expect(ng.attrs.get("alt")?.dynamic).toBe(true);
    expect(ng.attrs.has("onclick")).toBe(true);
  });
});

describe("integration across CLI, MCP, gates, agents, and tasks", () => {
  test("CLI exposes frameworks, inspect suggestions, criteria, scans, and validated config", async () => {
    const root = fixture({ ...A11Y_FILES, ...PRIVACY_FILES });
    expect(
      (await main(["compliance", "frameworks", "-p", root])) as unknown[],
    ).toHaveLength(23);
    expect(
      (
        (await main(["compliance", "inspect", "hipaa", "-p", root])) as {
          controls: unknown[];
        }
      ).controls.length,
    ).toBeGreaterThan(5);
    await expect(
      main(["compliance", "inspect", "gdpx", "-p", root]),
    ).rejects.toThrow("Did you mean: gdpr");
    expect(
      (
        (await main([
          "accessibility",
          "criteria",
          "--standard",
          "wcag21",
          "-p",
          root,
        ])) as { criteria: unknown[] }
      ).criteria,
    ).toHaveLength(50);
    const scan = (await main([
      "compliance",
      "scan",
      "--framework",
      "gdpr",
      "-p",
      root,
    ])) as { controls: unknown[]; status: string };
    expect(scan.status).toBe("gap");
    expect(scan.controls.length).toBeGreaterThan(5);
    const human = formatHuman("compliance", "scan", scan);
    expect(human).toContain("not legal advice");
    expect(human).not.toMatch(/\bcompliant\b/i);
    writeFileSync(
      join(root, "backstage.yaml"),
      "version: 1\ncompliance:\n  frameworks: [gdpr, nope]\n  suppressions:\n    - rule: made-up-rule\n      reason: testing the validator\n      expires: 2999-01-01\n",
    );
    const validated = (await main(["config", "validate", "-p", root])) as {
      errors: string[];
    };
    expect(validated.errors).toEqual(
      expect.arrayContaining([
        "Unknown compliance framework: nope",
        "Unknown compliance suppression rule: made-up-rule",
      ]),
    );
    writeFileSync(
      join(root, "backstage.yaml"),
      "version: 1\ncompliance:\n  suppressions:\n    - rule: pii-in-logs\n      expires: 2999-01-01\n",
    );
    await expect(main(["compliance", "scan", "-p", root])).rejects.toThrow(
      "Invalid backstage.yaml",
    );
  });

  test("a clean project reports no automated findings without claiming a pass", async () => {
    const root = fixture({
      "index.html":
        '<!doctype html><html lang="en"><head><title>Hi</title></head><body><main><h1>Hello</h1></main></body></html>',
    });
    const scan = await main(["accessibility", "scan", "-p", root]);
    const human = formatHuman("accessibility", "scan", scan);
    expect(human).toContain("manual verification still required");
    expect(human).not.toMatch(/\bpass(?:ed|ing)?\b/i);
  });

  test("evidence pack feeds critical task approval and completion", async () => {
    const root = fixture({ ...A11Y_FILES, ...PRIVACY_FILES });
    const ev = (await main([
      "compliance",
      "evidence",
      "--framework",
      "gdpr,wcag22",
      "-p",
      root,
    ])) as {
      markdown: string;
      json: string;
      accessibility: { standard: string } | null;
    };
    expect(ev.markdown).toMatch(/^\.backstage\/compliance\/evidence-.+\.md$/);
    expect(ev.accessibility?.standard).toBe("wcag22");
    const md = readFileSync(join(root, ev.markdown), "utf8");
    for (const heading of [
      "## Findings",
      "## Control Matrix",
      "## Accessibility",
      "## Personal Data Inventory",
      "## Checks Run",
      "## Not Evaluated",
      "## Regimes Not Modelled",
      "## Review and Sign-off",
    ])
      expect(md).toContain(heading);
    expect(md).not.toMatch(/\bcompliant\b|\bcertified\b/i);
    for (const v of [SSN, PAN, EMAIL]) expect(md).not.toContain(v);
    expect(
      JSON.parse(readFileSync(join(root, ev.json), "utf8")).report.frameworks
        .selected,
    ).toEqual(["gdpr", "wcag22"]);
    const cfg = { ...defaults };
    const started = task(root, cfg, "start", {
      name: "privacy",
      scope: "Signup",
      criteria: "PII masked in logs",
    }) as { id: string };
    expect(() =>
      task(root, cfg, "complete", { id: started.id, evidence: ev.markdown }),
    ).toThrow("explicit approval");
    const status = task(root, cfg, "status", {
      id: started.id,
    }) as unknown as { reviewDigest: string };
    task(root, cfg, "approve", {
      id: started.id,
      approve: status.reviewDigest,
      interactive: true,
    });
    // Critical tasks complete only with a passing quality report recorded after approval.
    await Bun.sleep(5);
    expect(quality(root, cfg, "run")).toMatchObject({ status: "pass" });
    const done = task(root, cfg, "complete", {
      id: started.id,
      evidence: ev.markdown,
    }) as { stage: string; evidenceHashes: Record<string, string> };
    expect(done.stage).toBe("complete");
    expect(done.evidenceHashes[ev.markdown]).toHaveLength(64);
  });

  test("MCP compliance_scan serves frameworks and accessibility findings read-only", () => {
    const root = fixture(A11Y_FILES);
    const input = `${[
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "compliance_scan",
          arguments: { kind: "frameworks", max_tokens: 16000 },
        },
      },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "compliance_scan",
          arguments: {
            kind: "accessibility",
            standard: "wcag22",
            max_tokens: 16000,
          },
        },
      },
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "compliance_scan", arguments: { kind: "bogus" } },
      },
    ]
      .map((m) => JSON.stringify(m))
      .join("\n")}\n`;
    const proc = spawnSync(
      process.execPath,
      [join(kit, "src/agents/mcp.ts"), root],
      { input, encoding: "utf8", timeout: 20_000 },
    );
    expect(proc.status).toBe(0);
    const res = proc.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(JSON.parse(res[1].result.content[0].text)).toHaveLength(23);
    expect(res[1].result._meta.effect_class).toBe("read");
    const a11y = JSON.parse(res[2].result.content[0].text) as {
      findings: unknown[];
      standard: string;
    };
    expect(a11y.standard).toBe("wcag22");
    expect(a11y.findings.length).toBeGreaterThan(10);
    expect(res[3].error?.code).toBe(-32602);
  });

  test("opt-in quality gates, managed AGENTS.md scope line, and reviewer sub-agents", () => {
    const root = fixture({ ...A11Y_FILES, ...PRIVACY_FILES });
    const cfg: Config = {
      ...defaults,
      agents: ["codex"],
      compliance: { gate: true, frameworks: ["gdpr", "wcag22"] },
    };
    const report = quality(root, cfg, "run") as {
      gates: { id: string; status: string }[];
    };
    expect(report.gates.find((g) => g.id === "privacy")?.status).toBe("fail");
    expect(report.gates.find((g) => g.id === "accessibility")?.status).toBe(
      "fail",
    );
    const plain = quality(root, { ...defaults }, "run") as {
      gates: { id: string }[];
    };
    expect(
      plain.gates.some((g) => g.id === "privacy" || g.id === "accessibility"),
    ).toBe(false);
    const agents = desired(root, cfg)["AGENTS.md"]?.value ?? "";
    expect(agents).toContain(
      "Compliance scope (backstage.yaml): gdpr, wcag22.",
    );
    expect(
      desired(root, { ...defaults, agents: ["codex"] })["AGENTS.md"]?.value,
    ).not.toContain("Compliance scope");
    const claude = renderSubagentsForClient("claude").map((a) => a.path);
    expect(claude).toEqual(
      expect.arrayContaining([
        ".claude/agents/backstage-privacy-reviewer.md",
        ".claude/agents/backstage-accessibility-reviewer.md",
      ]),
    );
  });
});
