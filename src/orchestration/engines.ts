import registry from "../../registry/engines.json";
import sources from "../../registry/sources.json";
import workflows from "../../registry/workflows.json";
import {
  EXECUTION_PROFILES,
  type ExecutionProfile,
  LIFECYCLE_STAGES,
  type LifecycleStageId,
} from "./contracts";

export type EngineStage = {
  id: string;
  phase: LifecycleStageId;
  action: string;
  dependsOn?: string[];
  /** Condition under which the stage runs (e.g. motion, authorized-active-test). */
  when?: string;
};

export type Engine = {
  id: string;
  title: string;
  priority: "P0" | "P1" | "P2";
  /** pilot: executed end to end by tests; recipe: declared, routed and composed. */
  status: "pilot" | "recipe";
  inherits: string;
  triggers: string[];
  keywords: string[];
  pathHints?: string[];
  stacks?: string[];
  profiles: ExecutionProfile[];
  skills: { required: string[]; conditional?: Record<string, string[]> };
  providers?: string[];
  stages: EngineStage[];
  artifacts: string[];
  reviewProfiles: string[];
  qualityGates: string[];
  permissions: string[];
  budget: { mode: string };
  approval?: "design" | "architecture" | "critical";
  simulation: "offered" | "off-by-default";
  research?: "recommended";
  inputs: string[];
  outputs: string[];
  prerequisites?: string[];
  fallback: string;
  fixtures: string[];
};

type RawEngine = Partial<Engine> & { id: string };

export const ENGINE_LIFECYCLE = registry.lifecycle;

/** Engines with registry defaults applied. */
export const engines: Engine[] = (registry.engines as RawEngine[]).map(
  (e) =>
    ({
      ...registry.defaults,
      ...e,
      profiles: (e.profiles ??
        registry.defaults.profiles) as ExecutionProfile[],
      permissions: e.permissions ?? registry.defaults.permissions,
      budget: e.budget ?? registry.defaults.budget,
      simulation: (e.simulation ?? registry.defaults.simulation) as
        | "offered"
        | "off-by-default",
      fallback: e.fallback ?? registry.defaults.fallback,
      inherits: e.inherits ?? registry.defaults.inherits,
    }) as Engine,
);

export function engineById(id: string): Engine {
  const e = engines.find((x) => x.id === id);
  if (!e) throw Error(`Unknown engine '${id}'. Run backstage engines list.`);
  return e;
}

/** Splits an `origin:skill` upstream reference. */
export function parseSkillRef(ref: string) {
  const i = ref.indexOf(":");
  return i < 0
    ? { origin: null, skill: ref }
    : { origin: ref.slice(0, i), skill: ref.slice(i + 1) };
}

const RESERVED = new Set<string>(LIFECYCLE_STAGES);

/**
 * Validates the engine registry: shared lifecycle inheritance, unique IDs, known
 * phases, stage dependency integrity and cycles, skills that resolve to a first-party
 * workflow or a pinned upstream skill, known providers and profiles. Recipes cannot
 * declare lifecycle stage IDs (and therefore cannot replace or remove the inherited
 * review, approval or evidence stages).
 */
export function validateEngines(list: Engine[] = engines) {
  const errors: string[] = [];
  const firstParty = new Set(workflows.map((w) => w.id));
  const upstream = new Map(
    sources.map((s) => [s.id, new Set(s.skills.map((k) => k.name))]),
  );
  const seen = new Set<string>();
  for (const e of list) {
    const at = `engine '${e.id}'`;
    if (seen.has(e.id)) errors.push(`${at}: duplicate engine id`);
    seen.add(e.id);
    if (e.inherits !== ENGINE_LIFECYCLE)
      errors.push(`${at}: must inherit ${ENGINE_LIFECYCLE}`);
    if (!e.triggers.length) errors.push(`${at}: declares no triggers`);
    for (const p of e.profiles)
      if (!(EXECUTION_PROFILES as readonly string[]).includes(p))
        errors.push(`${at}: unknown profile '${p}'`);
    const skills = [
      ...e.skills.required,
      ...Object.values(e.skills.conditional ?? {}).flat(),
    ];
    for (const ref of skills) {
      const { origin, skill } = parseSkillRef(ref);
      if (origin === null) {
        if (!firstParty.has(skill))
          errors.push(`${at}: unknown first-party skill '${skill}'`);
      } else if (!upstream.has(origin))
        errors.push(`${at}: unknown upstream source '${origin}'`);
      else if (!upstream.get(origin)?.has(skill))
        errors.push(`${at}: '${origin}' pins no skill named '${skill}'`);
    }
    for (const p of e.providers ?? [])
      if (!upstream.has(p)) errors.push(`${at}: unknown provider '${p}'`);
    const ids = new Set<string>();
    for (const s of e.stages) {
      if (RESERVED.has(s.id))
        errors.push(
          `${at}: stage '${s.id}' reuses a shared lifecycle stage id; recipes cannot replace inherited stages`,
        );
      if (ids.has(s.id)) errors.push(`${at}: duplicate stage '${s.id}'`);
      ids.add(s.id);
      if (!(LIFECYCLE_STAGES as readonly string[]).includes(s.phase))
        errors.push(`${at}: stage '${s.id}' has unknown phase '${s.phase}'`);
      if (
        ["approval", "plan-review", "implementation-review"].includes(s.phase)
      )
        errors.push(
          `${at}: stage '${s.id}' attaches to inherited gate '${s.phase}'; gates are owned by the shared lifecycle`,
        );
    }
    for (const s of e.stages)
      for (const d of s.dependsOn ?? [])
        if (!ids.has(d))
          errors.push(`${at}: stage '${s.id}' depends on missing '${d}'`);
    const cycle = findCycle(
      e.stages.map((s) => ({ id: s.id, dependsOn: s.dependsOn ?? [] })),
    );
    if (cycle) errors.push(`${at}: stage cycle ${cycle.join(" -> ")}`);
    if (!e.artifacts.length) errors.push(`${at}: declares no artifacts`);
    if (!e.reviewProfiles.length)
      errors.push(`${at}: declares no review profiles`);
    if (!e.fixtures.length) errors.push(`${at}: declares no test fixtures`);
  }
  return { valid: errors.length === 0, count: list.length, errors };
}

/** Returns one dependency cycle (as a path) or null. */
export function findCycle(
  nodes: { id: string; dependsOn: string[] }[],
): string[] | null {
  const deps = new Map(nodes.map((n) => [n.id, n.dependsOn]));
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    const s = state.get(id);
    if (s === 2) return null;
    if (s === 1) return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, 1);
    stack.push(id);
    for (const d of deps.get(id) ?? []) {
      if (!deps.has(d)) continue;
      const found = visit(d);
      if (found) return found;
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const n of nodes) {
    const found = visit(n.id);
    if (found) return found;
  }
  return null;
}

export function listEngines() {
  return engines.map((e) => ({
    id: e.id,
    title: e.title,
    priority: e.priority,
    status: e.status,
    skills: e.skills.required,
    approval: e.approval ?? null,
    simulation: e.simulation,
  }));
}
