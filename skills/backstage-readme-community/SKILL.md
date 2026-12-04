---
name: backstage-readme-community
description: Set up the community health files a README points to — LICENSE chosen by the owner, CONTRIBUTING with the real development commands, CODE_OF_CONDUCT, SECURITY with a private reporting channel, SUPPORT, issue and pull request templates, CHANGELOG, CODEOWNERS, and CITATION — and link each from short README sections. Use when a project is being opened up, the audit reports missing license or contributing links, or a repository lacks contributor guidance.
---

# Add community health files

## When to use

Preparing a repository for outside contributors or users, a missing LICENSE, CONTRIBUTING, or SECURITY file, README findings `readme/no-license-file`, `readme/missing-license-section`, or `readme/missing-contributing-link`, or an owner asking for templates.

## Procedure

1. Run `backstage readme facts --json` and read `community`: each file found at the root, in `.github/`, or in `docs/`, or null.
2. **LICENSE.** The owner chooses the license; never pick one for them. Add the full license text as `LICENSE`, set the manifest's license field to the same SPDX identifier, and confirm with `backstage readme scan --check accuracy` (license mismatch findings compare README, LICENSE, and manifest).
3. **CONTRIBUTING.md.** Prerequisites, clone and install, how to run tests and linters (take the commands from `backstage readme facts`), branch and commit conventions the project actually uses, and how pull requests are reviewed. Link the code of conduct.
4. **SECURITY.md.** Supported versions and a private reporting channel (security advisories or a monitored address); never ask for vulnerability reports in public issues.
5. **CODE_OF_CONDUCT.md, SUPPORT.md, CODEOWNERS, CITATION.cff.** Add the ones the owner wants; a widely used code of conduct is adopted verbatim with the enforcement contact filled in by the owner.
6. **Templates.** `.github/ISSUE_TEMPLATE/` (bug report with reproduction steps and versions; feature request with the problem first) and `.github/PULL_REQUEST_TEMPLATE.md` (what changed, why, how it was tested, linked issue).
7. **CHANGELOG.md.** Keep an `Unreleased` section at the top and one section per release; link it from the README's Documentation section.
8. In the README, add short Contributing, Security, and License sections that link the files instead of repeating them, then run `backstage readme scan`.

## Gates and approvals

The license, enforcement contacts, and security contacts are the owner's decisions; record them, do not invent them. No personal email addresses are added without the person's consent.

## Evidence and exit criteria

The files added, the owner's license decision, manifest and LICENSE agreement, and a README scan without structure or accuracy findings for license and contributing.

## Upstream and local fallback

- Built-in: `backstage readme facts` (community file detection) and `backstage readme scan`. License inventory for dependencies lives in `backstage compliance scan --framework oss-licenses`.
