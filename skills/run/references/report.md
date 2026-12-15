# Report

## PR body — `$OUT/pr-body.md`

GitHub markdown. The workflow opens or updates the PR with it verbatim and makes the PR a draft when the first line starts with ⛔. Order:

1. **Verdict line** — the first line, exactly one of:
   - `✅ Safe to merge — N fixes applied, E2E green, nothing needs review.`
   - `⚠️ Merge-ready, review M items — N fixes applied, E2E green; M bumps held for a human.`
   - `🚨 Urgent review — <package> (<sev>, reachable) held: <one-line reason>.`
   - `⛔ Not completed — Step <n> <name>: <reason>.`
2. **Scoreboard** — table, before → after: prod audit by severity, dev audit, Trivy (lockfile, image), and the patch · minor · major triad applied.
3. **Applied** — table: package, from → to, class, sev, advisories cleared, why it was safe (triage `reason`, or "patch"). Below it, `<details><summary>Applied — change version? (N)</summary>` holding the rows (see **Rows**) of every applied package that has a ladder, its applied rung ticked.
4. **Needs your review** — urgent first: every package with a rung held for a human, as rows (see **Rows**), its applied rung ticked if one was applied, otherwise nothing ticked. Include held 0.x/prerelease patches, rungs held by an install-failure code or the release-age gate, and every package reverted for a regression with its failing check. Close the section with: *Tick one rung per package, then comment `@claude apply ticked`.* Conflicts carried from the previous PR (two ticks on one package) get a ⚠️ line here naming the package.
5. **Carried** — no fix published, with the advisory.
6. **End-to-end** — checks, host smoke, container smoke, per-package probes: baseline vs after.
7. **Retired pins**, **Toolchain** (what moved, and suggested Action SHA pins), **Not dependency work** (Dockerfile running as root, missing HEALTHCHECK, an ignored config field, a broken script).
8. `<details><summary>Slide paste block</summary>` with the paste block in a plain fence.
9. Footer: "Ledger, gate sheet and raw output are attached to the workflow run as artifacts." Then, on its own line: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

apply-ticked rewrites the same body: packages whose ticked rung applied move to **Applied** (or stay with the failure if Step 13 reverted them), a rung below the old one moves the advisories it leaves open to **Carried** marked "backed off by you", and the scoreboard and verdict are recomputed.

## Rows

Every package with a choice — a ladder, or a single held rung — is one group: a marker line, then one checkbox per rung, lowest first. `scripts/ticks.mjs` reads exactly this shape, so keep it:

```markdown
<!-- dm {"package":"postcss","installed":"8.4.31","applied":"8.5.18","kind":"nested","chains":["next>postcss"],"direct":false} -->
**postcss** 8.4.31 (via next) — 4 advisories, 2 high
- [ ] **postcss** → 8.5.12 — minor · clears 2/4 (high CVE-2026-45623, moderate CVE-2026-41305) · triage: auto-apply
- [x] **postcss** → 8.5.18 — minor · clears 3/4 (both high) · triage: auto-apply · applied
- [ ] **postcss** → 8.5.23 — minor · clears 4/4 · triage: needs-human — 8.5.19 makes the source-map loader stricter
- [ ] **postcss** → 8.5.35 — minor · clears 4/4 · newest 8.5.x · triage: needs-human (same change)
```

- The marker is one line of JSON: `package`, `installed`, `applied` (the version the tree holds now, or `null`), `kind` (`direct` or `nested`), `chains`, `direct`. Nothing else on that line.
- Each rung line starts `- [ ] **<package>** → <version>`, then class, what it clears (count and ids, severity first), triage's verdict with the change that drives it, and `applied` on the applied rung.
- Rungs come from `ladders.json`; every rung is listed, including major ones (marked `major · held`).

## Paste block

Plain text for a slide — no markdown, no bullets.

**The impact line.** One sentence, past tense, leading with the count, naming the *layers of the application* that changed rather than packages, ending on why it mattered.

> Patched 38 known vulnerabilities in the production dependency tree, including 17 high-severity issues, across the image-processing, CSS-build and HTTP-client layers of the application, to prevent potential exploitation and improve overall application security.

**The advisories.** Bare `https://github.com/advisories/GHSA-…` URLs, one per line, for the advisories this cycle actually closed.

Counts come from `## Before` versus the final `## After` prod audit. An inflated number is the one thing that makes the slide worse than no slide.

## Ledger — `$OUT/${STAMP}-ledger.html`

Spine: the bump class. Every moved package in exactly one class with installed, fixed, and what shipped between; every class keeps its heading, including empty ones. Carry the triage research across for minor/major; read the patch rows fresh. Around it: month and branch, before → after counts, retired pins with why, held and carried rows with reasons, E2E results, what next month inherits, and the non-dependency findings. Point at the raw file instead of re-embedding output. Design: `ledger-design.md`.
