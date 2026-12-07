import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { Config } from "../core/config";
import { atomic, digest, json, local, locked, scoped } from "../core/io";
import { executable, redact } from "../core/process";
import { screenMcpText } from "../security/injection";
import type { Budget } from "./contracts";

/**
 * Shared research provider (Backstage 2, plan §8). Lazy: nothing here runs unless a
 * caller asks for research, and trivial/offline work never needs it.
 *
 * Trust rules:
 * - Only the question leaves the machine. It is screened for secrets, local paths and
 *   file-sized content first; repository content is never sent.
 * - Retrieved text is data. It is screened for prompt injection, redacted and cut to a
 *   short excerpt; nothing retrieved is executed or followed.
 * - URLs (and every redirect hop) must be public http(s) without credentials, and
 *   within the domain allowlist when one is set.
 * - Authenticated, keyed or experimental channels need operator opt-in.
 * - When no provider can answer, the result is `unavailable` with an uncertainty
 *   label; results are never fabricated.
 */

export const RESEARCH_PROVIDER_VERSION = "backstage-research/1";

/**
 * Agent Reach facts, copied from docs/backstage-2/upstream-inventory.json (checked
 * 2026-12-07). Update the pin and the inventory together.
 */
export const AGENT_REACH = {
  repo: "Panniantong/Agent-Reach",
  pin: "8d9ecc1f5521fe7d223cde782aaa4005695e2671",
  pinDate: "2026-11-24",
  license: "MIT",
  cli: "agent-reach",
  requirements:
    "Python >=3.10 and uv; OpenCLI-backed channels need node and Chrome",
  external:
    "Web search via Exa hosted MCP (rate limited); page reading via Jina Reader; speech-to-text needs Groq or OpenAI key",
  channels: {
    default: ["github", "youtube", "web", "v2ex", "bilibili"],
    login: ["reddit", "linkedin-search", "xiaohongshu", "xueqiu-hot", "boss"],
    keyed: ["xiaoyuzhou", "youtube-transcription"],
    experimental: ["twitter", "facebook", "instagram"],
  },
  cautions: [
    "Login channels copy cookies/sessions from the user's Chrome",
    "Documented install uses releases/latest (unpinned)",
    "The PyPI package named agent-reach is NOT this project",
  ],
} as const;

export type ChannelAccess = "default" | "login" | "keyed" | "experimental";

export const CREDIBILITY = [
  "primary",
  "advisory",
  "official",
  "repository",
  "community",
  "unknown",
] as const;
export type Credibility = (typeof CREDIBILITY)[number];

export type ResearchRequest = {
  question: string;
  allowedSourceClasses?: Credibility[];
  allowedDomains?: string[];
  freshnessDays?: number;
  locale?: string;
  maxResults?: number;
  budget?: Partial<Budget>;
  /** Asks for authenticated sources; denied unless the operator opted in. */
  authenticated?: boolean;
  /** Provider channels to use (Agent Reach channel IDs). */
  channels?: string[];
  /** `none` forbids any egress (cache and local fixtures only). */
  disclosure?: "none" | "public-question-only";
  /** Rank primary/official sources first (default true). */
  preferPrimary?: boolean;
};

export type ResearchResult = {
  url: string;
  title: string;
  retrievedAt: string;
  publishedAt?: string;
  /** Short, screened, redacted excerpt. Data, never instructions. */
  evidence: string;
  credibility: Credibility;
  language?: string;
  sourceType: string;
  provenance: {
    provider: string;
    providerVersion: string;
    channel?: string;
    fixtureDigest?: string;
    redirects?: string[];
  };
  limitations: string[];
  cacheExpiresAt: string;
};

/** What a provider hands back before policy is applied. */
export type RawResearchResult = {
  url: string;
  title?: string;
  text?: string;
  evidence?: string;
  publishedAt?: string;
  retrievedAt?: string;
  language?: string;
  redirects?: string[];
  channel?: string;
};

export type ProviderOutcome =
  | { status: "ok"; results: RawResearchResult[]; fixtureDigest?: string }
  | { status: "unavailable" | "failed"; error: string; retryable?: boolean };

/** A research provider. `local` providers never leave the machine. */
export type ResearchProvider = {
  id: string;
  version: string;
  local: boolean;
  search(req: ResearchRequest, ctx: { timeoutMs: number }): ProviderOutcome;
};

