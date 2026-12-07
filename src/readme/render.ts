import { posix } from "node:path";
import { type BadgeStyle, stackBadges, suggestBadges } from "./badges";
import type { CommandKind, ReadmeFacts } from "./facts";
import { iconUrl, stackIcons } from "./icons";
import type { MdHeading } from "./markdown";

export const README_STYLES = ["minimal", "standard", "full"] as const;
export type ReadmeStyle = (typeof README_STYLES)[number];
/** Managed block names `readme sync` knows how to regenerate. */
export const BLOCK_NAMES = [
  "badges",
  "toc",
  "requirements",
  "install",
  "usage",
  "development",
  "configuration",
  "packages",
  "stack",
  "tree",
  "license",
] as const;
export type BlockName = (typeof BLOCK_NAMES)[number];

export interface RenderOptions {
  style?: ReadmeStyle;
  badgeStyle?: BadgeStyle;
  /** Directory of the README relative to the project root, for relative links. */
  dir?: string;
  stack?: "icons" | "badges" | "none";
}

const rel = (dir: string, target: string) => {
  const r = posix.relative(dir === "." ? "" : dir, target);
  return r || ".";
};
const fence = (lines: string[], lang = "sh") =>
  `\`\`\`${lang}\n${lines.join("\n")}\n\`\`\``;
const block = (name: BlockName, body: string) =>
  `<!-- backstage:readme:${name} -->\n${body.trim()}\n<!-- /backstage:readme:${name} -->`;

const COMMAND_TITLES: Partial<Record<CommandKind, string>> = {
  build: "Build",
  test: "Run the tests",
  lint: "Lint",
  format: "Format",
  typecheck: "Type-check",
  dev: "Start a development server",
};
const cmds = (f: ReadmeFacts, kind: CommandKind) =>
  f.commands.filter((c) => c.kind === kind);

/** Table of contents for H2 (and H3) headings, skipping the title and the TOC heading itself. */
export function renderToc(headings: MdHeading[], depth = 3) {
  const items: string[] = [];
  for (const h of headings) {
    if (h.level < 2 || h.level > depth || !h.slug) continue;
    if (/^(?:table of contents|contents|toc)$/i.test(h.text)) continue;
    items.push(
      `${"  ".repeat(h.level - 2)}- [${h.text.replace(/[[\]]/g, "\\$&")}](#${h.slug})`,
    );
  }
  return items.join("\n");
}

/** Content for one managed block, or null when the facts hold nothing for it. */
export function renderBlock(
  name: BlockName,
  f: ReadmeFacts,
  o: RenderOptions = {},
  headings: MdHeading[] = [],
): string | null {
  const dir = o.dir ?? ".";
  switch (name) {
    case "badges": {
      const b = suggestBadges(f, o.badgeStyle, dir);
      return b.length ? b.map((x) => x.markdown).join("\n") : null;
    }
    case "toc": {
      const t = renderToc(headings);
      return t || null;
    }
    case "requirements": {
      if (!f.requirements.length) return null;
      return f.requirements
        .map((r) => `- ${r.tool}${r.version ? ` \`${r.version}\`` : ""}`)
        .join("\n");
    }
    case "install": {
      const lines: string[] = [];
      if (f.repository)
        lines.push(
          `git clone ${f.repository.url}.git`,
          `cd ${f.repository.repo}`,
        );
      for (const c of cmds(f, "install").filter(
        (c) => !/^go (?:install|get) /.test(c.command),
      ))
        lines.push(c.command);
      const out: string[] = [];
      if (lines.length) out.push(fence(lines));
      const goInstall = cmds(f, "install").filter((c) =>
        /^go (?:install|get) /.test(c.command),
      );
      if (goInstall.length)
        out.push(
          `Or install with Go:\n\n${fence(goInstall.map((c) => c.command))}`,
        );
      return out.length ? out.join("\n\n") : null;
    }
    case "usage": {
      const out: string[] = [];
      const run = [...cmds(f, "run"), ...cmds(f, "dev")];
      if (run.length) out.push(fence(run.slice(0, 3).map((c) => c.command)));
      if (f.bins.length)
        out.push(
          `${f.bins.length === 1 ? "The package installs one command" : `The package installs ${f.bins.length} commands`}; list its options with:\n\n${fence(f.bins.slice(0, 3).map((b) => `${b.name} --help`))}`,
        );
      return out.length ? out.join("\n\n") : null;
    }
    case "development": {
      const parts: string[] = [];
      for (const kind of [
        "build",
        "test",
        "lint",
        "typecheck",
        "format",
      ] as CommandKind[]) {
        const list = cmds(f, kind);
        if (list.length)
          parts.push(
            `${COMMAND_TITLES[kind]}:\n\n${fence(list.map((c) => c.command))}`,
          );
      }
      return parts.length ? parts.join("\n\n") : null;
    }
    case "configuration": {
      if (!f.env.length) return null;
      return [
        `Copy \`${f.env[0].evidence}\` to \`.env\` and set:`,
        "",
        "| Variable | Purpose |",
        "| --- | --- |",
        ...f.env.map((e) => `| \`${e.name}\` | <!-- describe ${e.name} --> |`),
      ].join("\n");
    }
    case "packages": {
      if (!f.workspaces.length) return null;
      return [
        "| Package | Path |",
        "| --- | --- |",
        ...f.workspaces.map(
          (w) =>
            `| ${w.readme ? `[${w.name}](${rel(dir, w.readme)})` : w.name} | \`${w.path}\` |`,
        ),
      ].join("\n");
    }
    case "stack": {
      if (o.stack === "none" || !f.stack.length) return null;
      if (o.stack === "badges") {
        const s = stackBadges(f.stack, o.badgeStyle);
        return s.badges.length
          ? s.badges.map((b) => b.markdown).join(" ")
          : null;
      }
      const { ids } = stackIcons(f.stack);
      if (!ids.length) return null;
      const names = ids.join(", ");
      return `<img src="${iconUrl(ids, { perline: Math.min(ids.length, 12) })}" alt="Tech stack: ${names}">`;
    }
    case "tree":
      return f.tree.length > 1 ? fence(f.tree, "text") : null;
    case "license": {
      if (!f.license.file) return null;
      const link = rel(dir, f.license.file);
      return f.license.spdx
        ? `Released under the [${f.license.spdx} License](${link}).`
        : `See [${posix.basename(f.license.file)}](${link}).`;
    }
  }
}

