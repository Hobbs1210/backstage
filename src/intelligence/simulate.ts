import { type Config, settings } from "../core/config";
import { source } from "../core/files";
import { digest } from "../core/io";
import { checkArchitecture } from "../quality/architecture";
import { withStoreReadOnly } from "../storage/db";
import { extractFile } from "./extract";
import { resolveStoreRoot } from "./graph";

export interface ShadowEdit {
  /** Project-relative file path. */
  path: string;
  /** Full proposed file content (used if `replace` is omitted). */
  content?: string;
  /** Targeted string replacements applied in memory to the current file content. */
  replace?: { oldText: string; newText: string }[];
  /** Mark file as deleted in the shadow overlay. */
  delete?: boolean;
}

export interface BrokenCaller {
  symbol: string;
  removedFrom: string;
  callerFile: string;
  callerSymbol: string;
  line: number;
  tier: string;
}

export interface SignatureChange {
  symbol: string;
  filePath: string;
  before: string;
  after: string;
  directCallers: number;
}

export interface ContractBreak {
  kind: string;
  canonicalId: string;
  removedFrom: string;
  affectedConsumers: { filePath: string; line: number }[];
}

export interface SimulationResult {
  overlayId: string;
  approvalDigest: string;
  status: "safe" | "warn" | "breaking";
  riskScore: number;
  filesSimulated: string[];
  addedSymbols: { name: string; filePath: string; kind: string }[];
  removedSymbols: {
    name: string;
    filePath: string;
    kind: string;
    wasExported: boolean;
  }[];
  signatureChanges: SignatureChange[];
  brokenCallers: BrokenCaller[];
  brokenImplements: {
    baseSymbol: string;
    implementorFile: string;
    implementorId: string;
    line: number;
  }[];
  contractBreaks: ContractBreak[];
  boundaryViolations: {
    rule: string;
    from: string;
    to: string;
    line: number;
  }[];
  newTaintSinks: number;
  newUnsafeCalls: number;
}

export interface OverlayComparison {
  candidates: {
    label: string;
    overlayId: string;
    status: SimulationResult["status"];
    riskScore: number;
    brokenCallers: number;
    contractBreaks: number;
    boundaryViolations: number;
    approvalDigest: string;
  }[];
  recommended: string;
  reason: string;
}

function materializeEdit(root: string, edit: ShadowEdit): string | null {
  if (edit.delete) return null;
  if (typeof edit.content === "string") return edit.content;
  const base = source(root, edit.path) ?? "";
  let next = base;
  for (const r of edit.replace ?? []) {
    if (!next.includes(r.oldText)) {
      throw Error(
        `Shadow edit target not found in ${edit.path}: "${r.oldText.slice(0, 60)}"`,
      );
    }
    next = next.replace(r.oldText, r.newText);
  }
  return next;
}

function computeApprovalDigest(
  materialized: Map<string, string | null>,
): string {
  const canonical = [...materialized.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([p, c]) => `${p}\0${c === null ? "__DELETED__" : digest(c)}`)
    .join("\n");
  return digest(canonical);
}

/**
 * Simulates proposed edits strictly in memory against the persisted code graph.
 * Never modifies files on disk or mutates `.backstage/store.sqlite`.
 * Returns broken callers, signature changes, broken `implements`/`extends`,
 * contract breaks, architecture rule violations, and an approval digest.
 */
