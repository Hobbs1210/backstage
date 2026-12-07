import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kit } from "../src/core/io";

const root = mkdtempSync(join(tmpdir(), "backstage-package-"));
function bun(args: string[], cwd: string) {
  const p = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    timeout: 120000,
  });
  if (p.status !== 0) throw Error(p.stderr || p.stdout || "Bun failed");
  return p.stdout;
}
try {
  const tar = join(root, "backstage.tgz");
  bun(["pm", "pack", "--filename", tar], kit);
  const consumer = join(root, "consumer"),
    target = join(root, "project");
  mkdirSync(consumer);
  mkdirSync(target);
  writeFileSync(
    join(consumer, "package.json"),
    '{"name":"backstage-smoke","private":true}',
  );
  bun(["add", "--ignore-scripts", tar], consumer);
  function cli(args: string[]) {
    return JSON.parse(
      bun(
        ["run", "backstage", ...args, "--project", target, "--json"],
        consumer,
      ),
    );
  }
  assert.equal(cli(["registry", "list"]).length, 68);
  assert.equal(cli(["registry", "inspect", "brand-identity"]).license, "MIT");
  assert.ok(cli(["init", "--dry-run"]).plan.length);
  assert.ok(cli(["init", "--apply"]).applied);
  assert.deepEqual(cli(["sync"]).plan, []);
  assert.equal(cli(["validate"]).status, "pass");
  assert.equal(cli(["audit-config"]).status, "pass");
  assert.equal(cli(["savings"]).allTime.calls, 0);
  assert.equal(cli(["install", "skills"]).action, "install");
  assert.equal(cli(["plugins", "list"]).length >= 5, true);
  assert.equal(cli(["ci", "init"]).action, "create");
  assert.ok(cli(["hygiene", "rules"]).rules.length >= 40);
  assert.ok(["pass", "warn", "fail"].includes(cli(["hygiene", "scan"]).status));
  assert.match(cli(["hygiene", "plan"]).digest, /^[0-9a-f]{16}$/);
  assert.ok(cli(["spec", "rules"]).rules.length >= 30);
  assert.equal(cli(["spec", "status"]).workspaces.length, 0);
  assert.equal(cli(["spec", "new", "add-smoke"]).applied, false);
  assert.ok(cli(["readme", "rules"]).rules.length >= 60);
  assert.equal(cli(["readme", "new"]).applied, false);
  assert.ok(cli(["readme", "new", "--apply"]).applied);
  assert.ok(
    ["pass", "warn"].includes(
      cli(["readme", "scan", "--check", "links,badges,media"]).status,
    ),
  );
  assert.equal(cli(["readme", "sync"]).pending, 0);
  const distCli = join(kit, "dist", "cli.js");
  if (Bun.file(distCli).size > 0) {
    const builtVer = bun([distCli, "--version"], kit).trim();
    assert.ok(/^\d+\.\d+\.\d+/.test(builtVer));
  }
  console.log("Packed CLI installed and initialized a fresh project twice.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
