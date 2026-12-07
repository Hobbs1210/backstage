import type { ArchitectureConfig, Config } from "../core/config";
import { files, source } from "../core/files";
import { extractFile } from "../intelligence/extract";
import { indexFreshness, resolveStoreRoot } from "../intelligence/graph";
import { withStoreReadOnly } from "../storage/db";

export interface ArchitectureViolation {
  rule: "layer-deny" | "layer-allow" | "max-fan-out" | "deny-callers-outside";
  file: string;
  target?: string;
  line?: number;
  detail: string;
}

export interface ArchitectureCheckResult {
  status: "pass" | "fail" | "skipped";
  rulesEvaluated: number;
  violations: ArchitectureViolation[];
  /** Where dependency edges came from: a fresh SQLite index or working-tree source. */
  edgeSource?: "index" | "source";
  /** Why the index was not used (missing, stale, or another worktree's store). */
  indexNote?: string;
}

/**
 * Uses the store's own freshness check (read-only): edges come from SQLite only when
 * no eligible file was added, changed, or removed since the last build.
 */
function edgeIndexState(
  root: string,
  cfg: Config,
): { fresh: true } | { fresh: false; reason: string } {
  const status = indexFreshness(root, cfg);
  if (status === "fresh") return { fresh: true };
  return {
    fresh: false,
    reason:
      status === "missing"
        ? "index is missing; parsed working-tree source"
        : "index is stale (files changed since it was built); parsed working-tree source. Run backstage index refresh --apply to use the index.",
  };
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "__GLOBSTAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/__GLOBSTAR__/g, ".*");
  return new RegExp(`^${escaped}$`);
}

function matchesAny(path: string, patterns: string[]): boolean {
  return patterns.some((p) => {
    if (p.includes("*")) return globToRegex(p).test(path);
    const norm = p.replace(/\/+$/, "");
    return path === norm || path.startsWith(`${norm}/`);
  });
}

interface DependencyEdge {
  srcFile: string;
  dstFile: string;
  line: number;
}

function loadEdges(
  root: string,
  cfg: Config,
): { edges: DependencyEdge[]; source: "index" | "source"; note?: string } {
  const { storeRoot } = resolveStoreRoot(root);
  const freshness = edgeIndexState(root, cfg);
  const fromDb = !freshness.fresh
    ? null
    : withStoreReadOnly(storeRoot, (db) => {
        const rows = db
          .query(
            "SELECT DISTINCT src_file, dst_file, line FROM edges WHERE dst_file IS NOT NULL AND src_file != dst_file",
          )
          .all() as { src_file: string; dst_file: string; line: number }[];
        return rows.map((r) => ({
          srcFile: r.src_file,
          dstFile: r.dst_file,
          line: r.line,
        }));
      });
  if (fromDb && fromDb.length > 0) return { edges: fromDb, source: "index" };
  const note = freshness.fresh ? undefined : freshness.reason;

  // Fallback directly on working-tree imports when SQLite index has not been built yet
  const allFiles = files(root, cfg.exclude);
  const fileSet = new Set(allFiles);
  const edges: DependencyEdge[] = [];
  for (const rel of allFiles) {
    const text = source(root, rel);
    if (!text) continue;
    const ext = extractFile(rel, text);
    for (const imp of ext.imports) {
      if (!imp.target.startsWith(".")) continue;
      const baseParts = rel.split("/").slice(0, -1);
      for (const seg of imp.target.split("/")) {
        if (seg === "." || seg === "") continue;
        if (seg === "..") baseParts.pop();
        else baseParts.push(seg);
      }
      const base = baseParts.join("/");
      const match = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.py`,
        `${base}/index.ts`,
        `${base}/index.js`,
      ].find((c) => fileSet.has(c));
      if (match && match !== rel) {
        edges.push({ srcFile: rel, dstFile: match, line: imp.line });
      }
    }
  }
  return { edges, source: "source", ...(note ? { note } : {}) };
}

export function checkArchitecture(
  root: string,
  cfg: Config,
  archOverride?: ArchitectureConfig,
): ArchitectureCheckResult {
  const arch = archOverride ?? cfg.architecture;
  if (
    !arch ||
    (!arch.layers?.length &&
      !arch.maxFanOut &&
      !arch.denyCallersOutside?.length)
  ) {
    return { status: "skipped", rulesEvaluated: 0, violations: [] };
  }

  const loaded = loadEdges(root, cfg);
  const edges = loaded.edges;
  const violations: ArchitectureViolation[] = [];
  const layers = arch.layers ?? [];
  let rulesEvaluated = 0;

  const layerFor = (path: string) =>
    layers.find((l) => matchesAny(path, l.paths)) ?? null;

  // 1. Layer allow/deny rules
  if (layers.length > 0) {
    rulesEvaluated += layers.length;
    for (const edge of edges) {
      const srcLayer = layerFor(edge.srcFile);
      const dstLayer = layerFor(edge.dstFile);
      if (!srcLayer || !dstLayer || srcLayer.name === dstLayer.name) continue;

      if (srcLayer.deny?.includes(dstLayer.name)) {
        violations.push({
          rule: "layer-deny",
          file: edge.srcFile,
          target: edge.dstFile,
          line: edge.line,
          detail: `Layer "${srcLayer.name}" denies dependency on layer "${dstLayer.name}" (${edge.dstFile})`,
        });
      }
      if (
        srcLayer.allow &&
        srcLayer.allow.length > 0 &&
        !srcLayer.allow.includes(dstLayer.name)
      ) {
        violations.push({
          rule: "layer-allow",
          file: edge.srcFile,
          target: edge.dstFile,
          line: edge.line,
          detail: `Layer "${srcLayer.name}" may only depend on [${srcLayer.allow.join(", ")}], not "${dstLayer.name}" (${edge.dstFile})`,
        });
      }
    }
  }

  // 2. Max fan-out threshold per file
  if (arch.maxFanOut) {
    rulesEvaluated++;
    const fanOut = new Map<string, Set<string>>();
    for (const edge of edges) {
      const set = fanOut.get(edge.srcFile) ?? new Set<string>();
      set.add(edge.dstFile);
      fanOut.set(edge.srcFile, set);
    }
    for (const [file, targets] of fanOut) {
      if (targets.size > arch.maxFanOut) {
        violations.push({
          rule: "max-fan-out",
          file,
          detail: `File depends on ${targets.size} internal modules (maxFanOut: ${arch.maxFanOut})`,
        });
      }
    }
  }

  // 3. Deny callers outside allowed callers
  if (arch.denyCallersOutside?.length) {
    rulesEvaluated += arch.denyCallersOutside.length;
    for (const rule of arch.denyCallersOutside) {
      for (const edge of edges) {
        if (!matchesAny(edge.dstFile, rule.paths)) continue;
        if (
          matchesAny(edge.srcFile, rule.paths) ||
          matchesAny(edge.srcFile, rule.allowedCallers)
        ) {
          continue;
        }
        violations.push({
          rule: "deny-callers-outside",
          file: edge.srcFile,
          target: edge.dstFile,
          line: edge.line,
          detail: `${edge.dstFile} may only be called from [${rule.allowedCallers.join(", ")}], not ${edge.srcFile}`,
        });
      }
    }
  }

  return {
    status: violations.length === 0 ? "pass" : "fail",
    rulesEvaluated,
    violations,
    edgeSource: loaded.source,
    ...(loaded.note ? { indexNote: loaded.note } : {}),
  };
}
