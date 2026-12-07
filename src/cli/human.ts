import { randomInt } from "node:crypto";
import { closeSync, openSync, readSync, writeSync } from "node:fs";

/**
 * Environment variables that AI coding clients (or CI runners) set for the commands
 * they run. Their presence means no human is typing at this process. This is a
 * best-effort tripwire, not a security boundary: an agent can unset variables, and
 * clients that set none of these are not detected. Exact names are matched unless
 * the entry ends with `*` (prefix match).
 */
export const AGENT_ENV_MARKERS = [
  // Claude Code (Bash tool and hooks)
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  // OpenAI Codex CLI sandboxed commands
  "CODEX_SANDBOX*",
  "CODEX_THREAD_ID",
  // Cursor agent and cursor-agent CLI
  "CURSOR_AGENT",
  // Gemini CLI shell tool
  "GEMINI_CLI",
  // opencode
  "OPENCODE",
  // Windsurf / Cascade, Copilot coding agent
  "WINDSURF_CASCADE_TERMINAL",
  "COPILOT_AGENT*",
  // Non-interactive runners
  "CI",
  "GITHUB_ACTIONS",
] as const;

/** Names of agent or CI markers present in `env` (empty values are ignored). */
export function agentEnvironment(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const present = Object.keys(env).filter((k) => (env[k] ?? "") !== "");
  const hits: string[] = [];
  for (const marker of AGENT_ENV_MARKERS) {
    if (marker.endsWith("*")) {
      const prefix = marker.slice(0, -1);
      hits.push(...present.filter((k) => k.startsWith(prefix)));
    } else if (present.includes(marker)) hits.push(marker);
  }
  return [...new Set(hits)].sort();
}

/** The phrase a reviewer must type: the digest prefix plus a one-time code shown only on the terminal. */
export function challengePhrase(digest: string, code: string) {
  return `approve ${digest.slice(0, 8)} ${code}`;
}

export type HumanConfirm = (summary: string, digest: string) => boolean;

function terminalPaths() {
  return process.platform === "win32"
    ? { input: "CONIN$", output: "CONOUT$" }
    : { input: "/dev/tty", output: "/dev/tty" };
}

function readLine(fd: number, max = 512) {
  const buf = Buffer.alloc(1);
  let line = "";
  while (line.length < max) {
    let n = 0;
    try {
      n = readSync(fd, buf, 0, 1, null);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EAGAIN") continue;
      throw error;
    }
    if (n === 0) break;
    const ch = buf.toString("utf8");
    if (ch === "\n") break;
    if (ch !== "\r") line += ch;
  }
  return line;
}

/**
 * Asks the human at the controlling terminal (never stdin) to type a phrase that
 * contains a fresh random code printed only to that terminal. Piped or pre-scripted
 * input cannot know the code, and commands run by an AI client normally have no
 * controlling terminal at all.
 */
export const confirmAtTerminal: HumanConfirm = (summary, digest) => {
  const markers = agentEnvironment();
  if (markers.length)
    throw Error(
      `Refusing human approval: this process runs under an AI client or CI (${markers.join(", ")}). Approve in your own terminal.`,
    );
  const paths = terminalPaths();
  let input: number;
  let output: number;
  try {
    input = openSync(paths.input, "r");
  } catch {
    throw Error(
      "Human approval needs a controlling terminal; none is available to this process. Run the command yourself in a terminal.",
    );
  }
  try {
    try {
      output = openSync(paths.output, "w");
    } catch {
      throw Error("Human approval needs a writable controlling terminal.");
    }
    try {
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const phrase = challengePhrase(digest, code);
      writeSync(
        output,
        `\n${summary}\nDigest: ${digest}\nTo approve, type exactly: ${phrase}\n> `,
      );
      const answer = readLine(input).trim().replace(/\s+/g, " ");
      const ok = answer === phrase;
      writeSync(output, ok ? "Approved.\n" : "Not approved.\n");
      return ok;
    } finally {
      closeSync(output);
    }
  } finally {
    closeSync(input);
  }
};
