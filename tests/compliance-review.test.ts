// backstage-compliance-ignore-file: synthetic fixtures for review regressions intentionally contain violations
// Regression tests for the compliance review findings. Credential-shaped samples are
// assembled at runtime from fragments and are only ever checked with booleans, so a
// failing assertion never prints them.
import { afterEach, describe, expect, test } from "bun:test";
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
import { accessibilityScan } from "../src/compliance/accessibility";
import {
  applySuppressions,
  COMPLIANCE_SUPPRESSION_POLICY,
  calendarDay,
  evidenceStatusFor,
  type Finding,
  ignoreReason,
  localToday,
  maskSensitive,
  PII_PATTERNS,
  type Suppression,
} from "../src/compliance/common";
import { assessLicense, classifyLicense } from "../src/compliance/licenses";
import { privacyScan } from "../src/compliance/privacy";
import { complianceEvidence, complianceScan } from "../src/compliance/report";
import { type Config, defaults, readProjectConfig } from "../src/core/config";
import { redact } from "../src/core/process";

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), "backstage-review-")));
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

const EMAIL = "person@corp-internal.org";
/** Synthetic credential material, never written literally in source. */
const fake = {
  password: ["Wq7", "zr", "x".repeat(10), "9"].join(""),
  stripe: ["sk", "_live_", "x".repeat(24)].join(""),
  slack: ["xo", "xb-", "1".repeat(12), "-", "a".repeat(16)].join(""),
};
const leaks = (text: string, secret: string) => text.includes(secret);
const isoIn = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localToday(d);
};
const timed = (fn: () => unknown) => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

describe("1. masking is linear and capped", () => {
  const pathological = [
    "a".repeat(500_000),
    "a.".repeat(250_000),
    `${"a".repeat(499_990)}@x`,
    "a@a".repeat(166_000),
    "1-".repeat(250_000),
    "+1 ".repeat(166_000),
    "(555) ".repeat(83_000),
    "ssn ".repeat(125_000),
    "AB12".repeat(125_000),
  ];

  test("maskSensitive handles 500 KB pathological lines in under 200 ms", () => {
    for (const input of pathological) {
      const ms = timed(() => maskSensitive(input));
      expect({ size: input.length, slow: ms > 200 }).toEqual({
        size: input.length,
        slow: false,
      });
      expect(maskSensitive(input).length).toBeLessThanOrEqual(160);
    }
  });

  test("every personal-data pattern is linear on 500 KB input even without the cap", () => {
    for (const [re] of PII_PATTERNS)
      for (const input of pathological) {
        const ms = timed(() => input.replace(re, ""));
        expect({ re: re.source, slow: ms > 200 }).toEqual({
          re: re.source,
          slow: false,
        });
      }
  });

  test("a truncated preview never ends in part of a secret", () => {
    const line = `${" ".repeat(1990)}token ${fake.stripe}${"z".repeat(100)}`;
    expect(leaks(maskSensitive(line), fake.stripe.slice(0, 12))).toBe(false);
  });

  test("privacy evidence lines are capped before masking", () => {
    const root = fixture({
      "package.json": `{"name":"app","dependencies":{"@hotjar/browser":"1.0.0"},"blob":"${"a".repeat(400_000)}"}`,
    });
    // Privacy scan only: it reads evidence lines back for tracker findings.
    let report: ReturnType<typeof privacyScan> | undefined;
    const ms = timed(() => {
      report = privacyScan(root, ["package.json"]);
    });
    expect(ms).toBeLessThan(1000);
    expect(
      report?.findings.some(
        (f) => f.rule === "tracker-without-consent-manager",
      ),
    ).toBe(true);
    for (const f of report?.findings ?? [])
      expect(f.preview.length).toBeLessThanOrEqual(160);
  });
});