/**
 * Renders a README from verified facts. Generated regions are wrapped in
 * managed blocks so `readme sync` can refresh them later; prose that needs a
 * human (what the project does, why) is left as an HTML comment, which the
 * audit reports until someone writes it.
 */
export function renderReadme(f: ReadmeFacts, o: RenderOptions = {}) {
  const style = o.style ?? "standard";
  const dir = o.dir ?? ".";
  const B = (name: BlockName) => renderBlock(name, f, o);
  const out: string[] = [];
  const logo = f.assets.logo ? rel(dir, f.assets.logo) : null;
  if (logo && style !== "minimal") {
    const wide = /(?:^|[^a-z])(?:hero|banner)(?:[^a-z]|$)/i.test(
      posix.basename(logo),
    );
    const width = wide ? "100%" : "160";
    const dark = f.assets.logoDark ? rel(dir, f.assets.logoDark) : null;
    out.push(
      dark
        ? `<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="${dark}">\n  <img src="${logo}" alt="${f.name} logo" width="${width}">\n</picture>`
        : `<img src="${logo}" alt="${f.name} logo" width="${width}">`,
    );
  }
  out.push(`# ${f.name}`);
  const badges = B("badges");
  if (badges) out.push(block("badges", badges));
  out.push(
    f.description ??
      `<!-- In one or two sentences: what ${f.name} does, who it is for, and the problem it solves. -->`,
  );
  if (style !== "minimal" && f.assets.screenshots[0])
    out.push(
      `![${f.name} screenshot](${rel(dir, f.assets.screenshots[0])})\n<!-- Replace the alt text with what the screenshot shows. -->`,
    );

  const sections: [string, string | null][] = [];
  const req = B("requirements");
  if (style !== "minimal" && req)
    sections.push(["Requirements", block("requirements", req)]);
  const install = B("install");
  sections.push(["Installation", install ? block("install", install) : null]);
  const usage = B("usage");
  sections.push([
    style === "minimal" ? "Usage" : "Quick start",
    usage
      ? block("usage", usage)
      : `<!-- Show the smallest working example of ${f.name} and its expected output. -->`,
  ]);
  const config = B("configuration");
  if (style !== "minimal" && config)
    sections.push(["Configuration", block("configuration", config)]);
  const dev = B("development");
  if (style !== "minimal" && dev)
    sections.push(["Development", block("development", dev)]);
  const pk = B("packages");
  if (pk) sections.push(["Packages", block("packages", pk)]);
  if (style === "full") {
    const stack = renderBlock("stack", f, { ...o, stack: o.stack ?? "icons" });
    if (stack) sections.push(["Tech stack", block("stack", stack)]);
    const tree = B("tree");
    if (tree) sections.push(["Project structure", block("tree", tree)]);
  }
  const docs: string[] = [];
  if (f.docs.dir) docs.push(`- [Documentation](${rel(dir, f.docs.dir)})`);
  if (f.homepage && /^https:\/\//.test(f.homepage))
    docs.push(`- [Website](${f.homepage})`);
  if (f.docs.examples) docs.push(`- [Examples](${rel(dir, f.docs.examples)})`);
  if (style !== "minimal" && f.community.changelog)
    docs.push(`- [Changelog](${rel(dir, f.community.changelog)})`);
  if (style !== "minimal" && docs.length)
    sections.push(["Documentation", docs.join("\n")]);
  const contrib: string[] = [];
  if (f.community.contributing)
    contrib.push(
      `Read the [contributing guide](${rel(dir, f.community.contributing)}) before opening a pull request.`,
    );
  if (f.community.codeOfConduct)
    contrib.push(
      `This project follows a [code of conduct](${rel(dir, f.community.codeOfConduct)}).`,
    );
  if (contrib.length) sections.push(["Contributing", contrib.join(" ")]);
  if (style !== "minimal" && f.community.security)
    sections.push([
      "Security",
      `Report vulnerabilities as described in the [security policy](${rel(dir, f.community.security)}).`,
    ]);
  const license = B("license");
  if (license) sections.push(["License", block("license", license)]);

  const visible = sections.filter(([, body]) => body !== null) as [
    string,
    string,
  ][];
  if (style === "full" || (style === "standard" && visible.length >= 7)) {
    const toc = visible
      .map(
        ([t]) =>
          `- [${t}](#${t
            .toLowerCase()
            .replace(/[^\p{L}\p{N} -]/gu, "")
            .replace(/ /g, "-")})`,
      )
      .join("\n");
    out.push(`## Table of contents\n\n${block("toc", toc)}`);
  }
  for (const [title, body] of visible) out.push(`## ${title}\n\n${body}`);
  return `${out.join("\n\n")}\n`;
}
