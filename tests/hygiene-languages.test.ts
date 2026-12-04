// backstage-hygiene-ignore-file: synthetic fixtures intentionally contain violations
import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defaults } from "../src/core/config";
import { maskPython } from "../src/hygiene/python";
import {
  type HygieneReport,
  hygienePlan,
  hygieneScan,
} from "../src/hygiene/report";
import { maskRust } from "../src/hygiene/rust";

const dirs: string[] = [];
function fixture(files: Record<string, string>) {
  const p = realpathSync(
    mkdtempSync(join(tmpdir(), "backstage-hygiene-lang-")),
  );
  dirs.push(p);
  for (const [f, v] of Object.entries(files)) {
    mkdirSync(dirname(join(p, f)), { recursive: true });
    writeFileSync(join(p, f), v);
  }
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});
const at = (r: HygieneReport, rule: string) =>
  r.findings.filter((f) => f.rule === rule);
const symbols = (r: HygieneReport, rule: string) =>
  at(r, rule)
    .map((f) => f.symbol)
    .sort();
const paths = (r: HygieneReport, rule: string) =>
  at(r, rule)
    .map((f) => f.path)
    .sort();

describe("Python", () => {
  const PY: Record<string, string> = {
    "pyproject.toml": [
      "[project]",
      'name = "svc"',
      'dependencies = ["requests>=2", "PyYAML", "numpy", "typing", "flask"]',
      "[project.scripts]",
      'svc = "svc.cli:main"',
      "[dependency-groups]",
      'dev = ["pytest", "freezegun"]',
      "[tool.svc]",
      'plugin = "svc.plugin_loaded:hook"',
    ].join("\n"),
    "svc/__init__.py": "from .core import run\n__all__ = ['run']\n",
    "svc/cli.py": [
      "import os",
      "import sys",
      "import json  # noqa: F401",
      "from svc.core import run",
      "from svc import helpers",
      "import requests",
      "import boto3",
      "import freezegun",
      "",
      "def main():",
      '    print(f"{sys.argv}")',
      '    with freezegun.freeze_time("2020-01-01"):',
      "        helpers.go()",
      '    run(requests, boto3.client("s3"))',
      "",
      "def _unused_private():",
      "    pass",
      "",
      "def orphan_function():",
      "    pass",
    ].join("\n"),
    "svc/core.py": [
      '"""Core.',
      "",
      "Example: import missingpkg",
      '"""',
      "import yaml",
      "",
      "def run(x, client=None):",
      "    return yaml.safe_load(x)",
      "",
      "class Service:",
      "    def _helper(self):",
      "        return 1",
      "",
      "    def _used(self):",
      "        return 2",
      "",
      "    def call(self):",
      "        return self._used()",
    ].join("\n"),
    "svc/helpers.py": [
      "from svc.core import Service",
      "",
      "def go():",
      "    return Service().call()",
      "",
      "@register",
      "def decorated():",
      "    pass",
    ].join("\n"),
    "svc/dead_module.py": "def nothing():\n    pass\n",
    "svc/plugin_loaded.py": "def hook():\n    pass\n",
    "tests/test_cli.py":
      "import pytest\nfrom svc.cli import main\n\ndef test_main():\n    main()\n",
  };

  test("modules, imports, definitions, and dependencies", () => {
    const r = hygieneScan(fixture(PY), defaults, {
      checks: ["dead-code", "dependencies"],
    });
    expect(paths(r, "unused-file")).toEqual(["svc/dead_module.py"]);
    expect(at(r, "unused-file")[0].confidence).toBe("medium");
    // tests/test_cli.py imports pytest without using it (a genuine F401).
    expect(symbols(r, "unused-import")).toEqual(["os", "pytest"]);
    expect(symbols(r, "unused-symbol")).toEqual([
      "_helper",
      "_unused_private",
      "orphan_function",
    ]);
    expect(
      at(r, "unused-symbol").find((f) => f.symbol === "orphan_function")
        ?.confidence,
    ).toBe("low");
    expect(symbols(r, "unused-dependency")).toEqual(["flask", "numpy"]);
    expect(symbols(r, "stdlib-dependency")).toEqual(["typing"]);
    expect(symbols(r, "unlisted-dependency")).toEqual(["boto3"]);
    expect(symbols(r, "dev-dependency-in-production")).toEqual(["freezegun"]);
    expect(r.languages.python).toMatchObject({
      modules: 7,
      manifests: ["pyproject.toml"],
    });
    // Docstrings, f-strings, decorators, __all__, noqa, and string references are respected.
    const all = JSON.stringify(r.findings);
    for (const absent of [
      "missingpkg",
      "decorated",
      "plugin_loaded",
      '"json"',
      '"sys"',
    ])
      expect(all).not.toContain(absent);
    // Symbols inside a module already reported unused are not repeated (cascade suppression).
    expect(at(r, "unused-symbol").some((f) => f.symbol === "nothing")).toBe(
      false,
    );
  });

  test("masking keeps code, f-string expressions, and line structure", () => {
    const src =
      'x = """import a\nimport b"""  # import c\ny = f"{name} and {{literal}}"\n';
    const masked = maskPython(src);
    expect(masked.length).toBe(src.length);
    expect(masked).not.toContain("import a");
    expect(masked).not.toContain("import c");
    expect(masked).toContain("name");
    expect(masked).not.toContain("literal");
    expect(maskPython(src, true)).toContain("import a");
  });
});