describe("2. ignore markers", () => {
  test("the reason must be on the marker line, so the next code line is never the reason", () => {
    const text = `// backstage-compliance-ignore-file:\nconst contact = "${EMAIL}";\n`;
    expect(ignoreReason(text)).toBeNull();
    const root = fixture({ "src/contact.ts": text });
    const report = complianceScan(root, defaults);
    expect(report.ignoredFiles).toEqual([]);
    expect(report.findings.some((f) => f.rule === "pii-literal-email")).toBe(
      true,
    );
  });

  test("filler reasons are rejected", () => {
    for (const filler of [
      "........",
      "--------------",
      "x 1 2 3 4 5 6",
      "    ",
    ])
      expect(
        ignoreReason(`// backstage-compliance-ignore-file: ${filler}\n`),
      ).toBeNull();
    expect(
      ignoreReason(
        "<!-- backstage-compliance-ignore-file: generated fixture markup -->\n",
      ),
    ).toBe("generated fixture markup");
    expect(
      ignoreReason(
        "/* backstage-compliance-ignore-file: vendor catalog data */\r\nx",
      ),
    ).toBe("vendor catalog data");
  });

  test("reasons are masked in JSON and the evidence pack", () => {
    const root = fixture({
      "src/catalog.ts": `// backstage-compliance-ignore-file: catalog owned by ${EMAIL} team\nexport const x = 1;\n`,
    });
    const report = complianceScan(root, defaults);
    expect(report.ignoredFiles).toHaveLength(1);
    expect(JSON.stringify(report)).not.toContain(EMAIL);
    expect(report.ignoredFiles[0]?.reason).toContain("[EMAIL]");
    const ev = complianceEvidence(root, defaults);
    expect(readFileSync(join(root, ev.markdown), "utf8")).not.toContain(EMAIL);
  });
});

describe("3. secrets are masked through core redact", () => {
  test("maskSensitive applies the shared redact() formats", () => {
    const samples = [
      `DB_PASSWORD=${fake.password}`,
      `{"client_secret": "${fake.password}"}`,
      `curl https://api.corp-internal.org/v1?client_secret=${fake.password}`,
      `Authorization: Basic ${Buffer.from(`u:${fake.password}`).toString("base64")}`,
      `const k = "${fake.stripe}"`,
      `slack ${fake.slack}`,
      `curl -u admin:${fake.password} https://corp-internal.org`,
    ];
    for (const s of samples) {
      const masked = maskSensitive(s);
      expect(leaks(masked, fake.password)).toBe(false);
      expect(leaks(masked, fake.stripe)).toBe(false);
      expect(leaks(masked, fake.slack)).toBe(false);
      // Anything core redact() hides stays hidden after PII masking.
      expect(masked.includes("[REDACTED") || redact(s) === s).toBe(true);
    }
  });
});

describe("4. every preview is masked", () => {
  test("license previews mask git+https credentials", () => {
    const url = `git+https://deploy:${fake.password}@git.corp-internal.org/lib.git`;
    const root = fixture({
      "package.json": JSON.stringify(
        { name: "app", dependencies: { "private-lib": url } },
        null,
        2,
      ),
      "node_modules/private-lib/package.json": JSON.stringify({
        name: "private-lib",
        license: "AGPL-3.0+",
      }),
    });
    const report = complianceScan(root, defaults);
    const finding = report.findings.find(
      (f) => f.rule === "license-strong-copyleft",
    );
    expect(finding?.path).toBe("package.json");
    expect(finding?.severity).toBe("high");
    expect(leaks(JSON.stringify(report), fake.password)).toBe(false);
  });

  test("secret-scan previews are masked again for personal data", () => {
    const root = fixture({
      "src/billing.ts": `export const key = "${fake.stripe}"; // owner ${EMAIL}\n`,
    });
    const report = complianceScan(root, defaults);
    const secret = report.findings.find((f) => f.rule === "secrets-detected");
    expect(secret).toBeDefined();
    const serialized = JSON.stringify(report);
    expect(leaks(serialized, fake.stripe)).toBe(false);
    expect(serialized).not.toContain(EMAIL);
  });
});

