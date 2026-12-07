import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Confidence } from "../compliance/common";
import { scoped } from "../core/io";
import { run } from "../core/process";
import type { Issue } from "./rules";
import { dirOf, joinRel, readJsonc } from "./source";

export type Dialect = "postgres" | "mysql" | "sqlite" | "sqlserver" | "unknown";
export type MigrationFormat =
  | "atlas"
  | "golang-migrate"
  | "goose"
  | "flyway"
  | "dbmate"
  | "liquibase"
  | "prisma"
  | "drizzle"
  | "sql"
  | "ef-core"
  | "rails"
  | "django"
  | "alembic"
  | "knex"
  | "liquibase-changelog"
  | "diesel"
  | "laravel"
  | "ecto"
  | "goose-go"
  | "doctrine";

export interface MigrationOptions {
  dialect?: Exclude<Dialect, "unknown">;
  paths?: string[];
  /** Working-tree changes (git status), used for edited and out-of-order checks. */
  worktree: Set<string>;
}

export interface MigrationReport {
  issues: Issue[];
  directories: {
    path: string;
    format: MigrationFormat;
    files: number;
    atlasSum: "verified" | "mismatch" | "missing" | "absent" | "unverified";
  }[];
  dialect: Dialect;
  dialectSource: string;
  statements: number;
  notEvaluated: string[];
}

const SQL_DIR =
  /(?:^|\/)(?:migrations?|migrate|schema[-_]?migrations|flyway|changelogs?|supabase\/migrations|prisma\/migrations|drizzle|db\/sql|sql\/migrations|sql)(?:\/|$)/i;
/** A string literal in most host languages; the content is the first defined group. */
const STR = String.raw`(?:"""([\s\S]*?)"""|'''([\s\S]*?)'''|@"((?:[^"]|"")*)"|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|\x60([^\x60]*)\x60)`;
const sqlCall = (prefix: string) => new RegExp(`${prefix}${STR}`, "g");
const cutAt = (re: RegExp) => (t: string) => {
  const i = t.search(re);
  return i === -1 ? t : t.slice(0, i);
};

