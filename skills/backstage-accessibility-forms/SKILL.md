---
name: backstage-accessibility-forms
description: Make forms and authentication accessible (WCAG 1.3.1, 1.3.5, 3.3.1, 3.3.2, 3.3.3, 3.3.4, 3.3.7, 3.3.8, 4.1.2), covering labels, grouping, instructions, error identification and suggestions, autocomplete tokens, redundant entry, paste and password managers, passkeys and one-time codes, and multi-step flows. Use for sign-up, sign-in, checkout, settings, or search forms. Not for visual styling of inputs.
---

# Make forms and authentication accessible

## When to use

Building or reviewing forms, validation, authentication or MFA flows, checkout, or multi-step wizards.

## Procedure

1. Run `backstage accessibility scan --json` and review `control-label-missing` (including placeholder-only labels), `autocomplete-missing`, `paste-blocked` (authentication fields, WCAG 3.3.8 failure), `paste-blocked-field` (other inputs, advisory best practice), and `button-name-missing`.
2. Labels: every control has a visible label associated with `label for`, wrapping, or `aria-labelledby`; related radios and checkboxes sit in `fieldset` with `legend`; required and format expectations are stated in text (3.3.2).
3. Input purpose: add autocomplete tokens for the user's own data (`email`, `tel`, `given-name`, `street-address`, `cc-number`, `one-time-code`) (1.3.5).
4. Errors: identify the field in text and set `aria-invalid` with `aria-describedby` to the message (3.3.1); suggest corrections when known (3.3.3); provide an error summary for long forms and move focus to it or the first error on submit.
5. Prevention: legal, financial, or data-deleting submissions are reversible, checked, or confirmed (3.3.4); do not ask again for information already given in the same process (3.3.7).
6. Authentication: allow paste and password managers, support passkeys or email links, and never require a cognitive test without an alternative (3.3.8). Timeouts warn and allow extension (2.2.1).
7. Test with keyboard and a screen reader: labels are announced, errors are announced without hunting, and focus never jumps unexpectedly on input (3.2.2).
8. Add tests that query inputs by label and assert error associations.

## Gates and approvals

Changes to authentication need review by the security owner (`backstage-security`) so accessibility fixes never weaken protections.

## Evidence and exit criteria

Fixed findings with file:line, an error-handling walkthrough per form, authentication alternatives listed, and label and error tests.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect accessibility-agents` (upstream content stays in its source repository).
- Local fallback: `backstage accessibility scan` detects unlabeled controls, missing autocomplete on personal-data fields, and blocked paste offline.
