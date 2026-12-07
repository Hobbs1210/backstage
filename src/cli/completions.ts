export const TOP_COMMANDS = [
  "scan",
  "doctor",
  "status",
  "validate",
  "init",
  "sync",
  "update",
  "rollback",
  "uninstall",
  "recover",
  "configure",
  "config",
  "registry",
  "plugins",
  "install",
  "dependencies",
  "skills",
  "profiles",
  "workflows",
  "tasks",
  "preview",
  "index",
  "search",
  "context",
  "contracts",
  "trace",
  "impact",
  "flow",
  "taint",
  "concurrency",
  "diagnostics",
  "simulate",
  "review",
  "verify-change",
  "feedback",
  "daemon",
  "map",
  "architecture",
  "audit-config",
  "savings",
  "memory",
  "notebook",
  "docs",
  "quality",
  "performance",
  "benchmark",
  "load-test",
  "security",
  "compliance",
  "accessibility",
  "hygiene",
  "spec",
  "readme",
  "adr",
  "hooks",
  "hook-dispatch",
  "ci",
  "mcp",
  "completions",
  "route",
  "engines",
  "agents",
  "research",
  "simulation",
  "tools",
  "codemode",
  "studio",
] as const;

const subcommands: Record<string, string[]> = {
  config: ["show", "diff", "validate"],
  registry: ["list", "inspect", "check-updates"],
  plugins: ["list", "plan", "install"],
  dependencies: ["stage"],
  skills: [
    "list",
    "presets",
    "inspect",
    "enable",
    "disable",
    "update",
    "status",
    "explain",
    "doctor",
    "plan-install",
    "verify",
  ],
  profiles: ["list", "detect", "inspect", "enable", "disable"],
  workflows: [
    "list",
    "list-tasks",
    "inspect",
    "start",
    "show",
    "note",
    "resume",
    "status",
    "approve",
    "complete",
    "cancel",
    "verify-approvals",
    "plan",
    "run",
    "runs",
    "explain",
    "advance",
  ],
  tasks: ["list", "show", "note"],
  preview: ["create", "serve"],
  index: [
    "build",
    "refresh",
    "status",
    "doctor",
    "watch",
    "enrich",
    "prune",
    "clear",
  ],
  contracts: ["list", "check"],
  daemon: ["start", "status", "stop"],
  feedback: ["record", "list"],
  map: ["architecture"],
  architecture: ["check"],
  memory: ["list", "query", "store", "delete"],
  notebook: ["list", "write"],
  docs: ["validate", "audit", "index", "search", "export", "diagram"],
  quality: ["plan", "run", "report"],
  performance: ["plan", "baseline", "compare", "report"],
  benchmark: ["list", "run", "routing"],
  "load-test": ["plan", "run", "report"],
  security: [
    "scan",
    "authorize",
    "authorizations",
    "assess",
    "import",
    "register",
  ],
  engines: ["list", "inspect", "validate"],
  agents: ["status", "capabilities", "doctor", "verify", "repair"],
  research: ["plan", "run", "sources", "cache"],
  simulation: [
    "providers",
    "plan",
    "run",
    "status",
    "cancel",
    "report",
    "compare",
  ],
  tools: ["list", "describe", "health", "execute"],
  codemode: ["run", "isolation"],
  studio: ["serve", "status", "stop"],
  review: ["record", "resolve", "findings", "gate"],
  compliance: ["frameworks", "inspect", "scan", "inventory", "evidence"],
  accessibility: ["scan", "criteria"],
  hygiene: ["scan", "plan", "rules", "tools", "evidence"],
  spec: [
    "status",
    "validate",
    "analyze",
    "rules",
    "init",
    "new",
    "archive",
    "recover",
    "evidence",
  ],
  readme: [
    "scan",
    "facts",
    "rules",
    "badges",
    "icons",
    "toc",
    "new",
    "sync",
    "evidence",
  ],
  adr: ["list", "new"],
  hooks: ["init", "agent-init", "agent-rollback"],
  ci: ["init"],
  mcp: ["serve"],
  completions: ["bash", "zsh", "fish", "pwsh"],
};