describe("Go", () => {
  test("U1000-style unused identifiers, internal packages, and go.mod requirements", () => {
    const root = fixture({
      "go.mod":
        "module example.com/app\n\ngo 1.22\n\nrequire github.com/pkg/errors v0.9.1\n",
      "main.go": [
        "package main",
        "",
        'import (\n\t"fmt"\n\t"example.com/app/internal/used"\n)',
        "",
        'const version = "1"',
        "var unusedVar = 3",
        "type unusedType struct{}",
        "",
        "const (\n\ta = iota\n\tb\n)",
        "",
        "func helper() {}",
        "func usedHelper() int { return 1 }",
        "func Exported() {}",
        "func main() { fmt.Println(version, usedHelper(), used.Do()) }",
      ].join("\n"),
      "internal/used/used.go":
        "package used\n\nfunc Do() int { return helper2() }\nfunc helper2() int { return 1 }\n",
      "internal/used/used_test.go": "package used\n\nfunc testOnly() {}\n",
      "internal/dead/dead.go": "package dead\n\nfunc X() {}\n",
    });
    const r = hygieneScan(root, defaults, {
      checks: ["dead-code", "dependencies"],
    });
    expect(symbols(r, "unused-symbol")).toEqual([
      "Exported",
      "helper",
      "unusedType",
      "unusedVar",
    ]);
    expect(symbols(r, "unused-package")).toEqual([
      "example.com/app/internal/dead",
    ]);
    expect(symbols(r, "unused-dependency")).toEqual(["github.com/pkg/errors"]);
    expect(r.languages.go).toMatchObject({ modules: 1, packages: 3 });
  });
});

