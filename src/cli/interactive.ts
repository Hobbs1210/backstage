import { createInterface } from "node:readline/promises";
import { ALL_CLIENTS, type Client, type Config } from "../core/config";
import { scan } from "../detection/scan";
import { skillPresets } from "../registry/catalog";
import { detectClients } from "./diagnostics";

export async function confirmDigest(
  summary: string,
  digest: string,
  interactive: boolean,
): Promise<string | undefined> {
  if (!interactive) return undefined;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    process.stderr.write(`${summary}\nDigest: ${digest}\n`);
    const answer = (await rl.question("Proceed with this digest? [y/N] "))
      .trim()
      .toLowerCase();
    return answer === "y" || answer === "yes" ? digest : undefined;
  } finally {
    rl.close();
  }
}

export async function runInitWizard(
  root: string,
  base: Config,
): Promise<{ overrides: Partial<Config>; apply: boolean }> {
  if (!process.stdin.isTTY)
    throw Error("Interactive wizard requires a TTY terminal.");
  const { detected } = detectClients(root);
  const detectedScan = scan(root, base.exclude, base.spec, base.preview);
  const presetNames = Object.keys(skillPresets);
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    process.stderr.write(
      `Backstage onboarding wizard\nDetected clients: ${detected.join(", ")}\nDetected profiles: ${detectedScan.profiles.join(", ")}\n`,
    );
    const agentAns = (
      await rl.question(
        `Clients [${detected.join(",")}] (valid: ${ALL_CLIENTS.join(",")}): `,
      )
    ).trim();
    const agents = (
      agentAns
        ? agentAns
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : detected
    ) as Client[];

    const profAns = (
      await rl.question(
        `Extra profiles [${base.profiles.join(",") || "none"}]: `,
      )
    ).trim();
    const profiles = profAns
      ? profAns
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : base.profiles;

    const presetAns = (
      await rl.question(
        `Skill preset [${presetNames.join("|")}|skip] (default: starter): `,
      )
    )
      .trim()
      .toLowerCase();
    const chosenPreset = presetAns === "" ? "starter" : presetAns;
    const skills =
      chosenPreset !== "skip" && skillPresets[chosenPreset]
        ? [...new Set([...base.skills, ...skillPresets[chosenPreset].skills])]
        : base.skills;

    const mcpAns = (
      await rl.question(
        `Enable local read-only MCP server? [${base.localMcp ? "Y/n" : "y/N"}]: `,
      )
    )
      .trim()
      .toLowerCase();
    const localMcp =
      mcpAns === "" ? base.localMcp : mcpAns === "y" || mcpAns === "yes";

    const applyAns = (await rl.question("Apply changes now? [Y/n]: "))
      .trim()
      .toLowerCase();
    const apply = applyAns === "" || applyAns === "y" || applyAns === "yes";
    return {
      overrides: { agents, profiles, skills, localMcp },
      apply,
    };
  } finally {
    rl.close();
  }
}
