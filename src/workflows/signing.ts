import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Config } from "../core/config";
import { json, read, scoped } from "../core/io";
import { executable, redact, run } from "../core/process";

/**
 * Optional SSH-signed approvals. A signature binds the owner's review decision to the
 * exact task payload; only the holder of the private key (ideally a FIDO key that needs
 * a touch) can produce it, and CI verifies it against a reviewed allowed-signers file.
 * Signing never reads or prints key material: keys are passed to ssh-keygen by path.
 */
export const APPROVAL_NAMESPACE = "backstage-approval";
export type ApprovalSettings = {
  signing: "off" | "ssh";
  allowedSigners: string;
  directory: string;
  key?: string;
  principal?: string;
};
export const APPROVAL_DEFAULTS = {
  signing: "off",
  directory: ".backstage-approvals",
  allowedSigners: ".backstage-approvals/allowed_signers",
} as const;
const SIGN_TIMEOUT_MS = 120_000;
const VERIFY_TIMEOUT_MS = 15_000;
const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PRINCIPAL = /^[^\s"',*?!]{1,254}$/;
const ARMOR =
  /^-----BEGIN SSH SIGNATURE-----\n[A-Za-z0-9+/=\n]+-----END SSH SIGNATURE-----\n?$/;
const SIGNED_MODES = ["design", "architecture", "critical"];

export function approvalSettings(cfg: Config): ApprovalSettings {
  const raw = (cfg as Config & { approvals?: Partial<ApprovalSettings> })
    .approvals;
  const s: ApprovalSettings = {
    signing: raw?.signing ?? APPROVAL_DEFAULTS.signing,
    directory: (raw?.directory ?? APPROVAL_DEFAULTS.directory).replace(
      /\/+$/,
      "",
    ),
    allowedSigners: raw?.allowedSigners ?? APPROVAL_DEFAULTS.allowedSigners,
    ...(raw?.key ? { key: raw.key } : {}),
    ...(raw?.principal ? { principal: raw.principal } : {}),
  };
  for (const p of [s.directory, s.allowedSigners])
    if (p === ".backstage" || p.startsWith(".backstage/"))
      throw Error(
        `approvals paths must be committed, not under the private .backstage/ directory (${p})`,
      );
  return s;
}
export const signingEnabled = (cfg: Config) =>
  approvalSettings(cfg).signing === "ssh";
/** The committed file holding a task's signed approval. */
export const approvalFile = (s: ApprovalSettings, taskId: string) =>
  `${s.directory}/${taskId}.json`;
/** Tree-state ignore entry covering the approvals directory (a `/**` suffix is a prefix match). */
export const approvalIgnore = (s: ApprovalSettings) => [`${s.directory}/**`];

export type ApprovalPayload = {
  version: 1;
  taskId: string;
  mode: string;
  workflow: string;
  scope: string;
  criteria: string;
  workspace: string;
  reviewDigest: string;
  /** Approved tree-state digest (critical), preview hash (design), or null (architecture). */
  artifactDigest: string | null;
  approvedHead: string | null;
  approvedAt: string;
};
export type SignedApproval = {
  payload: ApprovalPayload;
  signature: string;
  principal: string;
};
const PAYLOAD_KEYS = [
  "approvedAt",
  "approvedHead",
  "artifactDigest",
  "criteria",
  "mode",
  "reviewDigest",
  "scope",
  "taskId",
  "version",
  "workflow",
  "workspace",
];

/** JSON with recursively sorted keys and no whitespace: the exact bytes that are signed. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}

/** ssh-keygen from PATH, or a clear error: signing never falls back to unsigned approvals. */
export function sshKeygen(root: string) {
  const bin = executable("ssh-keygen", root);
  if (!bin)
    throw Error(
      "ssh-keygen is not on PATH, so signed approvals (approvals.signing: ssh) can be neither created nor verified. Install OpenSSH 8.2 or newer; Backstage never falls back to unsigned approvals.",
    );
  return bin;
}

function gitConfig(root: string, key: string) {
  return run("git", ["config", "--get", key], root, 5000).out.trim();
}
function expandHome(path: string, root: string) {
  return path === "~" || path.startsWith("~/")
    ? join(homedir(), path.slice(2))
    : resolve(root, path);
}
export function signingPrincipal(root: string, s: ApprovalSettings) {
  const principal = s.principal ?? gitConfig(root, "user.email");
  if (!principal)
    throw Error(
      "No approval principal: set approvals.principal or git config user.email",
    );
  if (!PRINCIPAL.test(principal))
    throw Error(
      "The approval principal must be a single token without spaces, quotes, commas, or wildcards",
    );
  return principal;
}
/**
 * The `-f` argument for ssh-keygen: approvals.key, else git's SSH signing key
 * (gpg.format=ssh, user.signingkey). A literal `key::` public key is written to the
 * private temporary directory so ssh-keygen can find the private half in ssh-agent.
 */
function signingKey(root: string, s: ApprovalSettings, tmp: string) {
  let ref = s.key;
  if (!ref) {
    if (gitConfig(root, "gpg.format") !== "ssh")
      throw Error(
        "No approval signing key: set approvals.key (a private key path, or a public key whose private half is in ssh-agent), or configure git with gpg.format=ssh and user.signingkey",
      );
    ref = gitConfig(root, "user.signingkey");
    if (!ref) throw Error("git user.signingkey is empty");
  }
  const literal = ref.startsWith("key::")
    ? ref.slice(5).trim()
    : /^(?:ssh-|sk-ssh-|ecdsa-|sk-ecdsa-)/.test(ref)
      ? ref.trim()
      : null;
  if (literal !== null) {
    const pub = join(tmp, "signing-key.pub");
    writeFileSync(pub, `${literal}\n`, { mode: 0o600 });
    return pub;
  }
  const path = expandHome(ref, root);
  if (!existsSync(path)) throw Error(`Approval signing key not found: ${path}`);
  return path;
}
function privateDir() {
  const dir = mkdtempSync(join(tmpdir(), "backstage-approval-"));
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Windows cannot set POSIX modes; mkdtemp is already per-user there.
  }
  return dir;
}

