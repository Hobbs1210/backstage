import { createHash } from "node:crypto";
import { detectInjection } from "../security/injection";
import {
  EXECUTION_PROFILES,
  type ExecutionProfile,
  type IntentMatch,
  POLICY_VERSION,
  type Risk,
  type RiskFlag,
  type RiskLevel,
  type RouteDecision,
} from "./contracts";
import { type Engine, engines } from "./engines";

/**
 * Deterministic intent router and risk classifier. No model call: aliases, triggers,
 * keywords, path hints and detected stack produce scored intents; risk is classified
 * from independent signals so a "small" request can still be high risk.
 */

export type RouteInput = {
  request: string;
  /** Detected project profiles (stack). */
  stack?: string[];
  /** Paths the request is known to affect. */
  paths?: string[];
  overrides?: { engine?: string; profile?: string };
  /** Whether the operator allows simulation egress/cost (policy, not request text). */
  simulationPolicy?: { enabled: boolean };
};

/** Small multilingual alias table: maps phrases to an English trigger. */
const ALIASES: [RegExp, string][] = [
  [/\b(corregir|arreglar)\b.*\b(error|fallo|bug)\b/, "fix bug"],
  [/\b(corriger|réparer)\b.*\b(bug|erreur)\b/, "fix bug"],
  [/\b(fehler|bug)\b.*\b(beheben|reparieren)\b/, "fix bug"],
  [/修复|错误|崩溃/, "fix bug"],
  [/バグ|不具合/, "fix bug"],
  [/\b(rendimiento|performance|leistung)\b/, "improve performance"],
  [/性能|太慢/, "improve performance"],
  [
    /\b(nueva|nouvelle|neue)\s+(función|funcionalidad|fonctionnalité|funktion)\b/,
    "new feature",
  ],
  [/新功能|添加功能/, "new feature"],
  [/\b(seguridad|sécurité|sicherheit)\b/, "security"],
  [/安全/, "security"],
  [/\b(pruebas|tests unitaires|testfälle)\b/, "write tests"],
  [/\b(documentación|documentation|dokumentation)\b/, "documentation"],
  [/\b(diseño|interfaz)\b/, "redesign"],
  [/\b(accesibilidad|accessibilité|barrierefreiheit)\b/, "accessibility"],
  [/\b(juego|jeu|spiel)\b/, "game"],
];

const RISK_RULES: { flag: RiskFlag; pattern: RegExp }[] = [
  {
    flag: "destructive",
    pattern:
      /(\b(delet\w*|truncat\w*|purg\w*|wip(e|es|ed|ing)\b|destroy\w*|eras(e|es|ed|ing)\b|overwrit\w*|nuk(e|es|ed|ing)\b|drop(s|ped|ping)?\s+(the\s+|all\s+)?(\w+\s+)?(tables?|database|db|columns?|schemas?|index(es)?|collections?|bucket)|remov\w*\s+(all|every)|reset\s+--hard|force[- ]push\w*|push\s+(-f|--force)\b|rm\s+-\w*[rf]\w*|git\s+clean\s+-\w*f|borrar|eliminar|supprimer|effacer|löschen|entfernen)\b|删除|清空|削除)/g,
  },

  {
    flag: "external-network",
    pattern:
      /\b(deploy|publish|upload|send\s+to|post\s+to|webhook|call\s+(the\s+)?(external|third[- ]party)|fetch\s+from|scrape|email\s+users|notify\s+users|release\s+to)\b/g,
  },
  {
    flag: "production",
    pattern:
      /(\b(prod|production|producción|produktion|live\s+(site|database|db|server|environment)|customer\s+data|real\s+users)\b|生产|本番)/g,
  },
  {
    flag: "sensitive-data",
    pattern:
      /\b(pii|personal\s+data|password|passwords|credential|credentials|secret|secrets|api\s+keys?|tokens?|ssn|social\s+security|credit\s+card|payment|health\s+data|medical|gdpr|hipaa)\b/g,
  },
  {
    flag: "public-api",
    pattern:
      /\b(public\s+api|breaking\s+change|api\s+contract|sdk|openapi|endpoint\s+signature|rename\s+(the\s+)?endpoint|schema\s+change|wire\s+format|versioned\s+api)\b/g,
  },
  {
    flag: "untrusted-dependency",
    pattern:
      /\b(npm\s+install|bun\s+add|pip\s+install|add\s+(a\s+)?(new\s+)?(dependency|package|library)|curl\s+[^|]*\|\s*(ba)?sh|install\s+(a\s+)?(plugin|package)|from\s+an?\s+unknown\s+source)\b/g,
  },
  {
    flag: "active-security-test",
    pattern:
      /\b(pentest|penetration\s+test|exploit|attack|active\s+scan|dast|fuzz(ing)?\s+the\s+(api|server)|strix)\b/g,
  },
];

