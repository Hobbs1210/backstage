import { isTestPath } from "../compliance/common";
import type { Issue } from "./rules";
import {
  commentStyleFor,
  dirOf,
  extensionOf,
  isGenerated,
  joinRel,
  LANGUAGE,
  stripComments,
} from "./source";

export interface DebtReport {
  issues: Issue[];
  markers: Record<"TODO" | "FIXME" | "HACK" | "XXX", number>;
  topMarkerFiles: { path: string; count: number }[];
  envExamples: string[];
  notEvaluated: string[];
}

const CODE_LINE =
  /[;{}]\s*$|^\s*(?:const|let|var|return|if\s*\(|else\b|for\s*\(|while\s*\(|function\b|import\s|export\s|def\s|class\s|public\s|private\s|await\s|print\(|console\.|self\.|this\.|#include|using\s)|[=!]==|=>|^\s*[\w.$[\]]+\s*=\s*[^=]|^\s*[\w.$]+\([^)]*\)\s*;?\s*$/;
const NOT_CODE =
  /\b(?:TODO|FIXME|NOTE|HACK|XXX|eslint|@ts-|prettier|noqa|pragma|type:\s*ignore|biome-ignore|istanbul|c8|jscpd|backstage-|region|endregion|SPDX|Copyright|license)\b/i;
const ENV_EXAMPLES = [
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
  "example.env",
  ".env.defaults",
];

interface DebtCheck {
  rule: string;
  re: RegExp;
  message: string;
  testOnly?: boolean;
  prodOnly?: boolean;
  symbol?: string;
}
/** Per-language leftovers, matched against comment- and literal-masked lines. */
const DEBT_CHECKS: Record<string, DebtCheck[]> = {
  javascript: [
    {
      rule: "focused-test",
      testOnly: true,
      re: /(?<![\w$.])(?:describe|it|test|context|suite|bench)\.only\s*\(|(?<![\w$.])(?:fdescribe|fit|ftest)\s*\(/,
      message:
        "Focused test (.only/fit/fdescribe) makes the suite run a subset",
    },
    {
      rule: "skipped-test",
      testOnly: true,
      re: /(?<![\w$.])(?:describe|it|test|context|suite)\.(?:skip|todo)\s*\(|(?<![\w$.])x(?:it|describe|test)\s*\(/,
      message: "Skipped or todo test",
    },
    {
      rule: "debug-statement",
      re: /^\s*debugger\s*;?\s*$/,
      message: "debugger statement",
    },
  ],
  python: [
    {
      rule: "debug-statement",
      re: /\bbreakpoint\s*\(\s*\)|\b(?:i?pdb|pudb|ipdb)\.set_trace\s*\(/,
      message: "Debugger breakpoint call",
    },
    {
      rule: "skipped-test",
      re: /^\s*@(?:pytest\.mark\.skip|unittest\.skip)\b/,
      message: "Skipped test",
    },
  ],
  csharp: [
    {
      rule: "debug-statement",
      re: /\bDebugger\.(?:Break|Launch)\s*\(/,
      message: "Debugger.Break/Launch call",
    },
    {
      rule: "skipped-test",
      re: /\[(?:Fact|Theory|Test|TestMethod)\s*\([^)]*\bSkip\s*=|\[Ignore\b/,
      message: "Skipped test",
    },
  ],
  rust: [
    { rule: "debug-statement", re: /\bdbg!\s*\(/, message: "dbg! macro" },
    { rule: "skipped-test", re: /#\[ignore\b/, message: "Ignored test" },
    {
      rule: "debt-marker",
      prodOnly: true,
      re: /\b(?:todo|unimplemented)!\s*\(/,
      message: "todo!/unimplemented! panics at runtime",
      symbol: "todo!",
    },
  ],
  go: [
    {
      rule: "skipped-test",
      testOnly: true,
      re: /\bt\.Skip(?:Now|f)?\s*\(|\b(?:PIt|PDescribe|PContext|XIt|XDescribe|XContext)\s*\(/,
      message: "Skipped test",
    },
    {
      rule: "focused-test",
      testOnly: true,
      re: /\b(?:FIt|FDescribe|FContext|FWhen|FEntry|FDescribeTable|FSpecify)\s*\(/,
      message: "Focused Ginkgo spec makes the suite run a subset",
    },
  ],
  ruby: [
    {
      rule: "debug-statement",
      re: /\bbinding\.(?:pry|irb)\b|\bbyebug\b|^\s*debugger\b/,
      message: "Debugger breakpoint (pry/irb/byebug)",
    },
    {
      rule: "focused-test",
      testOnly: true,
      re: /(?<![\w.])(?:fit|fdescribe|fcontext|fspecify|fexample|fscenario|ffeature)[\s(]|,\s*(?::focus\b|focus:\s*true)/,
      message: "Focused RSpec example makes the suite run a subset",
    },
    {
      rule: "skipped-test",
      testOnly: true,
      re: /(?<![\w.])(?:xit|xdescribe|xcontext|xspecify|xexample|xscenario)[\s(]|^\s*(?:skip|pending)\b/,
      message: "Skipped or pending example",
    },
  ],
  php: [
    {
      rule: "debug-statement",
      re: /(?<![\w>:$\\])(?:var_dump|dd|dump|xdebug_break|ray)\s*\(/,
      message: "Debug dump call (var_dump/dd/dump)",
    },
    {
      rule: "skipped-test",
      testOnly: true,
      re: /\$this->mark(?:TestSkipped|TestIncomplete)\s*\(/,
      message: "Skipped or incomplete test",
    },
  ],
  java: [
    {
      rule: "skipped-test",
      testOnly: true,
      re: /@(?:Disabled|Ignore)\b/,
      message: "Disabled test",
    },
  ],
  kotlin: [
    {
      rule: "skipped-test",
      testOnly: true,
      re: /@(?:Disabled|Ignore)\b/,
      message: "Disabled test",
    },
    {
      rule: "debt-marker",
      prodOnly: true,
      re: /(?<![\w.])TODO\s*\(/,
      message: "TODO() throws NotImplementedError at runtime",
      symbol: "TODO()",
    },
  ],
  elixir: [
    {
      rule: "debug-statement",
      re: /\bIEx\.pry\b|(?<![\w.])dbg\s*\(/,
      message: "IEx.pry/dbg breakpoint",
    },
    {
      rule: "skipped-test",
      testOnly: true,
      re: /@(?:module)?tag\s+(?::skip\b|skip:)/,
      message: "Skipped test",
    },
  ],
  swift: [
    {
      rule: "skipped-test",
      testOnly: true,
      re: /\bXCTSkip(?:If|Unless)?\s*\(/,
      message: "Skipped test",
    },
  ],
  dart: [
    {
      rule: "debug-statement",
      re: /(?<![\w.])debugger\s*\(/,
      message: "debugger() call",
    },
    {
      rule: "skipped-test",
      testOnly: true,
      re: /\bskip:\s*(?:true|["'])/,
      message: "Skipped test",
    },
  ],
};

export function analyzeDebt(
  files: string[],
  read: (path: string) => string | null,
  readOutside: (path: string) => string | null,
): DebtReport {
  const issues: Issue[] = [];
  const markers = { TODO: 0, FIXME: 0, HACK: 0, XXX: 0 };
  const perFile = new Map<string, number>();
  const sources = files.filter(
    (f) => LANGUAGE[extensionOf(f)] && !f.endsWith(".d.ts"),
  );
  for (const f of sources) {
    const raw = read(f);
    if (raw === null || isGenerated(f, raw)) continue;
    const style = commentStyleFor(f);
    const code = stripComments(raw, style);
    const rawLines = raw.split("\n");
    const codeLines = code.split("\n");
    // Literal contents blanked so patterns inside strings (fixtures, messages) never match.
    const maskedLines = stripComments(raw, style, true).split("\n");
    const lang = LANGUAGE[extensionOf(f)];
    const test =
      isTestPath(f) ||
      /\.(?:test|spec)\.[a-z]+$|_test\.(?:go|py|exs|dart)$|(?:^|\/)test_[^/]+\.py$|_spec\.rb$|Tests?\.(?:cs|java|kt|php|swift)$|(?:^|\/)src\/test\//.test(
        f,
      );
    for (let i = 0; i < codeLines.length; i++) {
      const line = maskedLines[i] ?? "";
      const commentFree = codeLines[i] ?? "";
      for (const check of DEBT_CHECKS[lang] ?? []) {
        if ((check.testOnly && !test) || (check.prodOnly && test)) continue;
        if (!check.re.test(line)) continue;
        issues.push({
          rule: check.rule,
          path: f,
          line: i + 1,
          message: check.message,
          ...(check.symbol ? { symbol: check.symbol } : {}),
        });
      }
      // Comment text = characters blanked by stripComments.
      if (rawLines[i] !== commentFree) {
        const first = [...rawLines[i]].findIndex(
          (c, k) => c !== commentFree[k],
        );
        const comment = rawLines[i].slice(Math.max(0, first));
        for (const m of comment.matchAll(/\b(TODO|FIXME|HACK|XXX)\b/g)) {
          const tag = m[1] as keyof typeof markers;
          markers[tag]++;
          perFile.set(f, (perFile.get(f) ?? 0) + 1);
          if (tag !== "TODO")
            issues.push({
              rule: "debt-marker",
              path: f,
              line: i + 1,
              symbol: tag,
              message: `${tag}: ${
                comment
                  .slice((m.index ?? 0) + tag.length)
                  .replace(/^[\s:(-]+/, "")
                  .slice(0, 80) || "(no description)"
              }`,
            });
        }
      }
    }
    // Commented-out code: runs of 3+ single-line comments that mostly parse as code.
    const prefix =
      style === "hash"
        ? /^\s*#(?![!#])\s?(.*)$/
        : style === "sql"
          ? /^\s*--\s?(.*)$/
          : /^\s*\/\/(?!\/)\s?(.*)$/;
    let run: { start: number; lines: string[] } | null = null;
    const flush = () => {
      if (run && run.lines.length >= 3) {
        const isCode = (l: string) => CODE_LINE.test(l) && !NOT_CODE.test(l);
        const codeish = run.lines.filter(isCode).length;
        const first = run.lines.findIndex(isCode);
        const last =
          run.lines.length - 1 - [...run.lines].reverse().findIndex(isCode);
        if (
          codeish >= Math.max(3, Math.ceil(run.lines.length * 0.6)) &&
          run.start > (style === "hash" ? 2 : 0)
        )
          issues.push({
            rule: "commented-out-code",
            path: f,
            line: run.start + first,
            endLine: run.start + last,
            message: `${last - first + 1} consecutive commented-out lines`,
          });
      }
      run = null;
    };
    for (let i = 0; i < rawLines.length; i++) {
      const m = prefix.exec(rawLines[i]);
      if (m?.[1].trim()) {
        if (!run) run = { start: i + 1, lines: [] };
        run.lines.push(m[1]);
      } else flush();
    }
    flush();
  }
  // Documented env vars that nothing reads.
  const envExamples: string[] = [];
  const dirs = new Set([
    "",
    ...files
      .filter((f) =>
        /(?:^|\/)package\.json$|(?:^|\/)pyproject\.toml$|\.csproj$|(?:^|\/)go\.mod$/.test(
          f,
        ),
      )
      .map(dirOf),
  ]);
  const corpusFiles = files.filter(
    (f) => !ENV_EXAMPLES.some((e) => f.endsWith(e)),
  );
  let corpus: string | null = null;
  for (const dir of dirs)
    for (const name of ENV_EXAMPLES) {
      const rel = joinRel(dir, name);
      const text = files.includes(rel) ? read(rel) : readOutside(rel);
      if (text === null) continue;
      envExamples.push(rel);
      corpus ??= corpusFiles.map((f) => read(f) ?? "").join("\n");
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const key = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(
          lines[i],
        )?.[1];
        if (!key) continue;
        const variants = [
          key,
          key.toLowerCase(),
          key.replace(/__/g, ":"),
          key.toLowerCase().replace(/_/g, "."),
          key.split("__").pop() as string,
        ];
        if (
          variants.some((v) =>
            new RegExp(
              `(?<![\\w$])${v.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&")}(?![\\w$])`,
            ).test(corpus as string),
          )
        )
          continue;
        issues.push({
          rule: "unused-env-var",
          path: rel,
          line: i + 1,
          symbol: key,
          message: `'${key}' is documented in ${name} but never read in source or configuration`,
        });
      }
    }
  return {
    issues,
    markers,
    topMarkerFiles: [...perFile]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([path, count]) => ({ path, count })),
    envExamples,
    notEvaluated: [
      "Dead feature flags need flag-store state per environment and owner confirmation; flag retirement is not automated.",
      "Orphaned assets, i18n keys, and CSS selectors are not evaluated (computed names defeat static matching).",
    ],
  };
}
