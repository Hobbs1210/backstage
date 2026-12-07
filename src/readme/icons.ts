/**
 * Tech-stack icon rows rendered by the skillicons.dev grammar:
 * `https://skillicons.dev/icons?i=<id,id,…>[&theme=dark|light][&perline=1-50]`.
 * The service renders unknown IDs as empty slots instead of failing, so every
 * ID is validated offline against this vendored list.
 */
export const ICON_HOST = "skillicons.dev";

export const ICON_IDS =
  "ableton,activitypub,actix,adonis,aftereffects,aiscript,alpinejs,anaconda,androidstudio,angular,ansible,apollo,apple,appwrite,arch,arduino,astro,atom,audition,autocad,aws,azul,azure,babel,bash,bevy,bitbucket,blender,bootstrap,bsd,bun,c,cassandra,clion,clojure,cloudflare,cmake,codepen,coffeescript,cpp,crystal,cs,css,cypress,d3,dart,debian,deno,devto,discord,discordbots,discordjs,django,docker,dotnet,dynamodb,eclipse,elasticsearch,electron,elixir,elysia,emacs,ember,emotion,expressjs,fastapi,fediverse,figma,firebase,flask,flutter,forth,fortran,gamemakerstudio,gatsby,gcp,gherkin,git,github,githubactions,gitlab,gmail,godot,golang,gradle,grafana,graphql,gtk,gulp,haskell,haxe,haxeflixel,heroku,hibernate,html,htmx,idea,illustrator,instagram,ipfs,java,javascript,jenkins,jest,jquery,julia,kafka,kali,kotlin,ktor,kubernetes,laravel,latex,less,linkedin,linux,lit,lua,markdown,mastodon,materialui,matlab,maven,mint,misskey,mongodb,mysql,neovim,nestjs,netlify,nextjs,nginx,nim,nix,nodejs,notion,npm,nuxtjs,obsidian,ocaml,octave,opencv,openshift,openstack,p5js,perl,photoshop,php,phpstorm,pinia,pkl,plan9,planetscale,pnpm,postgresql,postman,powershell,premiere,prisma,processing,prometheus,pug,pycharm,python,pytorch,qt,r,rabbitmq,rails,raspberrypi,react,reactivex,redhat,redis,redux,regex,remix,replit,rider,robloxstudio,rocket,rollupjs,ros,ruby,rust,sass,scala,scikitlearn,selenium,sentry,sequelize,sketchup,solidity,solidjs,spotify,spring,sqlite,stackoverflow,styledcomponents,sublime,supabase,svelte,svg,swift,symfony,tailwindcss,tauri,tensorflow,terraform,threejs,twitter,typescript,ubuntu,unity,unrealengine,v,vala,vercel,verilog,vim,visualstudio,vite,vitest,vscode,vscodium,vuejs,vuetify,webassembly,webflow,webpack,webstorm,windicss,windows,wordpress,workers,xd,yarn,yew,zig".split(
    ",",
  );

/** Short names the service accepts in place of canonical IDs. */
export const ICON_ALIASES: Record<string, string> = {
  js: "javascript",
  ts: "typescript",
  py: "python",
  tailwind: "tailwindcss",
  vue: "vuejs",
  nuxt: "nuxtjs",
  go: "golang",
  cf: "cloudflare",
  wasm: "webassembly",
  postgres: "postgresql",
  k8s: "kubernetes",
  next: "nextjs",
  mongo: "mongodb",
  md: "markdown",
  ps: "photoshop",
  ai: "illustrator",
  pr: "premiere",
  ae: "aftereffects",
  scss: "sass",
  sc: "scala",
  net: "dotnet",
  gatsbyjs: "gatsby",
  gql: "graphql",
  vlang: "v",
  amazonwebservices: "aws",
  bots: "discordbots",
  express: "expressjs",
  googlecloud: "gcp",
  mui: "materialui",
  windi: "windicss",
  unreal: "unrealengine",
  nest: "nestjs",
  ktorio: "ktor",
  pwsh: "powershell",
  au: "audition",
  rollup: "rollupjs",
  rxjs: "reactivex",
  rxjava: "reactivex",
  ghactions: "githubactions",
  sklearn: "scikitlearn",
};

