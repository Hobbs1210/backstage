import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atomic, scoped } from "../core/io";
import { runJsTool } from "../core/process";
import { type Bundle, toolPath } from "./install";
export function verifySkillsInstall(root: string, bundle: Bundle) {
  const bin = toolPath(root, "skills");
  if (!bin)
    throw Error(
      "Install the pinned skills CLI first: backstage install skills",
    );
  const tmp = mkdtempSync(join(tmpdir(), "backstage-upstream-")),
    project = join(tmp, "stage");
  try {
    mkdirSync(project);
    atomic(project, "package.json", '{"private":true}');
    for (const [f, v] of Object.entries(bundle.files))
      atomic(tmp, `input/skills/${bundle.name}/${f}`, v);
    const args = [
      "add",
      join(tmp, "input"),
      "--skill",
      bundle.name,
      "--agent",
      "codex",
      "--copy",
      "--yes",
    ];
    const env = { DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1", CI: "1" };
    const r = runJsTool(bin, args, project, 30000, env);
    if (r.status !== "pass")
      throw Error(
        "Upstream skills CLI failed to install in the isolated staging project.",
      );
    for (const [f, value] of Object.entries(bundle.files))
      if (
        readFileSync(
          scoped(project, `.agents/skills/${bundle.name}/${f}`),
          "utf8",
        ) !== value
      )
        throw Error(`Upstream installer changed the reviewed bundle: ${f}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
