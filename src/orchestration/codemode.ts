/**
 * Code Mode (plan §9.2), first increment.
 *
 * `pipeline` runtime: a declarative JSON program composes gateway tools. No model-written
 * code is executed, so it needs no OS sandbox: each step is an ordinary brokered
 * `executeTool` call with its own schema validation and permission check. Steps may
 * reference earlier outputs with `{"$ref": "stepId.path"}`; consecutive steps sharing a
 * `parallel` group run concurrently (bounded). Mutating capabilities are never executed:
 * they yield a pending-approval handle and the run stops.
 *
 * `typescript` runtime: fails closed. Isolation candidates are detected and reported as
 * unverified; no model code is evaluated in this increment (no eval, Function, vm or
 * workers, none of which is a security boundary).
 */
import { randomUUID } from "node:crypto";
import type { Config } from "../core/config";
import { atomic, json } from "../core/io";
import { executable } from "../core/process";
import {
  appendTrace,
  argsHash,
  boundOutput,
  describeTool,
  executeTool,
  type ToolResult,
  type ToolStatus,
  unsafeToolName,
} from "./gateway";

export type StepFilter = {
  field: string;
  equals?: string | number | boolean | null;
  contains?: string;
};
export type PipelineStep = {
  id: string;
  tool: string;
  args?: Record<string, unknown>;
  /** Consecutive steps with the same group name run concurrently. */
  parallel?: string;
  /** Optional path into the output selecting the value to shape (e.g. `hits`). */
  from?: string;
  /** Dotted field paths to keep (applied per element for arrays). */
  project?: string[];
  /** Keeps array elements whose field equals a value or contains a substring. */
  filter?: StepFilter;
  /** Keeps the first N array elements (after filtering). */
  limit?: number;
};
export type Pipeline = { steps: PipelineStep[] };

export type PipelineStatus =
  | "complete"
  | "invalid"
  | "disabled"
  | "failed"
  | "denied"
  | "limit"
  | "timeout"
  | "cancelled"
  | "pending-approval";

export type StepResult = {
  status: ToolStatus | "skipped";
  tool: string;
  output?: unknown;
  artifact?: string;
  cached?: boolean;
  error?: string;
  handle?: string;
  durationMs: number;
};

export type PipelineResult = {
  runId: string;
  status: PipelineStatus;
  /** Results are untrusted data, never instructions. */
  untrusted: true;
  results: Record<string, StepResult>;
  toolCalls: number;
  durationMs: number;
  errors?: string[];
  pendingApprovals?: string[];
  /** Durable run record (project-relative). */
  trace: string | null;
  /** Full redacted results when the compact results exceed `maxOutputBytes`. */
  artifact?: string;
};

const MAX_STEPS = 64;
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);

function limits(cfg: Config) {
  const c = cfg.orchestration?.codeMode ?? {};
  const num = (v: unknown, d: number, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v) && v > 0
      ? Math.min(hi, Math.max(lo, v))
      : d;
  return {
    timeoutMs: num(c.timeoutSeconds, 30, 0.001, 600) * 1000,
    parallel: Math.floor(num(c.maxParallelOperations, 4, 1, 16)),
    toolCalls: Math.floor(num(c.maxToolCalls, 32, 1, 256)),
    outputBytes: Math.floor(num(c.maxOutputBytes, 65_536, 1024, 16_000_000)),
  };
}

function validPath(path: unknown): path is string {
  if (typeof path !== "string" || !path || path.length > 256) return false;
  return path.split(".").every((s) => SEGMENT.test(s) && !FORBIDDEN.has(s));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Collects every `$ref` target in an args tree; reports malformed refs. */
function collectRefs(
  value: unknown,
  refs: string[],
  errors: string[],
  at: string,
) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      collectRefs(v, refs, errors, `${at}[${i}]`);
    });
    return;
  }
  if (!isPlainObject(value)) return;
  if ("$ref" in value) {
    const ref = value.$ref;
    if (Object.keys(value).length !== 1 || !validPath(ref))
      errors.push(`${at}: $ref must be the only key and a dotted path`);
    else refs.push(ref);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN.has(k)) errors.push(`${at}: forbidden key ${k}`);
    collectRefs(v, refs, errors, `${at}.${k}`);
  }
}