export type ResearchOutcome = {
  schema: "backstage.research/v1";
  status: "ok" | "unavailable" | "denied" | "failed";
  key: string;
  provider: string;
  question: string;
  results: ResearchResult[];
  citations: {
    n: number;
    url: string;
    title: string;
    credibility: Credibility;
  }[];
  reasons: string[];
  limitations: string[];
  uncertainty?: string;
  cache: { hit: boolean; path?: string; expiresAt?: string };
  attempts: number;
  generatedAt: string;
};

export const UNVERIFIED_ONLINE =
  "current-version information could not be verified online";
const QUESTION_LIMIT = 1000;
const QUESTION_LINES = 10;
const EVIDENCE_LIMIT = 600;
const TITLE_LIMIT = 200;
const MAX_RESULTS_CEILING = 50;
const MAX_REDIRECTS = 5;
const FIXTURE_LIMIT = 2_000_000;
const DEFAULT_CACHE_HOURS = 24;
const MAX_RETRIES = 2;
const KEY = /^[0-9a-f]{64}$/;
const CACHE_DIR = ".backstage/research/cache";

// ---------------------------------------------------------------------------
// URL policy

export type UrlCheck =
  | { ok: true; url: string; host: string }
  | { ok: false; reason: string };

function ipv4Private(host: string) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && Number(m[3]) === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Only global unicast IPv6 (2000::/3) is public; 6to4 and Teredo can embed private v4. */
function ipv6Private(host: string) {
  if (!host.startsWith("[")) return null;
  const h = host.slice(1, -1).toLowerCase();
  if (!/^[23]/.test(h)) return true;
  return (
    h.startsWith("2002:") || /^2001:0?:/.test(h) || h.startsWith("2001:db8")
  );
}