/** Icons with separate dark and light artwork; `theme` changes only these. */
export const THEMED_ICONS = new Set(
  "ableton,activitypub,actix,aiscript,alpinejs,anaconda,androidstudio,angular,apple,arch,autocad,aws,azure,bash,bevy,bitbucket,blender,bsd,bun,cassandra,clion,clojure,cloudflare,cmake,codepen,coffeescript,crystal,cypress,d3,dart,debian,deno,devto,discordjs,dynamodb,eclipse,elasticsearch,elixir,elysia,emotion,expressjs,fediverse,figma,firebase,flask,flutter,gcp,gherkin,github,githubactions,gitlab,gmail,godot,gradle,grafana,graphql,gtk,haskell,haxe,haxeflixel,hibernate,htmx,idea,ipfs,java,jenkins,julia,kali,kotlin,ktor,laravel,latex,less,linux,lit,lua,markdown,mastodon,materialui,matlab,maven,mint,misskey,mysql,neovim,nestjs,netlify,nextjs,nim,nix,nodejs,notion,npm,nuxtjs,obsidian,octave,opencv,openstack,php,phpstorm,pinia,pkl,plan9,planetscale,pnpm,postgresql,powershell,processing,pug,pycharm,python,pytorch,qt,r,rabbitmq,raspberrypi,react,reactivex,redhat,redis,regex,remix,replit,rider,rollupjs,ros,scala,scikitlearn,sequelize,sketchup,solidjs,spotify,spring,stackoverflow,sublime,supabase,svg,symfony,tailwindcss,tauri,tensorflow,terraform,threejs,ubuntu,unity,v,vercel,vim,visualstudio,vite,vitest,vscode,vscodium,vuejs,vuetify,webpack,webstorm,windicss,windows,workers,yarn,yew,zig".split(
    ",",
  ),
);

/** Backstage stack IDs (from README facts) → icon IDs, where the icon set has one. */
const STACK_ICON: Record<string, string> = {
  typescript: "typescript",
  javascript: "javascript",
  python: "python",
  go: "golang",
  rust: "rust",
  java: "java",
  kotlin: "kotlin",
  scala: "scala",
  csharp: "cs",
  c: "c",
  cpp: "cpp",
  swift: "swift",
  dart: "dart",
  ruby: "ruby",
  php: "php",
  elixir: "elixir",
  haskell: "haskell",
  clojure: "clojure",
  lua: "lua",
  r: "r",
  julia: "julia",
  perl: "perl",
  bash: "bash",
  powershell: "powershell",
  zig: "zig",
  nim: "nim",
  ocaml: "ocaml",
  solidity: "solidity",
  html: "html",
  css: "css",
  sass: "sass",
  markdown: "markdown",
  graphql: "graphql",
  nodejs: "nodejs",
  bun: "bun",
  deno: "deno",
  npm: "npm",
  pnpm: "pnpm",
  yarn: "yarn",
  react: "react",
  nextjs: "nextjs",
  vue: "vuejs",
  nuxt: "nuxtjs",
  angular: "angular",
  svelte: "svelte",
  solid: "solidjs",
  astro: "astro",
  remix: "remix",
  express: "expressjs",
  elysia: "elysia",
  nestjs: "nestjs",
  tailwind: "tailwindcss",
  vitest: "vitest",
  jest: "jest",
  vite: "vite",
  webpack: "webpack",
  babel: "babel",
  electron: "electron",
  prisma: "prisma",
  postgresql: "postgresql",
  sqlite: "sqlite",
  mysql: "mysql",
  mongodb: "mongodb",
  redis: "redis",
  docker: "docker",
  kubernetes: "kubernetes",
  terraform: "terraform",
  azure: "azure",
  aws: "aws",
  gcp: "gcp",
  githubactions: "githubactions",
  dotnet: "dotnet",
  blazor: "dotnet",
  gradle: "gradle",
  maven: "maven",
  django: "django",
  flask: "flask",
  fastapi: "fastapi",
  pytorch: "pytorch",
  tensorflow: "tensorflow",
  scikitlearn: "scikitlearn",
  flutter: "flutter",
  threejs: "threejs",
  redux: "redux",
  cypress: "cypress",
  cmake: "cmake",
  nginx: "nginx",
  git: "git",
  ansible: "ansible",
  tauri: "tauri",
  laravel: "laravel",
  rails: "rails",
  spring: "spring",
  supabase: "supabase",
  firebase: "firebase",
  cloudflare: "cloudflare",
  vercel: "vercel",
  netlify: "netlify",
  kafka: "kafka",
  rabbitmq: "rabbitmq",
  elasticsearch: "elasticsearch",
  grafana: "grafana",
  prometheus: "prometheus",
  jenkins: "jenkins",
  selenium: "selenium",
  materialui: "materialui",
  bootstrap: "bootstrap",
  jquery: "jquery",
  htmx: "htmx",
  d3: "d3",
  opencv: "opencv",
  unity: "unity",
  godot: "godot",
  webassembly: "webassembly",
  latex: "latex",
  matlab: "matlab",
  verilog: "verilog",
  fortran: "fortran",
};

