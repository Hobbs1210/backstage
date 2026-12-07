---
name: backstage-hygiene-python
description: Find dead Python code and dependency drift - modules nothing imports, unused imports, unreferenced functions, classes, and private methods, plus missing, unused, dev-only-in-production, and standard-library dependencies - while protecting framework registration (Django, Flask, FastAPI, Celery, pytest, Airflow). Use for Python cleanup, vulture/ruff F401/deptry questions, or "which packages in requirements.txt are unused".
---

# Find dead Python code and dependency drift

## When to use

Cleaning up a Python service, library, or Django/Flask/FastAPI app; trimming `pyproject.toml`, `requirements*.txt`, `setup.cfg`, or `Pipfile`; or preparing Python candidates for `backstage-hygiene-cleanup`.

## Procedure

1. Run `backstage hygiene scan --check dead-code,dependencies --json` and read `languages.python` (modules and manifests found) and `notEvaluated`. Entry points come from tests, `__main__` guards, `manage.py`, `conftest.py`, scripts, Django auto-discovered modules (models, admin, apps, urls, signals, tasks, management commands, templatetags, migrations), Alembic, Airflow `dags/`, Scrapy spiders, and any dotted module path in config or string literals (`[project.scripts]`, `[project.gui-scripts]`, entry points, `console_scripts`, `INSTALLED_APPS`, Celery includes, Procfiles). Those modules are reachability roots, so everything they import is live too.
2. Resolve `unlisted-dependency` (deptry DEP001) first: an import that works only because the active environment happens to have the package breaks on a clean install. Then `dev-dependency-in-production` (DEP004) and `stdlib-dependency` (DEP005).
3. Treat `unused-dependency` (DEP002) as low confidence: distribution and import names differ (`PyYAML` → `yaml`, `beautifulsoup4` → `bs4`), and plugins load by entry point. Check `pip show -f <dist>` or `uv tree` for the import name before removing.
4. For `unused-file`, `unused-symbol`, and `unused-import`, check what static analysis misses: `importlib.import_module`/`__import__` with built names, `getattr`, decorators that register callables (routes, tasks, signals, fixtures, CLI commands), `__all__` and package re-exports, plugin entry points, and consumers of a published library. Mark intentional re-exports with `import x as x` or `__all__`, and side-effect imports with `# noqa: F401`.
5. Confirm with the upstream analyzers when installed: `vulture . --min-confidence 80` (keep a whitelist file for framework names instead of deleting them), `ruff check --select F401,F841 --output-format json .`, and `deptry .` inside the project's virtualenv.
6. Hand proven candidates to `backstage hygiene plan` and `backstage-hygiene-cleanup`; remove packages with the project's tool (`uv remove`, `poetry remove`, `pip-compile`) and verify a clean install and the test suite.

## Gates and approvals

Read-only review. Never run `ruff --fix`, autoflake, or package removals outside a reviewed `hygiene-cleanup` batch, and never install packages to "test" a hypothesis without network approval.

## Evidence and exit criteria

Per-candidate decision with the dynamic-use checks performed, upstream analyzer output (or "unavailable"), and clean-install plus test results after removal.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect vulture` (upstream content stays in its source repository); dependency rules mirror `backstage registry inspect deptry`.
- Local fallback: `backstage hygiene scan` parses Python with a string- and f-string-aware lexer, builds the module graph, and reads pyproject, setup.cfg, setup.py, Pipfile, and requirements files offline.