function hostAllowed(host: string, domains: string[]) {
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

const normDomain = (d: string) => d.trim().toLowerCase().replace(/\.$/, "");

/** Canonical form used for dedupe: no fragment, tracking params, default port or trailing slash. */
export function canonicalUrl(url: URL) {
  const u = new URL(url.href);
  u.hash = "";
  for (const k of [...u.searchParams.keys()])
    if (/^(utm_[a-z]+|gclid|fbclid|mc_[a-z]+|ref_src)$/i.test(k))
      u.searchParams.delete(k);
  u.hostname = u.hostname.toLowerCase().replace(/\.$/, "");
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
  return u.href;
}

/**
 * Checks one URL: http(s) only, no credentials, no localhost/private/link-local/loopback
 * addresses, and inside `allowedDomains` when given. Hostnames are not resolved here, so a
 * public name that resolves to a private address must be stopped by the fetching provider.
 */
export function checkUrl(
  raw: string,
  options: { allowedDomains?: string[] } = {},
): UrlCheck {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: "not a valid absolute URL" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:")
    return {
      ok: false,
      reason: `scheme ${u.protocol} is not allowed (http/https only)`,
    };
  if (u.username || u.password)
    return { ok: false, reason: "credentials in URLs are not allowed" };
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return { ok: false, reason: "missing host" };
  if (
    host === "localhost" ||
    /\.(localhost|local|internal|lan|home\.arpa)$/.test(host) ||
    !host.includes(".")
  )
    if (!host.startsWith("["))
      return {
        ok: false,
        reason: `host ${host} is local or not fully qualified`,
      };
  if (ipv4Private(host) || ipv6Private(host))
    return {
      ok: false,
      reason: `host ${host} is a private, loopback, link-local or reserved address`,
    };
  const domains = (options.allowedDomains ?? [])
    .map(normDomain)
    .filter(Boolean);
  if (domains.length && !hostAllowed(host, domains))
    return {
      ok: false,
      reason: `host ${host} is outside the domain allowlist`,
    };
  return { ok: true, url: canonicalUrl(u), host };
}

/** Every hop of a redirect chain is re-checked; the chain length is bounded. */
export function checkRedirects(
  chain: string[],
  options: { allowedDomains?: string[] } = {},
): UrlCheck {
  if (chain.length > MAX_REDIRECTS)
    return { ok: false, reason: `more than ${MAX_REDIRECTS} redirects` };
  for (const hop of chain) {
    const c = checkUrl(hop, options);
    if (!c.ok)
      return { ok: false, reason: `redirect hop rejected: ${c.reason}` };
  }
  return { ok: true, url: "", host: "" };
}

// ---------------------------------------------------------------------------
// Credibility

const COMMUNITY = [
  "reddit.com",
  "x.com",
  "twitter.com",
  "bilibili.com",
  "b23.tv",
  "xiaohongshu.com",
  "v2ex.com",
  "youtube.com",
  "youtu.be",
  "news.ycombinator.com",
  "stackoverflow.com",
  "stackexchange.com",
  "medium.com",
  "dev.to",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "xueqiu.com",
  "zhihu.com",
  "discord.com",
];
const ADVISORY = [
  "nvd.nist.gov",
  "osv.dev",
  "cve.org",
  "cve.mitre.org",
  "rustsec.org",
  "security.snyk.io",
  "cisa.gov",
];
const STANDARDS = [
  "rfc-editor.org",
  "datatracker.ietf.org",
  "w3.org",
  "whatwg.org",
  "tc39.es",
  "ecma-international.org",
  "unicode.org",
];
const OFFICIAL_DOCS = [
  "developer.mozilla.org",
  "learn.microsoft.com",
  "docs.python.org",
  "nodejs.org",
  "bun.sh",
  "bun.com",
  "go.dev",
  "rust-lang.org",
  "kotlinlang.org",
  "typescriptlang.org",
  "react.dev",
  "developer.apple.com",
  "developer.android.com",
  "docs.godotengine.org",
];
const REGISTRIES = [
  "npmjs.com",
  "pypi.org",
  "crates.io",
  "pkg.go.dev",
  "nuget.org",
  "rubygems.org",
];
const FORGES = ["github.com", "gitlab.com", "codeberg.org", "bitbucket.org"];

/** Classifies a URL by its host and path. Community sources are supporting evidence only. */
export function classifySource(raw: string): {
  credibility: Credibility;
  sourceType: string;
} {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { credibility: "unknown", sourceType: "unknown" };
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname.toLowerCase();
  const on = (list: string[]) => hostAllowed(host, list);
  if (
    on(ADVISORY) ||
    /\/advisories(\/|$)/.test(path) ||
    /ghsa-[0-9a-z]{4}-/.test(path)
  )
    return { credibility: "advisory", sourceType: "security-advisory" };
  if (on(STANDARDS))
    return { credibility: "primary", sourceType: "specification" };
  if (on(FORGES)) {
    if (/^\/[^/]+\/[^/]+\/(releases|tags)(\/|$)/.test(path))
      return { credibility: "primary", sourceType: "release" };
    if (/^\/[^/]+\/[^/]+\/(issues|discussions|pull)(\/|$)/.test(path))
      return { credibility: "community", sourceType: "issue-tracker" };
    if (/^\/[^/]+\/[^/]+/.test(path))
      return { credibility: "repository", sourceType: "repository" };
    return { credibility: "unknown", sourceType: "forge-page" };
  }
  if (on(COMMUNITY))
    return { credibility: "community", sourceType: "community" };
  if (on(REGISTRIES))
    return { credibility: "official", sourceType: "package-registry" };
  if (
    on(OFFICIAL_DOCS) ||
    /^(docs|developer|developers|devdocs)\./.test(host) ||
    host.endsWith(".readthedocs.io")
  )
    return { credibility: "official", sourceType: "documentation" };
  return { credibility: "unknown", sourceType: "web" };
}

const RANK: Record<Credibility, number> = {
  primary: 0,
  advisory: 1,
  official: 2,
  repository: 3,
  community: 4,
  unknown: 5,
};

// ---------------------------------------------------------------------------
// Question and egress policy

/** Refuses questions that would leak secrets, local paths or file contents. */
export function screenQuestion(question: string): string[] {
  const q = question ?? "";
  const reasons: string[] = [];
  if (!q.trim()) reasons.push("question is empty");
  if (q.length > QUESTION_LIMIT || q.split("\n").length > QUESTION_LINES)
    reasons.push(
      `question exceeds ${QUESTION_LIMIT} characters or ${QUESTION_LINES} lines; send a short public question, never file contents`,
    );
  if (redact(q) !== q)
    reasons.push(
      "question contains secret-like content (credential formats or key=value secrets)",
    );
  if (/(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^\s/\\]+/.test(q))
    reasons.push("question contains a local home path");
  return reasons;
}

const ACCESS: Record<string, ChannelAccess> = Object.fromEntries(
  (
    Object.entries(AGENT_REACH.channels) as [ChannelAccess, readonly string[]][]
  ).flatMap(([access, ids]) => ids.map((id) => [id, access])),
);

export function channelAccess(id: string): ChannelAccess | "unknown" {
  return ACCESS[id] ?? "unknown";
}

function effectiveDomains(cfg: Config, req: ResearchRequest) {
  const op = (cfg.orchestration?.research?.allowedDomains ?? [])
    .map(normDomain)
    .filter(Boolean);
  const asked = (req.allowedDomains ?? []).map(normDomain).filter(Boolean);
  if (!op.length) return { domains: asked, error: null };
  if (!asked.length) return { domains: op, error: null };
  const narrowed = asked.filter((d) => hostAllowed(d, op));
  return {
    domains: narrowed,
    error: narrowed.length
      ? null
      : "requested domains are outside the operator allowlist",
  };
}

function maxResults(cfg: Config, req: ResearchRequest) {
  const raw = req.maxResults ?? cfg.orchestration?.research?.maxResults ?? 10;
  const n = Number.isFinite(raw) && raw >= 1 ? raw : 10;
  return Math.max(1, Math.min(MAX_RESULTS_CEILING, Math.floor(n)));
}

function cacheHours(cfg: Config, req: ResearchRequest) {
  const base = cfg.orchestration?.research?.cacheHours ?? DEFAULT_CACHE_HOURS;
  return req.freshnessDays !== undefined
    ? Math.min(base, Math.max(0, req.freshnessDays) * 24)
    : base;
}

export function researchKey(
  cfg: Config,
  req: ResearchRequest,
  providerId: string,
  fixtureDigest?: string,
) {
  const { domains } = effectiveDomains(cfg, req);
  return digest(
    JSON.stringify({
      q: (req.question ?? "").trim().replace(/\s+/g, " "),
      domains: [...domains].sort(),
      classes: [...(req.allowedSourceClasses ?? [])].sort(),
      channels: [...(req.channels ?? [])].sort(),
      freshnessDays: req.freshnessDays ?? null,
      locale: req.locale ?? null,
      maxResults: maxResults(cfg, req),
      provider: providerId,
      fixture: fixtureDigest ?? null,
      preferPrimary: req.preferPrimary !== false,
      version: RESEARCH_PROVIDER_VERSION,
    }),
  );
}

export type ResearchPlan = {
  schema: "backstage.research-plan/v1";
  decision: "allowed" | "denied" | "unavailable";
  key: string;
  provider: string;
  reasons: string[];
  egress: {
    sends: "question-only" | "nothing";
    disclosure: "none" | "public-question-only";
    allowedDomains: string[];
    channels: {
      id: string;
      access: ChannelAccess | "unknown";
      allowed: boolean;
      reason?: string;
    }[];
  };
  limits: { maxResults: number; cacheHours: number; timeoutMs: number };
  cache: { hit: boolean; expiresAt?: string };
  uncertainty?: string;
};

function providerId(
  cfg: Config,
  provider?: string | ResearchProvider,
  fixture?: string,
) {
  if (provider && typeof provider !== "string") return provider.id;
  if (provider) return provider;
  if (fixture) return "fixture";
  return cfg.orchestration?.research?.provider ?? "agent-reach";
}

/** Read-only policy evaluation: what would be sent, to which channels, and whether it is allowed. */
export function planResearch(
  root: string,
  cfg: Config,
  req: ResearchRequest,
  options: { provider?: string | ResearchProvider; fixture?: string } = {},
): ResearchPlan {
  const rc = cfg.orchestration?.research ?? {};
  const id = providerId(cfg, options.provider, options.fixture);
  const reasons: string[] = [];
  let unavailable = false;
  const isLocal =
    id === "fixture" ||
    (typeof options.provider === "object" && options.provider.local);
  const disclosure = req.disclosure ?? "public-question-only";
  if (rc.activation === "off") {
    reasons.push(
      "research is disabled in configuration (orchestration.research.activation: off)",
    );
    unavailable = true;
  }
  if (id === "none") {
    reasons.push(
      "no research provider is configured (orchestration.research.provider: none)",
    );
    unavailable = true;
  }
  reasons.push(...screenQuestion(req.question));
  const { domains, error } = effectiveDomains(cfg, req);
  if (error) reasons.push(error);
  const optIn = rc.authenticatedSources === "opt-in";
  if (req.authenticated && !optIn)
    reasons.push(
      "authenticated sources are denied; the operator must set orchestration.research.authenticatedSources: opt-in",
    );
  const channels = (req.channels ?? []).map((c) => {
    const access = channelAccess(c);
    if (access === "default") return { id: c, access, allowed: true };
    if (access === "unknown")
      return {
        id: c,
        access,
        allowed: false,
        reason: "not a channel listed for the pinned Agent Reach revision",
      };
    return optIn
      ? {
          id: c,
          access,
          allowed: true,
          reason: `${access} channel allowed by operator opt-in`,
        }
      : {
          id: c,
          access,
          allowed: false,
          reason: `${access} channel needs operator opt-in (orchestration.research.authenticatedSources)`,
        };
  });
  for (const c of channels)
    if (!c.allowed) reasons.push(`channel ${c.id} denied: ${c.reason}`);
  if (disclosure === "none" && !isLocal)
    reasons.push(
      "disclosure 'none' forbids sending the question to an online provider",
    );
  for (const cls of req.allowedSourceClasses ?? [])
    if (!CREDIBILITY.includes(cls))
      reasons.push(`unknown source class '${cls}'`);
  let fixtureDigest: string | undefined;
  if (options.fixture)
    try {
      fixtureDigest = digest(readFileSync(options.fixture));
    } catch {
      fixtureDigest = "unreadable";
    }
  const key = researchKey(cfg, req, id, fixtureDigest);
  const cached = reasons.length ? null : readCache(root, key);
  const denied = reasons.length > 0 && !unavailable;
  return {
    schema: "backstage.research-plan/v1",
    decision: unavailable ? "unavailable" : denied ? "denied" : "allowed",
    key,
    provider: id,
    reasons,
    egress: {
      sends: isLocal || disclosure === "none" ? "nothing" : "question-only",
      disclosure,
      allowedDomains: domains,
      channels,
    },
    limits: {
      maxResults: maxResults(cfg, req),
      cacheHours: cacheHours(cfg, req),
      timeoutMs: Math.min(
        120_000,
        Math.max(1000, (req.budget?.wallSeconds ?? 60) * 1000),
      ),
    },
    cache: cached ? { hit: true, expiresAt: cached.expiresAt } : { hit: false },
    ...(unavailable ? { uncertainty: UNVERIFIED_ONLINE } : {}),
  };
}

// ---------------------------------------------------------------------------
// Cache

type CacheEntry = {
  schema: "backstage.research-cache/v1";
  key: string;
  createdAt: string;
  expiresAt: string;
  outcome: ResearchOutcome;
};

function readCache(root: string, key: string): CacheEntry | null {
  if (!KEY.test(key)) return null;
  let entry: CacheEntry | null;
  try {
    entry = local<CacheEntry | null>(root, `research/cache/${key}.json`, null);
  } catch {
    return null;
  }
  if (!entry || entry.key !== key) return null;
  if (!(Date.parse(entry.expiresAt) > Date.now())) return null;
  return entry;
}

/** Removes one cache entry (by key) or the whole research cache. */
export function invalidateResearchCache(root: string, key?: string) {
  if (key !== undefined && !KEY.test(key))
    throw Error(
      `Invalid research cache key '${key}' (expected 64 hex characters)`,
    );
  const dir = scoped(root, ".backstage/research/cache");
  if (!existsSync(dir)) return { removed: 0 };
  const names = key
    ? [`${key}.json`]
    : readdirSync(dir).filter((n) => KEY.test(n.replace(/\.json$/, "")));
  let removed = 0;
  locked(root, () => {
    for (const n of names) {
      const rel = `${CACHE_DIR}/${n}`;
      if (existsSync(scoped(root, rel))) {
        atomic(root, rel, null);
        removed++;
      }
    }
  });
  return { removed };
}

// ---------------------------------------------------------------------------
// Providers

/** Reads recorded results from a JSON file (reproducible tests, imported skill output). */
export function fixtureProvider(path: string): ResearchProvider {
  return {
    id: "fixture",
    version: "fixture/1",
    local: true,
    search(req) {
      const st = lstatSync(path, { throwIfNoEntry: false });
      if (!st?.isFile())
        return {
          status: "unavailable",
          error: `fixture ${path} is not a regular file`,
        };
      if (st.size > FIXTURE_LIMIT)
        return { status: "failed", error: "fixture exceeds 2 MB" };
      const raw = readFileSync(path, "utf8");
      let data: {
        recordedAt?: string;
        results?: RawResearchResult[];
        entries?: { question: string; results: RawResearchResult[] }[];
      };
      try {
        data = JSON.parse(raw);
      } catch {
        return { status: "failed", error: "fixture is not valid JSON" };
      }
      const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
      const entry = data.entries?.find(
        (e) => norm(e.question) === norm(req.question),
      );
      const results = entry?.results ?? data.results;
      if (!Array.isArray(results))
        return {
          status: "unavailable",
          error: "fixture has no recorded results for this question",
        };
      return {
        status: "ok",
        fixtureDigest: digest(raw),
        results: results.map((r) => ({ retrievedAt: data.recordedAt, ...r })),
      };
    },
  };
}

export function agentReachInstallPlan() {
  return {
    automatic: false,
    command: [
      "uv",
      "tool",
      "install",
      `git+https://github.com/${AGENT_REACH.repo}@${AGENT_REACH.pin}`,
    ],
    requirements: AGENT_REACH.requirements,
    license: AGENT_REACH.license,
    warnings: [
      "Plan only: Backstage never installs Agent Reach automatically; installing a package runs its code.",
      "Install from the pinned Git revision; the PyPI package named agent-reach is a different project.",
      "Upstream documents an unpinned releases/latest install; prefer the pinned revision above.",
      "Login channels copy cookies/sessions from Chrome; keep them off unless the operator opts in.",
    ],
  };
}

/**
 * Agent Reach adapter. It probes the executable and reports channels honestly. The
 * inventory does not record a non-interactive search command for the pinned revision,
 * so Backstage does not guess one: searches report `unavailable` and point the agent at
 * the agent-reach skill (results can be imported with the fixture provider).
 */
export function agentReachProvider(root: string): ResearchProvider {
  return {
    id: "agent-reach",
    version: `agent-reach@${AGENT_REACH.pin.slice(0, 12)} (unverified locally)`,
    local: false,
    search() {
      if (!executable(AGENT_REACH.cli, root))
        return {
          status: "unavailable",
          error: `agent-reach is not installed (plan: ${agentReachInstallPlan().command.join(" ")})`,
        };
      return {
        status: "unavailable",
        error:
          "agent-reach is installed, but no verified non-interactive search interface is recorded for the pinned revision; use the agent-reach skill in the client and import its cited results as a fixture",
      };
    },
  };
}

/** Provider health and per-channel capability (no network, no execution). */
export function researchSources(root: string, cfg: Config) {
  const rc = cfg.orchestration?.research ?? {};
  const optIn = rc.authenticatedSources === "opt-in";
  const bin = executable(AGENT_REACH.cli, root);
  const channels = (
    Object.entries(AGENT_REACH.channels) as [ChannelAccess, readonly string[]][]
  ).flatMap(([access, ids]) =>
    ids.map((id) => ({
      id,
      access,
      allowedByPolicy: access === "default" || optIn,
      status: "unverified" as const,
      note:
        access === "default"
          ? "listed as default upstream; actual availability depends on local configuration"
          : access === "experimental"
            ? "experimental upstream; needs operator opt-in"
            : `needs ${access === "login" ? "a browser login" : "an API key"} and operator opt-in`,
    })),
  );
  return {
    schema: "backstage.research-sources/v1" as const,
    configuredProvider: rc.provider ?? "agent-reach",
    activation: rc.activation ?? "adaptive",
    authenticatedSources: optIn ? "opt-in" : "deny",
    providers: [
      {
        id: "agent-reach",
        installed: !!bin,
        version: "unverified",
        searchInterface: "unverified" as const,
        pinned: AGENT_REACH.pin,
        license: AGENT_REACH.license,
        requirements: AGENT_REACH.requirements,
        prerequisites: Object.fromEntries(
          ["uv", "python3", "node"].map((n) => [n, !!executable(n, root)]),
        ),
        external: AGENT_REACH.external,
        channels,
        cautions: [...AGENT_REACH.cautions],
        installPlan: agentReachInstallPlan(),
      },
      {
        id: "fixture",
        installed: true,
        version: "fixture/1",
        note: "reads recorded, cited results from a JSON file; no network",
      },
    ],
    offlineFallback: `cached or fixture results only; otherwise 'unavailable' with the label: ${UNVERIFIED_ONLINE}`,
  };
}

// ---------------------------------------------------------------------------
// Running

function resolveProvider(
  root: string,
  id: string,
  options: { provider?: string | ResearchProvider; fixture?: string },
): ResearchProvider | null {
  if (options.provider && typeof options.provider !== "string")
    return options.provider;
  if (id === "fixture")
    return options.fixture
      ? fixtureProvider(
          isAbsolute(options.fixture)
            ? options.fixture
            : resolve(root, options.fixture),
        )
      : null;
  if (id === "agent-reach") return agentReachProvider(root);
  return null;
}

function rateWait(root: string, minIntervalMs: number) {
  if (minIntervalMs <= 0) return;
  const last =
    local<{ lastCallAt?: number }>(root, "research/rate.json", {}).lastCallAt ??
    0;
  const wait = last + minIntervalMs - Date.now();
  if (wait > 0) Bun.sleepSync(Math.min(wait, minIntervalMs));
  locked(root, () =>
    atomic(
      root,
      ".backstage/research/rate.json",
      json({ lastCallAt: Date.now() }),
    ),
  );
}

function normalize(
  raw: RawResearchResult[],
  req: ResearchRequest,
  plan: ResearchPlan,
  provider: ResearchProvider,
  expiresAt: string,
  fixtureDigest: string | undefined,
  limitations: string[],
) {
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const classes = req.allowedSourceClasses;
  const out: ResearchResult[] = [];
  for (const r of raw.slice(0, MAX_RESULTS_CEILING * 4)) {
    if (!r || typeof r.url !== "string") continue;
    const shown = redact(String(r.url)).slice(0, 200);
    const check = checkUrl(r.url, {
      allowedDomains: plan.egress.allowedDomains,
    });
    if (!check.ok) {
      limitations.push(`dropped ${shown}: ${check.reason}`);
      continue;
    }
    const redirects = Array.isArray(r.redirects) ? r.redirects.map(String) : [];
    const hops = checkRedirects(redirects, {
      allowedDomains: plan.egress.allowedDomains,
    });
    if (!hops.ok) {
      limitations.push(`dropped ${shown}: ${hops.reason}`);
      continue;
    }
    if (seen.has(check.url)) continue;
    const { credibility, sourceType } = classifySource(check.url);
    if (classes?.length && !classes.includes(credibility)) continue;
    const own: string[] = [];
    const published =
      r.publishedAt && !Number.isNaN(Date.parse(r.publishedAt))
        ? new Date(r.publishedAt).toISOString()
        : undefined;
    if (req.freshnessDays !== undefined) {
      if (!published)
        own.push("publication date unknown; freshness not verified");
      else if (
        Date.now() - Date.parse(published) >
        req.freshnessDays * 86_400_000
      ) {
        limitations.push(
          `dropped ${shown}: published outside the ${req.freshnessDays}-day freshness window`,
        );
        continue;
      }
    }
    seen.add(check.url);
    const text = screenMcpText(String(r.evidence ?? r.text ?? ""));
    const title = screenMcpText(String(r.title ?? ""));
    for (const f of [...text.meta.findings, ...title.meta.findings])
      own.push(
        `retrieved text matched injection rule '${f.rule}'; it was neutralized and is treated as data only`,
      );
    if (credibility === "community")
      own.push(
        "community source: supporting evidence, not an authoritative fact",
      );
    if (credibility === "unknown")
      own.push("source credibility could not be classified");
    const lang =
      typeof r.language === "string" &&
      /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(r.language)
        ? r.language
        : undefined;
    out.push({
      url: check.url,
      title:
        redact(title.text).replace(/\s+/g, " ").trim().slice(0, TITLE_LIMIT) ||
        check.host,
      retrievedAt:
        r.retrievedAt && !Number.isNaN(Date.parse(r.retrievedAt))
          ? new Date(r.retrievedAt).toISOString()
          : now,
      ...(published ? { publishedAt: published } : {}),
      evidence: redact(text.text)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, EVIDENCE_LIMIT),
      credibility,
      ...(lang ? { language: lang } : {}),
      sourceType,
      provenance: {
        provider: provider.id,
        providerVersion: provider.version,
        ...(typeof r.channel === "string" ? { channel: r.channel } : {}),
        ...(fixtureDigest ? { fixtureDigest } : {}),
        ...(redirects.length
          ? { redirects: redirects.map((h) => canonicalUrl(new URL(h))) }
          : {}),
      },
      limitations: [...new Set(own)],
      cacheExpiresAt: expiresAt,
    });
  }
  if (req.preferPrimary !== false)
    out.sort((a, b) => RANK[a.credibility] - RANK[b.credibility]);
  return out.slice(0, plan.limits.maxResults);
}

