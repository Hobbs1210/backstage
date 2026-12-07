import { slugifyHeading } from "../docs/pipeline";
import { maskCodeSpans, scanMarkup, stripBom } from "../spec/parse";

/** One ATX or Setext heading outside code fences and HTML comments. */
export interface MdHeading {
  level: number;
  text: string;
  slug: string;
  line: number;
}
/** An image written as Markdown (`![alt](src)`, `![alt][ref]`) or HTML (`<img>`, `<source>`). */
export interface MdImage {
  alt: string | null;
  src: string;
  line: number;
  html: boolean;
  /** Link target when the image is wrapped in a link (`[![alt](src)](href)` or `<a href><img></a>`). */
  href?: string;
  /** `<source media>` value for `<picture>` variants. */
  media?: string;
}
export interface MdLink {
  text: string;
  target: string;
  line: number;
  html: boolean;
}
export interface MdCode {
  lang: string;
  line: number;
  endLine: number;
  body: string[];
}
export interface MdSection {
  heading: MdHeading | null;
  /** First body line (1-based), after the heading. */
  start: number;
  /** Last line (1-based) before the next heading of the same or higher level. */
  end: number;
  /** Words of prose in the section body (code, comments, and markup excluded). */
  words: number;
}
/** A `<!-- backstage:readme:<name> -->` … `<!-- /backstage:readme:<name> -->` managed region. */
export interface MdBlock {
  name: string;
  start: number;
  end: number | null;
}
export interface ParsedReadme {
  lines: string[];
  /** Lines with code fences, HTML comments, and inline code blanked. */
  prose: string[];
  fenced: boolean[];
  headings: MdHeading[];
  images: MdImage[];
  links: MdLink[];
  code: MdCode[];
  sections: MdSection[];
  blocks: MdBlock[];
  definitions: Map<string, string>;
  words: number;
  unclosed: { kind: string; line: number }[];
}

