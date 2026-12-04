import { withStoreReadOnly } from "../storage/db";
import type { ContractKind } from "./extract";

export interface ContractRecord {
  id: string;
  kind: ContractKind;
  canonicalId: string;
  role: "provider" | "consumer" | "definition";
  filePath: string;
  line: number;
  symbolId: string | null;
  detail: string;
}

export interface ContractMatch {
  kind: ContractKind;
  normalizedKey: string;
  providers: { filePath: string; line: number; canonicalId: string }[];
  consumers: { filePath: string; line: number; canonicalId: string }[];
}

export interface ContractMismatch {
  severity: "high" | "medium" | "info";
  kind: ContractKind;
  issue: "orphan_consumer" | "openapi_unimplemented" | "unused_provider";
  canonicalId: string;
  filePath: string;
  line: number;
  message: string;
}

export interface ContractCheckReport {
  available: boolean;
  status: "pass" | "warn";
  totalContracts: number;
  byKind: Record<string, number>;
  matchedCount: number;
  matched: ContractMatch[];
  mismatches: ContractMismatch[];
}

/**
 * Normalizes contract keys so parameterized HTTP paths match across frameworks:
 * e.g. `GET /api/users/:id` == `GET /api/users/{userId}` == `GET /api/users/<id>`.
 */
export function normalizeContractKey(
  kind: ContractKind,
  canonicalId: string,
): string {
  if (kind === "http-route") {
    const parts = canonicalId.trim().split(/\s+/);
    const hasMethod = parts.length > 1 && !parts[0]?.startsWith("/");
    const method = (hasMethod ? (parts[0] ?? "ANY") : "ANY").toUpperCase();
    const rawPath = (hasMethod ? parts.slice(1).join(" ") : parts[0]) || "/";
    const cleanPath = rawPath
      .split("?")[0]
      ?.replace(/\/{2,}/g, "/")
      .replace(/\/+$/, "")
      .replace(/\/(?::[A-Za-z_]\w*|\{[^}]+\}|<[^>]+>|\$\{[^}]+\})/g, "/{param}")
      .toLowerCase();
    return `${method} ${cleanPath || "/"}`;
  }
  if (kind === "openapi") {
    const p = canonicalId
      .replace(/^OPENAPI:/, "")
      .replace(/\/{2,}/g, "/")
      .replace(/\/+$/, "")
      .replace(/\/(?::[A-Za-z_]\w*|\{[^}]+\})/g, "/{param}")
      .toLowerCase();
    return `OPENAPI:${p || "/"}`;
  }
  return canonicalId.trim();
}

function httpPathOnly(normalizedHttpKey: string): string {
  const space = normalizedHttpKey.indexOf(" ");
  return space >= 0 ? normalizedHttpKey.slice(space + 1) : normalizedHttpKey;
}

/**
 * Reconciles cross-service/cross-boundary contracts stored in SQLite:
 * HTTP routes, OpenAPI specs, message topics, WebSockets, env vars, gRPC,
 * GraphQL, ORM tables, Kubernetes resources, workflows, and Dockerfile images.
 */