describe("Rust", () => {
  test("orphaned files, private functions, crate and workspace dependencies", () => {
    const root = fixture({
      "Cargo.toml":
        '[workspace]\nmembers = ["crates/core"]\n\n[workspace.dependencies]\nserde = "1"\nunused-ws = "1"\n',
      "crates/core/Cargo.toml":
        '[package]\nname = "core"\n\n[dependencies]\nserde = { workspace = true }\nanyhow = "1"\n\n[[bin]]\nname = "tool"\npath = "src/tools/tool.rs"\n',
      "crates/core/src/lib.rs": [
        "mod utils;",
        "pub mod net;",
        "mod inline {",
        "    mod nested;",
        "}",
        "fn private_unused() {}",
        "fn used_private() -> i32 { 1 }",
        "pub fn api<'a>(s: &'a str) -> &'a str { let _ = used_private(); let c = '{'; s }",
        "#[test]",
        "fn a_test() {}",
        "pub fn later() { todo!() }",
      ].join("\n"),
      "crates/core/src/utils.rs": "pub fn u() {}\n",
      "crates/core/src/net/mod.rs": "mod http;\n",
      "crates/core/src/net/http.rs": "pub fn h() {}\n",
      "crates/core/src/net/stale.rs": "pub fn s() {}\n",
      "crates/core/src/inline/nested.rs": "pub fn n() {}\n",
      "crates/core/src/old.rs": "pub fn legacy() {}\n",
      "crates/core/src/tools/tool.rs": "use serde::Serialize;\nfn main() {}\n",
    });
    const r = hygieneScan(root, defaults);
    expect(paths(r, "orphaned-source-file")).toEqual([
      "crates/core/src/net/stale.rs",
      "crates/core/src/old.rs",
    ]);
    expect(at(r, "orphaned-source-file")[0].confidence).toBe("high");
    expect(symbols(r, "unused-symbol")).toEqual(["private_unused"]);
    expect(
      at(r, "unused-dependency")
        .map((f) => `${f.path}:${f.symbol}`)
        .sort(),
    ).toEqual(["Cargo.toml:unused-ws", "crates/core/Cargo.toml:anyhow"]);
    expect(at(r, "debt-marker").map((f) => f.symbol)).toEqual(["todo!"]);
    expect(r.languages.rust).toMatchObject({ crates: 1 });
  });

  test("lexer keeps lifetimes, masks char literals, raw strings, and nested comments", () => {
    const src =
      "fn f<'a>(x: &'a str) { let c = '}'; let r = r#\"a\"}\"#; /* /* { */ */ }";
    const masked = maskRust(src);
    expect(masked.length).toBe(src.length);
    expect(masked).toContain("<'a>");
    expect((masked.match(/\{/g) ?? []).length).toBe(
      (masked.match(/\}/g) ?? []).length,
    );
  });
});

describe("Java, Kotlin, and JS/TS imports", () => {
  test("private members with reflective guards", () => {
    const root = fixture({
      "src/main/java/com/x/Util.java": [
        "package com.x;",
        "public class Util {",
        "  private static final long serialVersionUID = 1L;",
        "  private int unusedField;",
        "  private int count;",
        '  private String name() { return "x"; }',
        "  private void used() { count++; }",
        "  @Inject private Object injected;",
        "  public void run() { used(); }",
        "}",
      ].join("\n"),
      "src/main/java/com/x/Model.java":
        "@Entity\npublic class Model { private Long id; }\n",
      "src/main/kotlin/App.kt": [
        "class App {",
        "  private val unusedProp = 1",
        "  private fun unusedFun() {}",
        "  private fun usedFun() = 2",
        "  fun go() = usedFun()",
        "  fun later(): Int = TODO()",
        "}",
      ].join("\n"),
      "src/test/java/com/x/UtilTest.java":
        "class UtilTest {\n  @Disabled\n  void t() {}\n}\n",
    });
    const r = hygieneScan(root, defaults, { checks: ["dead-code", "debt"] });
    expect(symbols(r, "unused-private-member")).toEqual([
      "name",
      "unusedField",
      "unusedFun",
      "unusedProp",
    ]);
    expect(at(r, "skipped-test").map((f) => f.path)).toEqual([
      "src/test/java/com/x/UtilTest.java",
    ]);
    expect(at(r, "debt-marker").map((f) => f.symbol)).toEqual(["TODO()"]);
    expect(r.languages.jvm).toMatchObject({ files: 4 });
  });

  test("JS/TS unused imports respect templates, JSX runtime, and type usage", () => {
    const root = fixture({
      "src/a.ts":
        'import { used, unused } from "./b";\nimport Def from "./c";\nimport * as ns from "./d";\nimport type { T, Used2 } from "./e";\nexport const x: Used2 = used;\n',
      "src/b.ts": "export const used = 1; export const unused = 2;\n",
      "src/c.ts": "export default 1;\n",
      "src/d.ts": "export const d = 1;\n",
      "src/e.ts": "export type T = 1; export type Used2 = number;\n",
      "src/App.vue":
        '<template><my-button /></template>\n<script setup lang="ts">\nimport MyButton from "./MyButton.vue";\nimport Unused from "./U.vue";\n</script>\n',
      "src/View.tsx":
        'import React from "react";\nexport const V = () => <div />;\n',
    });
    const r = hygieneScan(root, defaults, { checks: ["dead-code"] });
    expect(
      at(r, "unused-import")
        .map((f) => `${f.path}:${f.symbol}`)
        .sort(),
    ).toEqual([
      "src/App.vue:Unused",
      "src/a.ts:Def",
      "src/a.ts:T",
      "src/a.ts:ns",
      "src/a.ts:unused",
    ]);
  });
});

