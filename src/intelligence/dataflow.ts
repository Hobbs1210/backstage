import { type StoreDb, withStoreReadOnly } from "../storage/db";
import type { DataflowKind } from "./extract";

export interface DataflowStep {
  symbolId: string;
  symbolName: string;
  filePath: string;
  line: number;
  kind: DataflowKind | "call";
  srcVar: string;
  dstVar: string;
}

export interface DataflowQueryResult {
  available: boolean;
  from: string;
  to: string;
  paths: DataflowStep[][];
}

export interface TaintFinding {
  severity: "high" | "medium";
  source: {
    symbolId: string;
    filePath: string;
    line: number;
    expr: string;
    variable: string;
  };
  sink: {
    symbolId: string;
    filePath: string;
    line: number;
    expr: string;
    variable: string;
  };
  hops: number;
  chain: string[];
  guidance: string;
}

export interface TaintReport {
  available: boolean;
  sources: number;
  sinks: number;
  findings: TaintFinding[];
}

export interface ConcurrencyFinding {
  category: "race_writes" | "unclosed_channels" | "unsafe_patterns";
  severity: "high" | "medium";
  symbolId: string;
  filePath: string;
  line: number;
  detail: string;
}

export interface ConcurrencyAuditReport {
  available: boolean;
  summary: {
    raceWrites: number;
    unclosedChannels: number;
    unsafePatterns: number;
  };
  findings: ConcurrencyFinding[];
}

interface DataflowRow {
  src_id: string;
  src_var: string;
  dst_var: string;
  dst_symbol: string | null;
  file_path: string;
  kind: DataflowKind;
  line: number;
}

function hasDataflowTable(db: StoreDb): boolean {
  return Boolean(
    db
      .query(
        "SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='dataflow_edges'",
      )
      .get(),
  );
}

function symbolNameFromId(id: string): string {
  const hash = id.indexOf("#");
  if (hash < 0) return id;
  const rest = id.slice(hash + 1);
  const colon = rest.lastIndexOf(":");
  return colon > 0 ? rest.slice(0, colon) : rest;
}

function resolveSymbolIds(db: StoreDb, query: string): string[] {
  const q = query.trim();
  if (!q) return [];
  const exact = db
    .query(
      "SELECT id FROM symbols WHERE id = ? OR name = ? OR qualified_name = ? LIMIT 12",
    )
    .all(q, q, q) as { id: string }[];
  if (exact.length > 0) return exact.map((r) => r.id);
  const fuzzy = db
    .query("SELECT id FROM symbols WHERE name LIKE ? LIMIT 12")
    .all(`%${q}%`) as { id: string }[];
  return fuzzy.map((r) => r.id);
}

/**
 * Traces intraprocedural & cross-function dataflow paths between two symbols
 * using persisted CPG-lite `dataflow_edges` and resolved call edges.
 */