export function simulateEdits(
  root: string,
  edits: ShadowEdit[],
  cfg?: Config,
): SimulationResult {
  const config = cfg ?? settings(root);
  const materialized = new Map<string, string | null>();
  for (const e of edits) {
    const rel = e.path.replace(/\\/g, "/").replace(/^\.\//, "");
    materialized.set(rel, materializeEdit(root, { ...e, path: rel }));
  }

  const approvalDigest = computeApprovalDigest(materialized);
  const overlayId = `ov_${approvalDigest.slice(0, 12)}`;
  const filesSimulated = [...materialized.keys()].sort();

  const addedSymbols: SimulationResult["addedSymbols"] = [];
  const removedSymbols: SimulationResult["removedSymbols"] = [];
  const signatureChanges: SignatureChange[] = [];
  const brokenCallers: BrokenCaller[] = [];
  const brokenImplements: SimulationResult["brokenImplements"] = [];
  const contractBreaks: ContractBreak[] = [];
  let newTaintSinks = 0;
  let newUnsafeCalls = 0;

  // Extract proposed state for each edited file
  const nextByFile = new Map<string, ReturnType<typeof extractFile> | null>();
  for (const [rel, content] of materialized) {
    if (content === null) {
      nextByFile.set(rel, null);
    } else {
      const ext = extractFile(rel, content, config.artifacts?.paths ?? []);
      nextByFile.set(rel, ext);
      newTaintSinks += ext.dataflow.filter(
        (d) => d.kind === "taint_sink",
      ).length;
      newUnsafeCalls += ext.dataflow.filter(
        (d) => d.kind === "unsafe_call",
      ).length;
    }
  }

  const { storeRoot } = resolveStoreRoot(root);
  withStoreReadOnly(storeRoot, (db) => {
    const symsByFile = db.query(
      "SELECT id, name, kind, signature, is_exported FROM symbols WHERE file_path = ?",
    );
    const callersOfSym = db.query(
      "SELECT src_id, src_file, line, tier, kind FROM edges WHERE dst_id = ?",
    );
    const contractsByFile = db.query(
      "SELECT kind, canonical_id, role FROM contracts WHERE file_path = ? AND role IN ('provider','definition')",
    );
    const consumersOfContract = db.query(
      "SELECT file_path, line FROM contracts WHERE kind = ? AND canonical_id = ? AND role = 'consumer'",
    );

    for (const [rel, nextExt] of nextByFile) {
      const oldSyms = symsByFile.all(rel) as {
        id: string;
        name: string;
        kind: string;
        signature: string;
        is_exported: number;
      }[];
      const nextSymMap = new Map(
        (nextExt?.symbols ?? []).map((s) => [s.name, s]),
      );
      const oldSymNames = new Set(oldSyms.map((s) => s.name));

      for (const ns of nextExt?.symbols ?? []) {
        if (!oldSymNames.has(ns.name)) {
          addedSymbols.push({ name: ns.name, filePath: rel, kind: ns.kind });
        }
      }

      for (const os of oldSyms) {
        const updated = nextSymMap.get(os.name);
        const incoming = callersOfSym.all(os.id) as {
          src_id: string;
          src_file: string;
          line: number;
          tier: string;
          kind: string;
        }[];
        const externalCallers = incoming.filter(
          (c) => !materialized.has(c.src_file),
        );

        if (!updated) {
          removedSymbols.push({
            name: os.name,
            filePath: rel,
            kind: os.kind,
            wasExported: os.is_exported === 1,
          });
          for (const c of externalCallers) {
            if (c.kind === "implements" || c.kind === "extends") {
              brokenImplements.push({
                baseSymbol: os.name,
                implementorFile: c.src_file,
                implementorId: c.src_id,
                line: c.line,
              });
            } else {
              brokenCallers.push({
                symbol: os.name,
                removedFrom: rel,
                callerFile: c.src_file,
                callerSymbol: c.src_id,
                line: c.line,
                tier: c.tier,
              });
            }
          }
        } else if (
          os.is_exported === 1 &&
          os.signature.replace(/\s+/g, " ") !==
            updated.signature.replace(/\s+/g, " ")
        ) {
          signatureChanges.push({
            symbol: os.name,
            filePath: rel,
            before: os.signature,
            after: updated.signature,
            directCallers: externalCallers.length,
          });
        }
      }

      // Check contract providers/definitions removed by this edit
      const oldContracts = contractsByFile.all(rel) as {
        kind: string;
        canonical_id: string;
        role: string;
      }[];
      const nextContractKeys = new Set(
        (nextExt?.contracts ?? [])
          .filter((c) => c.role === "provider" || c.role === "definition")
          .map((c) => `${c.kind}::${c.canonicalId}`),
      );
      for (const oc of oldContracts) {
        if (!nextContractKeys.has(`${oc.kind}::${oc.canonical_id}`)) {
          const consumers = consumersOfContract.all(
            oc.kind,
            oc.canonical_id,
          ) as { file_path: string; line: number }[];
          const affected = consumers
            .filter((c) => !materialized.has(c.file_path))
            .map((c) => ({ filePath: c.file_path, line: c.line }));
          if (affected.length > 0) {
            contractBreaks.push({
              kind: oc.kind,
              canonicalId: oc.canonical_id,
              removedFrom: rel,
              affectedConsumers: affected,
            });
          }
        }
      }
    }
  });

  // Check configured architecture layer deny rules against proposed imports
  const boundaryViolations: SimulationResult["boundaryViolations"] = [];
  const arch = config.architecture;
  if (arch?.layers && arch.layers.length > 0) {
    const existing = checkArchitecture(root, config);
    const existingKeys = new Set(
      existing.violations.map((v) => `${v.rule}:${v.file}:${v.target ?? ""}`),
    );
    const matchLayer = (filePath: string, patterns: string[]) =>
      patterns.some((p) => {
        if (p.includes("*")) {
          const re = new RegExp(
            `^${p
              .replace(/[.+^${}()|[\]\\]/g, "\\$&")
              .replace(/\*\*/g, "__GS__")
              .replace(/\*/g, "[^/]*")
              .replace(/__GS__/g, ".*")}$`,
          );
          return re.test(filePath);
        }
        const norm = p.replace(/\/+$/, "");
        return filePath === norm || filePath.startsWith(`${norm}/`);
      });

    for (const [rel, ext] of nextByFile) {
      if (!ext) continue;
      const srcLayer = arch.layers.find((l) => matchLayer(rel, l.paths));
      if (!srcLayer) continue;
      for (const imp of ext.imports) {
        const dstLayer = arch.layers.find((l) =>
          matchLayer(imp.target.replace(/^\.\//, ""), l.paths),
        );
        if (!dstLayer || dstLayer.name === srcLayer.name) continue;
        const denied =
          (srcLayer.deny?.includes(dstLayer.name) ?? false) ||
          (srcLayer.allow !== undefined &&
            !srcLayer.allow.includes(dstLayer.name));
        if (denied) {
          const key = `layer-deny:${rel}:${imp.target}`;
          if (!existingKeys.has(key)) {
            boundaryViolations.push({
              rule: `${srcLayer.name} -> ${dstLayer.name}`,
              from: rel,
              to: imp.target,
              line: imp.line,
            });
          }
        }
      }
    }
  }

  const riskScore = Math.min(
    100,
    brokenCallers.length * 22 +
      brokenImplements.length * 25 +
      contractBreaks.length * 25 +
      boundaryViolations.length * 18 +
      signatureChanges.filter((s) => s.directCallers > 0).length * 10 +
      newUnsafeCalls * 12,
  );

  const status: SimulationResult["status"] =
    brokenCallers.length > 0 ||
    brokenImplements.length > 0 ||
    contractBreaks.length > 0 ||
    boundaryViolations.length > 0
      ? "breaking"
      : riskScore >= 15 || signatureChanges.length > 0
        ? "warn"
        : "safe";

  return {
    overlayId,
    approvalDigest,
    status,
    riskScore,
    filesSimulated,
    addedSymbols,
    removedSymbols,
    signatureChanges,
    brokenCallers,
    brokenImplements,
    contractBreaks,
    boundaryViolations,
    newTaintSinks,
    newUnsafeCalls,
  };
}

/**
 * Compares multiple candidate refactor/edit overlays side-by-side in memory
 * and recommends the lowest-risk option without touching disk.
 */
export function compareOverlays(
  root: string,
  branches: { label: string; edits: ShadowEdit[] }[],
  cfg?: Config,
): OverlayComparison {
  if (branches.length === 0) {
    throw Error("Provide at least one candidate overlay branch to compare.");
  }
  const results = branches.map((b) => ({
    label: b.label,
    sim: simulateEdits(root, b.edits, cfg),
  }));
  const ranked = [...results].sort(
    (a, b) =>
      a.sim.riskScore - b.sim.riskScore ||
      a.sim.brokenCallers.length - b.sim.brokenCallers.length ||
      a.sim.contractBreaks.length - b.sim.contractBreaks.length,
  );
  const winner = ranked[0];
  return {
    candidates: results.map((r) => ({
      label: r.label,
      overlayId: r.sim.overlayId,
      status: r.sim.status,
      riskScore: r.sim.riskScore,
      brokenCallers: r.sim.brokenCallers.length,
      contractBreaks: r.sim.contractBreaks.length,
      boundaryViolations: r.sim.boundaryViolations.length,
      approvalDigest: r.sim.approvalDigest,
    })),
    recommended: winner?.label ?? branches[0]?.label ?? "",
    reason: winner
      ? `Lowest risk score (${winner.sim.riskScore}/100, status=${winner.sim.status}, brokenCallers=${winner.sim.brokenCallers.length}, contractBreaks=${winner.sim.contractBreaks.length}).`
      : "No candidate evaluated.",
  };
}
