---
name: backstage-spec-glossary
description: Maintain the project's ubiquitous language — add each domain term the moment it is agreed, record synonyms to avoid, challenge conflicting terms, and check that requirements, scenarios, and code identifiers use the same words. Use when terms are ambiguous or overloaded, when specs and code name the same concept differently, or when asked to define domain vocabulary.
---

# Maintain the project's ubiquitous language

## When to use

During interviews, proposals, and reviews whenever a term is introduced, disputed, or used inconsistently, and when onboarding a new capability into the specs of record.

## Procedure

1. Open the glossary reported by `backstage spec status` (`specs/glossary.md`, `openspec/glossary.md`, or `GLOSSARY.md`); create it with `backstage spec init --apply` when the Backstage layout has none.
2. Add a term as soon as the owner agrees on it, not in a batch at the end: `**Term**: definition.` followed by `_Avoid_:` synonyms that must not be used for the same concept. Define the domain meaning only; keep implementation details out.
3. Challenge conflicts: when two words name one concept or one word names two, ask the owner which wins and record the loser under `_Avoid_`.
4. Cross-check against code with `backstage search "<term>"` and `backstage contracts`; report identifiers, routes, tables, or events that use a different word, and propose renames as their own reviewed change rather than mixing them into feature work.
5. When the system has separate bounded contexts with different meanings, keep one glossary per context and a short map of how terms translate between them.
6. Use glossary terms verbatim in requirement names, scenarios, and task text; `backstage-spec-analyze` treats terminology drift as an inconsistency.

## Gates and approvals

Glossary edits are documentation changes reviewed with the change that introduced them. Renaming code to match the glossary is a separate change with its own proposal and tests.

## Evidence and exit criteria

Glossary entries for every term the change introduces, with avoided synonyms, and a list of code identifiers that disagree. Exit when the change's requirements and scenarios use only glossary terms.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect mattpocock-skills` (upstream content stays in its source repository).
- Local fallback: Plain Markdown glossary plus native `backstage search` and `backstage contracts` for drift checks.
