// backstage-hygiene-ignore-file: synthetic fixtures intentionally contain fake personal data and secrets
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Config, defaults } from "../src/core/config";
import { project } from "../src/core/io";
import type { RouteDecision } from "../src/orchestration/contracts";
import { route } from "../src/orchestration/router";
import {
  cancelSimulation,
  compareScenarios,
  effectiveProfile,
  fixtureSimulationProvider,
  HYPOTHETICAL_LABEL,
  MIROFISH_PROVIDERS,
  planSimulation,
  runSimulation,
  type SimulationRequest,
  shouldOfferSimulation,
  simulationApproval,
  simulationProviders,
  simulationReport,
  simulationRequestHash,
  simulationStatus,
} from "../src/orchestration/simulation";

const dirs: string[] = [];
function root() {
  const p = project(mkdtempSync(join(tmpdir(), "backstage-simulation-")));
  dirs.push(p);
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});
function must<T>(value: T | undefined): T {
  if (value === undefined) throw Error("expected a value");
  return value;
}

type SimCfg = NonNullable<NonNullable<Config["orchestration"]>["simulation"]>;
const cfg = (simulation: SimCfg = {}): Config => ({
  ...defaults,
  orchestration: {
    simulation: {
      enabled: true,
      provider: "fixture",
      approvedEndpoints: [
        "https://llm.example.test/v1",
        "https://graph.example.test",
      ],
      ...simulation,
    },
  },
});

function request(
  overrides: Partial<SimulationRequest> = {},
): SimulationRequest {
  return {
    taskId: "task-1",
    question: "Which onboarding approach should the CLI offer first?",
    alternatives: [
      { id: "guided", summary: "Guided interactive setup" },
      { id: "minimal", summary: "Minimal defaults with docs" },
    ],
    personas: [
      {
        id: "p1",
        label: "Solo maintainer",
        archetype: "maintainer",
        traits: ["time-constrained"],
        provenance: { kind: "synthetic" },
      },
      {
        id: "p2",
        label: "Platform engineer",
        archetype: "platform",
        traits: ["values control"],
        provenance: { kind: "synthetic" },
      },
      {
        id: "p3",
        label: "New contributor",
        archetype: "newcomer",
        traits: ["unfamiliar with the tool"],
        provenance: { kind: "synthetic" },
      },
    ],
    assumptions: ["Users already have Bun installed"],
    researchRefs: [".backstage/research/cache/abc.json"],
    scenarioVariables: { docsQuality: "average" },
    scenarios: [
      { id: "s-baseline", description: "Average docs" },
      {
        id: "s-good-docs",
        description: "Excellent docs",
        variables: { docsQuality: "excellent" },
      },
    ],
    seed: 42,
    profile: "micro",
    limits: { agents: 4, rounds: 3 },
    budget: {
      tokens: 1_000_000,
      costUsd: 0,
      wallSeconds: 60,
      concurrency: 1,
      memoryMb: 256,
      diskMb: 50,
    },
    egress: { scope: "none" },
    ...overrides,
  };
}
const approve = (req: SimulationRequest, actor = "human-terminal") => ({
  ...req,
  approval: simulationApproval(simulationRequestHash(req), req.profile, actor),
});