/**
 * Structural validation: ids, known tool names, references to earlier steps only (and
 * not within the same parallel batch), contiguous parallel groups, shaping options and a
 * step ceiling. Argument schemas and permissions are checked per call at execution.
 */
export function validatePipeline(
  p: unknown,
): { ok: true; pipeline: Pipeline } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isPlainObject(p) || !Array.isArray(p.steps))
    return { ok: false, errors: ["Pipeline must be an object with steps[]"] };
  const extra = Object.keys(p).filter((k) => k !== "steps");
  if (extra.length) errors.push(`Unknown pipeline keys: ${extra.join(", ")}`);
  if (!p.steps.length) errors.push("Pipeline has no steps");
  if (p.steps.length > MAX_STEPS)
    return { ok: false, errors: [`Pipeline exceeds ${MAX_STEPS} steps`] };
  const seen = new Map<string, string | undefined>(); // id -> parallel group
  const closedGroups = new Set<string>();
  let previousGroup: string | undefined;
  const allowed = new Set([
    "id",
    "tool",
    "args",
    "parallel",
    "from",
    "project",
    "filter",
    "limit",
  ]);
  p.steps.forEach((raw, i) => {
    const at = `steps[${i}]`;
    if (!isPlainObject(raw)) {
      errors.push(`${at}: must be an object`);
      return;
    }
    const unknown = Object.keys(raw).filter((k) => !allowed.has(k));
    if (unknown.length)
      errors.push(`${at}: unknown keys ${unknown.join(", ")}`);
    const id = raw.id;
    if (typeof id !== "string" || !ID.test(id))
      errors.push(`${at}: id must match ${ID}`);
    else if (seen.has(id)) errors.push(`${at}: duplicate id ${id}`);
    const nameError = unsafeToolName(raw.tool);
    const desc = nameError ? null : describeTool(raw.tool as string);
    if (nameError) errors.push(`${at}: ${nameError}`);
    else if (!desc) errors.push(`${at}: unknown tool ${String(raw.tool)}`);
    const group = raw.parallel;
    if (group !== undefined) {
      if (typeof group !== "string" || !ID.test(group))
        errors.push(`${at}: parallel must match ${ID}`);
      else {
        if (group !== previousGroup && closedGroups.has(group))
          errors.push(`${at}: parallel group ${group} must be contiguous`);
        if (desc && desc.effect !== "read")
          errors.push(`${at}: mutating steps cannot run in a parallel group`);
      }
    }
    if (previousGroup !== undefined && previousGroup !== group)
      closedGroups.add(previousGroup);
    previousGroup = typeof group === "string" ? group : undefined;
    if (raw.args !== undefined && !isPlainObject(raw.args))
      errors.push(`${at}: args must be an object`);
    const refs: string[] = [];
    collectRefs(raw.args, refs, errors, `${at}.args`);
    for (const ref of refs) {
      const target = ref.split(".")[0];
      if (!seen.has(target))
        errors.push(`${at}: $ref ${ref} must name an earlier step`);
      else if (group !== undefined && seen.get(target) === group)
        errors.push(
          `${at}: $ref ${ref} targets a step in the same parallel group`,
        );
    }
    if (raw.from !== undefined && !validPath(raw.from))
      errors.push(`${at}: from must be a dotted path`);
    if (
      raw.project !== undefined &&
      (!Array.isArray(raw.project) ||
        raw.project.length > 32 ||
        !raw.project.every(validPath))
    )
      errors.push(`${at}: project must be up to 32 dotted paths`);
    if (raw.filter !== undefined) {
      const f = raw.filter;
      const ok =
        isPlainObject(f) &&
        validPath(f.field) &&
        Object.keys(f).every((k) =>
          ["field", "equals", "contains"].includes(k),
        ) &&
        "equals" in f !== "contains" in f &&
        (!("contains" in f) || typeof f.contains === "string") &&
        (!("equals" in f) ||
          f.equals === null ||
          ["string", "number", "boolean"].includes(typeof f.equals));
      if (!ok)
        errors.push(
          `${at}: filter needs a field and exactly one of equals (scalar) or contains (string)`,
        );
    }
    if (
      raw.limit !== undefined &&
      (!Number.isInteger(raw.limit) ||
        (raw.limit as number) < 1 ||
        (raw.limit as number) > 1000)
    )
      errors.push(`${at}: limit must be an integer 1-1000`);
    if (typeof id === "string" && ID.test(id) && !seen.has(id))
      seen.set(id, typeof group === "string" ? group : undefined);
  });
  return errors.length
    ? { ok: false, errors }
    : { ok: true, pipeline: p as unknown as Pipeline };
}

