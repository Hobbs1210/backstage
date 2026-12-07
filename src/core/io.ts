import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import pkg from "../../package.json";

export const VERSION = pkg.version;
export const kit =
  [
    process.env.BACKSTAGE_HOME ? resolve(process.env.BACKSTAGE_HOME) : "",
    resolve(import.meta.dir, "../.."),
    resolve(import.meta.dir, ".."),
    dirname(process.execPath),
    resolve(dirname(process.execPath), ".."),
    process.cwd(),
  ]
    .filter(Boolean)
    .find((p) => existsSync(join(p, "registry/workflows.json"))) ??
  resolve(import.meta.dir, "../..");
export const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
/**
 * Arguments and environment for Git invocations that must not run project-controlled
 * programs (fsmonitor, credential helpers) or prompt. Pass `gitEnv` as the `env` of
 * `run()`; its undefined values remove inherited repository overrides such as GIT_DIR.
 */
export const gitArgs = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  "credential.helper=",
  "-c",
  "protocol.ext.allow=never",
];
export const gitEnv = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_CONFIG_NOSYSTEM: "1",
  GCM_INTERACTIVE: "never",
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_COMMON_DIR: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_OBJECT_DIRECTORY: undefined,
  GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
  GIT_CONFIG: undefined,
  GIT_CONFIG_PARAMETERS: undefined,
  GIT_CONFIG_COUNT: undefined,
} as unknown as Record<string, string>;
export function project(path: string) {
  const root = realpathSync(path);
  if (
    root === parse(root).root ||
    root === homedir() ||
    !lstatSync(root).isDirectory()
  )
    throw Error(
      "Choose a project directory below the filesystem or home root.",
    );
  return root;
}
export function scoped(root: string, rel: string) {
  const parts = rel.split("/");
  if (
    isAbsolute(rel) ||
    parts.some(
      (p) =>
        !p ||
        p === "." ||
        p === ".." ||
        p.toLowerCase() === ".git" ||
        /[\\:]/.test(p) ||
        Array.from(p).some((c) => c.charCodeAt(0) < 32),
    )
  )
    throw Error("Unsafe project path");
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (st?.isSymbolicLink() || (st && !st.isFile() && !st.isDirectory()))
      throw Error(`Unsafe filesystem entry: ${rel}`);
  }
  return path;
}
/** Project files a client reads are capped; Backstage's own state under `.backstage/` gets more room. */
export const MANAGED_LIMIT = 4_000_000;
export const STATE_LIMIT = 256_000_000;
/** True for Backstage's private state, which is created owner-only. */
export const isPrivate = (rel: string) =>
  rel === ".backstage" || rel.startsWith(".backstage/");