describe("simulation pre-launch policy", () => {
  test("missing approval or budget is denied and creates no run", () => {
    const r = root();
    const noApproval = runSimulation(r, cfg(), request());
    expect(noApproval.status).toBe("needs-approval");
    expect(noApproval.reasons[0]).toContain("an approval receipt is required");
    expect(noApproval.plan.requestHash).toMatch(/^[0-9a-f]{64}$/);

    const { budget: _b, ...rest } = request();
    const partial = {
      ...rest,
      budget: { tokens: 1000, costUsd: 0, wallSeconds: 10 },
    } as unknown as SimulationRequest;
    const noBudget = runSimulation(r, cfg(), approve(partial));
    expect(noBudget.status).toBe("denied");
    expect(noBudget.reasons).toEqual(
      expect.arrayContaining([
        "budget.concurrency must be set explicitly",
        "budget.memoryMb must be set explicitly",
        "budget.diskMb must be set explicitly",
      ]),
    );
    const over = runSimulation(
      r,
      cfg({ budget: { maxTokens: 500 } }),
      approve(request()),
    );
    expect(over.reasons).toContain(
      "budget.tokens 1000000 exceeds the operator maximum 500",
    );
    expect(existsSync(join(r, ".backstage/simulation"))).toBe(false);
  });

  test("approval is bound to the exact request, profile, expiry and digest", () => {
    const r = root();
    const approved = approve(request());
    const changed = { ...approved, question: "A different question?" };
    expect(planSimulation(r, cfg(), changed).reasons.join(" ")).toContain(
      "approval was given for a different request",
    );
    const expired = {
      ...approved,
      approval: {
        ...approved.approval,
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      },
    };
    expect(planSimulation(r, cfg(), expired).reasons).toContain(
      "approval receipt expired",
    );
    const forged = {
      ...approved,
      approval: { ...approved.approval, actor: "agent" },
    };
    expect(planSimulation(r, cfg(), forged).reasons).toContain(
      "approval receipt digest does not match its contents",
    );
    expect(planSimulation(r, cfg(), approved).decision).toBe("ready");
    expect(planSimulation(r, cfg({ enabled: false }), approved).decision).toBe(
      "denied",
    );
  });

  test("unapproved model or graph endpoints are denied; no automatic fallback", () => {
    const r = root();
    const unapproved = request({
      egress: { scope: "approved-endpoints" },
      providers: {
        model: [{ id: "m", endpoint: "https://api.unknown.example/v1" }],
      },
    });
    const out = runSimulation(r, cfg(), approve(unapproved));
    expect(out.status).toBe("denied");
    expect(out.reasons).toContain(
      "endpoint https://api.unknown.example/v1 (m) is not in the operator's approvedEndpoints; egress denied",
    );
    const creds = request({
      egress: { scope: "approved-endpoints" },
      providers: {
        model: [{ id: "m", endpoint: "https://user:pw@llm.example.test/v1" }],
      },
    });
    const credPlan = planSimulation(r, cfg(), approve(creds));
    expect(credPlan.reasons).toContain(
      "endpoint m is not a valid http(s) URL without credentials",
    );
    expect(credPlan.egress.unapproved[0]).not.toContain("pw");
    // MiroFish needs both a model and a graph endpoint, all approved.
    const miro = planSimulation(
      r,
      cfg({ provider: "mirofish" }),
      approve(request()),
    );
    expect(miro.reasons).toEqual(
      expect.arrayContaining([
        "mirofish needs network egress; set egress.scope to approved-endpoints",
        "mirofish needs an approved model endpoint",
        "mirofish needs an approved graph endpoint",
      ]),
    );
    const listedWithNone = planSimulation(
      r,
      cfg(),
      approve(
        request({
          providers: {
            model: [{ id: "m", endpoint: "https://llm.example.test/v1" }],
          },
        }),
      ),
    );
    expect(listedWithNone.reasons).toContain(
      "egress scope 'none' cannot list model or graph endpoints",
    );
  });

  test("profile ceilings are enforced and configuration can only lower them", () => {
    const r = root();
    const tooMany = planSimulation(
      r,
      cfg(),
      approve(request({ limits: { agents: 6, rounds: 3 } })),
    );
    expect(tooMany.reasons).toContain(
      "limits.agents 6 exceeds the micro ceiling of 5",
    );
    const tooLong = planSimulation(
      r,
      cfg(),
      approve(request({ limits: { agents: 4, rounds: 4 } })),
    );
    expect(tooLong.reasons).toContain(
      "limits.rounds 4 exceeds the micro ceiling of 3",
    );
    const raised = cfg({
      profiles: {
        advanced: { maxAgents: 500, maxRounds: 99, requireApproval: false },
      },
    });
    expect(effectiveProfile(raised, "advanced")).toMatchObject({
      maxAgents: 100,
      maxRounds: 30,
      requireApproval: true,
    });
    const lowered = cfg({ profiles: { micro: { maxAgents: 3 } } });
    expect(effectiveProfile(lowered, "micro")).toMatchObject({
      maxAgents: 3,
      maxRounds: 3,
    });
    expect(planSimulation(r, lowered, approve(request())).reasons).toContain(
      "limits.agents 4 exceeds the micro ceiling of 3",
    );
    // Advanced needs an approval scoped to advanced.
    const adv = request({
      profile: "advanced",
      limits: { agents: 40, rounds: 10 },
    });
    const wrongScope = {
      ...adv,
      approval: simulationApproval(
        simulationRequestHash(adv),
        "micro",
        "human-terminal",
      ),
    };
    expect(planSimulation(r, cfg(), wrongScope).reasons.join(" ")).toContain(
      "advanced needs explicit approval",
    );
    expect(planSimulation(r, cfg(), approve(adv)).decision).toBe("ready");
  });

  test("real-looking personal data in personas is rejected", () => {
    const r = root();
    const base = request();
    const cases: [string, Partial<SimulationRequest["personas"][0]>][] = [
      ["an email address", { traits: ["contact jane.doe@example.com"] }],
      ["a phone number", { goals: ["call +1 415 555 0134"] }],
      ["a national ID number", { traits: ["ssn 123-45-6789"] }],
      ["a personal social profile", { label: "linkedin.com/in/janedoe" }],
      ["a secret", { traits: [`uses sk-ant-${"a".repeat(30)}`] }],
    ];
    for (const [kind, patch] of cases) {
      const req = request({ personas: [{ ...base.personas[0], ...patch }] });
      const out = runSimulation(r, cfg(), approve(req));
      expect(out.status).toBe("denied");
      expect(out.reasons.join(" ")).toContain(`looks like ${kind}`);
    }
    const real = request({
      personas: [
        {
          ...base.personas[0],
          provenance: { kind: "customer-record" as "synthetic" },
        },
      ],
    });
    expect(planSimulation(r, cfg(), approve(real)).reasons.join(" ")).toContain(
      "provenance must be",
    );
  });
});