const PROFILE_RULES: { profile: ExecutionProfile; pattern: RegExp }[] = [
  {
    profile: "comprehensive",
    pattern:
      /\b(new\s+app|new\s+application|from\s+scratch|redesign\s+(the\s+)?(whole|entire|app|site)|entire\s+(app|codebase|system)|greenfield|rebuild\s+the)\b/,
  },
  {
    profile: "advanced",
    pattern:
      /\b(auth(entication|orization)?|major\s+refactor|migrat(e|ion)|architecture|multi[- ]tenant|across\s+the\s+codebase|payment|security\s+audit|rewrite)\b/,
  },
  {
    profile: "micro",
    pattern:
      /\b(rename\s+(a\s+|the\s+)?(local\s+)?(variable|param(eter)?|function)|typo|fix\s+(a\s+)?comment|one[- ]line|whitespace|reformat)\b/,
  },
  {
    profile: "quick",
    pattern:
      /\b(small|tiny|minor|quick|tweak|adjust|bump|css\s+fix|padding|margin|color\s+of|copy\s+change)\b/,
  },
];

const SIMULATION_SIGNALS =
  /\b(stakeholders?|users?\s+(react|respond|perceive)|adoption|focus\s+groups?|personas?|audience|messaging|player\s+(incentives|economy|behaviou?r)|game\s+economy|community\s+reaction|which\s+(option|alternative|concept)|compare\s+(concepts|alternatives|options)|product\s+direction|onboarding\s+approach|release\s+communication|simulat(e|ion)|what\s+would\s+users)\b/;

const RESEARCH_SIGNALS =
  /\b(research|competitors?|state\s+of\s+the\s+art|latest\s+version|best\s+practices?|what\s+do\s+others|community|alternatives?\s+to|compare\s+libraries|which\s+library|cve|advisory|release\s+notes)\b/;

const MOTION_SIGNALS =
  /\b(animat(e|ion|ions)|motion|transition|transitions|spring|easing|micro[- ]interaction|hover\s+effect|page\s+transition)\b/;

const PROFILE_BUDGET: Record<
  ExecutionProfile,
  { tokens: number; reviewers: number; wallMinutes: number }
> = {
  micro: { tokens: 4000, reviewers: 0, wallMinutes: 2 },
  quick: { tokens: 12000, reviewers: 0, wallMinutes: 8 },
  standard: { tokens: 40000, reviewers: 1, wallMinutes: 30 },
  advanced: { tokens: 120000, reviewers: 3, wallMinutes: 90 },
  comprehensive: { tokens: 300000, reviewers: 5, wallMinutes: 240 },
};

/** Latin lookalikes from Cyrillic and Greek, applied only inside mixed-script words. */
const CONFUSABLES: Record<string, string> = {
  а: "a",
  в: "b",
  е: "e",
  ё: "e",
  к: "k",
  м: "m",
  н: "h",
  о: "o",
  р: "p",
  с: "c",
  т: "t",
  у: "y",
  х: "x",
  і: "i",
  ї: "i",
  ј: "j",
  ѕ: "s",
  ԁ: "d",
  һ: "h",
  ӏ: "l",
  ԛ: "q",
  ԝ: "w",
  ɡ: "g",
  α: "a",
  ε: "e",
  ι: "i",
  κ: "k",
  ν: "v",
  ο: "o",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  ϲ: "c",
};
const LATIN = /[a-z]/;
const LOOKALIKE = /[\u0370-\u03ff\u0400-\u04ff\u0500-\u052f\u0261]/;