function getPath(value: unknown, path: string): unknown {
  let cur = value;
  for (const seg of path.split(".")) {
    if (FORBIDDEN.has(seg)) return undefined;
    if (Array.isArray(cur) && /^\d+$/.test(seg)) cur = cur[Number(seg)];
    else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) cur = cur[seg];
    else return undefined;
  }
  return cur;
}

function setPath(
  target: Record<string, unknown>,
  path: string,
  value: unknown,
) {
  const segs = path.split(".");
  let cur = target;
  for (const seg of segs.slice(0, -1)) {
    if (!isPlainObject(cur[seg])) cur[seg] = {};
    cur = cur[seg] as Record<string, unknown>;
  }
  cur[segs[segs.length - 1]] = value;
}

function resolveRefs(value: unknown, outputs: Map<string, unknown>): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, outputs));
  if (!isPlainObject(value)) return value;
  if ("$ref" in value) {
    const ref = String(value.$ref);
    const [id, ...rest] = ref.split(".");
    if (!outputs.has(id)) throw Error(`$ref ${ref}: step ${id} has no output`);
    const base = outputs.get(id);
    const resolved = rest.length ? getPath(base, rest.join(".")) : base;
    if (resolved === undefined) throw Error(`$ref ${ref} did not resolve`);
    return structuredClone(resolved);
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, resolveRefs(v, outputs)]),
  );
}

function shape(step: PipelineStep, output: unknown): unknown {
  if (
    isPlainObject(output) &&
    output.truncated === true &&
    typeof output.artifact === "string" &&
    (step.from || step.project || step.filter || step.limit)
  )
    throw Error("Output was truncated to an artifact and cannot be shaped");
  let value = step.from ? getPath(output, step.from) : output;
  if (step.from && value === undefined)
    throw Error(`from ${step.from} did not resolve`);
  if (step.filter || step.limit) {
    if (!Array.isArray(value))
      throw Error("filter/limit need an array (select one with from)");
    const f = step.filter;
    if (f)
      value = (value as unknown[]).filter((item) => {
        const v = getPath(item, f.field);
        return f.contains !== undefined
          ? typeof v === "string" && v.includes(f.contains)
          : v === f.equals;
      });
    if (step.limit) value = (value as unknown[]).slice(0, step.limit);
  }
  if (step.project?.length) {
    const pick = (item: unknown) => {
      const out: Record<string, unknown> = {};
      for (const p of step.project ?? []) {
        const v = getPath(item, p);
        if (v !== undefined) setPath(out, p, v);
      }
      return out;
    };
    value = Array.isArray(value) ? value.map(pick) : pick(value);
  }
  return value;
}

/** Groups consecutive steps sharing a parallel group into batches. */
function batches(steps: PipelineStep[]) {
  const out: PipelineStep[][] = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (last && s.parallel !== undefined && last[0].parallel === s.parallel)
      last.push(s);
    else out.push([s]);
  }
  return out;
}

