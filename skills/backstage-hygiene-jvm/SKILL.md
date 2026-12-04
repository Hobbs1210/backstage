---
name: backstage-hygiene-jvm
description: Find dead Java and Kotlin code - unreferenced private fields, methods, functions, and properties, disabled tests, and Kotlin TODO() left in production - while protecting Spring, JPA, Lombok, serialization, and DI members read by reflection; route Maven/Gradle dependency analysis to build tooling. Use for Java/Kotlin cleanup or unused-member and unused-dependency questions on the JVM.
---

# Find dead Java and Kotlin code

## When to use

Cleaning up Spring Boot, Android, Ktor, or plain JVM projects; reviewing disabled tests; or preparing JVM candidates for `backstage-hygiene-cleanup`.

## Procedure

1. Run `backstage hygiene scan --check dead-code,debt --json` and read `languages.jvm` plus findings for `unused-private-member`, `skipped-test` (`@Disabled`, `@Ignore`), and `debt-marker` (`TODO()`).
2. Files whose classes use Lombok, JPA/Hibernate, Spring stereotypes, Jackson/kotlinx serialization, `Serializable`, or Android `@Parcelize` are skipped, and any annotated member is kept, because frameworks read those members reflectively. Java serialization hooks (`serialVersionUID`, `readObject`, `writeReplace`, …) are never reported.
3. For each candidate, confirm with compiler-grade tooling: IntelliJ "Unused declaration" inspection, PMD `UnusedPrivateField`/`UnusedPrivateMethod`, detekt `UnusedPrivateMember`, or `-Xlint`/Kotlin compiler warnings. Check reflection (`getDeclaredMethod`, `@JsonProperty` on getters), annotation processors, and generated sources.
4. Dependencies are not analyzed statically (artifact coordinates do not map to packages). Use `mvn -q dependency:analyze` (used-undeclared and unused-declared) or the Gradle dependency-analysis plugin, and review their output with the owner.
5. Hand proven candidates to `backstage hygiene plan` and `backstage-hygiene-cleanup`, then run the full build and tests (`mvn verify` or `./gradlew check`).

## Gates and approvals

Read-only review. Maven and Gradle analysis runs the build lifecycle and plugins; run it only on trusted code and inside a reviewed quality gate. Never remove a public or package-private member from a library without the owner's decision.

## Evidence and exit criteria

Candidate list with inspection or PMD/detekt confirmation, reflection checks, dependency-analysis output, and build and test results after removal.

## Upstream and local fallback

- Pinned upstream reference: Built-in (no pinned JVM analyzer; use the project's own PMD, detekt, or IDE inspections).
- Local fallback: `backstage hygiene scan` reads Java and Kotlin sources offline and reports file-local private members only.
