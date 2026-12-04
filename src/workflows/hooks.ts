import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { digest, json, locked, scoped } from "../core/io";
import { run } from "../core/process";

export type HookName = "pre-commit" | "pre-push";
const allowedHooks: HookName[] = ["pre-commit", "pre-push"];

const BEGIN = "# backstage:begin v1";
const END = "# backstage:end";

/**
 * Resolves the CLI from PATH or the project's local install. When neither exists the
 * hook fails loudly instead of silently passing, so a missing install never turns a
 * secret scan into a no-op. (`bun x backstage` is not used: it would fetch an unrelated
 * npm package of the same name.)
 */
const resolveCli = `  if command -v backstage >/dev/null 2>&1; then
    set -- backstage
  elif [ -x ./node_modules/.bin/backstage ]; then
    set -- ./node_modules/.bin/backstage
  else
    echo "backstage: CLI not found on PATH or in ./node_modules/.bin; install it or remove this hook block. Refusing to skip checks." >&2
    exit 1
  fi`;

/** Runs in a subshell so the hook's own arguments ($1, $2 for pre-push) stay untouched. */
function snippet(hook: HookName) {
  const checks =
    hook === "pre-commit"
      ? `  "$@" docs validate --json >/dev/null && "$@" security scan --json >/dev/null`
      : `  "$@" validate --json >/dev/null`;
  return `${BEGIN}
(
${resolveCli}
${checks}
) || exit 1
${END}`;
}

function mergeHook(existing: string | null, block: string) {
  if (!existing) return `#!/usr/bin/env sh\nset -eu\n\n${block}\n`;
  const rx = /# backstage:begin v1[\s\S]*?# backstage:end/;
  if (rx.test(existing)) return existing.replace(rx, () => block);
  return `${existing.trimEnd()}\n\n${block}\n`;
}

function assertNotSymlink(path: string, kind: "file" | "dir", label: string) {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st) return false;
  if (
    st.isSymbolicLink() ||
    (kind === "file" ? !st.isFile() : !st.isDirectory())
  )
    throw Error(`Unsafe Git hook entry: ${label}`);
  return true;
}

/**
 * Resolves the hooks directory Git actually runs, via `git rev-parse --git-path hooks`,
 * which honours core.hooksPath and linked worktrees. A hooks path outside both the
 * project and its Git directory (for example a global ~/.githooks) is reported, not
 * written, because changing it would affect other repositories.
 */
function resolveHooksDir(
  root: string,
): { dir: string; label: string } | { outside: string } | null {
  const gitEntry = join(root, ".git");
  const st = lstatSync(gitEntry, { throwIfNoEntry: false });
  if (!st) return null;
  if (st.isSymbolicLink() || (!st.isDirectory() && !st.isFile()))
    throw Error("Unsafe Git entry: .git");
  const r = run("git", ["rev-parse", "--git-path", "hooks"], root, 5000);
  if (r.status !== "pass" || !r.out.trim()) return null;
  const dir = resolve(root, r.out.trim());
  const commonRaw = run(
    "git",
    ["rev-parse", "--git-common-dir"],
    root,
    5000,
  ).out.trim();
  const common = commonRaw ? resolve(root, commonRaw) : "";
  const inside = (base: string) => {
    if (!base) return false;
    const rel = relative(resolve(base), dir);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  };
  if (!inside(root) && !inside(common) && !inside(gitEntry))
    return { outside: dir };
  const rel = relative(root, dir).replaceAll("\\", "/");
  const label = rel.startsWith("..") || isAbsolute(rel) ? dir : rel;
  assertNotSymlink(dir, "dir", label);
  return { dir, label };
}

function writeHookAtomic(abs: string, body: string, label: string) {
  assertNotSymlink(dirname(abs), "dir", dirname(label));
  assertNotSymlink(abs, "file", label);
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = join(dirname(abs), `.backstage-hook-${randomUUID()}`);
  try {
    const fd = openSync(tmp, "wx", 0o755);
    try {
      writeFileSync(fd, body);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, 0o755);
    renameSync(tmp, abs);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function detectHookManager(root: string): string | null {
  if (existsSync(scoped(root, ".husky"))) return "husky";
  if (
    existsSync(scoped(root, "lefthook.yml")) ||
    existsSync(scoped(root, ".lefthook.yml"))
  )
    return "lefthook";
  if (existsSync(scoped(root, ".pre-commit-config.yaml"))) return "pre-commit";
  return null;
}

export function hooksInit(
  root: string,
  options: { hooks?: string[]; apply?: boolean; approve?: string } = {},
) {
  const selected = (
    options.hooks?.length ? options.hooks : ["pre-commit", "pre-push"]
  ) as HookName[];
  for (const h of selected) {
    if (!allowedHooks.includes(h))
      throw Error(
        `Unsupported hook '${h}'. Choose from: ${allowedHooks.join(", ")}`,
      );
  }
  const manager = detectHookManager(root);
  if (manager) {
    return {
      status: "advisory",
      manager,
      applied: false,
      message: `Detected existing hook manager (${manager}). Add these commands to your ${manager} configuration instead of writing .git/hooks directly.`,
      snippets: Object.fromEntries(selected.map((h) => [h, snippet(h)])),
    };
  }
  const hooksTarget = resolveHooksDir(root);
  if (hooksTarget && "outside" in hooksTarget)
    return {
      status: "advisory",
      manager: "core.hooksPath",
      applied: false,
      message: `Git runs hooks from ${hooksTarget.outside} (core.hooksPath), outside this repository. Add these snippets there yourself; Backstage does not modify shared hook directories.`,
      snippets: Object.fromEntries(selected.map((h) => [h, snippet(h)])),
    };
  if (!hooksTarget) {
    return {
      status: "unavailable",
      manager: null,
      applied: false,
      message: "No Git hooks directory found for this project root.",
      snippets: Object.fromEntries(selected.map((h) => [h, snippet(h)])),
    };
  }
  const plan = selected.map((h) => {
    const abs = join(hooksTarget.dir, h);
    const label = `${hooksTarget.label}/${h}`;
    const hasExisting = assertNotSymlink(abs, "file", label);
    const existing = hasExisting ? readFileSync(abs, "utf8") : null;
    const next = mergeHook(existing, snippet(h));
    return {
      hook: h,
      abs,
      path: label,
      action: !existing ? "create" : existing === next ? "unchanged" : "update",
      next,
    };
  });
  const approval = digest(
    json(plan.map((p) => [p.path, p.action, digest(p.next)])),
  );
  if (options.apply) {
    if (options.approve !== approval)
      throw Error(`Review hooks plan and supply --approve ${approval}`);
    locked(root, () => {
      for (const p of plan) {
        if (p.action === "unchanged") continue;
        writeHookAtomic(p.abs, p.next, p.path);
      }
    });
  }
  return {
    status: options.apply ? "applied" : "preview",
    manager: null,
    applied: Boolean(options.apply),
    approval,
    hooks: plan.map(({ hook, path, action }) => ({ hook, path, action })),
  };
}
