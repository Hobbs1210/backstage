import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  watch,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { Config } from "../core/config";
import {
  files,
  hashFileCached,
  loadStatCache,
  type StatCache,
  source,
} from "../core/files";
import { atomic, digest, json, local, locked, read, scoped } from "../core/io";
import { executable, run } from "../core/process";
import { elideSource } from "../core/tokens";
import { detectWorktree } from "../core/worktree";
import {
  indexDelta,
  readIndexSummary,
  rebuildIndex,
} from "../intelligence/graph";
import { entry } from "../registry/catalog";

export type Engine = "native" | "semantic" | "graph";
type Stamp = {
  version: 1;
  root: string;
  revision: string;
  fingerprint: string;
  count: number;
  paths: Record<string, string>;
};
const snapshotExt =
  /\.(?:[cm]?[jt]sx?|py|cs|razor|cshtml|rs|go|java|kt|rb|c|cpp|h|hpp|sql|vue|svelte|html?|css|scss|less|md|mdx|tf|tfvars|bicep|ya?ml|toml|json|sh|bash|zsh|ps1)$/i;
const snapshotNames = new Set(["Dockerfile", "Makefile", "Containerfile"]);
function isSnapshotFile(path: string) {
  if (path.split("/").some((c) => c.startsWith("."))) return false;
  return snapshotExt.test(path) || snapshotNames.has(basename(path));
}
export function inventory(
  root: string,
  cfg: Config,
  persistCache = false,
): Stamp {
  const prevCache = loadStatCache(root);
  const nextCache: StatCache = Object.create(null);
  const paths: Record<string, string> = Object.create(null);
  for (const f of files(root, cfg.exclude)) {
    const hash = hashFileCached(root, f, prevCache, nextCache);
    if (hash !== null) paths[f] = hash;
  }
  if (persistCache)
    atomic(root, ".backstage/index/stat-cache.json", json(nextCache));
  const rev =
    run("git", ["rev-parse", "HEAD"], root).out.trim() || "uncommitted";
  return {
    version: 1,
    root,
    revision: rev,
    fingerprint: digest(json(["snapshot-v2", root, rev, paths])),
    count: Object.keys(paths).length,
    paths,
  };
}
const filename = (engine: Engine) => `.backstage/index/${engine}.json`;
function snapshot(stamp: Stamp, engine: Engine) {
  return `.backstage/index/snapshots/${engine}-${stamp.fingerprint.slice(0, 24)}`;
}
function listSnapshots(root: string, engine?: Engine) {
  const dir = scoped(root, ".backstage/index/snapshots");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (d) => d.isDirectory() && (!engine || d.name.startsWith(`${engine}-`)),
    )
    .map((d) => ({
      name: d.name,
      rel: `.backstage/index/snapshots/${d.name}`,
      mtimeMs: lstatSync(join(dir, d.name)).mtimeMs,
    }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}
function enforceRetention(
  root: string,
  engine: Engine,
  keepRel: string,
  retention: number,
) {
  const snaps = listSnapshots(root, engine);
  const kept = new Set<string>([keepRel]);
  const removed: string[] = [];
  for (const snap of snaps) {
    if (kept.has(snap.rel)) continue;
    if (kept.size < retention) {
      kept.add(snap.rel);
    } else {
      rmSync(scoped(root, snap.rel), { recursive: true, force: true });
      removed.push(snap.rel);
    }
  }
  return removed;
}
function provider(
  root: string,
  engine: Engine,
  args: string[],
  cwd: string,
  binOverride?: string,
) {
  const env: Record<string, string> = {
    COCOINDEX_CODE_DIR: scoped(root, ".backstage/index/coco-global"),
    COCOINDEX_DISABLE_USAGE_TRACKING: "1",
    HF_HUB_OFFLINE: "1",
    TRANSFORMERS_OFFLINE: "1",
    CBM_CACHE_DIR: scoped(root, ".backstage/index/graph-cache"),
    DO_NOT_TRACK: "1",
  };
  const bin =
    binOverride ?? (engine === "semantic" ? "ccc" : "codebase-memory-mcp");
  return run(bin, args, cwd, 120000, undefined, env);
}
export function index(
  root: string,
  cfg: Config,
  action: string,
  engine: Engine,
  apply: boolean,
  approval?: string,
  all = false,
) {
  if (!["native", "semantic", "graph"].includes(engine))
    throw Error("Unknown index engine");
  const compute = () => {
    const persist = apply && ["build", "refresh"].includes(action);
    const now = inventory(root, cfg, persist),
      name = filename(engine),
      record = read(root, name);
    const old: Stamp | null = record ? JSON.parse(record) : null;
    const fresh = old?.fingerprint === now.fingerprint;
    const token = digest(json([root, engine, old?.fingerprint, action, all]));
    // The native store's freshness compares its content hashes with the
    // working tree (the check hybrid search uses), so an empty or partially
    // built store is never reported fresh while eligible files exist.
    const native =
      engine === "native" &&
      (["status", "doctor"].includes(action) ||
        (!apply && ["build", "refresh"].includes(action)))
        ? indexDelta(root, cfg)
        : null;
    const summary = {
      engine,
      revision: now.revision,
      count: now.count,
      status: native
        ? native.status
        : !old
          ? "missing"
          : fresh
            ? "fresh"
            : "stale",
      fingerprint: now.fingerprint,
      ...(native && native.status === "stale"
        ? {
            changes: {
              added: native.added.length,
              modified: native.modified.length,
              deleted: native.deleted.length,
              failed: native.failed.length,
            },
          }
        : {}),
    };
    if (action === "prune") {
      const active = new Set<string>();
      for (const e of ["semantic", "graph"] as const) {
        const raw = read(root, filename(e));
        if (raw) {
          const parsed = JSON.parse(raw) as Stamp;
          active.add(snapshot(parsed, e));
        }
      }
      const stale = listSnapshots(
        root,
        engine === "native" ? undefined : engine,
      )
        .filter((s) => !active.has(s.rel))
        .map((s) => s.rel);
      const pruneToken = digest(json([root, engine, "prune", stale]));
      if (apply && stale.length) {
        if (approval !== pruneToken)
          throw Error(`Review index prune and supply --approve ${pruneToken}`);
        for (const rel of stale)
          rmSync(scoped(root, rel), { recursive: true, force: true });
      }
      return {
        ...summary,
        staleSnapshots: stale,
        pruned: apply ? stale.length : 0,
        approval: pruneToken,
      };
    }
    if (action === "clear") {
      const extraPaths: string[] = [];
      if (all) {
        for (const s of listSnapshots(
          root,
          engine === "native" ? undefined : engine,
        ))
          extraPaths.push(s.rel);
        if (engine === "semantic" || engine === "native") {
          const coco = scoped(root, ".backstage/index/coco-global");
          if (existsSync(coco)) extraPaths.push(".backstage/index/coco-global");
        }
        if (engine === "graph" || engine === "native") {
          const graph = scoped(root, ".backstage/index/graph-cache");
          if (existsSync(graph))
            extraPaths.push(".backstage/index/graph-cache");
        }
        if (existsSync(scoped(root, ".backstage/index/stat-cache.json")))
          extraPaths.push(".backstage/index/stat-cache.json");
        for (const sqliteFile of [
          ".backstage/store.sqlite",
          ".backstage/store.sqlite-wal",
          ".backstage/store.sqlite-shm",
        ]) {
          if (existsSync(scoped(root, sqliteFile))) extraPaths.push(sqliteFile);
        }
      }
      if (apply) {
        if (approval !== token)
          throw Error("Review index clear and supply its --approve digest");
        atomic(root, name, null);
        for (const rel of extraPaths)
          rmSync(scoped(root, rel), { recursive: true, force: true });
      }
      return {
        ...summary,
        approval: token,
        removed: apply ? [name, ...extraPaths] : [],
        plannedRemoval: [name, ...extraPaths],
        scope: all
          ? "local freshness inventory, snapshots, and provider cache"
          : "local freshness inventory; provider cache retained (pass --all to remove caches)",
      };
    }
    if (action === "status" || action === "doctor")
      return {
        ...summary,
        store: readIndexSummary(root),
        worktree: detectWorktree(root),
        snapshots: listSnapshots(
          root,
          engine === "native" ? undefined : engine,
        ).map((s) => s.rel),
        executable:
          engine === "native"
            ? "built-in"
            : executable(
                engine === "semantic" ? "ccc" : "codebase-memory-mcp",
                root,
              ),
      };
    if (!["build", "refresh"].includes(action))
      throw Error("Unknown index operation");
    if (!apply) return summary;
    if (engine === "native") {
      const storeStats = rebuildIndex(root, cfg, { full: action === "build" });
      atomic(root, name, json(now));
      return {
        ...summary,
        status: storeStats.status === "fresh" ? "fresh" : "stale",
        store: storeStats,
      };
    }
    if (fresh) return summary;
    let prunedSnapshots: string[] = [];
    {
      const bin = engine === "semantic" ? "ccc" : "codebase-memory-mcp";
      if (!executable(bin, root))
        return {
          ...summary,
          status: "unavailable",
          reason: `${bin} is missing`,
        };
      const base = snapshot(now, engine),
        cwd = scoped(root, base);
      mkdirSync(cwd, { recursive: true, mode: 0o700 });
      for (const f of Object.keys(now.paths)) {
        if (!isSnapshotFile(f)) continue;
        const val = source(root, f);
        if (val !== null && digest(val) === now.paths[f])
          atomic(root, `${base}/${f}`, val);
        else throw Error("Source changed during snapshot creation");
      }
      // Isolate upstream ignore discovery from the private parent cache's "*" rule.
      const init = run(
        "git",
        ["-c", "init.templateDir=", "init", "--quiet"],
        cwd,
      );
      if (init.status !== "pass")
        return {
          ...summary,
          status: "unavailable",
          reason: "Git is required for isolated provider snapshots",
        };
      if (engine === "semantic") {
        const cocoModel = entry("cocoindex").model;
        if (!cocoModel)
          return {
            ...summary,
            status: "unavailable",
            reason: "Missing cocoindex model configuration in registry",
          };
        const hfCache =
          process.env.HF_HUB_CACHE ??
          join(
            process.env.HF_HOME ?? join(homedir(), ".cache", "huggingface"),
            "hub",
          );
        const model = join(
          hfCache,
          cocoModel.cacheDir,
          "snapshots",
          cocoModel.revision,
        );
        if (!existsSync(join(model, cocoModel.file)))
          return {
            ...summary,
            status: "unavailable",
            reason: `Pinned local model (${cocoModel.repo}@${cocoModel.revision}) missing. See docs/retrieval.md.`,
          };
        atomic(
          root,
          ".backstage/index/coco-global/global_settings.yml",
          Bun.YAML.stringify(
            {
              embedding: {
                provider: "sentence-transformers",
                model,
                device: "cpu",
              },
              daemon: { idle_timeout_minutes: 1 },
            },
            null,
            2,
          ),
        );
        atomic(
          root,
          `${base}/.cocoindex_code/settings.yml`,
          "exclude_patterns: ['**/.*']\n",
        );
      }
      const r = provider(
        root,
        engine,
        engine === "semantic"
          ? ["index"]
          : [
              "cli",
              "index_repository",
              "--repo-path",
              cwd,
              "--name",
              `backstage-${now.fingerprint.slice(0, 24)}`,
              "--mode",
              "fast",
            ],
        cwd,
        bin,
      );
      if (r.status !== "pass")
        return {
          ...summary,
          status: r.status,
          reason:
            "Provider indexing failed; verify offline model, CLI schema and cache access",
          code: r.code,
        };
      prunedSnapshots = enforceRetention(
        root,
        engine,
        base,
        cfg.snapshotRetention,
      );
    }
    atomic(root, name, json(now));
    return { ...summary, status: "fresh", prunedSnapshots };
  };
  return apply && ["build", "refresh", "clear", "prune"].includes(action)
    ? locked(root, compute)
    : compute();
}
export function queryProvider(
  root: string,
  cfg: Config,
  engine: "semantic" | "graph",
  query: string,
  limit: number,
  operation: string,
) {
  const state = local<Stamp | null>(root, `index/${engine}.json`, null);
  if (!state || state.fingerprint !== inventory(root, cfg).fingerprint)
    return {
      status: "unavailable",
      reason: `Missing or stale ${engine} index`,
    };
  const cwd = scoped(root, snapshot(state, engine)),
    name = `backstage-${state.fingerprint.slice(0, 24)}`;
  const op =
    operation === "trace" || operation === "impact"
      ? "trace_path"
      : operation === "map"
        ? "get_architecture"
        : "search_graph";
  const args =
    engine === "semantic"
      ? ["search", "--limit", String(limit), "--", query]
      : [
          "cli",
          op,
          "--format",
          "json",
          "--project",
          name,
          ...(op === "trace_path"
            ? [
                "--function-name",
                query,
                ...(operation === "impact" ? ["--direction", "inbound"] : []),
              ]
            : op === "search_graph"
              ? ["--name-pattern", query, "--limit", String(limit)]
              : []),
        ];
  const r = provider(
    root,
    engine,
    args,
    cwd,
    engine === "semantic" ? "ccc" : "codebase-memory-mcp",
  );
  const elided = r.status === "pass" ? elideSource(r.out, 3000) : null;
  return {
    status: r.status,
    reason:
      r.status === "pass" ? undefined : "Provider rejected query or schema",
    evidence: elided?.text,
    elided: elided?.truncated,
  };
}

export async function watchIndex(
  root: string,
  cfg: Config,
  engine: Engine,
  options: {
    debounceMs?: number;
    maxRounds?: number;
    once?: boolean;
    onRefresh?: (event: {
      round: number;
      at: string;
      result: ReturnType<typeof index>;
    }) => void;
  } = {},
) {
  const debounceMs = Math.max(50, options.debounceMs ?? 400);
  const initial = index(root, cfg, "refresh", engine, true);
  if (options.once) {
    return { engine, mode: "once", rounds: 0, initial, events: [] };
  }
  const events: {
    round: number;
    at: string;
    status: string;
    count: number;
    error?: string;
  }[] = [];
  let rounds = 0;
  return await new Promise<{
    engine: Engine;
    mode: "watch";
    rounds: number;
    initial: ReturnType<typeof index>;
    events: typeof events;
  }>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      watcher.close();
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      resolve({ engine, mode: "watch", rounds, initial, events });
    };
    const trigger = () => {
      if (closed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (closed) return;
        rounds++;
        const at = new Date().toISOString();
        try {
          const result = index(root, cfg, "refresh", engine, true);
          const ev = {
            round: rounds,
            at,
            status: result.status,
            count: result.count,
          };
          events.push(ev);
          options.onRefresh?.({ round: rounds, at, result });
        } catch (err) {
          events.push({
            round: rounds,
            at,
            status: "error",
            count: 0,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        if (options.maxRounds && rounds >= options.maxRounds) finish();
      }, debounceMs);
    };
    let watcher: ReturnType<typeof watch>;
    try {
      watcher = watch(root, { recursive: true }, (_event, name) => {
        const rel = name ? String(name).replaceAll("\\", "/") : "";
        if (
          rel.startsWith(".git/") ||
          rel === ".git" ||
          rel.startsWith(".backstage/") ||
          rel === ".backstage" ||
          rel.startsWith("node_modules/")
        )
          return;
        trigger();
      });
    } catch {
      watcher = watch(root, () => trigger());
    }
    process.on("SIGINT", finish);
    process.on("SIGTERM", finish);
  });
}
