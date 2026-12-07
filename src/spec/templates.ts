/** First-party scaffolds for spec-driven artifacts. Wording is original; structure follows the shared delta grammar. */

export function proposalTemplate(id: string, capability: string) {
  return `# Proposal: ${id}

## Why

<!-- The problem, who has it, and why now. Cite evidence (issue, incident, metric). 50-1000 characters. -->

## What Changes

<!-- Bullet each observable change. Mark incompatible changes with **BREAKING**. -->

-

## Capabilities

### New Capabilities

<!-- \`capability-path\`: one line on what it covers. Remove this heading when none. -->

### Modified Capabilities

- \`${capability}\`

## Impact

<!-- Code, APIs, data, dependencies, operators, and docs affected. -->

## Out of Scope

<!-- What this change deliberately does not do. -->
`;
}

export function designTemplate(id: string) {
  return `# Design: ${id}

## Context

<!-- Current state, constraints, and the constitution principles this design must satisfy. -->

## Goals / Non-Goals

**Goals**

-

**Non-Goals**

-

## Decisions

<!-- One subsection per decision: the choice, why, and the alternatives rejected. Record hard-to-reverse decisions as ADRs (backstage adr new). -->

## Interfaces and Data

<!-- Contracts, schemas, entities, and seams that tests will exercise. -->

## Risks / Trade-offs

<!-- [Risk] -> Mitigation -->

## Migration and Rollback

## Open Questions

<!-- Use [NEEDS CLARIFICATION: question] for anything only the owner can decide. -->
`;
}

export function tasksTemplate(id: string) {
  return `# Tasks: ${id}

<!--
Each task is one small, verifiable step that fits a single focused session.
State how it is verified, and cite what it covers: (covers: Requirement name).
Put tests with the work they prove, not in a final group. Mark done with [x].
-->

## 1. Foundations

- [ ] 1.1 Write a failing test for the first scenario and confirm it fails (covers: )

## 2. Implementation

- [ ] 2.1 Implement the behavior until the test passes; run the project checks

## 3. Verification

- [ ] 3.1 Verify the change against its scenarios (backstage-spec-verify) and record backstage spec evidence
`;
}

export function deltaTemplate(capability: string) {
  return `# Delta: ${capability}

## ADDED Requirements

### Requirement: Describe one observable behavior

The system SHALL <behavior>.

#### Scenario: Primary success path

- **WHEN** <trigger>
- **THEN** <observable outcome>

<!--
## MODIFIED Requirements   (copy the whole current block, keep the header text identical, then edit)
## REMOVED Requirements    (keep the header; add **Reason** and **Migration**)
## RENAMED Requirements
- FROM: \`### Requirement: Old name\`
- TO: \`### Requirement: New name\`
-->
`;
}

export function livingSpecSkeleton(capability: string, purpose: string) {
  return `# ${capability} Specification

## Purpose

${purpose}

## Requirements
`;
}

export function constitutionTemplate(date: string) {
  return `# Project Constitution

<!--
Principles every plan and change is checked against. Keep each one testable:
state the rule, why it exists, and how a reviewer can tell it was followed.
Amend by change proposal; bump the version (MAJOR: principle removed or
redefined, MINOR: principle added, PATCH: wording).
-->

## Principles

### 1. Specs before code

Behavior changes start as a reviewed change proposal with scenarios; code follows the approved spec.

### 2. Tests prove scenarios

Every scenario has an automated test that failed before the change and passes after it.

### 3. Simplicity

Prefer the smallest design that satisfies the spec; justify each added layer, dependency, or abstraction in the design's trade-offs.

## Gates

- A change is ready to implement when \`backstage spec validate\` and \`backstage spec analyze\` report no high findings.
- A change is ready to archive when every task is checked and verification evidence is recorded.

## Governance

Amendments land through a change proposal reviewed by the owners listed here.

**Version**: 1.0.0 | **Ratified**: ${date} | **Last Amended**: ${date}
`;
}

export function glossaryTemplate() {
  return `# Glossary

<!--
The project's ubiquitous language. One entry per term, added the moment a term
is agreed. Definitions describe the domain, not the implementation.
Format:
**Term**: definition.
_Avoid_: synonyms that must not be used for this concept.
-->
`;
}

export function readmeTemplate(root: string) {
  return `# Specifications

This directory holds the project's specs of record and proposed changes.

- \`${root}/constitution.md\`: principles and gates every plan is checked against.
- \`${root}/glossary.md\`: the agreed domain vocabulary.
- \`${root}/capabilities/<capability>/spec.md\`: current, accepted behavior (\`### Requirement:\` blocks with \`#### Scenario:\` cases).
- \`${root}/changes/<change-id>/\`: a proposed change (\`proposal.md\`, \`design.md\`, \`tasks.md\`, and delta specs under \`specs/<capability>/spec.md\`).
- \`${root}/changes/archive/YYYY-MM-DD-<change-id>/\`: changes merged into the specs of record.

Run \`backstage spec status\`, \`backstage spec validate\`, and \`backstage spec analyze\` to check them.
`;
}

export function specKitTemplate(title: string, branch: string, date: string) {
  return `# Feature Specification: ${title}

**Feature Branch**: \`${branch}\`
**Created**: ${date}
**Status**: Draft

## User Scenarios & Testing

### User Story 1 - Describe the most valuable journey (Priority: P1)

<!-- Plain-language journey. Each story must be independently testable and deliverable. -->

**Why this priority**:

**Independent Test**:

**Acceptance Scenarios**:

1. **Given** <state>, **When** <action>, **Then** <outcome>

### Edge Cases

-

## Requirements

### Functional Requirements

- **FR-001**: System MUST <capability>

## Success Criteria

### Measurable Outcomes

- **SC-001**: <measurable, technology-agnostic outcome>

## Assumptions

-
`;
}
