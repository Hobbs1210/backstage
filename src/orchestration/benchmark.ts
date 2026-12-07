import { readFileSync } from "node:fs";
import { join } from "node:path";
import { kit } from "../core/io";
import { route } from "./router";

type Case = {
  request: string;
  engine: string | null;
  profile?: string;
  skills?: string[];
  risk?: string[];
  simulation?: "offer" | "skip";
  research?: string;
  executionAllowed?: boolean;
};

/**
 * Routing benchmark over labeled fixtures (§20.1): intent accuracy, relevant skill
 * selection, profile accuracy, risk/policy expectations and warm route latency.
 * Labels come from the implementer, so the result is a regression guard; it is not a
 * measured real-client success rate.
 */
export function routingBenchmark(
  file = join(kit, "benchmarks/fixtures/routing.json"),
) {
  const data = JSON.parse(readFileSync(file, "utf8")) as {
    cases: Case[];
    note?: string;
  };
  route({ request: "warm up the router" });
  const failures: {
    request: string;
    field: string;
    expected: unknown;
    actual: unknown;
  }[] = [];
  let intentOk = 0;
  let skillChecks = 0;
  let skillOk = 0;
  let profileChecks = 0;
  let profileOk = 0;
  let policyChecks = 0;
  let policyOk = 0;
  const latencies: number[] = [];
  for (const c of data.cases) {
    const t0 = performance.now();
    const d = route({ request: c.request });
    latencies.push(performance.now() - t0);
    const primary = d.engines[0] ?? null;
    if (primary === c.engine) intentOk++;
    else
      failures.push({
        request: c.request,
        field: "engine",
        expected: c.engine,
        actual: primary,
      });
    if (c.skills) {
      skillChecks++;
      const got = [
        ...d.requiredSkills,
        ...d.conditionalSkills.map((s) => s.skill),
      ];
      if (c.skills.every((s) => got.includes(s))) skillOk++;
      else
        failures.push({
          request: c.request,
          field: "skills",
          expected: c.skills,
          actual: got,
        });
    }
    if (c.profile) {
      profileChecks++;
      if (d.profile === c.profile) profileOk++;
      else
        failures.push({
          request: c.request,
          field: "profile",
          expected: c.profile,
          actual: d.profile,
        });
    }
    const policy: [string, boolean][] = [];
    if (c.risk)
      policy.push([
        "risk",
        c.risk.every((f) => d.risk.flags.includes(f as never)),
      ]);
    if (c.simulation)
      policy.push(["simulation", d.simulation.decision === c.simulation]);
    if (c.research)
      policy.push(["research", d.research.decision === c.research]);
    if (c.executionAllowed !== undefined)
      policy.push([
        "executionAllowed",
        d.executionAllowed === c.executionAllowed,
      ]);
    for (const [field, ok] of policy) {
      policyChecks++;
      if (ok) policyOk++;
      else
        failures.push({
          request: c.request,
          field,
          expected: (c as Record<string, unknown>)[field],
          actual:
            field === "risk"
              ? d.risk.flags
              : (d as unknown as Record<string, unknown>)[field],
        });
    }
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const pct = (n: number, d: number) =>
    d ? Math.round((n / d) * 1000) / 10 : null;
  return {
    status: failures.length ? "fail" : "pass",
    cases: data.cases.length,
    intentAccuracy: pct(intentOk, data.cases.length),
    skillSelectionAccuracy: pct(skillOk, skillChecks),
    profileAccuracy: pct(profileOk, profileChecks),
    policyAccuracy: pct(policyOk, policyChecks),
    latencyMs: {
      p50: Math.round(sorted[Math.floor(sorted.length / 2)] * 1000) / 1000,
      p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 1000) / 1000,
      max: Math.round((sorted.at(-1) ?? 0) * 1000) / 1000,
      environment: `${process.platform}/${process.arch} bun ${Bun.version}`,
    },
    targets: {
      intentAccuracy: 95,
      skillSelectionAccuracy: 95,
      warmRouteP95Ms: 100,
    },
    failures,
    note: data.note,
  };
}
