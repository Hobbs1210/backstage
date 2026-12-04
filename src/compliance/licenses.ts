import { existsSync, readFileSync } from "node:fs";
import { basename, posix } from "node:path";
import { scoped } from "../core/io";
import {
  type Finding,
  fingerprint,
  isTestPath,
  maskSensitive,
  readText,
} from "./common";

export type LicenseClass =
  | "permissive"
  | "weak-copyleft"
  | "strong-copyleft"
  | "source-available"
  | "unknown";

const PERMISSIVE =
  /^(?:MIT|MIT-0|ISC|BSD-[234]-Clause(?:-\w+)?|0BSD|Apache-2\.0|Apache-1\.1|Unlicense|CC0-1\.0|Zlib|BlueOak-1\.0\.0|Python-2\.0(?:\.1)?|PSF-2\.0|BSL-1\.0|CC-BY-[34]\.0|WTFPL|X11|Artistic-2\.0|PostgreSQL|NCSA|UPL-1\.0|MS-PL|Unicode-(?:DFS-2016|3\.0)|W3C|AFL-[23]\.\d|OFL-1\.1)$/i;
// GNU families accept the `+` suffix and the -only / -or-later forms for every version.
const GNU_SUFFIX = "(?:-only|-or-later|\\+)?";
const WEAK = new RegExp(
  `^(?:LGPL-(?:2\\.0|2\\.1|3\\.0)${GNU_SUFFIX}|MPL-[12]\\.\\d|EPL-[12]\\.0|CDDL-1\\.[01]|CPL-1\\.0|MS-RL|CC-BY-SA-[34]\\.0)$`,
  "i",
);
const STRONG = new RegExp(
  `^(?:GPL-(?:1\\.0|2\\.0|3\\.0)${GNU_SUFFIX}|AGPL-(?:1\\.0|3\\.0)${GNU_SUFFIX}|EUPL-1\\.[12]|OSL-3\\.0|RPL-1\\.5)$`,
  "i",
);
/** Deprecated SPDX ids that fold an exception into the identifier (GPL-2.0-with-classpath-exception). */
const DEPRECATED_EXCEPTION = /^(GPL-[23]\.0)(\+)?-with-([\w-]+?)-exception$/i;
/** Network copyleft and SSPL: highest severity because hosting alone can trigger obligations. */
const NETWORK = /^(?:AGPL-|SSPL-|LicenseRef-.*SSPL)/i;
const SOURCE_AVAILABLE =
  /^(?:BUSL-1\.1|SSPL-1\.0|Elastic-2\.0|PolyForm-[\w-]+|CC-BY-NC(?:-\w+)*-[34]\.0|Commons-Clause|LicenseRef-.*(?:BUSL|SSPL|Elastic|Commons|NonCommercial).*|RSAL.*|Confluent.*)$/i;
const RANK: LicenseClass[] = [
  "permissive",
  "weak-copyleft",
  "unknown",
  "source-available",
  "strong-copyleft",
];

/** A classified license term: its class and whether it is network copyleft (AGPL) or SSPL. */
export interface LicenseAssessment {
  class: LicenseClass;
  network: boolean;
}

function classifyId(id: string, exception?: string): LicenseAssessment {
  let clean = id.trim();
  const deprecated = DEPRECATED_EXCEPTION.exec(clean);
  if (deprecated) {
    clean = `${deprecated[1]}${deprecated[2] ? "-or-later" : "-only"}`;
    exception ??= deprecated[3];
  }
  const network = NETWORK.test(clean);
  if (PERMISSIVE.test(clean)) return { class: "permissive", network };
  if (WEAK.test(clean)) return { class: "weak-copyleft", network };
  if (STRONG.test(clean))
    // The Classpath exception permits linking without extending the GPL to the linking code.
    return {
      class:
        exception && /^classpath/i.test(exception)
          ? "weak-copyleft"
          : "strong-copyleft",
      network,
    };
  if (SOURCE_AVAILABLE.test(clean))
    return { class: "source-available", network };
  return { class: "unknown", network };
}

/** Order used to pick options: restrictiveness first, then network copyleft. */
const weight = (a: LicenseAssessment) =>
  RANK.indexOf(a.class) * 2 + (a.network ? 1 : 0);