describe("simulation runs", () => {
  test("a completed fixture run writes labeled, hypothetical artifacts", () => {
    const r = root();
    const out = runSimulation(
      r,
      cfg(),
      approve(
        request({ question: `Which onboarding? token=ghp_${"z".repeat(36)}` }),
      ),
    );
    expect(out.status).toBe("completed");
    const run = must(out.run);
    expect(run).toMatchObject({
      actualRounds: 3,
      actualAgents: 4,
      seed: 42,
      seedSupport: "supported",
      hypothetical: true,
      provider: "fixture",
    });
    expect(run.usage.source).toBe("estimate");
    expect(run.graphHash).toMatch(/^[0-9a-f]{64}$/);
    const dir = join(r, ".backstage/simulation", run.id);
    for (const f of [
      "simulation-request.json",
      "persona-manifest.json",
      "scenario-plan.json",
      "simulation-run.json",
      "simulation-report.md",
      "simulation-report.json",
    ])
      expect(existsSync(join(dir, f))).toBe(true);
    const report = must(out.report);
    expect(report.hypothetical).toBe(true);
    expect(report.label).toBe(HYPOTHETICAL_LABEL);
    expect(
      report.themes.every((t) => t.summary.startsWith("Synthetic theme:")),
    ).toBe(true);
    expect(report.scenarioComparisons).toHaveLength(4);
    expect(report.evidenceRefs).toEqual([".backstage/research/cache/abc.json"]);
    expect(report.reviewState).toBe("unreviewed");
    const md = readFileSync(join(dir, "simulation-report.md"), "utf8");
    expect(md).toContain("# Simulation report (hypothetical)");
    expect(md).toContain(HYPOTHETICAL_LABEL);
    expect(md).not.toMatch(/\d+(\.\d+)?\s?%/);
    // Inputs are redacted before they are stored.
    const stored = readFileSync(join(dir, "simulation-request.json"), "utf8");
    expect(stored).not.toContain("ghp_");
    expect(JSON.parse(stored).redactions).toBe(1);
    // Seeded fixture runs are reproducible.
    const again = runSimulation(
      r,
      cfg(),
      approve(
        request({ question: `Which onboarding? token=ghp_${"z".repeat(36)}` }),
      ),
    );
    expect(must(again.report).themes).toEqual(report.themes);
    expect(simulationReport(r, run.id).report.runId).toBe(run.id);
  });

  test("a token budget cutoff stops the run early and records truncation", () => {
    const r = root();
    // 150 tokens * 4 agents * 2 scenarios * 2 alternatives = 2400 per round.
    const req = request({ budget: { ...request().budget, tokens: 3000 } });
    const out = runSimulation(r, cfg(), approve(req));
    expect(out.status).toBe("truncated");
    expect(must(out.run).actualRounds).toBe(1);
    expect(must(out.run).usage.tokens).toBeLessThanOrEqual(3000);
    expect(must(out.run).truncation).toEqual({
      truncated: true,
      reason:
        "next round would exceed the token budget (projected 4800 > 3000)",
    });
    expect(must(out.report).uncertainties.join(" ")).toContain("Run truncated");
    // A run whose first round alone would overshoot is refused before launch.
    const hard = runSimulation(
      r,
      cfg(),
      approve(request({ budget: { ...request().budget, tokens: 2000 } })),
    );
    expect(hard.status).toBe("denied");
    expect(hard.run).toBeUndefined();
    expect(hard.reasons.join(" ")).toContain("projected usage of one round");
    expect(must(out.report).hypothetical).toBe(true);
  });

  test("cancellation mid-run stops the run as cancelled", () => {
    const r = root();
    const provider = fixtureSimulationProvider({
      onRound: (round, runId) => {
        if (round === 1)
          expect(cancelSimulation(r, runId, "tester").cancelled).toBe(true);
      },
    });
    const out = runSimulation(r, cfg(), approve(request()), { provider });
    expect(out.status).toBe("cancelled");
    expect(must(out.run).actualRounds).toBe(1);
    expect(must(out.run).cancellation).toMatchObject({
      cancelled: true,
      by: "tester",
    });
    const status = simulationStatus(r, must(out.run).id);
    expect(status).toMatchObject({
      status: "cancelled",
      cancelRequested: true,
    });
    expect(cancelSimulation(r, must(out.run).id)).toMatchObject({
      cancelled: false,
      status: "cancelled",
    });
  });

  test("a provider failure is recorded with partial results", () => {
    const r = root();
    const out = runSimulation(r, cfg(), approve(request()), {
      provider: fixtureSimulationProvider({ failAtRound: 2 }),
    });
    expect(out.status).toBe("failed");
    expect(must(out.run).error).toBe(
      "fixture provider failure injected at round 2",
    );
    expect(must(out.run).actualRounds).toBe(1);
    expect(must(out.report).uncertainties.join(" ")).toContain(
      "Provider failed",
    );
    expect(simulationStatus(r, must(out.run).id).status).toBe("failed");
  });

  test("MiroFish adapters only probe and plan; a run is recorded as unavailable", () => {
    const r = root();
    const list = simulationProviders(r, cfg());
    expect(list.verifiedDefault).toBeNull();
    for (const id of ["mirofish", "mirofish-local", "go-mirofish"]) {
      const p = must(list.providers.find((x) => x.id === id));
      expect(p.capabilities).toMatchObject({
        license: "AGPL-3.0",
        verification: "unverified",
        seeds: "unverified",
      });
      expect(p.health.status).toBe("unverified");
      expect(p.installPlan.automatic).toBe(false);
    }
    const req = request({
      egress: { scope: "approved-endpoints" },
      providers: {
        model: [{ id: "qwen", endpoint: "https://llm.example.test/v1" }],
        graph: [{ id: "zep", endpoint: "https://graph.example.test" }],
      },
      seed: undefined,
    });
    const out = runSimulation(r, cfg({ provider: "mirofish" }), approve(req));
    expect(out.status).toBe("unavailable");
    expect(out.report).toBeUndefined();
    expect(must(out.run)).toMatchObject({
      provider: "mirofish",
      seed: null,
      seedSupport: "unverified",
      actualRounds: 0,
    });
    expect(out.reasons[0]).toContain("unverified");
  });

  test("runs are isolated per workspace", () => {
    const a = root();
    const b = root();
    const out = runSimulation(a, cfg(), approve(request()));
    expect(simulationStatus(a, must(out.run).id).id).toBe(must(out.run).id);
    expect(() => simulationStatus(b, must(out.run).id)).toThrow(
      "Unknown simulation",
    );
    expect(() => cancelSimulation(b, must(out.run).id)).toThrow(
      "Unknown simulation",
    );
    expect(() => simulationStatus(a, "../x")).toThrow("Invalid simulation id");
  });

  test("scenario comparison flags runs with different assumptions", () => {
    const r = root();
    const one = runSimulation(r, cfg(), approve(request())).run?.id ?? "";
    const two =
      runSimulation(r, cfg(), approve(request({ seed: 7 }))).run?.id ?? "";
    const same = compareScenarios(r, [one, two]);
    expect(same).toMatchObject({
      comparable: true,
      hypothetical: true,
      label: HYPOTHETICAL_LABEL,
    });
    expect(existsSync(join(r, same.path))).toBe(true);
    const three =
      runSimulation(
        r,
        cfg(),
        approve(request({ assumptions: ["Users do not have Bun"] })),
      ).run?.id ?? "";
    expect(compareScenarios(r, [one, three]).issues).toContain(
      "runs use different assumptions; they are not comparable as equivalent scenarios",
    );
  });
});

