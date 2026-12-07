// backstage-compliance-ignore-file: rule catalog with vendor hosts, detection regexes, and sample markup
import type { Config } from "../core/config";
import {
  applySuppressions,
  COLLECTION_CAP,
  COMPLIANCE_SUPPRESSION_POLICY,
  type Confidence,
  checkLimit,
  countBySeverity,
  DISCLAIMER,
  type EvidenceStatus,
  evidenceStatusFor,
  type Finding,
  fingerprint,
  fingerprinter,
  type InvalidSuppression,
  ignoreReason,
  inChanged,
  isTestPath,
  lineLocator,
  maskSensitive,
  rank,
  readText,
  type ScanOptions,
  type Severity,
  type SuppressionEntry,
  scopeFiles,
} from "./common";
import {
  ARIA_ABSTRACT_ROLES,
  ARIA_ATTRIBUTES,
  ARIA_ROLES,
  BASELINES,
  criteriaFor,
  criterion,
  type WcagBaseline,
  wcagReference,
} from "./wcag";

/** `failure`: the pattern normally fails the cited criterion. `advisory`: best practice or a heuristic needing review. */
export type Basis = "failure" | "advisory";

export interface AccessibilityRule {
  id: string;
  sc: string[];
  severity: Severity;
  confidence: Confidence;
  basis: Basis;
  summary: string;
  remediation: string;
}

export const A11Y_RULES: AccessibilityRule[] = [
  {
    id: "img-alt-missing",
    sc: ["1.1.1"],
    severity: "high",
    confidence: "high",
    basis: "failure",
    summary: "Image has no alt attribute",
    remediation:
      'Add alt text describing the image\'s purpose, or alt="" when it is purely decorative.',
  },
  {
    id: "svg-img-name-missing",
    sc: ["1.1.1"],
    severity: "high",
    confidence: "medium",
    basis: "failure",
    summary: "SVG with role=img has no accessible name",
    remediation:
      'Add aria-label, aria-labelledby, or a <title> child; hide decorative SVGs with aria-hidden="true".',
  },
  {
    id: "control-label-missing",
    sc: ["1.3.1", "3.3.2", "4.1.2"],
    severity: "high",
    confidence: "medium",
    basis: "failure",
    summary: "Form control has no programmatic label",
    remediation:
      "Associate a visible <label for> (or wrap the control), or use aria-labelledby; placeholder text is not a label.",
  },
  {
    id: "button-name-missing",
    sc: ["4.1.2"],
    severity: "high",
    confidence: "medium",
    basis: "failure",
    summary: "Button has no accessible name",
    remediation:
      "Give the button visible text, or aria-label/aria-labelledby when it is icon-only.",
  },
  {
    id: "link-name-missing",
    sc: ["2.4.4", "4.1.2"],
    severity: "high",
    confidence: "medium",
    basis: "failure",
    summary: "Link has no accessible name",
    remediation:
      "Give the link descriptive text, or an accessible name on its icon or image.",
  },
  {
    id: "link-text-generic",
    sc: ["2.4.4"],
    severity: "low",
    confidence: "low",
    basis: "advisory",
    summary: "Link text is generic",
    remediation:
      "Prefer link text that describes the destination; generic text passes only when programmatic context makes the purpose clear.",
  },
  {
    id: "html-lang-missing",
    sc: ["3.1.1"],
    severity: "medium",
    confidence: "high",
    basis: "failure",
    summary: "Document root has no lang attribute",
    remediation: 'Declare the page language, for example <html lang="en">.',
  },
  {
    id: "page-title-missing",
    sc: ["2.4.2"],
    severity: "medium",
    confidence: "high",
    basis: "failure",
    summary: "HTML document has no <title>",
    remediation:
      "Add a descriptive, unique <title> and update it on client-side route changes.",
  },
  {
    id: "click-handler-non-interactive",
    sc: ["2.1.1", "4.1.2"],
    severity: "high",
    confidence: "medium",
    basis: "failure",
    summary:
      "Click handler on a non-interactive element without keyboard support",
    remediation:
      'Use a native <button> or <a href>; otherwise add an interactive role, tabindex="0", and Enter/Space key handling.',
  },
  {
    id: "tabindex-positive",
    sc: ["2.4.3"],
    severity: "medium",
    confidence: "high",
    basis: "failure",
    summary: "Positive tabindex overrides the natural focus order",
    remediation:
      'Use tabindex="0" or -1 and arrange DOM order to match the visual order.',
  },
  {
    id: "aria-hidden-focusable",
    sc: ["4.1.2"],
    severity: "high",
    confidence: "high",
    basis: "failure",
    summary: "aria-hidden content is keyboard focusable",
    remediation:
      'Remove aria-hidden, or make the element and its descendants unfocusable (inert or tabindex="-1").',
  },
  {
    id: "aria-role-invalid",
    sc: ["4.1.2"],
    severity: "medium",
    confidence: "high",
    basis: "failure",
    summary: "Unknown or abstract ARIA role",
    remediation:
      "Use a concrete WAI-ARIA role, or prefer the equivalent native element.",
  },
  {
    id: "aria-attribute-invalid",
    sc: ["4.1.2"],
    severity: "medium",
    confidence: "high",
    basis: "failure",
    summary:
      "Unknown aria-* attribute (often a misspelling such as aria-labeledby)",
    remediation: "Use a defined WAI-ARIA state or property name.",
  },
  {
    id: "media-autoplay-audio",
    sc: ["1.4.2"],
    severity: "medium",
    confidence: "medium",
    basis: "failure",
    summary: "Media autoplays with sound",
    remediation:
      "Do not autoplay audio; if autoplay is required, start muted and provide pause and volume controls.",
  },
  {
    id: "video-captions-missing",
    sc: ["1.2.2"],
    severity: "medium",
    confidence: "low",
    basis: "advisory",
    summary: "Video element has no captions track in markup",
    remediation:
      'Provide a <track kind="captions"> (or verify the player injects captions) for prerecorded video with audio.',
  },
  {
    id: "viewport-zoom-disabled",
    sc: ["1.4.4"],
    severity: "high",
    confidence: "high",
    basis: "failure",
    summary: "Viewport disables or limits zoom",
    remediation:
      "Remove user-scalable=no and maximum-scale below 2 from the viewport configuration.",
  },
  {
    id: "focus-outline-removed",
    sc: ["2.4.7"],
    severity: "medium",
    confidence: "medium",
    basis: "failure",
    summary: "Focus outline removed without a visible replacement",
    remediation:
      "Keep a visible :focus-visible indicator (outline, ring, or border) with at least 3:1 contrast.",
  },
  {
    id: "contrast-insufficient",
    sc: ["1.4.3"],
    severity: "high",
    confidence: "medium",
    basis: "failure",
    summary:
      "Declared text and background colors fall below the contrast minimum",
    remediation:
      "Adjust the color pair to reach 4.5:1 (3:1 for large text); re-check every theme and state.",
  },
  {
    id: "motion-preference-unsupported",
    sc: ["2.2.2"],
    severity: "low",
    confidence: "low",
    basis: "advisory",
    summary: "Animations without any prefers-reduced-motion handling",
    remediation:
      "Respect prefers-reduced-motion and provide pause controls for motion lasting more than 5 seconds.",
  },
  {
    id: "heading-level-skipped",
    sc: ["1.3.1"],
    severity: "low",
    confidence: "low",
    basis: "advisory",
    summary: "Heading levels skip in this document",
    remediation:
      "Best practice: keep a logical heading outline; skipped levels are not by themselves a WCAG failure.",
  },
  {
    id: "iframe-title-missing",
    sc: ["4.1.2"],
    severity: "medium",
    confidence: "high",
    basis: "failure",
    summary: "iframe has no accessible name",
    remediation: "Add a title or aria-label describing the frame's content.",
  },
  {
    id: "autocomplete-missing",
    sc: ["1.3.5"],
    severity: "low",
    confidence: "low",
    basis: "advisory",
    summary: "Personal-data field without an autocomplete token",
    remediation:
      "Add the matching autocomplete token (email, tel, given-name, street-address, one-time-code).",
  },
  {
    id: "paste-blocked",
    sc: ["3.3.8"],
    severity: "high",
    confidence: "medium",
    basis: "failure",
    summary: "Paste is blocked on an authentication field",
    remediation:
      "Allow paste so password managers and copy-paste satisfy accessible authentication.",
  },
  {
    // WCAG 3.3.8 covers authentication only; blocking paste elsewhere is a usability issue.
    id: "paste-blocked-field",
    sc: [],
    severity: "low",
    confidence: "medium",
    basis: "advisory",
    summary: "Paste is blocked on a non-authentication input (best practice)",
    remediation:
      "Allow paste so people can enter text with assistive technology, dictation, or copy-paste.",
  },
  {
    id: "table-headers-missing",
    sc: ["1.3.1"],
    severity: "low",
    confidence: "low",
    basis: "advisory",
    summary: "Table markup has no header cells",
    remediation:
      "Mark data-table headers with <th scope>; use CSS layout instead of layout tables.",
  },
  {
    id: "blink-marquee",
    sc: ["2.2.2"],
    severity: "medium",
    confidence: "high",
    basis: "failure",
    summary: "Obsolete moving element (<marquee>/<blink>)",
    remediation:
      "Replace with static content or motion that can be paused, stopped, or hidden.",
  },
  {
    id: "meta-refresh-timed",
    sc: ["2.2.1"],
    severity: "medium",
    confidence: "high",
    basis: "failure",
    summary: "Timed meta refresh or redirect",
    remediation:
      "Use a server-side redirect, or let users control timed updates.",
  },
  {
    id: "duplicate-id",
    sc: ["1.3.1", "4.1.2"],
    severity: "low",
    confidence: "medium",
    basis: "advisory",
    summary: "Duplicate id in one HTML document",
    remediation:
      "Make ids unique so label, aria-labelledby, and aria-describedby references resolve correctly.",
  },
];

