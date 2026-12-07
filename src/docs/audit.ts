import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { source } from "../core/files";
import { atomic } from "../core/io";
import { executable, redact, run, runJsTool } from "../core/process";
import { toolPath } from "../registry/install";
export function docTools(root: string, paths: string[]) {
  const tmp = mkdtempSync(join(tmpdir(), "backstage-audit-"));
  try {
    let count = 0;
    for (const f of paths) {
      const body = source(root, f);
      if (body !== null) {
        atomic(tmp, `corpus/${f}`, body);
        count++;
      }
    }
    if (!count) return [];
    const tools = [
      {
        id: "cspell",
        args: [
          "lint",
          "--no-config",
          "--no-progress",
          "--no-summary",
          "corpus/**/*.md",
        ],
      },
      { id: "markdownlint", args: ["corpus/**/*.md"] },
      { id: "lychee", args: ["--offline", "--no-progress", "corpus"] },
    ];
    return tools.map(({ id, args }) => {
      const bin = toolPath(root, id);
      if (!bin)
        return { id, status: "unavailable", reason: "Executable unavailable" };
      const external =
        executable(id === "markdownlint" ? "markdownlint-cli2" : id, root) ===
        bin;
      const r = external
        ? run(bin, args, tmp, 30000)
        : runJsTool(bin, args, tmp, 30000);
      return {
        id,
        status: r.status,
        code: r.code,
        evidence: redact(`${r.out}\n${r.error}`).slice(0, 2200),
      };
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