describe("5. phone and SSN formats", () => {
  test("US and international phone formats are masked", () => {
    for (const phone of [
      "555-010-0100",
      "(555) 010-0199",
      "555.010.0100",
      "+1 555 010 0100",
      "+44 20 7946 0958",
      "0044 20 7946 0958",
    ]) {
      const masked = maskSensitive(`call ${phone} today`);
      expect({ phone, masked }).toEqual({
        phone,
        masked: "call [PHONE] today",
      });
    }
  });

  test("SSNs: dashed or spaced always, bare nine digits only after an SSN keyword", () => {
    expect(maskSensitive("id 512-34-6789")).toBe("id [SSN]");
    expect(maskSensitive("id 512 34 6789")).toBe("id [SSN]");
    expect(maskSensitive("ssn: 512346789")).toBe("ssn: [SSN]");
    expect(maskSensitive("Social Security Number = 512346789")).toBe(
      "Social Security Number = [SSN]",
    );
    expect(maskSensitive("order 512346789 shipped")).toBe(
      "order 512346789 shipped",
    );
  });
});

describe("6. no pass status", () => {
  test("compliance and accessibility statuses use the evidence vocabulary", () => {
    const clean = fixture({ "README.md": "# App\n" });
    const cleanScan = complianceScan(clean, defaults);
    expect(cleanScan.status).toBe("no-automated-findings");
    const gap = fixture({
      "src/log.ts": "export function f(user) { console.log(user.email); }\n",
    });
    expect(complianceScan(gap, defaults).status).toBe("gap");
    const below = fixture({
      "src/db.ts": "export const users = [{ deleted_at: null }];\n",
      "src/c.ts": `export const c = "${EMAIL}";\n`,
    });
    expect(complianceScan(below, defaults).status).toBe("needs-evidence");
    const advisoryOnly = fixture({
      "page.html":
        '<html lang="en"><head><title>t</title></head><body><input type="email" name="email" aria-label="Email"></body></html>',
    });
    const a11y = accessibilityScan(advisoryOnly, defaults);
    expect(a11y.findings.length).toBeGreaterThan(0);
    expect(a11y.status).toBe("needs-evidence");
    expect(evidenceStatusFor([], "high")).toBe("no-automated-findings");
    for (const r of [cleanScan, a11y])
      expect(JSON.stringify(r)).not.toMatch(/"status":"pass"/);
    const ev = complianceEvidence(clean, defaults);
    expect(ev.status).toBe("no-automated-findings");
  });
});

