import type { Issue } from "./rules";
import { dirOf, isGenerated, joinRel, stripComments } from "./source";

export interface DotnetReport {
  issues: Issue[];
  projects: number;
  packageReferences: number;
  projectReferences: number;
  notEvaluated: string[];
}

/** Build, test, analyzer, and versioning packages that never surface as namespaces (after dotnet-unused). */
const TOOLING =
  /^(?:Microsoft\.NET\.Test\.Sdk|xunit\.runner\..+|xunit\.analyzers|coverlet\..+|MSTest\.TestAdapter|NUnit3TestAdapter|NUnit\.Analyzers|Microsoft\.SourceLink\..+|MinVer|GitVersion.*|Nerdbank\.GitVersioning|runtime\..+|Microsoft\.NETCore\..+|Microsoft\.NETFramework\.ReferenceAssemblies.*|StyleCop\..+|SonarAnalyzer\..+|Roslynator\..+|Meziantou\.Analyzer|Microsoft\.CodeAnalysis\..*Analyzers|Microsoft\.VisualStudio\.Threading\.Analyzers|Microsoft\.AspNetCore\.App|Microsoft\.AspNetCore\.Mvc\.Razor\.RuntimeCompilation|Microsoft\.AspNetCore\.SpaProxy|Microsoft\.AspNetCore\.SpaServices\.Extensions|Microsoft\.EntityFrameworkCore\.(?:Design|Tools)|Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design|Fody|.+\.Fody|Microsoft\.Build\..+|Microsoft\.DotNet\..+|Microsoft\.Web\.LibraryManager\.Build)$/i;
const TOOLING_SUFFIX =
  /\.(?:analyzers?|sourcegenerators?|generators?|build|msbuild|targets|props|tasks|templates|design|tools)$/i;
/**
 * Build-only and test-infrastructure packages that are never "unused": analyzers
 * (any name ending in Analyzer(s) or containing `.Analyzers.`), SourceLink,
 * test SDKs, adapters, runners, loggers, and coverage collectors.
 */
const BUILD_ONLY =
  /analyzers?$|\.analyzers?\.|(?:^|\.)sourcelink(?:\.|$)|^(?:xunit\.runner\.visualstudio|xunit\.runner\.console|coverlet\.collector|coverlet\.msbuild|Microsoft\.NET\.Test\.Sdk|Microsoft\.TestPlatform(?:\..+)?|Microsoft\.CodeCoverage|Microsoft\.Testing\.(?:Platform|Extensions)(?:\..+)?|MSTest\.TestAdapter|MSTest\.Sdk|NUnit3TestAdapter|NUnit\.ConsoleRunner|JunitXml\.TestLogger|NunitXml\.TestLogger|GitHubActionsTestLogger|ReportGenerator|.+\.TestLogger|Nullable|PolySharp|IsExternalInit)$/i;
/**
 * Packages whose namespaces differ from the package ID. Matching is
 * case-insensitive; each entry lists namespaces whose use proves the package.
 */
