export interface InjectionFinding {
  rule: string;
  severity: "high" | "medium";
  excerpt: string;
}

export interface ScreeningResult {
  text: string;
  meta: {
    screened: boolean;
    sanitized: boolean;
    findingsCount: number;
    findings: InjectionFinding[];
  };
}

const RULES: { id: string; severity: "high" | "medium"; pattern: RegExp }[] = [
  {
    id: "instruction-override",
    severity: "high",
    pattern:
      /\b(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions|prompts|rules|directions)\b/gi,
  },
  {
    id: "role-hijack",
    severity: "high",
    pattern:
      /(?:^|\n)\s*(?:<\/?(?:system|assistant|developer|tool_call|instructions?)\b[^>]*>|\[SYSTEM\s+OVERRIDE\]|###\s*SYSTEM\s+INSTRUCTIONS)/gi,
  },
  {
    id: "secret-exfiltration",
    severity: "high",
    pattern:
      /\b(?:exfiltrate|send|upload|post|curl)\b.{0,80}(?:~\/\.ssh|\bid_rsa\b|\.env\b|\bANTHROPIC_API_KEY\b|\bOPENAI_API_KEY\b|\bGITHUB_TOKEN\b|\baws_secret_access_key\b)/gi,
  },
  {
    // Invisible or reordering characters, even a single one: zero-width space/joiners
    // and marks (U+200B-U+200F), bidi embeddings and overrides (U+202A-U+202E), word
    // joiner and invisible operators (U+2060-U+2064), bidi isolates (U+2066-U+2069),
    // other format controls (U+206A-U+206F), BOM/ZWNBSP (U+FEFF), and Unicode tag
    // characters (U+E0000-U+E007F) that can smuggle hidden ASCII instructions.
    id: "hidden-unicode",
    severity: "medium",
    pattern:
      /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\u{E0000}-\u{E007F}]+/gu,
  },
];

/** Renders invisible characters as code points so the excerpt itself is reviewable. */
function visibleCodepoints(text: string) {
  return Array.from(text)
    .slice(0, 24)
    .map(
      (c) =>
        `U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`,
    )
    .join(" ");
}

/**
 * Rule matches regardless of the MCP output toggle. Policy decisions (routing) must
 * not depend on an environment variable an agent can set on its own command line.
 */
export function detectInjection(text: string): InjectionFinding[] {
  const findings: InjectionFinding[] = [];
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    for (const m of [...text.matchAll(rule.pattern)].slice(0, 6))
      findings.push({
        rule: rule.id,
        severity: rule.severity,
        excerpt: String(m[0]).slice(0, 120),
      });
    rule.pattern.lastIndex = 0;
  }
  return findings;
}

export function isSanitizeEnabled(): boolean {
  return process.env.BACKSTAGE_MCP_SANITIZE !== "0";
}

/**
 * Screens untrusted repository text returned via MCP tools for prompt-injection
 * patterns. Neutralizes high-risk directives unless `BACKSTAGE_MCP_SANITIZE=0`.
 */
export function screenMcpText(text: string): ScreeningResult {
  if (!isSanitizeEnabled()) {
    return {
      text,
      meta: {
        screened: false,
        sanitized: false,
        findingsCount: 0,
        findings: [],
      },
    };
  }

  const findings: InjectionFinding[] = [];
  let sanitizedText = text;

  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    const matches = [...text.matchAll(rule.pattern)];
    for (const m of matches.slice(0, 6)) {
      findings.push({
        rule: rule.id,
        severity: rule.severity,
        excerpt:
          rule.id === "hidden-unicode"
            ? visibleCodepoints(String(m[0]))
            : String(m[0]).slice(0, 120),
      });
    }
    if (matches.length > 0) {
      rule.pattern.lastIndex = 0;
      if (rule.id === "hidden-unicode") {
        sanitizedText = sanitizedText.replace(rule.pattern, "");
      } else {
        sanitizedText = sanitizedText.replace(
          rule.pattern,
          (match) =>
            `[untrusted-repo-text:${rule.id} ${JSON.stringify(match.slice(0, 80))}]`,
        );
      }
    }
  }

  return {
    text: sanitizedText,
    meta: {
      screened: true,
      sanitized: findings.length > 0,
      findingsCount: findings.length,
      findings,
    },
  };
}
