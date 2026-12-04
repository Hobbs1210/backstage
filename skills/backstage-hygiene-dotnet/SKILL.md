---
name: backstage-hygiene-dotnet
description: Find unused .NET code and references - NuGet PackageReferences and ProjectReferences with no namespace usage, files excluded from compilation, unreferenced private members, and unused usings and types via Roslyn analyzers - while protecting reflection, DI, serialization, XAML, and Razor bindings. Use for C#/.NET cleanup, unused NuGet packages, or dotnet-unused questions.
---

# Find unused .NET code and packages

## When to use

Cleaning up C#, ASP.NET Core, Blazor, MAUI, or WPF solutions; trimming NuGet references; or preparing .NET removal candidates for `backstage-hygiene-cleanup`.

## Procedure

1. Confirm projects and target frameworks with `backstage scan --json`, then run `backstage hygiene scan --check dead-code,dependencies --json` and read `dotnet` plus findings for `unused-package-reference`, `unused-project-reference`, `orphaned-source-file`, and `unused-private-member`.
2. Package matching is case-insensitive and knows packages whose namespace differs from their ID (`xunit` → `Xunit`, `MSTest.TestFramework` → `Microsoft.VisualStudio.TestTools.UnitTesting`, `Hangfire.Core` → `Hangfire`, `AWSSDK.*` → `Amazon.*`); test infrastructure (test SDK, adapters, runners, coverage collectors), analyzers, SourceLink, and any reference with `PrivateAssets` are never reported. Treat package and project findings as leads: packages can contribute extension methods in other namespaces, MSBuild targets, analyzers, content files, or runtime assemblies loaded by configuration. Check `appsettings*.json`, `Directory.Build.props`, `Directory.Packages.props`, global usings, and `InternalsVisibleTo` before deciding.
3. Get compiler-grade evidence for members and usings: build with `EnforceCodeStyleInBuild=true` and IDE0005 (usings), IDE0051 (unused private members), and IDE0052 (unread private members) raised to warnings, or run `dotnet-unused <solution.sln> --format json --output .backstage/hygiene/dotnet-unused.json --unused-packages` when installed. Keep `--exclude-public` (the default) for libraries.
4. Protect indirect use before any removal: reflection and `dynamic`, DI assembly scanning, serializers (`[JsonPropertyName]`, `[DataMember]`), EF Core conventions, ASP.NET controllers and minimal API handlers, XAML and Razor bindings, source generators (MVVM `[RelayCommand]`, `LoggerMessage`), test framework attributes, and `[UsedImplicitly]`/`[Preserve]`.
5. Remove packages with `dotnet remove package` inside a reviewed `hygiene-cleanup` batch and verify `dotnet build` and `dotnet test` for every target framework.

## Gates and approvals

Read-only review. Loading a solution with dotnet-unused or Roslyn runs MSBuild logic, analyzers, and source generators, so run it only on trusted code; never use `dotnet-unused --fix` outside a reviewed batch.

## Evidence and exit criteria

Candidate list with analyzer or dotnet-unused confirmation, indirect-use checks, and build and test results per target framework after removal.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect dotnet-unused` (upstream content stays in its source repository).
- Local fallback: `backstage hygiene scan` parses csproj files and C# sources offline (namespace evidence, tooling skip-lists, file-local private members) without running MSBuild.
