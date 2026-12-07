import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settings } from "../src/core/config";
import { extractFile } from "../src/intelligence/extract";
import {
  readIndexSummary,
  rebuildIndex,
  traceSymbol,
} from "../src/intelligence/graph";
import { hybridSearch } from "../src/intelligence/hybrid";
import {
  buildChunkedPreview,
  computeHitsScores,
  expandConceptTags,
  listSearchFeedback,
  recordSearchFeedback,
} from "../src/intelligence/semantic";
import { extractFileSafely } from "../src/intelligence/worker";
import { openStore } from "../src/storage/db";

const dirs: string[] = [];

function makeRepo(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "backstage-extract-")));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  return dir;
}

afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("Extraction Parity, Concept Semantic Fusion, HITS & Merkle Root", () => {
  test("concept clusters expand domain synonyms and chunked previews cover head/mid/tail", () => {
    const tags = expandConceptTags(["jwt", "oauth", "signin", "bearer"]);
    expect(tags).toContain("auth");
    const longBody = Array.from(
      { length: 60 },
      (_, i) => `const line${i} = ${i};`,
    );
    const preview = buildChunkedPreview(longBody, 600);
    expect(preview).toContain("line0");
    expect(preview).toContain("line30");
    expect(preview).toContain("line59");
    expect(preview.length).toBeLessThanOrEqual(600);
  });

  test("HITS solver ranks central authorities above leaf callers", () => {
    const scores = computeHitsScores([
      { src: "hubA", dst: "coreAuth" },
      { src: "hubB", dst: "coreAuth" },
      { src: "hubC", dst: "coreAuth" },
      { src: "hubA", dst: "helperX" },
    ]);
    expect(scores.get("coreAuth")?.authority ?? 0).toBeGreaterThan(
      scores.get("helperX")?.authority ?? 0,
    );
    expect(scores.get("hubA")?.hub ?? 0).toBeGreaterThan(
      scores.get("coreAuth")?.hub ?? 0,
    );
  });

  test("skips minified bundles and extracts Jupyter .ipynb code cells", () => {
    const minified = `function a(b,c){return b+c}${"x".repeat(4000)}`;
    const minRes = extractFile("dist/vendor.min.js", minified);
    expect(minRes.symbols).toHaveLength(0);
    expect(minRes.edges).toHaveLength(0);

    const nb = JSON.stringify({
      cells: [
        { cell_type: "markdown", source: ["# Notebook"] },
        {
          cell_type: "code",
          source: ["def train_model(rows):\n", "    return len(rows)\n"],
        },
      ],
    });
    const nbRes = extractFile("notebooks/model.ipynb", nb);
    expect(nbRes.language).toBe("python");
    expect(nbRes.symbols.some((s) => s.name === "train_model")).toBe(true);
  });

  test("extracts barrel re-exports, implements/extends, router-folded contracts, and CPG-lite dataflow", () => {
    const root = makeRepo({
      "src/impl.ts": [
        "export interface PaymentGateway {",
        "  charge(amount: number): Promise<boolean>;",
        "}",
        "export class StripeGateway implements PaymentGateway {",
        "  async charge(amount: number): Promise<boolean> {",
        "    const normalized = Number(amount);",
        "    return normalized > 0;",
        "  }",
        "}",
        "export function executeCharge(req: any) {",
        "  const amt = req.body.amount;",
        "  return amt;",
        "}",
      ].join("\n"),
      "src/index.ts": `export { executeCharge as runPayment, StripeGateway } from "./impl";\n`,
      "src/api.ts": [
        `import { runPayment } from "./index";`,
        `const api = express.Router({ prefix: "/api/v1" });`,
        `export function handlePayment(req: any, res: any) {`,
        `  const r = runPayment(req);`,
        `  return res.json(r);`,
        `}`,
        `api.post("/payments/:id", handlePayment);`,
        `const flag = isFeatureEnabled("instant_payouts");`,
        `const key = process.env.STRIPE_API_KEY;`,
      ].join("\n"),
    });

    const cfg = settings(root);
    const stats = rebuildIndex(root, cfg, { full: true });
    expect(stats.merkleRoot).toMatch(/^[a-f0-9]{64}$/);

    // Same tree produces identical deterministic Merkle root
    const stats2 = rebuildIndex(root, cfg, { full: true });
    expect(stats2.merkleRoot).toBe(stats.merkleRoot);

    // Barrel re-export resolves caller in api.ts -> executeCharge in impl.ts
    const traced = traceSymbol(root, "executeCharge");
    expect(traced.definitions[0]?.filePath).toBe("src/impl.ts");
    const allCallers = [
      ...traced.callers.lsp,
      ...traced.callers.ast,
      ...traced.callers.heuristic,
    ];
    expect(allCallers.some((c) => c.filePath === "src/api.ts")).toBe(true);

    // Verify implements edges, symbol_scores, dataflow_edges, and contracts are stored
    const db = openStore(root);
    try {
      const implEdges = db
        .query("SELECT * FROM edges WHERE kind = 'implements'")
        .all() as { dst_name: string }[];
      expect(implEdges.some((e) => e.dst_name === "PaymentGateway")).toBe(true);

      const scores = db
        .query("SELECT COUNT(*) AS c FROM symbol_scores")
        .get() as { c: number };
      expect(scores.c).toBeGreaterThan(0);

      const flows = db
        .query("SELECT COUNT(*) AS c FROM dataflow_edges")
        .get() as { c: number };
      expect(flows.c).toBeGreaterThan(0);

      const contracts = db
        .query("SELECT kind, canonical_id FROM contracts")
        .all() as { kind: string; canonical_id: string }[];
      expect(
        contracts.some(
          (c) =>
            c.kind === "http-route" &&
            c.canonical_id.includes("/api/v1/payments/:id"),
        ),
      ).toBe(true);
      expect(contracts.some((c) => c.kind === "feature-flag")).toBe(true);
      expect(contracts.some((c) => c.kind === "env-var")).toBe(true);
    } finally {
      db.close();
    }

    // Persistent feedback boosts ranking and survives full rebuild
    const targetId = traced.definitions[0]?.id ?? "";
    expect(targetId).toBeTruthy();
    recordSearchFeedback(root, {
      query: "payment settlement",
      target: targetId,
      vote: "helpful",
      note: "primary handler",
    });
    expect(listSearchFeedback(root, "payment settlement").length).toBe(1);

    rebuildIndex(root, cfg, { full: true });
    expect(listSearchFeedback(root).length).toBe(1);
    const searchRes = hybridSearch(root, "payment settlement", { exclude: [] });
    expect(searchRes.hits.length).toBeGreaterThan(0);
    expect(readIndexSummary(root).merkleRoot).toMatch(/^[a-f0-9]{64}$/);
  });

  test("extractFileSafely guards oversized blobs cleanly without crashing", () => {
    const huge = "a".repeat(3 * 1024 * 1024);
    const res = extractFileSafely("src/huge.ts", huge);
    expect(res.skippedReason).toContain("exceeds");
    expect(res.extraction).toBeNull();
  });
});