/**
 * Assesses an SPDX expression. WITH binds tightest, then AND, then OR, and
 * parentheses group. For OR the licensee may choose, so the least restrictive
 * option counts; for AND every term applies, so the most restrictive counts.
 */
export function assessLicense(
  expr: string | undefined | null,
): LicenseAssessment {
  const unknown: LicenseAssessment = { class: "unknown", network: false };
  if (
    !expr ||
    /^(?:UNLICENSED|NONE|NOASSERTION|SEE LICENSE IN .*)$/i.test(expr.trim())
  )
    return unknown;
  const tokens = expr.match(/\(|\)|[^\s()]+/g) ?? [];
  let pos = 0;
  let malformed = false;
  const pick = (list: LicenseAssessment[], restrictive: boolean) =>
    [...list].sort((a, b) =>
      restrictive ? weight(b) - weight(a) : weight(a) - weight(b),
    )[0] ?? unknown;
  const primary = (): LicenseAssessment => {
    const tok = tokens[pos++];
    if (tok === undefined || tok === ")") {
      malformed = true;
      return unknown;
    }
    if (tok === "(") {
      const inner = disjunction();
      if (tokens[pos] === ")") pos++;
      else malformed = true;
      return inner;
    }
    let exception: string | undefined;
    if (tokens[pos]?.toUpperCase() === "WITH") {
      exception = tokens[pos + 1];
      pos += 2;
    }
    return classifyId(tok, exception);
  };
  const conjunction = (): LicenseAssessment => {
    const parts = [primary()];
    while (tokens[pos]?.toUpperCase() === "AND") {
      pos++;
      parts.push(primary());
    }
    return pick(parts, true);
  };
  const disjunction = (): LicenseAssessment => {
    const options = [conjunction()];
    while (tokens[pos]?.toUpperCase() === "OR") {
      pos++;
      options.push(conjunction());
    }
    return pick(options, false);
  };
  const result = disjunction();
  return malformed || pos < tokens.length ? unknown : result;
}

/** Classifies an SPDX expression: OR takes the most permissive option, AND the most restrictive. */
export function classifyLicense(expr: string | undefined | null): LicenseClass {
  return assessLicense(expr).class;
}

function readLicenseField(pkg: Record<string, unknown>) {
  const raw = pkg.license ?? pkg.licenses;
  if (typeof raw === "string") return raw;
  if (
    raw &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    typeof (raw as { type?: unknown }).type === "string"
  )
    return (raw as { type: string }).type;
  if (Array.isArray(raw))
    return raw
      .map((l) => (typeof l === "string" ? l : (l as { type?: string })?.type))
      .filter(Boolean)
      .join(" OR ");
  return undefined;
}

function resolveInstalled(root: string, dir: string, name: string) {
  const candidates = [dir === "." ? "" : dir, ""].map(
    (d) => `${d ? `${d}/` : ""}node_modules/${name}/package.json`,
  );
  for (const rel of [...new Set(candidates)]) {
    try {
      const abs = scoped(root, rel);
      if (!existsSync(abs)) continue;
      return JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>;
    } catch {
      // Symlinked stores (pnpm) or unreadable manifests are reported as unresolved.
    }
  }
  return null;
}

const OTHER_ECOSYSTEMS: [RegExp, string][] = [
  [
    /(?:^|\/)(?:requirements[^/]*\.txt|pyproject\.toml|Pipfile)$/,
    "Python (use pip-licenses or ScanCode against the locked environment)",
  ],
  [/(?:^|\/)go\.mod$/, "Go (use go-licenses)"],
  [/(?:^|\/)Cargo\.toml$/, "Rust (use cargo-deny or cargo-about)"],
  [
    /(?:^|\/)(?:pom\.xml|build\.gradle(?:\.kts)?)$/,
    "JVM (use the license-maven-plugin or Gradle license report)",
  ],
  [/\.csproj$/, ".NET (use dotnet-project-licenses or nuget-license)"],
  [/(?:^|\/)Gemfile$/, "Ruby (use license_finder)"],
  [/(?:^|\/)composer\.json$/, "PHP (use composer licenses)"],
  [
    /(?:^|\/)(?:Podfile|Package\.swift)$/,
    "Swift/CocoaPods (review pod and package licenses)",
  ],
  [
    /(?:^|\/)pubspec\.yaml$/,
    "Dart/Flutter (use flutter pub deps with a license tool)",
  ],
];