const helpMap: Record<string, string> = {
  init: `backstage init [--agent auto|codex,claude,...] [--profile p1,p2] [--interactive] [--apply] [--dry-run]
  Initialize Backstage managed instructions, skills, lockfile, and backstage.yaml.
  Use --agent auto to detect installed clients on PATH or in the repository.
  Use --interactive in a terminal for the guided onboarding wizard.`,
  sync: `backstage sync [--apply] [--dry-run]
  Reconcile managed client files with backstage.yaml and backstage.lock.`,
  update: `backstage update [--apply] [--dry-run]
  Show kit version delta and reconcile managed client files.`,
  rollback: `backstage rollback [--apply] [--approve DIGEST]
  Preview or revert the most recent managed transaction.`,
  uninstall: `backstage uninstall [--apply] [--approve DIGEST]
  Preview or remove Backstage-owned files and managed sections (retains backstage.yaml).`,
  doctor: `backstage doctor [--fix] [--apply] [--bundle] [--verbose]
  Inspect core runtimes, client probes, optional tools, .gitignore status, and dependencies.
  --fix lists actionable remediation commands (with --apply, ensures .backstage/ is in .gitignore).
  --bundle exports a redacted diagnostic snapshot under .backstage/diagnostics/.`,
  scan: `backstage scan [--workspace DIR] [--changed]
  Discover package boundaries, runtimes, lockfile-resolved versions, scripts, and profiles.`,
  validate: `backstage validate
  Validate backstage.yaml, backstage.lock against lock.schema.json, and confirm zero managed drift.`,
  skills: `backstage skills list | presets | inspect <name> | enable <name> | enable --preset <preset> | disable <name> | update
  Manage first-party Backstage skills or activate curated presets (starter, fullstack, backend, frontend-design, docs, security-ops, privacy, compliance, accessibility, hygiene, spec, readme).`,
  workflows: `backstage workflows list|list-tasks|inspect|start|show|note|resume|status|approve|complete|cancel|plan|run|runs|explain|advance
  Manage local tasks in .backstage/tasks/. Supports unique short UUID prefixes and @latest.
  Examples:
    backstage workflows start feature --scope "Parser" --criteria "Handles quotes"
    backstage workflows note @latest "Added edge-case test"
    backstage workflows complete @latest --evidence docs/check.md
  Design, architecture, and critical tasks need 'workflows approve' typed by a human at the
  controlling terminal (refused under AI clients, CI, or --non-interactive). Approval binds to
  HEAD and the working tree; critical tasks also need a passing quality run after approval.`,
  tasks: `backstage tasks list [--stage planned|approved|complete|cancelled] | show <id|@latest> | note <id|@latest> <text>
  List, inspect, or annotate project-local Backstage tasks.`,
  preview: `backstage preview create [--task ID] [--title TITLE] [--template form|dashboard|component|landing] [--apply]
  backstage preview serve [--task ID] [--port 4173]
  Create or serve a local loopback HTML design preview with live reload.`,
  index: `backstage index build|refresh|status|doctor|watch|prune|clear [--engine native|semantic|graph] [--rounds N] [--once] [--all]
  Manage bounded local search snapshots. 'watch' monitors file changes with debounced fs.watch.`,
  search: `backstage search <query> [--mode text|regex|structural|semantic|graph] [--path DIR] [--workspace DIR] [--limit 20]
  Search eligible project source with automatic secret exclusion.`,
  quality: `backstage quality plan|run|report [--workspace DIR] [--changed] [--history] [--approve DIGEST]
  Discover and run multi-ecosystem quality gates with redacted logs and history/flaky-gate tracking.`,
  security: `backstage security scan [--workspace DIR | --path DIR] [--limit 200]
  Read-only scan of eligible files for accidental secret filenames, private keys, tokens, and credentials.`,
  compliance: `backstage compliance frameworks | inspect <id> | scan | inventory | evidence [--framework gdpr,ccpa] [--workspace DIR] [--changed] [--limit 500]
  Read-only privacy, security-control, and license evidence mapped to framework controls (scope from compliance.frameworks).
  'evidence' writes a reviewer pack to .backstage/compliance/. Findings are engineering evidence, not legal advice.`,
  accessibility: `backstage accessibility scan | criteria [--standard wcag20|wcag21|wcag22] [--workspace DIR] [--changed] [--limit 500]
  Read-only WCAG checks over HTML, JSX, Vue, Svelte, Angular, Razor, and CSS, plus the manual tests every criterion still needs.`,
  hygiene: `backstage hygiene scan | plan | rules | tools | evidence [--check dead-code,dependencies,duplicates,migrations,debt] [--workspace DIR] [--changed] [--limit 500]
  Read-only dead code, dependency, duplication, migration-safety, and debt checks with upstream equivalents (knip, fallow, jscpd, Atlas, dotnet-unused).
  'plan' orders removal candidates into reviewed batches with a digest; 'evidence' writes a reviewer pack to .backstage/hygiene/.`,
  spec: `backstage spec status | validate | analyze | rules | init | new <change> | archive <change> | evidence [change] [--capability CAP] [--strict] [--apply --approve DIGEST]
  Read Backstage (specs/), OpenSpec (openspec/), and Spec Kit (.specify/, specs/NNN-feature) layouts in place.
  'validate' checks structure (requirements, scenarios, delta operations against the specs of record); 'analyze' checks
  consistency (clarification markers, placeholders, vague requirements, task coverage). 'new' and 'init' scaffold without
  overwriting; 'archive' merges deltas into the specs of record only with the previewed digest, journaled so a failure
  rolls back automatically and 'recover --apply' (or 'backstage recover --apply') rolls back an interrupted archive.`,
  readme: `backstage readme scan | facts | rules | badges | icons | toc [path] | new | sync [path] | evidence [--check structure,accuracy,badges,media,links,content] [--workspace DIR] [--changed] [--template minimal|standard|full] [--style flat|flat-square|plastic|for-the-badge|social] [--theme dark|light] [--perline N] [--apply --approve DIGEST]
  Offline README quality: structure, accuracy against manifests (scripts, make targets, package manager, license, runtime versions),
  shields.io badge and skill-icon URL validation, images and alt text, links and anchors, and prose. 'facts' lists evidence-backed
  project facts; 'badges' and 'icons' print badges and icon rows backed by that evidence; 'new' drafts a README from facts and never
  overwrites one; 'sync' refreshes <!-- backstage:readme:<name> --> blocks only with the previewed digest; 'evidence' writes a reviewer pack.`,
  adr: `backstage adr list | new "<title>" [--task ID|@latest] [--apply]
  List or scaffold sequentially numbered Architecture Decision Records under docs/adr/.`,
  hooks: `backstage hooks init [--hook pre-commit,pre-push] [--apply --approve DIGEST]
  backstage hooks agent-init [--mode enrich|nudge|consult-unlock|deny] [--apply --approve DIGEST]
  backstage hooks agent-rollback [--apply --approve DIGEST]
  Scaffold bounded Git hook checks in the hooks directory Git uses (core.hooksPath aware), or merge
  Claude Code lifecycle hooks into .claude/settings.json (only Backstage's own entries are replaced).`,
  ci: `backstage ci init [--ref COMMIT_SHA] [--apply]
  Scaffold .github/workflows/backstage-verify.yml with SHA-pinned actions and Backstage pinned to a commit.`,
  mcp: `backstage mcp serve [--project DIR]
  Start the read-only local stdio MCP server (tools, resources, and workflow prompts).`,
  daemon: `backstage daemon start|status|stop [--host 127.0.0.1] [--port 0] [--watch] [--dry-run]
  Manage the strictly loopback-only local daemon (Streamable HTTP /mcp, /v1/* REST, SSE, and offline Graph Explorer UI).`,
  simulate: `backstage simulate --file <path> --content <text> | --edits <json-file>
  Run read-only in-memory shadow edit simulation (broken callers, contracts, layer rules, approval digest).`,
  review: `backstage review [--base <ref>]
  Run deterministic graph-grounded PR review (verdict, risk score, blast radius, contracts, CODEOWNERS, missing co-change partners).`,
  "verify-change": `backstage verify-change [--base <ref>] [--symbol <name>]
  Verify post-edit symbol/diff safety (callers, contracts, architecture, targeted tests).`,
  flow: `backstage flow <from> <to> [--from <sym>] [--to <sym>]
  Trace CPG-lite dataflow and call paths between two symbols.`,
  taint: `backstage taint [--path <file>]
  Detect source-to-sink taint paths across indexed source files.`,
  concurrency: `backstage concurrency [--path <file>]
  Audit concurrency, synchronization, and unsafe call patterns.`,
  diagnostics: `backstage diagnostics [--path <file>]
  Collect operator-gated LSP compiler diagnostics and read-only quick-fix titles.`,
  feedback: `backstage feedback record --query <q> --symbol <id> [--vote 1|-1] | feedback list
  Record or list persistent hybrid search ranking feedback.`,
  completions: `backstage completions bash|zsh|fish|pwsh
  Generate shell tab-completion scripts.`,
};

