import { posix } from "node:path";
import type { ReadmeFacts } from "./facts";

/**
 * Badge URLs in the shields.io grammar, built and checked offline.
 * Static: `https://img.shields.io/badge/<label>-<message>-<color>?<params>`,
 * where in the path `-` is written `--`, `_` is written `__`, a space is `_`
 * or `%20`, and other reserved characters are percent-encoded. The last
 * single-dash segment is always the color.
 */
export const SHIELDS_HOST = "img.shields.io";
export const BADGE_STYLES = [
  "flat",
  "flat-square",
  "plastic",
  "for-the-badge",
  "social",
] as const;
export type BadgeStyle = (typeof BADGE_STYLES)[number];
export const NAMED_COLORS = [
  "brightgreen",
  "green",
  "yellow",
  "yellowgreen",
  "orange",
  "red",
  "blue",
  "grey",
  "gray",
  "lightgrey",
  "lightgray",
  "critical",
  "important",
  "success",
  "informational",
  "inactive",
];
/** Every CSS named color (shields accepts all of them). */
const CSS_COLORS = new Set(
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent".split(
    " ",
  ),
);
const GLOBAL_PARAMS = new Set([
  "style",
  "logo",
  "logoColor",
  "logoSize",
  "label",
  "labelColor",
  "color",
  "cacheSeconds",
  "link",
  "colorA",
  "colorB",
  "maxAge",
  "logoWidth",
]);
/** Route-specific query parameters seen on common dynamic badges. */
const ROUTE_PARAMS = new Set([
  "branch",
  "event",
  "include_prereleases",
  "sort",
  "display_name",
  "filter",
  "flag",
  "registry_uri",
  "tomlFilePath",
  "url",
  "query",
  "message",
  "prefix",
  "suffix",
  "baseUrl",
  "gitlab_url",
  "server",
  "logoPosition",
  "date_order_by",
  "type",
  "color_scheme",
  "search",
  "semver",
  "token",
  "job",
  "label_color",
]);

/** decodeURIComponent that returns its input instead of throwing on a malformed escape such as `95%`. */
export function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function isColor(raw: string) {
  const c = safeDecode(raw).replace(/^#/, "");
  return (
    NAMED_COLORS.includes(c.toLowerCase()) ||
    /^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c) ||
    CSS_COLORS.has(c.toLowerCase()) ||
    /^(?:rgba?|hsla?)\([\d\s.,%]+\)$/i.test(c)
  );
}