export function checkContracts(
  root: string,
  options: { kind?: ContractKind; includeUnused?: boolean } = {},
): ContractCheckReport {
  const res = withStoreReadOnly(root, (db) => {
    const rows = (
      options.kind
        ? db
            .query(
              "SELECT id, kind, canonical_id, role, file_path, line, symbol_id, detail FROM contracts WHERE kind = ?",
            )
            .all(options.kind)
        : db
            .query(
              "SELECT id, kind, canonical_id, role, file_path, line, symbol_id, detail FROM contracts",
            )
            .all()
    ) as {
      id: string;
      kind: ContractKind;
      canonical_id: string;
      role: "provider" | "consumer" | "definition";
      file_path: string;
      line: number;
      symbol_id: string | null;
      detail: string;
    }[];

    const byKind: Record<string, number> = {};
    const grouped = new Map<
      string,
      {
        kind: ContractKind;
        key: string;
        providers: ContractRecord[];
        consumers: ContractRecord[];
        definitions: ContractRecord[];
      }
    >();

    for (const r of rows) {
      byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
      const key = normalizeContractKey(r.kind, r.canonical_id);
      const mapKey = `${r.kind}::${key}`;
      let g = grouped.get(mapKey);
      if (!g) {
        g = {
          kind: r.kind,
          key,
          providers: [],
          consumers: [],
          definitions: [],
        };
        grouped.set(mapKey, g);
      }
      const rec: ContractRecord = {
        id: r.id,
        kind: r.kind,
        canonicalId: r.canonical_id,
        role: r.role,
        filePath: r.file_path,
        line: r.line,
        symbolId: r.symbol_id,
        detail: r.detail,
      };
      if (r.role === "provider") g.providers.push(rec);
      else if (r.role === "consumer") g.consumers.push(rec);
      else g.definitions.push(rec);
    }

    // Index HTTP providers by path as well so `ANY /path` providers and `ANY /path` consumers match across methods
    const httpProviderPaths = new Set<string>();
    const httpProvidersByPath = new Map<string, ContractRecord[]>();
    for (const g of grouped.values()) {
      if (g.kind === "http-route" && g.providers.length > 0) {
        const p = httpPathOnly(g.key);
        httpProviderPaths.add(p);
        const list = httpProvidersByPath.get(p) ?? [];
        list.push(...g.providers);
        httpProvidersByPath.set(p, list);
      }
    }

    const matched: ContractMatch[] = [];
    const mismatches: ContractMismatch[] = [];

    for (const g of grouped.values()) {
      const hasSupply = g.providers.length > 0 || g.definitions.length > 0;

      if (g.consumers.length > 0 && hasSupply) {
        matched.push({
          kind: g.kind,
          normalizedKey: g.key,
          providers: [...g.providers, ...g.definitions].map((p) => ({
            filePath: p.filePath,
            line: p.line,
            canonicalId: p.canonicalId,
          })),
          consumers: g.consumers.map((c) => ({
            filePath: c.filePath,
            line: c.line,
            canonicalId: c.canonicalId,
          })),
        });
      } else if (g.consumers.length > 0 && !hasSupply) {
        // Check if an `ANY <path>` provider covers this HTTP consumer,
        // OR if this is an `ANY <path>` consumer (e.g. fetch(url)) matching any provider at that path
        const pathKey = httpPathOnly(g.key);
        const anyGroup =
          g.kind === "http-route"
            ? grouped.get(`http-route::ANY ${pathKey}`)
            : undefined;
        const pathProviders =
          g.kind === "http-route" && g.key.startsWith("ANY ")
            ? httpProvidersByPath.get(pathKey)
            : anyGroup?.providers;
        if (pathProviders && pathProviders.length > 0) {
          matched.push({
            kind: g.kind,
            normalizedKey: g.key,
            providers: pathProviders.map((p) => ({
              filePath: p.filePath,
              line: p.line,
              canonicalId: p.canonicalId,
            })),
            consumers: g.consumers.map((c) => ({
              filePath: c.filePath,
              line: c.line,
              canonicalId: c.canonicalId,
            })),
          });
          continue;
        }
        // Only flag orphan consumers when the repo defines at least one provider of that kind
        // (avoids noisy false positives for env vars when no `.env.example` exists, or external APIs).
        const repoHasProvidersForKind = [...grouped.values()].some(
          (other) =>
            other.kind === g.kind &&
            (other.providers.length > 0 || other.definitions.length > 0),
        );
        if (
          repoHasProvidersForKind &&
          (g.kind === "http-route" ||
            g.kind === "topic" ||
            g.kind === "websocket" ||
            g.kind === "env-var")
        ) {
          for (const c of g.consumers) {
            mismatches.push({
              severity: g.kind === "http-route" ? "high" : "medium",
              kind: g.kind,
              issue: "orphan_consumer",
              canonicalId: c.canonicalId,
              filePath: c.filePath,
              line: c.line,
              message: `Consumer '${c.canonicalId}' has no matching ${g.kind} provider in the indexed repository.`,
            });
          }
        }
      } else if (
        options.includeUnused &&
        g.providers.length > 0 &&
        g.consumers.length === 0 &&
        (g.kind === "http-route" || g.kind === "topic")
      ) {
        const p = g.providers[0];
        if (p) {
          mismatches.push({
            severity: "info",
            kind: g.kind,
            issue: "unused_provider",
            canonicalId: p.canonicalId,
            filePath: p.filePath,
            line: p.line,
            message: `Provider '${p.canonicalId}' has no internal consumers (may be public/external).`,
          });
        }
      }

      // OpenAPI spec paths without any matching HTTP provider
      if (g.kind === "openapi" && httpProviderPaths.size > 0) {
        const oaPath = g.key.replace(/^OPENAPI:/, "");
        if (!httpProviderPaths.has(oaPath)) {
          const def = g.definitions[0];
          if (def) {
            mismatches.push({
              severity: "medium",
              kind: "openapi",
              issue: "openapi_unimplemented",
              canonicalId: def.canonicalId,
              filePath: def.filePath,
              line: def.line,
              message: `OpenAPI path '${oaPath}' has no matching HTTP route handler in indexed code.`,
            });
          }
        }
      }
    }

    const hasActionable = mismatches.some((m) => m.severity !== "info");
    return {
      available: true,
      status: hasActionable ? ("warn" as const) : ("pass" as const),
      totalContracts: rows.length,
      byKind,
      matchedCount: matched.length,
      matched: matched.slice(0, 100),
      mismatches: mismatches.slice(0, 100),
    };
  });

  return (
    res ?? {
      available: false,
      status: "pass",
      totalContracts: 0,
      byKind: {},
      matchedCount: 0,
      matched: [],
      mismatches: [],
    }
  );
}
