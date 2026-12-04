import { lstatSync, readFileSync } from "node:fs";
import ignore from "ignore";
import type { Config } from "../core/config";
import { files } from "../core/files";
import { scoped } from "../core/io";
import { redact, run } from "../core/process";

export type SecretFinding = {
  path: string;
  line: number;
  rule: string;
  preview: string;
};

type Rule = { id: string; pattern: RegExp };

const rules: Rule[] = [
  { id: "private-key", pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { id: "aws-access-key", pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { id: "github-token", pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { id: "github-pat", pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/ },
  { id: "slack-token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: "stripe-live-key", pattern: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { id: "openai-key", pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/ },
  { id: "anthropic-key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  {
    id: "url-credentials",
    // Bounded quantifiers keep this linear on long single-line files (minified JSON).
    pattern:
      /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^/\s:@]{1,256}:[^/\s@]{4,256}@[^\s/]{1,256}/i,
  },
];

/**
 * File names that hold credentials by convention. Committing or tracking one is a
 * finding on its own, whatever the content. Templates (`.env.example`) are exempt.
 * Certificates (`*.pem`, `*.crt`) are judged by content (private-key rule) because
 * public certificate bundles are commonly committed.
 */
const secretName =
  /^(?:\.env(?:\.(?!(?:example|sample|template|dist|defaults?)$)[^/]+)?|\.git-credentials|\.netrc|\.vault-token|\.pypirc|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.json)?|service-account[^/]*\.json|[^/]+\.(?:key|p12|pfx|jks|kdbx|keystore|tfstate))$/i;

function safePreview(line: string, pattern: RegExp) {
  const masked = redact(line).replace(pattern, "[REDACTED_MATCH]");
  return redact(masked.trim().slice(0, 140));
}

/** Tracked paths (including tracked files that are also gitignored), verbatim via -z. */
function trackedFiles(root: string): string[] {
  const r = run(
    "git",
    ["-c", "core.quotepath=off", "ls-files", "-z", "--cached"],
    root,
    15000,
  );
  if (r.status !== "pass") return [];
  return r.out.split("\0").filter(Boolean);
}

export function securityScan(
  root: string,
  cfg: Config,
  options: { workspace?: string; limit?: number } = {},
) {
  const ws = options.workspace?.replace(/\/+$/, "");
  if (ws && ws !== ".") scoped(root, ws);
  const limit = options.limit ?? 200;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10000)
    throw Error("Supply a security scan limit between 1 and 10000");
  const inScope = (p: string) =>
    !ws || ws === "." || p === ws || p.startsWith(`${ws}/`);
  const excluded = ignore().add(cfg.exclude);
  // Discovery that keeps credential-named files, plus everything Git tracks: a
  // tracked secret is exposed even when a later .gitignore rule hides it.
  const discovered = files(root, cfg.exclude, 20000, {
    includeSecretFiles: true,
  });
  const tracked = trackedFiles(root).filter((p) => {
    if (excluded.ignores(p)) return false;
    try {
      return lstatSync(scoped(root, p), { throwIfNoEntry: false })?.isFile();
    } catch {
      return false;
    }
  });
  const all = [...new Set([...discovered, ...tracked])]
    .filter(inScope)
    .sort((a, b) => a.localeCompare(b));
  const findings: SecretFinding[] = [];
  let scannedFiles = 0;

  for (const rel of all) {
    if (findings.length >= limit) break;
    const name = rel.split("/").pop() ?? rel;
    if (secretName.test(name))
      findings.push({
        path: rel,
        line: 0,
        rule: "secret-filename",
        preview: `${name}: credential file name is tracked or not ignored; remove it from the repository and rotate any secrets it held`,
      });
    if (findings.length >= limit) break;
    let buf: Buffer;
    try {
      const abs = scoped(root, rel);
      if (lstatSync(abs).size > 2_000_000) continue;
      buf = readFileSync(abs);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue;
    scannedFiles++;
    const lines = buf.toString("utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of rules) {
        if (rule.pattern.test(line)) {
          findings.push({
            path: rel,
            line: i + 1,
            rule: rule.id,
            preview: safePreview(line, rule.pattern),
          });
          if (findings.length >= limit) break;
        }
      }
      if (findings.length >= limit) break;
    }
  }

  return {
    status: findings.length === 0 ? "pass" : "fail",
    scope: ws ?? ".",
    scannedFiles,
    findingCount: findings.length,
    truncated: findings.length >= limit,
    findings,
  };
}
