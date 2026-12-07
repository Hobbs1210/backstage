import { existsSync, realpathSync } from "node:fs";
import { atomic, digest, kit, locked, read, scoped, VERSION } from "../core/io";
import { run } from "../core/process";

const workflowPath = ".github/workflows/backstage-verify.yml";
const PLACEHOLDER = "REPLACE_WITH_BACKSTAGE_COMMIT_SHA";
const SHA = /^[0-9a-f]{40}$/;

/**
 * The Backstage commit CI should run. Uses an explicit `--ref` when given, else the
 * commit of this Backstage checkout when it is a Git work tree. Branches and tags are
 * mutable, so only a full 40-hex commit SHA is accepted.
 */
export function resolveBackstageRef(ref?: string | null): string | null {
  if (ref === null) return null;
  if (ref !== undefined) {
    const clean = ref.trim().toLowerCase();
    if (!SHA.test(clean))
      throw Error(
        "Supply --ref as a full 40-character Backstage commit SHA (branches and tags are mutable)",
      );
    return clean;
  }
  // The kit must be the top of its own work tree: an install inside node_modules of
  // another repository would otherwise report that repository's commit.
  const top = run(
    "git",
    ["rev-parse", "--show-toplevel"],
    kit,
    5000,
  ).out.trim();
  try {
    if (!top || realpathSync(top) !== realpathSync(kit)) return null;
  } catch {
    return null;
  }
  const head = run("git", ["rev-parse", "--verify", "-q", "HEAD"], kit, 5000);
  const sha = head.out.trim();
  return head.status === "pass" && SHA.test(sha) ? sha : null;
}

const verifyApprovalsStep = `      - name: Verify signed human approvals
        run: bun x "github:Hobbs1210/backstage#$BACKSTAGE_REF" workflows verify-approvals --json
`;

const readmeStep = `      - name: Check README accuracy
        run: bun x "github:Hobbs1210/backstage#$BACKSTAGE_REF" readme scan --json
`;

function workflowContent(
  ref: string | null,
  verifyApprovals = false,
  readmeGate = false,
) {
  const pinned = ref ?? PLACEHOLDER;
  return `name: Backstage verification
on:
  pull_request:
  push:
    branches: [main, master]
permissions:
  contents: read
env:
  # Backstage ${VERSION} pinned to an immutable commit.${ref ? "" : " PLACEHOLDER: replace with a full commit SHA; the verify step fails until you do."}
  BACKSTAGE_REF: ${pinned}
jobs:
  backstage:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803
        with:
          persist-credentials: false
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6
        with:
          bun-version: 1.3.14
      - name: Require a pinned Backstage commit
        run: |
          case "$BACKSTAGE_REF" in
            *[!0-9a-f]*|"") echo "BACKSTAGE_REF must be a 40-character commit SHA" >&2; exit 1 ;;
          esac
          [ "\${#BACKSTAGE_REF}" -eq 40 ] || { echo "BACKSTAGE_REF must be a 40-character commit SHA" >&2; exit 1; }
      - name: Validate Backstage configuration and managed files
        run: bun x "github:Hobbs1210/backstage#$BACKSTAGE_REF" validate --json
      - name: Validate Markdown links and anchors
        run: bun x "github:Hobbs1210/backstage#$BACKSTAGE_REF" docs validate --json
      - name: Inspect project quality plan
        run: bun x "github:Hobbs1210/backstage#$BACKSTAGE_REF" quality plan --json
${readmeGate ? readmeStep : ""}${verifyApprovals ? verifyApprovalsStep : ""}`;
}

export function ciInit(
  root: string,
  apply: boolean,
  options: {
    ref?: string | null;
    verifyApprovals?: boolean;
    /** Add a README scan step (set when readme.gate is enabled). */
    readmeGate?: boolean;
  } = {},
) {
  const ref = resolveBackstageRef(options.ref);
  // With signed approvals on, CI (which the agent cannot change without review)
  // verifies every committed approval against the committed allowed-signers file.
  const content = workflowContent(
    ref,
    options.verifyApprovals,
    options.readmeGate,
  );
  const existing = existsSync(scoped(root, workflowPath))
    ? read(root, workflowPath)
    : null;
  if (existing !== null && existing !== content)
    throw Error(
      `Existing ${workflowPath} differs from the generated template. Reconcile manually.`,
    );
  const changed = existing !== content;
  if (apply && changed)
    locked(root, () => {
      if (read(root, workflowPath) !== existing)
        throw Error(`${workflowPath} changed concurrently. Retry.`);
      atomic(root, workflowPath, content);
    });
  return {
    path: workflowPath,
    action: existing === null ? "create" : "noop",
    changed,
    applied: apply && changed,
    backstageRef: ref ?? PLACEHOLDER,
    pinned: ref !== null,
    ...(ref
      ? {}
      : {
          warning:
            "No Backstage commit SHA could be resolved; the workflow contains a placeholder that fails until you set BACKSTAGE_REF (or rerun with --ref SHA).",
        }),
    digest: digest(content),
  };
}
