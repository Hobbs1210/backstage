import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { main } from "../src/cli";
import { type Config, defaults, settings } from "../src/core/config";
import { run } from "../src/core/process";
import { quality } from "../src/quality/gates";
import { ciInit } from "../src/workflows/ci";
import { canonical } from "../src/workflows/signing";
import { task, verifyApprovals } from "../src/workflows/tasks";

// Key handling: keys are generated into a private temporary directory and passed to
// ssh-keygen by path only. Private key files are never read, printed, or logged.
const canSign =
  process.platform !== "win32" && Bun.which("ssh-keygen") !== null;
const suite = canSign ? describe : describe.skip;
const repoRoot = join(import.meta.dir, "..");
const OWNER = "owner@example.com";
const dirs: string[] = [];

function tempDir(prefix: string) {
  const p = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(p);
  return p;
}
function write(root: string, files: Record<string, string>) {
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), v);
  }
}
function git(root: string, ...args: string[]) {
  const r = run("git", args, root, 20000);
  if (r.status !== "pass") throw Error(`git ${args.join(" ")}: ${r.error}`);
  return r.out.trim();
}
/** Generates an unencrypted throwaway ed25519 key pair; returns the private key path. */
function keypair(name: string) {
  const dir = tempDir("backstage-keys-");
  const path = join(dir, name);
  const r = Bun.spawnSync(
    ["ssh-keygen", "-t", "ed25519", "-N", "", "-C", name, "-q", "-f", path],
    { stdout: "ignore", stderr: "pipe", stdin: "ignore" },
  );
  if (r.exitCode !== 0) throw Error("ssh-keygen could not create a test key");
  return path;
}
/** The allowed-signers line for a key's public half. */
function signerLine(principal: string, keyPath: string) {
  const pub = readFileSync(`${keyPath}.pub`, "utf8").trim().split(/\s+/);
  return `${principal} namespaces="backstage-approval" ${pub[0]} ${pub[1]}\n`;
}
/** A committed synthetic Git project with signed approvals on. */
function signedRepo(key: string, files: Record<string, string> = {}) {
  const root = tempDir("backstage-signing-");
  write(root, {
    "README.md": "# Demo\n",
    "backstage.yaml": `version: 1\napprovals:\n  signing: ssh\n  key: ${JSON.stringify(key)}\n  principal: ${OWNER}\n`,
    ".backstage-approvals/allowed_signers": signerLine(OWNER, key),
    ".gitignore": ".backstage/\n",
    ...files,
  });
  git(root, "init", "--quiet");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "add", "-A");
  git(root, "commit", "-m", "init", "--quiet");
  return root;
}
const approve = (root: string, id: string) =>
  main(["workflows", "approve", id, "-p", root], {
    confirmHuman: () => true,
  }) as Promise<{ stage: string; approval: string; signedApproval?: string }>;
const start = (root: string, name: string, scope = "Split store") =>
  task(root, settings(root), "start", {
    name,
    scope,
    criteria: "Reviewed",
  });
const complete = (root: string, id: string) =>
  task(root, settings(root), "complete", { id, evidence: "evidence.md" });
const approvalPath = (root: string, id: string) =>
  join(root, ".backstage-approvals", `${id}.json`);
const readApproval = (root: string, id: string) =>
  JSON.parse(readFileSync(approvalPath(root, id), "utf8")) as {
    payload: Record<string, unknown>;
    signature: string;
    principal: string;
  };
const saveApproval = (root: string, id: string, value: unknown) =>
  writeFileSync(approvalPath(root, id), `${JSON.stringify(value, null, 2)}\n`);
/** Runs the real CLI so the process exit status is observed. */
function cli(root: string, ...args: string[]) {
  const r = Bun.spawnSync(
    [process.execPath, join(repoRoot, "src/cli.ts"), ...args, "-p", root],
    { cwd: root, stdout: "pipe", stderr: "pipe", stdin: "ignore" },
  );
  return { code: r.exitCode, out: r.stdout.toString() };
}

afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});