/** Escapes badge text for the static-badge path (dashes, underscores, spaces, reserved characters). */
export function escapeBadgeText(text: string) {
  // With an underscore in the text, `_` for a space would be ambiguous next to `__`, so spaces become %20.
  const space = text.includes("_") ? "%20" : "_";
  return text
    .replace(/-/g, "--")
    .replace(/_/g, "__")
    .split(" ")
    .map((part) =>
      encodeURIComponent(part).replace(/'/g, "%27").replace(/%5F/gi, "_"),
    )
    .join(space);
}
/** Reverses `escapeBadgeText` for one path segment. */
export function unescapeBadgeText(segment: string) {
  let s: string;
  try {
    s = decodeURIComponent(segment.replace(/\+/g, "%2B"));
  } catch {
    s = segment;
  }
  return s
    .replace(/__/g, "\0")
    .replace(/_/g, " ")
    .replace(/\0/g, "_")
    .replace(/--/g, "-");
}

/**
 * Splits static-badge content into label, message, and color the way the
 * shields route does (`(?:[^-]|--)*?` `-?` `(?:[^-]|--)*` `-` `(?:[^-.]|--)+`).
 * Returns null when the content cannot match, for example an unescaped dash.
 */
const STATIC_ROUTE = /^((?:[^-]|--)*?)(-?)((?:[^-]|--)*)-((?:[^-.]|--)+)$/;
export function splitStatic(content: string): string[] | null {
  const m = STATIC_ROUTE.exec(content);
  if (!m) return null;
  return m[2] ? [m[1], m[3], m[4]] : [`${m[1]}${m[3]}`, m[4]];
}

export interface StaticBadge {
  label?: string;
  message: string;
  color: string;
  style?: BadgeStyle;
  logo?: string;
  logoColor?: string;
  labelColor?: string;
}
export function staticBadge(b: StaticBadge) {
  if (!b.message.trim()) throw Error("A static badge needs a message");
  if (!isColor(b.color)) throw Error(`Unknown badge color '${b.color}'`);
  const color = b.color.replace(/^#/, "");
  // Text that begins or ends with a dash cannot be split unambiguously in the
  // path, so it goes through the query-string form, which only percent-decodes.
  if ([b.label ?? "", b.message].some((t) => /^-|-$/.test(t))) {
    const q = [
      ...(b.label !== undefined
        ? [`label=${encodeURIComponent(b.label)}`]
        : []),
      `message=${encodeURIComponent(b.message)}`,
      `color=${encodeURIComponent(color)}`,
    ];
    const rest = withParams("", b);
    return `https://${SHIELDS_HOST}/static/v1?${q.join("&")}${rest ? `&${rest.slice(1)}` : ""}`;
  }
  const content = `${b.label !== undefined ? `${escapeBadgeText(b.label)}-` : ""}${escapeBadgeText(b.message)}-${encodeURIComponent(color)}`;
  return withParams(`https://${SHIELDS_HOST}/badge/${content}`, b);
}
function withParams(
  base: string,
  p: { style?: string; logo?: string; logoColor?: string; labelColor?: string },
) {
  const q: string[] = [];
  for (const k of ["style", "logo", "logoColor", "labelColor"] as const) {
    const v = p[k];
    if (typeof v === "string" && v && !(k === "style" && v === "flat"))
      q.push(`${k}=${encodeURIComponent(v)}`);
  }
  return q.length ? `${base}?${q.join("&")}` : base;
}

/**
 * Stack ID → label, brand color, simple-icons logo slug, and logo color.
 * Entries without a slug render without a logo (the icon set dropped those marks).
 */
const STACK_TABLE = `
typescript|TypeScript|3178C6|typescript|white
javascript|JavaScript|F7DF1E|javascript|black
python|Python|3776AB|python|white
go|Go|00ADD8|go|white
rust|Rust|000000|rust|white
java|Java|ED8B00|openjdk|white
kotlin|Kotlin|7F52FF|kotlin|white
scala|Scala|DC322F|scala|white
csharp|C%23|512BD4||white
fsharp|F%23|378BBA|fsharp|white
c|C|A8B9CC|c|black
cpp|C++|00599C|cplusplus|white
swift|Swift|F05138|swift|white
dart|Dart|0175C2|dart|white
ruby|Ruby|CC342D|ruby|white
php|PHP|777BB4|php|white
elixir|Elixir|4B275F|elixir|white
erlang|Erlang|A90533|erlang|white
haskell|Haskell|5D4F85|haskell|white
clojure|Clojure|5881D8|clojure|white
lua|Lua|2C2D72|lua|white
r|R|276DC3|r|white
julia|Julia|9558B2|julia|white
perl|Perl|39457E|perl|white
bash|Bash|4EAA25|gnubash|white
powershell|PowerShell|5391FE||white
zig|Zig|F7A41D|zig|black
nim|Nim|FFE953|nim|black
ocaml|OCaml|EC6813|ocaml|white
solidity|Solidity|363636|solidity|white
html|HTML5|E34F26|html5|white
css|CSS|663399|css|white
sass|Sass|CC6699|sass|white
graphql|GraphQL|E10098|graphql|white
nodejs|Node.js|5FA04E|nodedotjs|white
bun|Bun|000000|bun|white
deno|Deno|70FFAF|deno|black
npm|npm|CB3837|npm|white
pnpm|pnpm|F69220|pnpm|white
yarn|Yarn|2C8EBB|yarn|white
react|React|61DAFB|react|black
nextjs|Next.js|000000|nextdotjs|white
vue|Vue.js|4FC08D|vuedotjs|white
nuxt|Nuxt|00DC82|nuxt|white
angular|Angular|0F0F11|angular|white
svelte|Svelte|FF3E00|svelte|white
solid|Solid|2C4F7C|solid|white
preact|Preact|673AB8|preact|white
astro|Astro|BC52EE|astro|white
remix|Remix|000000|remix|white
express|Express|000000|express|white
elysia|Elysia|7E57C2||white
nestjs|NestJS|E0234E|nestjs|white
fastify|Fastify|000000|fastify|white
hono|Hono|E36002|hono|white
tailwind|Tailwind_CSS|06B6D4|tailwindcss|white
vite|Vite|646CFF|vite|white
webpack|Webpack|8DD6F9|webpack|black
eslint|ESLint|4B32C3|eslint|white
biome|Biome|60A5FA|biome|white
prettier|Prettier|F7B93E|prettier|black
vitest|Vitest|6E9F18|vitest|white
jest|Jest|C21325|jest|white
playwright|Playwright|2EAD33||white
cypress|Cypress|69D3A7|cypress|black
storybook|Storybook|FF4785|storybook|white
electron|Electron|47848F|electron|white
expo|Expo|000020|expo|white
redux|Redux|764ABC|redux|white
trpc|tRPC|2596BE|trpc|white
zod|Zod|3E67B1|zod|white
turborepo|Turborepo|EF4444|turborepo|white
threejs|Three.js|000000|threedotjs|white
prisma|Prisma|2D3748|prisma|white
drizzle|Drizzle|C5F74F|drizzle|black
postgresql|PostgreSQL|4169E1|postgresql|white
mysql|MySQL|4479A1|mysql|white
sqlite|SQLite|003B57|sqlite|white
mssql|SQL_Server|CC2927||white
mongodb|MongoDB|47A248|mongodb|white
redis|Redis|FF4438|redis|white
duckdb|DuckDB|FFF000|duckdb|black
socketio|Socket.io|010101|socketdotio|white
docker|Docker|2496ED|docker|white
kubernetes|Kubernetes|326CE5|kubernetes|white
helm|Helm|0F1689|helm|white
terraform|Terraform|844FBA|terraform|white
azure|Azure|0078D4||white
githubactions|GitHub_Actions|2088FF|githubactions|white
dotnet|.NET|512BD4|dotnet|white
blazor|Blazor|512BD4|blazor|white
gradle|Gradle|02303A|gradle|white
maven|Maven|C71A36|apachemaven|white
cmake|CMake|064F8C|cmake|white
django|Django|092E20|django|white
flask|Flask|000000|flask|white
fastapi|FastAPI|009688|fastapi|white
pytest|Pytest|0A9EDC|pytest|white
pandas|pandas|150458|pandas|white
numpy|NumPy|013243|numpy|white
pytorch|PyTorch|EE4C2C|pytorch|white
tensorflow|TensorFlow|FF6F00|tensorflow|white
scikitlearn|scikit--learn|F7931E|scikitlearn|white
streamlit|Streamlit|FF4B4B|streamlit|white
pydantic|Pydantic|E92063|pydantic|white
sqlalchemy|SQLAlchemy|D71F00|sqlalchemy|white
celery|Celery|37814A|celery|white
jupyter|Jupyter|F37626|jupyter|white
uv|uv|DE5FE9|uv|white
poetry|Poetry|60A5FA|poetry|white
flutter|Flutter|02569B|flutter|white
openapi|OpenAPI|6BA539|openapiinitiative|white
`;
export const STACK_BADGES: Record<
  string,
  { label: string; color: string; logo: string | null; logoColor: string }
> = Object.fromEntries(
  STACK_TABLE.trim()
    .split("\n")
    .map((l) => l.split("|"))
    .map(([id, label, color, logo, logoColor]) => [
      id,
      { label, color, logo: logo || null, logoColor },
    ]),
);

export type BadgeKind =
  | "ci"
  | "coverage"
  | "version"
  | "license"
  | "downloads"
  | "runtime"
  | "security"
  | "docs"
  | "quality"
  | "social"
  | "vanity"
  | "stack"
  | "other";

export interface BadgeInfo {
  service: "shields" | "github-actions" | "skillicons" | "other";
  kind: BadgeKind;
  route: string;
  owner?: string;
  repo?: string;
  workflow?: string;
  registry?: { name: string; package: string };
  staticParts?: { label: string | null; message: string; color: string };
  problems: { code: string; detail: string; fix?: string }[];
}

/** Retired shields routes and dead badge hosts, with the replacement to use. */
const RETIRED: [RegExp, string][] = [
  [
    /^\/github\/workflow\/status\//,
    "Use /github/actions/workflow/status/<owner>/<repo>/<workflow-file>.yml",
  ],
  [
    /^\/codecov\/c\/token\//,
    "Use /codecov/c/github/<owner>/<repo> (tokens do not belong in badge URLs)",
  ],
  [/^\/circleci\/token\//, "Use /circleci/build/<vcs>/<owner>/<repo>"],
  [
    /^\/(?:david|dependabot|lgtm|requires|codeclimate|codeship|cirrus|security-headers|youtube|jira\/issue)\//,
    "The service was retired; remove the badge or replace it with a current signal",
  ],
  [
    /^\/docker\/cloud\//,
    "Use /docker/v/<user>/<repo> or /docker/pulls/<user>/<repo>",
  ],
  [
    /^\/visual-studio-app-center\//,
    "Visual Studio App Center was retired; remove the badge",
  ],
  [/^\/github\/stars\/gists\//, "The gist stars badge was retired; remove it"],
  [
    /^\/(?:clojars|pub)\/vpre\//,
    "Use /<service>/v/<package>?include_prereleases",
  ],
  [
    /^\/travis\//,
    "Travis CI badges for travis-ci.org stopped updating; switch to your current CI's badge",
  ],
];
const LEGACY: [RegExp, string][] = [
  [/^\/github\/release\//, "/github/v/release/<owner>/<repo>"],
  [/^\/github\/tag\//, "/github/v/tag/<owner>/<repo>"],
  [
    /^\/packagist\/vpre\//,
    "/packagist/v/<vendor>/<package>?include_prereleases",
  ],
  [/^\/npm\/dt\//, "/npm/dm/<package> or /npm/dy/<package>"],
];
const DEAD_HOSTS: [RegExp, string][] = [
  [
    /(?:^|\.)travis-ci\.org$/,
    "travis-ci.org shut down in 2021; use your current CI's badge",
  ],
  [
    /(?:^|\.)david-dm\.org$/,
    "david-dm.org is offline; remove the dependency badge",
  ],
  [
    /(?:^|\.)badges\.greenkeeper\.io$/,
    "Greenkeeper was retired; remove the badge",
  ],
  [
    /(?:^|\.)img\.badgesize\.io$/,
    "badgesize.io is unmaintained; use /github/size or /bundlephobia on shields",
  ],
  [
    /(?:^|\.)api\.dependabot\.com$/,
    "The Dependabot badge service was retired; remove it",
  ],
];
const VANITY_HOSTS =
  /(?:^|\.)(?:komarev\.com|hits\.seeyoufarm\.com|visitor-badge\.(?:laobi\.icu|glitch\.me)|visitorbadge\.io|hits\.sh|forthebadge\.com|profile-counter\.glitch\.me|github-readme-stats\.vercel\.app|github-readme-streak-stats\.herokuapp\.com|readme-typing-svg\.(?:herokuapp\.com|demolab\.com)|api\.star-history\.com|starchart\.cc|contrib\.rocks)$/;
const PLACEHOLDER =
  /[{<]\s*(?:user(?:name)?|owner|org|repo(?:sitory)?|project|package|pkg|name|workflow)\s*[}>]|\b(?:your[-_]?(?:user(?:name)?|org|repo|project|package|name)|USERNAME|OWNER|REPO_NAME|YOUR_[A-Z_]+|my[-_](?:user|org|repo|project|package))\b|\/(?:user(?:name)?|owner)\/(?:repo(?:sitory)?|project)\b/;

const REGISTRY_ROUTE: [RegExp, string][] = [
  [
    /^\/npm\/(?:v|l|types|unpacked-size|dw|dm|dy|d18m|dt)\/(@[^/]+\/[^/]+|[^/]+)/,
    "npm",
  ],
  [
    /^\/pypi\/(?:v|pyversions|l|dd|dw|dm|wheel|status|implementation)\/([^/]+)/,
    "pypi",
  ],
  [/^\/pepy\/dt\/([^/]+)/, "pypi"],
  [/^\/crates\/(?:v|d|dv|l|msrv|size)\/([^/]+)/, "crates"],
  [/^\/docsrs\/([^/]+)/, "crates"],
  [/^\/nuget\/(?:v|vpre|dt)\/([^/]+)/, "nuget"],
  [/^\/packagist\/(?:v|dt|dm|l|php-v)\/([^/]+\/[^/]+)/, "packagist"],
  [/^\/gem\/(?:v|dt|dv)\/([^/]+)/, "gem"],
  [/^\/pub\/(?:v|likes|points|popularity)\/([^/]+)/, "pub"],
  [/^\/hexpm\/(?:v|dt|dw|l)\/([^/]+)/, "hex"],
];

function kindOf(route: string, staticLabel: string | null): BadgeKind {
  const r = route.toLowerCase();
  const l = (staticLabel ?? "").toLowerCase();
  if (/^\/badge\//.test(r)) {
    if (/licen[cs]e/.test(l)) return "license";
    if (
      /^(?:node(?:\.js)?|python|rust|go|java|\.net|dotnet|ruby|php|bun|deno|msrv|platform|os)$/.test(
        l,
      )
    )
      return "runtime";
    if (
      /made[ _]with|built[ _]with|powered[ _]by|love|awesome|ask[ _]me|maintained|prs?[ _]welcome|open[ _]source|contributions[ _]welcome/.test(
        `${l} ${r}`,
      )
    )
      return "vanity";
    if (/version|release/.test(l)) return "version";
    if (/docs?|documentation/.test(l)) return "docs";
    if (/build|ci|tests?|status/.test(l)) return "ci";
    if (/coverage/.test(l)) return "coverage";
    if (/chat|discord|slack|twitter|follow|mastodon|x\.com/.test(l))
      return "social";
    return l ? "stack" : "other";
  }
  if (
    /\/(?:actions\/workflow\/status|workflow\/status|circleci|appveyor|azure-devops\/build|gitlab\/pipeline|travis|github\/check-runs|buildkite|jenkins|drone|woodpecker)/.test(
      r,
    )
  )
    return "ci";
  if (
    /^\/(?:codecov|coveralls(?:coverage)?|sonar\/coverage|codeclimate\/coverage)/.test(
      r,
    )
  )
    return "coverage";
  if (
    /\/(?:v|vpre)\/|\/v\/release|\/v\/tag|\/release\/|\/tag\/|maven-central\/v|homebrew\/v|conda\/v|jsr\/v|docker\/v|visual-studio-marketplace\/v|open-vsx\/v/.test(
      r,
    )
  )
    return "version";
  if (/\/(?:l|license)\//.test(r)) return "license";
  if (
    /\/(?:dt|dd|dw|dm|dy|d18m|d|downloads|downloads-pre|pulls|installs)\//.test(
      r,
    )
  )
    return "downloads";
  if (
    /^\/(?:node\/v|pypi\/pyversions|crates\/msrv|github\/go-mod|python\/required-version)/.test(
      r,
    )
  )
    return "runtime";
  if (/^\/(?:ossf-scorecard|cii|snyk|security)/.test(r)) return "security";
  if (/^\/(?:readthedocs|docsrs)/.test(r)) return "docs";
  if (/^\/(?:codacy|codefactor|sonar|scrutinizer|deepscan)/.test(r))
    return "quality";
  if (
    /^\/github\/(?:stars|forks|watchers|followers|sponsors|contributors)|^\/(?:discord|twitter|mastodon|reddit|youtube)\//.test(
      r,
    )
  )
    return "social";
  return "other";
}

/** Classifies and validates one badge image URL. Returns null for images that are not badges. */
export function inspectBadge(src: string): BadgeInfo | null {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const problems: BadgeInfo["problems"] = [];
  if (PLACEHOLDER.test(safeDecode(src)))
    problems.push({
      code: "placeholder",
      detail:
        "URL still holds a template placeholder (user, owner, repo, or package)",
    });
  if (/[?&](?:token|access_token|private_token)=/i.test(url.search))
    problems.push({
      code: "token",
      detail: "Badge URL carries a token; README images are public",
      fix: "Remove the token and use the public badge route",
    });
  for (const [rx, fix] of DEAD_HOSTS)
    if (rx.test(host))
      return {
        service: "other",
        kind: "ci",
        route: url.pathname,
        problems: [
          ...problems,
          { code: "retired", detail: `${host} no longer serves badges`, fix },
        ],
      };
  if (VANITY_HOSTS.test(host))
    return { service: "other", kind: "vanity", route: url.pathname, problems };
  if (url.protocol !== "https:")
    problems.push({
      code: "insecure",
      detail: "Badge loads over http",
      fix: "Use https",
    });

  // GitHub's native Actions badge.
  const gh =
    /^\/([\w.-]+)\/([\w.-]+)\/(actions\/)?workflows\/([^/]+)\/badge\.svg$/.exec(
      url.pathname,
    );
  if (host === "github.com" && gh) {
    if (!gh[3])
      problems.push({
        code: "legacy",
        detail: "Workflow-name badge form is legacy",
        fix: `https://github.com/${gh[1]}/${gh[2]}/actions/workflows/<file>.yml/badge.svg`,
      });
    return {
      service: "github-actions",
      kind: "ci",
      route: url.pathname,
      owner: gh[1],
      repo: gh[2],
      workflow: gh[3] ? safeDecode(gh[4]) : undefined,
      problems,
    };
  }
  if (host !== SHIELDS_HOST && host !== "shields.io") {
    if (/(?:^|\.)codecov\.io$/.test(host))
      return {
        service: "other",
        kind: "coverage",
        route: url.pathname,
        problems,
      };
    if (
      /(?:^|\.)(?:badge\.fury\.io|badgen\.net|pkg\.go\.dev|goreportcard\.com|deps\.rs|api\.securityscorecards\.dev|bestpractices\.coreinfrastructure\.org|app\.netlify\.com|readthedocs\.org)$/.test(
        host,
      )
    )
      return {
        service: "other",
        kind: /pkg\.go\.dev|fury/.test(host)
          ? "version"
          : /readthedocs/.test(host)
            ? "docs"
            : /scorecard|bestpractices/.test(host)
              ? "security"
              : /goreportcard/.test(host)
                ? "quality"
                : "other",
        route: url.pathname,
        problems,
      };
    return null;
  }

  const path = url.pathname.replace(/\.(?:svg|png|json)$/, "");
  if (/\s/.test(src))
    problems.push({
      code: "unencoded",
      detail: "URL holds a raw space, so Markdown does not render the image",
      fix: "Write spaces as _ or %20",
    });
  let staticParts: BadgeInfo["staticParts"];
  if (path.startsWith("/badge/")) {
    const content = path.slice(7);
    const parts = splitStatic(content);
    if (!parts) {
      // Count single dashes to tell an unescaped dash from a missing segment.
      const singles = content.replace(/--/g, "").split("-").length;
      problems.push(
        singles > 3
          ? {
              code: "unescaped-dash",
              detail: `Static badge has ${singles} dash-separated segments; a literal dash must be written --`,
              fix: "Escape dashes in label and message as --",
            }
          : {
              code: "malformed",
              detail:
                "Static badge needs <label>-<message>-<color> or <message>-<color>",
            },
      );
    } else {
      const color = parts.at(-1) ?? "";
      if (!isColor(color))
        problems.push({
          code: "color",
          detail: `'${safeDecode(color)}' is not a named, hex, or CSS color`,
          fix: `Use one of ${NAMED_COLORS.slice(0, 9).join(", ")} or a hex value`,
        });
      staticParts = {
        label: parts.length === 3 ? unescapeBadgeText(parts[0]) : null,
        message: unescapeBadgeText(parts.at(-2) ?? ""),
        color: safeDecode(color),
      };
    }
  } else if (path.startsWith("/static/v1")) {
    staticParts = {
      label: url.searchParams.get("label"),
      message: url.searchParams.get("message") ?? "",
      color: url.searchParams.get("color") ?? "lightgrey",
    };
  }
  for (const [rx, fix] of RETIRED)
    if (rx.test(path))
      problems.push({
        code: "retired",
        detail: `Route ${path.split("/").slice(0, 3).join("/")} is retired and renders an error badge`,
        fix,
      });
  for (const [rx, fix] of LEGACY)
    if (rx.test(path))
      problems.push({
        code: "legacy",
        detail: "Route redirects to a newer form",
        fix: `Use ${fix}`,
      });
  const style = url.searchParams.get("style");
  if (style !== null && !(BADGE_STYLES as readonly string[]).includes(style))
    problems.push({
      code: "style",
      detail: `style=${style} is not one of ${BADGE_STYLES.join(", ")} and silently falls back to flat`,
    });
  for (const k of ["color", "labelColor", "logoColor", "colorA", "colorB"]) {
    const v = url.searchParams.get(k);
    if (v !== null && !isColor(v))
      problems.push({
        code: "color",
        detail: `${k}=${v} is not a valid color`,
      });
  }
  if (url.searchParams.has("link"))
    problems.push({
      code: "link-param",
      detail:
        "link= only works when the badge is embedded with <object>; in Markdown and <img> it does nothing",
      fix: "Wrap the image in a Markdown link instead",
    });
  for (const k of url.searchParams.keys())
    if (!GLOBAL_PARAMS.has(k) && !ROUTE_PARAMS.has(k))
      problems.push({
        code: "unknown-param",
        detail: `Unknown query parameter ${k}`,
      });

  const info: BadgeInfo = {
    service: "shields",
    kind: kindOf(path, staticParts?.label ?? null),
    route: path,
    problems,
    ...(staticParts ? { staticParts } : {}),
  };
  const ghAction =
    /^\/github\/actions\/workflow\/status\/([\w.-]+)\/([\w.-]+)\/([^/]+)/.exec(
      path,
    );
  if (ghAction) {
    info.owner = ghAction[1];
    info.repo = ghAction[2];
    info.workflow = safeDecode(ghAction[3]);
  } else {
    // Known GitHub routes only: an unknown noun must never be read as an owner.
    const known = GITHUB_ROUTE.exec(path);
    if (known) {
      info.owner = known[1];
      info.repo = known[2];
    }
  }
  const decoded = safeDecode(path);
  for (const [rx, name] of REGISTRY_ROUTE) {
    const m = rx.exec(decoded);
    if (m) info.registry = { name, package: m[1] };
  }
  return info;
}

/** shields GitHub routes whose next two segments are owner and repository. */
const GITHUB_ROUTE =
  /^\/github\/(?:v\/(?:release|tag)|license|stars|forks|watchers|last-commit|commit-activity\/(?:t|y|m|4w|w)|issues(?:-closed|-raw|-pr|-pr-closed|-pr-raw)?|issues-search|contributors(?:-anon)?|all-contributors|downloads(?:-pre)?|languages\/(?:top|count|code-size)|repo-size|code-size|size|package-json\/[\w-]+|manifest-json\/[\w-]+|check-runs|checks-status|go-mod\/go-version|release-date(?:-pre)?|tag-date|commits-since|commits-difference|deployments|created-at|discussions(?:-search)?|milestones\/[\w-]+|directory-file-count|labels|search|hacktoberfest\/\d+)\/([\w.-]+)\/([\w.-]+)(?:\/|$)/;

export const isBadgeHost = (src: string) => inspectBadge(src) !== null;

export interface SuggestedBadge {
  kind: BadgeKind;
  alt: string;
  image: string;
  link: string | null;
  evidence: string;
  /** `unverified` when the badge assumes something offline checks cannot prove (such as publication). */
  confidence: "high" | "medium";
  markdown: string;
}

function md(alt: string, image: string, link: string | null) {
  return link ? `[![${alt}](${image})](${link})` : `![${alt}](${image})`;
}
const registryPage: Record<string, (n: string) => string> = {
  npm: (n) => `https://www.npmjs.com/package/${n}`,
  pypi: (n) => `https://pypi.org/project/${n}/`,
  crates: (n) => `https://crates.io/crates/${n}`,
  nuget: (n) => `https://www.nuget.org/packages/${n}`,
  packagist: (n) => `https://packagist.org/packages/${n}`,
  gem: (n) => `https://rubygems.org/gems/${n}`,
  pub: (n) => `https://pub.dev/packages/${n}`,
  hex: (n) => `https://hex.pm/packages/${n}`,
  go: (n) => `https://pkg.go.dev/${n}`,
};
const registryRoute: Record<string, string> = {
  npm: "npm/v",
  pypi: "pypi/v",
  crates: "crates/v",
  nuget: "nuget/v",
  packagist: "packagist/v",
  gem: "gem/v",
  pub: "pub/v",
  hex: "hexpm/v",
};
const RUNTIME_BADGE: Record<string, [string, string, string]> = {
  "Node.js": ["node", "339933", "nodedotjs"],
  Bun: ["bun", "000000", "bun"],
  Deno: ["deno", "000000", "deno"],
  Python: ["python", "3776AB", "python"],
  Rust: ["rust", "000000", "rust"],
  Go: ["go", "00ADD8", "go"],
  Java: ["java", "ED8B00", "openjdk"],
  ".NET SDK": [".NET", "512BD4", "dotnet"],
  Ruby: ["ruby", "CC342D", "ruby"],
  PHP: ["php", "777BB4", "php"],
  Elixir: ["elixir", "4B275F", "elixir"],
  Swift: ["swift", "F05138", "swift"],
  Dart: ["dart", "0175C2", "dart"],
  Flutter: ["flutter", "02569B", "flutter"],
};

/**
 * Badges backed by project evidence, in signal order: CI, version, license,
 * runtime. Each names the file that justifies it. Badges for registries carry
 * medium confidence because publication cannot be proven offline.
 */
export function suggestBadges(
  facts: ReadmeFacts,
  style: BadgeStyle = "flat",
  /** Directory of the README the badges go into, for relative links. */
  dir = ".",
): SuggestedBadge[] {
  const out: SuggestedBadge[] = [];
  const add = (b: Omit<SuggestedBadge, "markdown">) =>
    out.push({ ...b, markdown: md(b.alt, b.image, b.link) });
  const repo = facts.repository;
  const s = style === "flat" ? "" : `?style=${style}`;
  if (repo?.host === "github.com")
    for (const w of facts.workflows
      .filter((w) => w.defaultBranch)
      .slice(0, 2)) {
      const file = w.file.split("/").pop() as string;
      add({
        kind: "ci",
        alt: `${w.name} status`,
        image: `https://${SHIELDS_HOST}/github/actions/workflow/status/${repo.owner}/${repo.repo}/${encodeURIComponent(file)}${s}${s ? "&" : "?"}label=${encodeURIComponent(w.name)}`,
        link: `${repo.url}/actions/workflows/${file}`,
        evidence: w.file,
        confidence: "high",
      });
    }
  for (const p of facts.packages.slice(0, 2)) {
    if (p.registry === "go") {
      add({
        kind: "docs",
        alt: "Go Reference",
        image: `https://pkg.go.dev/badge/${p.name}.svg`,
        link: registryPage.go(p.name),
        evidence: p.evidence,
        confidence: "medium",
      });
      continue;
    }
    add({
      kind: "version",
      alt: `${p.registry} version`,
      image: `https://${SHIELDS_HOST}/${registryRoute[p.registry]}/${p.name
        .split("/")
        .map((seg) => encodeURIComponent(seg).replace(/^%40/, "@"))
        .join("/")}${s}`,
      link: registryPage[p.registry](p.name),
      evidence: p.evidence,
      confidence: "medium",
    });
  }
  if (facts.license.spdx && facts.license.file)
    add({
      kind: "license",
      alt: `License: ${facts.license.spdx}`,
      image: staticBadge({
        label: "license",
        message: facts.license.spdx,
        color: "blue",
        style,
      }),
      link:
        posix.relative(dir === "." ? "" : dir, facts.license.file) ||
        facts.license.file,
      evidence: facts.license.file,
      confidence: "high",
    });
  for (const r of facts.requirements) {
    const meta = RUNTIME_BADGE[r.tool];
    if (!meta || !r.version || out.some((b) => b.kind === "runtime")) continue;
    add({
      kind: "runtime",
      alt: `${r.tool} ${r.version}`,
      image: staticBadge({
        label: meta[0],
        message: r.version,
        color: meta[1],
        logo: meta[2],
        logoColor: "white",
        style,
      }),
      link: null,
      evidence: r.evidence,
      confidence: "high",
    });
  }
  return out;
}

/** Static tech-stack badges for stack IDs that have a catalog entry. */
export function stackBadges(stack: string[], style: BadgeStyle = "flat") {
  const badges: { id: string; markdown: string; image: string }[] = [];
  const missing: string[] = [];
  for (const id of stack) {
    const e = STACK_BADGES[id];
    if (!e) {
      missing.push(id);
      continue;
    }
    // Labels are stored pre-escaped (C%23, Tailwind_CSS, scikit--learn).
    const image = withParams(
      `https://${SHIELDS_HOST}/badge/${e.label}-${e.color}`,
      {
        style,
        logo: e.logo ?? undefined,
        logoColor: e.logo ? e.logoColor : undefined,
      },
    );
    badges.push({
      id,
      image,
      markdown: `![${unescapeBadgeText(e.label)}](${image})`,
    });
  }
  return { badges, missing };
}
