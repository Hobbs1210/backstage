import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaults } from "../src/core/config";
import { atomic, json, read } from "../src/core/io";
import { managed, recover } from "../src/core/transaction";
import { task } from "../src/workflows/tasks";

test("recover a partial write and preserve an intervening user edit", () => {
  const root = mkdtempSync(join(tmpdir(), "backstage-recover-"));
  try {
    const changes = [
      { path: "AGENTS.md", before: "first", after: "second" },
      { path: "CLAUDE.md", before: null, after: "other" },
    ];
    atomic(root, "AGENTS.md", "user edit");
    atomic(
      root,
      ".backstage/pending.json",
      json({ changes, old: { version: 1, owned: {}, previous: null } }),
    );
    expect(() => recover(root)).toThrow("manual merge");
    expect(read(root, "AGENTS.md")).toBe("user edit");
    atomic(root, "AGENTS.md", "second");
    expect(recover(root)).toEqual({ restored: 2 });
    expect(read(root, "CLAUDE.md")).toBeNull();
    expect(read(root, "AGENTS.md")).toBe("first");
    expect(read(root, ".backstage/pending.json")).toBeNull();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an identical external skill stays external throughout setup and uninstall", () => {
  const root = mkdtempSync(join(tmpdir(), "backstage-reuse-"));
  try {
    const path = ".agents/skills/backstage-task/SKILL.md";
    atomic(root, path, "external");
    const build = () => ({
      [path]: { kind: "file" as const, value: "external" },
      "backstage.lock": { kind: "file" as const, value: "lock" },
    });
    expect(managed(root, build, "sync", true).reused).toContain(path);
    const p = managed(root, build, "uninstall", false);
    managed(root, build, "uninstall", true, p.approval);
    expect(read(root, path)).toBe("external");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ordinary tasks record evidence and high-risk modes cannot be downgraded", () => {
  const root = mkdtempSync(join(tmpdir(), "backstage-task-"));
  try {
    atomic(root, "checks.txt", "Test fixture passed.");
    for (const name of ["feature", "fix", "refactor"]) {
      const args = {
        name,
        scope: "Parser",
        criteria: "Reject incomplete input",
      };
      const t = task(root, defaults, "start", args);
      expect(task(root, defaults, "resume", { id: t.id })).toMatchObject({
        stage: "planned",
      });
      expect(
        task(root, defaults, "complete", { id: t.id, evidence: "checks.txt" }),
      ).toMatchObject({ stage: "complete" });
    }
    for (const name of ["architecture", "security", "design"])
      expect(() =>
        task(root, defaults, "start", {
          name,
          mode: "quick",
          scope: "Parser",
          criteria: "Review",
        }),
      ).toThrow("Invalid workflow mode");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
