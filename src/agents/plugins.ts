import type { Client } from "../core/config";
import { atomic, digest, json, locked } from "../core/io";
import { run } from "../core/process";
import { entry, pluginCatalog } from "../registry/catalog";
import { clients, probe } from "./clients";

export function listPlugins() {
  return pluginCatalog().map((s) => ({
    id: s.id,
    name: s.name,
    revision: s.revision,
    package: s.plugin?.package ?? `${s.id}@${s.id}`,
    verifiedClients: s.plugin?.verifiedClients ?? [],
    manifests: s.manifests,
  }));
}
// Activation changes the client's marketplace. Keep an explicit, single-client scope.
export function plugin(
  root: string,
  id: string,
  client: Client,
  apply: boolean,
  approve?: string,
) {
  const s = entry(id);
  const isPluginCapable =
    Boolean(s.plugin) || s.manifests.some((m) => m.includes("plugin"));
  if (!isPluginCapable)
    throw Error(
      `${id} does not declare native plugin manifests. Use backstage plugins list to view supported plugins.`,
    );
  const host = probe(root, client),
    exe = clients[client].exe;
  const upstream = s.source.replace("https://github.com/", "");
  const pkg = s.plugin?.package ?? `${s.id}@${s.id}`;
  const guidePath = s.plugin?.guide ?? "README.md";
  const guide = guidePath.includes("#")
    ? guidePath
    : `${s.source}/blob/${s.revision}/${guidePath}`;
  const commands =
    client === "codex"
      ? [
          [
            "plugin",
            "marketplace",
            "add",
            upstream,
            "--ref",
            s.revision,
            "--json",
          ],
          ["plugin", "add", pkg, "--json"],
        ]
      : client === "claude"
        ? [
            ["plugin", "marketplace", "add", upstream],
            ["plugin", "install", pkg],
          ]
        : client === "gemini"
          ? [["extensions", "install", s.source]]
          : [["plugin", "install", s.source]];
  const action = {
    id: s.id,
    client,
    executable: exe,
    scope: "client marketplace",
    source: s.source,
    revision: s.revision,
    package: pkg,
    version: host.version,
    commands,
  };
  const approval = digest(json([root, action]));
  const verified = s.plugin?.verifiedClients?.includes(client) ?? false;
  if (!verified || !host.pluginCommand)
    return {
      ...action,
      approval,
      status: "unavailable",
      reason: !host.pluginCommand
        ? "Native plugin CLI unavailable; use the pinned harness guide"
        : "Pinned marketplace activation has not been verified for this host. Follow the complete-plugin instructions and verify the installed revision.",
      guide,
    };
  const list = run(
    exe,
    ["plugin", "marketplace", "list", "--json"],
    root,
    5000,
  );
  if (list.status !== "pass")
    return {
      ...action,
      status: "unavailable",
      reason: "Cannot verify existing marketplaces",
    };
  const current = JSON.parse(list.out);
  if (!Array.isArray(current.marketplaces))
    throw Error("Unrecognized marketplace list schema");
  if (
    current.marketplaces.some(
      (m: unknown) =>
        JSON.stringify(m).includes(s.id) ||
        JSON.stringify(m).includes(upstream),
    )
  )
    return {
      ...action,
      status: "skipped",
      reason:
        "Existing registration requires verification in the client; Backstage preserves its ownership",
    };
  if (!apply) return { ...action, approval, status: "planned" };
  if (approval !== approve)
    throw Error("Review native activation and supply the plan digest");
  return locked(root, () => {
    for (const [i, args] of commands.entries()) {
      const r = run(exe, args, root, 90000);
      atomic(
        root,
        `.backstage/plugins/${s.id}-step-${i}.json`,
        json({
          id: s.id,
          client,
          revision: s.revision,
          step: i,
          status: r.status,
          code: r.code,
        }),
      );
      if (r.status !== "pass")
        return {
          status: r.status,
          step: i,
          reason:
            "Native installation stopped. Inspect the marketplace in the client before retrying.",
        };
    }
    return {
      status: "pending",
      reason:
        "Native installer succeeded. Reload the client and verify personas, standards and workflow discovery.",
      revision: s.revision,
    };
  });
}