export function queryDataflowBetween(
  root: string,
  fromSymbol: string,
  toSymbol: string,
  options: { maxDepth?: number; limit?: number } = {},
): DataflowQueryResult {
  const maxDepth = Math.max(1, Math.min(6, options.maxDepth ?? 4));
  const limit = Math.max(1, Math.min(20, options.limit ?? 8));

  const res = withStoreReadOnly(root, (db) => {
    if (!hasDataflowTable(db)) {
      return { available: false, from: fromSymbol, to: toSymbol, paths: [] };
    }
    const startIds = resolveSymbolIds(db, fromSymbol);
    const targetIds = new Set(resolveSymbolIds(db, toSymbol));
    if (startIds.length === 0 || targetIds.size === 0) {
      return { available: true, from: fromSymbol, to: toSymbol, paths: [] };
    }

    const dfBySym = db.query(
      "SELECT src_id, src_var, dst_var, dst_symbol, file_path, kind, line FROM dataflow_edges WHERE src_id = ?",
    );
    const symByName = db.query("SELECT id FROM symbols WHERE name = ? LIMIT 6");
    const callBySym = db.query(
      "SELECT dst_id, dst_name, src_file, line FROM edges WHERE src_id = ? AND kind = 'call' AND dst_id IS NOT NULL LIMIT 30",
    );

    const found: DataflowStep[][] = [];
    const queue: { symId: string; depth: number; path: DataflowStep[] }[] =
      startIds.map((id) => ({ symId: id, depth: 0, path: [] }));
    const visited = new Set<string>();

    while (queue.length > 0 && found.length < limit) {
      const curr = queue.shift();
      if (!curr) break;
      if (curr.depth > maxDepth) continue;

      const rows = dfBySym.all(curr.symId) as DataflowRow[];
      const nextTargets = new Map<string, DataflowStep>();

      for (const r of rows) {
        if (r.kind === "param_pass" && r.dst_symbol) {
          const targets = symByName.all(r.dst_symbol) as { id: string }[];
          for (const t of targets) {
            if (!nextTargets.has(t.id)) {
              nextTargets.set(t.id, {
                symbolId: curr.symId,
                symbolName: symbolNameFromId(curr.symId),
                filePath: r.file_path,
                line: r.line,
                kind: "param_pass",
                srcVar: r.src_var,
                dstVar: `${r.dst_symbol}(${r.dst_var})`,
              });
            }
          }
        }
      }

      // Supplement with resolved call edges if no explicit param_pass matched
      const calls = callBySym.all(curr.symId) as {
        dst_id: string;
        dst_name: string;
        src_file: string;
        line: number;
      }[];
      for (const c of calls) {
        if (!c.dst_id || nextTargets.has(c.dst_id)) continue;
        nextTargets.set(c.dst_id, {
          symbolId: curr.symId,
          symbolName: symbolNameFromId(curr.symId),
          filePath: c.src_file,
          line: c.line,
          kind: "call",
          srcVar: symbolNameFromId(curr.symId),
          dstVar: c.dst_name,
        });
      }

      for (const [nextSym, step] of nextTargets) {
        const nextPath = [...curr.path, step];
        if (targetIds.has(nextSym)) {
          // Append terminal symbol's internal var_assign/return_flow if present
          const termRows = dfBySym.all(nextSym) as DataflowRow[];
          const term = termRows.find(
            (r) => r.kind === "return_flow" || r.kind === "taint_sink",
          );
          if (term) {
            nextPath.push({
              symbolId: nextSym,
              symbolName: symbolNameFromId(nextSym),
              filePath: term.file_path,
              line: term.line,
              kind: term.kind,
              srcVar: term.src_var,
              dstVar: term.dst_var,
            });
          }
          found.push(nextPath);
          if (found.length >= limit) break;
          continue;
        }
        const visitKey = `${nextSym}:${curr.depth + 1}`;
        if (!visited.has(visitKey) && curr.depth + 1 < maxDepth) {
          visited.add(visitKey);
          queue.push({
            symId: nextSym,
            depth: curr.depth + 1,
            path: nextPath,
          });
        }
      }
    }

    return { available: true, from: fromSymbol, to: toSymbol, paths: found };
  });

  return res ?? { available: false, from: fromSymbol, to: toSymbol, paths: [] };
}

/**
 * Traces untrusted input sources (`taint_source`) through variable assignments
 * and cross-function `param_pass` hops into dangerous sinks (`taint_sink`).
 */
