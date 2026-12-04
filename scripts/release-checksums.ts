import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { kit } from "../src/core/io";
import { executable, run } from "../src/core/process";

const distDir = join(kit, "dist");
if (!existsSync(distDir)) {
  throw Error(
    "dist/ does not exist. Run `bun run build` or `bun run build:binary` first.",
  );
}

const files = readdirSync(distDir)
  .filter(
    (name) =>
      name !== "SHA256SUMS" && !name.endsWith(".sig") && !name.endsWith(".pem"),
  )
  .filter((name) => {
    try {
      return statSync(join(distDir, name)).isFile();
    } catch {
      return false;
    }
  })
  .sort();

if (files.length === 0) {
  throw Error("No build artifacts found in dist/.");
}

const lines: string[] = [];
for (const name of files) {
  const bytes = readFileSync(join(distDir, name));
  const sha = createHash("sha256").update(bytes).digest("hex");
  lines.push(`${sha}  ${name}`);
}

const sumsPath = join(distDir, "SHA256SUMS");
writeFileSync(sumsPath, `${lines.join("\n")}\n`, "utf8");

let signed = false;
if (process.argv.includes("--cosign")) {
  if (!executable("cosign", kit)) {
    throw Error("cosign binary not found on PATH");
  }
  const r = run(
    "cosign",
    [
      "sign-blob",
      "--yes",
      "--output-signature",
      `${sumsPath}.sig`,
      "--output-certificate",
      `${sumsPath}.pem`,
      sumsPath,
    ],
    kit,
    60_000,
  );
  if (r.status !== "pass") {
    throw Error(`cosign signing failed: ${r.error || r.out}`);
  }
  signed = true;
}

console.log(
  JSON.stringify(
    {
      checksums: "dist/SHA256SUMS",
      artifacts: files,
      signed,
    },
    null,
    2,
  ),
);