describe("simulation activation", () => {
  const offerRoute = (r: RouteDecision): RouteDecision => ({
    ...r,
    profile: "standard",
    simulation: {
      decision: "offer",
      reason: "stakeholder question",
      requiresApproval: true,
    },
  });

  test("routine work never activates simulation", () => {
    const routine = route({ request: "fix the typo in the README" });
    expect(shouldOfferSimulation(routine, cfg()).decision).toBe("skip");
    const cleanup = route({
      request: "update dependencies and remove dead code",
    });
    expect(shouldOfferSimulation(cleanup, cfg()).decision).toBe("skip");
  });

  test("an offered route activates only when configuration enables it, and always needs approval", () => {
    const base = offerRoute(
      route({
        request: "compare onboarding approach alternatives for user adoption",
      }),
    );
    expect(shouldOfferSimulation(base, cfg())).toMatchObject({
      decision: "offer",
      requiresApproval: true,
    });
    expect(shouldOfferSimulation(base, cfg({ enabled: false })).decision).toBe(
      "skip",
    );
    expect(
      shouldOfferSimulation(base, cfg({ activation: "off" })).decision,
    ).toBe("skip");
    expect(shouldOfferSimulation(base, { ...defaults }).decision).toBe("skip");
    expect(
      shouldOfferSimulation({ ...base, profile: "micro" }, cfg()).decision,
    ).toBe("skip");
  });
});

test("embedded MiroFish facts match the upstream inventory", () => {
  const inv = JSON.parse(
    readFileSync(
      join(import.meta.dir, "../docs/backstage-2/upstream-inventory.json"),
      "utf8",
    ),
  );
  for (const [id, info] of Object.entries(MIROFISH_PROVIDERS)) {
    const src = inv.sources.find((s: { id: string }) => s.id === id);
    expect({
      id,
      pin: info.pin,
      license: info.license,
      repo: info.repo,
    }).toEqual({ id, pin: src.head, license: src.license, repo: src.repo });
    expect(info.requirements).toBe(src.requirements);
    expect(info.external).toBe(src.external);
  }
});