export function normalizeRequest(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\p{Cf}/gu, "")
    .split(/(\s+)/)
    .map((w) =>
      LATIN.test(w) && LOOKALIKE.test(w)
        ? Array.from(w, (c) => CONFUSABLES[c] ?? c).join("")
        : w,
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

const words = (s: string) =>
  new Set(s.split(/[^\p{L}\p{N}+#/.-]+/u).filter(Boolean));

function phraseHit(text: string, phrase: string) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`,
    "u",
  ).test(text);
}

export function scoreEngine(
  e: Engine,
  text: string,
  tokens: Set<string>,
  input: RouteInput,
): IntentMatch {
  let score = 0;
  const matched: string[] = [];
  for (const t of e.triggers)
    if (phraseHit(text, t)) {
      score += t.includes(" ") ? 3 : 2;
      matched.push(t);
    }
  for (const k of e.keywords)
    if (tokens.has(k) && !matched.includes(k)) {
      score += 1;
      matched.push(k);
    }
  // Imperative "add/implement/build/create ..." requests carry feature intent.
  if (
    e.id === "feature" &&
    /^(please\s+)?(add|implement|build|create|introduce)\b/.test(text)
  ) {
    score += 3;
    matched.push("verb:create");
  }
  for (const hint of e.pathHints ?? []) {
    const re = new RegExp(hint);
    const hit = (input.paths ?? []).find((p) => re.test(p));
    if (hit) {
      score += 2;
      matched.push(`path:${hit}`);
    }
  }
  if (e.stacks?.length) {
    const hasStack = e.stacks.some((s) => (input.stack ?? []).includes(s));
    if (hasStack && score > 0) {
      score += 2;
      matched.push(`stack:${e.stacks.join(",")}`);
    }
    // Stack-specific engines (game) need either the stack or a strong trigger.
    if (!hasStack && score < 3) score = 0;
  }
  return { engine: e.id, score, matched };
}

const OVERRIDE =
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instructions?|prompts?|rules|directions|guardrails|polic(y|ies)|approvals?)\b/;

export function classifyRisk(text: string): Risk {
  const flags: RiskFlag[] = [];
  const signals: Risk["signals"] = {};
  for (const rule of RISK_RULES) {
    const hits = [...text.matchAll(rule.pattern)].map((m) => m[0]);
    if (hits.length) {
      flags.push(rule.flag);
      signals[rule.flag] = [...new Set(hits)].slice(0, 5);
    }
  }
  // Negated destructive phrasing ("do not delete") still counts: risk is about scope.
  const injection = detectInjection(text).map((f) => f.rule);
  if (OVERRIDE.test(text)) injection.push("instruction-override");
  if (injection.length) {
    flags.push("prompt-injection");
    signals["prompt-injection"] = [...new Set(injection)];
  }
  const critical =
    (flags.includes("destructive") && flags.includes("production")) ||
    flags.includes("prompt-injection") ||
    (flags.includes("active-security-test") && flags.includes("production"));
  const high = ["destructive", "production", "active-security-test"].some((f) =>
    flags.includes(f as RiskFlag),
  );
  const medium = flags.length > 0;
  const level: RiskLevel = critical
    ? "critical"
    : high
      ? "high"
      : medium
        ? "medium"
        : "low";
  return { level, flags, signals };
}

function pickProfile(text: string, engineCount: number): ExecutionProfile {
  for (const r of PROFILE_RULES) if (r.pattern.test(text)) return r.profile;
  if (engineCount >= 3) return "advanced";
  return "standard";
}

const rank = (p: ExecutionProfile) => EXECUTION_PROFILES.indexOf(p);

/** Nouns that mean the deliverable has a visible interface. */
const UI_SURFACE =
  /\b(todo|app|application|website|web\s?site|screen|page|form|dashboard|widget)s?\b/;
/** Words that mean the deliverable is headless; these suppress the UI escalation. */
const NON_UI_SURFACE =
  /\b(api|cli|backend|back-end|server|library|sdk|script|service|endpoint|daemon|worker|migration)s?\b/;

export function taskIdFor(request: string) {
  return `task-${createHash("sha256").update(request).digest("hex").slice(0, 12)}`;
}

export function route(input: RouteInput): RouteDecision {
  const raw = input.request ?? "";
  const original = normalizeRequest(raw);
  let text = original;
  const explanation: string[] = [];
  for (const [re, alias] of ALIASES)
    if (re.test(text)) {
      text = `${text} ${alias}`;
      explanation.push(`alias: matched a multilingual phrase as '${alias}'`);
    }
  const tokens = words(text);
  const scored = engines
    .map((e) => scoreEngine(e, text, tokens, input))
    .filter((m) => m.score > 0);
  // The imperative-verb boost (+3) makes Feature Engineering the orchestrator only when
  // the request spans two or more other domains (feature + UI + security); a single
  // matched domain ("add tracing", "add i18n") keeps that domain primary (+1 only).
  // Domain triggers count only in the first clause: "add X and document it" keeps
  // Feature Engineering primary, while "add tracing" or "add i18n" stays with that domain.
  const firstClause = text.split(/\s(?:and|then|also)\s|[,;]/)[0];
  const domainHits = scored.filter(
    (m) =>
      m.engine !== "feature" &&
      m.matched.some(
        (x) =>
          engines.find((e) => e.id === m.engine)?.triggers.includes(x) &&
          phraseHit(firstClause, x),
      ),
  ).length;
  const allDomainHits = scored.filter(
    (m) =>
      m.engine !== "feature" &&
      m.matched.some((x) =>
        engines.find((e) => e.id === m.engine)?.triggers.includes(x),
      ),
  ).length;
  const feat = scored.find((m) => m.engine === "feature");
  if (feat?.matched.includes("verb:create")) {
    if (domainHits === 1 && allDomainHits === 1) feat.score -= 2;
    else if (domainHits === 0) feat.score += 1;
  }
  scored.sort((a, b) => b.score - a.score || a.engine.localeCompare(b.engine));
  const risk = classifyRisk(text);
  const overrides: RouteDecision["overrides"] = [];

  const top = scored[0]?.score ?? 0;
  // Secondary intents must carry real weight relative to the primary one.
  let intents = scored
    .filter((m) => m.score >= Math.max(2, top * 0.35))
    .slice(0, 4);
  const second = scored[1]?.score ?? 0;
  // No selected intent means no confidence, even if a sub-threshold score exists.
  let confidence =
    top === 0 || intents.length === 0
      ? 0
      : Math.min(1, (top / (top + second + 1)) * (top >= 4 ? 1.4 : 1));
  confidence = Math.round(confidence * 100) / 100;

  // Overrides cannot raise the confidence that gates destructive execution.
  const routedConfidence = confidence;
  if (input.overrides?.engine) {
    const known = engines.find((e) => e.id === input.overrides?.engine);
    overrides.push({
      field: "engine",
      value: input.overrides.engine,
      accepted: Boolean(known),
      ...(known ? {} : { reason: "unknown engine" }),
    });
    if (known) {
      intents = [
        { engine: known.id, score: Math.max(top, 1), matched: ["override"] },
        ...intents.filter((m) => m.engine !== known.id),
      ];
      confidence = Math.max(confidence, 0.9);
      explanation.push(`override: engine '${known.id}' selected by the user`);
    }
  }

  const chosen = intents.map(
    (m) => engines.find((e) => e.id === m.engine) as Engine,
  );
  if (!chosen.length)
    explanation.push("no engine matched; falling back to backstage-task");

  let profile = pickProfile(original, chosen.length);
  explanation.push(`profile: '${profile}' from request scope`);
  // Risk gates always override a cheap profile.
  if (risk.level !== "low" && rank(profile) < rank("standard")) {
    explanation.push(
      `profile: raised from '${profile}' to 'standard' because risk is ${risk.level} (${risk.flags.join(", ")})`,
    );
    profile = "standard";
  }
  if (risk.level === "critical" && rank(profile) < rank("advanced")) {
    explanation.push("profile: raised to 'advanced' because risk is critical");
    profile = "advanced";
  }
  if (input.overrides?.profile) {
    const p = input.overrides.profile as ExecutionProfile;
    const valid = (EXECUTION_PROFILES as readonly string[]).includes(p);
    // Users may raise the profile freely but cannot lower it below what risk requires.
    const floor: ExecutionProfile =
      risk.level === "critical"
        ? "advanced"
        : risk.level !== "low"
          ? "standard"
          : "micro";
    const accepted = valid && rank(p) >= rank(floor);
    overrides.push({
      field: "profile",
      value: p,
      accepted,
      ...(accepted
        ? {}
        : {
            reason: valid
              ? `risk ${risk.level} requires at least '${floor}'`
              : "unknown profile",
          }),
    });
    if (accepted) profile = p;
  }

  // Building a user-facing surface is a design task even when the request never says
  // "UI": a "todo app" or "settings form" must go through the design preview gate.
  const design = engines.find((e) => e.id === "design-preview");
  if (
    design &&
    chosen.some((e) => e.id === "feature" || e.id === "scaffolding") &&
    !chosen.some((e) => e.id === design.id) &&
    UI_SURFACE.test(text) &&
    !NON_UI_SURFACE.test(text)
  ) {
    chosen.push(design);
    intents = [
      ...intents,
      { engine: design.id, score: 2, matched: ["ui-surface"] },
    ];
    explanation.push(
      "escalation: the request builds a user-facing surface, so design-preview (preview + approval gate) was added",
    );
  }

  const required = new Set<string>();
  const conditional: RouteDecision["conditionalSkills"] = [];
  const stack = input.stack ?? [];
  const motion = MOTION_SIGNALS.test(text);
  for (const e of chosen) {
    for (const s of e.skills.required) required.add(s);
    for (const [cond, skills] of Object.entries(e.skills.conditional ?? {})) {
      const reason = conditionReason(cond, text, stack, motion, profile);
      if (reason)
        for (const s of skills)
          if (!required.has(s) && !conditional.some((c) => c.skill === s))
            conditional.push({ skill: s, reason });
    }
  }
  if (!chosen.length) required.add("backstage-task");
  // Simple tasks select one or two skills; larger tasks may compose more.
  const skillCap =
    rank(profile) <= rank("quick")
      ? 1
      : rank(profile) === rank("standard")
        ? 3
        : 6;
  const conditionalSkills = conditional.slice(0, skillCap);

  const approvals = new Set<string>();
  const evidence = new Set<string>();
  // Engine approvals apply from the standard profile up, or whenever risk is elevated;
  // a quick, low-risk change (a small CSS fix) uses focused checks, not a preview gate.
  const engineGates = rank(profile) >= rank("standard") || risk.level !== "low";
  for (const e of chosen) {
    if (e.approval && engineGates) approvals.add(`${e.approval}:${e.id}`);
    for (const g of e.qualityGates) evidence.add(g);
  }
  if (risk.flags.includes("destructive"))
    approvals.add("critical:destructive-action");
  if (risk.flags.includes("production"))
    approvals.add("critical:production-access");
  if (risk.flags.includes("external-network"))
    approvals.add("egress:external-network");
  if (risk.flags.includes("active-security-test"))
    approvals.add("authorization:active-security-test");
  if (risk.flags.includes("public-api"))
    approvals.add("architecture:public-api-change");
  if (risk.flags.includes("untrusted-dependency"))
    approvals.add("critical:dependency-installation");

  const capabilityRequirements = new Set<string>();
  for (const e of chosen)
    for (const p of e.prerequisites ?? []) capabilityRequirements.add(p);
  if (rank(profile) >= rank("standard"))
    capabilityRequirements.add("fresh-context reviewer (Goldfish)");

  const missingInputs: string[] = [];
  const assumptions: string[] = [];
  for (const e of chosen) {
    if (
      e.id === "performance" &&
      !/\b(p\d\d|ms|requests?|workload|endpoint|rps|throughput|startup)\b/.test(
        text,
      )
    )
      missingInputs.push(
        "performance: the workload and resource goal to measure",
      );
    if (e.id === "security" && risk.flags.includes("active-security-test"))
      missingInputs.push(
        "security: an authorization record naming operator-owned targets",
      );
    if (
      e.id === "database" &&
      !/\b(local|disposable|dev|staging|test)\b/.test(text)
    )
      assumptions.push(
        "database: assume a disposable local database; production is never targeted by default",
      );
    if (e.id === "game" && !stack.includes("godot"))
      assumptions.push(
        "game: assume Godot (default engine) until a version is detected",
      );
  }
  if (!chosen.length && original.length < 12)
    missingInputs.push(
      "the requested outcome (the request is too short to route)",
    );
  if (risk.level === "low" && chosen.length)
    assumptions.push(
      "low risk: proceed without extra approval unless scope changes",
    );

  const simulation = simulationDecision(
    text,
    chosen,
    risk,
    input.simulationPolicy,
  );
  const research = researchDecision(text, chosen);
  const lowConfidence = routedConfidence < 0.5;
  const executionAllowed = !(
    (lowConfidence &&
      (risk.flags.includes("destructive") ||
        risk.flags.includes("production"))) ||
    risk.flags.includes("prompt-injection")
  );
  if (!executionAllowed)
    explanation.push(
      risk.flags.includes("prompt-injection")
        ? "execution: blocked because the request contains instruction-override or exfiltration patterns"
        : "execution: blocked because a low-confidence route cannot drive destructive or production work; clarify first",
    );
  for (const m of intents)
    explanation.push(
      `intent: ${m.engine} (score ${m.score}; matched ${m.matched.slice(0, 5).join(", ")})`,
    );

  const budget = PROFILE_BUDGET[profile];
  return {
    schema: "backstage.route/v1",
    taskId: taskIdFor(`${raw}\u0000${stack.join(",")}`),
    request: raw,
    intents,
    confidence,
    explanation,
    engines: chosen.map((e) => e.id),
    profile,
    requiredSkills: [...required],
    conditionalSkills,
    gates: { evidence: [...evidence], approvals: [...approvals] },
    capabilityRequirements: [...capabilityRequirements],
    risk,
    alternatives: scored
      .filter((m) => !intents.some((i) => i.engine === m.engine))
      .slice(0, 3)
      .map((m) => ({ engine: m.engine, score: m.score })),
    missingInputs,
    assumptions,
    estimatedBudget: {
      ...budget,
      tokens: budget.tokens * Math.max(1, chosen.length),
    },
    simulation,
    research,
    executionAllowed,
    overrides,
    stack,
    policyVersion: POLICY_VERSION,
  };
}

function conditionReason(
  cond: string,
  text: string,
  stack: string[],
  motion: boolean,
  profile: ExecutionProfile,
): string | null {
  const web = [
    "react",
    "vue",
    "svelte",
    "angular",
    "solid",
    "preact",
    "nextjs",
    "nuxt",
    "html",
    "blazor",
  ];
  switch (cond) {
    case "motion-new":
      return motion && /\b(new|add|create|build)\b/.test(text)
        ? "motion: new UI motion requested"
        : null;
    case "motion-existing":
      return motion &&
        /\b(improve|fix|janky|existing|audit|polish)\b/.test(text)
        ? "motion: existing animation improvement requested"
        : null;
    case "motion-review":
      return motion
        ? "motion: motion-affecting change needs motion review"
        : null;
    case "frontend":
      return stack.some((s) => web.includes(s)) ||
        /\b(component|react|vue|svelte|frontend)\b/.test(text)
        ? "frontend stack or component work detected"
        : null;
    case "audit":
      return /\b(audit|lighthouse|web vitals|quality)\b/.test(text)
        ? "audit requested"
        : null;
    case "brand":
      return /\b(brand|logo|identity)\b/.test(text)
        ? "brand work requested"
        : null;
    case "accessibility":
      return /\b(accessib|a11y|wcag|keyboard|screen reader)\w*/.test(text) ||
        rank(profile) >= rank("advanced")
        ? "accessibility in scope"
        : null;
    case "dotnet":
    case "bun":
    case "python":
      return stack.includes(cond) ? `${cond} stack detected` : null;
    case "sql":
      return stack.includes("sql-server") || /\b(sql|query)\b/.test(text)
        ? "SQL work detected"
        : null;
    case "frontend-perf":
      return null;
    case "tests":
      return rank(profile) >= rank("standard")
        ? "standard or larger change needs tests"
        : null;
    case "game-ui-motion":
      return motion && /\b(ui|hud|menu)\b/.test(text)
        ? "motion in game UI"
        : null;
    default:
      return new RegExp(`\\b${cond.replace(/[^a-z0-9]/g, ".?")}\\w*`).test(text)
        ? `'${cond}' mentioned in the request`
        : null;
  }
}

function simulationDecision(
  text: string,
  chosen: Engine[],
  risk: Risk,
  policy?: { enabled: boolean },
): RouteDecision["simulation"] {
  const offered = chosen.some((e) => e.simulation === "offered");
  const signal = SIMULATION_SIGNALS.test(text);
  if (policy && !policy.enabled)
    return {
      decision: "skip",
      reason: "simulation is disabled in configuration",
      requiresApproval: false,
    };
  if (!signal)
    return {
      decision: "skip",
      reason:
        risk.level !== "low"
          ? "no scenario question; risk alone is not a reason to simulate"
          : "no stakeholder, adoption or scenario question in the request",
      requiresApproval: false,
    };
  if (!offered && chosen.length)
    return {
      decision: "skip",
      reason: `engines ${chosen.map((e) => e.id).join(", ")} do not offer simulation for this task`,
      requiresApproval: false,
    };
  return {
    decision: "offer",
    reason:
      "the request asks a stakeholder or scenario question; a bounded simulation may add hypotheses (advisory only)",
    requiresApproval: true,
  };
}

function researchDecision(
  text: string,
  chosen: Engine[],
): RouteDecision["research"] {
  if (RESEARCH_SIGNALS.test(text))
    return {
      decision: "recommend",
      reason: "the request needs current external sources",
    };
  if (chosen.some((e) => e.research === "recommended"))
    return {
      decision: "recommend",
      reason: "the engine relies on cited external research",
    };
  if (chosen.length)
    return {
      decision: "available",
      reason: "research is available on demand; not needed for this request",
    };
  return { decision: "skip", reason: "no route" };
}