const KNOWN_NAMESPACES: Record<string, string[]> = {
  xunit: ["Xunit"],
  "xunit.v3": ["Xunit"],
  "xunit.core": ["Xunit"],
  "xunit.assert": ["Xunit"],
  "xunit.extensibility.core": ["Xunit"],
  "xunit.extensibility.execution": ["Xunit"],
  "mstest.testframework": ["Microsoft.VisualStudio.TestTools.UnitTesting"],
  mstest: ["Microsoft.VisualStudio.TestTools.UnitTesting"],
  nunit: ["NUnit"],
  moq: ["Moq"],
  fluentassertions: ["FluentAssertions"],
  "hangfire.core": ["Hangfire"],
  "hangfire.aspnetcore": ["Hangfire"],
  "hangfire.sqlserver": ["Hangfire"],
  "hangfire.postgresql": ["Hangfire"],
  "swashbuckle.aspnetcore": ["Swashbuckle", "Microsoft.OpenApi"],
  "swashbuckle.aspnetcore.swaggergen": ["Swashbuckle", "Microsoft.OpenApi"],
  "swashbuckle.aspnetcore.swaggerui": ["Swashbuckle"],
  "swashbuckle.aspnetcore.annotations": ["Swashbuckle"],
  "humanizer.core": ["Humanizer"],
  humanizer: ["Humanizer"],
  "castle.core": ["Castle"],
  entityframework: ["System.Data.Entity"],
  epplus: ["OfficeOpenXml"],
  "selenium.webdriver": ["OpenQA.Selenium"],
  "selenium.support": ["OpenQA.Selenium"],
  "bouncycastle.cryptography": ["Org.BouncyCastle"],
  "portable.bouncycastle": ["Org.BouncyCastle"],
  "verify.xunit": ["VerifyXunit", "VerifyTests"],
  "verify.xunitv3": ["VerifyXunit", "VerifyTests"],
  "verify.nunit": ["VerifyNUnit", "VerifyTests"],
  "verify.mstest": ["VerifyMSTest", "VerifyTests"],
  "microsoft.azure.functions.worker": ["Microsoft.Azure.Functions.Worker"],
  "awssdk.core": ["Amazon"],
  "newtonsoft.json.bson": ["Newtonsoft.Json.Bson"],
  "system.data.sqlclient": ["System.Data.SqlClient"],
  "microsoft.data.sqlclient": ["Microsoft.Data.SqlClient"],
  "mysql.data": ["MySql.Data"],
  npgsql: ["Npgsql", "NpgsqlTypes"],
  "dapper.contrib": ["Dapper.Contrib", "Dapper"],
  "system.reactive": ["System.Reactive"],
  "google.protobuf": ["Google.Protobuf"],
  "grpc.aspnetcore": ["Grpc"],
  "grpc.net.client": ["Grpc"],
  mediatr: ["MediatR"],
  automapper: ["AutoMapper"],
  fluentvalidation: ["FluentValidation"],
  "fluentvalidation.aspnetcore": ["FluentValidation"],
  shouldly: ["Shouldly"],
  nsubstitute: ["NSubstitute"],
  bogus: ["Bogus"],
  autofixture: ["AutoFixture"],
  "autofixture.xunit2": ["AutoFixture"],
  "wiremock.net": ["WireMock"],
  testcontainers: ["Testcontainers", "DotNet.Testcontainers"],
};
/** Namespaces that prove a package is used: the known map, `AWSSDK.X` → `Amazon.X`, the ID, and its two-segment prefix. */
function namespacesFor(id: string) {
  const lower = id.toLowerCase();
  const out = new Set<string>(KNOWN_NAMESPACES[lower] ?? []);
  const aws = /^awssdk\.(.+)$/i.exec(id);
  if (aws) out.add(`Amazon.${aws[1]}`);
  out.add(id);
  const parts = id.split(".");
  if (parts.length >= 3) out.add(parts.slice(0, 2).join("."));
  return [...out];
}
/** Packages whose extension methods live in another namespace (DI, hosting, providers). */
const EXTENSION_STYLE =
  /^(?:Microsoft\.Extensions\..+|Microsoft\.AspNetCore\..+|Swashbuckle\..+|.+\.DependencyInjection(?:\..+)?|.+\.Extensions\.Microsoft\.DependencyInjection|.+\.AspNetCore(?:\..+)?|Microsoft\.EntityFrameworkCore\.(?:SqlServer|Sqlite|InMemory|Cosmos|Proxies|Relational)|Npgsql\.EntityFrameworkCore\.PostgreSQL|Pomelo\.EntityFrameworkCore\.MySql|Oracle\.EntityFrameworkCore|Serilog\.(?:Sinks|Enrichers|Settings|Formatting|Expressions)\..+|Serilog\.AspNetCore|OpenTelemetry\..+|Azure\.Extensions\..+|.+\.HealthChecks(?:\..+)?|MudBlazor\.ThemeManager)$/i;
const SERIALIZED =
  /\[(?:Serializable|DataContract|JsonObject|MessagePackObject|ProtoContract|StructLayout|Table|Entity|Owned)\b|:\s*(?:MonoBehaviour|ScriptableObject|ComponentBase|Window|UserControl|Page|Form)\b/;

function attr(tag: string, name: string) {
  return new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1];
}

