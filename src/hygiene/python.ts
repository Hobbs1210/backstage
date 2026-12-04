import { isTestPath } from "../compliance/common";
import type { Issue } from "./rules";
import { dirOf, isGenerated, joinRel } from "./source";

/** Top-level names in `sys.stdlib_module_names` (CPython 3.8–3.13 union). */
const STDLIB = new Set(
  `__future__ __main__ _thread _ast _io _abc _collections_abc _weakref abc aifc antigravity argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii bisect builtins bz2 cProfile calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall concurrent configparser contextlib contextvars copy copyreg crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging lzma mailbox mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis nntplib nt ntpath nturl2path numbers opcode operator optparse os ossaudiodev pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile termios textwrap this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest urllib uu uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo`.split(
    /\s+/,
  ),
);

/** Distributions whose import name differs from the normalized distribution name. */
export const PY_IMPORTS: Record<string, string[]> = {
  pyyaml: ["yaml"],
  beautifulsoup4: ["bs4"],
  pillow: ["PIL"],
  "scikit-learn": ["sklearn"],
  "scikit-image": ["skimage"],
  "python-dateutil": ["dateutil"],
  "opencv-python": ["cv2"],
  "opencv-python-headless": ["cv2"],
  "opencv-contrib-python": ["cv2"],
  protobuf: ["google"],
  grpcio: ["grpc"],
  "grpcio-tools": ["grpc_tools"],
  attrs: ["attr", "attrs"],
  pyjwt: ["jwt"],
  "python-dotenv": ["dotenv"],
  "psycopg2-binary": ["psycopg2"],
  "psycopg-binary": ["psycopg"],
  "psycopg2-pool": ["psycopg2"],
  mysqlclient: ["MySQLdb"],
  pymysql: ["pymysql"],
  pyzmq: ["zmq"],
  pycryptodome: ["Crypto"],
  pycryptodomex: ["Cryptodome"],
  "faiss-cpu": ["faiss"],
  "faiss-gpu": ["faiss"],
  "google-cloud-storage": ["google"],
  "google-cloud-bigquery": ["google"],
  "google-auth": ["google"],
  "google-api-python-client": ["googleapiclient"],
  "typing-extensions": ["typing_extensions"],
  setuptools: ["setuptools", "pkg_resources"],
  "python-multipart": ["multipart", "python_multipart"],
  djangorestframework: ["rest_framework"],
  "django-cors-headers": ["corsheaders"],
  "django-filter": ["django_filters"],
  "django-environ": ["environ"],
  "django-extensions": ["django_extensions"],
  "python-jose": ["jose"],
  "python-magic": ["magic"],
  "ruamel.yaml": ["ruamel"],
  pymongo: ["pymongo", "bson", "gridfs"],
  "msgpack-python": ["msgpack"],
  "email-validator": ["email_validator"],
  "pydantic-settings": ["pydantic_settings"],
  "sentry-sdk": ["sentry_sdk"],
  "azure-identity": ["azure"],
  "azure-storage-blob": ["azure"],
  "azure-functions": ["azure"],
  "markdown-it-py": ["markdown_it"],
  pyserial: ["serial"],
  pyusb: ["usb"],
  "python-socketio": ["socketio"],
  "python-engineio": ["engineio"],
  "websocket-client": ["websocket"],
  "discord.py": ["discord"],
  "pytorch-lightning": ["pytorch_lightning", "lightning"],
  "tensorflow-gpu": ["tensorflow"],
  "tensorflow-cpu": ["tensorflow"],
  torch: ["torch"],
  "opentelemetry-api": ["opentelemetry"],
  "opentelemetry-sdk": ["opentelemetry"],
  "importlib-metadata": ["importlib_metadata"],
  "importlib-resources": ["importlib_resources"],
  "zope.interface": ["zope"],
  "backports.zoneinfo": ["backports"],
  pywin32: ["win32api", "win32con", "pywintypes", "win32com"],
  fonttools: ["fontTools"],
  pyopenssl: ["OpenSSL"],
  ldap3: ["ldap3"],
  "python-ldap": ["ldap"],
  pyinstaller: ["PyInstaller"],
  jinja2: ["jinja2"],
  markupsafe: ["markupsafe"],
  "boto3-stubs": ["boto3"],
  "requirements-parser": ["requirements"],
  "python-json-logger": ["pythonjsonlogger"],
  "pre-commit-hooks": ["pre_commit_hooks"],
};
/** Command-line tools, test runners, stubs, and build backends that are rarely imported. */
const PY_TOOLS =
  /^(?:pytest(?:-.+)?|black|ruff|mypy|flake8(?:-.+)?|isort|pylint|pre-commit|tox|nox|coverage|twine|build|wheel|pip|pip-tools|uv|hatch(?:ling)?|poetry(?:-.+)?|gunicorn|uvicorn|hypercorn|daphne|waitress|celery|sphinx(?:-.+)?|mkdocs(?:-.+)?|ipython|ipykernel|jupyter(?:lab)?|notebook|types-.+|.+-stubs|bandit|safety|pyright|debugpy|honcho|invoke|watchdog|alembic|django-debug-toolbar|psycopg2-binary|psycopg-binary|vulture|deptry|setuptools(?:-scm)?|flit(?:-core)?|pdm(?:-backend)?|maturin|cython|nuitka|pyinstaller|bump2version|commitizen|towncrier|python)$/i;

