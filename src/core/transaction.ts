import { existsSync, readdirSync } from "node:fs";
import { atomic, digest, json, local, locked, read, scoped } from "./io";
export type Entry = {
  kind: "file" | "section" | "server";
  value: string;
  serverKey?: "mcpServers" | "servers" | "mcp" | "context_servers";
  created?: boolean;
  containerCreated?: boolean;
  /** Set execute bits when writing (upstream bundle files recorded as 100755). */
  executable?: boolean;
  /** Original text between the braces of a JSON object that was empty before insertion. */
  jsonInner?: string;
};
export type Desired = Record<string, Entry>;
type Change = {
  path: string;
  before: string | null;
  after: string | null;
  executable?: boolean;
};
type Ledger = { version: 1 | 2; owned: Desired; previous: Desired | null };
/**
 * On disk, ledger entries reference their content by SHA-256 under `.backstage/blobs/`
 * so the ledger and journal stay small however large the managed files are. Version 1
 * ledgers stored `value` inline; they are still read, and an inline `value` always wins.
 */
type StoredEntry = Omit<Entry, "value"> & { value?: string; blob?: string };
type StoredLedger = {
  version: 1 | 2;
  owned: Record<string, StoredEntry>;
  previous: Record<string, StoredEntry> | null;
};
type StoredChange = {
  path: string;
  before: string | null;
  after: string | null;
  executable?: boolean;
};
/** Version 2 journal: blob references plus the count of changes whose write began. */
type Journal = {
  version: 2;
  changes: StoredChange[];
  old: StoredLedger;
  written: number;
};
const LEDGER = ".backstage/ownership.json";
const PENDING = ".backstage/pending.json";
const BLOBS = ".backstage/blobs";
const HASH = /^[a-f0-9]{64}$/;
function putBlob(root: string, value: string) {
  const hash = digest(value);
  if (!existsSync(scoped(root, `${BLOBS}/${hash}`)))
    atomic(root, `${BLOBS}/${hash}`, value);
  return hash;
}
function getBlob(root: string, hash: unknown) {
  if (typeof hash !== "string" || !HASH.test(hash))
    throw Error("Invalid Backstage state: malformed content reference");
  const value = read(root, `${BLOBS}/${hash}`);
  if (value === null)
    throw Error(`Missing Backstage state blob ${hash.slice(0, 12)}`);
  if (digest(value) !== hash)
    throw Error(`Corrupt Backstage state blob ${hash.slice(0, 12)}`);
  return value;
}
function loadEntries(
  root: string,
  entries: Record<string, StoredEntry> | null,
): Desired | null {
  if (!entries) return null;
  const out: Desired = {};
  for (const [path, e] of Object.entries(entries)) {
    const { blob, value, ...rest } = e;
    out[path] = {
      ...rest,
      value: typeof value === "string" ? value : getBlob(root, blob),
    };
  }
  return out;
}
function storeEntries(
  root: string,
  entries: Desired,
): Record<string, StoredEntry>;
function storeEntries(
  root: string,
  entries: Desired | null,
): Record<string, StoredEntry> | null;
function storeEntries(root: string, entries: Desired | null) {
  if (!entries) return null;
  const out: Record<string, StoredEntry> = {};
  for (const [path, { value, ...rest }] of Object.entries(entries))
    out[path] = { ...rest, blob: putBlob(root, value) };
  return out;
}
const storeLedger = (
  root: string,
  owned: Desired,
  previous: Desired | null,
): StoredLedger => ({
  version: 2,
  owned: storeEntries(root, owned),
  previous: storeEntries(root, previous),
});
const fresh: Ledger = { version: 2, owned: {}, previous: null };
function ledger(root: string): Ledger {
  const state = local<StoredLedger | null>(root, "ownership.json", null);
  if (!state) return fresh;
  if (state.version !== 1 && state.version !== 2)
    throw Error("Unsupported ownership format");
  return {
    version: state.version,
    owned: loadEntries(root, state.owned) ?? {},
    previous: loadEntries(root, state.previous),
  };
}
/** Removes blobs no longer referenced by the ledger or an open journal. */
function collect(root: string) {
  try {
    const keep = new Set<string>();
    const add = (entries: Record<string, StoredEntry> | null | undefined) => {
      for (const e of Object.values(entries ?? {}))
        if (e.blob) keep.add(e.blob);
    };
    const state = local<StoredLedger | null>(root, "ownership.json", null);
    add(state?.owned);
    add(state?.previous);
    const j = local<Journal | null>(root, "pending.json", null);
    if (j?.version === 2) {
      add(j.old?.owned);
      add(j.old?.previous);
      for (const c of j.changes) {
        if (c.before) keep.add(c.before);
        if (c.after) keep.add(c.after);
      }
    }
    const dir = scoped(root, BLOBS);
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir))
      if (HASH.test(name) && !keep.has(name))
        atomic(root, `${BLOBS}/${name}`, null);
  } catch {
    // Collection is an optimisation; unreferenced blobs are harmless.
  }
}
function permitted(path: string) {
  return /^(backstage\.lock|\.mcp\.json|\.agents\/mcp_config\.json|\.codex\/config\.toml|\.vscode\/mcp\.json|\.copilot\/mcp-config\.json|\.cursor\/mcp\.json|\.windsurf\/mcp_config\.json|opencode\.json|\.gemini\/settings\.json|\.zed\/settings\.json|\.cline\/mcp_settings\.json|\.continue\/mcpServers\/backstage\.json|\.kiro\/settings\/mcp\.json|\.kilocode\/mcp\.json|\.aider\.mcp\.json|\.kimi\/mcp\.json|AGENTS\.md|CLAUDE\.md|GEMINI\.md|\.rules|CONVENTIONS\.md|\.agents\/rules\/backstage\.md|\.github\/copilot-instructions\.md|\.cursor\/rules\/backstage\.mdc|\.windsurf\/rules\/backstage\.md|\.clinerules\/backstage\.md|\.continue\/rules\/backstage\.md|\.kiro\/steering\/backstage\.md|\.kilocode\/rules\/backstage\.md|\.claude\/agents\/backstage-[a-z0-9-]+\.md|\.github\/agents\/backstage-[a-z0-9-]+\.agent\.md|\.codex\/agents\/backstage-[a-z0-9-]+\.toml|(?:\.agents|\.claude|\.github|\.cursor|\.windsurf|\.opencode|\.gemini|\.clinerules|\.continue|\.kiro|\.kilocode|\.kimi)\/skills\/[a-z0-9-]+\/[a-zA-Z0-9][\w./ -]*)$/.test(
    path,
  );
}