/** ATX opener; the heading text is trimmed separately so long lines cannot backtrack. */
const ATX = /^ {0,3}(#{1,6})(?=[ \t]|$)/;
const atxText = (line: string, hashes: number) =>
  line
    .replace(/^ */, "")
    .slice(hashes)
    .trim()
    .replace(/(?:^|[ \t])#+$/, "")
    .trim();
/** Lines longer than this are not parsed for headings, links, or images. */
const LINE_CAP = 4000;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const FENCE_OPEN = /^\s*(`{3,}|~{3,})\s*([^\s`{]*)/;
const DEF = /^ {0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?/;
/** A managed-block marker must stand alone on its line. */
const BLOCK =
  /^\s*<!--\s*(\/)?backstage:readme:([a-z][a-z0-9-]{0,31})\s*-->\s*$/;
const attr = (tag: string, name: string) => {
  const m = new RegExp(
    `\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  ).exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};

/** Plain text of inline Markdown: links keep their text, images their alt, markup is dropped. */
export function inlineText(raw: string) {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[*_~`]/g, "")
    .trim();
}

function wordCount(text: string) {
  return (inlineText(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [])
    .length;
}

/**
 * Parses README Markdown into the structures the README rules need. Code
 * fences and HTML comments never produce headings, links, or images; inline
 * code spans are masked before inline parsing.
 */
export function parseReadme(text: string): ParsedReadme {
  const clean = stripBom(text).replace(/\r\n?/g, "\n");
  const lines = clean.split("\n");
  const { masked, unclosed, fenced } = scanMarkup(clean);
  const maskedLines = masked.split("\n");
  // YAML front matter at the top is metadata, not prose.
  const front = new Set<number>();
  if (/^---\s*$/.test(lines[0] ?? "")) {
    const close = lines.findIndex(
      (l, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(l),
    );
    if (close > 0) for (let i = 0; i <= close; i++) front.add(i);
  }
  const prose = maskedLines.map((l, i) =>
    fenced[i] || front.has(i)
      ? ""
      : maskCodeSpans(l.length > LINE_CAP ? l.slice(0, LINE_CAP) : l),
  );
  const headings: MdHeading[] = [];
  const headingLines = new Set<number>();
  const counts = new Map<string, number>();
  const used = new Set<string>();
  const addHeading = (level: number, raw: string, line: number) => {
    const text = inlineText(raw);
    const base = slugifyHeading(raw.trim());
    let slug = base;
    while (slug && used.has(slug)) {
      const n = (counts.get(base) ?? 0) + 1;
      counts.set(base, n);
      slug = `${base}-${n}`;
    }
    if (slug) used.add(slug);
    headings.push({ level, text, slug, line });
  };
  /** True when line i continues a paragraph that began as a list item or quote (a lazy continuation cannot be a Setext heading). */
  const inListParagraph = (i: number) => {
    let j = i;
    while (
      j > 0 &&
      maskedLines[j - 1].trim() &&
      !fenced[j - 1] &&
      !ATX.test(maskedLines[j - 1])
    )
      j--;
    return j < i && /^\s*(?:[-*+]|\d+[.)]|>)\s/.test(maskedLines[j]);
  };
  for (let i = 0; i < lines.length; i++) {
    if (fenced[i] || front.has(i)) continue;
    const l = maskedLines[i];
    if (l.length > LINE_CAP) continue;
    const atx = ATX.exec(l);
    if (atx) {
      // Use the raw line so code spans inside headings keep their text.
      addHeading(atx[1].length, atxText(lines[i], atx[1].length), i + 1);
      continue;
    }
    const next = maskedLines[i + 1];
    // A paragraph line followed by === or --- is a Setext heading (CommonMark,
    // and how GitHub renders it), even when --- was meant as a rule.
    if (
      next !== undefined &&
      !fenced[i + 1] &&
      l.trim() &&
      SETEXT.test(next) &&
      !/^\s*(?:[-*+]|\d+[.)])\s/.test(l) &&
      !/^\s*[|>]/.test(l) &&
      !/^\s*</.test(l) &&
      !DEF.test(l) &&
      !inListParagraph(i)
    ) {
      addHeading(next.trim()[0] === "=" ? 1 : 2, lines[i], i + 1);
      headingLines.add(i + 2);
      i++;
    }
  }
  for (const h of headings) headingLines.add(h.line);

  const definitions = new Map<string, string>();
  for (const l of prose) {
    const d = DEF.exec(l);
    if (d) definitions.set(d[1].toLowerCase(), d[2]);
  }

  const images: MdImage[] = [];
  const links: MdLink[] = [];
  for (let i = 0; i < prose.length; i++) {
    const l = prose[i];
    if (!l.trim()) continue;
    const line = i + 1;
    // Linked images first: [![alt](src)](href) and [![alt][ref]](href).
    const consumed: [number, number][] = [];
    const linked =
      /\[!\[([^\]]*)\]\((<[^>]*>|[^)\s]*)(?:\s+["'][^"']*["'])?\)\]\((<[^>]*>|[^)\s]*)(?:\s+["'][^"']*["'])?\)/g;
    for (let m = linked.exec(l); m; m = linked.exec(l)) {
      images.push({
        alt: m[1],
        src: m[2].replace(/^<|>$/g, ""),
        line,
        html: false,
        href: m[3].replace(/^<|>$/g, ""),
      });
      links.push({
        text: m[1],
        target: m[3].replace(/^<|>$/g, ""),
        line,
        html: false,
      });
      consumed.push([m.index, m.index + m[0].length]);
    }
    const linkedRef = /\[!\[([^\]]*)\]\[([^\]]*)\]\]\((<[^>]*>|[^)\s]*)\)/g;
    for (let m = linkedRef.exec(l); m; m = linkedRef.exec(l)) {
      const src = definitions.get((m[2] || m[1]).toLowerCase());
      if (src)
        images.push({
          alt: m[1],
          src,
          line,
          html: false,
          href: m[3].replace(/^<|>$/g, ""),
        });
      consumed.push([m.index, m.index + m[0].length]);
    }
    const inside = (at: number) => consumed.some(([a, b]) => at >= a && at < b);
    const img = /!\[([^\]]*)\]\((<[^>]*>|[^)\s]*)(?:\s+["'][^"']*["'])?\)/g;
    for (let m = img.exec(l); m; m = img.exec(l)) {
      if (inside(m.index)) continue;
      images.push({
        alt: m[1],
        src: m[2].replace(/^<|>$/g, ""),
        line,
        html: false,
      });
      consumed.push([m.index, m.index + m[0].length]);
    }
    const imgRef = /!\[([^\]]*)\]\[([^\]]*)\]/g;
    for (let m = imgRef.exec(l); m; m = imgRef.exec(l)) {
      if (inside(m.index)) continue;
      const src = definitions.get((m[2] || m[1]).toLowerCase());
      if (src) images.push({ alt: m[1], src, line, html: false });
      consumed.push([m.index, m.index + m[0].length]);
    }
    const link =
      /(?<!!)\[([^\]]*)\]\((<[^>]*>|[^)\s]*)(?:\s+["'][^"']*["'])?\)/g;
    for (let m = link.exec(l); m; m = link.exec(l)) {
      if (inside(m.index)) continue;
      links.push({
        text: m[1],
        target: m[2].replace(/^<|>$/g, ""),
        line,
        html: false,
      });
    }
    const refLink = /(?<![!\]])\[([^\]]+)\]\[([^\]]*)\]/g;
    for (let m = refLink.exec(l); m; m = refLink.exec(l)) {
      if (inside(m.index)) continue;
      const target = definitions.get((m[2] || m[1]).toLowerCase());
      if (target) links.push({ text: m[1], target, line, html: false });
    }
    // HTML anchors wrapping images on the same line, then bare images and sources.
    const anchor = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
    const anchored: [number, number, string][] = [];
    for (let m = anchor.exec(l); m; m = anchor.exec(l)) {
      const href = attr(m[0].slice(0, m[0].indexOf(">") + 1), "href");
      if (href !== null) {
        anchored.push([m.index, m.index + m[0].length, href]);
        links.push({ text: inlineText(m[1]), target: href, line, html: true });
      }
    }
    const tag = /<(img|source)\b[^>]*>/gi;
    for (let m = tag.exec(l); m; m = tag.exec(l)) {
      const isImg = m[1].toLowerCase() === "img";
      const src = isImg ? attr(m[0], "src") : attr(m[0], "srcset");
      if (!src) continue;
      const wrap = anchored.find(([a, b]) => m.index >= a && m.index < b);
      images.push({
        alt: isImg ? attr(m[0], "alt") : "",
        src: src.split(/\s+/)[0],
        line,
        html: true,
        ...(wrap ? { href: wrap[2] } : {}),
        ...(isImg ? {} : { media: attr(m[0], "media") ?? undefined }),
      });
    }
  }

  const code: MdCode[] = [];
  let open: { char: string; len: number; lang: string; line: number } | null =
    null;
  let body: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!fenced[i]) {
      if (open) {
        code.push({ ...open, endLine: i, body });
        open = null;
      }
      continue;
    }
    const l = lines[i];
    if (!open) {
      const m = FENCE_OPEN.exec(l);
      open = {
        char: m?.[1][0] ?? "`",
        len: m?.[1].length ?? 3,
        lang: (m?.[2] ?? "").toLowerCase(),
        line: i + 1,
      };
      body = [];
      continue;
    }
    const close = /^\s*(`{3,}|~{3,})\s*$/.exec(l);
    if (close && close[1][0] === open.char && close[1].length >= open.len) {
      code.push({
        lang: open.lang,
        line: open.line,
        endLine: i + 1,
        body,
      });
      open = null;
      continue;
    }
    body.push(l);
  }
  if (open)
    code.push({
      lang: open.lang,
      line: open.line,
      endLine: lines.length,
      body,
    });

  const sections: MdSection[] = [];
  const firstHeading = headings[0]?.line ?? lines.length + 1;
  /** Prose words in a line range, skipping headings and link definitions. */
  const sectionWords = (from: number, to: number) => {
    let n = 0;
    for (let j = from; j <= to; j++) {
      const l = prose[j - 1] ?? "";
      if (headingLines.has(j) || DEF.test(l)) continue;
      n += wordCount(l.replace(/^\s*(?:[-*+]|\d+[.)]|>|\|)\s*/, ""));
    }
    return n;
  };
  sections.push({
    heading: null,
    start: 1,
    end: firstHeading - 1,
    words: sectionWords(1, firstHeading - 1),
  });
  for (const [k, h] of headings.entries()) {
    const next = headings.slice(k + 1).find((x) => x.level <= h.level);
    const end = (next?.line ?? lines.length + 1) - 1;
    sections.push({
      heading: h,
      start: h.line + 1,
      end,
      words: sectionWords(h.line + 1, end),
    });
  }

  const blocks: MdBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (fenced[i]) continue;
    const m = BLOCK.exec(lines[i]);
    if (!m) continue;
    if (!m[1]) blocks.push({ name: m[2], start: i + 1, end: null });
    else {
      const b = [...blocks]
        .reverse()
        .find((x) => x.name === m[2] && x.end === null);
      if (b) b.end = i + 1;
    }
  }

  return {
    lines,
    prose,
    fenced,
    headings,
    images,
    links,
    code,
    sections,
    blocks,
    definitions,
    words: sectionWords(1, lines.length),
    unclosed,
  };
}

/** The section whose heading matches one of the patterns (case-insensitive, whole heading text). */
export function findSection(doc: ParsedReadme, pattern: RegExp) {
  return doc.sections.find((s) => s.heading && pattern.test(s.heading.text));
}
