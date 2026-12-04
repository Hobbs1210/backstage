import { realpathSync } from "node:fs";
import { delimiter, isAbsolute, relative, resolve } from "node:path";
// Resolve from absolute PATH entries outside the target. A repository-local binary must
// be reached through a separately reviewed project command.
export function executable(name: string, root: string) {
  const paths = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
  const bin = Bun.which(name, { PATH: paths.join(delimiter) });
  if (!bin) return null;
  const rel = relative(root, realpathSync(bin));
  return !isAbsolute(rel) &&
    rel !== ".." &&
    !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
    ? null
    : bin;
}
export function run(
  name: string,
  args: string[],
  root: string,
  timeout = 15000,
  input?: string,
  env?: Record<string, string>,
) {
  const bin = executable(name, root);
  if (!bin)
    return {
      status: "unavailable" as const,
      code: null,
      timedOut: false,
      out: "",
      error: `${name} is unavailable on PATH`,
    };
  return spawnBounded([resolve(bin), ...args], root, timeout, input, env);
}
type Outcome = {
  status: "pass" | "fail";
  code: number | null;
  timedOut: boolean;
  out: string;
  error: string;
};
// Bun.spawnSync is used rather than node:child_process because Bun 1.3.x ignores
// `detached` in node's spawnSync. Its own process group lets a timeout end the
// whole tree (test runners, `sh -c` children), not just the direct child.
function spawnBounded(
  cmd: string[],
  root: string,
  timeout: number,
  input?: string,
  env?: Record<string, string>,
): Outcome {
  // Windows cannot execute a .cmd/.bat shim (npm, codex, claude) without cmd.exe.
  const shim = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(cmd[0]);
  const command = shim ? cmdShim(cmd[0], cmd.slice(1)) : cmd;
  if (!command)
    return {
      status: "fail",
      code: null,
      timedOut: false,
      out: "",
      error:
        "An argument contains a line break, which a Windows .cmd shim cannot receive",
    };
  let result: ReturnType<typeof Bun.spawnSync>;
  try {
    result = Bun.spawnSync(command, {
      cwd: root,
      windowsVerbatimArguments: shim,
      env: { ...process.env, ...env },
      stdin: input === undefined ? "ignore" : new TextEncoder().encode(input),
      stdout: "pipe",
      stderr: "pipe",
      timeout,
      killSignal: "SIGKILL",
      maxBuffer: 4_000_000,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
  } catch (error) {
    return {
      status: "fail",
      code: null,
      timedOut: false,
      out: "",
      error: (error as Error).message,
    };
  }
  const timedOut = !!result.exitedDueToTimeout;
  if (timedOut || result.signalCode) killTree(result.pid);
  const stderr = result.stderr?.toString() ?? "";
  return {
    status: result.exitCode === 0 ? "pass" : "fail",
    code: result.exitCode,
    timedOut,
    out: result.stdout?.toString() ?? "",
    // Redact before truncating so a cut can never expose part of a secret.
    error: timedOut
      ? `Timed out after ${timeout} ms`
      : result.exitedDueToMaxBuffer
        ? "Output exceeded 4 MB"
        : redact(stderr).slice(0, 1500),
  };
}
// cmd.exe metacharacters, escaped with ^ so the command line is taken literally.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
/** Quotes one argument for CreateProcess, then escapes it for cmd.exe (as cross-spawn does). */
function cmdArg(arg: string, doubleEscape: boolean) {
  let quoted = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  quoted = `"${quoted}"`.replace(CMD_META, "^$1");
  return doubleEscape ? quoted.replace(CMD_META, "^$1") : quoted;
}
/**
 * The argv that runs a .cmd/.bat shim through `cmd.exe /d /s /c` with every argument
 * escaped, for use with `windowsVerbatimArguments`. Shims under node_modules/.bin re-expand
 * `%*`, so their arguments are escaped twice. Returns null when an argument holds a line break.
 */
export function cmdShim(bin: string, args: string[]): string[] | null {
  if ([bin, ...args].some((a) => /[\r\n\0]/.test(a))) return null;
  const npmShim = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(bin);
  const line = [
    bin.replace(CMD_META, "^$1"),
    ...args.map((a) => cmdArg(a, npmShim)),
  ].join(" ");
  return [process.env.ComSpec ?? "cmd.exe", "/d", "/s", "/c", `"${line}"`];
}
/** Ends every process left in a timed-out child's group (POSIX) or tree (Windows). */
function killTree(pid: number | undefined) {
  if (!pid) return;
  try {
    if (process.platform === "win32")
      Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(pid)], {
        stdout: "ignore",
        stderr: "ignore",
        windowsHide: true,
        timeout: 5000,
      });
    else process.kill(-pid, "SIGKILL");
  } catch {
    // The group already exited.
  }
}
// Credential formats recognised anywhere in text, independent of a key name.
export const SECRET_FORMATS: RegExp[] = [
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bgh[pousr]_[a-zA-Z0-9]{30,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];
// Key names whose value is a credential: matched inside longer identifiers such as
// DB_PASSWORD or clientSecret, but not inside words such as "author".
const SECRET_KEY =
  /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,48}?(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PWD|CREDENTIALS?|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTH(?![a-z]))[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*)(["'`]?)([^\s"'`,;]+)/gi;
export function redact(text: string) {
  let out = text.replace(
    // An unterminated block (for example one cut off by truncation) is redacted to the end.
    /-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/g,
    "[REDACTED PRIVATE KEY]",
  );
  out = out
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "[REDACTED_AWS_KEY]")
    .replace(/\bgh[pousr]_[a-zA-Z0-9]{30,}\b/g, "[REDACTED_GH_TOKEN]");
  for (const re of SECRET_FORMATS) out = out.replace(re, "[REDACTED]");
  return out
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]")
    .replace(/\b(Basic\s+)[A-Za-z0-9+/]{6,}=*/g, "$1[REDACTED]")
    .replace(
      /\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^/\s:@]{1,256}(?::[^/\s@]{0,256})?@/gi,
      "$1[REDACTED]@",
    )
    .replace(
      /([?&](?:access_token|refresh_token|id_token|token|key|api_key|apikey|client_secret|secret|password|private_token|sig|signature|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^&\s#"']+/gi,
      "$1[REDACTED]",
    )
    .replace(SECRET_KEY, (m, key, sep, quote, value) =>
      value.startsWith("[REDACTED") ? m : `${key}${sep}${quote}[REDACTED]`,
    );
}
export function runJsTool(
  bin: string,
  args: string[],
  root: string,
  timeout = 30000,
  env?: Record<string, string>,
) {
  if (bin.includes("node_modules") || /\.[cm]?js$/i.test(bin)) {
    const runtime = executable("node", root) ?? process.execPath;
    return spawnBounded(
      [resolve(runtime), bin, ...args],
      root,
      timeout,
      undefined,
      env,
    );
  }
  return run(bin, args, root, timeout, undefined, env);
}