const RULE = new Map(A11Y_RULES.map((r) => [r.id, r]));

const BEST_PRACTICE_REFERENCE =
  "Best practice (not a WCAG success criterion failure)";

/** Name or id hints for credential and verification-code inputs. */
const AUTH_HINT =
  /pass(?:word|wd|code|phrase)?|pwd|one[-_ ]?time|log[-_ ]?in|sign[-_ ]?in|user[-_ ]?name|mfa|2fa|totp|verif(?:y|ication)[-_ ]?code|auth(?:entication)?[-_ ]?code|security[-_ ]?code/i;
/** Short hints matched as whole tokens, including inside snake_case and camelCase (otp_code, pinCode). */
const AUTH_TOKEN = /(?<![a-z])(?:otp|OTP|Otp|pin|PIN|Pin)(?![a-z])/;

/**
 * True for inputs that are part of authentication, the only scope of WCAG 3.3.8:
 * password fields, autocomplete tokens for credentials or one-time codes, and
 * name/id hints such as password, otp, or login.
 */
function isAuthField(t: Tag, type: string) {
  if (type === "password") return true;
  const autocomplete = literal(t, "autocomplete") ?? "";
  if (
    /\b(?:current-password|new-password|one-time-code|username|webauthn)\b/i.test(
      autocomplete,
    )
  )
    return true;
  const names = `${literal(t, "name") ?? ""} ${literal(t, "id") ?? ""}`;
  return AUTH_HINT.test(names) || AUTH_TOKEN.test(names);
}

export interface A11yFinding extends Finding {
  sc: string[];
  basis: Basis;
  /** False when the cited criteria are newer than the selected baseline. */
  inBaseline: boolean;
}

const MARKUP =
  /\.(?:html?|jsx|tsx|vue|svelte|astro|razor|cshtml|hbs|handlebars|ejs|erb|njk|liquid|twig|mdx)$/i;
const STYLES = /\.(?:css|scss|less|pcss)$/i;
const PAGE = /\.(?:html?|astro|cshtml|razor)$/i;
const SCRIPT = /\.(?:jsx|tsx|js|ts|mjs|cjs)$/i;

type Attr = { value: string; dynamic: boolean };
interface Tag {
  name: string;
  lower: string;
  start: number;
  end: number;
  attrs: Map<string, Attr>;
  spread: boolean;
  selfClosing: boolean;
}

