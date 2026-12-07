import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  changedFiles,
  files,
  hashFileCached,
  type SkippedPath,
  type StatCache,
} from "../src/core/files";
import { redact, run } from "../src/core/process";

function project(tree: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "backstage-discovery-"));
  for (const [path, body] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}
// Credential-shaped samples are assembled at runtime so none appears in source.
const piece = (...parts: string[]) => parts.join("");

describe("discovery walker", () => {
  test("walks source folders named like build output and reports what it skips", () => {
    const root = project({
      "package.json": '{"name":"x","bin":"bin/x.js"}',
      "bin/x.js": 'require("../src/runner")\n',
      "src/runner.js": "module.exports = 1\n",
      "src/secrets.js": "module.exports = 2\n",
      "packages/build/package.json": '{"name":"build"}',
      "packages/build/src/index.js": "export {}\n",
      "dist/bundle.js": "built\n",
      "rust/Cargo.toml": "[package]\n",
      "rust/src/main.rs": "fn main() {}\n",
      "rust/target/debug/app": "binary\n",
      "net/app.csproj": "<Project />\n",
      "net/bin/Debug/app.dll": "binary\n",
      "net/obj/project.assets.json": "{}\n",
      "scripts/build/run.sh": "echo\n",
      ".env": "DB_HOST=localhost\n",
      "big.txt": "x".repeat(600_000),
    });
    try {
      const skipped: SkippedPath[] = [];
      const found = files(root, [], 20000, { skipped });
      expect(found).toEqual(
        expect.arrayContaining([
          "bin/x.js",
          "src/runner.js",
          "src/secrets.js",
          "packages/build/package.json",
          "packages/build/src/index.js",
          "rust/src/main.rs",
          "scripts/build/run.sh",
        ]),
      );
      for (const hidden of [
        "dist/bundle.js",
        "rust/target/debug/app",
        "net/bin/Debug/app.dll",
        ".env",
        "big.txt",
      ])
        expect(found).not.toContain(hidden);
      expect(skipped).toEqual(
        expect.arrayContaining([
          { path: ".env", reason: "secret-name" },
          { path: "dist", reason: "generated" },
          { path: "rust/target", reason: "generated" },
          { path: "net/bin", reason: "generated" },
          { path: "net/obj", reason: "generated" },
          { path: "big.txt", reason: "size" },
        ]),
      );
      expect(files(root, [], 20000, { includeSecretFiles: true })).toContain(
        ".env",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a linked worktree's .git file is never listed", () => {
    const root = project({ ".git": "gitdir: /elsewhere\n", "a.ts": "1\n" });
    try {
      expect(files(root)).toEqual(["a.ts"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("changed files keep non-ASCII names and report renames once", () => {
    const root = project({ "old.txt": "a\n" });
    try {
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8" });
      git("init", "-q");
      git("-c", "user.email=t@example.com", "-c", "user.name=t", "add", ".");
      git(
        "-c",
        "user.email=t@example.com",
        "-c",
        "user.name=t",
        "commit",
        "-qm",
        "init",
      );
      git("mv", "old.txt", "renamed.txt");
      writeFileSync(join(root, "café.md"), "new\n");
      expect(changedFiles(root).sort()).toEqual(["café.md", "renamed.txt"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the hash cache notices a same-size edit whose mtime was restored", () => {
    const root = project({ "a.ts": "alpha\n" });
    try {
      const file = join(root, "a.ts");
      const stamp = new Date("2026-01-01T00:00:00Z");
      utimesSync(file, stamp, stamp);
      const first: StatCache = {};
      const before = hashFileCached(root, "a.ts", {}, first);
      // Windows ctime ticks at ~15 ms; without a pause the edit shares the first ctime.
      Bun.sleepSync(50);
      writeFileSync(file, "omega\n");
      utimesSync(file, stamp, stamp);
      const after = hashFileCached(root, "a.ts", first, {});
      expect(after).not.toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("redaction", () => {
  test("masks prefixed key names, quoted values, basic auth and URL credentials", () => {
    const value = piece("hun", "ter", "2xyz");
    const cases = [
      `DB_${"PASSWORD"}=${value}`,
      `{"client_${"secret"}": "${value}"}`,
      `Authorization: Basic ${piece("dXNlcjpw", "YXNzd29yZA==")}`,
      `git+https://${piece("user", ":", value)}@git.example.org/x.git`,
      `https://x.example/a?${piece("client_", "secret")}=${value}&b=1`,
      `${piece("gh", "p_")}${"a".repeat(36)}`,
      `${piece("github", "_pat_")}${"a".repeat(30)}`,
      `${piece("ey", "J")}${"a".repeat(10)}.${"b".repeat(10)}.${"c".repeat(10)}`,
    ];
    for (const c of cases) {
      const out = redact(c);
      expect(out).toContain("[REDACTED");
      expect(out).not.toContain(value);
      expect(out).not.toContain("a".repeat(30));
    }
    expect(redact("author: Jane Doe")).toBe("author: Jane Doe");
  });

  test("redacts a private key block cut off before its end marker", () => {
    const begin = piece("-----BEGIN RSA PRIV", "ATE KEY-----");
    expect(redact(`${begin}\nabcdef\nghij`)).toBe("[REDACTED PRIVATE KEY]");
  });

  test("stays linear on long lines without separators", () => {
    const start = performance.now();
    for (const input of [
      "a.".repeat(250_000),
      "x".repeat(500_000),
      "a_".repeat(250_000),
    ])
      redact(input);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("bounded subprocesses", () => {
  test.skipIf(process.platform === "win32")(
    "a timeout ends the whole process group and says it timed out",
    () => {
      const root = mkdtempSync(join(tmpdir(), "backstage-timeout-"));
      try {
        const marker = join(root, "survived");
        const started = performance.now();
        const result = run(
          "sh",
          ["-c", `(sleep 2; touch '${marker}') & sleep 5`],
          root,
          500,
        );
        expect(performance.now() - started).toBeLessThan(2000);
        expect(result.timedOut).toBe(true);
        expect(result.error).toBe("Timed out after 500 ms");
        spawnSync("sleep", ["2.5"]);
        expect(spawnSync("test", ["-e", marker]).status).not.toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});
