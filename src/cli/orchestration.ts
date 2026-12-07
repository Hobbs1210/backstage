import { readFileSync } from "node:fs";
import {
  agentsCapabilities,
  agentsDoctor,
  agentsRepairPlan,
  agentsStatus,
  agentsVerify,
} from "../agents/capabilities";
import type { Config } from "../core/config";
import { digest, scoped } from "../core/io";
import { unresolvedPresets } from "../detection/presets";
import { scan } from "../detection/scan";
import { routingBenchmark } from "../orchestration/benchmark";
import {
  detectIsolation,
  runCode,
  runPipeline,
} from "../orchestration/codemode";
import {
  EXECUTION_PROFILES,
  type ReviewerProvenance,
} from "../orchestration/contracts";
import {
  engineById,
  listEngines,
  validateEngines,
} from "../orchestration/engines";
import {
  describeTool,
  executeTool,
  GATEWAY_PERMISSIONS,
  listTools,
  toolHealth,
} from "../orchestration/gateway";
import {
  composePlan,
  explainEngine,
  topoOrder,
} from "../orchestration/lifecycle";
import { issueReceipt } from "../orchestration/receipts";
import {
  invalidateResearchCache,
  planResearch,
  type ResearchRequest,
  researchSources,
  runResearch,
} from "../orchestration/research";
import {
  type FindingInput,
  loadLedger,
  PROFILE_MAX_ROUNDS,
  recordReview,
  resolveFinding,
  reviewGate,
} from "../orchestration/review";
import { route } from "../orchestration/router";
import {
  advanceRun,
  approveRun,
  cancelRun,
  isRunId,
  listRuns,
  loadRun,
  pendingApproval,
  planRun,
  resumeRun,
  reviewedArtifactHash,
  runStatus,
  startRun,
} from "../orchestration/run";
import {
  cancelSimulation,
  compareScenarios,
  planSimulation,
  runSimulation,
  type SimulationRequest,
  simulationApproval,
  simulationProviders,
  simulationReport,
  simulationStatus,
} from "../orchestration/simulation";
import {
  skillsDoctor,
  skillsExplain,
  skillsStatus,
} from "../orchestration/skills";
import { bundlePlan } from "../registry/install";
import {
  type AuthorizationInput,
  createAuthorization,
  importFindings,
  listAuthorizations,
  planAssessment,
  runAssessment,
  securityRegister,
} from "../security/assessment";
import type { HumanConfirm } from "./human";

export type OrchestrationContext = {
  root: string;
  cfg: Config;
  cmd: string;
  sub?: string;
  positionals: string[];
  v: (k: string) => string | undefined;
  flag: (k: string) => boolean;
  apply: boolean;
  dry: boolean;
  /** Human confirmation at the controlling terminal (never available to agents). */
  confirm?: HumanConfirm;
  nonInteractive?: boolean;
};

const NOT_HANDLED = Symbol("not-handled");
export { NOT_HANDLED };

function executionProfile(raw?: string) {
  if (raw === undefined) return undefined;
  if (!(EXECUTION_PROFILES as readonly string[]).includes(raw))
    throw Error(
      `Invalid --execution '${raw}'. Choose one of: ${EXECUTION_PROFILES.join(", ")}`,
    );
  return raw;
}

function requestText(words: string[]) {
  const text = words.join(" ").trim();
  if (!text)
    throw Error(
      'Describe the request, for example: backstage route "add an invoices endpoint"',
    );
  if (text.length > 4000)
    throw Error("Request is too long (4000 characters max)");
  return text;
}

function positiveInt(raw: string, name: string, max: number) {
  if (!/^\d+$/.test(raw.trim()) || Number(raw) < 1 || Number(raw) > max)
    throw Error(`Invalid --${name} '${raw}' (expected an integer 1-${max})`);
  return Number(raw);
}