/** Test runners and build tooling imported by tests and setup scripts but installed by tox/nox/CI. */
const TOOL_IMPORTS = new Set([
  "pytest",
  "_pytest",
  "setuptools",
  "pkg_resources",
  "nox",
  "invoke",
  "mypy",
  "hypothesis",
  "IPython",
]);
const FIXTURE =
  /(?:^|\/)(?:fixtures?|__fixtures__|testdata|test-data|test_data)\//;

const norm = (dist: string) => dist.toLowerCase().replace(/[-.]+/g, "_");

/**
 * Blanks Python comments and string contents (keeping f-string expressions and
 * line structure) so regex scanners see only code.
 */
export function maskPython(text: string, keepStrings = false) {
  const out: string[] = [];
  const n = text.length;
  let i = 0;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  while (i < n) {
    const ch = text[i];
    if (ch === "#") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      out.push(blank(text.slice(i, stop)));
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let p = i - 1;
      while (p >= 0 && /[rRbBuUfF]/.test(text[p]) && i - p <= 2) p--;
      const prefix = text.slice(p + 1, i).toLowerCase();
      const fstring = prefix.includes("f");
      const raw = prefix.includes("r");
      const triple = text.startsWith(ch.repeat(3), i);
      const quote = triple ? ch.repeat(3) : ch;
      let j = i + quote.length;
      while (j < n) {
        if (text[j] === "\\" && !raw) {
          j += 2;
          continue;
        }
        if (text.startsWith(quote, j)) break;
        if (!triple && text[j] === "\n") break;
        j++;
      }
      const end = Math.min(
        j + (text.startsWith(quote, j) ? quote.length : 0),
        n,
      );
      const body = text.slice(i + quote.length, Math.max(i + quote.length, j));
      let masked = keepStrings ? body : blank(body);
      if (!keepStrings && fstring) {
        // Keep {expression} contents so names used only in f-strings still count.
        const chars = [...masked];
        let depth = 0;
        for (let k = 0; k < body.length; k++) {
          if (body[k] === "{" && body[k + 1] === "{" && depth === 0) {
            k++;
            continue;
          }
          if (body[k] === "{") depth++;
          else if (body[k] === "}" && depth > 0) depth--;
          else if (depth > 0) chars[k] = body[k];
        }
        masked = chars.join("");
      }
      out.push(quote, masked, text.slice(i + quote.length + body.length, end));
      i = end;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

interface PyImport {
  line: number;
  /** Absolute dotted module (after resolving relative dots), or null when unresolvable. */
  module: string | null;
  level: number;
  names: { name: string; alias?: string }[];
  star: boolean;
  from: boolean;
  guarded: boolean;
  noqa: boolean;
  /** Character range of the statement in the masked text. */
  start: number;
  end: number;
}

function parseImports(masked: string, raw: string, packageOf: string) {
  const imports: PyImport[] = [];
  const lines = masked.split("\n");
  const rawLines = raw.split("\n");
  const offsets: number[] = [];
  let acc = 0;
  for (const l of lines) {
    offsets.push(acc);
    acc += l.length + 1;
  }
  const guardedAt = (idx: number) => {
    const indent = /^\s*/.exec(lines[idx])?.[0].length ?? 0;
    if (!indent) return false;
    for (let k = idx - 1; k >= 0 && k >= idx - 6; k--) {
      const l = lines[k];
      if (!l.trim()) continue;
      const ind = /^\s*/.exec(l)?.[0].length ?? 0;
      if (ind < indent) return /^\s*try\s*:/.test(l);
    }
    return false;
  };
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    let stmt = line;
    let last = idx;
    if (/^\s*from\s+[\w.]+\s+import\s*\(/.test(line) && !line.includes(")")) {
      while (last + 1 < lines.length && !lines[last].includes(")")) {
        last++;
        stmt += ` ${lines[last]}`;
      }
    }
    while (/\\\s*$/.test(stmt) && last + 1 < lines.length) {
      last++;
      stmt = `${stmt.replace(/\\\s*$/, " ")}${lines[last]}`;
    }
    const noqa = /#\s*noqa\b(?!:\s*(?!.*F401))/i.test(
      rawLines.slice(idx, last + 1).join(" "),
    );
    const fromMatch = /^\s*from\s+(\.*)([\w.]*)\s+import\s+\(?([^)]*)\)?/.exec(
      stmt,
    );
    if (fromMatch) {
      const level = fromMatch[1].length;
      let module: string | null = fromMatch[2] || "";
      if (level) {
        const parts = packageOf ? packageOf.split(".") : [];
        if (level - 1 > parts.length) module = null;
        else {
          const base = parts.slice(0, parts.length - (level - 1)).join(".");
          module = [base, fromMatch[2]].filter(Boolean).join(".");
        }
      }
      const list = fromMatch[3].trim();
      imports.push({
        line: idx + 1,
        module,
        level,
        star: list === "*",
        from: true,
        names:
          list === "*"
            ? []
            : list
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
                .map((s) => {
                  const [name, alias] = s.split(/\s+as\s+/);
                  return { name: name.trim(), alias: alias?.trim() };
                }),
        guarded: guardedAt(idx),
        noqa,
        start: offsets[idx],
        end: offsets[last] + lines[last].length,
      });
      idx = last;
      continue;
    }
    const importMatch =
      /^\s*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)\s*$/.exec(
        stmt,
      );
    if (importMatch)
      for (const part of importMatch[1].split(",")) {
        const [name, alias] = part.trim().split(/\s+as\s+/);
        imports.push({
          line: idx + 1,
          module: name.trim(),
          level: 0,
          star: false,
          from: false,
          names: [{ name: name.trim(), alias: alias?.trim() }],
          guarded: guardedAt(idx),
          noqa,
          start: offsets[idx],
          end: offsets[last] + lines[last].length,
        });
      }
    idx = last;
  }
  return imports;
}