describe("7. suppressions", () => {
  const finding = { rule: "pii-in-logs", path: "src/a.ts" } as Finding;
  const base: Suppression = {
    rule: "pii-in-logs",
    reason: "Logger replaced next sprint",
    expires: isoIn(30),
  };
  const apply = (s: Suppression, today?: string) =>
    applySuppressions(
      [finding],
      [s],
      today ?? localToday(),
      COMPLIANCE_SUPPRESSION_POLICY,
    );

  test("impossible dates, distant expiries, and filler reasons never apply", () => {
    expect(calendarDay("2026-19-99")).toBeNull();
    expect(calendarDay("2027-02-29")).toBeNull();
    expect(calendarDay("2028-02-29")).not.toBeNull();
    for (const bad of [
      { ...base, expires: "2026-19-99" },
      { ...base, expires: isoIn(400) },
      { ...base, reason: "        " },
      { ...base, reason: "........" },
    ]) {
      const r = apply(bad);
      expect(r.kept).toHaveLength(1);
      expect(r.invalid).toHaveLength(1);
      expect(r.invalid[0]?.problems.length).toBeGreaterThan(0);
    }
    expect(apply(base).kept).toHaveLength(0);
  });

  test("expiry dates apply through the end of that local day", () => {
    const s = { ...base, expires: "2027-03-01" };
    expect(apply(s, "2027-03-01").kept).toHaveLength(0);
    expect(apply(s, "2027-03-02").kept).toHaveLength(1);
    expect(apply(s, "2027-03-02").expired).toHaveLength(1);
    expect(localToday(new Date(2027, 2, 1, 23, 59))).toBe("2027-03-01");
    expect(localToday(new Date(2027, 2, 2, 0, 1))).toBe("2027-03-02");
  });

  test("the schema rejects impossible dates and filler reasons", () => {
    for (const entry of [
      "    - rule: pii-in-logs\n      reason: Logger replaced next sprint\n      expires: '2026-19-99'\n",
      "    - rule: pii-in-logs\n      reason: '........'\n      expires: '2027-01-01'\n",
    ]) {
      const root = fixture({
        "backstage.yaml": `version: 1\ncompliance:\n  suppressions:\n${entry}`,
      });
      expect(() => readProjectConfig(root)).toThrow("Invalid backstage.yaml");
    }
  });

  test("every active suppression is listed in reports and the evidence pack", () => {
    const root = fixture({
      "src/log.ts": "export function f(user) { console.log(user.email); }\n",
      "page.html":
        '<html lang="en"><head><title>t</title></head><body><img src="a.png"></body></html>',
    });
    const cfg: Config = {
      ...defaults,
      compliance: {
        frameworks: ["gdpr", "wcag22"],
        suppressions: [
          { ...base, path: "src/**", owner: "data-platform" },
          {
            rule: "img-alt-missing",
            path: "page.html",
            reason: "Marketing page replaced in Q1",
            owner: "web-team",
            expires: isoIn(60),
          },
          {
            rule: "cleartext-http-endpoint",
            reason: "Partner endpoint pending TLS",
            expires: "2026-19-99",
          },
        ],
      },
    };
    const report = complianceScan(root, cfg);
    expect(report.activeSuppressions).toContainEqual({
      rule: "pii-in-logs",
      path: "src/**",
      reason: "Logger replaced next sprint",
      owner: "data-platform",
      expires: base.expires,
      matched: 1,
    });
    expect(report.invalidSuppressions.map((s) => s.rule)).toEqual([
      "cleartext-http-endpoint",
    ]);
    const a11y = accessibilityScan(root, cfg);
    expect(
      a11y.activeSuppressions.find((s) => s.rule === "img-alt-missing")
        ?.matched,
    ).toBe(1);
    const ev = complianceEvidence(root, cfg);
    const md = readFileSync(join(root, ev.markdown), "utf8");
    expect(md).toContain("## Suppressions");
    expect(md).toContain("Logger replaced next sprint");
    expect(md).toContain("data-platform");
    expect(md).toContain("Marketing page replaced in Q1");
    expect(md).toContain("web-team");
    expect(md).toContain("Invalid (never applied)");
  });
});

describe("8. references follow framework scope", () => {
  test("no frameworks means no framework references", () => {
    const root = fixture({
      "src/log.ts": "export function f(user) { console.log(user.email); }\n",
    });
    const unscoped = complianceScan(root, defaults);
    expect(unscoped.findings.length).toBeGreaterThan(0);
    for (const f of unscoped.findings) expect(f.references).toEqual([]);
    const scoped = complianceScan(root, defaults, { frameworks: ["ccpa"] });
    const refs = scoped.findings.flatMap((f) => f.references);
    expect(refs.some((r) => /GDPR/.test(r))).toBe(false);
  });
});

describe("9-10. accessibility mapping", () => {
  const page = (inputs: string) =>
    `<html lang="en"><head><title>t</title></head><body>${inputs}</body></html>`;

  test("paste blocking maps to 3.3.8 only on authentication fields", () => {
    const root = fixture({
      "page.html": page(
        [
          '<input type="password" aria-label="Password" onpaste="return false">',
          '<input type="text" name="otp_code" aria-label="Code" onpaste="event.preventDefault()">',
          '<input type="text" autocomplete="username" aria-label="User" onpaste="return false">',
          '<input type="text" name="nickname" aria-label="Nickname" onpaste="return false">',
        ].join("\n"),
      ),
    });
    const report = accessibilityScan(root, defaults);
    const auth = report.findings.filter((f) => f.rule === "paste-blocked");
    expect(auth).toHaveLength(3);
    for (const f of auth) {
      expect(f.sc).toEqual(["3.3.8"]);
      expect(f.basis).toBe("failure");
    }
    const other = report.findings.filter(
      (f) => f.rule === "paste-blocked-field",
    );
    expect(other).toHaveLength(1);
    expect(other[0]?.basis).toBe("advisory");
    expect(other[0]?.sc).toEqual([]);
    expect(other[0]?.line).toBe(4);
  });

  test("advisory findings never mark a criterion as having findings", () => {
    const root = fixture({
      "page.html": page(
        '<input type="email" name="email" aria-label="Email">\n<input type="text" name="nickname" aria-label="Nickname" onpaste="return false">',
      ),
    });
    const report = accessibilityScan(root, defaults);
    expect(report.findings.some((f) => f.rule === "autocomplete-missing")).toBe(
      true,
    );
    const row = report.coverage.rows.find((r) => r.sc === "1.3.5");
    expect(row?.result).toBe("no-automated-findings");
    expect(row?.findings).toBe(0);
    expect(report.coverage.rows.find((r) => r.sc === "3.3.8")?.result).toBe(
      "no-automated-findings",
    );
  });
});