function normalizeAttr(raw: string) {
  let name = raw;
  let bound = false;
  if (name.startsWith("[attr.") && name.endsWith("]")) {
    name = name.slice(6, -1);
    bound = true;
  } else if (name.startsWith("[") && name.endsWith("]")) {
    name = name.slice(1, -1);
    bound = true;
  } else if (name.startsWith("(") && name.endsWith(")")) {
    name = `on${name.slice(1, -1)}`;
  } else if (name.startsWith("v-bind:")) {
    name = name.slice(7);
    bound = true;
  } else if (name.startsWith(":")) {
    name = name.slice(1);
    bound = true;
  } else if (name.startsWith("v-on:")) {
    name = `on${name.slice(5)}`;
  } else if (name.startsWith("@on")) {
    name = name.slice(1);
  } else if (name.startsWith("@")) {
    name = `on${name.slice(1)}`;
  } else if (name.startsWith("on:")) {
    name = `on${name.slice(3)}`;
  } else if (name.startsWith("bind:")) {
    name = name.slice(5);
    bound = true;
  }
  const pipe = name.indexOf("|");
  if (pipe > 0) name = name.slice(0, pipe);
  const dot = name.indexOf(".");
  if (dot > 0 && !name.startsWith("aria-")) name = name.slice(0, dot);
  return { name: name.toLowerCase(), bound };
}

function skipBalanced(text: string, start: number, limit = text.length) {
  let depth = 0;
  let quote = "";
  for (let i = start; i < limit; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) break;
      i = end + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i + 2);
      if (end < 0) break;
      i = end;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  // Fallback for regex literals or stray apostrophes: plain brace depth.
  depth = 0;
  for (let i = start; i < limit; i++) {
    const c = text[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
    if (c === "<" && depth === 0) break;
  }
  return -1;
}

/** Linear tag tokenizer tolerant of JSX braces, Angular/Vue/Svelte bindings, and quoted values. */
export function tokenize(text: string): Tag[] {
  const tags: Tag[] = [];
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) break;
    if (text.startsWith("<!--", lt)) {
      const close = text.indexOf("-->", lt + 4);
      i = close < 0 ? text.length : close + 3;
      continue;
    }
    const m = /^<([A-Za-z][\w.:-]*)/.exec(text.slice(lt, lt + 80));
    if (!m) {
      i = lt + 1;
      continue;
    }
    const name = m[1];
    let j = lt + m[0].length;
    const attrs = new Map<string, Attr>();
    let spread = false;
    let selfClosing = false;
    let ok = false;
    const limit = Math.min(text.length, lt + 6000);
    while (j < limit) {
      const c = text[j];
      if (/\s/.test(c)) {
        j++;
        continue;
      }
      if (c === ">") {
        ok = true;
        j++;
        break;
      }
      if (c === "/" && text[j + 1] === ">") {
        ok = true;
        selfClosing = true;
        j += 2;
        break;
      }
      if (c === "{") {
        const end = skipBalanced(text, j, limit);
        if (end < 0) break;
        const inner = text.slice(j + 1, end - 1).trim();
        if (inner.startsWith("...")) spread = true;
        else if (/^[A-Za-z_$][\w$]*$/.test(inner))
          attrs.set(inner.toLowerCase(), { value: inner, dynamic: true });
        j = end;
        continue;
      }
      if (c === "<") break;
      const nm = /^[^\s=>/"'{}<]+/.exec(text.slice(j, j + 200));
      if (!nm) {
        j++;
        continue;
      }
      j += nm[0].length;
      while (j < limit && /\s/.test(text[j])) j++;
      let value = "";
      let dynamic = false;
      let hasValue = false;
      if (text[j] === "=") {
        hasValue = true;
        j++;
        while (j < limit && /\s/.test(text[j])) j++;
        const q = text[j];
        if (q === '"' || q === "'") {
          const close = text.indexOf(q, j + 1);
          if (close < 0) break;
          value = text.slice(j + 1, close);
          j = close + 1;
        } else if (q === "{") {
          const end = skipBalanced(text, j, limit);
          if (end < 0) break;
          value = text.slice(j + 1, end - 1).trim();
          const literal = /^(?:"([^"]*)"|'([^']*)'|`([^`$]*)`)$/.exec(value);
          if (literal) value = literal[1] ?? literal[2] ?? literal[3] ?? "";
          else dynamic = true;
          j = end;
        } else {
          const bare = /^[^\s>]+/.exec(text.slice(j, j + 400));
          value = bare ? bare[0] : "";
          j += value.length;
        }
      }
      const norm = normalizeAttr(nm[0]);
      if (norm.bound && hasValue) dynamic = true;
      if (/[{]{2}|@\w|<%|\{%/.test(value)) dynamic = true;
      attrs.set(norm.name, { value, dynamic });
    }
    if (ok)
      tags.push({
        name,
        lower: name.toLowerCase(),
        start: lt,
        end: j,
        attrs,
        spread,
        selfClosing,
      });
    i = ok ? j : lt + 1;
  }
  return tags;
}

const has = (t: Tag, ...names: string[]) => names.some((n) => t.attrs.has(n));
const literal = (t: Tag, name: string) => {
  const a = t.attrs.get(name);
  return a && !a.dynamic ? a.value : undefined;
};
const isTrue = (t: Tag, name: string) => {
  const a = t.attrs.get(name);
  if (!a) return false;
  if (a.dynamic) return a.value.trim() === "true";
  return a.value === "" || a.value.toLowerCase() === "true";
};
const hiddenFromAT = (t: Tag) =>
  isTrue(t, "aria-hidden") ||
  ["presentation", "none"].includes(literal(t, "role") ?? "");
const hasName = (t: Tag) =>
  has(t, "aria-label", "aria-labelledby", "title") &&
  (t.attrs.get("aria-label")?.dynamic ||
    t.attrs.get("aria-labelledby")?.dynamic ||
    t.attrs.get("title")?.dynamic ||
    Boolean(
      (literal(t, "aria-label") ?? "").trim() ||
        (literal(t, "aria-labelledby") ?? "").trim() ||
        (literal(t, "title") ?? "").trim(),
    ));