/**
 * Signs the payload with `ssh-keygen -Y sign`. The child keeps the controlling
 * terminal (unlike core/process run(), which starts a new session) so ssh-keygen can
 * ask for a passphrase or FIDO PIN and show the touch prompt; it is still bounded by a
 * timeout and killed on expiry.
 */
function sign(root: string, payloadText: string, s: ApprovalSettings) {
  const bin = sshKeygen(root);
  const tmp = privateDir();
  try {
    const key = signingKey(root, s, tmp);
    const message = join(tmp, "payload");
    writeFileSync(message, payloadText, { mode: 0o600 });
    const tty = !!process.stdin.isTTY;
    let result: ReturnType<typeof Bun.spawnSync>;
    try {
      result = Bun.spawnSync(
        [bin, "-Y", "sign", "-n", APPROVAL_NAMESPACE, "-f", key, message],
        {
          cwd: root,
          stdin: tty ? "inherit" : "ignore",
          stdout: "pipe",
          stderr: tty ? "inherit" : "pipe",
          timeout: SIGN_TIMEOUT_MS,
          killSignal: "SIGKILL",
          windowsHide: true,
        },
      );
    } catch (error) {
      throw Error(`ssh-keygen could not start: ${(error as Error).message}`);
    }
    if (result.exitedDueToTimeout)
      throw Error(
        `ssh-keygen did not finish signing within ${SIGN_TIMEOUT_MS / 1000} s (touch the security key when it blinks)`,
      );
    const sigPath = `${message}.sig`;
    if (result.exitCode !== 0 || !existsSync(sigPath)) {
      const detail = redact(result.stderr?.toString() ?? "")
        .trim()
        .slice(0, 800);
      throw Error(
        `ssh-keygen could not sign the approval${detail ? `: ${detail}` : " (see its output above)"}`,
      );
    }
    return readFileSync(sigPath, "utf8");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Verifies a detached signature over `payloadText` for `principal` against the allowed-signers file. */
function verifySignature(
  root: string,
  s: ApprovalSettings,
  payloadText: string,
  signature: string,
  principal: string,
): string | null {
  sshKeygen(root);
  let signers: string;
  try {
    signers = scoped(root, s.allowedSigners);
  } catch (error) {
    return `Unsafe allowed-signers path ${s.allowedSigners}: ${(error as Error).message}`;
  }
  if (!lstatSync(signers, { throwIfNoEntry: false })?.isFile())
    return `Allowed-signers file ${s.allowedSigners} does not exist; commit it with the owner's public key`;
  const tmp = privateDir();
  try {
    const sigPath = join(tmp, "approval.sig");
    writeFileSync(sigPath, signature, { mode: 0o600 });
    const r = run(
      "ssh-keygen",
      [
        "-Y",
        "verify",
        "-f",
        signers,
        "-I",
        principal,
        "-n",
        APPROVAL_NAMESPACE,
        "-s",
        sigPath,
      ],
      root,
      VERIFY_TIMEOUT_MS,
      payloadText,
    );
    if (r.status === "pass") return null;
    const detail = `${r.error} ${r.out}`.replace(/\s+/g, " ").trim();
    return `Signature does not verify for principal '${principal}' against ${s.allowedSigners}${detail ? ` (${detail.slice(0, 300)})` : ""}`;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Signs an approval payload and returns the committed file to write. The new signature
 * is verified against the allowed-signers file before anything is recorded, so a key
 * that CI would reject is caught at approval time.
 */
export function signApproval(
  root: string,
  s: ApprovalSettings,
  payload: ApprovalPayload,
) {
  sshKeygen(root);
  const principal = signingPrincipal(root, s);
  const text = canonical(payload);
  const signature = sign(root, text, s);
  const problem = verifySignature(root, s, text, signature, principal);
  if (problem)
    throw Error(
      `${problem}. Add 'namespaces="${APPROVAL_NAMESPACE}"' with your public key for ${principal} to ${s.allowedSigners}, then approve again.`,
    );
  const file: SignedApproval = {
    payload: JSON.parse(text) as ApprovalPayload,
    signature,
    principal,
  };
  return {
    path: approvalFile(s, payload.taskId),
    content: json(file),
    principal,
  };
}

function payloadProblem(p: unknown): string | null {
  if (!p || typeof p !== "object" || Array.isArray(p))
    return "payload is not an object";
  const o = p as Record<string, unknown>;
  const keys = Object.keys(o).sort();
  if (canonical(keys) !== canonical(PAYLOAD_KEYS))
    return "payload fields are not the expected set";
  if (o.version !== 1) return "unsupported payload version";
  if (typeof o.taskId !== "string" || !UUID.test(o.taskId))
    return "taskId is not a task UUID";
  if (typeof o.mode !== "string" || !SIGNED_MODES.includes(o.mode))
    return "mode is not a gated mode";
  for (const k of ["workflow", "scope", "criteria", "workspace"])
    if (typeof o[k] !== "string") return `${k} is not a string`;
  if (typeof o.reviewDigest !== "string" || !HEX64.test(o.reviewDigest))
    return "reviewDigest is not a SHA-256 digest";
  if (
    o.artifactDigest !== null &&
    (typeof o.artifactDigest !== "string" || !HEX64.test(o.artifactDigest))
  )
    return "artifactDigest is not a SHA-256 digest or null";
  if ((o.mode === "architecture") !== (o.artifactDigest === null))
    return "artifactDigest does not fit the mode";
  if (o.approvedHead !== null && typeof o.approvedHead !== "string")
    return "approvedHead is not a string or null";
  if (
    typeof o.approvedAt !== "string" ||
    Number.isNaN(Date.parse(o.approvedAt))
  )
    return "approvedAt is not a timestamp";
  return null;
}

export type ApprovalCheck =
  | { ok: true; file: string; approval: SignedApproval }
  | { ok: false; file: string; reason: string; approval?: SignedApproval };

/**
 * Reads `<directory>/<taskId>.json`, checks it is well formed, and verifies its
 * signature for the recorded principal against the allowed-signers file.
 */
export function checkApprovalFile(
  root: string,
  s: ApprovalSettings,
  taskId: string,
): ApprovalCheck {
  const file = approvalFile(s, taskId);
  let raw: string | null;
  try {
    raw = read(root, file);
  } catch (error) {
    return { ok: false, file, reason: (error as Error).message };
  }
  if (raw === null)
    return {
      ok: false,
      file,
      reason: `Signed approval ${file} is missing; the owner must approve with their signing key`,
    };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, file, reason: `${file} is not valid JSON` };
  }
  const o = parsed as Partial<SignedApproval> | null;
  if (!o || typeof o !== "object")
    return { ok: false, file, reason: `${file} is not an approval object` };
  const problem = payloadProblem(o.payload);
  if (problem) return { ok: false, file, reason: `${file}: ${problem}` };
  const approval = o as SignedApproval;
  if (approval.payload.taskId !== taskId)
    return {
      ok: false,
      file,
      approval,
      reason: `${file} was signed for task ${approval.payload.taskId}, not ${taskId}`,
    };
  if (
    typeof approval.principal !== "string" ||
    !PRINCIPAL.test(approval.principal)
  )
    return { ok: false, file, reason: `${file}: principal is malformed` };
  if (
    typeof approval.signature !== "string" ||
    approval.signature.length > 16_000 ||
    !ARMOR.test(approval.signature)
  )
    return {
      ok: false,
      file,
      reason: `${file}: signature is not an armored SSH signature`,
    };
  const bad = verifySignature(
    root,
    s,
    canonical(approval.payload),
    approval.signature,
    approval.principal,
  );
  return bad
    ? { ok: false, file, approval, reason: bad }
    : { ok: true, file, approval };
}