export function analyzeTaintPaths(
  root: string,
  options: { file?: string; limit?: number } = {},
): TaintReport {
  const limit = Math.max(1, Math.min(100, options.limit ?? 30));

  const res = withStoreReadOnly(root, (db) => {
    if (!hasDataflowTable(db)) {
      return { available: false, sources: 0, sinks: 0, findings: [] };
    }
    const allRows = (
      options.file
        ? db
            .query(
              "SELECT src_id, src_var, dst_var, dst_symbol, file_path, kind, line FROM dataflow_edges WHERE file_path = ?",
            )
            .all(options.file)
        : db
            .query(
              "SELECT src_id, src_var, dst_var, dst_symbol, file_path, kind, line FROM dataflow_edges LIMIT 12000",
            )
            .all()
    ) as DataflowRow[];

    const bySym = new Map<string, DataflowRow[]>();
    let sourceCount = 0;
    let sinkCount = 0;
    for (const r of allRows) {
      if (r.kind === "taint_source") sourceCount++;
      if (r.kind === "taint_sink") sinkCount++;
      const list = bySym.get(r.src_id) ?? [];
      list.push(r);
      bySym.set(r.src_id, list);
    }

    const symByName = new Map<string, string[]>();
    for (const symId of bySym.keys()) {
      const name = symbolNameFromId(symId);
      const list = symByName.get(name) ?? [];
      list.push(symId);
      symByName.set(name, list);
    }

    const findings: TaintFinding[] = [];
    const seen = new Set<string>();

    for (const [, rows] of bySym) {
      const sources = rows.filter((r) => r.kind === "taint_source");
      if (sources.length === 0) continue;

      // Propagate tainted variables locally via var_assign
      const taintedVars = new Map<string, DataflowRow>();
      for (const s of sources) {
        taintedVars.set(s.dst_var, s);
      }
      let changed = true;
      let rounds = 0;
      while (changed && rounds < 4) {
        changed = false;
        rounds++;
        for (const r of rows) {
          if (r.kind === "var_assign" && taintedVars.has(r.src_var)) {
            if (!taintedVars.has(r.dst_var)) {
              const origin = taintedVars.get(r.src_var);
              if (origin) {
                taintedVars.set(r.dst_var, origin);
                changed = true;
              }
            }
          }
        }
      }

      // 1. Intraprocedural taint -> sink
      for (const sink of rows) {
        if (sink.kind !== "taint_sink") continue;
        const origin =
          taintedVars.get(sink.src_var) ??
          (sink.line >= (sources[0]?.line ?? 0) && sink.src_var === sink.dst_var
            ? sources[0]
            : undefined);
        if (!origin) continue;
        const key = `${origin.src_id}:${origin.line}->${sink.src_id}:${sink.line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({
          severity: "high",
          source: {
            symbolId: origin.src_id,
            filePath: origin.file_path,
            line: origin.line,
            expr: origin.src_var,
            variable: origin.dst_var,
          },
          sink: {
            symbolId: sink.src_id,
            filePath: sink.file_path,
            line: sink.line,
            expr: sink.dst_var,
            variable: sink.src_var,
          },
          hops: 0,
          chain: [
            `${origin.file_path}:${origin.line} (${origin.src_var} -> ${origin.dst_var})`,
            `${sink.file_path}:${sink.line} (${sink.dst_var})`,
          ],
          guidance:
            "Validate, parameterize, or sanitize untrusted input before passing it to this sink.",
        });
      }

      // 2. Cross-function taint via param_pass -> callee sink (1-2 hops)
      for (const pass of rows) {
        if (pass.kind !== "param_pass" || !pass.dst_symbol) continue;
        const origin = taintedVars.get(pass.src_var);
        if (!origin) continue;
        const calleeIds = symByName.get(pass.dst_symbol) ?? [];
        for (const calleeId of calleeIds) {
          const calleeRows = bySym.get(calleeId) ?? [];
          for (const sink of calleeRows) {
            if (sink.kind !== "taint_sink") continue;
            const key = `${origin.src_id}:${origin.line}->${sink.src_id}:${sink.line}`;
            if (seen.has(key)) continue;
            seen.add(key);
            findings.push({
              severity: "medium",
              source: {
                symbolId: origin.src_id,
                filePath: origin.file_path,
                line: origin.line,
                expr: origin.src_var,
                variable: origin.dst_var,
              },
              sink: {
                symbolId: sink.src_id,
                filePath: sink.file_path,
                line: sink.line,
                expr: sink.dst_var,
                variable: sink.src_var,
              },
              hops: 1,
              chain: [
                `${origin.file_path}:${origin.line} (${origin.src_var} -> ${origin.dst_var})`,
                `${pass.file_path}:${pass.line} (call ${pass.dst_symbol}(${pass.src_var}))`,
                `${sink.file_path}:${sink.line} (${sink.dst_var})`,
              ],
              guidance:
                "Validate or sanitize tainted argument before calling downstream sink function.",
            });
          }
        }
      }
      if (findings.length >= limit) break;
    }

    return {
      available: true,
      sources: sourceCount,
      sinks: sinkCount,
      findings: findings.slice(0, limit),
    };
  });

  return res ?? { available: false, sources: 0, sinks: 0, findings: [] };
}

/**
 * Concurrency & safety audit over CPG-lite facts:
 * - `race_writes`: module-level mutable state mutated inside async/concurrent symbols
 * - `unclosed_channels`: opened streams/channels/sockets without a matching close
 * - `unsafe_patterns`: `eval`, `new Function`, `unsafe {}`, TLS bypass, etc.
 */
export function auditConcurrencyAndSafety(
  root: string,
  options: { file?: string; limit?: number } = {},
): ConcurrencyAuditReport {
  const limit = Math.max(1, Math.min(200, options.limit ?? 50));

  const res = withStoreReadOnly(root, (db) => {
    if (!hasDataflowTable(db)) {
      return {
        available: false,
        summary: { raceWrites: 0, unclosedChannels: 0, unsafePatterns: 0 },
        findings: [],
      };
    }

    const rows = (
      options.file
        ? db
            .query(
              "SELECT src_id, src_var, dst_var, dst_symbol, file_path, kind, line FROM dataflow_edges WHERE file_path = ? AND kind IN ('shared_write','channel_open','channel_close','unsafe_call')",
            )
            .all(options.file)
        : db
            .query(
              "SELECT src_id, src_var, dst_var, dst_symbol, file_path, kind, line FROM dataflow_edges WHERE kind IN ('shared_write','channel_open','channel_close','unsafe_call') LIMIT 5000",
            )
            .all()
    ) as DataflowRow[];

    const findings: ConcurrencyFinding[] = [];
    const opens: DataflowRow[] = [];
    const closedByFile = new Set<string>();

    for (const r of rows) {
      if (r.kind === "shared_write") {
        findings.push({
          category: "race_writes",
          severity: "medium",
          symbolId: r.src_id,
          filePath: r.file_path,
          line: r.line,
          detail: `Shared module-level variable '${r.src_var}' mutated inside concurrent/async symbol ${symbolNameFromId(r.src_id)}.`,
        });
      } else if (r.kind === "unsafe_call") {
        findings.push({
          category: "unsafe_patterns",
          severity: "high",
          symbolId: r.src_id,
          filePath: r.file_path,
          line: r.line,
          detail: `Unsafe construct '${r.src_var}' used in ${symbolNameFromId(r.src_id)}.`,
        });
      } else if (r.kind === "channel_open") {
        opens.push(r);
      } else if (r.kind === "channel_close") {
        closedByFile.add(`${r.file_path}:${r.src_var}`);
        closedByFile.add(`${r.file_path}:*`);
      }
    }

    for (const op of opens) {
      const closedExact = closedByFile.has(`${op.file_path}:${op.src_var}`);
      if (!closedExact) {
        findings.push({
          category: "unclosed_channels",
          severity: "medium",
          symbolId: op.src_id,
          filePath: op.file_path,
          line: op.line,
          detail: `Resource/channel '${op.src_var}' opened in ${symbolNameFromId(op.src_id)} without matching close/destroy in the same file.`,
        });
      }
    }

    const summary = {
      raceWrites: findings.filter((f) => f.category === "race_writes").length,
      unclosedChannels: findings.filter(
        (f) => f.category === "unclosed_channels",
      ).length,
      unsafePatterns: findings.filter((f) => f.category === "unsafe_patterns")
        .length,
    };

    return {
      available: true,
      summary,
      findings: findings.slice(0, limit),
    };
  });

  return (
    res ?? {
      available: false,
      summary: { raceWrites: 0, unclosedChannels: 0, unsafePatterns: 0 },
      findings: [],
    }
  );
}
