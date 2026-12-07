const useColor =
  process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const c = {
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  cyan: (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s),
};

function badge(status: string) {
  if (["pass", "fresh", "complete", "approved", "installed"].includes(status))
    return c.green(status);
  if (["fail", "gap", "error", "stale", "cancelled"].includes(status))
    return c.red(status);
  return c.yellow(status);
}

function table(headers: string[], rows: string[][]) {
  if (!rows.length) return c.dim("(none)");
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)),
  );
  const pad = (s: string, w: number) =>
    s + " ".repeat(Math.max(0, w - s.length));
  const head = headers.map((h, i) => c.bold(pad(h, widths[i]))).join("  ");
  const sep = widths.map((w) => c.dim("-".repeat(w))).join("  ");
  const body = rows.map((r) =>
    r.map((cell, i) => pad(cell ?? "", widths[i])).join("  "),
  );
  return [head, sep, ...body].join("\n");
}

type Rec = Record<string, unknown>;

/** Preset suggestions from scan and init, with the skills each would add. */
function presetLines(value: unknown): string[] {
  const list = Array.isArray(value) ? (value as Rec[]) : [];
  if (!list.length) return [];
  const shown = (skills: string[]) =>
    skills.length > 3
      ? `${skills.slice(0, 3).join(", ")}, +${skills.length - 3} more`
      : skills.join(", ");
  return [
    "",
    c.bold("Suggested presets"),
    table(
      ["PRESET", "CONFIDENCE", "BECAUSE", "ADDS"],
      list.map((s) => [
        String(s.preset),
        String(s.confidence ?? "recommended"),
        ((s.because as string[]) ?? []).join(", "),
        shown((s.addsSkills as string[]) ?? []),
      ]),
    ),
    c.dim(
      "Enable: backstage skills enable --preset <name> --apply (adds to the current skills). Silence one: list it under suggestions.ignorePresets in backstage.yaml.",
    ),
  ];
}

