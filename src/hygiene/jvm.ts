import type { Issue } from "./rules";
import { isGenerated, stripComments } from "./source";

export interface JvmReport {
  issues: Issue[];
  files: number;
  notEvaluated: string[];
}

/** Class-level annotations that generate accessors or bind members reflectively. */
const REFLECTIVE =
  /@(?:Data|Getter|Setter|Value|Builder|AllArgsConstructor|RequiredArgsConstructor|ToString|EqualsAndHashCode|Entity|Embeddable|MappedSuperclass|Document|Table|Serializable|JsonClass|Parcelize|Configuration|ConfigurationProperties|Component|Service|Repository|Controller|RestController|Mapper)\b|\bimplements\s+[\w.,\s<>]*\bSerializable\b|:\s*[\w.<>, ]*\bSerializable\b/;
const JAVA_DECL =
  /^\s*private\s+(?:(?:static|final|transient|volatile|synchronized|native|strictfp)\s+)*(?:<[^>]+>\s+)?(?!class\b|interface\b|enum\b|record\b)[\w<>[\],.? ]+?\s+([A-Za-z_$][\w$]*)\s*(\(|=|;)/;
const KOTLIN_DECL =
  /^\s*private\s+(?:(?:const|lateinit|inline|suspend|tailrec|operator|infix|external|override|open|data)\s+)*(fun|val|var)\s+(?:<[^>]+>\s*)?(?:[\w.<>?]+\.)?([A-Za-z_][\w]*)/;
const JAVA_HOOKS =
  /^(?:serialVersionUID|serialPersistentFields|readObject|writeObject|readResolve|writeReplace|readObjectNoData|main)$/;

/**
 * Java and Kotlin: private members with no other reference in their file.
 * Files whose classes use Lombok, JPA, Spring stereotypes, or serialization
 * are skipped because those members are read reflectively.
 */
export function analyzeJvm(
  files: string[],
  read: (path: string) => string | null,
): JvmReport {
  const issues: Issue[] = [];
  const sources = files.filter(
    (f) => /\.(?:java|kt)$/.test(f) && !/(?:^|\/)(?:build|generated)\//.test(f),
  );
  for (const f of sources) {
    const raw = read(f);
    if (raw === null || isGenerated(f, raw) || REFLECTIVE.test(raw)) continue;
    const code = stripComments(raw, "c");
    const kotlin = f.endsWith(".kt");
    const className = /(?:class|object|interface|enum)\s+([A-Za-z_]\w*)/.exec(
      code,
    )?.[1];
    const lines = code.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const m = kotlin ? KOTLIN_DECL.exec(lines[i]) : JAVA_DECL.exec(lines[i]);
      if (!m) continue;
      const name = kotlin ? m[2] : m[1];
      const kind = kotlin
        ? m[1] === "fun"
          ? "function"
          : "property"
        : m[2] === "("
          ? "method"
          : "field";
      if (!kotlin && (JAVA_HOOKS.test(name) || name === className)) continue;
      if (/@\w/.test(lines[i]) || /^\s*@/.test(lines[i - 1] ?? "")) continue;
      // Kotlin string templates (`"$name"`, `"${name}"`) are uses; `$` is not
      // an identifier character there, so only word characters bound a name.
      const count =
        code.match(
          kotlin
            ? new RegExp(`(?<!\\w)${name}(?!\\w)`, "g")
            : new RegExp(
                `(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`,
                "g",
              ),
        )?.length ?? 0;
      if (count !== 1) continue;
      issues.push({
        rule: "unused-private-member",
        path: f,
        line: i + 1,
        symbol: name,
        message: `Private ${kind} '${name}' is never referenced in this file`,
      });
    }
  }
  return {
    issues,
    files: sources.length,
    notEvaluated: sources.length
      ? [
          "Java/Kotlin: package-private and public members, unused classes, and Maven/Gradle dependency usage need the compiler or build tooling (IntelliJ inspections, PMD UnusedPrivateMethod, detekt UnusedPrivateMember, mvn dependency:analyze, Gradle dependency-analysis).",
        ]
      : [],
  };
}