export function read(root: string, rel: string) {
  const file = scoped(root, rel);
  if (!existsSync(file)) return null;
  const limit = isPrivate(rel) ? STATE_LIMIT : MANAGED_LIMIT;
  if (lstatSync(file).size > limit)
    throw Error(
      `${isPrivate(rel) ? "State" : "Managed"} file exceeds size limit: ${rel}`,
    );
  return readFileSync(file, "utf8");
}
/** Best-effort fsync of a directory so a completed rename survives a crash (POSIX only). */
export function syncDir(dir: string) {
  if (process.platform === "win32") return;
  let fd: number | undefined;
  try {
    fd = openSync(dir, "r");
    fsyncSync(fd);
  } catch {
    // Some filesystems refuse directory fsync; the rename itself already happened.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
/**
 * Atomically replaces `rel` (or removes it when `value` is null). Private state under
 * `.backstage/` is created 0600/0700; project files get 0666/0777 minus the umask, like
 * any editor would create them. An existing file keeps its mode. `executable` adds
 * execute bits wherever read bits are set.
 */
export function atomic(
  root: string,
  rel: string,
  value: string | null,
  options: { executable?: boolean } = {},
) {
  const file = scoped(root, rel);
  const dir = dirname(file);
  if (value === null) {
    if (existsSync(file)) {
      rmSync(file, { force: true });
      syncDir(dir);
    }
    return;
  }
  const own = isPrivate(rel);
  mkdirSync(dir, { recursive: true, mode: own ? 0o700 : 0o777 });
  const tmp = join(dir, `.backstage-write-${randomUUID()}`);
  const existing = lstatSync(file, { throwIfNoEntry: false })?.mode;
  try {
    const fd = openSync(
      tmp,
      "wx",
      own ? 0o600 : options.executable ? 0o777 : 0o666,
    );
    try {
      let mode = existing === undefined ? undefined : existing & 0o7777;
      if (mode !== undefined && options.executable) mode |= (mode & 0o444) >> 2;
      if (mode !== undefined)
        try {
          fchmodSync(fd, mode);
        } catch {
          // Windows and some network filesystems cannot set POSIX modes.
        }
      writeFileSync(fd, value);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
    syncDir(dir);
  } finally {
    rmSync(tmp, { force: true });
  }
}
export function local<T>(root: string, name: string, fallback: T): T {
  const raw = read(root, `.backstage/${name}`);
  return raw === null ? fallback : JSON.parse(raw);
}
const LOCK_REL = ".backstage/writer.lock";
type LockInfo = { pid?: unknown; host?: unknown; token?: unknown };
/** A signal-0 probe: ESRCH means gone, EPERM means alive but owned by another user. */
export function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
function lockHolder(lock: string) {
  let raw: string;
  try {
    raw = readFileSync(lock, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { raw: null, stale: true, describe: "released" };
    throw error;
  }
  let info: LockInfo | null = null;
  try {
    info = JSON.parse(raw);
  } catch {
    // A lock written by an older release may be partial; judge it by age below.
  }
  const pid =
    typeof info?.pid === "number" && Number.isInteger(info.pid) && info.pid > 0
      ? info.pid
      : null;
  const host = typeof info?.host === "string" ? info.host : null;
  if (pid === null) {
    const age =
      Date.now() - (lstatSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    return { raw, stale: age > 30_000, describe: "unreadable lock record" };
  }
  if (host !== null && host !== hostname())
    return {
      raw,
      stale: false,
      describe: `PID ${pid} on host ${host}; liveness cannot be checked from here`,
    };
  const live = processAlive(pid);
  return {
    raw,
    stale: !live,
    describe: `PID ${pid}${live ? " is running" : " has exited"}`,
  };
}
/** Publishes a complete lock record in one step, so readers never see a partial file. */
function createLock(lock: string, body: string): NodeJS.ErrnoException | null {
  const tmp = `${lock}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, body, { flag: "wx", mode: 0o600 });
    try {
      linkSync(tmp, lock);
      return null;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") return error as NodeJS.ErrnoException;
      if (
        !["EPERM", "ENOTSUP", "EXDEV", "ENOSYS", "EOPNOTSUPP"].includes(
          code ?? "",
        )
      )
        return error as NodeJS.ErrnoException;
    }
    // Filesystems without hard links: fall back to an exclusive create.
    writeFileSync(lock, body, { flag: "wx", mode: 0o600 });
    return null;
  } catch (error) {
    return error as NodeJS.ErrnoException;
  } finally {
    rmSync(tmp, { force: true });
  }
}
/**
 * Moves a dead owner's lock aside. If the lock changed between inspection and the move
 * (another process took it over first), it is put back and the caller backs off.
 */
function takeOver(lock: string, observed: string | null) {
  if (observed === null) return true;
  const aside = `${lock}.stale-${randomUUID()}`;
  try {
    renameSync(lock, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw error;
  }
  try {
    if (readFileSync(aside, "utf8") === observed) return true;
    try {
      linkSync(aside, lock);
    } catch {
      // A newer writer already holds the path; it keeps it.
    }
    return false;
  } finally {
    rmSync(aside, { force: true });
  }
}
export function locked<T>(root: string, fn: () => T): T {
  const dir = scoped(root, ".backstage");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (read(root, ".backstage/.gitignore") === null)
    atomic(root, ".backstage/.gitignore", "*\n");
  const lock = scoped(root, LOCK_REL);
  const token = randomUUID();
  const body = json({
    pid: process.pid,
    host: hostname(),
    token,
    time: new Date().toISOString(),
  });
  let acquired = false;
  let holder = "";
  for (let attempt = 0; attempt < 4 && !acquired; attempt++) {
    const error = createLock(lock, body);
    if (!error) {
      acquired = true;
      break;
    }
    if (error.code !== "EEXIST")
      throw Error(
        `Cannot create ${LOCK_REL} (${error.code ?? "error"}): ${error.message}`,
      );
    const current = lockHolder(lock);
    holder = current.describe;
    if (!current.stale) break;
    takeOver(lock, current.raw);
  }
  if (!acquired)
    throw Error(
      `Another writer holds ${LOCK_REL} (${holder}). Wait for it to finish; a lock left by an exited process on this host is reclaimed automatically.`,
    );
  try {
    return fn();
  } finally {
    // Remove the lock only while it is still ours.
    try {
      if ((JSON.parse(readFileSync(lock, "utf8")) as LockInfo).token === token)
        rmSync(lock, { force: true });
    } catch {
      // Already gone or replaced.
    }
  }
}