/** Keeps file arguments inside the project (scoped rejects traversal and symlink escapes). */
function confined(root: string, rel: string) {
  return scoped(root, rel.replace(/^\.\//, ""));
}

function readJson<T>(root: string, rel: string): T {
  return JSON.parse(
    readFileSync(scoped(root, rel.replace(/^\.\//, "")), "utf8"),
  ) as T;
}

/**
 * Backstage 2 orchestration commands. Returns NOT_HANDLED for commands and
 * subcommands it does not own so the existing CLI keeps its behavior.
 */
export function orchestrationCommand(ctx: OrchestrationContext): unknown {
  const { root, cfg, cmd, sub, positionals, v, flag, apply } = ctx;
  const facts = () => scan(root, cfg.exclude, cfg.spec, cfg.preview);

  if (cmd === "route") {
    if (cfg.orchestration?.routing === "off")
      return {
        status: "skipped",
        reason: "orchestration.routing is off in configuration",
      };
    const scanned = facts();
    const open = unresolvedPresets(
      scanned,
      cfg.skills,
      cfg.suggestions?.ignorePresets,
    );
    // Recommended presets nobody enabled or ignored: surfaced on every route result so
    // the agent resolves them before starting instead of skipping them silently.
    const unresolved = open.length
      ? {
          unresolvedPresets: open,
          unresolvedPresetsNote:
            "Enable each recommended preset with its command, or list it under suggestions.ignorePresets in backstage.yaml, before starting work.",
        }
      : {};
    const decision = route({
      request: requestText(positionals.slice(1)),
      stack: scanned.profiles,
      paths: v("path") ? [v("path") as string] : undefined,
      overrides: {
        engine: v("engine"),
        profile: executionProfile(v("execution")),
      },
      simulationPolicy: {
        enabled: cfg.orchestration?.simulation?.enabled === true,
      },
    });
    if (apply) {
      if (!decision.executionAllowed)
        throw Error(
          `No consultation receipt: ${decision.explanation.filter((e) => e.startsWith("execution:")).join(" ")}`,
        );
      const receipt = issueReceipt(root, cfg, {
        sessionId: v("session"),
        decision,
        planDigest: digest(JSON.stringify(composePlan(decision).nodes)),
      });
      return { route: decision, receipt, ...unresolved };
    }
    if (flag("explain"))
      return {
        taskId: decision.taskId,
        engines: decision.engines,
        profile: decision.profile,
        risk: decision.risk,
        confidence: decision.confidence,
        explanation: decision.explanation,
        skills: [
          ...decision.requiredSkills,
          ...decision.conditionalSkills.map((c) => `${c.skill} (${c.reason})`),
        ],
        gates: decision.gates,
        simulation: decision.simulation,
        research: decision.research,
        missingInputs: decision.missingInputs,
        assumptions: decision.assumptions,
        executionAllowed: decision.executionAllowed,
        stages: topoOrder(composePlan(decision).nodes),
        ...unresolved,
      };
    return { ...decision, ...unresolved };
  }

  if (cmd === "research") {
    if (sub === "sources") return researchSources(root, cfg);
    if (sub === "cache") {
      if (positionals[2] !== "clear")
        throw Error("Usage: backstage research cache clear [KEY]");
      return invalidateResearchCache(root, positionals[3]);
    }
    if (sub === "plan" || sub === "run") {
      const req: ResearchRequest = {
        question: requestText(positionals.slice(2)),
        ...(v("domains")
          ? {
              allowedDomains: (v("domains") as string)
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : {}),
        ...(v("limit")
          ? { maxResults: positiveInt(v("limit") as string, "limit", 50) }
          : {}),
        ...(flag("authenticated") ? { authenticated: true } : {}),
      };
      const opts = {
        provider: v("provider"),
        fixture: v("file") ? confined(root, v("file") as string) : undefined,
      };
      return sub === "plan"
        ? planResearch(root, cfg, req, opts)
        : runResearch(root, cfg, req, { ...opts, refresh: flag("refresh") });
    }
    throw Error(
      "Usage: backstage research plan|run <question> [--provider agent-reach|fixture --file F] [--domains a,b] | sources | cache clear",
    );
  }

  if (cmd === "simulation") {
    const id = positionals[2];
    if (!sub || sub === "providers") return simulationProviders(root, cfg);
    if (sub === "status") return simulationStatus(root, id ?? "");
    if (sub === "cancel") return cancelSimulation(root, id ?? "");
    if (sub === "report" || sub === "inspect")
      return simulationReport(root, id ?? "");
    if (sub === "compare") return compareScenarios(root, positionals.slice(2));
    if (sub === "plan" || sub === "run") {
      const file = v("file");
      if (!file)
        throw Error(
          `Usage: backstage simulation ${sub} --file request.json [--provider ID]`,
        );
      const req = readJson<SimulationRequest>(root, file);
      if (sub === "run") delete req.approval;
      const provider = v("provider");
      const plan = planSimulation(root, cfg, req, { provider });
      if (sub === "plan") return plan;
      if (plan.decision === "denied") return { status: "denied", plan };
      // An approval inside the request file is never trusted: anyone can write one.
      // Every run is confirmed by a human at the controlling terminal, bound to the
      // request hash; agents (non-interactive) cannot approve.
      delete req.approval;
      if (ctx.nonInteractive || !ctx.confirm)
        throw Error(
          `Simulation needs human approval of request ${plan.requestHash}; run this command yourself in a terminal`,
        );
      if (
        !ctx.confirm(
          `Run a ${req.profile} simulation (hypothetical results only) for '${req.question.slice(0, 80)}'`,
          plan.requestHash,
        )
      )
        throw Error("Simulation approval was not confirmed at the terminal");
      req.approval = simulationApproval(
        plan.requestHash,
        req.profile,
        "human-terminal",
      );
      return runSimulation(root, cfg, req, { provider });
    }
    throw Error(
      "Usage: backstage simulation providers|plan|run --file F [--provider ID]|status|cancel|report <id>|compare <id> <id>",
    );
  }

  if (
    cmd === "security" &&
    sub &&
    ["authorize", "authorizations", "assess", "import", "register"].includes(
      sub,
    )
  ) {
    if (sub === "authorizations") return listAuthorizations(root);
    if (sub === "register") return securityRegister(root);
    if (sub === "authorize") {
      const file = v("file");
      if (!file)
        throw Error(
          "Usage: backstage security authorize --file authorization.json [--apply]",
        );
      return createAuthorization(
        root,
        readJson<AuthorizationInput>(root, file),
        { apply },
      );
    }
    if (sub === "import") {
      const file = positionals[2] ?? v("file");
      const format = v("format");
      if (!file || (format !== "sarif" && format !== "gitleaks"))
        throw Error(
          "Usage: backstage security import FILE --format sarif|gitleaks",
        );
      return importFindings(root, confined(root, file), { format });
    }
    // assess plan | assess run --approve DIGEST
    const mode = positionals[2] ?? "plan";
    const opts = { authorizationId: v("authorization"), target: v("target") };
    if (mode === "plan") return planAssessment(root, cfg, opts);
    if (mode !== "run")
      throw Error(
        "Usage: backstage security assess plan|run [--authorization ID] [--target URL] [--approve DIGEST]",
      );
    const planDigest = v("approve");
    if (!planDigest)
      throw Error(
        "Supply --approve with the digest from backstage security assess plan",
      );
    // Always confirmed at the terminal: computing the plan twice could otherwise let
    // an environment change between the check and the run skip the prompt.
    if (ctx.nonInteractive || !ctx.confirm)
      throw Error(
        "Running a security assessment needs a human at the terminal; run this command yourself",
      );
    if (
      !ctx.confirm(
        `Run the reviewed security assessment plan (${opts.target ?? "authorized target"})`,
        planDigest,
      )
    )
      throw Error("Assessment was not confirmed at the terminal");
    return runAssessment(root, cfg, { ...opts, planDigest });
  }

  if (cmd === "tools" || cmd === "codemode") {
    const DEFAULT_GRANTS = [
      "read:source",
      "read:project",
      "read:registry",
      "read:workflow",
      "route",
    ];
    const grants = v("permissions")
      ? (v("permissions") as string)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : DEFAULT_GRANTS;
    for (const g of grants)
      if (!(GATEWAY_PERMISSIONS as readonly string[]).includes(g))
        throw Error(
          `Unknown permission '${g}'. Choose from: ${GATEWAY_PERMISSIONS.join(", ")}`,
        );
    if (cmd === "tools") {
      if (!sub || sub === "list")
        return listTools(root, {
          query: positionals.slice(2).join(" ") || undefined,
        });
      if (sub === "describe") {
        const d = describeTool(positionals[2] ?? "");
        if (!d)
          throw Error(
            `Unknown tool '${positionals[2] ?? ""}'. Run backstage tools list.`,
          );
        return d;
      }
      if (sub === "health") return toolHealth(root);
      if (sub === "execute") {
        const name = positionals[2];
        if (!name)
          throw Error(
            "Usage: backstage tools execute NAME [--args JSON] [--permissions a,b]",
          );
        let args: unknown = {};
        try {
          args = v("args") ? JSON.parse(v("args") as string) : {};
        } catch {
          throw Error("--args must be JSON");
        }
        return executeTool(root, cfg, name, args, { permissions: grants });
      }
      throw Error(
        "Usage: backstage tools list [query]|describe NAME|health|execute NAME --args JSON",
      );
    }
    if (sub === "isolation") return detectIsolation(root);
    if (sub === "run") {
      const file = v("file") ?? positionals[2];
      if (!file)
        throw Error(
          "Usage: backstage codemode run --file pipeline.json [--permissions a,b]",
        );
      const program = readJson<unknown>(root, file);
      if (v("runtime") === "typescript")
        return runCode(root, cfg, JSON.stringify(program));
      return runPipeline(root, cfg, program, { permissions: grants });
    }
    throw Error(
      "Usage: backstage codemode run --file pipeline.json | isolation",
    );
  }

  if (cmd === "agents") {
    if (!sub || sub === "status") return agentsStatus(root, cfg);
    if (sub === "capabilities") return agentsCapabilities(cfg, root);
    if (sub === "doctor") return agentsDoctor(root, cfg);
    if (sub === "verify") return agentsVerify(root, cfg, { all: flag("all") });
    if (sub === "repair") {
      if (apply)
        throw Error(
          "agents repair only prints a plan; run the listed commands yourself (they keep their own plan/approve steps)",
        );
      return agentsRepairPlan(root, cfg);
    }
    throw Error(
      "Usage: backstage agents status|capabilities|doctor|verify [--all]|repair",
    );
  }

  if (cmd === "engines") {
    if (!sub || sub === "list") return listEngines();
    if (sub === "inspect") return engineById(positionals[2] ?? "");
    if (sub === "validate") {
      const r = validateEngines();
      return { status: r.valid ? "pass" : "fail", ...r };
    }
    throw Error("Usage: backstage engines list|inspect <id>|validate");
  }

  if (cmd === "workflows") {
    const id = positionals[2];
    if (sub === "plan") {
      const { decision, plan } = planRun(
        root,
        cfg,
        requestText(positionals.slice(2)),
        {
          engine: v("engine"),
          profile: executionProfile(v("execution")),
          simulationAccepted: flag("simulate"),
        },
      );
      return {
        route: decision,
        plan: { ...plan, order: topoOrder(plan.nodes) },
      };
    }
    if (sub === "explain") return explainEngine(id ?? "");
    if (sub === "run")
      return startRun(root, cfg, requestText(positionals.slice(2)), {
        engine: v("engine"),
        profile: executionProfile(v("execution")),
        simulationAccepted: flag("simulate"),
        task: v("task"),
        apply,
      });
    if (sub === "runs") return listRuns(root);
    if (sub === "advance") {
      if (!isRunId(id))
        throw Error(
          "Usage: backstage workflows advance run-xxxxxxxx --stage ID [--artifact F] [--evidence F] [--outcome ...]",
        );
      const stage = v("stage");
      if (!stage) throw Error("Supply --stage");
      const outcome = v("outcome");
      if (
        outcome &&
        ![
          "start",
          "verified",
          "failed",
          "completed_with_limitations",
          "blocked",
        ].includes(outcome)
      )
        throw Error(
          "Invalid --outcome. Choose start, verified, failed, completed_with_limitations, or blocked",
        );
      return advanceRun(root, cfg, id, {
        stage,
        outcome: outcome as never,
        artifact: v("artifact"),
        evidence: v("evidence"),
        note: v("note"),
        idempotencyKey: v("idempotency-key"),
        confirmWrite: flag("confirm-write"),
      });
    }
    if (isRunId(id) && sub === "approve") {
      const r = loadRun(root, id);
      const pending = pendingApproval(root, r);
      if (!pending)
        throw Error(
          "Nothing to approve yet: record a plan or proposal artifact first",
        );
      if (v("approve") && v("approve") !== pending.digest)
        throw Error(
          `--approve does not match the current digest ${pending.digest}; the artifact or revision changed`,
        );
      if (ctx.dry)
        return {
          ...pending,
          dryRun: true,
          next: "Run without --dry-run in your own terminal to approve",
        };
      if (ctx.nonInteractive || !ctx.confirm)
        throw Error(
          "Approving a run needs a human at the controlling terminal; --non-interactive and --json cannot approve it.",
        );
      if (
        !ctx.confirm(
          `Approve run ${r.id} ('${r.route.request.slice(0, 60)}') artifact ${pending.artifact}`,
          pending.digest,
        )
      )
        throw Error("Approval was not confirmed at the terminal");
      return approveRun(root, cfg, id, {
        approve: pending.digest,
        interactive: true,
      });
    }
    if (isRunId(id)) {
      if (sub === "status") return runStatus(root, cfg, id);
      if (sub === "show") return loadRun(root, id);
      if (sub === "resume") return resumeRun(root, cfg, id);
      if (sub === "cancel") return cancelRun(root, id);
    }
    return NOT_HANDLED;
  }

  if (
    cmd === "review" &&
    sub &&
    ["record", "resolve", "findings", "gate"].includes(sub)
  ) {
    const runId = positionals[2];
    if (!isRunId(runId))
      throw Error(`Usage: backstage review ${sub} run-xxxxxxxx ...`);
    if (sub === "findings") return loadLedger(root, runId);
    if (sub === "gate") {
      const stage = v("stage") ?? "implementation-review";
      const r = loadRun(root, runId);
      return reviewGate(root, runId, stage, {
        requireIndependent:
          flag("strict") ||
          ["advanced", "comprehensive"].includes(r.route.profile) ||
          ["high", "critical"].includes(r.route.risk.level),
        currentArtifactHash: reviewedArtifactHash(r, stage),
      });
    }
    if (sub === "resolve") {
      const finding = positionals[3];
      if (!finding)
        throw Error(
          "Usage: backstage review resolve run-xxxxxxxx <finding-id> --resolution fixed|accepted|rejected|verified --note TEXT",
        );
      return resolveFinding(
        root,
        runId,
        finding,
        (v("resolution") ?? "") as never,
        v("note") ?? "",
      );
    }
    // record
    const stage = v("stage");
    const artifact = v("artifact");
    if (!stage || !artifact)
      throw Error(
        "Supply --stage and --artifact (the immutable reviewed file)",
      );
    const run = loadRun(root, runId);
    const reviewNode = run.plan.nodes.find((n) => n.id === stage);
    if (!reviewNode || reviewNode.kind !== "review" || reviewNode.skipped)
      throw Error(`Stage '${stage}' is not an active review stage of ${runId}`);
    const hash = digest(
      readFileSync(scoped(root, artifact.replace(/^\.\//, ""))),
    );
    const expected = reviewedArtifactHash(run, stage);
    if (!expected)
      throw Error(
        `Record the ${stage === "plan-review" ? "plan" : "implementation"} artifact before reviewing it`,
      );
    if (hash !== expected)
      throw Error(
        `--artifact is not the version recorded for ${stage} (expected sha256 ${expected.slice(0, 12)}…); review the recorded artifact`,
      );
    const findings = v("findings")
      ? readJson<FindingInput[]>(root, v("findings") as string)
      : [];
    if (!Array.isArray(findings))
      throw Error("--findings must be a JSON array");
    const reviewer: ReviewerProvenance = {
      profile: v("reviewer-profile") ?? "correctness",
      provider: v("provider") ?? "unspecified",
      ...(v("session") ? { sessionId: v("session") } : {}),
      ...(v("isolation") ? { isolationEvidence: v("isolation") } : {}),
      independence:
        v("session") && v("isolation")
          ? "independent"
          : "independent_review_unavailable",
    };
    const profile: keyof typeof PROFILE_MAX_ROUNDS = run.route.profile;
    return recordReview(root, runId, stage, hash, reviewer, findings, {
      maxRounds: Math.min(
        cfg.orchestration?.elephantGoldfish?.maxRounds ?? 3,
        PROFILE_MAX_ROUNDS[profile],
      ),
      authorSession: v("author-session"),
    });
  }

  if (
    cmd === "skills" &&
    sub &&
    ["status", "explain", "doctor", "plan-install", "verify"].includes(sub)
  ) {
    const ref = positionals[2];
    if (sub === "status") return skillsStatus(root, cfg, ref);
    if (sub === "explain") return skillsExplain(ref ?? "");
    if (sub === "doctor") return skillsDoctor();
    if (sub === "verify") {
      const d = skillsDoctor();
      const st = skillsStatus(root, cfg);
      const unreferenced = st.skills
        .filter((s) => !s.stages.referenced)
        .map((s) => s.ref);
      return {
        status: d.status === "pass" && !unreferenced.length ? "pass" : "fail",
        problems: [
          ...d.problems,
          ...unreferenced.map((r) => `unresolved reference ${r}`),
        ],
        verifiedSkills: st.skills
          .filter((s) => s.stages.verified)
          .map((s) => s.ref),
        note: "verified means a run that used the skill reached verified; referenced or installed skills are not verified",
      };
    }
    // plan-install origin:skill --from CHECKOUT (plan only; staging uses dependencies stage)
    if (!ref?.includes(":"))
      throw Error(
        "Usage: backstage skills plan-install <origin:skill> --from CHECKOUT",
      );
    const [origin, name] = ref.split(":");
    const from = v("from");
    if (!from)
      return {
        status: "plan",
        steps: [
          `backstage registry inspect ${origin}`,
          `git clone the pinned revision into a scratch directory (nothing from it is executed)`,
          `backstage skills plan-install ${ref} --from <checkout>`,
          `backstage dependencies stage ${origin} --skill ${name} --from <checkout> --apply --approve DIGEST`,
        ],
      };
    return bundlePlan(root, origin, name, from);
  }

  if (cmd === "benchmark" && sub === "routing") return routingBenchmark();

  return NOT_HANDLED;
}
