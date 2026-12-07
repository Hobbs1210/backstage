import type { Config } from "../core/config";
import { files, source } from "../core/files";
import { scoped } from "../core/io";
import { executable, run } from "../core/process";
import {
  impactAnalysis,
  readIndexSummary,
  traceSymbol,
} from "../intelligence/graph";
import { hybridSearch } from "../intelligence/hybrid";
import { queryProvider } from "./index";
export function search(
  root: string,
  cfg: Config,
  query: string,
  mode = "text",
  limit = 20,
  path?: string,
  operation = "search",
) {
  if (
    !query ||
    query.length > 500 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 200
  )
    throw Error("Supply a query (1–500 characters) and a limit (1–200).");
  if (
    ![
      "text",
      "hybrid",
      "docs",
      "structural",
      "semantic",
      "graph",
      "regex",
    ].includes(mode)
  )
    throw Error("Unknown search mode");
  if (path) scoped(root, path);
  let fallback: string | undefined;
  const storeSummary = readIndexSummary(root);

  const staleNote = (n: number) =>
    `${n} file(s) changed since the last index build were evaluated live; run \`backstage index refresh --apply\``;
  if (mode === "hybrid" || mode === "docs") {
    if (storeSummary.indexed && storeSummary.indexedAt) {
      const channel = mode === "docs" ? "docs" : "all";
      // The path scope is applied inside the query, before the limit.
      const res = hybridSearch(root, query, {
        channel,
        limit,
        exclude: cfg.exclude,
        path,
      });
      if (!res.overlayTruncated) {
        const hits = res.hits.map((h) => ({
          path: h.path,
          line: h.startLine,
          symbol: h.symbol,
          kind: h.kind,
          score: h.score,
          channel: h.channel,
          evidence: h.snippet,
          ...(h.fromOverlay ? { live: true } : {}),
        }));
        return {
          engine: "sqlite-hybrid",
          channel,
          alpha: res.alpha,
          freshness: res.freshness,
          ...(res.freshness === "stale"
            ? { staleFiles: res.staleFiles, note: staleNote(res.staleFiles) }
            : {}),
          overlayFilesApplied: res.overlayFilesApplied,
          hits,
          limit,
        };
      }
      fallback = `Local SQLite index is stale (${res.staleFiles} changed files exceed the live overlay); run \`backstage index refresh --apply\`. Using source search`;
    } else
      fallback =
        "Local SQLite index missing; run `backstage index build --apply` for hybrid search";
  }

  if (mode === "semantic" || mode === "graph") {
    if (!path) {
      const res = queryProvider(root, cfg, mode, query, limit, operation);
      if (res.status === "pass")
        return {
          engine: mode,
          verification: "Confirm relationships and excerpts in source",
          ...res,
        };
      if (storeSummary.indexed && storeSummary.indexedAt) {
        if (mode === "graph" && operation === "trace") {
          return {
            engine: "sqlite-graph",
            operation,
            fallback: res.reason,
            trace: traceSymbol(root, query, limit),
          };
        }
        if (mode === "graph" && operation === "impact") {
          return {
            engine: "sqlite-graph",
            operation,
            fallback: res.reason,
            impact: impactAnalysis(root, query),
          };
        }
        const hybrid = hybridSearch(root, query, {
          channel: "code",
          limit,
          exclude: cfg.exclude,
        });
        if (!hybrid.overlayTruncated)
          return {
            engine: "sqlite-hybrid",
            requested: mode,
            fallback: res.reason,
            alpha: hybrid.alpha,
            freshness: hybrid.freshness,
            ...(hybrid.freshness === "stale"
              ? {
                  staleFiles: hybrid.staleFiles,
                  note: staleNote(hybrid.staleFiles),
                }
              : {}),
            hits: hybrid.hits.map((h) => ({
              path: h.path,
              line: h.startLine,
              symbol: h.symbol,
              kind: h.kind,
              score: h.score,
              evidence: h.snippet,
            })),
            limit,
          };
        fallback = `${res.reason}; local SQLite index is stale`;
      } else fallback = res.reason;
    } else fallback = "Using source search for requested path scope";
  }
  const all = files(root, cfg.exclude).filter(
    (p) => !path || p === path || p.startsWith(`${path}/`),
  );
  const safeMemo = new Map<string, boolean>();
  const isSafe = (filePath: string) => {
    const cached = safeMemo.get(filePath);
    if (cached !== undefined) return cached;
    const ok = source(root, filePath) !== null;
    safeMemo.set(filePath, ok);
    return ok;
  };
  const hits: { path: string; line: number; evidence: string }[] = [];
  const rg = executable("rg", root);
  if (mode === "structural") {
    const lang: Record<string, string> = {
      ts: "ts",
      tsx: "tsx",
      js: "js",
      jsx: "jsx",
      py: "python",
      rs: "rust",
      cs: "csharp",
      go: "go",
      java: "java",
    };
    if (executable("ast-grep", root)) {
      const byLang = new Map<string, string[]>();
      for (const f of all) {
        const l = lang[f.split(".").pop()?.toLowerCase() ?? ""];
        if (!l) continue;
        const bucket = byLang.get(l) ?? [];
        bucket.push(f);
        byLang.set(l, bucket);
      }
      for (const [l, group] of byLang) {
        for (let i = 0; i < group.length && hits.length < limit; i += 64) {
          const batch = group.slice(i, i + 64).map((p) => `./${p}`);
          const r = run(
            "ast-grep",
            [
              "run",
              "--lang",
              l,
              "--pattern",
              query,
              "--json=compact",
              "--",
              ...batch,
            ],
            root,
            15000,
          );
          if (r.code === 1 || !r.out.trim()) continue;
          if (r.status !== "pass")
            throw Error(`Structural query failed for ${l}`);
          for (const match of JSON.parse(r.out)) {
            const matchPath = String(match.file ?? "")
              .replaceAll("\\", "/")
              .replace(/^\.\//, "");
            if (!matchPath || !isSafe(matchPath)) continue;
            hits.push({
              path: matchPath,
              line: match.range.start.line + 1,
              evidence: String(match.text).slice(0, 240),
            });
            if (hits.length >= limit) break;
          }
        }
        if (hits.length >= limit) break;
      }
      return { engine: "ast-grep", hits };
    }
    fallback = "ast-grep unavailable; literal candidates only";
  }
  if (rg) {
    for (let i = 0; i < all.length && hits.length < limit; i += 64) {
      const r = run(
        "rg",
        [
          "--no-config",
          "--json",
          "--no-ignore",
          "--max-count",
          String(limit),
          ...(mode === "regex" ? [] : ["--fixed-strings"]),
          "-e",
          query,
          "--",
          ...all.slice(i, i + 64).map((p) => `./${p}`),
        ],
        root,
      );
      if (r.code === 1) continue;
      if (r.status !== "pass")
        throw Error("ripgrep failed or output budget exceeded. Narrow --path.");
      for (const line of r.out.trim().split("\n")) {
        if (!line) continue;
        const e = JSON.parse(line);
        if (e.type === "match") {
          const matchPath = e.data.path.text
            .replaceAll("\\", "/")
            .replace(/^\.\//, "");
          if (!isSafe(matchPath)) continue;
          hits.push({
            path: matchPath,
            line: e.data.line_number,
            evidence: e.data.lines.text.trim().slice(0, 240),
          });
          if (hits.length >= limit) break;
        }
      }
    }
  } else {
    if (mode === "regex") throw Error("Regex mode requires ripgrep");
    for (const f of all) {
      const text = source(root, f);
      if (text === null) continue;
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes(query))
          hits.push({
            path: f,
            line: i + 1,
            evidence: lines[i].trim().slice(0, 240),
          });
        if (hits.length >= limit) break;
      }
      if (hits.length >= limit) break;
    }
  }
  return {
    engine: rg ? "ripgrep" : "native-literal",
    requested: mode,
    fallback,
    hits,
    freshness: "working tree",
    limit,
  };
}
