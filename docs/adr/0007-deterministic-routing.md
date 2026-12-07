# 0007 — Deterministic routing with an independent risk classifier

- Status: Accepted (Backstage 2 increment, 2026-12-07)
- Plan: Backstage 2 Master Implementation Plan v2, §5

## Context

Routing must not need an extra LLM call, must handle multiple intents, and must classify destructive, network, production, sensitive-data, public-API and untrusted-dependency risk independently of task size.

## Decision

`route()` scores each engine from its registry triggers, keywords, path hints and detected stack, plus a small multilingual alias table and NFKC/zero-width normalization. Risk flags come from separate rules plus the existing prompt-injection screen. Risk raises the execution profile (standard for any risk, advanced for critical) and adds approval gates; users may raise a profile but not lower it below the risk floor. Low-confidence destructive requests and requests with injection patterns set `executionAllowed: false`.

## Consequences

Routing is explainable and fast (sub-millisecond warm on the labeled fixtures). It is lexical, so unusual phrasing can miss an intent; the labeled routing benchmark is a regression guard written by the implementer, not an independent accuracy measure.