describe("debt across languages and plan batching", () => {
  test("Ruby, PHP, Go Ginkgo, and Elixir leftovers", () => {
    const root = fixture({
      "spec/user_spec.rb":
        'describe User do\n  fit "focuses" do\n  end\n  xit "skips" do\n  end\nend\n',
      "app/models/user.rb":
        "class User\n  def go\n    binding.pry\n  end\nend\n",
      "app/x.php": "<?php\nfunction f($x) { dd($x); return $this->dump(); }\n",
      "tests/FooTest.php":
        "<?php\nclass FooTest { function testA() { $this->markTestSkipped('later'); } }\n",
      "pkg/x_test.go": 'package pkg\n\nvar _ = FIt("focus", func() {})\n',
      "lib/x.ex": "defmodule X do\n  def go, do: IEx.pry()\nend\n",
    });
    const r = hygieneScan(root, defaults, { checks: ["debt"] });
    expect(paths(r, "focused-test")).toEqual([
      "pkg/x_test.go",
      "spec/user_spec.rb",
    ]);
    expect(paths(r, "skipped-test")).toEqual([
      "spec/user_spec.rb",
      "tests/FooTest.php",
    ]);
    expect(paths(r, "debug-statement")).toEqual([
      "app/models/user.rb",
      "app/x.php",
      "lib/x.ex",
    ]);
  });

  test("new rules land in the right plan batches", () => {
    const root = fixture({
      "go.mod": "module example.com/m\n\ngo 1.22\n",
      "main.go": "package main\n\nfunc unused() {}\nfunc main() {}\n",
      "internal/dead/dead.go": "package dead\n",
      "app/main.py": 'import os\n\nif __name__ == "__main__":\n    pass\n',
    });
    const plan = hygienePlan(root, defaults);
    const batchOf = (rule: string) =>
      plan.batches
        .find((b) => b.items.some((i) => i.rule === rule))
        ?.batch.slice(0, 2);
    expect(batchOf("unused-import")).toBe("2.");
    expect(batchOf("unused-package")).toBe("3.");
    expect(batchOf("unused-symbol")).toBe("4.");
  });
});

