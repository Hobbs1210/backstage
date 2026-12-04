---
name: backstage-readme-create
description: Draft a new README from verified project facts — name, description, install and usage commands taken from manifests, scripts, Makefile and CI, requirements, configuration names, license, badges, and links to community files — leaving only the human parts (what it does, why, the first example's output) for the owner. Use when a project or package has no README, or the owner wants a fresh draft to compare against the current one.
---

# Draft a README from verified facts

## When to use

A project, workspace package, or new repository has no README, or the owner asks for a clean draft. For a README that already exists, use `backstage-readme-modernize` instead; a draft never replaces hand-written content.

## Procedure

1. Run `backstage readme facts --json` (add `--workspace <dir>` for a package). Read every command, requirement, and license with its `evidence` path. If a fact you need is missing, find it in the repository and cite it; if it cannot be found, leave it out rather than guess.
2. Preview the draft: `backstage readme new --template standard` (`minimal` for small libraries, `full` adds a table of contents, tech stack, and project structure). Pick `--style flat-square` or another shields style only if the owner prefers it. The draft orders sections the way a newcomer reads:
   1. Title (`# <name>`, no version) and evidence-backed badges.
   2. One- or two-sentence description: what it is, who it is for, the problem it solves.
   3. A screenshot or demo when one exists.
   4. Requirements, Installation, Quick start: one unbroken install path a reader can copy.
   5. Configuration (variable names only), Development (build, test, lint).
   6. Packages (monorepos), Documentation links, Contributing and Security pointers, License.
3. Write the draft with `backstage readme new --apply`. It refuses to overwrite an existing README.
4. Fill what only a human knows, replacing each HTML comment the draft left:
   - The description. Lead with the outcome for the reader; keep it under 350 characters; no marketing adjectives.
   - The quick-start example, with its expected output so the reader can confirm it worked.
   - The purpose of each configuration variable (never a value).
5. Keep the generated `<!-- backstage:readme:<name> -->` blocks; `backstage readme sync` refreshes them when manifests change. Move prose outside the blocks.
6. Run `backstage readme scan` and fix every finding at or above `readme.failOn`. Run each install and quick-start command once in a clean checkout, or record why you could not.

## Writing standards

- Second person, active voice, present tense; one action per numbered step; sentences under about 20 words.
- Sentence-case headings without emoji; one H1; no skipped heading levels.
- Every fenced block declares a language (`sh`, `ts`, `json`, `text`); no `$` prompts in blocks meant for copying.
- Cut "simply", "just", "easily", "obviously", "robust", "blazingly fast". Replace adjectives with measured facts.
- Say each thing once. Link to `docs/` for reference material instead of growing the README past its length target.
- Short License, Contributing, and Security sections that point at the files; the files hold the detail.

## Gates and approvals

Only facts with evidence go into the README. No placeholder text, invented badges, fabricated benchmarks, or claims of compliance. The draft is written only with `--apply` and never over an existing file.

## Evidence and exit criteria

The `backstage readme new --json` evidence list (claim → source), the written README, a passing `backstage readme scan`, and a note of which commands were run and their result.

## Upstream and local fallback

- Built-in: `backstage readme facts`, `new`, `badges`, `icons`, and `scan` run offline from manifests, lockfiles, CI workflows, and the file tree.