function innerOf(text: string, tag: Tag) {
  if (tag.selfClosing) return "";
  const close = text
    .slice(tag.end, tag.end + 5000)
    .search(new RegExp(`</${tag.name.replace(/[.]/g, "\\.")}\\s*>`, "i"));
  return close < 0 ? null : text.slice(tag.end, tag.end + close);
}

/** Attributes that inject element content at runtime, so the accessible name is unknown statically. */
const CONTENT_DIRECTIVES = [
  "v-text",
  "v-html",
  "dangerouslysetinnerhtml",
  "innerhtml",
  "textcontent",
  "innertext",
];

/**
 * Blanks documentation and comments that often contain sample markup (MDX code
 * fences and inline code, JSDoc blocks, full-line comments) while preserving
 * offsets so reported lines stay accurate.
 */
export function blankNonMarkup(path: string, text: string) {
  const blank = (m: string) => m.replace(/[^\n]/g, " ");
  if (/\.(?:mdx|md)$/i.test(path))
    return text
      .replace(/^(\s*)(```|~~~)[\s\S]*?^\s*\2[^\n]*$/gm, blank)
      .replace(/`[^`\n]+`/g, blank);
  if (/\.(?:[cm]?[jt]sx?)$/i.test(path))
    return text
      .replace(/\/\*\*[\s\S]*?\*\//g, blank)
      .replace(/^[ \t]*\/\/[^\n]*$/gm, blank);
  return text;
}

const SR_ONLY =
  /class(?:Name)?=["'][^"']*\b(?:sr-only|visually-hidden|visuallyhidden|screen-reader-text|a11y-hidden)\b/;
/** Classifies element content as providing a name, definitely empty/icon-only, or unknown. */
export function contentName(
  inner: string | null,
): "text" | "empty" | "unknown" {
  if (inner === null) return "unknown";
  if (/\{|\$t\(|@[A-Za-z(]|<%|\{%/.test(inner)) return "unknown";
  if (SR_ONLY.test(inner)) return "text";
  for (const child of tokenize(inner)) {
    if (/^[A-Z]/.test(child.name)) {
      if (!/(?:^Icon|Icon$|^Svg|Svg$)/.test(child.name)) return "unknown";
      if (hasName(child)) return "text";
      continue;
    }
    if (
      child.lower === "img" &&
      ((literal(child, "alt") ?? "").trim() || child.attrs.get("alt")?.dynamic)
    )
      return "text";
    if (child.lower === "svg" && hasName(child)) return "text";
    if (
      ["slot", "ng-content", "ng-container", "router-outlet"].includes(
        child.lower,
      )
    )
      return "unknown";
  }
  if (/<title>[^<]*\S[^<]*<\/title>/i.test(inner)) return "text";
  const textOnly = inner
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .trim();
  return textOnly ? "text" : "empty";
}

const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  red: "#ff0000",
  maroon: "#800000",
  green: "#008000",
  lime: "#00ff00",
  blue: "#0000ff",
  navy: "#000080",
  yellow: "#ffff00",
  orange: "#ffa500",
  purple: "#800080",
  teal: "#008080",
  aqua: "#00ffff",
  fuchsia: "#ff00ff",
  olive: "#808000",
  lightgray: "#d3d3d3",
  lightgrey: "#d3d3d3",
  darkgray: "#a9a9a9",
  darkgrey: "#a9a9a9",
};

/** Parses an opaque CSS color into RGB; returns null for translucent, variable, or unsupported values. */
export function parseColor(raw: string): [number, number, number] | null {
  const v = raw
    .trim()
    .toLowerCase()
    .replace(/\s*!important$/, "");
  const hex = NAMED_COLORS[v] ?? v;
  let m = /^#([0-9a-f]{3,4})$/.exec(hex);
  if (m) {
    if (m[1].length === 4 && m[1][3] !== "f") return null;
    return [0, 1, 2].map((k) =>
      Number.parseInt(m?.[1][k].repeat(2) ?? "0", 16),
    ) as [number, number, number];
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(hex);
  if (m) {
    if (m[2] && m[2] !== "ff") return null;
    return [0, 2, 4].map((k) =>
      Number.parseInt(m?.[1].slice(k, k + 2) ?? "0", 16),
    ) as [number, number, number];
  }
  m =
    /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
      v,
    );
  if (m) {
    if (m[4] !== undefined && m[4] !== "1" && m[4] !== "100%") return null;
    const rgb = [m[1], m[2], m[3]].map(Number);
    return rgb.every((n) => n <= 255)
      ? (rgb as [number, number, number])
      : null;
  }
  return null;
}

/** WCAG relative-luminance contrast ratio between two sRGB colors. */
export function contrastRatio(
  a: [number, number, number],
  b: [number, number, number],
) {
  const lum = (c: [number, number, number]) => {
    const [r, g, bl] = c.map((x) => {
      const s = x / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function fontPx(decls: Map<string, string>) {
  const size = decls.get("font-size");
  if (!size) return 16;
  const m = /^([\d.]+)(px|rem|em|pt)$/.exec(size.trim());
  if (!m) return 16;
  const n = Number(m[1]);
  return m[2] === "px" ? n : m[2] === "pt" ? (n * 4) / 3 : n * 16;
}

function declarations(body: string) {
  const out = new Map<string, string>();
  for (const part of body.split(";")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    out.set(
      part.slice(0, idx).trim().toLowerCase(),
      part.slice(idx + 1).trim(),
    );
  }
  return out;
}

function checkContrast(decls: Map<string, string>) {
  const fg = decls.get("color");
  const bgRaw = decls.get("background-color") ?? decls.get("background");
  if (!fg || !bgRaw) return null;
  const a = parseColor(fg);
  const b = parseColor(bgRaw);
  if (!a || !b) return null;
  const ratio = contrastRatio(a, b);
  const px = fontPx(decls);
  const weight = decls.get("font-weight") ?? "";
  const bold =
    weight === "bold" || weight === "bolder" || Number(weight) >= 700;
  const large = px >= 24 || (px >= 18.66 && bold);
  const required = large ? 3 : 4.5;
  return ratio + 1e-9 < required
    ? { ratio: Math.floor(ratio * 100) / 100, required }
    : null;
}

const INPUT_PURPOSE =
  /^(?:e-?mail|phone|tel|telephone|mobile|name|full-?name|first-?name|last-?name|given-?name|family-?name|fname|lname|address|street|street-?address|postal-?code|postcode|zip|zip-?code|city|country|bday|birthday|cc-?number|card-?number)$/i;
const INTERACTIVE_ROLES =
  /^(?:button|link|checkbox|menuitem|menuitemcheckbox|menuitemradio|option|radio|switch|tab|treeitem|slider|spinbutton|combobox|textbox|gridcell)$/;
const NON_INTERACTIVE =
  /^(?:div|span|li|ul|ol|td|tr|th|p|img|section|article|header|footer|main|nav|aside|figure|label|i|svg|h[1-6])$/;
const GENERIC_LINK =
  /^(?:click here|here|read more|more|learn more|link|this|details|continue)$/i;

interface Ctx {
  path: string;
  text: string;
  line: (offset: number) => number;
  push: (rule: string, offset: number, message?: string) => void;
}

function scanMarkup(ctx: Ctx) {
  const { text, path } = ctx;
  const tags = tokenize(text);
  const isPage = PAGE.test(path);
  const forTargets = new Set<string>();
  let dynamicFor = false;
  for (const t of tags) {
    const f = t.attrs.get("for") ?? t.attrs.get("htmlfor");
    if (f && t.lower === "label") {
      if (f.dynamic) dynamicFor = true;
      else forTargets.add(f.value);
    }
  }
  const labelOpen = [
    ...text.matchAll(
      /<(?:label|mat-form-field|[A-Z]\w*(?:Label|FormField|FormControl|TextField))\b/g,
    ),
  ].map((m) => m.index ?? 0);
  const labelClose = [
    ...text.matchAll(
      /<\/(?:label|mat-form-field|[A-Z]\w*(?:Label|FormField|FormControl|TextField))\s*>/g,
    ),
  ].map((m) => m.index ?? 0);
  const wrapped = (offset: number) => {
    const open = Math.max(-1, ...labelOpen.filter((o) => o < offset));
    const close = Math.max(-1, ...labelClose.filter((o) => o < offset));
    return open > close;
  };
  const headings: { level: number; offset: number }[] = [];
  const ids = new Map<string, number>();

  for (const t of tags) {
    if (/^[A-Z]/.test(t.name) && t.name !== "Image") continue;
    const at = t.start;
    for (const [attr] of t.attrs)
      if (attr.startsWith("aria-") && !ARIA_ATTRIBUTES.has(attr))
        ctx.push("aria-attribute-invalid", at, `Unknown attribute ${attr}`);
    const role = literal(t, "role");
    if (role) {
      const first = role.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      if (
        first &&
        (ARIA_ABSTRACT_ROLES.has(first) ||
          (!ARIA_ROLES.has(first) && !first.startsWith("doc-")))
      )
        ctx.push(
          "aria-role-invalid",
          at,
          `Role "${first}" is not a concrete WAI-ARIA role`,
        );
    }
    const tabindex =
      literal(t, "tabindex") ??
      (t.attrs.get("tabindex")?.dynamic
        ? t.attrs.get("tabindex")?.value
        : undefined);
    const tabNum =
      tabindex !== undefined && /^\s*-?\d+\s*$/.test(tabindex)
        ? Number(tabindex)
        : undefined;
    if (tabNum !== undefined && tabNum > 0) ctx.push("tabindex-positive", at);
    const focusable =
      ["button", "select", "textarea"].includes(t.lower) ||
      (t.lower === "a" && has(t, "href")) ||
      (t.lower === "input" && literal(t, "type") !== "hidden") ||
      (tabNum !== undefined && tabNum >= 0);
    if (focusable && isTrue(t, "aria-hidden") && tabNum !== -1)
      ctx.push("aria-hidden-focusable", at);
    if (
      !t.spread &&
      isPage &&
      t.lower === "html" &&
      !has(t, "lang", "xml:lang")
    )
      ctx.push("html-lang-missing", at);
    if (
      !t.spread &&
      !isPage &&
      t.lower === "html" &&
      /\.[jt]sx$/i.test(path) &&
      !has(t, "lang")
    )
      ctx.push("html-lang-missing", at);

    if (
      (t.lower === "img" || t.name === "Image") &&
      !t.spread &&
      !has(t, "alt") &&
      !hiddenFromAT(t) &&
      !hasName(t)
    )
      ctx.push("img-alt-missing", at);
    if (
      t.lower === "input" &&
      literal(t, "type")?.toLowerCase() === "image" &&
      !t.spread &&
      !has(t, "alt") &&
      !hasName(t)
    )
      ctx.push("img-alt-missing", at);
    if (
      t.lower === "svg" &&
      literal(t, "role") === "img" &&
      !t.spread &&
      !hasName(t)
    ) {
      const inner = innerOf(text, t);
      if (inner !== null && !/<title>[^<]*\S/i.test(inner))
        ctx.push("svg-img-name-missing", at);
    }

    if (["input", "select", "textarea"].includes(t.lower) && !t.spread) {
      const typeAttr = t.attrs.get("type");
      const type = (
        typeAttr?.dynamic ? "unknown" : (typeAttr?.value ?? "text")
      ).toLowerCase();
      const exempt = [
        "hidden",
        "submit",
        "reset",
        "button",
        "image",
        "unknown",
      ].includes(type);
      const idAttr = t.attrs.get("id");
      const labelled =
        hasName(t) ||
        wrapped(at) ||
        Boolean(idAttr?.dynamic) ||
        (idAttr && !idAttr.dynamic && forTargets.has(idAttr.value)) ||
        (idAttr && dynamicFor);
      if (!exempt && !labelled)
        ctx.push(
          "control-label-missing",
          at,
          has(t, "placeholder")
            ? `<${t.lower}> relies on placeholder text instead of a label`
            : undefined,
        );
      if (
        t.lower === "input" &&
        ["button"].includes(type) &&
        !has(t, "value") &&
        !hasName(t)
      )
        ctx.push("button-name-missing", at);
      const nameAttr = literal(t, "name") ?? literal(t, "id") ?? "";
      if (
        t.lower === "input" &&
        !has(t, "autocomplete") &&
        (["email", "tel"].includes(type) || INPUT_PURPOSE.test(nameAttr))
      )
        ctx.push("autocomplete-missing", at);
      const paste = t.attrs.get("onpaste");
      if (paste && /preventDefault|return\s+false/.test(paste.value))
        ctx.push(
          isAuthField(t, type) ? "paste-blocked" : "paste-blocked-field",
          at,
        );
    }

    if (
      (t.lower === "button" || (t.lower === "a" && has(t, "href"))) &&
      !t.spread &&
      !hasName(t) &&
      !hiddenFromAT(t) &&
      !has(t, ...CONTENT_DIRECTIVES)
    ) {
      const name = contentName(innerOf(text, t));
      if (name === "empty")
        ctx.push(
          t.lower === "a" ? "link-name-missing" : "button-name-missing",
          at,
        );
      if (t.lower === "a" && name === "text") {
        const inner = innerOf(text, t) ?? "";
        const label = inner.replace(/<[^>]+>/g, "").trim();
        if (GENERIC_LINK.test(label))
          ctx.push("link-text-generic", at, `Link text "${label}"`);
      }
    }

    const handler = t.attrs.get("onclick");
    if (handler && NON_INTERACTIVE.test(t.lower) && !t.spread) {
      const r = (literal(t, "role") ?? "").toLowerCase();
      const roleOk =
        INTERACTIVE_ROLES.test(r) || Boolean(t.attrs.get("role")?.dynamic);
      const keyOk = has(t, "onkeydown", "onkeyup", "onkeypress");
      const focusOk = tabNum !== undefined && tabNum >= 0;
      if (!roleOk || !focusOk || !keyOk) {
        const missing = [
          !roleOk && "role",
          !focusOk && "tabindex",
          !keyOk && "keyboard handler",
        ]
          .filter(Boolean)
          .join(", ");
        ctx.push(
          "click-handler-non-interactive",
          at,
          `<${t.lower}> with a click handler lacks ${missing}`,
        );
      }
    }

    if (
      (t.lower === "video" || t.lower === "audio") &&
      has(t, "autoplay") &&
      !has(t, "muted")
    )
      ctx.push("media-autoplay-audio", at);
    if (t.lower === "video" && !t.spread && !has(t, "muted")) {
      const inner = innerOf(text, t);
      if (
        inner !== null &&
        !/<track[^>]+kind=["']?(?:captions|subtitles)/i.test(inner)
      )
        ctx.push("video-captions-missing", at);
    }
    if (t.lower === "iframe" && !t.spread && !hasName(t) && !hiddenFromAT(t))
      ctx.push("iframe-title-missing", at);
    if (t.lower === "marquee" || t.lower === "blink")
      ctx.push("blink-marquee", at);
    if (t.lower === "meta") {
      const equiv = (literal(t, "http-equiv") ?? "").toLowerCase();
      const content = literal(t, "content") ?? "";
      if (equiv === "refresh" && /^\s*[1-9]\d*/.test(content))
        ctx.push("meta-refresh-timed", at);
      if (
        (literal(t, "name") ?? "").toLowerCase() === "viewport" &&
        viewportLocked(content)
      )
        ctx.push("viewport-zoom-disabled", at);
    }
    if (t.lower === "table" && !t.spread && !hiddenFromAT(t)) {
      const inner = innerOf(text, t);
      if (
        inner !== null &&
        !/<th[\s>]|role=["'](?:columnheader|rowheader)/i.test(inner) &&
        !/<[A-Z]/.test(inner) &&
        !/\{/.test(inner)
      )
        ctx.push("table-headers-missing", at);
    }
    const h = /^h([1-6])$/.exec(t.lower);
    if (h) headings.push({ level: Number(h[1]), offset: at });
    const id = literal(t, "id");
    if (id && PAGE.test(path) && /\.html?$/i.test(path)) {
      if (ids.has(id)) ctx.push("duplicate-id", at, `id "${id}" repeats`);
      else ids.set(id, at);
    }
    const style = literal(t, "style");
    if (style) {
      const result = checkContrast(declarations(style));
      if (result)
        ctx.push(
          "contrast-insufficient",
          at,
          `Inline colors measure ${result.ratio}:1 (needs ${result.required}:1)`,
        );
    }
    const cls = literal(t, "class") ?? literal(t, "classname");
    if (
      cls &&
      /(?:^|\s)(?:focus:)?outline-none(?:\s|$)/.test(cls) &&
      !/\b(?:focus(?:-visible)?:(?:ring|shadow|border|outline-(?!none))|ring-\d|focus-visible:)/.test(
        cls,
      )
    )
      ctx.push(
        "focus-outline-removed",
        at,
        "Utility class removes the outline with no focus ring replacement",
      );
  }
  if (
    /\.html?$/i.test(path) &&
    /<html[\s>]/i.test(text) &&
    !/<title[\s>]/i.test(text)
  )
    ctx.push("page-title-missing", text.search(/<html[\s>]/i));
  if (/\.(?:html?|astro|vue|svelte|mdx)$/i.test(path))
    for (let k = 1; k < headings.length; k++)
      if (headings[k].level > headings[k - 1].level + 1)
        ctx.push(
          "heading-level-skipped",
          headings[k].offset,
          `h${headings[k - 1].level} is followed by h${headings[k].level}`,
        );
  for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi))
    scanCss(ctx, m[1], (m.index ?? 0) + m[0].indexOf(m[1]));
  for (const m of text.matchAll(/style=\{\{([^{}]*)\}\}/g)) {
    const decls = new Map<string, string>();
    for (const p of m[1].matchAll(/([a-zA-Z]+)\s*:\s*['"]([^'"]+)['"]/g))
      decls.set(
        p[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
        p[2],
      );
    const result = checkContrast(decls);
    if (result)
      ctx.push(
        "contrast-insufficient",
        m.index ?? 0,
        `Inline colors measure ${result.ratio}:1 (needs ${result.required}:1)`,
      );
  }
}

function viewportLocked(content: string) {
  return (
    /user-scalable\s*=\s*(?:no|0)\b/i.test(content) ||
    /maximum-scale\s*=\s*(?:0?\.\d+|1(?:\.\d+)?)(?![\d.])/i.test(content)
  );
}

/**
 * Linear-time CSS block walker: yields innermost `selector { declarations }`
 * blocks (nested SCSS rules included) without regex backtracking.
 */
export function cssBlocks(css: string) {
  const blocks: { selector: string; body: string; offset: number }[] = [];
  let segmentStart = 0;
  let openAt = -1;
  let selectorStart = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css.charCodeAt(i);
    if (c === 123) {
      selectorStart = segmentStart;
      openAt = i;
      segmentStart = i + 1;
    } else if (c === 125) {
      if (openAt >= 0) {
        const raw = css.slice(selectorStart, openAt);
        const lead = raw.length - raw.trimStart().length;
        blocks.push({
          selector: raw.trim(),
          body: css.slice(openAt + 1, i),
          offset: selectorStart + lead,
        });
      }
      openAt = -1;
      segmentStart = i + 1;
    } else if (c === 59) segmentStart = i + 1;
  }
  return blocks;
}

function scanCss(ctx: Ctx, css: string, base = 0) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (c) => " ".repeat(c.length));
  const hasFocusVisible =
    /:focus-visible[^{]*\{[^}]*(?:outline|box-shadow|border)/.test(clean);
  for (const block of cssBlocks(clean)) {
    const selector = block.selector;
    if (selector.startsWith("@")) continue;
    const decls = declarations(block.body);
    const offset = base + block.offset;
    const outline =
      decls.get("outline") ??
      decls.get("outline-style") ??
      decls.get("outline-width");
    if (
      outline &&
      /^(?:none|0(?:px)?)(?:\s*!important)?$/.test(outline.trim())
    ) {
      const focusSelector =
        /:focus(?!-within)/.test(selector) &&
        !/:focus:not\(:focus-visible\)/.test(selector);
      const replaced = [
        "box-shadow",
        "border",
        "border-color",
        "border-bottom",
        "text-decoration",
        "background",
        "background-color",
      ].some((k) => decls.has(k));
      if (
        (focusSelector && !replaced) ||
        (!focusSelector &&
          !hasFocusVisible &&
          /(?:^|[\s,>+~])(?:\*(?![\w-])|(?:a|button|input|select|textarea)(?![\w-]))|:focus(?![\w-])/.test(
            selector,
          ))
      )
        ctx.push("focus-outline-removed", offset);
    }
    const result = checkContrast(decls);
    if (result)
      ctx.push(
        "contrast-insufficient",
        offset,
        `"${selector.slice(0, 60)}" measures ${result.ratio}:1 (needs ${result.required}:1)`,
      );
  }
}

export interface AccessibilityReport {
  /** ADR 5 vocabulary: `gap` (baseline failures at or above failOn), `needs-evidence`, or `no-automated-findings`. */
  status: EvidenceStatus;
  standard: WcagBaseline;
  standardLabel: string;
  scope: string;
  scannedFiles: number;
  findingCount: number;
  truncated: boolean;
  summary: Record<Severity, number>;
  findings: A11yFinding[];
  suppressed: number;
  activeSuppressions: SuppressionEntry[];
  expiredSuppressions: { rule: string; path?: string; expires: string }[];
  invalidSuppressions: InvalidSuppression[];
  ignoredFiles: { path: string; reason: string }[];
  coverage: {
    criteria: number;
    withAutomatedChecks: number;
    manualOnly: number;
    rows: {
      sc: string;
      name: string;
      level: string;
      automatedRules: string[];
      result: "findings" | "no-automated-findings" | "manual-only";
      findings: number;
      manualTest: string;
    }[];
  };
  checksRun: string[];
  notEvaluated: string[];
  disclaimer: string;
}

export function accessibilityScan(
  root: string,
  cfg: Config,
  options: ScanOptions & { standard?: WcagBaseline } = {},
): AccessibilityReport {
  const standard =
    options.standard ?? cfg.compliance?.accessibility ?? "wcag22";
  if (!BASELINES[standard])
    throw Error("Choose a standard: wcag20, wcag21, or wcag22");
  const limit = checkLimit(options.limit, 500);
  const { scope, files, changed } = scopeFiles(root, cfg, options);
  const inScope = new Set(criteriaFor(standard).map((c) => c.sc));
  const findings: A11yFinding[] = [];
  const seen = new Set<string>();
  const issue = fingerprinter();
  let scanned = 0;
  let truncated = false;
  let animation: {
    path: string;
    offset: number;
    line: (o: number) => number;
  } | null = null;
  let reducedMotion = false;
  const ignoredFiles: { path: string; reason: string }[] = [];
  let minified = 0;

  for (const path of files) {
    if (isTestPath(path)) continue;
    const markup = MARKUP.test(path);
    const style = STYLES.test(path);
    const script = SCRIPT.test(path);
    if (!markup && !style && !script) continue;
    const text = readText(root, path);
    if (text === null) continue;
    const ignored = ignoreReason(text);
    if (ignored) {
      ignoredFiles.push({ path, reason: ignored });
      continue;
    }
    if (/[^\n]{3000}/.test(text)) {
      minified++;
      continue;
    }
    scanned++;
    const line = lineLocator(text);
    const lines = text.split("\n");
    if (/prefers-reduced-motion|useReducedMotion|reducedMotion/.test(text))
      reducedMotion = true;
    if (!animation && (style || markup)) {
      const anim = text.search(/@keyframes\s|animation\s*:\s*[^;]*infinite/);
      if (anim >= 0) animation = { path, offset: anim, line };
    }
    const ctx: Ctx = {
      path,
      text,
      line,
      push(ruleId, offset, message) {
        const rule = RULE.get(ruleId);
        if (!rule) return;
        const key = `${ruleId}\0${path}\0${offset}\0${message ?? ""}`;
        if (seen.has(key)) return;
        seen.add(key);
        if (findings.length >= COLLECTION_CAP) {
          truncated = true;
          return;
        }
        const ln = line(offset);
        const raw = lines[ln - 1] ?? "";
        const column = offset - text.lastIndexOf("\n", offset);
        const id = issue(ruleId, path, `${column}\0${raw}`);
        findings.push({
          id,
          rule: ruleId,
          severity: rule.severity,
          confidence: rule.confidence,
          basis: rule.basis,
          path,
          line: ln,
          message: message
            ? `${rule.summary}: ${maskSensitive(message)}`
            : rule.summary,
          preview: maskSensitive(raw),
          remediation: rule.remediation,
          sc: rule.sc,
          references: rule.sc.length
            ? rule.sc.map(wcagReference)
            : [BEST_PRACTICE_REFERENCE],
          inBaseline: !rule.sc.length || rule.sc.some((s) => inScope.has(s)),
        });
      },
    };
    const analysis = blankNonMarkup(path, text);
    if (analysis !== text) ctx.text = analysis;
    if (markup) scanMarkup(ctx);
    else if (style) scanCss(ctx, text);
    else if (
      script &&
      (/\bhtml`/.test(text) ||
        (/<[a-z][\w-]*[\s>/]/.test(text) && /<\/[a-z]/.test(text))) &&
      /return\s*\(|=>\s*\(|render\s*\(|html`/.test(text)
    )
      scanMarkup(ctx);
    if (script)
      for (const m of text.matchAll(
        /userScalable\s*:\s*false|maximumScale\s*:\s*1(?![\d.])/g,
      ))
        ctx.push("viewport-zoom-disabled", m.index ?? 0);
  }
  if (animation && !reducedMotion && findings.length < COLLECTION_CAP) {
    const text = readText(root, animation.path) ?? "";
    const raw = text.split("\n")[animation.line(animation.offset) - 1] ?? "";
    const rule = RULE.get("motion-preference-unsupported") as AccessibilityRule;
    findings.push({
      id: fingerprint(rule.id, animation.path, raw),
      rule: rule.id,
      severity: rule.severity,
      confidence: rule.confidence,
      basis: rule.basis,
      path: animation.path,
      line: animation.line(animation.offset),
      message: `${rule.summary} anywhere in scope`,
      preview: maskSensitive(raw),
      remediation: rule.remediation,
      sc: rule.sc,
      references: [
        ...rule.sc.map(wcagReference),
        "WCAG SC 2.3.3 Animation from Interactions (AAA, advisory)",
      ],
      inBaseline: true,
    });
  }
  const { kept, suppressed, expired, invalid, active } = applySuppressions(
    inChanged(findings, changed),
    cfg.compliance?.suppressions,
    undefined,
    COMPLIANCE_SUPPRESSION_POLICY,
  );
  const ranked = rank(kept) as A11yFinding[];
  const gating = ranked.filter((f) => f.inBaseline && f.basis === "failure");
  const rows = criteriaFor(standard).map((c) => {
    const rules = A11Y_RULES.filter((r) => r.sc.includes(c.sc)).map(
      (r) => r.id,
    );
    // Only failures count against a criterion, as in the compliance control matrix;
    // advisory (best-practice) findings never mark a criterion as having findings.
    const count = ranked.filter(
      (f) => f.sc.includes(c.sc) && f.basis === "failure",
    ).length;
    return {
      sc: c.sc,
      name: c.name,
      level: c.level,
      automatedRules: rules,
      result: (count
        ? "findings"
        : rules.length
          ? "no-automated-findings"
          : "manual-only") as
        | "findings"
        | "no-automated-findings"
        | "manual-only",
      findings: count,
      manualTest: c.test,
    };
  });
  return {
    status: evidenceStatusFor(gating, cfg.compliance?.failOn ?? "high", ranked),
    standard,
    standardLabel: BASELINES[standard].label,
    scope,
    scannedFiles: scanned,
    findingCount: ranked.length,
    truncated: truncated || ranked.length > limit,
    summary: countBySeverity(ranked),
    findings: ranked.slice(0, limit),
    suppressed: suppressed.length,
    activeSuppressions: active,
    expiredSuppressions: expired.map((s) => ({
      rule: s.rule,
      path: s.path,
      expires: s.expires,
    })),
    invalidSuppressions: invalid,
    ignoredFiles,
    coverage: {
      criteria: rows.length,
      withAutomatedChecks: rows.filter((r) => r.automatedRules.length).length,
      manualOnly: rows.filter((r) => !r.automatedRules.length).length,
      rows,
    },
    checksRun: A11Y_RULES.map((r) => r.id),
    notEvaluated: [
      "Rendered DOM, computed styles, and runtime states (menus, dialogs, route changes): run axe-core or pa11y in a real browser.",
      "Contrast for colors from variables, themes, images, gradients, or inherited backgrounds.",
      "Keyboard operation, focus order, focus visibility in context, and traps: test with a keyboard.",
      "Screen reader output and announcement quality: test with NVDA, JAWS, VoiceOver, or TalkBack.",
      "Media content quality (captions, transcripts, audio description).",
      "Documents (PDF, Office, EPUB) and native mobile or desktop UI.",
      "Every success criterion whose result is no-automated-findings or manual-only still needs a recorded manual test.",
      ...(minified
        ? [
            `${minified} minified or generated file(s) with lines over 3000 characters were skipped; scan their sources instead.`,
          ]
        : []),
    ],
    disclaimer: DISCLAIMER,
  };
}

export function accessibilityCriteria(standard: WcagBaseline = "wcag22") {
  if (!BASELINES[standard])
    throw Error("Choose a standard: wcag20, wcag21, or wcag22");
  return {
    standard,
    label: BASELINES[standard].label,
    criteria: criteriaFor(standard).map((c) => ({
      ...c,
      automatedRules: A11Y_RULES.filter((r) => r.sc.includes(c.sc)).map(
        (r) => r.id,
      ),
    })),
    rules: A11Y_RULES.map((r) => ({
      ...r,
      references: r.sc.map((s) => {
        const c = criterion(s);
        return c ? `${c.sc} ${c.name} (${c.level})` : s;
      }),
    })),
  };
}