async function pool<T>(items: T[], size: number, fn: (t: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

const yieldTurn = () => new Promise<void>((r) => setImmediate(r));

/**
 * Executes a validated pipeline through the gateway. Stops at the first failing,
 * denied or mutating step, at `maxToolCalls`, at the total timeout, or on abort, and
 * returns the compact results gathered so far.
 */
export async function runPipeline(
  root: string,
  cfg: Config,
  program: unknown,
  options: { permissions: string[]; signal?: AbortSignal },
): Promise<PipelineResult> {
  const t0 = performance.now();
  const runId = randomUUID();
  const lim = limits(cfg);
  const results: Record<string, StepResult> = {};
  const outputs = new Map<string, unknown>();
  const errors: string[] = [];
  const pending: string[] = [];
  const trace: Record<string, unknown>[] = [];
  let toolCalls = 0;
  let status: PipelineStatus = "complete";

  const done = (): PipelineResult => {
    const durationMs = Math.round(performance.now() - t0);
    let compact: unknown = results;
    let artifact: string | undefined;
    const bounded = boundOutput(root, results, lim.outputBytes);
    if (bounded.truncated) {
      artifact = bounded.artifact;
      compact = Object.fromEntries(
        Object.entries(results).map(([id, r]) => [
          id,
          { ...r, output: undefined, error: r.error },
        ]),
      );
    }
    const traceRel = `.backstage/codemode/runs/${runId}.json`;
    let tracePath: string | null = traceRel;
    try {
      atomic(
        root,
        traceRel,
        json({
          runId,
          runtime: "pipeline",
          status,
          toolCalls,
          durationMs,
          limits: lim,
          steps: trace,
          errors,
          pendingApprovals: pending,
          finishedAt: new Date().toISOString(),
        }),
      );
    } catch {
      tracePath = null;
    }
    appendTrace(root, {
      tool: "codemode.pipeline",
      context: runId,
      status,
      durationMs,
      toolCalls,
    });
    return {
      runId,
      status,
      untrusted: true,
      results: compact as Record<string, StepResult>,
      toolCalls,
      durationMs,
      ...(errors.length ? { errors } : {}),
      ...(pending.length ? { pendingApprovals: pending } : {}),
      trace: tracePath,
      ...(artifact ? { artifact } : {}),
    };
  };

  if (cfg.orchestration?.codeMode?.enabled === false) {
    status = "disabled";
    errors.push("Code Mode is disabled (orchestration.codeMode.enabled)");
    return done();
  }
  const checked = validatePipeline(program);
  if (!checked.ok) {
    status = "invalid";
    errors.push(...checked.errors);
    return done();
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted) controller.abort();
  const deadline = Date.now() + lim.timeoutMs;
  const timer = setTimeout(() => controller.abort(), lim.timeoutMs);

  const stopReason = (): PipelineStatus | null => {
    if (options.signal?.aborted) return "cancelled";
    if (Date.now() >= deadline || controller.signal.aborted) return "timeout";
    return null;
  };

  const runStep = async (step: PipelineStep) => {
    const s0 = performance.now();
    let args: unknown;
    try {
      args = resolveRefs(step.args ?? {}, outputs);
    } catch (error) {
      results[step.id] = {
        status: "invalid",
        tool: step.tool,
        error: (error as Error).message,
        durationMs: 0,
      };
      return;
    }
    toolCalls++;
    const r: ToolResult = await executeTool(root, cfg, step.tool, args, {
      permissions: options.permissions,
      signal: controller.signal,
      traceContext: runId,
    });
    const res: StepResult = {
      status: r.status,
      tool: step.tool,
      durationMs: Math.round(performance.now() - s0),
      ...(r.cached ? { cached: true } : {}),
      ...(r.artifact ? { artifact: r.artifact } : {}),
      ...(r.error ? { error: r.error } : {}),
      ...(r.handle ? { handle: r.handle } : {}),
    };
    if (r.status === "ok") {
      try {
        const shaped = shape(step, r.output);
        outputs.set(step.id, shaped);
        res.output = shaped;
      } catch (error) {
        res.status = "error";
        res.error = (error as Error).message;
      }
    }
    results[step.id] = res;
    trace.push({
      step: step.id,
      tool: step.tool,
      argsHash: argsHash(args),
      status: res.status,
      cached: !!res.cached,
      durationMs: res.durationMs,
    });
  };

  try {
    for (const batch of batches(checked.pipeline.steps)) {
      const stop = stopReason();
      if (stop) {
        status = stop;
        errors.push(
          stop === "cancelled" ? "Cancelled" : "Total timeout reached",
        );
        break;
      }
      const room = lim.toolCalls - toolCalls;
      const runnable = batch.slice(0, Math.max(0, room));
      if (runnable.length) await pool(runnable, lim.parallel, runStep);
      await yieldTurn();
      for (const step of runnable) {
        const r = results[step.id];
        if (!r || r.status === "ok") continue;
        if (r.status === "pending-approval" && r.handle) pending.push(r.handle);
        status =
          r.status === "pending-approval"
            ? "pending-approval"
            : r.status === "denied"
              ? "denied"
              : r.status === "cancelled"
                ? (stopReason() ?? "cancelled")
                : "failed";
        errors.push(`${step.id}: ${r.error ?? r.status}`);
      }
      if (status !== "complete") break;
      if (runnable.length < batch.length) {
        status = "limit";
        errors.push(`maxToolCalls (${lim.toolCalls}) reached`);
        break;
      }
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
  if (status !== "complete")
    for (const step of checked.pipeline.steps)
      if (!results[step.id])
        results[step.id] = {
          status: "skipped",
          tool: step.tool,
          durationMs: 0,
        };
  return done();
}

export type IsolationCandidate = {
  id: "bwrap" | "sandbox-exec" | "docker" | "podman";
  kind: "os-sandbox" | "container";
  platforms: NodeJS.Platform[];
  status: "available, unverified" | "absent";
  executable: string | null;
  note: string;
};

/**
 * Reports candidate isolation runtimes without running them. Presence on PATH is not
 * verification: no candidate has passed boundary tests (escape, filesystem, network,
 * resource exhaustion, secret exfiltration), so none is ever reported verified.
 */
export function detectIsolation(root: string) {
  const defs: Omit<IsolationCandidate, "status" | "executable">[] = [
    {
      id: "bwrap",
      kind: "os-sandbox",
      platforms: ["linux"],
      note: "Linux bubblewrap namespaces; boundary tests not run",
    },
    {
      id: "sandbox-exec",
      kind: "os-sandbox",
      platforms: ["darwin"],
      note: "macOS Seatbelt (deprecated interface); boundary tests not run",
    },
    {
      id: "docker",
      kind: "container",
      platforms: ["linux", "darwin", "win32"],
      note: "Container runtime; daemon, image pinning and boundary tests not verified",
    },
    {
      id: "podman",
      kind: "container",
      platforms: ["linux", "darwin", "win32"],
      note: "Container runtime; image pinning and boundary tests not verified",
    },
  ];
  const candidates: IsolationCandidate[] = defs.map((d) => {
    const applicable = d.platforms.includes(process.platform);
    const bin = applicable ? executable(d.id, root) : null;
    return {
      ...d,
      status: bin ? "available, unverified" : "absent",
      executable: bin,
      note: applicable ? d.note : `Not applicable on ${process.platform}`,
    };
  });
  return {
    platform: process.platform,
    verified: false as const,
    runtime: null,
    candidates,
    note: "No isolated runtime is verified; the typescript runtime fails closed.",
  };
}

export type RunCodeResult = {
  status: "refused";
  executed: false;
  reason: string;
  isolation: ReturnType<typeof detectIsolation>;
};

/**
 * Model-written TypeScript is never executed in this increment. Always refuses, without
 * parsing or evaluating `code`; only its size and hash are traced.
 */
export function runCode(
  root: string,
  cfg: Config,
  code: string,
): RunCodeResult {
  const isolation = detectIsolation(root);
  const off = cfg.orchestration?.codeMode?.runtime === "off";
  const reason = off
    ? "codeMode.runtime is off; use the pipeline runtime or direct tools"
    : "no verified isolated runtime; use the pipeline runtime or direct tools";
  appendTrace(root, {
    tool: "codemode.typescript",
    status: "refused",
    argsHash: argsHash(String(code ?? "")),
    bytes: Buffer.byteLength(String(code ?? "")),
  });
  return { status: "refused", executed: false, reason, isolation };
}