suite("signed approvals (approvals.signing: ssh)", () => {
  test("approve writes a signed approval file that verifies, and complete accepts it", async () => {
    const key = keypair("owner");
    const root = signedRepo(key);
    const t = start(root, "architecture");
    const done = await approve(root, t.id);
    expect(done.stage).toBe("approved");
    expect(done.signedApproval).toBe(`.backstage-approvals/${t.id}.json`);
    const file = readApproval(root, t.id);
    expect(file.principal).toBe(OWNER);
    expect(file.signature).toStartWith("-----BEGIN SSH SIGNATURE-----");
    expect(file.payload).toMatchObject({
      version: 1,
      taskId: t.id,
      mode: "architecture",
      workflow: "backstage-architecture",
      scope: "Split store",
      criteria: "Reviewed",
      workspace: ".",
      reviewDigest: done.approval,
      artifactDigest: null,
    });
    expect(Object.keys(file.payload)).toEqual(
      Object.keys(JSON.parse(canonical(file.payload))),
    );
    expect(verifyApprovals(root, settings(root))).toMatchObject({
      status: "pass",
      verified: 1,
      failed: 0,
      approvals: [{ taskId: t.id, result: "verified", task: "local" }],
    });
    write(root, { "evidence.md": "checked\n" });
    expect(complete(root, t.id).stage).toBe("complete");
  });

  test("critical: the approval file is not drift, and a passing quality run still completes", async () => {
    const key = keypair("owner");
    const root = signedRepo(key, { "src/a.ts": "export const a = 1;\n" });
    write(root, { "src/a.ts": "export const a = 2;\n" });
    const t = start(root, "security", "Store");
    await approve(root, t.id);
    expect(existsSync(approvalPath(root, t.id))).toBe(true);
    const cfg = settings(root);
    expect(
      (
        task(root, cfg, "status", { id: t.id }) as unknown as {
          approvalRequired: boolean;
        }
      ).approvalRequired,
    ).toBe(false);
    write(root, { "evidence.md": "checked\n" });
    await Bun.sleep(5);
    expect(quality(root, cfg, "run")).toMatchObject({ status: "pass" });
    expect(complete(root, t.id).stage).toBe("complete");
  });

  test("approve refuses a key that is not in allowed_signers and records nothing", async () => {
    const key = keypair("owner");
    const root = signedRepo(key);
    write(root, {
      ".backstage-approvals/allowed_signers": signerLine(
        OWNER,
        keypair("someone-else"),
      ),
    });
    const t = start(root, "architecture");
    await expect(approve(root, t.id)).rejects.toThrow(/does not verify/);
    expect(existsSync(approvalPath(root, t.id))).toBe(false);
    expect(task(root, settings(root), "status", { id: t.id }).stage).toBe(
      "planned",
    );
  });

  test("complete refuses a missing signature file", async () => {
    const root = signedRepo(keypair("owner"));
    const t = start(root, "architecture");
    await approve(root, t.id);
    rmSync(approvalPath(root, t.id));
    write(root, { "evidence.md": "checked\n" });
    expect(() => complete(root, t.id)).toThrow(/is missing/);
    // Editing the local task record cannot stand in for the signature either.
    expect(verifyApprovals(root, settings(root), { task: t.id })).toMatchObject(
      { status: "fail", failed: 1 },
    );
  });

  test("complete refuses a tampered payload", async () => {
    const root = signedRepo(keypair("owner"));
    const t = start(root, "architecture");
    await approve(root, t.id);
    const file = readApproval(root, t.id);
    saveApproval(root, t.id, {
      ...file,
      payload: { ...file.payload, scope: "Something else" },
    });
    write(root, { "evidence.md": "checked\n" });
    expect(() => complete(root, t.id)).toThrow(/does not verify/);
  });

  test("complete refuses a signature by a key not in allowed_signers, or an unknown principal", async () => {
    const root = signedRepo(keypair("owner"));
    const intruder = keypair("intruder");
    const t = start(root, "architecture");
    await approve(root, t.id);
    const file = readApproval(root, t.id);
    // Re-sign the identical payload with a key that is not allowed.
    const work = tempDir("backstage-resign-");
    const message = join(work, "payload");
    writeFileSync(message, canonical(file.payload));
    const signed = Bun.spawnSync(
      [
        "ssh-keygen",
        "-Y",
        "sign",
        "-n",
        "backstage-approval",
        "-f",
        intruder,
        message,
      ],
      { stdout: "ignore", stderr: "ignore", stdin: "ignore" },
    );
    expect(signed.exitCode).toBe(0);
    saveApproval(root, t.id, {
      ...file,
      signature: readFileSync(`${message}.sig`, "utf8"),
    });
    write(root, { "evidence.md": "checked\n" });
    expect(() => complete(root, t.id)).toThrow(/does not verify/);
    saveApproval(root, t.id, { ...file, principal: "intruder@example.com" });
    expect(() => complete(root, t.id)).toThrow(/does not verify/);
    saveApproval(root, t.id, file);
    expect(complete(root, t.id).stage).toBe("complete");
  });

  test("complete refuses an approval signed for a different task", async () => {
    const root = signedRepo(keypair("owner"));
    const first = start(root, "architecture", "Same scope");
    const second = start(root, "architecture", "Same scope");
    await approve(root, first.id);
    // Record an (unsigned-for-this-task) approval locally, then borrow the first file.
    await approve(root, second.id);
    saveApproval(root, second.id, readApproval(root, first.id));
    write(root, { "evidence.md": "checked\n" });
    expect(() => complete(root, second.id)).toThrow(/signed for task/);
  });

  test("complete refuses when the local task record is edited after signing", async () => {
    const root = signedRepo(keypair("owner"));
    const t = start(root, "architecture");
    await approve(root, t.id);
    const taskPath = join(root, ".backstage", "tasks", `${t.id}.json`);
    const record = JSON.parse(readFileSync(taskPath, "utf8"));
    record.approvedAt = "2000-01-01T00:00:00.000Z";
    writeFileSync(taskPath, JSON.stringify(record, null, 2));
    write(root, { "evidence.md": "checked\n" });
    expect(() => complete(root, t.id)).toThrow(/approvedAt does not match/);
  });

  test("verify-approvals exits 0 when every approval verifies and 1 otherwise", async () => {
    const root = signedRepo(keypair("owner"));
    const a = start(root, "architecture", "First");
    const b = start(root, "architecture", "Second");
    await approve(root, a.id);
    await approve(root, b.id);
    const ok = cli(root, "workflows", "verify-approvals", "--json");
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.out)).toMatchObject({ status: "pass", verified: 2 });
    // Without the local task (as in CI), signature and principal are still verified.
    rmSync(join(root, ".backstage"), { recursive: true, force: true });
    const ci = verifyApprovals(root, settings(root));
    expect(ci).toMatchObject({ status: "pass", verified: 2 });
    expect(ci.approvals.map((x) => x.task)).toEqual(["not local", "not local"]);
    const file = readApproval(root, b.id);
    saveApproval(root, b.id, {
      ...file,
      payload: { ...file.payload, criteria: "Edited" },
    });
    const bad = cli(root, "workflows", "verify-approvals", "--json");
    expect(bad.code).toBe(1);
    const report = JSON.parse(bad.out);
    expect(report).toMatchObject({ status: "fail", verified: 1, failed: 1 });
    expect(
      report.approvals.find((x: { taskId: string }) => x.taskId === b.id)
        .result,
    ).toBe("failed");
    const single = cli(
      root,
      "workflows",
      "verify-approvals",
      "--task",
      a.id,
      "--json",
    );
    expect(single.code).toBe(0);
    // A malformed file is a failure, not a skip.
    write(root, { ".backstage-approvals/notes.json": "{}\n" });
    expect(verifyApprovals(root, settings(root)).failed).toBe(2);
  });

  test("generated CI verifies approvals only when signing is on", () => {
    const root = signedRepo(keypair("owner"));
    const sha = "a".repeat(40);
    const on = ciInit(root, false, { ref: sha, verifyApprovals: true });
    const off = ciInit(root, false, { ref: sha });
    expect(on.digest).not.toBe(off.digest);
    expect(ciInit(root, false, { ref: sha, verifyApprovals: false })).toEqual(
      off,
    );
    ciInit(root, true, { ref: sha, verifyApprovals: true });
    expect(
      readFileSync(
        join(root, ".github/workflows/backstage-verify.yml"),
        "utf8",
      ),
    ).toContain("workflows verify-approvals --json");
  });

  test("a missing ssh-keygen is a clear error, never an unsigned approval", async () => {
    const root = signedRepo(keypair("owner"));
    const t = start(root, "architecture");
    const approved = start(root, "architecture", "Approved first");
    await approve(root, approved.id);
    write(root, { "evidence.md": "checked\n" });
    const empty = tempDir("backstage-empty-path-");
    const saved = process.env.PATH;
    process.env.PATH = empty;
    try {
      await expect(approve(root, t.id)).rejects.toThrow(
        /ssh-keygen is not on PATH/,
      );
      expect(() =>
        task(root, settings(root), "approve", {
          id: t.id,
          approve: (
            task(root, settings(root), "status", { id: t.id }) as {
              reviewDigest?: string;
            }
          ).reviewDigest,
          interactive: true,
        }),
      ).toThrow(/ssh-keygen is not on PATH/);
      expect(() => complete(root, approved.id)).toThrow(
        /ssh-keygen is not on PATH/,
      );
      expect(() => verifyApprovals(root, settings(root))).toThrow(
        /ssh-keygen is not on PATH/,
      );
    } finally {
      process.env.PATH = saved;
    }
    expect(existsSync(approvalPath(root, t.id))).toBe(false);
    expect(task(root, settings(root), "status", { id: t.id }).stage).toBe(
      "planned",
    );
  });
});