export function formatHuman(
  cmd: string | undefined,
  sub: string | undefined,
  result: unknown,
): string {
  if (typeof result === "string") return result;
  if (!result || typeof result !== "object") return String(result);
  if (Array.isArray(result)) {
    if (!result.length) return c.dim("(empty)");
    if (typeof result[0] === "string") return result.join("\n");
    if (cmd === "registry" && sub === "list") {
      const rows = (result as Rec[]).map((r) => [
        String(r.id ?? ""),
        String(r.kind ?? ""),
        String(r.revision ?? "").slice(0, 12),
        String(r.name ?? ""),
      ]);
      return table(["ID", "KIND", "REVISION", "NAME"], rows);
    }
    if (cmd === "compliance" && sub === "frameworks") {
      const rows = (result as Rec[]).map((r) => [
        String(r.id ?? ""),
        String(r.kind ?? ""),
        String(r.controls ?? ""),
        String(r.jurisdiction ?? "").slice(0, 40),
        String(r.name ?? ""),
      ]);
      return table(["ID", "KIND", "CONTROLS", "JURISDICTION", "NAME"], rows);
    }
    if (cmd === "workflows" && sub === "list") {
      const rows = (result as Rec[]).map((r) => [
        String(r.id ?? ""),
        String(r.group ?? ""),
        String(r.title ?? ""),
      ]);
      return table(["WORKFLOW", "GROUP", "TITLE"], rows);
    }
    if (
      (cmd === "tasks" && sub === "list") ||
      (cmd === "workflows" && sub === "list-tasks")
    ) {
      const rows = (result as Rec[]).map((r) => [
        String(r.id ?? "").slice(0, 8),
        String(r.stage ?? ""),
        String(r.workflow ?? ""),
        String(r.scope ?? ""),
      ]);
      return table(["ID", "STAGE", "WORKFLOW", "SCOPE"], rows);
    }
    if (cmd === "plugins" && sub === "list") {
      const rows = (result as Rec[]).map((r) => [
        String(r.id ?? ""),
        String(r.package ?? r.plugin ?? ""),
        Array.isArray(r.verifiedClients) ? r.verifiedClients.join(",") : "",
      ]);
      return table(["ID", "PACKAGE", "VERIFIED CLIENTS"], rows);
    }
    if (cmd === "adr" && sub === "list") {
      const rows = (result as Rec[]).map((r) => [
        String(r.number ?? ""),
        String(r.title ?? ""),
        String(r.path ?? ""),
      ]);
      return table(["#", "TITLE", "PATH"], rows);
    }
    if (cmd === "docs" && sub === "search") {
      return (result as Rec[])
        .map(
          (h) =>
            `${c.cyan(`${h.path}:${h.line}`)}  ${String(h.evidence ?? "").trim()}`,
        )
        .join("\n");
    }
    return JSON.stringify(result, null, 2);
  }

  const r = result as Rec;

  if (cmd === "scan") {
    const lines = [
      `${c.bold("Project:")} ${r.project}`,
      `${c.bold("Profiles:")} ${((r.profiles as string[]) ?? []).join(", ") || "(none)"}`,
    ];
    const bounds = (r.boundaries as Rec[]) ?? [];
    if (bounds.length) {
      lines.push(
        "",
        table(
          ["BOUNDARY", "PROFILES", "SCRIPTS"],
          bounds.map((b) => [
            String(b.path ?? "."),
            ((b.profiles as string[]) ?? []).join(", "),
            ((b.scripts as string[]) ?? []).slice(0, 5).join(", "),
          ]),
        ),
      );
    }
    const heuristic = (r.heuristicProfiles as string[]) ?? [];
    if (heuristic.length)
      lines.push(
        `${c.bold("Possible (file names only):")} ${heuristic.join(", ")}`,
      );
    lines.push(...presetLines(r.suggestedPresets));
    const warnings = (r.warnings as string[]) ?? [];
    if (warnings.length)
      lines.push("", c.yellow(`Warnings: ${warnings.join("; ")}`));
    return lines.join("\n");
  }

  if (cmd === "doctor") {
    const lines = [
      `${c.bold("Platform:")} ${r.platform}  ${c.bold("Bun:")} ${r.bun}`,
    ];
    const core = (r.core as Rec[]) ?? [];
    if (core.length) {
      lines.push(
        "",
        c.bold("Core runtimes"),
        table(
          ["TOOL", "STATUS", "VERSION"],
          core.map((t) => [
            String(t.id),
            String(t.status),
            String(t.version ?? "-"),
          ]),
        ),
      );
    }
    const clients = (r.clients as Rec[]) ?? [];
    if (clients.length) {
      lines.push(
        "",
        c.bold("Clients"),
        table(
          ["CLIENT", "CLI", "RULES", "MODEL"],
          clients.map((cl) => [
            String(cl.client),
            String(cl.cli),
            String(cl.rules),
            String(cl.model ?? "-"),
          ]),
        ),
      );
    }
    if (r.gitignore && typeof r.gitignore === "object") {
      const gi = r.gitignore as Rec;
      lines.push(
        "",
        `${c.bold(".gitignore (.backstage/):")} ${gi.ignored ? c.green("ignored") : c.yellow("not ignored")}`,
      );
    }
    const rem = (r.remediation as string[]) ?? [];
    if (rem.length) {
      lines.push("", c.bold("Suggested fixes"));
      for (const item of rem) lines.push(`  - ${item}`);
    }
    const bundlePath =
      typeof r.bundlePath === "string"
        ? r.bundlePath
        : r.bundle && typeof r.bundle === "object"
          ? (r.bundle as Rec).bundlePath
          : null;
    if (bundlePath)
      lines.push("", `${c.bold("Diagnostics bundle:")} ${bundlePath}`);
    return lines.join("\n");
  }

  if (cmd === "validate") {
    const lock = (r.lock as Rec) ?? {};
    const managed = (r.managed as Rec) ?? {};
    const pending = ((managed.plan as Rec[]) ?? []).length;
    return [
      `${c.bold("Validation:")} ${badge(String(r.status))}`,
      `  Lockfile: ${lock.valid ? c.green("valid") : c.red((lock.errors as string[])?.join("; ") || "invalid")}`,
      `  Pending managed changes: ${pending}`,
    ].join("\n");
  }

  if (
    ["init", "sync", "update", "rollback", "uninstall"].includes(cmd ?? "") &&
    Array.isArray(r.plan)
  ) {
    const plan = r.plan as Rec[];
    const lines = [
      `${c.bold("Mode:")} ${r.mode ?? cmd}  ${c.bold("Applied:")} ${r.applied ? c.green("yes") : c.yellow("no (preview)")}`,
    ];
    if (r.kitChanged)
      lines.push(`  Kit version: ${r.kitFrom ?? "none"} -> ${r.kitTo}`);
    if (plan.length) {
      lines.push(
        "",
        table(
          ["ACTION", "PATH"],
          plan.map((p) => [String(p.action), String(p.path)]),
        ),
      );
    } else {
      lines.push(c.green("Up to date — no managed file changes needed."));
    }
    if (!r.applied && plan.length) {
      const extra =
        r.mode === "rollback" || r.mode === "uninstall"
          ? ` --approve ${r.approval}`
          : "";
      lines.push("", c.dim(`Run with --apply${extra} to execute.`));
    }
    if (r.gitignoreWarning)
      lines.push("", c.yellow(`Warning: ${r.gitignoreWarning}`));
    lines.push(...presetLines(r.suggestedPresets));
    return lines.join("\n");
  }

  if (
    cmd === "search" ||
    cmd === "trace" ||
    cmd === "impact" ||
    cmd === "map"
  ) {
    const hits = (r.hits as Rec[]) ?? [];
    const lines = [
      `${c.bold("Engine:")} ${r.engine ?? "native"}${r.fallback ? c.yellow(" (fallback)") : ""}  ${c.bold("Hits:")} ${hits.length}`,
    ];
    for (const h of hits) {
      lines.push(
        `  ${c.cyan(`${h.path ?? ""}${h.line ? `:${h.line}` : ""}`)}  ${String(h.evidence ?? h.text ?? "").trim()}`,
      );
    }
    return lines.join("\n");
  }

  if (cmd === "quality") {
    if (Array.isArray(r.recent) || Array.isArray(r.history)) {
      const hist = ((r.recent ?? r.history) as Rec[]) ?? [];
      const runs = typeof r.runs === "number" ? r.runs : hist.length;
      const passRate =
        typeof r.passRate === "number" ? ` (${r.passRate}% pass)` : "";
      const lines = [`${c.bold("Quality history:")} ${runs} runs${passRate}`];
      const flaky = ((r.flakyGates ?? r.flaky) as string[]) ?? [];
      if (flaky.length)
        lines.push(`${c.yellow("Flaky gates:")} ${flaky.join(", ")}`);
      lines.push(
        "",
        table(
          ["TIMESTAMP", "SCOPE", "STATUS", "GATES"],
          hist
            .slice(-15)
            .map((h) => [
              String(h.at ?? "").slice(0, 19),
              String(h.scope ?? h.revision ?? "").slice(0, 24),
              String(h.status ?? ""),
              String(
                Array.isArray(h.gates) ? h.gates.length : (h.gateCount ?? 0),
              ),
            ]),
        ),
      );
      return lines.join("\n");
    }
    if (Array.isArray(r.gates)) {
      const gates = r.gates as Rec[];
      const lines = [
        `${c.bold("Quality:")} ${r.status ? badge(String(r.status)) : c.cyan("plan")}`,
        table(
          ["GATE", "STATUS", "DURATION", "SUMMARY"],
          gates.map((g) => [
            String(g.id),
            String(g.status ?? "planned"),
            g.durationMs !== undefined ? `${g.durationMs}ms` : "-",
            String(
              g.summary ??
                (Array.isArray(g.command) ? g.command.join(" ") : ""),
            ).slice(0, 60),
          ]),
        ),
      ];
      if (r.approval) lines.push("", c.dim(`Approval digest: ${r.approval}`));
      return lines.join("\n");
    }
  }

  if (
    (cmd === "compliance" && sub === "scan") ||
    (cmd === "accessibility" && sub === "scan")
  ) {
    const findings = (r.findings as Rec[]) ?? [];
    const isA11y = cmd === "accessibility";
    // ADR 5 statuses: gap, needs-evidence, no-automated-findings (never pass).
    const label =
      r.status === "gap"
        ? c.red("findings at or above the failure threshold")
        : r.status === "needs-evidence"
          ? c.yellow(
              "only advisory or below-threshold findings; manual verification still required",
            )
          : c.green(
              "no automated findings; manual verification still required",
            );
    const scopeNote = isA11y
      ? String(r.standardLabel ?? "")
      : `frameworks: ${((r.frameworks as Rec)?.selected as string[])?.join(", ") || "unconfirmed"}`;
    const lines = [
      `${c.bold(isA11y ? "Accessibility scan:" : "Compliance scan:")} ${label} (${r.scannedFiles} files, ${r.findingCount ?? findings.length} findings; ${scopeNote})`,
    ];
    if (findings.length)
      lines.push(
        "",
        table(
          isA11y
            ? ["SEVERITY", "SC", "RULE", "LOCATION", "DETAIL"]
            : ["SEVERITY", "RULE", "LOCATION", "DETAIL"],
          findings
            .slice(0, 60)
            .map((f) => [
              String(f.severity),
              ...(isA11y ? [((f.sc as string[]) ?? []).join(",")] : []),
              String(f.rule),
              `${f.path}:${f.line}`,
              String(f.message ?? "").slice(0, 70),
            ]),
        ),
      );
    const total = Number(r.findingCount ?? findings.length);
    if (total > Math.min(findings.length, 60))
      lines.push(
        c.dim(
          `… ${total - Math.min(findings.length, 60)} more (use --json or raise --limit)`,
        ),
      );
    if (isA11y) {
      const cov = r.coverage as Rec;
      lines.push(
        "",
        `Criteria with automated checks: ${cov?.withAutomatedChecks}/${cov?.criteria}; manual-only: ${cov?.manualOnly}. Run backstage accessibility criteria for manual test steps.`,
      );
    } else {
      const summary = (r.controlSummary as Record<string, Rec>) ?? {};
      const fwRows = Object.entries(summary).map(([id, s]) => [
        id,
        String(s.gap),
        String(s.evidenceToward),
        String(s.needsEvidence),
      ]);
      if (fwRows.length)
        lines.push(
          "",
          table(
            ["FRAMEWORK", "GAP", "EVIDENCE-TOWARD", "NEEDS-EVIDENCE"],
            fwRows,
          ),
        );
      const suggestions = (r.suggestedFrameworks as Rec[]) ?? [];
      const unselected = suggestions.filter((s) => !s.selected);
      if (unselected.length)
        lines.push(
          "",
          c.dim(
            `Suggested frameworks to confirm (not applied): ${unselected.map((s) => s.id).join(", ")}`,
          ),
        );
    }
    lines.push(
      "",
      c.dim(
        `${((r.notEvaluated as unknown[]) ?? []).length} areas not evaluated (see --json). ${r.disclaimer}`,
      ),
    );
    return lines.join("\n");
  }
  if (cmd === "hygiene" && sub === "scan") {
    const findings = (r.findings as Rec[]) ?? [];
    const label =
      r.status === "fail"
        ? c.red("findings at or above the failure threshold")
        : r.status === "warn"
          ? c.yellow("findings below the failure threshold")
          : c.green(
              "no findings; confirm with a build and tests before removal",
            );
    const byCheck = (r.byCheck as Record<string, number>) ?? {};
    const lines = [
      `${c.bold("Hygiene scan:")} ${label} (${r.scannedFiles} files, ${r.findingCount} findings; checks: ${((r.checks as string[]) ?? []).join(", ")})`,
      "",
      table(
        ["CHECK", "FINDINGS"],
        ((r.checks as string[]) ?? []).map((k) => [k, String(byCheck[k] ?? 0)]),
      ),
    ];
    if (findings.length)
      lines.push(
        "",
        table(
          ["SEVERITY", "CONF", "RULE", "LOCATION", "DETAIL"],
          findings
            .slice(0, 60)
            .map((f) => [
              String(f.severity),
              String(f.confidence),
              String(f.rule),
              `${f.path}:${f.line}`,
              String(f.message ?? "").slice(0, 70),
            ]),
        ),
      );
    if (findings.length > 60)
      lines.push(c.dim(`… ${findings.length - 60} more (use --json)`));
    const dup = r.duplicates as Rec | null;
    if (dup)
      lines.push(
        "",
        `Duplication: ${dup.percentage}% of ${dup.totalLines} lines in ${dup.clones} clone pair(s) (min ${dup.minTokens} tokens / ${dup.minLines} lines${dup.threshold !== null ? `; threshold ${dup.threshold}%` : ""}).`,
      );
    const mig = r.migrations as Rec | null;
    if (mig)
      lines.push(
        `Migrations: ${((mig.directories as Rec[]) ?? []).map((d) => `${d.path} (${d.format}, ${d.files} files, atlas.sum ${d.atlasSum})`).join("; ")}; dialect ${mig.dialect} (${mig.dialectSource}).`,
      );
    lines.push(
      "",
      c.dim(
        `Run backstage hygiene plan for ordered removal batches. ${((r.notEvaluated as unknown[]) ?? []).length} areas not evaluated (see --json). ${r.note}`,
      ),
    );
    return lines.join("\n");
  }
  if (cmd === "hygiene" && sub === "plan") {
    const batches = (r.batches as Rec[]) ?? [];
    const lines = [
      `${c.bold("Hygiene removal plan")} ${c.cyan(String(r.digest))} (${r.candidateCount} candidates, scope ${r.scope})`,
    ];
    for (const b of batches) {
      const items = (b.items as Rec[]) ?? [];
      lines.push(
        "",
        c.bold(`${b.batch} (${items.length})`),
        c.dim(String(b.verify)),
        table(
          ["CONF", "RULE", "LOCATION", "SYMBOL"],
          items
            .slice(0, 40)
            .map((i) => [
              String(i.confidence),
              String(i.rule),
              `${i.path}:${i.line}`,
              String(i.symbol ?? ""),
            ]),
        ),
      );
      if (items.length > 40)
        lines.push(c.dim(`… ${items.length - 40} more (use --json)`));
    }
    lines.push("", String(r.next ?? ""), c.dim(String(r.note ?? "")));
    return lines.join("\n");
  }
  if (cmd === "hygiene" && sub === "rules") {
    return table(
      ["RULE", "CHECK", "SEVERITY", "CONF", "UPSTREAM"],
      ((r.rules as Rec[]) ?? []).map((x) => [
        String(x.id),
        String(x.check),
        String(x.severity),
        String(x.confidence),
        ((x.upstream as string[]) ?? []).join(", ").slice(0, 60),
      ]),
    );
  }
  if (cmd === "hygiene" && sub === "tools") {
    return table(
      ["TOOL", "AVAILABLE", "READ-ONLY COMMAND"],
      ((r.tools as Rec[]) ?? []).map((t) => [
        String(t.id),
        String(t.available),
        String(((t.readOnly as string[]) ?? [])[0] ?? ""),
      ]),
    );
  }
  if (cmd === "hygiene" && sub === "evidence" && r.markdown) {
    return [
      `${c.bold("Hygiene evidence written:")} ${r.markdown}`,
      c.dim(`JSON: ${r.json} · plan digest ${r.planDigest}`),
      "",
      String(r.next ?? ""),
    ].join("\n");
  }
  if (cmd === "spec" && (sub === "validate" || sub === "analyze")) {
    const findings = (r.findings as Rec[]) ?? [];
    const label =
      r.status === "fail"
        ? c.red(`findings at or above ${r.failOn}`)
        : r.status === "warn"
          ? c.yellow("findings below the failure threshold")
          : c.green("no findings");
    const lines = [
      `${c.bold(`Spec ${sub}:`)} ${label} (${r.findingCount} findings; layouts: ${((r.layouts as string[]) ?? []).join(", ") || "none"}; ${((r.units as unknown[]) ?? []).length} artifacts)`,
    ];
    if (findings.length)
      lines.push(
        "",
        table(
          ["SEVERITY", "RULE", "LOCATION", "DETAIL"],
          findings
            .slice(0, 60)
            .map((f) => [
              String(f.severity),
              String(f.rule).replace(/^spec\//, ""),
              `${f.path}:${f.line}`,
              String(f.message ?? "").slice(0, 80),
            ]),
        ),
      );
    if (findings.length > 60)
      lines.push(c.dim(`… ${findings.length - 60} more (use --json)`));
    const ne = (r.notEvaluated as Rec[]) ?? [];
    if (ne.length)
      lines.push(
        "",
        ...ne.map((n) => c.dim(`Not evaluated: ${n.area}. ${n.reason}`)),
      );
    lines.push("", c.dim(String(r.note ?? "")));
    return lines.join("\n");
  }
  if (cmd === "spec" && sub === "status") {
    const lines: string[] = [];
    for (const w of (r.workspaces as Rec[]) ?? []) {
      const caps = (w.capabilities as Rec[]) ?? [];
      lines.push(
        `${c.bold(`Layout ${w.layout}`)} · ${caps.length} capabilities · ${((w.changes as Rec[]) ?? []).length} active changes · ${w.archived} archived · ${((w.features as Rec[]) ?? []).length} features · constitution ${w.constitution ?? c.yellow("missing")}`,
      );
      const rows = [
        ...((w.changes as Rec[]) ?? []).map((ch) => {
          const t = ch.tasks as Rec;
          return [
            String(ch.id),
            `${t.done}/${t.total}`,
            String(ch.blocking),
            ch.readyToArchive ? c.green("ready") : "",
            String(ch.next ?? "").slice(0, 90),
          ];
        }),
        ...((w.features as Rec[]) ?? []).map((f) => {
          const t = f.tasks as Rec;
          return [
            String(f.id),
            `${t.done}/${t.total}`,
            "-",
            "",
            String(f.next ?? "").slice(0, 90),
          ];
        }),
      ];
      if (rows.length)
        lines.push(
          table(["CHANGE", "TASKS", "BLOCKING", "ARCHIVE", "NEXT"], rows),
        );
      lines.push("");
    }
    lines.push(
      `Status ${badge(String(r.status))} · ${r.findingCount} findings`,
      c.dim(String(r.next ?? "")),
    );
    return lines.join("\n");
  }
  if (cmd === "spec" && sub === "archive") {
    const updates = (r.updates as Rec[]) ?? [];
    const blockers = (r.blockers as string[]) ?? [];
    return [
      `${c.bold(`Spec archive ${r.change}:`)} ${badge(String(r.status))} → ${r.destination} (${r.moves} files)`,
      "",
      table(
        ["SPEC OF RECORD", "ACTION", "ADDED", "MODIFIED", "REMOVED", "RENAMED"],
        updates.map((u) => {
          const k = (u.counts as Record<string, number>) ?? {};
          return [
            String(u.path),
            String(u.action),
            String(k.added ?? 0),
            String(k.modified ?? 0),
            String(k.removed ?? 0),
            String(k.renamed ?? 0),
          ];
        }),
      ),
      ...(blockers.length
        ? ["", c.red("Blocked:"), ...blockers.map((b) => `  - ${b}`)]
        : []),
      "",
      String(r.next ?? ""),
    ].join("\n");
  }
  if (cmd === "spec" && sub === "rules") {
    return table(
      ["RULE", "CHECK", "SEVERITY", "LAYOUTS"],
      ((r.rules as Rec[]) ?? []).map((x) => [
        String(x.id),
        String(x.check),
        String(x.severity),
        ((x.layouts as string[]) ?? []).join(", "),
      ]),
    );
  }
  if (cmd === "spec" && (sub === "new" || sub === "init")) {
    const files = ((r.files as unknown[]) ?? []).map((f) =>
      typeof f === "string"
        ? `  + ${f}`
        : `  ${(f as Rec).action === "keep" ? "=" : "+"} ${(f as Rec).path}`,
    );
    return [
      `${c.bold(`Spec ${sub}`)} (${r.layout}) ${r.applied ? c.green("written") : c.yellow("plan only")}`,
      ...files,
      "",
      String(r.next ?? ""),
    ].join("\n");
  }
  if (cmd === "spec" && sub === "evidence" && r.markdown) {
    return [
      `${c.bold("Spec evidence written:")} ${r.markdown}`,
      c.dim(`JSON: ${r.json}`),
      "",
      String(r.next ?? ""),
    ].join("\n");
  }
  if (cmd === "readme" && sub === "scan") {
    const findings = (r.findings as Rec[]) ?? [];
    const label =
      r.status === "fail"
        ? c.red(`findings at or above ${r.failOn}`)
        : r.status === "warn"
          ? c.yellow("findings below the failure threshold")
          : Number(r.findingCount) > 0
            ? c.green("informational findings only")
            : c.green("no findings");
    const lines = [
      `${c.bold("README scan:")} ${label} (score ${r.score}; ${r.findingCount} findings)`,
    ];
    const fileRows = ((r.files as Rec[]) ?? []).map((f) => [
      String(f.path),
      String(f.lines),
      `${f.score} ${f.grade}`,
      String(f.badges),
      String(f.findings),
    ]);
    if (fileRows.length)
      lines.push(
        "",
        table(["README", "LINES", "SCORE", "BADGES", "FINDINGS"], fileRows),
      );
    if (findings.length)
      lines.push(
        "",
        table(
          ["SEVERITY", "RULE", "LOCATION", "DETAIL"],
          findings
            .slice(0, 60)
            .map((f) => [
              String(f.severity),
              String(f.rule).replace(/^readme\//, ""),
              `${f.path}:${f.line}`,
              String(f.message ?? "").slice(0, 80),
            ]),
        ),
      );
    if (findings.length > 60)
      lines.push(c.dim(`… ${findings.length - 60} more (use --json)`));
    for (const n of (r.notEvaluated as Rec[]) ?? [])
      lines.push(c.dim(`Not evaluated: ${n.area}. ${n.reason}`));
    lines.push("", c.dim(String(r.note ?? "")));
    return lines.join("\n");
  }
  if (cmd === "readme" && sub === "rules") {
    return table(
      ["RULE", "CHECK", "SEVERITY", "SUMMARY"],
      ((r.rules as Rec[]) ?? []).map((x) => [
        String(x.id),
        String(x.check),
        String(x.severity),
        String(x.summary).slice(0, 80),
      ]),
    );
  }
  if (cmd === "readme" && sub === "facts") {
    const lic = (r.license as Rec) ?? {};
    const repo = r.repository as Rec | null;
    return [
      `${c.bold(String(r.name))}${r.version ? ` ${r.version}` : ""} · license ${lic.spdx ?? c.yellow("none detected")} · repository ${repo ? `${repo.owner}/${repo.repo}` : c.yellow("none")}`,
      String(r.description ?? c.yellow("No manifest description")),
      "",
      table(
        ["KIND", "COMMAND", "EVIDENCE"],
        ((r.commands as Rec[]) ?? []).map((x) => [
          String(x.kind),
          String(x.command),
          String(x.evidence),
        ]),
      ),
      "",
      `Requirements: ${((r.requirements as Rec[]) ?? []).map((x) => `${x.tool}${x.version ? ` ${x.version}` : ""}`).join(", ") || "none"}`,
      `Stack: ${((r.stack as string[]) ?? []).join(", ") || "none"}`,
      `Workflows: ${((r.workflows as Rec[]) ?? []).map((w) => `${w.file}${w.defaultBranch ? "" : " (not on default branch)"}`).join(", ") || "none"}`,
    ].join("\n");
  }
  if (
    cmd === "readme" &&
    (sub === "badges" || sub === "icons" || sub === "toc")
  ) {
    const md =
      sub === "badges"
        ? [
            r.markdown,
            ...(((r.stack as Rec[]) ?? []).length
              ? [
                  "",
                  c.dim("Stack badges:"),
                  ((r.stack as Rec[]) ?? []).map((b) => b.markdown).join(" "),
                ]
              : []),
          ].join("\n")
        : String(r.markdown ?? "");
    return md.trim()
      ? md
      : c.yellow("Nothing to render from the project facts.");
  }
  if (cmd === "readme" && sub === "new") {
    return [
      `${c.bold(`README new → ${r.path}`)} (${r.style}) ${r.applied ? c.green("written") : r.blocked ? c.red("blocked") : c.yellow("plan only")}`,
      ...(r.applied ? [] : ["", String(r.content ?? "")]),
      ...(((r.todo as string[]) ?? []).length
        ? [
            "",
            c.bold("Still needs a human:"),
            ...((r.todo as string[]) ?? []).map((t) => `  - ${t}`),
          ]
        : []),
      "",
      String(r.next ?? ""),
    ].join("\n");
  }
  if (cmd === "readme" && sub === "sync") {
    return [
      `${c.bold(`README sync ${r.path}:`)} ${r.applied ? c.green("written") : `${r.pending} block(s) to update`}`,
      table(
        ["BLOCK", "LINE", "STATUS"],
        ((r.blocks as Rec[]) ?? []).map((b) => [
          String(b.block),
          String(b.line),
          String(b.status),
        ]),
      ),
      "",
      String(r.next ?? ""),
    ].join("\n");
  }
  if (cmd === "readme" && sub === "evidence" && r.markdown) {
    return [
      `${c.bold("README evidence written:")} ${r.markdown}`,
      c.dim(`JSON: ${r.json} · score ${r.score}`),
      "",
      String(r.next ?? ""),
    ].join("\n");
  }
  if (cmd === "compliance" && sub === "inventory") {
    const inv = (r.inventory as Rec) ?? {};
    const cats = (inv.dataCategories as Rec[]) ?? [];
    const procs = (inv.processors as Rec[]) ?? [];
    return [
      c.bold("Personal data categories"),
      table(
        ["CATEGORY", "SENSITIVE", "FIELDS", "SAMPLE"],
        cats.map((x) => [
          String(x.label),
          x.sensitive ? "yes" : "no",
          String(x.count),
          ((x.fields as Rec[]) ?? [])
            .slice(0, 3)
            .map((f) => String(f.field))
            .join(", "),
        ]),
      ),
      "",
      c.bold("Processors and third parties"),
      table(
        ["PROCESSOR", "CATEGORY", "CLIENT-SIDE", "FIRST EVIDENCE"],
        procs.map((p) => {
          const ev = ((p.evidence as Rec[]) ?? [])[0] ?? {};
          return [
            String(p.name),
            String(p.category),
            p.clientSide ? "yes" : "no",
            `${ev.path ?? ""}:${ev.line ?? ""}`,
          ];
        }),
      ),
      "",
      c.dim(String(r.disclaimer ?? "")),
    ].join("\n");
  }
  if (cmd === "compliance" && sub === "evidence" && r.markdown) {
    return [
      `${c.bold("Evidence pack written:")} ${r.markdown}`,
      c.dim(`JSON: ${r.json}`),
      "",
      String(r.next ?? ""),
      "",
      c.dim(String(r.disclaimer ?? "")),
    ].join("\n");
  }
  if (cmd === "accessibility" && sub === "criteria") {
    const rows = ((r.criteria as Rec[]) ?? []).map((x) => [
      String(x.sc),
      String(x.level),
      String(x.name),
      ((x.automatedRules as string[]) ?? []).length
        ? ((x.automatedRules as string[]) ?? []).join(",").slice(0, 50)
        : c.dim("manual only"),
    ]);
    return [
      c.bold(String(r.label ?? "")),
      table(["SC", "LEVEL", "NAME", "AUTOMATED CHECKS"], rows),
    ].join("\n");
  }
  if (cmd === "security" && sub === "scan") {
    const findings = (r.findings as Rec[]) ?? [];
    const lines = [
      `${c.bold("Security scan:")} ${badge(String(r.status))} (${r.scannedFiles} files scanned, ${findings.length} findings)`,
    ];
    if (findings.length) {
      lines.push(
        "",
        table(
          ["RULE", "LOCATION", "PREVIEW"],
          findings.map((f) => [
            String(f.rule),
            `${f.path}${f.line ? `:${f.line}` : ""}`,
            String(f.preview ?? f.excerpt ?? "").slice(0, 60),
          ]),
        ),
      );
    }
    return lines.join("\n");
  }

  if (cmd === "docs" && sub === "validate") {
    const broken = (r.broken as Rec[]) ?? [];
    const lines = [
      `${c.bold("Docs validate:")} ${badge(String(r.status))} (${r.documents} docs, ${broken.length} broken, ${r.remoteSkipped} remote skipped)`,
    ];
    for (const b of broken)
      lines.push(`  ${c.red(`${b.path}:${b.line}`)} -> ${b.target}`);
    return lines.join("\n");
  }

  if (cmd === "savings" && r.allTime && typeof r.allTime === "object") {
    const row = (label: string, b: Rec) => [
      label,
      String(b.calls ?? 0),
      String(b.tokensReturned ?? 0),
      String(b.baselineTokens ?? 0),
      `${b.tokensSaved ?? 0} (${b.savedPercent ?? 0}%)`,
      `$${Number(b.estimatedUsdSaved ?? 0).toFixed(4)}`,
    ];
    return [
      c.bold("Backstage Token Savings (Conservative Local Accounting)"),
      "",
      table(
        ["WINDOW", "CALLS", "RETURNED", "BASELINE", "SAVED", "EST. USD"],
        [
          row("Today", r.today as Rec),
          row("Last 7d", r.last7Days as Rec),
          row("All-time", r.allTime as Rec),
        ],
      ),
      "",
      c.dim(String(r.methodology ?? "")),
    ].join("\n");
  }

  if (cmd === "audit-config" && Array.isArray(r.findings)) {
    const findings = r.findings as Rec[];
    const lines = [
      `${c.bold("Agent config audit:")} ${badge(String(r.status))} (${(r.filesAudited as string[]).length} files, ${findings.length} findings)`,
    ];
    if (findings.length) {
      lines.push(
        "",
        table(
          ["SEVERITY", "CATEGORY", "FILE", "DETAIL"],
          findings.map((f) => [
            String(f.severity),
            String(f.category),
            String(f.file),
            String(f.detail).slice(0, 72),
          ]),
        ),
      );
    }
    return lines.join("\n");
  }

  if (
    cmd === "architecture" &&
    sub === "check" &&
    Array.isArray(r.violations)
  ) {
    const violations = r.violations as Rec[];
    const lines = [
      `${c.bold("Architecture check:")} ${badge(String(r.status))} (${r.rulesEvaluated} rules, ${violations.length} violations)`,
    ];
    if (violations.length) {
      lines.push(
        "",
        table(
          ["RULE", "FILE", "DETAIL"],
          violations.map((v) => [
            String(v.rule),
            String(v.file),
            String(v.detail).slice(0, 72),
          ]),
        ),
      );
    }
    return lines.join("\n");
  }

  return JSON.stringify(result, null, 2);
}
