import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  digest,
  gitArgs,
  gitEnv,
  json,
  kit,
  locked,
  read,
  scoped,
} from "../core/io";
import { executable, run } from "../core/process";
import { bins, entry, npmTools } from "./catalog";

function recipe(id: string) {
  if (!npmTools.includes(id))
    throw Error(
      "No managed npm recipe for " +
        id +
        ". Inspect the registry for the pinned upstream route.",
    );
  const dir = join(kit, "registry/packages", id),
    lock = readFileSync(join(dir, "npm-shrinkwrap.json"), "utf8");
  return { dir, lock, key: digest(lock), id };
}
export function toolPath(root: string, id: string) {
  const external = bins[id] && executable(bins[id], root);
  if (!npmTools.includes(id)) return external || null;
  const r = recipe(id);
  const base = scoped(root, `.backstage/tools/${id}/${r.key}`);
  const pkg = JSON.parse(readFileSync(join(r.dir, "package.json"), "utf8"));
  const name = Object.keys(pkg.dependencies)[0];
  const manifest = join(base, "node_modules", name, "package.json");
  if (!existsSync(manifest)) return external || null;
  const p = JSON.parse(readFileSync(manifest, "utf8")),
    bin = typeof p.bin === "string" ? p.bin : p.bin?.[bins[id]];
  return p.version === pkg.dependencies[name] && bin
    ? join(dirname(manifest), bin)
    : null;
}
export function installTool(
  root: string,
  id: string,
  apply: boolean,
  approve?: string,
) {
  const r = recipe(id),
    existing = toolPath(root, id);
  const token = digest(json([root, id, r.key]));
  const plan = {
    id,
    action: existing ? "reuse" : "install",
    lock: r.key,
    network: "locked npm registry tarballs",
    lifecycleScripts: false,
    approval: token,
  };
  if (existing && existing === executable(bins[id], root)) {
    const pkg = JSON.parse(readFileSync(join(r.dir, "package.json"), "utf8"));
    const pinned = Object.values(pkg.dependencies)[0];
    const version = run(bins[id], ["--version"], root, 3000);
    if (
      version.status !== "pass" ||
      !version.out.split(/[^0-9.]+/).includes(String(pinned))
    )
      return {
        ...plan,
        status: "fail" as const,
        action: "conflict",
        reason:
          "External executable version differs from the locked package or could not be verified",
      };
  }
  if (!apply || existing) return plan;
  if (approve !== token)
    throw Error(`Review the install plan and supply --approve ${token}`);
  return locked(root, () => {
    const parent = scoped(root, `.backstage/tools/${id}`);
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    const tmp = mkdtempSync(join(parent, "stage-"));
    try {
      for (const f of ["package.json", "npm-shrinkwrap.json"])
        copyFileSync(join(r.dir, f), join(tmp, f));
      const result = run(
        "npm",
        [
          "ci",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          "--cache",
          scoped(root, ".backstage/npm-cache"),
          "--registry=https://registry.npmjs.org",
        ],
        tmp,
        180000,
      );
      if (result.status !== "pass")
        throw Error(
          "npm ci failed. Verify npm, cache permissions and registry access. Exit " +
            result.code,
        );
      renameSync(tmp, join(parent, r.key));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    if (!toolPath(root, id))
      throw Error("Installation did not provide the expected executable.");
    return { ...plan, installed: true };
  });
}
export type Bundle = {
  id: string;
  name: string;
  revision: string;
  files: Record<string, string>;
  /** Bundle paths recorded upstream as executable (Git mode 100755). */
  executable?: string[];
};
export function bundlePlan(
  root: string,
  id: string,
  name: string,
  checkout: string,
) {
  const s = entry(id);
  if (s.installation)
    throw Error(
      `Install the complete upstream bundle using ${s.installation.guide}.`,
    );
  const def = s.skills.find((item) => item.name === name);
  const policy = s.bundlePolicy;
  if (policy && !policy.allowStage)
    throw Error(
      policy.reason ??
        "This skill requires manual license, plugin, or isolation review.",
    );
  const unlicensedAllowed =
    policy?.allowUnlicensedSkills?.includes(name) ?? false;
  if (
    !def ||
    !s.revision ||
    (!s.license && !unlicensedAllowed) ||
    s.license === "NOASSERTION"
  )
    throw Error(
      "This skill requires manual license, plugin, or isolation review.",
    );
  if (!/^[a-z0-9-]+$/.test(name)) throw Error("Unsupported host skill name");
  const head = run(
    "git",
    [...gitArgs, "--no-replace-objects", "rev-parse", "HEAD"],
    checkout,
    15000,
    undefined,
    gitEnv,
  );
  if (head.out.trim() !== s.revision)
    throw Error(`Checkout must match registry revision ${s.revision}`);
  const prefix = def.path.slice(0, -"SKILL.md".length);
  const listing = run(
    "git",
    [
      ...gitArgs,
      "--no-replace-objects",
      "ls-tree",
      "-rz",
      s.revision,
      "--",
      prefix || ".",
    ],
    checkout,
    15000,
    undefined,
    gitEnv,
  );
  if (listing.status !== "pass") throw Error("Cannot read pinned Git tree");
  const files: Record<string, string> = {};
  const executableFiles: string[] = [];
  let bytes = 0;
  for (const line of listing.out.split("\0").filter(Boolean)) {
    const m = line.match(/^(\d+) blob ([a-f0-9]+)\t(.+)$/);
    if (!m || !m[3].startsWith(prefix)) throw Error("Unsupported Git entry");
    const path = m[3].slice(prefix.length);
    if (
      !prefix &&
      !/^(SKILL\.md|README\.md|LICENSE(?:\.md)?|references\/|scripts\/|assets\/)/.test(
        path,
      )
    )
      continue;
    if (
      !/^100(644|755)$/.test(m[1]) ||
      !/^[-\w][\w./ -]*$/.test(path) ||
      path.split("/").some((p) => p.startsWith("."))
    )
      throw Error("Unsupported bundle path");
    const file = run(
      "git",
      [...gitArgs, "--no-replace-objects", "cat-file", "blob", m[2]],
      checkout,
      15000,
      undefined,
      gitEnv,
    );
    if (
      file.status !== "pass" ||
      file.out.includes("\0") ||
      file.out.includes("\uFFFD")
    )
      throw Error(`Binary or unreadable bundle file: ${path}`);
    bytes += Buffer.byteLength(file.out);
    if (bytes > 2_000_000) throw Error("Bundle size exceeds 2 MB");
    files[path] = file.out;
    if (m[1] === "100755") executableFiles.push(path);
  }
  if (!files["SKILL.md"]) throw Error("Missing skill manifest");
  const license = s.licenseFiles.find((p) => !p.includes("/"));
  if (license && !files[license]) {
    const l = run(
      "git",
      [...gitArgs, "--no-replace-objects", "show", `${s.revision}:${license}`],
      checkout,
      15000,
      undefined,
      gitEnv,
    );
    if (l.status !== "pass") throw Error("Cannot read license");
    files["UPSTREAM-LICENSE.txt"] = l.out;
  }
  const b: Bundle = {
    id,
    name,
    revision: s.revision,
    files,
    ...(executableFiles.length ? { executable: executableFiles.sort() } : {}),
  };
  return { bundle: b, approval: digest(json([root, b])) };
}
export function bundles(root: string): Bundle[] {
  return JSON.parse(read(root, ".backstage/bundles.json") ?? "[]");
}