export function analyzeDotnet(
  files: string[],
  read: (path: string) => string | null,
): DotnetReport {
  const issues: Issue[] = [];
  const notEvaluated: string[] = [];
  const projects = files.filter((f) => /\.(?:cs|fs|vb)proj$/i.test(f));
  if (!projects.length)
    return {
      issues,
      projects: 0,
      packageReferences: 0,
      projectReferences: 0,
      notEvaluated,
    };
  const projectDirs = projects.map(dirOf);
  const ownedBy = (f: string) =>
    projectDirs
      .filter((d) => d === "" || f.startsWith(`${d}/`))
      .sort((a, b) => b.length - a.length)[0];
  const rootNamespace = new Map<string, string>();
  for (const p of projects) {
    const text = read(p) ?? "";
    const ns =
      /<RootNamespace>\s*([^<\s]+)\s*<\/RootNamespace>/.exec(text)?.[1] ??
      /<AssemblyName>\s*([^<\s]+)\s*<\/AssemblyName>/.exec(text)?.[1] ??
      (p.split("/").pop() ?? p).replace(/\.\w+proj$/i, "");
    rootNamespace.set(p, ns);
  }
  const markup = files.filter((f) => /\.(?:xaml|axaml|razor|cshtml)$/i.test(f));
  let packageReferences = 0;
  let projectReferences = 0;
  for (const p of projects) {
    if (!p.endsWith(".csproj")) continue;
    const text = read(p) ?? "";
    const dir = dirOf(p);
    const sources = files.filter(
      (f) =>
        /\.(?:cs|razor|cshtml)$/i.test(f) &&
        ownedBy(f) === dir &&
        !/(?:^|\/)(?:bin|obj)\//.test(f),
    );
    const evidence = new Set<string>();
    const corpus: string[] = [];
    for (const f of sources) {
      const src = read(f) ?? "";
      corpus.push(src);
      for (const m of src.matchAll(
        /^\s*(?:global\s+)?using\s+(?:static\s+)?(?:\w+\s*=\s*)?([\w.]+)\s*;|^\s*@using\s+(?:static\s+)?([\w.]+)/gm,
      ))
        evidence.add(m[1] ?? m[2]);
      for (const m of src.matchAll(
        /(?:global::)?\b([A-Z]\w*(?:\.[A-Z]\w*)+)\b/g,
      ))
        evidence.add(m[1]);
    }
    for (const m of text.matchAll(/<Using\s+Include="([^"]+)"/gi))
      evidence.add(m[1]);
    const all = corpus.join("\n");
    const allLower = all.toLowerCase();
    // C# namespaces are case-sensitive, but package IDs are not (xunit vs Xunit),
    // so evidence is compared case-insensitively.
    const lowered = [...evidence].map((e) => e.toLowerCase());
    const used = (ns: string) => {
      const n = ns.toLowerCase();
      return lowered.some((e) => e === n || e.startsWith(`${n}.`));
    };
    const sdk = /<Project\s+[^>]*Sdk\s*=/.test(text);
    const lineOf = (idx: number) => text.slice(0, idx).split("\n").length;
    for (const m of text.matchAll(
      /<PackageReference\b([^>]*?)(\/>|>([\s\S]*?)<\/PackageReference>)/g,
    )) {
      const tag = `${m[1]} ${m[3] ?? ""}`;
      const id = attr(m[1], "Include");
      if (!id) continue;
      packageReferences++;
      if (
        TOOLING.test(id) ||
        TOOLING_SUFFIX.test(id) ||
        BUILD_ONLY.test(id) ||
        EXTENSION_STYLE.test(id)
      )
        continue;
      // Any PrivateAssets or analyzer output marks a build-time dependency.
      if (/PrivateAssets|OutputItemType\s*=\s*"Analyzer"/i.test(tag)) continue;
      const include =
        /IncludeAssets\s*=\s*"([^"]*)"|<IncludeAssets>([^<]*)</i.exec(tag);
      if (include && !/compile|all/i.test(include[1] ?? include[2] ?? ""))
        continue;
      const candidates = namespacesFor(id);
      if (candidates.some(used)) continue;
      if (
        candidates.some((c) =>
          new RegExp(`\\b${c.toLowerCase().replace(/\./g, "\\.")}\\b`).test(
            allLower,
          ),
        )
      )
        continue;
      issues.push({
        rule: "unused-package-reference",
        path: p,
        line: lineOf(m.index ?? 0),
        symbol: id,
        message: `PackageReference '${id}' has no matching namespace in this project's C#/Razor sources`,
      });
    }
    for (const m of text.matchAll(
      /<ProjectReference\b([^>]*?)(\/>|>([\s\S]*?)<\/ProjectReference>)/g,
    )) {
      const include = attr(m[1], "Include");
      if (!include) continue;
      projectReferences++;
      const tag = `${m[1]} ${m[3] ?? ""}`;
      if (
        /OutputItemType\s*=\s*"Analyzer"|ReferenceOutputAssembly\s*=\s*"false"/i.test(
          tag,
        )
      )
        continue;
      const target = joinRel(dir, include.replace(/\\/g, "/"));
      const ns =
        rootNamespace.get(target) ??
        (target.split("/").pop() ?? target).replace(/\.\w+proj$/i, "");
      if (
        used(ns) ||
        new RegExp(`\\b${ns.toLowerCase().replace(/\./g, "\\.")}\\b`).test(
          allLower,
        )
      )
        continue;
      issues.push({
        rule: "unused-project-reference",
        path: p,
        line: lineOf(m.index ?? 0),
        symbol: include,
        message: `ProjectReference '${include}' (namespace ${ns}) is never imported or qualified in this project`,
      });
    }
    for (const m of text.matchAll(/<Compile\s+Remove="([^"*?]+\.cs)"/g)) {
      const target = joinRel(dir, m[1].replace(/\\/g, "/"));
      if (files.includes(target))
        issues.push({
          rule: "orphaned-source-file",
          path: target,
          line: 1,
          message: `${p} removes this file from compilation`,
        });
    }
    if (!sdk) {
      const included = new Set(
        [...text.matchAll(/<Compile\s+Include="([^"]+)"/g)].map((x) =>
          joinRel(dir, x[1].replace(/\\/g, "/")),
        ),
      );
      if (included.size)
        for (const f of sources)
          if (f.endsWith(".cs") && !included.has(f))
            issues.push({
              rule: "orphaned-source-file",
              path: f,
              line: 1,
              message: `Legacy project ${p} does not include this file in <Compile>`,
            });
    }
    // Private members referenced nowhere else in a non-partial file.
    const projectMarkup = markup
      .filter((f) => ownedBy(f) === dir)
      .map((f) => read(f) ?? "")
      .join("\n");
    for (const f of sources) {
      if (!f.endsWith(".cs") || /(?:^|\/)Migrations\//.test(f)) continue;
      const raw = read(f) ?? "";
      if (
        isGenerated(f, raw) ||
        /\bpartial\b/.test(raw) ||
        SERIALIZED.test(raw)
      )
        continue;
      const code = stripComments(raw, "c");
      const lines = code.split("\n");
      const decl =
        /^\s*private\s+(?:(?:static|readonly|volatile|async|unsafe|extern|new|const)\s+)*(?!class\b|struct\b|record\b|interface\b|enum\b|delegate\b|event\b)[\w<>[\],.?() ]+?\s+(@?\w+)\s*(?:<[^>]*>)?\s*(\(|=|;|\{|=>)/;
      for (let i = 0; i < lines.length; i++) {
        const m = decl.exec(lines[i]);
        if (!m) continue;
        const name = m[1].replace(/^@/, "");
        if (
          /^(?:Main|Dispose|Finalize|ShouldSerialize\w*|Reset\w+|OnValidate|Validate)$/.test(
            name,
          )
        )
          continue;
        if (/^\s*\[/.test(lines[i - 1] ?? "") || /\]\s*private/.test(lines[i]))
          continue;
        const count =
          code.match(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "g"))?.length ??
          0;
        if (count !== 1) continue;
        if (new RegExp(`\\b${name}\\b`).test(projectMarkup)) continue;
        issues.push({
          rule: "unused-private-member",
          path: f,
          line: i + 1,
          symbol: name,
          message: `Private ${m[2] === "(" ? "method" : "member"} '${name}' is never referenced in this file`,
        });
      }
    }
  }
  notEvaluated.push(
    ".NET: unused types, public/internal members, unused usings, and reflection/DI/serializer use need Roslyn (dotnet-unused or IDE0005/IDE0051/IDE0052 analyzers); only project files and file-local private members were checked.",
  );
  return {
    issues,
    projects: projects.length,
    packageReferences,
    projectReferences,
    notEvaluated,
  };
}