export interface LicenseReport {
  projectLicense: string | null;
  packages: {
    name: string;
    license: string;
    class: LicenseClass;
    manifest: string;
    line: number;
  }[];
  counts: Record<LicenseClass, number>;
  unresolved: number;
  findings: Finding[];
  notEvaluated: string[];
}

export function licenseScan(root: string, files: string[]): LicenseReport {
  const packages: LicenseReport["packages"] = [];
  const findings: Finding[] = [];
  const notEvaluated = new Set<string>();
  let unresolved = 0;
  let projectLicense: string | null = null;
  for (const path of files) {
    for (const [re, label] of OTHER_ECOSYSTEMS)
      if (re.test(path)) notEvaluated.add(`License metadata for ${label}.`);
    if (basename(path) !== "package.json" || isTestPath(path)) continue;
    const text = readText(root, path);
    if (text === null) continue;
    let pkg: Record<string, unknown>;
    try {
      pkg = JSON.parse(text);
    } catch {
      continue;
    }
    if (path === "package.json") projectLicense = readLicenseField(pkg) ?? null;
    const lines = text.split("\n");
    const dir = posix.dirname(path);
    for (const key of [
      "dependencies",
      "optionalDependencies",
      "peerDependencies",
    ]) {
      const deps = pkg[key];
      if (!deps || typeof deps !== "object") continue;
      for (const [name, spec] of Object.entries(
        deps as Record<string, string>,
      )) {
        if (
          typeof spec === "string" &&
          /^(?:workspace:|file:|link:|portal:)/.test(spec)
        )
          continue;
        const installed = resolveInstalled(root, dir, name);
        if (!installed) {
          unresolved++;
          continue;
        }
        const declared = readLicenseField(installed) ?? "UNKNOWN";
        const assessed = assessLicense(declared);
        // Manifest text is echoed only after masking (license fields can hold URLs).
        const license = maskSensitive(declared);
        const cls = assessed.class;
        const line = Math.max(
          1,
          lines.findIndex((l) => l.includes(`"${name}"`)) + 1,
        );
        packages.push({ name, license, class: cls, manifest: path, line });
        const rule =
          cls === "strong-copyleft"
            ? "license-strong-copyleft"
            : cls === "source-available"
              ? "license-source-available"
              : cls === "unknown"
                ? "license-unknown"
                : null;
        if (!rule) continue;
        const raw = lines[line - 1] ?? "";
        findings.push({
          id: fingerprint(rule, path, `${name}@${license}`),
          rule,
          severity:
            rule === "license-unknown"
              ? "low"
              : assessed.network
                ? "high"
                : "medium",
          confidence: "medium",
          path,
          line,
          message: `${name} is licensed ${license} (${cls})`,
          preview: maskSensitive(raw),
          remediation:
            rule === "license-unknown"
              ? "Confirm the license from the package's files or upstream; treat missing licenses as all rights reserved until resolved."
              : rule === "license-source-available"
                ? "Confirm the license permits your intended use (production, hosting, competing services) or replace the dependency."
                : "Review copyleft obligations against how you distribute or host the software; record the decision.",
          references: [],
        });
      }
    }
  }
  if (unresolved)
    notEvaluated.add(
      `${unresolved} npm dependencies are not installed locally (or use symlinked stores); install them or use a lockfile-aware license scanner.`,
    );
  notEvaluated.add(
    "Transitive dependencies and file-level license texts (use ScanCode, ORT, or an SBOM generator for full coverage).",
  );
  const counts: Record<LicenseClass, number> = {
    permissive: 0,
    "weak-copyleft": 0,
    "strong-copyleft": 0,
    "source-available": 0,
    unknown: 0,
  };
  for (const p of packages) counts[p.class]++;
  return {
    projectLicense,
    packages,
    counts,
    unresolved,
    findings,
    notEvaluated: [...notEvaluated],
  };
}
