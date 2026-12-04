import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { files, hashFileCached, loadStatCache, type StatCache } from "./files";
import { run } from "./process";

export interface WorktreeInfo {
  isLinkedWorktree: boolean;
  root: string;
  primaryRoot: string | null;
  branch: string;
  revision: string;
}

export interface WorktreeOverlayDelta {
  primaryRoot: string;
  added: string[];
  modified: string[];
  deleted: string[];
  overlayCount: number;
}

/**
 * Zero-subprocess worktree primary-root resolver for hot query paths.
 * Inspects `<root>/.git` directly on disk and falls back to a single `git rev-parse`
 * only when invoked from a subdirectory below the Git root.
 */
export function detectWorktreePrimary(root: string): {
  isLinkedWorktree: boolean;
  primaryRoot: string | null;
} {
  const dotGit = join(root, ".git");
  try {
    const st = lstatSync(dotGit);
    if (st.isDirectory()) {
      return { isLinkedWorktree: false, primaryRoot: null };
    }
    if (st.isFile()) {
      const text = readFileSync(dotGit, "utf8");
      const m = text.match(/^gitdir:\s*(.+)$/m);
      if (m?.[1]) {
        const rawGitDir = m[1].trim();
        const absGitDir = realpathSync(
          isAbsolute(rawGitDir) ? rawGitDir : resolve(root, rawGitDir),
        );
        const commonFile = join(absGitDir, "commondir");
        if (existsSync(commonFile)) {
          const rawCommon = readFileSync(commonFile, "utf8").trim();
          const absCommon = realpathSync(
            isAbsolute(rawCommon) ? rawCommon : resolve(absGitDir, rawCommon),
          );
          if (absCommon !== absGitDir) {
            const candidatePrimary = dirname(absCommon);
            if (existsSync(candidatePrimary)) {
              const primaryRoot = realpathSync(candidatePrimary);
              if (primaryRoot !== root) {
                return { isLinkedWorktree: true, primaryRoot };
              }
            }
          }
        }
        return { isLinkedWorktree: false, primaryRoot: null };
      }
    }
  } catch {
    // Nested subdirectory or non-git directory; fall back to single git probe below.
  }

  const probe = run(
    "git",
    ["rev-parse", "--git-dir", "--git-common-dir"],
    root,
    4000,
  );
  if (probe.status !== "pass") {
    return { isLinkedWorktree: false, primaryRoot: null };
  }
  const [rawGitDir, rawCommonDir] = probe.out.trim().split(/\r?\n/);
  if (!rawGitDir || !rawCommonDir) {
    return { isLinkedWorktree: false, primaryRoot: null };
  }
  try {
    const absGitDir = realpathSync(
      isAbsolute(rawGitDir) ? rawGitDir : resolve(root, rawGitDir),
    );
    const absCommonDir = realpathSync(
      isAbsolute(rawCommonDir) ? rawCommonDir : resolve(root, rawCommonDir),
    );
    if (absGitDir === absCommonDir) {
      return { isLinkedWorktree: false, primaryRoot: null };
    }
    const candidatePrimary = dirname(absCommonDir);
    const primaryRoot = existsSync(candidatePrimary)
      ? realpathSync(candidatePrimary)
      : null;
    return {
      isLinkedWorktree: Boolean(primaryRoot && primaryRoot !== root),
      primaryRoot: primaryRoot && primaryRoot !== root ? primaryRoot : null,
    };
  } catch {
    return { isLinkedWorktree: false, primaryRoot: null };
  }
}

/**
 * Detect whether `root` is a linked Git worktree and resolve its primary checkout root.
 * Read-only: never modifies Git or filesystem state.
 */
export function detectWorktree(root: string): WorktreeInfo {
  const { isLinkedWorktree, primaryRoot } = detectWorktreePrimary(root);
  const meta = run(
    "git",
    ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"],
    root,
    4000,
  );
  const lines = meta.status === "pass" ? meta.out.trim().split(/\r?\n/) : [];
  return {
    isLinkedWorktree,
    root,
    primaryRoot,
    revision: lines[0] || "uncommitted",
    branch: lines[1] || "detached",
  };
}

/**
 * Compute the file delta between a working tree (a linked worktree, or the
 * store's own checkout) and the content hashes recorded in a store. Hashes are
 * `digest()` of `source()` text, read through the stat cache (mtime + ctime +
 * size) so untouched files are not re-read. User `exclude` globs apply, so an
 * excluded file is never reported as added. A file whose content can no longer
 * be indexed (binary or secret-bearing) counts as deleted. Read-only.
 */
export function computeWorktreeOverlay(
  worktreeRoot: string,
  primaryRoot: string,
  primaryHashes: Map<string, string>,
  exclude: string[] = [],
  eligible?: string[],
): WorktreeOverlayDelta {
  const currentPaths = new Set(eligible ?? files(worktreeRoot, exclude));
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];
  const prevCache = loadStatCache(worktreeRoot);
  const scratch: StatCache = Object.create(null);

  for (const rel of currentPaths) {
    let hash: string | null;
    try {
      hash = hashFileCached(worktreeRoot, rel, prevCache, scratch);
    } catch {
      hash = null; // vanished or unreadable since discovery
    }
    const primaryHash = primaryHashes.get(rel);
    if (hash === null) {
      if (primaryHash) deleted.push(rel);
      continue;
    }
    if (!primaryHash) added.push(rel);
    else if (hash !== primaryHash) modified.push(rel);
  }

  for (const rel of primaryHashes.keys()) {
    if (!currentPaths.has(rel)) {
      deleted.push(rel);
    }
  }

  return {
    primaryRoot,
    added: added.sort(),
    modified: modified.sort(),
    deleted: deleted.sort(),
    overlayCount: added.length + modified.length + deleted.length,
  };
}