function words(text: string) {
  const freq = new Map<string, number>();
  for (const m of text.matchAll(/[A-Za-z_]\w*/g))
    freq.set(m[0], (freq.get(m[0]) ?? 0) + 1);
  return freq;
}

interface PyManifest {
  path: string;
  dir: string;
  runtime: { name: string; line: number }[];
  dev: { name: string; line: number }[];
  hasEntries: boolean;
}

function lineOfName(text: string, name: string) {
  const idx = text.search(
    new RegExp(
      `(?:^|["'\\s])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`,
      "im",
    ),
  );
  return idx === -1
    ? 1
    : text.slice(0, idx).split("\n").length + (text[idx] === "\n" ? 1 : 0);
}

const distName = (spec: string) =>
  /^\s*([A-Za-z0-9][\w.-]*)/.exec(spec)?.[1] ?? null;

function readManifests(
  files: string[],
  read: (p: string) => string | null,
): PyManifest[] {
  const out: PyManifest[] = [];
  for (const f of files) {
    const name = f.split("/").pop() ?? f;
    const text = read(f);
    if (text === null) continue;
    const runtime: { name: string; line: number }[] = [];
    const dev: { name: string; line: number }[] = [];
    const push = (list: typeof runtime, spec: string) => {
      const d = distName(spec);
      if (d && d.toLowerCase() !== "python" && !d.startsWith("-"))
        list.push({ name: d, line: lineOfName(text, d) });
    };
    let hasEntries = false;
    if (name === "pyproject.toml") {
      let toml: Record<string, unknown> = {};
      try {
        toml = Bun.TOML.parse(text) as Record<string, unknown>;
      } catch {
        continue;
      }
      const project = (toml.project ?? {}) as Record<string, unknown>;
      for (const s of (project.dependencies as string[] | undefined) ?? [])
        push(runtime, s);
      hasEntries ||= Boolean(
        project.scripts || project["gui-scripts"] || project["entry-points"],
      );
      const groups = (toml["dependency-groups"] ?? {}) as Record<
        string,
        unknown[]
      >;
      for (const list of Object.values(groups))
        for (const s of list) if (typeof s === "string") push(dev, s);
      const optional = (project["optional-dependencies"] ?? {}) as Record<
        string,
        string[]
      >;
      for (const [group, list] of Object.entries(optional))
        if (/^(?:dev|test|tests|lint|docs|typing)$/i.test(group))
          for (const s of list) push(dev, s);
      const poetry = ((toml.tool as Record<string, unknown> | undefined)
        ?.poetry ?? {}) as Record<string, unknown>;
      for (const d of Object.keys((poetry.dependencies as object) ?? {}))
        push(runtime, d);
      for (const d of Object.keys((poetry["dev-dependencies"] as object) ?? {}))
        push(dev, d);
      for (const g of Object.values(
        (poetry.group as Record<string, { dependencies?: object }>) ?? {},
      ))
        for (const d of Object.keys(g.dependencies ?? {})) push(dev, d);
      hasEntries ||= Boolean(poetry.scripts);
    } else if (name === "setup.cfg") {
      const req = /install_requires\s*=\s*((?:\n[ \t]+.+)+)/.exec(text);
      for (const l of req?.[1].split("\n") ?? [])
        if (l.trim()) push(runtime, l.trim());
      hasEntries ||= /console_scripts\s*=/.test(text);
    } else if (name === "setup.py") {
      const req = /install_requires\s*=\s*\[([\s\S]*?)\]/.exec(text);
      for (const m of req?.[1].matchAll(/["']([^"']+)["']/g) ?? [])
        push(runtime, m[1]);
      hasEntries ||= /entry_points\s*=/.test(text);
    } else if (name === "Pipfile") {
      let section = "";
      for (const l of text.split("\n")) {
        const h = /^\s*\[([^\]]+)\]/.exec(l);
        if (h) {
          section = h[1];
          continue;
        }
        const dep = /^\s*["']?([A-Za-z0-9][\w.-]*)["']?\s*=/.exec(l);
        if (dep && section === "packages") push(runtime, dep[1]);
        if (dep && section === "dev-packages") push(dev, dep[1]);
      }
    } else if (
      /^requirements.*\.txt$/.test(name) ||
      /\/requirements\/[^/]+\.txt$/.test(f)
    ) {
      const isDev = /dev|test|lint|doc|ci/i.test(f.split("/").pop() ?? "");
      for (const l of text.split("\n")) {
        if (/^\s*(?:#|-|$)/.test(l)) continue;
        push(isDev ? dev : runtime, l);
      }
    } else continue;
    out.push({
      path: f,
      dir: /\/requirements\/[^/]+\.txt$/.test(f) ? dirOf(dirOf(f)) : dirOf(f),
      runtime,
      dev,
      hasEntries,
    });
  }
  return out;
}

export interface PythonReport {
  issues: Issue[];
  modules: number;
  manifests: string[];
  notEvaluated: string[];
}

const DJANGO_AUTO =
  /(?:^|\/)(?:models|admin|apps|urls|signals|tasks|checks|consumers|routing|context_processors|wsgi|asgi|celery|settings[^/]*)\.py$|(?:^|\/)(?:management\/commands|templatetags|migrations)\/[^/]+\.py$/;
const ENTRY_FILES =
  /(?:^|\/)(?:__main__|manage|setup|conftest|noxfile|fabfile|tasks|wsgi|asgi|gunicorn\.conf|gunicorn_config)\.py$|(?:^|\/)(?:docs\/conf|alembic\/env|migrations\/env)\.py$|(?:^|\/)(?:scripts|bin|tools|examples|dags|spiders|plugins|notebooks|benchmarks?)\/[^/]+\.py$|(?:^|\/)(?:alembic|migrations)\/versions\/[^/]+\.py$/;
const FRAMEWORK_METHOD =
  /^(?:get|post|put|patch|delete|head|options|dispatch|setUp|tearDown|setUpClass|tearDownClass|setUpTestData|run|handle|ready|save|clean|validate|perform_create|perform_update|get_queryset|get_object|get_context_data|get_serializer_class|form_valid|has_permission|has_object_permission|visit_\w+|do_\w+|on_\w+|test\w*|pytest_\w+|main)$/;

/**
 * Python hygiene: module reachability, unused imports (pyflakes F401 style),
 * unused top-level and private definitions (vulture style), and declared vs
 * imported dependencies (deptry DEP001/DEP002/DEP004/DEP005 style).
 */
export function analyzePython(
  files: string[],
  read: (path: string) => string | null,
  ignoreReasonOf: (path: string) => string | null,
  textCorpus: () => string,
): PythonReport {
  const issues: Issue[] = [];
  const notEvaluated: string[] = [];
  // Fixture projects (deliberately broken samples with their own manifests) are not the project's code.
  const pyFiles = files.filter((f) => f.endsWith(".py") && !FIXTURE.test(f));
  const manifestFiles = files.filter(
    (f) =>
      !FIXTURE.test(f) &&
      /(?:^|\/)(?:pyproject\.toml|setup\.cfg|setup\.py|Pipfile|requirements[^/]*\.txt|requirements\/[^/]+\.txt)$/.test(
        f,
      ),
  );
  if (!pyFiles.length)
    return { issues, modules: 0, manifests: [], notEvaluated };
  const manifests = readManifests(manifestFiles, read);
  const projectDirs = [...new Set(["", ...manifests.map((m) => m.dir)])].sort(
    (a, b) => b.length - a.length,
  );
  // Source roots: project dirs, src/ layouts, and the parent of any package an import names
  // (maturin python-source, setuptools package-dir, monorepo layouts).
  const importTops = new Set<string>();
  for (const f of pyFiles)
    for (const m of (read(f) ?? "").matchAll(
      /^\s*(?:from|import)\s+([A-Za-z_]\w*)/gm,
    ))
      importTops.add(m[1]);
  const inferred = pyFiles
    .filter((f) => f.endsWith("/__init__.py"))
    .map(dirOf)
    .filter((d) => importTops.has(d.split("/").pop() ?? ""))
    .map(dirOf);
  const roots = [
    ...new Set([
      ...projectDirs.flatMap((d) => [d, joinRel(d, "src")]),
      ...inferred,
    ]),
  ].sort((a, b) => b.length - a.length);
  const moduleOf = new Map<string, string>();
  const fileModules = new Map<string, string>();
  for (const f of pyFiles) {
    const root = roots.find((r) => r === "" || f.startsWith(`${r}/`)) ?? "";
    const rel = root ? f.slice(root.length + 1) : f;
    const dotted = rel
      .replace(/\.py$/, "")
      .replace(/\/__init__$/, "")
      .replace(/\//g, ".");
    if (!/^[\w.]+$/.test(dotted)) continue;
    fileModules.set(f, dotted);
    if (!moduleOf.has(dotted)) moduleOf.set(dotted, f);
  }
  const topLevelLocal = new Set(
    [...moduleOf.keys()].map((m) => m.split(".")[0]),
  );
  for (const f of files) {
    const top = /^(?:src\/)?([\w]+)\//.exec(f)?.[1];
    if (top) topLevelLocal.add(top);
  }
  // Script-style sibling imports (`from utils import x` with sys.path tweaks) and the project's own name.
  for (const f of pyFiles) {
    topLevelLocal.add((f.split("/").pop() ?? "").replace(/\.py$/, ""));
    for (const seg of dirOf(f).split("/")) if (seg) topLevelLocal.add(seg);
  }
  for (const m of manifests)
    if (/pyproject\.toml$/.test(m.path)) {
      const name = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(
        read(m.path) ?? "",
      )?.[1];
      if (name) topLevelLocal.add(norm(name));
    }
  const corpus = textCorpus();
  const corpusWords = words(corpus);
  const parsed = new Map<
    string,
    { raw: string; masked: string; withStrings: string; imports: PyImport[] }
  >();
  for (const f of pyFiles) {
    const raw = read(f);
    if (raw === null) continue;
    const masked = maskPython(raw);
    const withStrings = maskPython(raw, true);
    const mod = fileModules.get(f) ?? "";
    const pkg = f.endsWith("__init__.py")
      ? mod
      : mod.split(".").slice(0, -1).join(".");
    parsed.set(f, {
      raw,
      masked,
      withStrings,
      imports: parseImports(masked, raw, pkg),
    });
  }
  const allWords = new Map<string, number>(corpusWords);
  for (const p of parsed.values())
    for (const [w, c] of words(p.withStrings))
      allWords.set(w, (allWords.get(w) ?? 0) + c);
  // String-literal contents only (settings, URL configs, task names, entry points).
  const pyStrings = [...parsed.values()]
    .map((p) => {
      let out = "";
      for (let k = 0; k < p.withStrings.length; k++)
        out +=
          p.masked[k] === p.withStrings[k]
            ? p.withStrings[k] === "\n"
              ? "\n"
              : " "
            : p.withStrings[k];
      return out.replace(/ {2,}/g, " ");
    })
    .join("\n");
  const referenced = `${corpus}\n${pyStrings}`;
  const stringWords = words(pyStrings);
  const fsLoader = [...parsed.values()].some((p) =>
    /\b(?:glob|iglob|listdir|scandir|iterdir|iter_modules|walk_packages|import_module|spec_from_file_location|run_path)\s*\(/.test(
      p.masked,
    ),
  );

  // Reachability.
  const djangoProject =
    pyFiles.some((f) => /(?:^|\/)manage\.py$/.test(f)) ||
    manifests.some((m) => m.runtime.some((d) => norm(d.name) === "django"));
  const entries = new Set<string>();
  for (const [f, p] of parsed) {
    if (
      isTestPath(f) ||
      /(?:^|\/)test_[^/]+\.py$|_test\.py$/.test(f) ||
      ENTRY_FILES.test(f) ||
      (djangoProject && DJANGO_AUTO.test(f)) ||
      /^\s*if\s+__name__\s*==\s*["']__main__["']\s*:/m.test(p.raw)
    )
      entries.add(f);
  }
  // Modules named by dotted path or file path in configuration or string
  // literals ([project.scripts], [project.gui-scripts], entry points,
  // console_scripts, Procfiles, CI, settings) are run by name: they are roots,
  // so the modules they import are live too.
  const namedByConfig = (f: string) => {
    const mod = fileModules.get(f);
    if (!mod || f.endsWith("__init__.py")) return false;
    return (
      new RegExp(`(?<![\\w.])${mod.replace(/\./g, "\\.")}(?![\\w])`).test(
        referenced,
      ) || referenced.includes(f.replace(/\.py$/, ""))
    );
  };
  for (const f of parsed.keys())
    if (!entries.has(f) && (namedByConfig(f) || ignoreReasonOf(f)))
      entries.add(f);
  // `python -m pkg` runs pkg/__main__.py; a package named as an entry point
  // (`svc = "svc:main"`) runs its __init__.py.
  for (const [f] of parsed)
    if (f.endsWith("/__init__.py")) {
      const mod = fileModules.get(f);
      if (
        mod &&
        new RegExp(
          `(?:=\\s*["']|-m\\s+)${mod.replace(/\./g, "\\.")}(?=["':\\s])`,
        ).test(referenced)
      )
        entries.add(f);
    }
  const resolveModule = (dotted: string | null) =>
    dotted ? moduleOf.get(dotted) : undefined;
  const edges = new Map<string, string[]>();
  for (const [f, p] of parsed) {
    const out: string[] = [];
    for (const imp of p.imports) {
      if (!imp.module && imp.module !== "") continue;
      const base = imp.module ?? "";
      const parts = base.split(".").filter(Boolean);
      for (let k = 1; k <= parts.length; k++) {
        const t = resolveModule(parts.slice(0, k).join("."));
        if (t) out.push(t);
      }
      if (imp.from)
        for (const n of imp.names) {
          const t = resolveModule([base, n.name].filter(Boolean).join("."));
          if (t) out.push(t);
        }
    }
    edges.set(f, out);
  }
  const reached = new Set<string>();
  const queue = [...entries];
  while (queue.length) {
    const f = queue.pop() as string;
    if (reached.has(f)) continue;
    reached.add(f);
    for (const t of edges.get(f) ?? []) queue.push(t);
  }
  const dynamic = [...parsed.values()].some((p) =>
    /\bimportlib\.import_module\s*\(\s*[^"'\s)]|\b__import__\s*\(\s*[^"'\s)]/.test(
      p.masked,
    ),
  );
  const explicit =
    manifests.some((m) => m.hasEntries) ||
    [...entries].some((e) => /(?:__main__|manage)\.py$/.test(e));
  if (dynamic)
    notEvaluated.push(
      "Python: non-literal importlib.import_module/__import__ found; unreachable modules are reported with low confidence.",
    );
  for (const [f, p] of parsed) {
    if (
      reached.has(f) ||
      f.endsWith("__init__.py") ||
      isGenerated(f, p.raw) ||
      ignoreReasonOf(f)
    )
      continue;
    const mod = fileModules.get(f);
    if (!mod) continue;
    const slash = f.replace(/\.py$/, "");
    if (
      new RegExp(`(?<![\\w.])${mod.replace(/\./g, "\\.")}(?![\\w])`).test(
        referenced,
      ) ||
      referenced.includes(slash)
    )
      continue;
    // A directory named in a string literal next to a filesystem loader (glob, listdir,
    // iter_modules) is loaded by path: plugin, whitelist, and migration folders.
    const folder = dirOf(f).split("/").pop() ?? "";
    if (folder && fsLoader && stringWords.has(folder)) continue;
    issues.push({
      rule: "unused-file",
      path: f,
      line: 1,
      confidence: explicit && !dynamic ? "medium" : "low",
      message:
        "Python module is not imported by any entry point, test, script, or configuration string",
    });
  }

  // Unused imports and definitions (modules already reported unused are skipped).
  const unusedModules = new Set(
    issues.filter((i) => i.rule === "unused-file").map((i) => i.path),
  );
  for (const [f, p] of parsed) {
    if (
      isGenerated(f, p.raw) ||
      ignoreReasonOf(f) ||
      unusedModules.has(f) ||
      /(?:^|\/)migrations\//.test(f)
    )
      continue;
    const isInit = f.endsWith("__init__.py");
    const exported = new Set(
      [
        ...(
          /__all__\s*(?::[^=]+)?=\s*[[(]([\s\S]*?)[\])]/.exec(p.raw)?.[1] ?? ""
        ).matchAll(/["'](\w+)["']/g),
      ].map((m) => m[1]),
    );
    if (!isInit) {
      const chunks: string[] = [];
      let last = 0;
      for (const imp of p.imports) {
        chunks.push(p.withStrings.slice(last, imp.start));
        last = imp.end;
      }
      chunks.push(p.withStrings.slice(last));
      const local = words(chunks.join("\n"));
      for (const imp of p.imports) {
        if (imp.star || imp.noqa || imp.guarded || imp.module === "__future__")
          continue;
        for (const n of imp.names) {
          if (n.alias && n.alias === n.name) continue;
          const binding = n.alias ?? (imp.from ? n.name : n.name.split(".")[0]);
          if (local.has(binding) || exported.has(binding)) continue;
          issues.push({
            rule: "unused-import",
            path: f,
            line: imp.line,
            symbol: binding,
            message: `'${imp.from ? `${imp.module ?? ""}.${n.name}` : n.name}' is imported but never used`,
          });
        }
      }
    }
    const lines = p.masked.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const m = /^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/.exec(
        lines[i],
      );
      if (!m) continue;
      const indent = m[1].length;
      const name = m[3];
      if (
        /^__\w+__$/.test(name) ||
        exported.has(name) ||
        /^(?:test|Test)/.test(name)
      )
        continue;
      let k = i - 1;
      while (k >= 0 && !lines[k].trim()) k--;
      if (k >= 0 && /^\s*@/.test(lines[k])) continue;
      if (indent === 0) {
        if (
          isInit ||
          isTestPath(f) ||
          /(?:^|\/)test_[^/]+\.py$|_test\.py$|(?:^|\/)conftest\.py$/.test(f) ||
          FRAMEWORK_METHOD.test(name) ||
          (m[2] === "class" && /Tests?$|TestCase$/.test(name)) ||
          new RegExp(`^class\\s+${name}\\s*\\([^)]*\\bTestCase\\b`, "m").test(
            p.masked,
          )
        )
          continue;
        if ((allWords.get(name) ?? 0) > 1) continue;
        issues.push({
          rule: "unused-symbol",
          path: f,
          line: i + 1,
          symbol: name,
          confidence: name.startsWith("_") ? "medium" : "low",
          message: `${m[2] === "class" ? "Class" : "Function"} '${name}' is never referenced in the repository`,
        });
      } else if (/^_[^_]/.test(name) && m[2] === "def") {
        // Single-underscore methods are "protected" by convention: subclasses elsewhere may call them.
        if ((allWords.get(name) ?? 0) > 1) continue;
        issues.push({
          rule: "unused-symbol",
          path: f,
          line: i + 1,
          symbol: name,
          confidence: "medium",
          message: `Private method '${name}' is never referenced in the repository`,
        });
      }
    }
  }

  // Dependencies. Names referenced by non-manifest config (tool plugins, Procfiles, CI) count as used;
  // the manifests themselves must not, or every declared dependency would look used.
  const configWords = words(
    files
      .filter(
        (f) =>
          !manifestFiles.includes(f) &&
          /\.(?:toml|cfg|ini|ya?ml|json|sh)$|(?:^|\/)(?:Makefile|Dockerfile[^/]*|Procfile|tox\.ini)$/.test(
            f,
          ),
      )
      .map((f) => read(f) ?? "")
      .join("\n"),
  );
  const projectFor = (f: string) =>
    projectDirs.find((d) => d === "" || f.startsWith(`${d}/`)) ?? "";
  for (const dir of projectDirs) {
    const own = manifests.filter((m) => m.dir === dir);
    if (!own.length) continue;
    const runtime = own.flatMap((m) =>
      m.runtime.map((d) => ({ ...d, path: m.path })),
    );
    const dev = own.flatMap((m) => m.dev.map((d) => ({ ...d, path: m.path })));
    const candidates = (dist: string) => {
      const lower = dist.toLowerCase();
      const n0 = norm(dist);
      return (
        PY_IMPORTS[lower] ?? [
          n0,
          n0.replace(/^python_/, ""),
          n0.replace(/^py(?=[a-z])/, ""),
          n0.replace(/_python$/, ""),
          n0.replace(/^(?:pytest|flake8|sphinx|django|flask|types)_/, ""),
        ]
      );
    };
    const imported = new Map<
      string,
      { path: string; line: number; test: boolean; dead: boolean }
    >();
    for (const [f, p] of parsed) {
      if (projectFor(f) !== dir) continue;
      for (const imp of p.imports) {
        if (imp.level || !imp.module || imp.guarded) continue;
        const top = imp.module.split(".")[0];
        if (STDLIB.has(top) || topLevelLocal.has(top) || TOOL_IMPORTS.has(top))
          continue;
        const prev = imported.get(top);
        const test =
          isTestPath(f) ||
          /(?:^|\/)(?:conftest|test_[^/]+|[^/]+_test)\.py$/.test(f);
        const dead = unusedModules.has(f);
        // Prefer a live, non-test import site as the representative location.
        if (
          !prev ||
          (prev.dead && !dead) ||
          (prev.dead === dead && prev.test && !test)
        )
          imported.set(top, { path: f, line: imp.line, test, dead });
      }
    }
    const quoted = new Set([...configWords.keys(), ...words(pyStrings).keys()]);
    const covers = (dist: string, top: string) =>
      candidates(dist).some((c) => c.split(".")[0] === top);
    for (const d of runtime) {
      if (PY_TOOLS.test(d.name)) continue;
      if (STDLIB.has(norm(d.name)) || STDLIB.has(d.name)) {
        issues.push({
          rule: "stdlib-dependency",
          path: d.path,
          line: d.line,
          symbol: d.name,
          message: `'${d.name}' is part of the Python standard library; the PyPI package is an obsolete backport or unrelated project`,
        });
        continue;
      }
      if ([...imported.keys()].some((top) => covers(d.name, top))) continue;
      if (
        candidates(d.name).some(
          (c) => quoted.has(c.split(".")[0]) || topLevelLocal.has(c),
        )
      )
        continue;
      issues.push({
        rule: "unused-dependency",
        path: d.path,
        line: d.line,
        symbol: d.name,
        confidence: "low",
        message: `Python dependency '${d.name}' has no matching import (distribution and import names can differ; confirm with deptry)`,
      });
    }
    for (const [top, where] of imported) {
      // Imports in modules already reported unused still prove a dependency is used,
      // but are not reported as unlisted or misplaced.
      if (where.dead) continue;
      const declaredRuntime = runtime.some((d) => covers(d.name, top));
      const declaredDev = dev.some((d) => covers(d.name, top));
      if (!declaredRuntime && !declaredDev) {
        if (!runtime.length && !dev.length) continue;
        issues.push({
          rule: "unlisted-dependency",
          path: where.path,
          line: where.line,
          symbol: top,
          severity: "medium",
          confidence: "low",
          message: `'${top}' is imported but no declared distribution provides it (confirm with deptry DEP001)`,
        });
      } else if (!declaredRuntime && declaredDev && !where.test)
        issues.push({
          rule: "dev-dependency-in-production",
          path: where.path,
          line: where.line,
          symbol: top,
          confidence: "low",
          message: `Runtime code imports '${top}', which is declared only as a development dependency (deptry DEP004)`,
        });
    }
  }
  notEvaluated.push(
    "Python: attributes, variables, and public methods called through frameworks or reflection are not evaluated; confirm unused definitions with vulture and imports with ruff F401.",
  );
  return {
    issues,
    modules: parsed.size,
    manifests: manifests.map((m) => m.path),
    notEvaluated,
  };
}