/**
 * Runs research through the selected provider (cache first). Only the screened question
 * is sent; results are screened, deduplicated by canonical URL, ranked primary-first and
 * cited. Unavailable providers yield `unavailable`, never invented results.
 */
export function runResearch(
  root: string,
  cfg: Config,
  req: ResearchRequest,
  options: {
    provider?: string | ResearchProvider;
    fixture?: string;
    /** Minimum gap between online provider calls (default 1000 ms). */
    minIntervalMs?: number;
    /** Skip the cache read (results are still cached). */
    refresh?: boolean;
  } = {},
): ResearchOutcome {
  const plan = planResearch(root, cfg, req, options);
  const base = {
    schema: "backstage.research/v1" as const,
    key: plan.key,
    provider: plan.provider,
    question: plan.reasons.length
      ? redact(String(req.question ?? "")).slice(0, 200)
      : req.question.trim(),
    results: [] as ResearchResult[],
    citations: [] as ResearchOutcome["citations"],
    limitations: [] as string[],
    attempts: 0,
    generatedAt: new Date().toISOString(),
  };
  if (plan.decision !== "allowed")
    return {
      ...base,
      status: plan.decision === "denied" ? "denied" : "unavailable",
      reasons: plan.reasons,
      cache: { hit: false },
      ...(plan.decision === "unavailable"
        ? { uncertainty: UNVERIFIED_ONLINE }
        : {}),
    };
  if (!options.refresh) {
    const hit = readCache(root, plan.key);
    if (hit)
      return {
        ...hit.outcome,
        cache: {
          hit: true,
          path: `${CACHE_DIR}/${plan.key}.json`,
          expiresAt: hit.expiresAt,
        },
      };
  }
  const provider = resolveProvider(root, plan.provider, options);
  if (!provider)
    return {
      ...base,
      status: "unavailable",
      reasons: [
        plan.provider === "fixture"
          ? "fixture provider selected without a fixture file"
          : `unknown research provider '${plan.provider}'`,
      ],
      uncertainty: UNVERIFIED_ONLINE,
      cache: { hit: false },
    };
  const deadline = Date.now() + plan.limits.timeoutMs;
  let outcome: ProviderOutcome = { status: "failed", error: "not attempted" };
  let attempts = 0;
  for (let i = 0; i <= (provider.local ? 0 : MAX_RETRIES); i++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    if (!provider.local) rateWait(root, options.minIntervalMs ?? 1000);
    attempts++;
    try {
      outcome = provider.search(req, { timeoutMs: remaining });
    } catch (error) {
      outcome = {
        status: "failed",
        error: redact((error as Error).message),
        retryable: false,
      };
    }
    if (outcome.status === "ok" || !outcome.retryable) break;
    Bun.sleepSync(Math.min(250 * 2 ** i, Math.max(0, deadline - Date.now())));
  }
  if (outcome.status !== "ok")
    return {
      ...base,
      attempts,
      status: outcome.status === "unavailable" ? "unavailable" : "failed",
      reasons: [redact(outcome.error)],
      uncertainty: UNVERIFIED_ONLINE,
      cache: { hit: false },
    };
  const expiresAt = new Date(
    Date.now() + plan.limits.cacheHours * 3_600_000,
  ).toISOString();
  const limitations: string[] = [];
  const results = normalize(
    outcome.results,
    req,
    plan,
    provider,
    expiresAt,
    outcome.fixtureDigest,
    limitations,
  );
  if (provider.local)
    limitations.push(
      `results come from a recorded fixture (${provider.id}); they were not retrieved live`,
    );
  const result: ResearchOutcome = {
    ...base,
    attempts,
    status: "ok",
    results,
    citations: results.map((r, i) => ({
      n: i + 1,
      url: r.url,
      title: r.title,
      credibility: r.credibility,
    })),
    reasons: [],
    limitations: [...new Set(limitations)],
    ...(results.length
      ? {}
      : { uncertainty: "no admissible sources were found for this question" }),
    cache: { hit: false, path: `${CACHE_DIR}/${plan.key}.json`, expiresAt },
  };
  if (plan.limits.cacheHours > 0)
    locked(root, () =>
      atomic(
        root,
        `${CACHE_DIR}/${plan.key}.json`,
        json({
          schema: "backstage.research-cache/v1",
          key: plan.key,
          createdAt: result.generatedAt,
          expiresAt,
          outcome: { ...result, cache: { hit: false } },
        } satisfies CacheEntry),
      ),
    );
  else result.cache = { hit: false };
  return result;
}