const ORM_FILES: {
  format: MigrationFormat;
  path: RegExp;
  /** Returns the forward (up) portion of the file so rollback code is not linted. */
  forward: (text: string) => string;
  ops: [RegExp, string, string][];
  /** Calls whose string argument is raw SQL to lint statically. */
  sql?: RegExp;
}[] = [
  {
    format: "laravel",
    path: /(?:^|\/)database\/migrations\/[^/]+\.php$/,
    forward: cutAt(/function\s+down\s*\(/),
    ops: [
      [
        /Schema::drop(?:IfExists)?\s*\(/g,
        "migration-drop-table",
        "Schema::drop",
      ],
      [/->dropColumn\s*\(/g, "migration-drop-column", "dropColumn"],
      [/->renameColumn\s*\(/g, "migration-rename-column", "renameColumn"],
      [/Schema::rename\s*\(/g, "migration-rename-table", "Schema::rename"],
      [
        /->drop(?:Foreign|Primary|Unique)\s*\(/g,
        "migration-drop-constraint",
        "drop constraint",
      ],
      [/->change\s*\(\s*\)/g, "migration-type-change", "column change()"],
    ],
    sql: sqlCall(String.raw`DB::(?:statement|unprepared)\s*\(\s*`),
  },
  {
    format: "doctrine",
    path: /(?:^|\/)migrations\/Version\d+\.php$/,
    forward: cutAt(/function\s+down\s*\(/),
    ops: [],
    sql: sqlCall(String.raw`addSql\s*\(\s*`),
  },
  {
    format: "ecto",
    path: /(?:^|\/)priv\/repo\/migrations\/[^/]+\.exs$/,
    forward: cutAt(/\bdef\s+down\b/),
    ops: [
      [
        /\bdrop(?:_if_exists)?\s+table\s*\(/g,
        "migration-drop-table",
        "drop table",
      ],
      [/^\s*remove(?:_if_exists)?\s+:/gm, "migration-drop-column", "remove"],
      [
        /\brename\s+table\s*\([^)]*\)\s*,\s*to:\s*table/g,
        "migration-rename-table",
        "rename table",
      ],
      [
        /\brename\s+table\s*\([^)]*\)\s*,\s*:\w+\s*,\s*to:/g,
        "migration-rename-column",
        "rename column",
      ],
      [/^\s*modify\s+:/gm, "migration-type-change", "modify"],
      [
        /\bdrop(?:_if_exists)?\s+constraint\s*\(/g,
        "migration-drop-constraint",
        "drop constraint",
      ],
    ],
    sql: sqlCall(String.raw`\bexecute\s*\(?\s*`),
  },
  {
    format: "goose-go",
    path: /(?:^|\/)migrations?\/\d+_[^/]+\.go$/,
    forward: cutAt(/func\s+[Dd]own/),
    ops: [],
    sql: sqlCall(String.raw`\.Exec(?:Context)?\s*\(\s*(?:ctx\s*,\s*)?`),
  },

  {
    format: "ef-core",
    path: /(?:^|\/)Migrations\/\d{14}_[^/]+(?<!\.Designer)\.cs$/,
    forward: (t) => {
      const up = t.search(/override\s+void\s+Up\s*\(/);
      const down = t.search(/override\s+void\s+Down\s*\(/);
      return up === -1 ? t : t.slice(0, down > up ? down : t.length);
    },
    ops: [
      [/\.DropTable\s*\(/g, "migration-drop-table", "DropTable"],
      [/\.DropColumn\s*\(/g, "migration-drop-column", "DropColumn"],
      [/\.RenameTable\s*\(/g, "migration-rename-table", "RenameTable"],
      [/\.RenameColumn\s*\(/g, "migration-rename-column", "RenameColumn"],
      [
        /\.Drop(?:ForeignKey|PrimaryKey|CheckConstraint|UniqueConstraint)\s*\(/g,
        "migration-drop-constraint",
        "drop constraint",
      ],
      [/\.DropSchema\s*\(/g, "migration-drop-schema", "DropSchema"],
      [
        /\.AlterColumn<[^>]+>\s*\([^;]*?nullable:\s*false[^;]*?oldNullable:\s*true/gs,
        "migration-set-not-null",
        "AlterColumn nullable: false",
      ],
      [
        /\.CreateIndex\s*\([^;]*?unique:\s*true/gs,
        "migration-add-unique",
        "CreateIndex unique",
      ],
    ],
    sql: sqlCall(String.raw`\.Sql\s*\(\s*`),
  },
  {
    format: "rails",
    path: /(?:^|\/)db\/migrate\/\d+_[^/]+\.rb$/,
    forward: (t) => {
      const down = t.search(/\bdef\s+down\b/);
      return down === -1 ? t : t.slice(0, down);
    },
    ops: [
      [/\bdrop_table\b/g, "migration-drop-table", "drop_table"],
      [/\bremove_columns?\b/g, "migration-drop-column", "remove_column"],
      [/\brename_table\b/g, "migration-rename-table", "rename_table"],
      [/\brename_column\b/g, "migration-rename-column", "rename_column"],
      [
        /\bremove_foreign_key\b|\bremove_check_constraint\b/g,
        "migration-drop-constraint",
        "remove constraint",
      ],
      [
        /\bchange_column_null\b[^\n]*\bfalse\b/g,
        "migration-set-not-null",
        "change_column_null false",
      ],
      [
        /\bchange_column\b(?!_null|_default|_comment)/g,
        "migration-type-change",
        "change_column",
      ],
      [
        /\badd_index\b[^\n]*unique:\s*true/g,
        "migration-add-unique",
        "add_index unique",
      ],
      [
        /\badd_column\b(?![^\n]*default:)[^\n]*null:\s*false/g,
        "migration-not-null-without-default",
        "add_column null: false",
      ],
    ],
    sql: sqlCall(String.raw`\bexecute\s*\(?\s*`),
  },
  {
    format: "django",
    path: /(?:^|\/)migrations\/\d{4}_[^/]+\.py$/,
    forward: (t) => t,
    ops: [
      [
        /\bmigrations\.DeleteModel\s*\(/g,
        "migration-drop-table",
        "DeleteModel",
      ],
      [
        /\bmigrations\.RemoveField\s*\(/g,
        "migration-drop-column",
        "RemoveField",
      ],
      [
        /\bmigrations\.RenameModel\s*\(/g,
        "migration-rename-table",
        "RenameModel",
      ],
      [
        /\bmigrations\.RenameField\s*\(/g,
        "migration-rename-column",
        "RenameField",
      ],
      [
        /\bmigrations\.RemoveConstraint\s*\(/g,
        "migration-drop-constraint",
        "RemoveConstraint",
      ],
      [/\bmigrations\.AlterField\s*\(/g, "migration-type-change", "AlterField"],
    ],
    sql: sqlCall(String.raw`RunSQL\s*\(\s*(?:sql\s*=\s*)?`),
  },
  {
    format: "alembic",
    path: /(?:^|\/)(?:alembic|migrations)\/versions\/[^/]+\.py$/,
    forward: (t) => {
      const down = t.search(/\bdef\s+downgrade\s*\(/);
      return down === -1 ? t : t.slice(0, down);
    },
    ops: [
      [/\bop\.drop_table\s*\(/g, "migration-drop-table", "op.drop_table"],
      [/\bop\.drop_column\s*\(/g, "migration-drop-column", "op.drop_column"],
      [/\bop\.rename_table\s*\(/g, "migration-rename-table", "op.rename_table"],
      [
        /\bop\.alter_column\s*\([^)]*new_column_name\s*=/g,
        "migration-rename-column",
        "alter_column new_column_name",
      ],
      [
        /\bop\.alter_column\s*\([^)]*nullable\s*=\s*False/g,
        "migration-set-not-null",
        "alter_column nullable=False",
      ],
      [
        /\bop\.alter_column\s*\([^)]*\btype_\s*=/g,
        "migration-type-change",
        "alter_column type_",
      ],
      [
        /\bop\.drop_constraint\s*\(/g,
        "migration-drop-constraint",
        "op.drop_constraint",
      ],
      [
        /\bop\.create_unique_constraint\s*\(|\bop\.create_index\s*\([^)]*unique\s*=\s*True/g,
        "migration-add-unique",
        "unique constraint",
      ],
      [
        /\bop\.add_column\s*\((?![^)]*server_default)[^)]*nullable\s*=\s*False/g,
        "migration-not-null-without-default",
        "add_column nullable=False",
      ],
    ],
    sql: sqlCall(String.raw`op\.execute\s*\(\s*(?:(?:sa\.)?text\s*\(\s*)?`),
  },
  {
    format: "knex",
    path: /(?:^|\/)migrations?\/[^/]+\.[cm]?[jt]s$/,
    forward: (t) => {
      const down = t.search(
        /(?:exports\.down|export\s+(?:async\s+)?function\s+down|async\s+down\s*\(|\bdown\s*:\s*(?:async\s*)?\(|public\s+async\s+down\s*\()/,
      );
      return down === -1 ? t : t.slice(0, down);
    },
    ops: [
      [/\.dropTable(?:IfExists)?\s*\(/g, "migration-drop-table", "dropTable"],
      [
        /\.(?:dropColumns?|removeColumn)\s*\(/g,
        "migration-drop-column",
        "dropColumn/removeColumn",
      ],
      [/\.renameTable\s*\(/g, "migration-rename-table", "renameTable"],
      [/\.renameColumn\s*\(/g, "migration-rename-column", "renameColumn"],
      [
        /\.(?:dropForeign|dropPrimary|dropUnique|removeConstraint|dropForeignKey|dropPrimaryKey)\s*\(/g,
        "migration-drop-constraint",
        "drop constraint",
      ],
      [/\.changeColumn\s*\(/g, "migration-type-change", "changeColumn"],
    ],
    sql: sqlCall(String.raw`(?:\.raw|\.query)\s*\(\s*`),
  },
  {
    format: "liquibase-changelog",
    path: /(?:^|\/)(?:changelogs?|liquibase|db\/changelog)\/[^/]+\.(?:xml|ya?ml)$/i,
    forward: (t) =>
      t.replace(/<rollback>[\s\S]*?<\/rollback>/g, (m) =>
        m.replace(/[^\n]/g, " "),
      ),
    ops: [
      [/\bdropTable\b/g, "migration-drop-table", "dropTable"],
      [/\bdropColumn\b/g, "migration-drop-column", "dropColumn"],
      [/\brenameTable\b/g, "migration-rename-table", "renameTable"],
      [/\brenameColumn\b/g, "migration-rename-column", "renameColumn"],
      [
        /\bdrop(?:ForeignKey|PrimaryKey|Unique)Constraint\b/g,
        "migration-drop-constraint",
        "drop constraint",
      ],
      [
        /\baddNotNullConstraint\b/g,
        "migration-set-not-null",
        "addNotNullConstraint",
      ],
      [/\bmodifyDataType\b/g, "migration-type-change", "modifyDataType"],
      [
        /\baddUniqueConstraint\b/g,
        "migration-add-unique",
        "addUniqueConstraint",
      ],
    ],
  },
];

const ID = String.raw`(?:"[^"]+"|\x60[^\x60]+\x60|\[[^\]]+\]|[\w$]+)(?:\s*\.\s*(?:"[^"]+"|\x60[^\x60]+\x60|\[[^\]]+\]|[\w$]+))*`;
const norm = (id: string) =>
  (id.split(/\s*\.\s*/).pop() ?? id)
    .replace(/^["`[]|["`\]]$/g, "")
    .toLowerCase();

const RE_DROP_SCHEMA =
  /^\s*DROP\s+(SCHEMA|DATABASE)\b(?:\s+IF\s+EXISTS)?\s*([\w"`[\].]*)/i;
const RE_DROP_TABLE = new RegExp(
  String.raw`^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(${ID}(?:\s*,\s*${ID})*)`,
  "i",
);
const RE_TRUNCATE = /^\s*TRUNCATE\s+(?:TABLE\s+)?([\w"`[\].]+)/i;
const RE_DELETE = new RegExp(String.raw`^\s*DELETE\s+(?:FROM\s+)?(${ID})`, "i");
const RE_UPDATE = new RegExp(
  String.raw`^\s*UPDATE\s+(?:ONLY\s+)?(${ID})\s+(?:(?:AS\s+)?\w+\s+)?SET\b`,
  "i",
);
const RE_RENAME_TABLE = new RegExp(
  String.raw`^\s*RENAME\s+TABLE\s+(${ID})\s+TO\s+(${ID})`,
  "i",
);
const RE_SP_RENAME =
  /^\s*(?:EXEC(?:UTE)?\s+)?sp_rename\s+N?'([^']+)'\s*,\s*N?'([^']+)'(?:\s*,\s*N?'(\w+)')?/i;
const RE_CREATE_INDEX = new RegExp(
  String.raw`^\s*CREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:${ID}\s+)?ON\s+(?:ONLY\s+)?(${ID})`,
  "i",
);
const RE_TX_STATEMENT =
  /^\s*(?:BEGIN(?:\s+(?:TRANSACTION|WORK))?|START\s+TRANSACTION|COMMIT(?:\s+WORK)?)\s*$/i;
const RE_ALTER_TABLE = new RegExp(
  String.raw`^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${ID})\s+([\s\S]*)$`,
  "i",
);
const RE_A_RENAME_TO = /^\s*RENAME\s+TO\s+([\w"`[\].]+)/i;
const RE_A_RENAME_COLUMN = new RegExp(
  String.raw`^\s*RENAME\s+(?:COLUMN\s+)?(${ID})\s+TO\s+(${ID})`,
  "i",
);
const RE_A_CHANGE = new RegExp(
  String.raw`^\s*CHANGE\s+(?:COLUMN\s+)?(${ID})\s+(${ID})\s`,
  "i",
);
const RE_A_DROP_CONSTRAINT =
  /^\s*DROP\s+(CONSTRAINT|FOREIGN\s+KEY|PRIMARY\s+KEY|CHECK)\b\s*(?:IF\s+EXISTS\s+)?([\w"`[\].]*)/i;
const RE_A_DROP_COLUMN = new RegExp(
  String.raw`^\s*DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?(${ID})`,
  "i",
);
const RE_NOT_COLUMN =
  /^(?:INDEX|KEY|PARTITION|PERIOD|SYSTEM|DEFAULT|NOT|IDENTITY|EXPRESSION)$/i;
const RE_A_ADD_CONSTRAINT = new RegExp(
  String.raw`^\s*ADD\s+(?:CONSTRAINT\s+${ID}\s+)?(UNIQUE|FOREIGN\s+KEY|CHECK|PRIMARY\s+KEY)\b`,
  "i",
);
const RE_A_ADD_COLUMN = new RegExp(
  String.raw`^\s*ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(${ID})\s+([\s\S]*)$`,
  "i",
);
const RE_NOT_ADD_COLUMN = /^(?:INDEX|KEY|FULLTEXT|SPATIAL|PARTITION|PERIOD)$/i;
const RE_FILLS_ROWS =
  /\bDEFAULT\b|\bGENERATED\b|\bIDENTITY\b|\bSERIAL\b|\bBIGSERIAL\b|\bSMALLSERIAL\b|\bAUTO_INCREMENT\b|\bAUTOINCREMENT\b|\bAS\s*\(/i;
const RE_VOLATILE_DEFAULT =
  /\bDEFAULT\s+(?:random\(\)|gen_random_uuid\(\)|uuid_generate_v[14]\(\)|clock_timestamp\(\)|nextval\()/i;
const RE_A_SET_NOT_NULL = new RegExp(
  String.raw`^\s*ALTER\s+(?:COLUMN\s+)?(${ID})\s+SET\s+NOT\s+NULL`,
  "i",
);
const RE_A_TYPE = new RegExp(
  String.raw`^\s*ALTER\s+(?:COLUMN\s+)?(${ID})\s+(?:SET\s+DATA\s+)?TYPE\b`,
  "i",
);
const RE_A_MSSQL_ALTER_COLUMN = new RegExp(
  String.raw`^\s*ALTER\s+COLUMN\s+(${ID})\s+\w`,
  "i",
);
const RE_A_MODIFY = new RegExp(
  String.raw`^\s*MODIFY\s+(?:COLUMN\s+)?(${ID})\s`,
  "i",
);

interface Statement {
  text: string;
  line: number;
}

/** Splits SQL into statements, blanking comments while keeping offsets; honors quotes, dollar quotes, DELIMITER, and GO. */
export function splitStatements(raw: string): Statement[] {
  const out: Statement[] = [];
  let buf = "";
  let line = 1;
  let bufLine = 1;
  let delimiter = ";";
  let i = 0;
  const n = raw.length;
  const flush = () => {
    if (buf.trim()) {
      const lead = /^\s*/.exec(buf)?.[0] ?? "";
      out.push({
        text: buf.slice(lead.length),
        line: bufLine + (lead.match(/\n/g) ?? []).length,
      });
    }
    buf = "";
  };
  const atLineStart = () => i === 0 || raw[i - 1] === "\n";
  while (i < n) {
    const ch = raw[i];
    if (buf === "") bufLine = line;
    if (atLineStart()) {
      const lineEnd = raw.indexOf("\n", i);
      const current = raw.slice(i, lineEnd === -1 ? n : lineEnd);
      const delim =
        /^\s*DELIMITER\s+(\S+)\s*$/i.exec(current) ??
        /^\s*--\s*atlas:delimiter\s+(\S+)/i.exec(current);
      if (delim) {
        flush();
        delimiter = delim[1].replace(/\\n/g, "\n");
        i = lineEnd === -1 ? n : lineEnd;
        continue;
      }
      if (/^\s*GO\s*$/i.test(current)) {
        flush();
        i = lineEnd === -1 ? n : lineEnd;
        continue;
      }
    }
    if (ch === "\n") line++;
    if (ch === "-" && raw[i + 1] === "-") {
      const end = raw.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      buf += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    if (ch === "/" && raw[i + 1] === "*") {
      const end = raw.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      const chunk = raw.slice(i, stop);
      buf += chunk.replace(/[^\n]/g, " ");
      line += (chunk.match(/\n/g) ?? []).length;
      i = stop;
      continue;
    }
    if (ch === "$") {
      const tag = /^\$[A-Za-z_]*\$/.exec(raw.slice(i, i + 64));
      if (tag) {
        const end = raw.indexOf(tag[0], i + tag[0].length);
        const stop = end === -1 ? n : end + tag[0].length;
        const chunk = raw.slice(i, stop);
        buf += `${tag[0]}${chunk.slice(tag[0].length, chunk.length - tag[0].length).replace(/[^\n]/g, " ")}${tag[0]}`;
        line += (chunk.match(/\n/g) ?? []).length;
        i = stop;
        continue;
      }
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < n) {
        if (raw[j] === ch && raw[j + 1] === ch) {
          j += 2;
          continue;
        }
        if (raw[j] === "\\" && ch === "'") {
          j += 2;
          continue;
        }
        if (raw[j] === ch) break;
        j++;
      }
      const chunk = raw.slice(i, Math.min(j + 1, n));
      buf += chunk;
      line += (chunk.match(/\n/g) ?? []).length;
      i = j + 1;
      continue;
    }
    if (raw.startsWith(delimiter, i)) {
      buf += " ".repeat(delimiter.length);
      flush();
      i += delimiter.length;
      continue;
    }
    buf += ch;
    i++;
  }
  flush();
  // Merge routine bodies (CREATE FUNCTION/PROCEDURE/TRIGGER ... BEGIN ... END) split at inner semicolons.
  const merged: Statement[] = [];
  let depth = 0;
  for (const s of out) {
    const begins = (
      s.text.match(
        /\bBEGIN\b(?!\s*(?:TRANSACTION|TRAN|WORK|DISTRIBUTED)\b)(?!\s*$)/gi,
      ) ?? []
    ).length;
    const ends = (
      s.text.match(
        /\bEND\b(?!\s+(?:IF|LOOP|CASE|WHILE|REPEAT|TRY|CATCH)\b)/gi,
      ) ?? []
    ).length;
    if (depth > 0) {
      const last = merged[merged.length - 1];
      last.text += `;${s.text}`;
      depth += begins - ends;
      if (depth < 0) depth = 0;
      continue;
    }
    merged.push({ ...s });
    if (
      /^\s*CREATE\s+(?:OR\s+(?:REPLACE|ALTER)\s+)?(?:DEFINER\s*=\s*\S+\s+)?(?:FUNCTION|PROCEDURE|PROC|TRIGGER|EVENT)\b/i.test(
        s.text,
      )
    )
      depth = Math.max(0, begins - ends);
  }
  return merged;
}

/** Recomputes atlas.sum exactly as Atlas does (running SHA-256 over name+content of *.sql in lexical order). */
export function atlasSum(files: { name: string; bytes: Buffer }[]) {
  const h = createHash("sha256");
  const entries: { name: string; hash: string }[] = [];
  for (const f of [...files].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  )) {
    h.update(f.name);
    const text = f.bytes.toString("utf8");
    // Atlas's directive regexp, applied to the start of the file: the argument
    // runs to the end of the printable line, so `ignore ` (trailing space) is
    // not `ignore` and the file stays hashed, exactly as Atlas does.
    const directive = /^([ -~]*)atlas:(\w+)(?: +([ -~]*))*/.exec(text);
    if (directive && directive[2] === "sum" && directive[3] === "ignore")
      continue;
    h.update(f.bytes);
    entries.push({ name: f.name, hash: h.copy().digest("base64") });
  }
  const total = createHash("sha256");
  for (const e of entries) {
    total.update(e.name);
    total.update(e.hash);
  }
  return { sum: total.digest("base64"), entries };
}

/** Version prefixes of ORM migration filenames. */
const ORM_VERSION: Partial<Record<MigrationFormat, RegExp>> = {
  "ef-core": /^(\d{14})_/,
  rails: /^(\d+)_/,
  django: /^(\d{4})_/,
  laravel: /^(\d{4}_\d{2}_\d{2}_\d{6})_/,
  ecto: /^(\d+)_/,
  "goose-go": /^(\d+)_/,
  doctrine: /^Version(\d+)\.php$/,
};

function versionOf(format: MigrationFormat, name: string): string | null {
  if (format === "flyway")
    return /^[VU](\d+(?:[._]\d+)*)__/.exec(name)?.[1] ?? null;
  return /^(\d+)(?=[_.-])/.exec(name)?.[1] ?? null;
}

/**
 * Static migration hygiene modelled on Atlas analyzers. Without a dev database
 * it cannot see prior schema state, so table-existence checks treat any table
 * not created in the same file as existing.
 */
export function analyzeMigrations(
  root: string,
  files: string[],
  read: (path: string) => string | null,
  options: MigrationOptions,
): MigrationReport {
  const issues: Issue[] = [];
  const notEvaluated: string[] = [];
  const fileSet = new Set(files);
  const atlasDirs = new Set<string>();
  let dialect: Dialect = options.dialect ?? "unknown";
  let dialectSource = options.dialect ? "backstage.yaml" : "";
  for (const f of files.filter((x) => /(?:^|\/)atlas\.hcl$/.test(x))) {
    const text = read(f) ?? "";
    for (const m of text.matchAll(/dir\s*=\s*"file:\/\/([^"?]+)/g))
      atlasDirs.add(joinRel(dirOf(f), m[1]).replace(/\/$/, ""));
    if (dialect === "unknown") {
      const scheme =
        /(?:url|dev)\s*=\s*"(?:docker:\/\/)?(postgres|postgresql|mysql|maria|mariadb|sqlite|sqlserver|mssql)/i
          .exec(text)?.[1]
          ?.toLowerCase();
      if (scheme) {
        dialect = scheme.startsWith("postgres")
          ? "postgres"
          : scheme.startsWith("maria") || scheme === "mysql"
            ? "mysql"
            : scheme === "sqlite"
              ? "sqlite"
              : "sqlserver";
        dialectSource = f;
      }
    }
  }
  const configured = (options.paths ?? []).map((p) => p.replace(/\/+$/, ""));
  const inConfigured = (f: string) =>
    configured.some((p) => f === p || f.startsWith(`${p}/`));
  const sqlFiles = files.filter(
    (f) =>
      /\.sql$/i.test(f) &&
      (SQL_DIR.test(f) || inConfigured(f) || atlasDirs.has(dirOf(f))),
  );
  const ormFiles = files
    .map((f) => ({ f, spec: ORM_FILES.find((o) => o.path.test(f)) }))
    .filter((x) => x.spec && !/ModelSnapshot\.cs$/.test(x.f));
  if (!sqlFiles.length && !ormFiles.length)
    return {
      issues,
      directories: [],
      dialect,
      dialectSource,
      statements: 0,
      notEvaluated,
    };

  if (dialect === "unknown") {
    const prisma = files.find((f) => /schema\.prisma$/.test(f));
    const provider = prisma
      ? /provider\s*=\s*"(postgresql|mysql|sqlite|sqlserver|cockroachdb)"/.exec(
          read(prisma) ?? "",
        )?.[1]
      : undefined;
    if (provider) {
      dialect =
        provider === "postgresql" || provider === "cockroachdb"
          ? "postgres"
          : (provider as Dialect);
      dialectSource = prisma ?? "";
    }
  }
  if (dialect === "unknown") {
    const deps = files
      .filter((f) =>
        /(?:^|\/)package\.json$|\.csproj$|(?:^|\/)(?:requirements[^/]*\.txt|pyproject\.toml|Gemfile|go\.mod)$/.test(
          f,
        ),
      )
      .map((f) => read(f) ?? "")
      .join("\n");
    const pick: [RegExp, Dialect][] = [
      [
        /"(?:pg|postgres|@neondatabase\/serverless|pg-promise|@vercel\/postgres)"|Npgsql|psycopg|asyncpg|\bpg\b\s*\(|github\.com\/(?:lib\/pq|jackc\/pgx)/i,
        "postgres",
      ],
      [
        /"(?:mysql2?|@planetscale\/database)"|Pomelo\.EntityFrameworkCore\.MySql|MySql\.|mysqlclient|pymysql|go-sql-driver\/mysql/i,
        "mysql",
      ],
      [
        /"(?:better-sqlite3|sqlite3|@libsql\/client)"|EntityFrameworkCore\.Sqlite|mattn\/go-sqlite3/i,
        "sqlite",
      ],
      [
        /"(?:mssql|tedious)"|EntityFrameworkCore\.SqlServer|Microsoft\.Data\.SqlClient|pyodbc/i,
        "sqlserver",
      ],
    ];
    for (const [re, d] of pick)
      if (re.test(deps)) {
        dialect = d;
        dialectSource = "dependencies";
        break;
      }
  }
  let statementCount = 0;
  const directories = new Map<
    string,
    { format: MigrationFormat; files: string[] }
  >();
  const formatOf = (
    dir: string,
    names: string[],
    texts: string[],
  ): MigrationFormat => {
    if (fileSet.has(joinRel(dir, "atlas.sum")) || atlasDirs.has(dir))
      return "atlas";
    if (/(?:^|\/)prisma\/migrations\//.test(`${dir}/`)) return "prisma";
    if (names.some((x) => /\/up\.sql$/.test(x))) return "diesel";
    if (fileSet.has(joinRel(dir, "meta/_journal.json"))) return "drizzle";
    if (names.some((x) => /\.(?:up|down)\.sql$/.test(x)))
      return "golang-migrate";
    if (names.some((x) => /^[VUR]\d*__/.test(x))) return "flyway";
    if (texts.some((t) => /^\s*--\s*\+goose\s+Up/im.test(t))) return "goose";
    if (texts.some((t) => /^\s*--\s*migrate:up/im.test(t))) return "dbmate";
    if (texts.some((t) => /^\s*--\s*liquibase\s+formatted\s+sql/im.test(t)))
      return "liquibase";
    return "sql";
  };
  const grouped = new Map<string, string[]>();
  for (const f of sqlFiles) {
    const dir =
      /(?:^|\/)prisma\/migrations\/[^/]+\/migration\.sql$|(?:^|\/)migrations\/[^/]+\/(?:up|down)\.sql$/.test(
        f,
      )
        ? dirOf(dirOf(f))
        : dirOf(f);
    grouped.set(dir, [...(grouped.get(dir) ?? []), f]);
  }

  // HEAD tree, for out-of-order and edited-migration checks.
  const head = run(
    "git",
    ["ls-tree", "-r", "--name-only", "-z", "HEAD"],
    root,
    10000,
  );
  const committed =
    head.status === "pass"
      ? new Set(head.out.split("\0").filter(Boolean))
      : null;
  const changed = options.worktree;
  if (!committed)
    notEvaluated.push(
      "Git history unavailable: out-of-order and edited-migration checks were skipped.",
    );

  const lintSql = (path: string, raw: string, format: MigrationFormat) => {
    const forward = raw
      .replace(/^\s*--\s*\+goose\s+Down[\s\S]*$/im, "")
      .replace(/^\s*--\s*migrate:down[\s\S]*$/im, "")
      .replace(/^\s*--\s*rollback[^\n]*$/gim, "");
    if (
      /\.down\.sql$|(?:^|\/)down\.sql$|^U\d|\/U\d[^/]*__/.test(path) ||
      /(?:^|\/)U\d[^/]*__[^/]*\.sql$/.test(path)
    )
      return;
    const statements = splitStatements(forward);
    statementCount += statements.length;
    // Dynamic SQL inside an anonymous block is built at run time (statement
    // text blanks dollar-quoted bodies, so scan the source).
    for (const m of forward.matchAll(
      /^[ \t]*DO\s+(?:LANGUAGE\s+\w+\s+)?(\$\w*\$)([\s\S]*?)\1/gim,
    ))
      if (/\bEXECUTE\b/i.test(m[2]))
        notEvaluated.push(
          `${path}:${forward.slice(0, m.index ?? 0).split("\n").length}: dynamic SQL run with EXECUTE inside a DO block is not linted; review the statements it builds.`,
        );
    const rawLines = raw.split("\n");
    // File directives: a top-of-file comment block followed by a blank line (Atlas semantics).
    const headLines: string[] = [];
    for (const l of rawLines) {
      if (/^\s*--/.test(l)) headLines.push(l);
      else break;
    }
    const header =
      headLines.length && (rawLines[headLines.length] ?? "").trim() === ""
        ? headLines.join("\n")
        : "";
    const fileNolint = /atlas:nolint(?:\s+([^\n]+))?/.exec(header);
    const txNone =
      /atlas:txmode\s+none/.test(header) ||
      /--\s*\+goose\s+NO\s+TRANSACTION/i.test(raw) ||
      /transaction:\s*false/.test(raw.split("\n", 3).join("\n"));
    const wrapped = (format === "atlas" || format === "goose") && !txNone;
    const created = new Set<string>();
    const renamedTo = new Set<string>();
    const backfilled = new Set<string>();
    const hasBegin = statements.some((s) =>
      /^\s*(?:BEGIN(?:\s+(?:TRANSACTION|WORK))?|START\s+TRANSACTION)\s*$/i.test(
        s.text,
      ),
    );
    for (const s of statements) {
      for (const m of s.text.matchAll(
        new RegExp(
          String.raw`^\s*CREATE\s+(?:(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP|TEMPORARY)\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${ID})`,
          "gi",
        ),
      ))
        created.add(norm(m[1]));
      for (const m of s.text.matchAll(
        new RegExp(String.raw`RENAME\s+TO\s+(${ID})`, "gi"),
      ))
        renamedTo.add(norm(m[1]));
      const upd = new RegExp(
        String.raw`^\s*UPDATE\s+(${ID})\s+SET\s+([\s\S]*)`,
        "i",
      ).exec(s.text);
      if (upd)
        for (const c of upd[2].matchAll(
          new RegExp(String.raw`(${ID})\s*=`, "g"),
        ))
          backfilled.add(`${norm(upd[1])}.${norm(c[1])}`);
    }
    const nolintFor = (line: number) => {
      const codes: string[] = [];
      let found = false;
      for (let l = line - 2; l >= 0; l--) {
        const text = rawLines[l] ?? "";
        if (!/^\s*--/.test(text)) break;
        const m =
          /atlas:nolint(?:\s+([^\n]+))?|backstage-hygiene-ignore-next-line(?:\s+([a-z0-9-]+))?/.exec(
            text,
          );
        if (m) {
          found = true;
          if (m[1]) codes.push(...m[1].trim().split(/\s+/));
          if (m[2]) codes.push(m[2]);
        }
      }
      return found ? codes : null;
    };
    const ANALYZER: Record<string, RegExp> = {
      destructive: /^atlas:DS/,
      incompatible: /^atlas:BC/,
      data_depend: /^atlas:MF/,
      condrop: /^atlas:CD/,
      concurrent_index: /^atlas:PG10/,
      blocking: /^atlas:(?:PG3|MY13)/,
      nestedtx: /^atlas:TX/,
    };
    const suppressed = (
      rule: string,
      upstream: string[],
      codes: string[] | null,
    ) => {
      if (codes === null) return false;
      if (codes.length === 0) return true;
      return codes.some(
        (c) =>
          c === rule ||
          upstream.includes(`atlas:${c}`) ||
          upstream.some((u) => ANALYZER[c]?.test(u)),
      );
    };
    const fileCodes = fileNolint
      ? (fileNolint[1]?.trim().split(/\s+/) ?? [])
      : null;
    const emit = (
      rule: string,
      upstream: string[],
      s: Statement,
      offset: number,
      message: string,
      confidence?: Confidence,
    ) => {
      const line = s.line + (s.text.slice(0, offset).match(/\n/g) ?? []).length;
      if (
        suppressed(rule, upstream, fileCodes) ||
        suppressed(rule, upstream, nolintFor(s.line))
      )
        return;
      issues.push({ rule, path, line, message, confidence });
    };
    const pg = dialect === "postgres";
    const my = dialect === "mysql";
    const lintAction = (
      s: Statement,
      table: string,
      fresh: boolean,
      x: string,
      off: number,
    ) => {
      const renameTo = RE_A_RENAME_TO.exec(x);
      if (renameTo)
        return emit(
          "migration-rename-table",
          ["atlas:BC101"],
          s,
          off,
          `Table '${table}' renamed to '${norm(renameTo[1])}'`,
        );
      const renameColumn = RE_A_RENAME_COLUMN.exec(x);
      if (renameColumn)
        return emit(
          "migration-rename-column",
          ["atlas:BC102"],
          s,
          off,
          `Column '${table}.${norm(renameColumn[1])}' renamed to '${norm(renameColumn[2])}'`,
        );
      const change = my ? RE_A_CHANGE.exec(x) : null;
      if (change) {
        if (norm(change[1]) !== norm(change[2]))
          emit(
            "migration-rename-column",
            ["atlas:BC102"],
            s,
            off,
            `Column '${table}.${norm(change[1])}' renamed to '${norm(change[2])}'`,
          );
        return emit(
          "migration-type-change",
          ["atlas:MY130"],
          s,
          off,
          `CHANGE redefines '${table}.${norm(change[1])}'; verify type and nullability are unchanged`,
          "low",
        );
      }
      const dropConstraint = RE_A_DROP_CONSTRAINT.exec(x);
      if (dropConstraint) {
        if (fresh) return;
        const kind = dropConstraint[1].toUpperCase().replace(/\s+/g, " ");
        const name = norm(dropConstraint[2] || "");
        return emit(
          "migration-drop-constraint",
          ["atlas:CD101", "atlas:CD102", "atlas:CD103"],
          s,
          off,
          `${kind}${name ? ` ${name}` : ""} dropped from '${table}'`,
        );
      }
      const dropColumn = RE_A_DROP_COLUMN.exec(x);
      if (dropColumn && !RE_NOT_COLUMN.test(norm(dropColumn[1]))) {
        if (fresh) return;
        return emit(
          "migration-drop-column",
          ["atlas:DS103"],
          s,
          off,
          `Column '${table}.${norm(dropColumn[1])}' is dropped`,
        );
      }
      const addConstraint = RE_A_ADD_CONSTRAINT.exec(x);
      if (addConstraint) {
        if (fresh) return;
        const kind = addConstraint[1].toUpperCase().replace(/\s+/g, " ");
        if (kind === "UNIQUE" && !/\bUSING\s+INDEX\b/i.test(x))
          emit(
            "migration-add-unique",
            ["atlas:MF101", "atlas:PG105"],
            s,
            off,
            `Unique constraint on existing table '${table}' fails if duplicates exist`,
          );
        if (
          pg &&
          (kind === "FOREIGN KEY" || kind === "CHECK") &&
          !/\bNOT\s+VALID\b/i.test(x)
        )
          emit(
            "migration-constraint-validates",
            [kind === "CHECK" ? "atlas:PG305" : "atlas:PG306"],
            s,
            off,
            `${kind} on '${table}' without NOT VALID scans the table under lock`,
          );
        return;
      }
      const addColumn = RE_A_ADD_COLUMN.exec(x);
      if (addColumn && !RE_NOT_ADD_COLUMN.test(norm(addColumn[1]))) {
        const def = addColumn[2];
        const column = `${table}.${norm(addColumn[1])}`;
        if (!fresh && /\bNOT\s+NULL\b/i.test(def) && !RE_FILLS_ROWS.test(def))
          emit(
            "migration-not-null-without-default",
            [my ? "atlas:MY101" : "atlas:MF103"],
            s,
            off,
            `NOT NULL column '${column}' added without DEFAULT fails or backfills on a non-empty table`,
          );
        if (pg && !fresh && RE_VOLATILE_DEFAULT.test(def))
          emit(
            "migration-volatile-default",
            ["atlas:PG302"],
            s,
            off,
            `Volatile DEFAULT on '${column}' rewrites the table`,
          );
        if (my && /\bREFERENCES\b/i.test(def))
          emit(
            "migration-inline-references",
            ["atlas:MY102"],
            s,
            off,
            `MySQL ignores the inline REFERENCES on '${column}'; no foreign key is created`,
          );
        return;
      }
      const setNotNull = RE_A_SET_NOT_NULL.exec(x);
      if (setNotNull) {
        const column = `${table}.${norm(setNotNull[1])}`;
        if (!fresh && !backfilled.has(column))
          emit(
            "migration-set-not-null",
            ["atlas:MF104", "atlas:PG303"],
            s,
            off,
            `SET NOT NULL on '${column}' fails if NULLs exist and scans the table under lock`,
          );
        return;
      }
      const typeChange =
        RE_A_TYPE.exec(x) ??
        (dialect === "sqlserver" ? RE_A_MSSQL_ALTER_COLUMN.exec(x) : null);
      if (typeChange) {
        if (!fresh)
          emit(
            "migration-type-change",
            ["atlas:PG301"],
            s,
            off,
            `Type of '${table}.${norm(typeChange[1])}' changes; may truncate data and rewrite the table`,
          );
        return;
      }
      const modify = my ? RE_A_MODIFY.exec(x) : null;
      if (modify && !fresh)
        emit(
          "migration-type-change",
          ["atlas:MY130"],
          s,
          off,
          `MODIFY redefines '${table}.${norm(modify[1])}'; verify type and nullability are unchanged`,
          "low",
        );
    };
    for (const s of statements) {
      const t = s.text;
      const dropSchema = RE_DROP_SCHEMA.exec(t);
      if (dropSchema)
        emit(
          "migration-drop-schema",
          ["atlas:DS101"],
          s,
          0,
          `DROP ${dropSchema[1].toUpperCase()} ${dropSchema[2]}`.trim(),
        );
      const dropTable = RE_DROP_TABLE.exec(t);
      if (dropTable)
        for (const name of dropTable[1].split(/\s*,\s*/)) {
          const n = norm(name);
          if (created.has(n) || renamedTo.has(n)) continue;
          emit(
            "migration-drop-table",
            ["atlas:DS102"],
            s,
            0,
            `Table '${n}' is dropped`,
          );
        }
      const truncate = RE_TRUNCATE.exec(t);
      if (truncate && !created.has(norm(truncate[1])))
        emit(
          "migration-truncate",
          [],
          s,
          0,
          `TRUNCATE removes every row from '${norm(truncate[1])}'`,
        );
      const del = RE_DELETE.exec(t);
      if (del && !/\bWHERE\b/i.test(t) && !created.has(norm(del[1])))
        emit(
          "migration-unbounded-dml",
          [],
          s,
          0,
          `DELETE without WHERE removes every row from '${norm(del[1])}'`,
        );
      const upd = RE_UPDATE.exec(t);
      if (upd && !/\bWHERE\b/i.test(t) && !created.has(norm(upd[1]))) {
        const before = issues.length;
        emit(
          "migration-unbounded-dml",
          [],
          s,
          0,
          `UPDATE without WHERE rewrites every row of '${norm(upd[1])}'; confirm it is an intended backfill and batch it on large tables`,
          "medium",
        );
        for (const i of issues.slice(before)) i.severity = "medium";
      }
      const renameTable = RE_RENAME_TABLE.exec(t);
      if (renameTable)
        emit(
          "migration-rename-table",
          ["atlas:BC101"],
          s,
          0,
          `Table '${norm(renameTable[1])}' renamed to '${norm(renameTable[2])}'`,
        );
      const spRename = RE_SP_RENAME.exec(t);
      if (spRename) {
        const column = spRename[3]?.toUpperCase() === "COLUMN";
        emit(
          column ? "migration-rename-column" : "migration-rename-table",
          [column ? "atlas:BC102" : "atlas:BC101"],
          s,
          0,
          `sp_rename '${spRename[1]}' to '${spRename[2]}'`,
        );
      }
      const createIdx = RE_CREATE_INDEX.exec(t);
      if (createIdx) {
        const table = norm(createIdx[3]);
        if (!created.has(table)) {
          if (createIdx[1])
            emit(
              "migration-add-unique",
              ["atlas:MF101"],
              s,
              0,
              `Unique index on existing table '${table}' fails if duplicates exist`,
            );
          if (pg && !createIdx[2])
            emit(
              "migration-index-not-concurrent",
              ["atlas:PG101"],
              s,
              0,
              `CREATE INDEX on '${table}' without CONCURRENTLY blocks writes`,
            );
        }
      }
      if (pg && /^\s*DROP\s+INDEX\b/i.test(t) && !/\bCONCURRENTLY\b/i.test(t))
        emit(
          "migration-index-not-concurrent",
          ["atlas:PG102"],
          s,
          0,
          "DROP INDEX without CONCURRENTLY blocks writes",
        );
      if (pg && /\bCONCURRENTLY\b/i.test(t) && (hasBegin || wrapped))
        emit(
          "migration-concurrent-in-transaction",
          ["atlas:PG103"],
          s,
          0,
          hasBegin
            ? "CONCURRENTLY inside an explicit transaction fails on PostgreSQL"
            : `CONCURRENTLY in a ${format} migration that runs in a transaction; add ${format === "goose" ? "-- +goose NO TRANSACTION" : "-- atlas:txmode none"}`,
        );
      if (wrapped && RE_TX_STATEMENT.test(t))
        emit(
          "migration-nested-transaction",
          ["atlas:TX201"],
          s,
          0,
          `Explicit transaction statement in a ${format} migration the tool already wraps`,
        );
      const alter = RE_ALTER_TABLE.exec(t);
      if (!alter) continue;
      const table = norm(alter[1]);
      const bodyOffset = t.length - alter[2].length;
      const fresh = created.has(table);
      // Split actions at top-level commas, skipping quoted text.
      const body = alter[2];
      let depth = 0;
      let start = 0;
      for (let k = 0; k <= body.length; k++) {
        const c = body[k];
        if (c === "(") depth++;
        else if (c === ")") depth--;
        else if ((c === "," && depth === 0) || k === body.length) {
          const x = body.slice(start, k);
          lintAction(
            s,
            table,
            fresh,
            x,
            bodyOffset + start + (x.length - x.trimStart().length),
          );
          start = k + 1;
        } else if (c === "'" || c === '"') {
          const close = body.indexOf(c, k + 1);
          if (close > k) k = close;
        }
      }
    }
  };

  for (const [dir, list] of [...grouped].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const names = list.map((f) => f.slice(dir.length ? dir.length + 1 : 0));
    const texts = list.map((f) => read(f) ?? "");
    const format = formatOf(dir, names, texts);
    directories.set(dir, { format, files: list });
    list.forEach((f, idx) => {
      lintSql(f, texts[idx], format);
    });
    // Versions.
    const versions = new Map<string, string[]>();
    for (const name of names) {
      if (
        /\.down\.sql$|(?:^|\/)down\.sql$/.test(name) ||
        (/^[UR]/.test(name) && format === "flyway")
      )
        continue;
      const v =
        format === "prisma"
          ? /^(\d+)_/.exec(name)?.[1]
          : format === "diesel"
            ? /^([\d-]+)_/.exec(name)?.[1]
            : versionOf(format, name.split("/").pop() ?? name);
      if (!v) continue;
      versions.set(v, [...(versions.get(v) ?? []), name]);
    }
    for (const [v, same] of versions)
      if (same.length > 1)
        issues.push({
          rule: "migration-duplicate-version",
          path: joinRel(dir, same[1]),
          line: 1,
          message: `Version ${v} is shared by ${same.join(", ")}`,
          related: same
            .slice(0, 1)
            .map((p) => ({ path: joinRel(dir, p), line: 1 })),
        });
    if (committed) {
      const committedVersions = [...versions]
        .filter(([, ns]) => ns.some((n) => committed.has(joinRel(dir, n))))
        .map(([v]) => v);
      const maxCommitted = committedVersions
        .sort((a, b) => cmpVersion(a, b))
        .pop();
      for (const [v, ns] of versions)
        for (const n of ns) {
          const path = joinRel(dir, n);
          if (
            !committed.has(path) &&
            maxCommitted &&
            cmpVersion(v, maxCommitted) < 0
          )
            issues.push({
              rule: "migration-out-of-order",
              path,
              line: 1,
              message: `New migration version ${v} sorts before committed version ${maxCommitted}`,
            });
        }
      for (const f of list)
        if (committed.has(f) && changed.has(f))
          issues.push({
            rule: "migration-edited",
            path: f,
            line: 1,
            confidence: "medium",
            message:
              "Committed migration has uncommitted edits; if it was applied anywhere, add a new migration instead",
          });
    }
    // Rollback presence.
    if (format === "diesel")
      for (const name of names.filter((x) => /\/up\.sql$/.test(x)))
        if (!names.includes(name.replace(/up\.sql$/, "down.sql")))
          issues.push({
            rule: "migration-missing-down",
            path: joinRel(dir, name),
            line: 1,
            message: "No matching down.sql",
          });
    if (format === "golang-migrate")
      for (const name of names.filter((x) => x.endsWith(".up.sql")))
        if (!names.includes(name.replace(/\.up\.sql$/, ".down.sql")))
          issues.push({
            rule: "migration-missing-down",
            path: joinRel(dir, name),
            line: 1,
            message: "No matching .down.sql",
          });
    if (format === "goose" || format === "dbmate")
      list.forEach((f, idx) => {
        if (
          !(
            format === "goose" ? /--\s*\+goose\s+Down/i : /--\s*migrate:down/i
          ).test(texts[idx])
        )
          issues.push({
            rule: "migration-missing-down",
            path: f,
            line: 1,
            message: `No ${format === "goose" ? "-- +goose Down" : "-- migrate:down"} section`,
          });
      });
  }
  // atlas.sum integrity.
  const sums = new Map<
    string,
    MigrationReport["directories"][number]["atlasSum"]
  >();
  for (const [dir, info] of directories) {
    if (info.format !== "atlas") {
      sums.set(dir, "absent");
      continue;
    }
    const sumPath = joinRel(dir, "atlas.sum");
    const sumText = fileSet.has(sumPath) ? read(sumPath) : null;
    if (sumText === null) {
      sums.set(dir, "missing");
      issues.push({
        rule: "migration-checksum-mismatch",
        path: info.files[0],
        line: 1,
        message: `atlas.sum is missing for ${dir || "."}; run atlas migrate hash after review`,
      });
      continue;
    }
    // Atlas hashes the directory as it is on disk, so read the listing directly
    // instead of the walker's list (which drops oversize and ignored files).
    const listing = listMigrationDir(root, dir);
    if (listing.unverifiable) {
      sums.set(dir, "unverified");
      notEvaluated.push(
        `${dir || "."}: atlas.sum not verified (${listing.unverifiable}); run atlas migrate validate.`,
      );
      continue;
    }
    const unlinted = listing.files
      .map((f) => joinRel(dir, f.name))
      .filter((f) => !fileSet.has(f));
    if (unlinted.length)
      notEvaluated.push(
        `${dir || "."}: ${unlinted.length} migration file(s) were hashed for atlas.sum but not linted (excluded or larger than 512 KB): ${unlinted.slice(0, 10).join(", ")}${unlinted.length > 10 ? ", …" : ""}.`,
      );
    const computed = atlasSum(listing.files);
    const lines = sumText.trim().split("\n");
    const recorded = new Map<string, { hash: string; line: number }>();
    lines.slice(1).forEach((l, idx) => {
      const [name, hash] = l.split(/\s+h1:/);
      if (name && hash)
        recorded.set(name.trim(), { hash: hash.trim(), line: idx + 2 });
    });
    let ok = lines[0]?.trim() === `h1:${computed.sum}`;
    for (const e of computed.entries) {
      const rec = recorded.get(e.name);
      if (!rec) {
        ok = false;
        issues.push({
          rule: "migration-checksum-mismatch",
          path: joinRel(dir, e.name),
          line: 1,
          message: "Migration file is not recorded in atlas.sum",
        });
      } else if (rec.hash !== e.hash) {
        ok = false;
        issues.push({
          rule: "migration-checksum-mismatch",
          path: joinRel(dir, e.name),
          line: 1,
          message:
            "Migration file (or an earlier one) changed after atlas.sum was written",
        });
      }
    }
    for (const [name, rec] of recorded)
      if (!computed.entries.some((e) => e.name === name)) {
        ok = false;
        issues.push({
          rule: "migration-checksum-mismatch",
          path: sumPath,
          line: rec.line,
          message: `atlas.sum lists '${name}', which no longer exists`,
        });
      }
    if (
      !ok &&
      !issues.some(
        (i) =>
          i.rule === "migration-checksum-mismatch" &&
          (i.path.startsWith(`${dir}/`) || i.path === sumPath),
      )
    )
      issues.push({
        rule: "migration-checksum-mismatch",
        path: sumPath,
        line: 1,
        message: "atlas.sum header checksum does not match its entries",
      });
    sums.set(dir, ok ? "verified" : "mismatch");
  }
  // ORM migration DSLs.
  for (const { f, spec } of ormFiles) {
    if (!spec) continue;
    const text = read(f);
    if (text === null) continue;
    const forward = spec.forward(text);
    for (const [re, rule, label] of spec.ops)
      for (const m of forward.matchAll(re))
        issues.push({
          rule,
          path: f,
          line: forward.slice(0, m.index ?? 0).split("\n").length,
          confidence: "medium",
          message: `${spec.format} migration uses ${label}`,
        });
    if (spec.sql)
      for (const m of forward.matchAll(spec.sql)) {
        const content = m.slice(1).find((g) => g !== undefined) ?? "";
        if (
          !/\b(?:ALTER|DROP|CREATE|TRUNCATE|DELETE|RENAME|UPDATE)\b/i.test(
            content,
          )
        )
          continue;
        const before = issues.length;
        lintSql(f, content.replace(/""/g, '"'), "sql");
        const at0 = (m.index ?? 0) + m[0].indexOf(content);
        const base = forward.slice(0, at0).split("\n").length - 1;
        for (const i of issues.slice(before)) i.line += base;
      }
    if (spec.format === "rails")
      for (const m of forward.matchAll(
        /\bexecute\s*\(?\s*<<[~-]?(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)\n\s*\2\b/g,
      )) {
        const before = issues.length;
        lintSql(f, m[3], "sql");
        const base =
          forward.slice(0, (m.index ?? 0) + m[0].indexOf(m[3])).split("\n")
            .length - 1;
        for (const i of issues.slice(before)) i.line += base;
      }
    if (
      spec.format === "ecto" &&
      /concurrently:\s*true/.test(forward) &&
      !/@disable_ddl_transaction\s+true/.test(text)
    )
      issues.push({
        rule: "migration-concurrent-in-transaction",
        path: f,
        line: forward
          .slice(0, forward.search(/concurrently:\s*true/))
          .split("\n").length,
        message:
          "Concurrent index in an Ecto migration without @disable_ddl_transaction true fails on PostgreSQL",
      });
    const dir = dirOf(f);
    const entry = directories.get(dir);
    if (entry) entry.files.push(f);
    else directories.set(dir, { format: spec.format, files: [f] });
  }
  // Duplicate versions and out-of-order for ORM directories.
  for (const [dir, info] of directories) {
    const pattern = ORM_VERSION[info.format];
    if (!pattern) continue;
    const versions = new Map<string, string[]>();
    for (const f of info.files) {
      const v = pattern.exec(f.split("/").pop() ?? "")?.[1];
      if (v) versions.set(v, [...(versions.get(v) ?? []), f]);
    }
    for (const [v, same] of versions)
      if (same.length > 1 && info.format !== "django")
        issues.push({
          rule: "migration-duplicate-version",
          path: same[1],
          line: 1,
          message: `Version ${v} is shared by ${same.join(", ")}`,
          related: [{ path: same[0], line: 1 }],
        });
      else if (same.length > 1)
        notEvaluated.push(
          `${dir}: Django migrations ${same.join(", ")} share number ${v}; confirm a merge migration exists (python manage.py makemigrations --check).`,
        );
    if (committed) {
      const committedMax = [...versions]
        .filter(([, fs]) => fs.some((x) => committed.has(x)))
        .map(([v]) => v)
        .sort(cmpVersion)
        .pop();
      for (const [v, fs] of versions)
        for (const x of fs) {
          if (
            !committed.has(x) &&
            committedMax &&
            cmpVersion(v, committedMax) < 0
          )
            issues.push({
              rule: "migration-out-of-order",
              path: x,
              line: 1,
              message: `New migration version ${v} sorts before committed version ${committedMax}`,
            });
          if (committed.has(x) && changed.has(x))
            issues.push({
              rule: "migration-edited",
              path: x,
              line: 1,
              confidence: "medium",
              message:
                "Committed migration has uncommitted edits; if it was applied anywhere, add a new migration instead",
            });
        }
    }
  }
  if (dialect === "unknown")
    notEvaluated.push(
      "SQL dialect unknown: PostgreSQL- and MySQL-specific migration checks were skipped. Set hygiene.migrations.dialect.",
    );
  notEvaluated.push(
    "Migration checks are static: prior schema state, table sizes, existing NULLs or duplicates, lock duration, and drift against a live database need `atlas migrate lint`/`atlas schema diff` with a dev database.",
  );
  void readJsonc;
  return {
    issues,
    directories: [...directories].map(([path, info]) => ({
      path: path || ".",
      format: info.format,
      files: info.files.length,
      atlasSum: sums.get(path) ?? "absent",
    })),
    dialect,
    dialectSource: dialectSource || "undetected",
    statements: statementCount,
    notEvaluated,
  };
}

/** Most bytes read from one migration directory for atlas.sum verification. */
const ATLAS_DIR_BYTES = 256_000_000;
/**
 * Lists `*.sql` files directly inside a migration directory (no recursion, no
 * symlinks), bounded in entries and bytes. Atlas hashes this listing, so the
 * walker's exclusions must not change the result.
 */
function listMigrationDir(root: string, dir: string) {
  const files: { name: string; bytes: Buffer }[] = [];
  let unverifiable = "";
  try {
    const abs = dir ? scoped(root, dir) : root;
    const entries = readdirSync(abs, { withFileTypes: true });
    if (entries.length > 20000)
      return { files, unverifiable: "more than 20000 directory entries" };
    let total = 0;
    for (const e of entries) {
      if (!e.name.endsWith(".sql")) continue;
      if (e.isSymbolicLink()) {
        unverifiable = `symlinked migration file ${e.name} is not followed`;
        break;
      }
      if (!e.isFile()) continue;
      const bytes = readFileSync(scoped(root, joinRel(dir, e.name)));
      total += bytes.length;
      if (total > ATLAS_DIR_BYTES) {
        unverifiable = "directory exceeds the 256 MB read budget";
        break;
      }
      files.push({ name: e.name, bytes });
    }
  } catch (error) {
    unverifiable = `directory unreadable: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`;
  }
  return { files, unverifiable };
}

function cmpVersion(a: string, b: string) {
  const pa = a.split(/[._]/).map(Number);
  const pb = b.split(/[._]/).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