describe("signing off (default) keeps today's behavior", () => {
  test("approve writes no signature file and complete needs none", async () => {
    const root = tempDir("backstage-unsigned-");
    write(root, { "README.md": "# Demo\n" });
    const cfg: Config = settings(root);
    expect((cfg as Config & { approvals?: unknown }).approvals).toBeUndefined();
    const t = task(root, defaults, "start", {
      name: "architecture",
      scope: "Split store",
      criteria: "Reviewed",
    });
    const done = (await main(["workflows", "approve", t.id, "-p", root], {
      confirmHuman: () => true,
    })) as Record<string, unknown>;
    expect(done.stage).toBe("approved");
    expect("signedApproval" in done).toBe(false);
    expect(existsSync(join(root, ".backstage-approvals"))).toBe(false);
    write(root, { "evidence.md": "checked\n" });
    expect(
      task(root, defaults, "complete", { id: t.id, evidence: "evidence.md" })
        .stage,
    ).toBe("complete");
  });

  test("the schema rejects approval paths under the private .backstage/ directory", () => {
    const root = tempDir("backstage-unsigned-");
    write(root, {
      "backstage.yaml":
        "version: 1\napprovals:\n  signing: ssh\n  directory: .backstage/approvals\n",
    });
    expect(() => settings(root)).toThrow(/Invalid/);
  });
});
