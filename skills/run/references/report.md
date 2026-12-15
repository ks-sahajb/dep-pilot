# Report

## PR body — `$OUT/pr-body.md`

GitHub markdown. The workflow opens or updates the PR with it verbatim and makes the PR a draft when the first line starts with ⛔. Order:

1. **Verdict line** — the first line, exactly one of:
   - `✅ Safe to merge — N fixes applied, E2E green, nothing needs review.`
   - `⚠️ Merge-ready, review M items — N fixes applied, E2E green; M bumps held for a human.`
   - `🚨 Urgent review — <package> (<sev>, reachable) held: <one-line reason>.`
   - `⛔ Not completed — Step <n> <name>: <reason>.`
2. **Scoreboard** — table, before → after: prod audit by severity, dev audit, Trivy (lockfile, image), and the patch · minor · major triad applied.
3. **Applied** — table: package, from → to, class, sev, advisories cleared, why it was safe (triage `reason`, or "patch"). Below it, `<details><summary>Applied — change version?</summary>`, a blank line, then the line `{{rows:applied}}` alone, then `</details>`.
4. **Needs your review** — urgent first: the line `{{rows:review}}` alone (the script puts every package with a held rung there — see **Rows**). Under it, one line per package whose hold needs more than its rows say: the urgent reason, an install-failure code, a release-age date, the failing check of a reverted package. Held 0.x/prerelease patches go here as a short table. Close the section with: *Tick one rung per package, then comment `@claude apply ticked`.* Conflicts carried from the previous PR (two ticks on one package) get a ⚠️ line here naming the package.
5. **Carried** — no fix published, with the advisory.
6. **End-to-end** — checks, host smoke, container smoke, per-package probes: baseline vs after.
7. **Retired pins**, **Toolchain** (what moved, and suggested Action SHA pins), **Not dependency work** (Dockerfile running as root, missing HEALTHCHECK, an ignored config field, a broken script).
8. `<details><summary>Slide paste block</summary>` with the paste block in a plain fence.
9. Footer: "Ledger, gate sheet and raw output are attached to the workflow run as artifacts." Then, on its own line: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

apply-ticked rewrites the same body, keeping its rows where they are: write `applied.json` for the packages it touched, run `node "$SKILL_DIR/scripts/ticks.mjs" --settle "$OUT/pr-body.md" "$OUT/applied.json"` to move each marker and tick to what the tree now holds, then edit the prose around them — the Applied table gains the packages whose ticked rung applied (a reverted one keeps its failure line), a rung below the old one moves the advisories it leaves open to **Carried** marked "backed off by you", and the scoreboard and verdict are recomputed.

## Rows

You never type rows: they come from `ladders.json`, the triage files and what was applied, so they always parse. After writing `pr-body.md` with its two placeholders:

```bash
node "$SKILL_DIR/scripts/ticks.mjs" --fill "$OUT/pr-body.md" "$OUT/ladders.json" "$OUT/applied.json" "$OUT/triage"
```

`applied.json` maps `"<package>@<installed>"` to the version the tree holds now, or `null` when nothing was applied — one entry per `ladders.json` entry with rungs. The script writes one group per package: a `<!-- dm {json} -->` marker, a header (installed, where it comes from, advisory count), then one checkbox per rung, lowest first, with class, what it clears, triage's verdict and why, and the applied rung ticked. A package with nothing applied, or a rung above the applied one, goes to `{{rows:review}}`; other ladders go to `{{rows:applied}}`. `ticks.mjs` reads exactly that shape back. To change a row, change its input and re-run on a body that still has the placeholders.

## Paste block

Plain text for a slide — no markdown, no bullets.

**The impact line.** One sentence, past tense, leading with the count, naming the *layers of the application* that changed rather than packages, ending on why it mattered.

> Patched 38 known vulnerabilities in the production dependency tree, including 17 high-severity issues, across the image-processing, CSS-build and HTTP-client layers of the application, to prevent potential exploitation and improve overall application security.

**The advisories.** Bare `https://github.com/advisories/GHSA-…` URLs, one per line, for the advisories this cycle actually closed.

Counts come from `## Before` versus the final `## After` prod audit. An inflated number is the one thing that makes the slide worse than no slide.

## Ledger — `$OUT/${STAMP}-ledger.html`

Spine: the bump class. Every moved package in exactly one class with installed, fixed, and what shipped between; every class keeps its heading, including empty ones. Carry the triage research across for minor/major; read the patch rows fresh. Around it: month and branch, before → after counts, retired pins with why, held and carried rows with reasons, E2E results, what next month inherits, and the non-dependency findings. Point at the raw file instead of re-embedding output. Start from `ledger.html`; structure in `ledger-design.md`.