helpMap.route = `backstage route <request> [--explain] [--json] [--engine ID] [--execution micro|quick|standard|advanced|comprehensive] [--apply]
  Deterministic routing: engines, execution profile, risk, skills, gates, simulation/research offers.
  --apply issues a task-scoped consultation receipt for workflow-required and strict hook modes.
  Example: backstage route "add an invoices endpoint" --explain`;
export function commandHelp(cmd: string): string {
  if (helpMap[cmd]) return helpMap[cmd];
  const subs = subcommands[cmd];
  if (subs)
    return `backstage ${cmd} ${subs.join("|")}\n  Run 'backstage --help' for all commands.`;
  return `Unknown command: ${cmd}. Run 'backstage --help'.`;
}

function levenshtein(a: string, b: string): number {
  const m = a.length,
    n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] =
        a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

export function suggest(
  input: string,
  candidates: readonly string[],
): string | null {
  let best: string | null = null;
  let bestDist = Infinity;
  const lower = input.toLowerCase();
  for (const cand of candidates) {
    const d = levenshtein(lower, cand.toLowerCase());
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  const threshold = Math.max(2, Math.floor(input.length / 2));
  return best && bestDist <= threshold ? best : null;
}

export function generateCompletions(
  shell: string,
  meta: {
    skills: string[];
    profiles: string[];
    registry: string[];
    frameworks: string[];
  },
): string {
  const cmds = TOP_COMMANDS.join(" ");
  if (shell === "bash") {
    return `# bash completion for backstage
_backstage_completions() {
  local cur prev cmd
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  cmd="\${COMP_WORDS[1]}"
  if [[ \${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "${cmds}" -- "\${cur}") )
    return 0
  fi
  case "\${cmd}" in
    skills) COMPREPLY=( $(compgen -W "list presets inspect enable disable update ${meta.skills.join(" ")}" -- "\${cur}") ) ;;
    profiles) COMPREPLY=( $(compgen -W "list detect inspect enable disable ${meta.profiles.join(" ")}" -- "\${cur}") ) ;;
    registry) COMPREPLY=( $(compgen -W "list inspect check-updates ${meta.registry.join(" ")}" -- "\${cur}") ) ;;
    workflows) COMPREPLY=( $(compgen -W "${subcommands.workflows.join(" ")}" -- "\${cur}") ) ;;
    docs) COMPREPLY=( $(compgen -W "${subcommands.docs.join(" ")}" -- "\${cur}") ) ;;
    quality) COMPREPLY=( $(compgen -W "${subcommands.quality.join(" ")}" -- "\${cur}") ) ;;
    index) COMPREPLY=( $(compgen -W "${subcommands.index.join(" ")}" -- "\${cur}") ) ;;
    compliance) COMPREPLY=( $(compgen -W "${subcommands.compliance.join(" ")} ${meta.frameworks.join(" ")}" -- "\${cur}") ) ;;
    accessibility) COMPREPLY=( $(compgen -W "${subcommands.accessibility.join(" ")}" -- "\${cur}") ) ;;
    hygiene) COMPREPLY=( $(compgen -W "${subcommands.hygiene.join(" ")}" -- "\${cur}") ) ;;
    spec) COMPREPLY=( $(compgen -W "${subcommands.spec.join(" ")}" -- "\${cur}") ) ;;
    readme) COMPREPLY=( $(compgen -W "${subcommands.readme.join(" ")}" -- "\${cur}") ) ;;
    completions) COMPREPLY=( $(compgen -W "bash zsh fish pwsh" -- "\${cur}") ) ;;
  esac
}
complete -F _backstage_completions backstage
`;
  }
  if (shell === "zsh") {
    return `#compdef backstage
_backstage() {
  local -a commands
  commands=(${TOP_COMMANDS.map((x) => `'${x}'`).join(" ")})
  if (( CURRENT == 2 )); then
    _describe 'command' commands
    return
  fi
  case "$words[2]" in
    skills) compadd list presets inspect enable disable update ${meta.skills.join(" ")} ;;
    profiles) compadd list detect inspect enable disable ${meta.profiles.join(" ")} ;;
    registry) compadd list inspect check-updates ${meta.registry.join(" ")} ;;
    workflows) compadd ${subcommands.workflows.join(" ")} ;;
    docs) compadd ${subcommands.docs.join(" ")} ;;
    quality) compadd ${subcommands.quality.join(" ")} ;;
    index) compadd ${subcommands.index.join(" ")} ;;
    compliance) compadd ${subcommands.compliance.join(" ")} ${meta.frameworks.join(" ")} ;;
    accessibility) compadd ${subcommands.accessibility.join(" ")} ;;
    hygiene) compadd ${subcommands.hygiene.join(" ")} ;;
    spec) compadd ${subcommands.spec.join(" ")} ;;
    readme) compadd ${subcommands.readme.join(" ")} ;;
    completions) compadd bash zsh fish pwsh ;;
  esac
}
compdef _backstage backstage
`;
  }
  if (shell === "fish") {
    const lines = [
      "# fish completion for backstage",
      ...TOP_COMMANDS.map(
        (cmd) => `complete -c backstage -n "__fish_use_subcommand" -a "${cmd}"`,
      ),
      ...Object.entries(subcommands).map(
        ([cmd, subs]) =>
          `complete -c backstage -n "__fish_seen_subcommand_from ${cmd}" -a "${subs.join(" ")}"`,
      ),
    ];
    return `${lines.join("\n")}\n`;
  }
  if (shell === "pwsh") {
    return `# PowerShell completion for backstage
Register-ArgumentCompleter -Native -CommandName backstage -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $commands = @(${TOP_COMMANDS.map((x) => `'${x}'`).join(", ")})
  $commands | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
    [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
  }
}
`;
  }
  throw Error(
    `Unsupported shell: ${shell}. Choose one of: bash, zsh, fish, pwsh`,
  );
}
