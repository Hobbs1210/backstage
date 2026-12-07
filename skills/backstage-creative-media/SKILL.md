---
name: backstage-creative-media
description: Produce code-driven creative media such as explainers, motion graphics, software walkthroughs, game intros, and trailers from an approved brief and storyboard, with independent creative review, a draft render, owner approval, and a final render checked for playback, sync, and licensing. Lemo Opuscar is built for Claude — label quality limits on other clients.
---

# Produce code-driven creative media

## When to use

Making a video or animated web asset: a motion graphic, explainer, software walkthrough, visualization, game intro or trailer, animated typography, or animated onboarding. Ordinary product micro-interactions stay in `backstage-design` (motion section); real-time game code stays in `backstage-game`.

## Procedure

1. Route first: `backstage route "<request>"`, then `backstage workflows plan` for the shared lifecycle.
2. Start a design-gated task: `backstage workflows start creative-media --scope "<asset>" --criteria "<acceptance criterion>"`.
3. Collect the creative brief: audience, purpose, style, duration, output size and format, language, and rights and brand constraints (`backstage-brand-identity`). Use `backstage research` when references are needed.
4. Browse only the styles that fit the brief (`backstage registry inspect lemo-opuscar`). Lemo Opuscar is built for Claude; its README says "Built for Claude... Other models may not reproduce the styles well, so use them with care." On Codex, Antigravity, or another client, label the output as untested style portability, and use an approved fallback provider if quality is not acceptable. Never claim equal results across clients without testing them.
5. Write the storyboard: shots, timing, transitions, audio plan, and one or two alternatives.
6. Get an independent creative review of the storyboard through the Elephant-Goldfish workflow: a fresh-context reviewer, recorded with `backstage review record`. A review in the same session is not independent.
7. Render a low-cost draft and preview it. Put the brief, storyboard, draft, and render config in the task's preview directory (`backstage preview create --task <id> --title "<asset>" --template component --apply`, then add the files). Show the owner the digest from `backstage workflows status <id>` and stop. The owner approves in their own terminal with `backstage workflows approve <id>`.
8. After approval, render the final asset from the approved source and config. Check resolution, frame quality, audio and video sync, duration, and playback in the target player or browser.
9. Write the license manifest for music, fonts, imagery, footage, and third-party code, and save the reproducible source and render config.

## Gates and approvals

Mandatory `design` mode binds approval to the digest of the preview directory; a changed storyboard or draft needs a new approval. Separate illustrative animation from verified application behavior: when a demo shows the real app, use real browser captures and label anything mocked as illustrative. Install only the rendering tools the chosen style needs (such as FFmpeg), use synthetic or approved assets, and limit render time, concurrent jobs, and disk use. Simulated audience reactions (`backstage simulation`, only when offered) are hypotheses, never observed demand. Lemo Opuscar docs and prompts are CC-BY-NC-4.0, so check commercial use before shipping.

## Evidence and exit criteria

Creative brief, style reference, storyboard, independent review record, draft, approved render digest, reproducible source and render config, final asset, playback and sync check results, and a license and attribution manifest. State which client produced the render and any quality limits.

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect lemo-opuscar` (upstream content stays in its source repository; install it as a native Claude plugin after reviewing its setup script, which tracks upstream main).
- Local fallback: Write the brief, storyboard, and license manifest offline; render code-driven drafts with locally installed, operator-approved tools, or report the render as not run.
