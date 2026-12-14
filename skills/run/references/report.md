# Report

## PR body — `$OUT/pr-body.md`

GitHub markdown. The workflow opens or updates the PR with it verbatim and makes the PR a draft when the first line starts with ⛔. Order:

1. **Verdict line** — the first line, exactly one of:
   - `✅ Safe to merge — N fixes applied, E2E green, nothing needs review.`
   - `⚠️ Merge-ready, review M items — N fixes applied, E2E green; M bumps held for a human.`
   - `🚨 Urgent review — <package> (<sev>, reachable) held: <one-line reason>.`
   - `⛔ Not completed — Step <n> <name>: <reason>.`
2. **Scoreboard** — table, before → after: prod audit by severity, dev audit, Trivy (lockfile, image), and the patch · minor · major triad applied.
3. **Applied** — table: package, from → to, class, sev, advisory, why it was safe (triage `reason`, or "patch").
4. **Needs your review** — urgent first. One checkbox per row, in exactly this shape so apply-ticked can parse it back:

   `- [ ] **pkg** a → b (class, sev, GHSA-…) — risk. Reachability. Recommendation.`

   Include held 0.x/prerelease patches, rows held by an install-failure code or the release-age gate, and every package reverted for a regression with its failing check. Close the section with: *Tick the rows to apply, then comment `@claude apply ticked`.*
5. **Carried** — no fix published, with the advisory.
6. **End-to-end** — checks, host smoke, container smoke, per-package probes: baseline vs after.
7. **Retired pins**, **Toolchain** (what moved, and suggested Action SHA pins), **Not dependency work** (Dockerfile running as root, missing HEALTHCHECK, an ignored config field, a broken script).
8. `<details><summary>Slide paste block</summary>` with the paste block in a plain fence.
9. Footer: "Ledger, gate sheet and raw output are attached to the workflow run as artifacts." Then, on its own line: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

apply-ticked rewrites the same body: ticked rows move from **Needs your review** to **Applied** (or stay, unticked, with the failure if Step 13 reverted them), and the scoreboard and verdict are recomputed.

## Paste block

Plain text for a slide — no markdown, no bullets.

**The impact line.** One sentence, past tense, leading with the count, naming the *layers of the application* that changed rather than packages, ending on why it mattered.

> Patched 38 known vulnerabilities in the production dependency tree, including 17 high-severity issues, across the image-processing, CSS-build and HTTP-client layers of the application, to prevent potential exploitation and improve overall application security.

**The advisories.** Bare `https://github.com/advisories/GHSA-…` URLs, one per line, for the advisories this cycle actually closed.

Counts come from `## Before` versus the final `## After` prod audit. An inflated number is the one thing that makes the slide worse than no slide.

## Ledger — `$OUT/${STAMP}-ledger.html`

Spine: the bump class. Every moved package in exactly one class with installed, fixed, and what shipped between; every class keeps its heading, including empty ones. Carry the triage research across for minor/major; read the patch rows fresh. Around it: month and branch, before → after counts, retired pins with why, held and carried rows with reasons, E2E results, what next month inherits, and the non-dependency findings. Point at the raw file instead of re-embedding output. Design: `ledger-design.md`.