export interface IconCheck {
  ids: string[];
  unknown: { id: string; suggestion: string | null }[];
  aliases: { alias: string; id: string }[];
  duplicates: string[];
  problems: string[];
}

function near(id: string) {
  let best: string | null = null;
  let score = 3;
  for (const c of ICON_IDS) {
    if (Math.abs(c.length - id.length) > 2) continue;
    const d = distance(id, c);
    if (d < score) {
      score = d;
      best = c;
    }
  }
  return best;
}
function distance(a: string, b: string) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(
        d[j] + 1,
        d[j - 1] + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = t;
    }
  }
  return d[b.length];
}

export const isIconUrl = (src: string) => {
  try {
    return new URL(src).hostname === ICON_HOST;
  } catch {
    return false;
  }
};

/** Validates a skillicons.dev URL: IDs (unknown, aliased, duplicated), theme, and perline. */
export function checkIconUrl(src: string): IconCheck {
  const out: IconCheck = {
    ids: [],
    unknown: [],
    aliases: [],
    duplicates: [],
    problems: [],
  };
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    out.problems.push("URL does not parse");
    return out;
  }
  if (url.protocol !== "https:") out.problems.push("use https");
  if (url.pathname !== "/icons")
    out.problems.push(`path ${url.pathname} is not /icons`);
  const raw = url.searchParams.get("i") ?? url.searchParams.get("icons");
  if (!raw) out.problems.push("missing i= icon list");
  const seen = new Set<string>();
  for (const part of (raw ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)) {
    if (part === "all") {
      out.ids.push(part);
      continue;
    }
    const id = ICON_IDS.includes(part) ? part : ICON_ALIASES[part];
    if (!id) {
      out.unknown.push({ id: part, suggestion: near(part) });
      continue;
    }
    if (id !== part) out.aliases.push({ alias: part, id });
    if (seen.has(id)) out.duplicates.push(id);
    seen.add(id);
    out.ids.push(id);
  }
  const theme = url.searchParams.get("theme") ?? url.searchParams.get("t");
  if (theme !== null && !["dark", "light"].includes(theme))
    out.problems.push(
      `theme '${theme}' is not dark or light (the service answers 400)`,
    );
  const perline = url.searchParams.get("perline");
  if (
    perline !== null &&
    (!/^\d+$/.test(perline) || Number(perline) < 1 || Number(perline) > 50)
  )
    out.problems.push(`perline '${perline}' is outside 1-50`);
  for (const k of url.searchParams.keys())
    if (!["i", "icons", "theme", "t", "perline"].includes(k))
      out.problems.push(`unknown parameter ${k}`);
  return out;
}

/** Icon IDs for a detected stack, in stack order, without duplicates. */
export function stackIcons(stack: string[]) {
  const ids: string[] = [];
  const missing: string[] = [];
  for (const s of stack) {
    const id = STACK_ICON[s] ?? (ICON_IDS.includes(s) ? s : ICON_ALIASES[s]);
    if (!id) missing.push(s);
    else if (!ids.includes(id)) ids.push(id);
  }
  return { ids, missing };
}

/** Builds a skillicons.dev row; rejects unknown IDs instead of rendering blanks. */
export function iconUrl(
  ids: string[],
  options: { theme?: "dark" | "light"; perline?: number } = {},
) {
  const canonical = ids.map((i) => {
    const k = i.trim().toLowerCase();
    const id = ICON_IDS.includes(k) ? k : ICON_ALIASES[k];
    if (!id)
      throw Error(
        `Unknown icon ID '${i}'${near(k) ? `; did you mean ${near(k)}?` : ""}`,
      );
    return id;
  });
  if (!canonical.length) throw Error("Supply at least one icon ID");
  const perline = options.perline;
  if (
    perline !== undefined &&
    (!Number.isInteger(perline) || perline < 1 || perline > 50)
  )
    throw Error("perline must be an integer from 1 to 50");
  const q = [`i=${[...new Set(canonical)].join(",")}`];
  if (options.theme) q.push(`theme=${options.theme}`);
  if (perline) q.push(`perline=${perline}`);
  return `https://${ICON_HOST}/icons?${q.join("&")}`;
}