// ---- Line endings -------------------------------------------------------------------
// Desired content is LF. A checkout with core.autocrlf has CRLF files; matching ignores
// the difference and writes keep whichever style the file already uses.
const lf = (text: string) => text.replace(/\r\n/g, "\n");
function eolOf(text: string | null | undefined): "\n" | "\r\n" {
  if (!text) return "\n";
  const crlf = text.split("\r\n").length - 1;
  const lone = text.split("\n").length - 1 - crlf;
  return crlf > lone ? "\r\n" : "\n";
}
const styled = (value: string, eol: "\n" | "\r\n") =>
  eol === "\r\n" ? lf(value).replace(/\n/g, "\r\n") : value;
const sameText = (a: string, b: string) => a === b || lf(a) === lf(b);
function sectionMatches(text: string, section: string) {
  const pattern = lf(section)
    .split("\n")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\r?\n");
  return [...text.matchAll(new RegExp(pattern, "g"))];
}
function replaceSection(text: string, section: string, next: string) {
  const [m] = sectionMatches(text, section);
  const start = m.index ?? 0;
  const eol = m[0].includes("\n") ? eolOf(m[0]) : eolOf(text);
  return (
    text.slice(0, start) + styled(next, eol) + text.slice(start + m[0].length)
  );
}

// ---- Codex TOML -----------------------------------------------------------------------
/** Root-level `mcp_servers = {...}` or `mcp_servers.x = ...` cannot take a `[mcp_servers.*]` table. */
function tomlServerForm(text: string) {
  let inTable = false;
  let multiline: string | null = null;
  for (const line of lf(text).split("\n")) {
    if (multiline) {
      if (line.includes(multiline)) multiline = null;
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) inTable = true;
    if (inTable || trimmed.startsWith("#")) continue;
    if (/^(?:mcp_servers|"mcp_servers"|'mcp_servers')\s*=/.test(trimmed))
      return "an inline table (mcp_servers = { ... })";
    if (/^(?:mcp_servers|"mcp_servers"|'mcp_servers')\s*\./.test(trimmed))
      return "dotted keys (mcp_servers.<name>.<key> = ...)";
    const quote = trimmed.match(/("""|''')/)?.[1];
    if (quote && trimmed.split(quote).length === 2) multiline = quote;
  }
  return null;
}
function parseToml(text: string, path: string) {
  try {
    return Bun.TOML.parse(text) as {
      mcp_servers?: Record<string, unknown>;
    };
  } catch (error) {
    throw Error(`Cannot parse ${path} as TOML: ${(error as Error).message}`);
  }
}
function checkToml(
  path: string,
  after: string | null,
  next: Entry | undefined,
) {
  if (!path.endsWith(".toml") || after === null) return;
  let parsed: { mcp_servers?: Record<string, unknown> };
  try {
    parsed = Bun.TOML.parse(after) as typeof parsed;
  } catch (error) {
    throw Error(
      `Refusing to write invalid TOML to ${path}: ${(error as Error).message}`,
    );
  }
  if (path !== ".codex/config.toml") return;
  const want = next
    ? parseToml(next.value, path).mcp_servers?.["backstage-local"]
    : undefined;
  const got = parsed.mcp_servers?.["backstage-local"];
  if (JSON.stringify(got) !== JSON.stringify(want))
    throw Error(
      `Refusing to write ${path}: the result would not define mcp_servers.backstage-local as reviewed`,
    );
}

// ---- JSON / JSONC settings ----------------------------------------------------------
// Edits touch only the text of the managed member, so formatting, comments, number
// spellings (1.0, 12345678901234567890) and unrelated keys keep their exact bytes.
type JNode =
  | { t: "obj"; start: number; end: number; members: JMember[] }
  | { t: "arr"; start: number; end: number; items: JNode[] }
  | { t: "lit"; start: number; end: number };
type JMember = { key: string; keyStart: number; keyEnd: number; value: JNode };
function parseJsonc(text: string): JNode {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const fail = (msg: string): never => {
    throw Error(`${msg} at offset ${i}`);
  };
  const ws = () => {
    for (;;) {
      const c = text[i];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") i++;
      else if (c === "/" && text[i + 1] === "/") {
        while (i < text.length && text[i] !== "\n") i++;
      } else if (c === "/" && text[i + 1] === "*") {
        const end = text.indexOf("*/", i + 2);
        if (end < 0) fail("Unterminated comment");
        i = end + 2;
      } else return;
    }
  };
  const str = () => {
    const start = i++;
    while (i < text.length && text[i] !== '"') {
      if (text.charCodeAt(i) < 0x20) fail("Control character in string");
      i += text[i] === "\\" ? 2 : 1;
    }
    if (text[i] !== '"') fail("Unterminated string");
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const literal =
    /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  const value = (): JNode => {
    ws();
    const start = i;
    const c = text[i];
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      const members: JMember[] = [];
      const items: JNode[] = [];
      i++;
      ws();
      while (text[i] !== close) {
        if (i >= text.length) fail(`Expected ${close}`);
        if (c === "{") {
          if (text[i] !== '"') fail("Expected property name");
          const keyStart = i;
          const key = str();
          const keyEnd = i;
          ws();
          if (text[i] !== ":") fail("Expected :");
          i++;
          members.push({ key, keyStart, keyEnd, value: value() });
        } else items.push(value());
        ws();
        if (text[i] === ",") {
          i++;
          ws();
        } else if (text[i] !== close) fail(`Expected , or ${close}`);
      }
      i++;
      return c === "{"
        ? { t: "obj", start, end: i, members }
        : { t: "arr", start, end: i, items };
    }
    if (c === '"') {
      str();
      return { t: "lit", start, end: i };
    }
    literal.lastIndex = i;
    const m = literal.exec(text);
    if (!m) fail("Unexpected token");
    i += (m as RegExpExecArray)[0].length;
    return { t: "lit", start, end: i };
  };
  const root = value();
  ws();
  if (i !== text.length) fail("Unexpected content after JSON value");
  return root;
}
function nodeValue(text: string, node: JNode): unknown {
  if (node.t === "lit") return JSON.parse(text.slice(node.start, node.end));
  if (node.t === "arr") return node.items.map((n) => nodeValue(text, n));
  const out: Record<string, unknown> = {};
  for (const m of node.members) out[m.key] = nodeValue(text, m.value);
  return out;
}
const lineIndent = (text: string, pos: number) =>
  text.slice(text.lastIndexOf("\n", pos - 1) + 1, pos).match(/^[ \t]*/)?.[0] ??
  "";
function indentUnit(text: string) {
  return text.match(/\n([ \t]+)"/)?.[1] ?? "  ";
}
const render = (value: unknown, unit: string, indent: string, eol: string) =>
  JSON.stringify(value, null, unit)
    .split("\n")
    .join(eol + indent);
/** Member text and the insertion point for appending `key: value` to `obj`. */
function insertMember(
  text: string,
  obj: Extract<JNode, { t: "obj" }>,
  key: string,
  value: unknown,
): { text: string; inner?: string } {
  const eol = eolOf(text);
  const unit = indentUnit(text);
  const last = obj.members.at(-1);
  if (!last) {
    const inner = text.slice(obj.start + 1, obj.end - 1);
    const outer = lineIndent(text, obj.start);
    const indent = outer + unit;
    const member = `${JSON.stringify(key)}: ${render(value, unit, indent, eol)}`;
    return {
      text: `${text.slice(0, obj.start + 1)}${eol}${indent}${member}${eol}${outer}${text.slice(obj.end - 1)}`,
      inner,
    };
  }
  const k = obj.members.length - 1;
  const from = k === 0 ? obj.start + 1 : obj.members[k - 1].value.end;
  const gap = text.slice(from, last.keyStart);
  const lead = gap.slice(gap.lastIndexOf(",") + 1);
  const multiline = /^[ \t\r\n]*$/.test(lead)
    ? lead.includes("\n")
    : text.slice(obj.start, obj.end).includes("\n");
  const indent = lineIndent(text, last.keyStart);
  const sepRaw = text.slice(last.keyEnd, last.value.start);
  const sep = /^[ \t]*:[ \t]*$/.test(sepRaw) ? sepRaw : ": ";
  const member = multiline
    ? `,${eol}${indent}${JSON.stringify(key)}${sep}${render(value, unit, indent, eol)}`
    : `,${/^[ \t]*$/.test(lead) ? lead : " "}${JSON.stringify(key)}${sep}${JSON.stringify(value)}`;
  return {
    text: text.slice(0, last.value.end) + member + text.slice(last.value.end),
  };
}
function removeMember(
  text: string,
  obj: Extract<JNode, { t: "obj" }>,
  index: number,
  inner?: string,
) {
  const m = obj.members[index];
  if (obj.members.length === 1)
    return `${text.slice(0, obj.start + 1)}${inner ?? ""}${text.slice(obj.end - 1)}`;
  if (index > 0)
    return (
      text.slice(0, obj.members[index - 1].value.end) + text.slice(m.value.end)
    );
  return text.slice(0, m.keyStart) + text.slice(obj.members[1].keyStart);
}
function findMember(
  obj: Extract<JNode, { t: "obj" }>,
  key: string,
  path: string,
) {
  const hits = obj.members.flatMap((m, i) => (m.key === key ? [i] : []));
  if (hits.length > 1) throw Error(`Duplicate "${key}" key in ${path}`);
  return hits[0] ?? -1;
}
type ServerView = {
  root: Extract<JNode, { t: "obj" }>;
  containerIndex: number;
  container: Extract<JNode, { t: "obj" }> | null;
  entryIndex: number;
  existing: unknown;
};
function viewServer(
  text: string,
  path: string,
  containerKey: string,
): ServerView {
  let root: JNode;
  try {
    root = parseJsonc(text);
  } catch (error) {
    throw Error(
      `Unsupported MCP config: ${path} is not valid JSON or JSONC (${(error as Error).message}). Fix the file or remove the backstage-local entry by hand.`,
    );
  }
  if (root.t !== "obj") throw Error(`Unsupported MCP config: ${path}`);
  const containerIndex = findMember(root, containerKey, path);
  const node = containerIndex < 0 ? null : root.members[containerIndex].value;
  if (node && node.t !== "obj") throw Error(`Unsupported MCP config: ${path}`);
  const container = node as ServerView["container"];
  const entryIndex = container
    ? findMember(container, "backstage-local", path)
    : -1;
  return {
    root,
    containerIndex,
    container,
    entryIndex,
    existing:
      container && entryIndex >= 0
        ? nodeValue(text, container.members[entryIndex].value)
        : undefined,
  };
}

export function managed(
  root: string,
  build: () => Desired,
  mode: "sync" | "rollback" | "uninstall",
  apply: boolean,
  approval?: string,
) {
  function compute() {
    const old = ledger(root);
    if (read(root, PENDING) !== null)
      throw Error("Interrupted write. Run backstage recover --apply.");
    const desired: Desired | null =
      mode === "uninstall" ? {} : mode === "rollback" ? old.previous : build();
    if (!desired) throw Error("No previous transaction is available.");
    const owned: Desired = {},
      changes: Change[] = [],
      reused: string[] = [];
    for (const path of [
      ...new Set([...Object.keys(desired), ...Object.keys(old.owned)]),
    ].sort()) {
      if (!permitted(path)) throw Error(`Invalid ownership path: ${path}`);
      const prev: Entry | undefined = old.owned[path],
        next: Entry | undefined = desired[path],
        before = read(root, path);
      let after: string | null = before;
      if ((prev?.kind ?? next?.kind) === "server") {
        const containerKey = prev?.serverKey ?? next?.serverKey ?? "mcpServers";
        const view = viewServer(before ?? "{}", path, containerKey);
        const containerCreated =
          prev?.containerCreated ?? view.containerIndex < 0;
        if (prev && JSON.stringify(view.existing) !== prev.value)
          throw Error(`Modified managed MCP entry: ${path}`);
        if (!prev && view.existing !== undefined) {
          if (JSON.stringify(view.existing) === next?.value) {
            reused.push(path);
            continue;
          }
          throw Error(`Unmanaged MCP entry: ${path}`);
        }
        if (next?.value === prev?.value) {
          if (next && prev) owned[path] = prev;
          continue;
        }
        let text = before ?? "{}";
        let jsonInner = prev?.jsonInner;
        // Remove the previous entry first, then insert the next one, so an update
        // is the composition of the two exact inverses.
        if (prev && view.container) {
          const lastOne = view.container.members.length === 1;
          text =
            containerCreated && lastOne
              ? removeMember(text, view.root, view.containerIndex, jsonInner)
              : removeMember(text, view.container, view.entryIndex, jsonInner);
          jsonInner = undefined;
        }
        if (next) {
          const v = viewServer(text, path, containerKey);
          const value = JSON.parse(next.value);
          const r = v.container
            ? insertMember(text, v.container, "backstage-local", value)
            : before === null
              ? { text: json({ [containerKey]: { "backstage-local": value } }) }
              : insertMember(text, v.root, containerKey, {
                  "backstage-local": value,
                });
          text = r.text;
          jsonInner = r.inner;
          owned[path] = {
            ...next,
            serverKey: containerKey as Entry["serverKey"],
            created: prev?.created ?? before === null,
            containerCreated,
            ...(jsonInner !== undefined ? { jsonInner } : {}),
          };
        }
        const check = viewServer(text, path, containerKey);
        if (
          JSON.stringify(check.existing) !==
          (next ? JSON.stringify(JSON.parse(next.value)) : undefined)
        )
          throw Error(`Cannot update the MCP entry in ${path} safely`);
        after =
          prev?.created && !next && check.root.members.length === 0
            ? null
            : text;
        if (before !== after) changes.push({ path, before, after });
        continue;
      }
      if (prev) {
        if (
          before === null ||
          (prev.kind === "file"
            ? !sameText(before, prev.value)
            : sectionMatches(before, prev.value).length !== 1)
        )
          throw Error(`User edit conflicts with managed content: ${path}`);
        if (prev.kind === "section") {
          after = replaceSection(before, prev.value, next?.value ?? "");
          if (!next && prev.created && after === "") after = null;
        } else
          after =
            next === undefined
              ? null
              : next.value === prev.value
                ? before
                : styled(next.value, eolOf(before));
      } else if (next) {
        if (before !== null && next.kind === "file") {
          if (sameText(before, next.value)) {
            reused.push(path);
            continue;
          }
          throw Error(`Unmanaged file conflicts: ${path}`);
        }
        if (
          next.kind === "section" &&
          before !== null &&
          sectionMatches(before, next.value).length === 1
        ) {
          reused.push(path);
          continue;
        }
        if (path === ".codex/config.toml" && before) {
          const form = tomlServerForm(before);
          if (form)
            throw Error(
              `Cannot add [mcp_servers.backstage-local] to ${path}: it declares mcp_servers with ${form}. Convert it to [mcp_servers.<name>] tables or add the backstage-local server by hand.`,
            );
          if (
            parseToml(before, path).mcp_servers?.["backstage-local"] !==
            undefined
          )
            throw Error(`Unmanaged TOML server conflicts: ${path}`);
        }
        if (
          before?.includes("<!-- backstage:") ||
          before?.includes("# backstage:")
        )
          throw Error(`Untracked managed markers: ${path}`);
        after =
          next.kind === "section"
            ? (before ?? "") + styled(next.value, eolOf(before))
            : next.value;
      }
      if (next)
        owned[path] = { ...next, created: prev?.created ?? before === null };
      if (before !== after) {
        checkToml(path, after, next);
        changes.push({
          path,
          before,
          after,
          ...(next?.executable ? { executable: true } : {}),
        });
      }
    }
    const plan = changes.map((c) => ({
      path: c.path,
      action:
        c.after === null ? "remove" : c.before === null ? "create" : "modify",
      before: c.before === null ? null : digest(c.before),
      after: c.after === null ? null : digest(c.after),
    }));
    const token = digest(json({ root, mode, plan }));
    if (apply && changes.length) {
      if (mode !== "sync" && approval !== token)
        throw Error(`Preview first, then supply --approve ${token}`);
      // Check every file before journaling, so a concurrent edit leaves no journal.
      for (const c of changes)
        if (read(root, c.path) !== c.before)
          throw Error(`Concurrent edit: ${c.path}`);
      const nextLedger = storeLedger(root, owned, old.owned);
      const journal: Journal = {
        version: 2,
        changes: changes.map((c) => ({
          path: c.path,
          before: c.before === null ? null : putBlob(root, c.before),
          after: c.after === null ? null : putBlob(root, c.after),
          ...(c.executable ? { executable: true } : {}),
        })),
        old: storeLedger(root, old.owned, old.previous),
        written: 0,
      };
      atomic(root, PENDING, json(journal));
      try {
        for (const [i, c] of changes.entries()) {
          if (read(root, c.path) !== c.before)
            throw Error(`Concurrent edit: ${c.path}`);
          // Record progress before the write: restore only reverts files we touched.
          journal.written = i + 1;
          atomic(root, PENDING, json(journal));
          atomic(root, c.path, c.after, { executable: c.executable });
        }
        atomic(root, LEDGER, json(nextLedger));
        atomic(root, PENDING, null);
      } catch (error) {
        try {
          restore(root);
        } catch (restoreError) {
          throw new AggregateError(
            [error, restoreError],
            `${(error as Error).message}. Automatic restore also failed: ${(restoreError as Error).message}. Resolve it, then run backstage recover --apply.`,
            { cause: error },
          );
        }
        throw error;
      }
      collect(root);
    }
    return {
      mode,
      applied: apply && changes.length > 0,
      plan,
      approval: token,
      reused,
    };
  }
  return apply ? locked(root, compute) : compute();
}
type LegacyJournal = { changes: Change[]; old: StoredLedger };
function restore(root: string) {
  const j = local<Journal | LegacyJournal | null>(root, "pending.json", null);
  if (!j) return { restored: 0 };
  if (!Array.isArray(j.changes) || !j.old) throw Error("Invalid journal");
  const v2 = "version" in j && j.version === 2;
  const changes: Change[] = j.changes.map((c) => {
    if (!permitted(c.path)) throw Error("Invalid journal");
    return v2
      ? {
          path: c.path,
          before: c.before === null ? null : getBlob(root, c.before),
          after: c.after === null ? null : getBlob(root, c.after),
        }
      : c;
  });
  // A version 1 journal recorded no progress, so every change counts as started.
  const written = v2
    ? Math.min(Math.max(0, Number((j as Journal).written) || 0), changes.length)
    : changes.length;
  const revert: Change[] = [],
    preserved: string[] = [];
  for (const [i, c] of changes.entries()) {
    const current = read(root, c.path);
    if (current === c.before) continue;
    // Never written by us: whatever is there now is the user's, so keep it.
    if (i >= written) {
      preserved.push(c.path);
      continue;
    }
    if (current !== c.after)
      throw Error(`Recovery requires manual merge: ${c.path}`);
    revert.push(c);
  }
  for (const c of revert.toReversed()) atomic(root, c.path, c.before);
  atomic(root, LEDGER, json(j.old));
  atomic(root, PENDING, null);
  collect(root);
  return {
    restored: changes.length,
    ...(preserved.length ? { preserved } : {}),
  };
}
export const recover = (root: string) => locked(root, () => restore(root));