describe("11. SPDX license expressions", () => {
  test("GNU suffixes and deprecated exception ids classify", () => {
    expect(classifyLicense("AGPL-3.0+")).toBe("strong-copyleft");
    expect(classifyLicense("AGPL-3.0-or-later")).toBe("strong-copyleft");
    expect(classifyLicense("GPL-1.0-or-later")).toBe("strong-copyleft");
    expect(classifyLicense("GPL-1.0+")).toBe("strong-copyleft");
    expect(classifyLicense("LGPL-3.0+")).toBe("weak-copyleft");
    expect(classifyLicense("LGPL-2.0-only")).toBe("weak-copyleft");
    expect(classifyLicense("GPL-2.0-with-classpath-exception")).toBe(
      "weak-copyleft",
    );
    expect(classifyLicense("GPL-2.0-only WITH Classpath-exception-2.0")).toBe(
      "weak-copyleft",
    );
    expect(classifyLicense("GPL-3.0-with-GCC-exception")).toBe(
      "strong-copyleft",
    );
    expect(classifyLicense("(MIT")).toBe("unknown");
  });

  test("OR takes the least restrictive option and AND the most restrictive, including network copyleft", () => {
    expect(assessLicense("GPL-3.0 OR AGPL-3.0")).toEqual({
      class: "strong-copyleft",
      network: false,
    });
    expect(assessLicense("MIT AND AGPL-3.0-only")).toEqual({
      class: "strong-copyleft",
      network: true,
    });
    expect(assessLicense("(MIT OR AGPL-3.0) AND GPL-2.0-only")).toEqual({
      class: "strong-copyleft",
      network: false,
    });
    expect(assessLicense("MIT OR SSPL-1.0").class).toBe("permissive");
  });

  test("severity follows the chosen option, not the whole expression", () => {
    const root = fixture({
      "package.json": JSON.stringify({
        name: "app",
        dependencies: { dual: "1.0.0", network: "1.0.0" },
      }),
      "node_modules/dual/package.json": JSON.stringify({
        name: "dual",
        license: "GPL-3.0 OR AGPL-3.0",
      }),
      "node_modules/network/package.json": JSON.stringify({
        name: "network",
        license: "MIT AND AGPL-3.0-only",
      }),
    });
    const report = complianceScan(root, defaults);
    const sev = (name: string) =>
      report.findings.find((f) => f.message.startsWith(`${name} `))?.severity;
    expect(sev("dual")).toBe("medium");
    expect(sev("network")).toBe("high");
  });
});

describe("12. email detection", () => {
  test("mailto: addresses and real mail providers are detected; URL userinfo is not", () => {
    const root = fixture({
      "src/contact.ts": `export const href = "mailto:${EMAIL}";\n`,
      "src/provider.ts": 'export const owner = "jordan.lee@mail.com";\n',
      "src/alt.ts": 'export const owner = "sam.kim@email.com";\n',
      "src/db.ts": `export const db = "https://svc:${fake.password}@db.corp-internal.org/x";\n`,
    });
    const report = complianceScan(root, defaults);
    const paths = report.findings
      .filter((f) => f.rule === "pii-literal-email")
      .map((f) => f.path)
      .sort();
    expect(paths).toEqual(["src/alt.ts", "src/contact.ts", "src/provider.ts"]);
    expect(leaks(JSON.stringify(report), fake.password)).toBe(false);
  });
});