describe("migrations across frameworks", () => {
  test("Diesel, Laravel, Ecto, goose-Go, Doctrine, and raw SQL in Django, Alembic, and Rails", () => {
    const root = fixture({
      "migrations/2024-01-01-000000_create_users/up.sql":
        "CREATE TABLE users (id int);\n",
      "migrations/2024-01-01-000000_create_users/down.sql":
        "DROP TABLE users;\n",
      "migrations/2024-02-01-000000_drop_legacy/up.sql": "DROP TABLE legacy;\n",
      "database/migrations/2024_01_01_000000_drop_col.php": [
        "<?php",
        "return new class extends Migration {",
        "  public function up() {",
        "    Schema::table('users', function (Blueprint $t) { $t->dropColumn('age'); });",
        "    DB::statement('ALTER TABLE users RENAME COLUMN a TO b');",
        "  }",
        "  public function down() { Schema::drop('x'); }",
        "};",
      ].join("\n"),
      "database/migrations/2024_01_01_000000_other.php":
        "<?php\n// same version\n",
      "priv/repo/migrations/20240101000000_add.exs":
        "defmodule M do\n  def change do\n    create index(:users, [:email], concurrently: true)\n    alter table(:users) do\n      remove :legacy\n    end\n  end\nend\n",
      "db/migrations/00002_go.go":
        'package migrations\n\nfunc upX(ctx context.Context, tx *sql.Tx) error {\n\t_, err := tx.ExecContext(ctx, "DROP TABLE audit")\n\treturn err\n}\n\nfunc downX(ctx context.Context, tx *sql.Tx) error {\n\t_, err := tx.ExecContext(ctx, "DROP TABLE other")\n\treturn err\n}\n',
      "migrations/Version20240101000000.php":
        "<?php\nfinal class Version20240101000000 { public function up(Schema $s): void { $this->addSql('ALTER TABLE users DROP email'); } public function down(Schema $s): void { $this->addSql('DROP TABLE users'); } }\n",
      "app/migrations/0002_raw.py":
        'from django.db import migrations\n\nclass Migration(migrations.Migration):\n    operations = [migrations.RunSQL("ALTER TABLE t DROP COLUMN c", reverse_sql="SELECT 1")]\n',
      "alembic/versions/abc_rev.py":
        'def upgrade():\n    op.execute("TRUNCATE logs")\n\ndef downgrade():\n    op.execute("DROP TABLE x")\n',
      "db/migrate/20240102000000_raw.rb":
        "class Raw < ActiveRecord::Migration[7.1]\n  def up\n    execute <<~SQL\n      DROP TABLE old_things;\n    SQL\n  end\nend\n",
    });
    const r = hygieneScan(root, defaults, { checks: ["migrations"] });
    const formats = Object.fromEntries(
      (r.migrations?.directories ?? []).map((d) => [d.path, d.format]),
    );
    expect(formats).toMatchObject({
      migrations: "diesel",
      "database/migrations": "laravel",
      "priv/repo/migrations": "ecto",
      "db/migrations": "goose-go",
    });
    const loc = (rule: string) =>
      at(r, rule)
        .map((f) => `${f.path}:${f.line}`)
        .sort();
    expect(loc("migration-drop-table")).toEqual([
      "db/migrate/20240102000000_raw.rb:4",
      "db/migrations/00002_go.go:4",
      "migrations/2024-02-01-000000_drop_legacy/up.sql:1",
    ]);
    expect(loc("migration-drop-column")).toEqual([
      "app/migrations/0002_raw.py:4",
      "database/migrations/2024_01_01_000000_drop_col.php:4",
      "migrations/Version20240101000000.php:2",
      "priv/repo/migrations/20240101000000_add.exs:5",
    ]);
    expect(loc("migration-rename-column")).toEqual([
      "database/migrations/2024_01_01_000000_drop_col.php:5",
    ]);
    expect(loc("migration-truncate")).toEqual([
      "alembic/versions/abc_rev.py:2",
    ]);
    expect(loc("migration-concurrent-in-transaction")).toEqual([
      "priv/repo/migrations/20240101000000_add.exs:3",
    ]);
    expect(loc("migration-missing-down")).toEqual([
      "migrations/2024-02-01-000000_drop_legacy/up.sql:1",
    ]);
    expect(at(r, "migration-duplicate-version").map((f) => f.path)).toEqual([
      "database/migrations/2024_01_01_000000_other.php",
    ]);
  });
});
