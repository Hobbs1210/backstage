import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sources from "../../registry/sources.json";
import workflows from "../../registry/workflows.json";
import { clients } from "../agents/clients";
import type { Config } from "../core/config";
import { kit, scoped } from "../core/io";
import { estimateTokens } from "../core/tokens";
import { bundles } from "../registry/install";
import { engines, parseSkillRef, validateEngines } from "./engines";
import { listRuns, loadRun } from "./run";

/**
 * Skill readiness, tracked as separate transitions:
 * referenced -> staged -> installed -> available -> activated -> executed -> verified.
 *
 * A referenced or loaded instruction is never treated as an executed workflow:
 * "activated" means a run routed the skill (an activation receipt), "executed" means
 * a stage of a run that used it completed, and "verified" means that run verified.
 */
export const READINESS = [
  "referenced",
  "staged",
  "installed",
  "available",
  "activated",
  "executed",
  "verified",
] as const;
export type Readiness = (typeof READINESS)[number];

type SkillInfo = {
  ref: string;
  origin: "first-party" | string;
  stages: Record<Readiness, boolean>;
  highest: Readiness | "absent";
  evidence: string[];
};

function skillFile(ref: string): string | null {
  const { origin, skill } = parseSkillRef(ref);
  if (origin === null) {
    const p = join(kit, "skills", skill, "SKILL.md");
    return existsSync(p) ? p : null;
  }
  return null;
}

/** Every skill referenced by an engine or the workflow registry. */
export function referencedSkills() {
  const refs = new Set<string>(workflows.map((w) => w.id));
  for (const e of engines)
    for (const s of [
      ...e.skills.required,
      ...Object.values(e.skills.conditional ?? {}).flat(),
    ])
      refs.add(s);
  return [...refs].sort();
}

function runActivity(root: string) {
  const activated = new Map<string, string[]>();
  const executed = new Map<string, string[]>();
  const verified = new Map<string, string[]>();
  for (const summary of listRuns(root)) {
    if (!summary) continue;
    let r: ReturnType<typeof loadRun>;
    try {
      r = loadRun(root, summary.id);
    } catch {
      continue;
    }
    const skills = [
      ...r.route.requiredSkills,
      ...r.route.conditionalSkills.map((c) => c.skill),
    ];
    const anyDone = Object.entries(r.stages).some(
      ([id, s]) =>
        id !== "intake" &&
        ["verified", "completed_with_limitations"].includes(s.state),
    );
    for (const s of skills) {
      activated.set(s, [...(activated.get(s) ?? []), r.id]);
      if (anyDone) executed.set(s, [...(executed.get(s) ?? []), r.id]);
      if (r.status === "verified")
        verified.set(s, [...(verified.get(s) ?? []), r.id]);
    }
  }
  return { activated, executed, verified };
}

export function skillsStatus(root: string, cfg: Config, only?: string) {
  const staged = bundles(root);
  const activity = runActivity(root);
  const refs = only ? [only] : referencedSkills();
  const items: SkillInfo[] = refs.map((ref) => {
    const { origin, skill } = parseSkillRef(ref);
    const evidence: string[] = [];
    const src = origin ? sources.find((s) => s.id === origin) : null;
    const referenced =
      origin === null
        ? workflows.some((w) => w.id === skill)
        : Boolean(src?.skills.some((k) => k.name === skill));
    const isStaged =
      origin === null
        ? Boolean(skillFile(ref))
        : staged.some((b) => b.id === origin && b.name === skill);
    if (isStaged)
      evidence.push(
        origin === null
          ? "bundled in the Backstage kit"
          : `staged bundle ${origin}/${skill}`,
      );
    const installed = cfg.agents.some((c) => {
      const dir = clients[c]?.skills;
      return Boolean(
        dir && existsSync(scoped(root, `${dir}/${skill}/SKILL.md`)),
      );
    });
    if (installed)
      evidence.push("SKILL.md present in a configured client skill path");
    const available =
      origin === null
        ? cfg.skills.includes(skill) && !cfg.disableSkills.includes(skill)
        : installed;
    const act = activity.activated.get(ref) ?? [];
    const exe = activity.executed.get(ref) ?? [];
    const ver = activity.verified.get(ref) ?? [];
    if (act.length)
      evidence.push(`activation receipts: ${act.slice(0, 3).join(", ")}`);
    const stages: Record<Readiness, boolean> = {
      referenced,
      staged: isStaged,
      installed,
      available,
      activated: act.length > 0,
      executed: exe.length > 0,
      verified: ver.length > 0,
    };
    const highest = [...READINESS].reverse().find((s) => stages[s]) ?? "absent";
    return { ref, origin: origin ?? "first-party", stages, highest, evidence };
  });
  return {
    skills: items,
    note: "Readiness transitions are tracked separately; an activated (routed) skill is not an executed or verified workflow.",
  };
}

export function skillsExplain(ref: string) {
  const { origin, skill } = parseSkillRef(ref);
  const usedBy = engines
    .map((e) => {
      if (e.skills.required.includes(ref))
        return { engine: e.id, activation: "required" };
      const cond = Object.entries(e.skills.conditional ?? {}).find(([, list]) =>
        list.includes(ref),
      );
      return cond
        ? { engine: e.id, activation: `conditional: ${cond[0]}` }
        : null;
    })
    .filter(Boolean);
  const file = skillFile(ref);
  const text = file ? readFileSync(file, "utf8") : null;
  const src = origin ? sources.find((s) => s.id === origin) : null;
  if (!file && !src?.skills.some((k) => k.name === skill))
    throw Error(
      `Unknown skill '${ref}'. Upstream skills use origin:skill, for example emil-skills:review-animations.`,
    );
  return {
    ref,
    origin: origin ?? "first-party",
    usedBy,
    instructionTokens: text
      ? { value: estimateTokens(text), source: "estimate" }
      : { value: null, source: "upstream; staged copy required to measure" },
    loading: {
      L0: "discovery metadata (name, description)",
      L1: "concise guidance from the route decision",
      L2: "the full SKILL.md when the route selects it",
      L3: "referenced material only when the skill links it",
      L4: "tools or scripts through the gateway",
      L5: "full plugin assets when the plugin requires them",
    },
    source: src
      ? {
          id: src.id,
          url: src.source,
          revision: src.revision,
          license: src.license,
          path: src.skills.find((k) => k.name === skill)?.path,
        }
      : { id: "backstage", path: `skills/${skill}/SKILL.md`, license: "MIT" },
  };
}

/** Duplicate names, unresolved references, and engine registry validity. */
export function skillsDoctor() {
  const problems: string[] = [];
  const firstParty = new Set(workflows.map((w) => w.id));
  const upstreamNames = new Map<string, string[]>();
  for (const s of sources)
    for (const k of s.skills)
      upstreamNames.set(k.name, [...(upstreamNames.get(k.name) ?? []), s.id]);
  const duplicates = [...upstreamNames.entries()]
    .filter(([name, ids]) => ids.length > 1 || firstParty.has(name))
    .map(([name, ids]) => ({
      name,
      origins: [...(firstParty.has(name) ? ["backstage"] : []), ...ids],
    }));
  for (const w of workflows)
    if (!skillFile(w.id))
      problems.push(`workflow ${w.id} has no bundled SKILL.md`);
  const engineCheck = validateEngines();
  problems.push(...engineCheck.errors);
  return {
    status: problems.length ? "fail" : "pass",
    problems,
    duplicates,
    precedence:
      "Origin-qualified references (origin:skill) resolve exactly; on name collisions first-party Backstage skills win over upstream skills, then the more specific, pinned and compatible source.",
  };
}
