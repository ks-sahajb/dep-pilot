# Report

## PR body — `$OUT/pr-body.md`

GitHub markdown, read by developers and non-developers alike. The workflow opens or updates the PR with it verbatim and makes it a draft when the first line starts with ⛔. Write for someone who has thirty seconds: plain words, short cells, details folded away.

**Words.** Say *version*, not rung; *pulled in by next*, not chain; *checked*, not triage; *not fixed yet*, not carried; *security issue*, not advisory, except where the id itself is listed. Versions in backticks. No cell longer than about eight words; the reasoning belongs in the ledger.

Order:

1. **Verdict line** — the first line, exactly one of:
   - `✅ Ready to merge — N packages updated, M security issues fixed, nothing broke.`
   - `⚠️ Ready to merge, K packages need your choice — N packages updated, M security issues fixed, nothing broke.`
   - `🚨 Needs you now — <package> still has a <severity> issue the app can reach: <one plain reason>.`
   - `⛔ Not completed — Step <n> <name>: <reason>.`
2. **Summary** — one GitHub alert, the only one in the body: `> [!TIP]` for ✅, `> [!IMPORTANT]` for ⚠️, `> [!CAUTION]` for 🚨. One or two sentences: what a reader needs to do (nothing / pick versions below / look at the urgent package), and anything that didn't change that they might expect to (e.g. "lint still fails on the same 9 source errors as before — not caused by this PR").
3. `### What changed` — table `| Package | Version | Why |`: `` `from` → `to` `` (or `removed`), and *Why* as one emoji plus a few words — 🔴 critical security fix · 🟠 high security fix · 🟡 moderate security fix · 🔵 routine update · ✋ you picked this. Transitive packages say so in brackets after the name: `sharp (via next)`. Patch-only routine bumps beyond 8 rows go into `<details><summary>N routine patch updates</summary>` below the table.
4. `### Security, before → after` — table with rows *App (production)* and *Dev tools only*, columns Critical · High · Moderate · Low, each cell `before → after`, the after count bold when it dropped. Then one line for Trivy if it disagrees with the audit, with why.
5. `### Your choice` — the line `{{rows:review}}` alone; the script writes the instructions, the rows and the line asking for the `@claude apply ticked` comment there. Under it, one plain line per package whose rows need more context: why it's urgent, why it couldn't be installed, the failing check of a package put back.
6. Folded sections, each `<details><summary>…</summary>` with a count in the summary:
   - **Change an applied version (N)** — the line `{{rows:applied}}` alone.
   - **Not fixed yet (N)** — each issue with no fix, or whose fix was held, and the reason in one line. Held 0.x and prerelease patches are rows under *Your choice*, not lines here.
   - **Checks: build, lint, smoke test** — table `| Check | Before | After |` (✅ / ❌ / ➖) plus the per-package probes; failures marked *already failing before* or *caused by this PR*.
   - **Other findings, not dependency work (N)** — Dockerfile as root, a broken script, a deprecated line.
   - **Toolchain and housekeeping** — pins moved, pins removed and why, suggested Action SHA pins.
   - **Slide text** — the paste block in a plain fence.
   - **For developers** — how it works: ticks are read from hidden markers; commenting `@claude apply ticked` re-runs the cycle on the picked versions; ledger, raw output and transcript are in the workflow run's artifacts; overrides now in effect.
7. Footer, on its own line: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

apply-ticked rewrites the same body, keeping its rows where they are: write `applied.json` for the packages it touched, run `node "$SKILL_DIR/scripts/ticks.mjs" --settle "$OUT/pr-body.md" "$OUT/applied.json"` to move each marker and tick to what the tree now holds, then edit the prose around them — *What changed* gains the packages whose picked version applied (✋), a lower pick moves the issues it leaves open to *Not fixed yet* marked "you picked a lower version", a package put back keeps its failure line, and the verdict, summary and security table are recomputed.

## Rows

You never type rows: they come from `ladders.json`, the triage files and what was applied, so they always parse. After writing `pr-body.md` with its two placeholders:

```bash
node "$SKILL_DIR/scripts/ticks.mjs" --fill "$OUT/pr-body.md" "$OUT/ladders.json" "$OUT/applied.json" "$OUT/triage" "$OUT/held.json"
```

`applied.json` maps `"<package>@<installed>"` (prefixed `<root>/` for a package folder other than `.`) to the version the tree holds now, or `null` when nothing was applied — one entry per `ladders.json` entry with rungs. The script writes one group per package: a `<!-- dm {json} -->` marker, a header (installed, where it comes from, advisory count), then one checkbox per rung, lowest first, with class, what it clears, triage's verdict and why, and the applied rung ticked. A package with nothing applied, or a version above the applied one, goes to `{{rows:review}}` with the instructions and the line asking for the `@claude apply ticked` comment; other ladders go to `{{rows:applied}}`. Each version line carries a hidden `<!-- pick pkg@version -->` marker, which is all the parser reads, so the visible text is free to be plain. A parent rung's row says which nested package it fixes with no override, and that package's header points at it. A held patch-pass row from `held.json` (0.x or prerelease) goes to `{{rows:review}}` too, labelled *routine update* with why it was held. `ticks.mjs` reads exactly that shape back. To change a row, change its input and re-run on a body that still has the placeholders.

## Paste block

Plain text for a slide — no markdown, no bullets.

**The impact line.** One sentence, past tense, leading with the count, naming the *layers of the application* that changed rather than packages, ending on why it mattered.

> Patched 38 known vulnerabilities in the production dependency tree, including 17 high-severity issues, across the image-processing, CSS-build and HTTP-client layers of the application, to prevent potential exploitation and improve overall application security.

**The advisories.** Bare `https://github.com/advisories/GHSA-…` URLs, one per line, for the advisories this cycle actually closed.

Counts come from `## Before` versus the final `## After` prod audit. An inflated number is the one thing that makes the slide worse than no slide.

## Ledger — `$OUT/${STAMP}-ledger.html`

Spine: the bump class. Every moved package in exactly one class with installed, fixed, and what shipped between; every class keeps its heading, including empty ones. Carry the triage research across for minor/major; read the patch rows fresh. Around it: month and branch, before → after counts, retired pins with why, held and carried rows with reasons, E2E results, what next month inherits, and the non-dependency findings. Point at the raw file instead of re-embedding output. Start from `ledger.html`; structure in `ledger-design.md`.
