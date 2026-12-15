---
name: run
description: Runs the monthly dependency-security cycle on an npm, pnpm, yarn or bun repo — scans, bumps each vulnerable package along a version ladder by bump class, triages risky bumps, verifies against a baseline, and reports one PR. Use when the scheduled dep-maintenance workflow fires, when someone comments `@claude apply ticked` on a maintenance PR, or when someone runs the cycle by hand.
argument-hint: "[unattended | apply-ticked]"
disable-model-invocation: true
---

# Dependency maintenance cycle

Runs in the project root it's invoked from. `SKILL_DIR` is this skill's base directory; its `scripts/` and `references/` are used below.

Three ideas drive every decision:

- **Ladder.** A vulnerable package can have several advisories, each fixed in a different version. `scripts/ladder.mjs` turns them into **rungs**: the lowest version clearing each advisory, plus the newest patch on the line that clears them all. Each rung records what it clears. The **default rung** is that newest patch on the clear-all line. A nested package can also have a **parent rung**: a patch or minor version of the dependency that pulls it in whose own ranges move it onto a fix, preferred over a chain-scoped pin. It joins the parent's ladder as an ordinary rung, so it's classed, triaged and ticked like any other (`references/chain-fixes.md` → Parent rungs).
- **Bump class**, per rung — its distance from the installed version: patch, minor or major (on 0.x a minor counts as major). Patch rungs apply themselves. Minor rungs apply when triage clears them. Major rungs are always **held** for a human. The cycle applies the **highest rung the rules allow on their own**; higher rungs go to the reviewer with what they'd still clear. An advisory still open at the end because its fix was too risky is a success, provided it's recorded and **carried**.
- **Baseline**: what already passes before the cycle touches anything. A check that fails identically at baseline and after is **pre-existing**; one that flips from pass to fail is a **regression** this cycle caused. A regression is never shipped.

## Mode

From `$ARGUMENTS`:

| Mode | Who's there | Runs | Writes to |
|---|---|---|---|
| *(empty)* — **interactive** | you, at the terminal | Steps 1–16 | `maintenance-reports/`, a local branch and commit |
| `unattended` | nobody (scheduled CI) | Steps 1, 3–15 | `$DEP_MAINTENANCE_OUT` |
| `apply-ticked` | nobody (an `@claude apply ticked` comment on the PR) | Steps 1, 4, 10–15 on the ticked rungs; Before counts come from the previous PR body | `$DEP_MAINTENANCE_OUT` |

Unattended and apply-ticked run headless:

- They answer every question themselves: each place marked *Unattended* says what to do instead of asking.
- Ending your turn ends the run. Wait for every subagent and command to return before moving on, and finish only after Step 15 has written `pr-body.md`.
- **When a step can't finish**, go straight to Step 15 and write `pr-body.md` with a ⛔ verdict naming that step and the reason, plus whatever sections you already have. Then stop.
- The workflow already put you on the right tree, and a later job commits what you leave in the working tree after checking every path against an allowlist. So leave git alone: no commit, push or branch change (the workflow denies them anyway).

In every mode the cycle edits only manifests, lockfiles, the overrides block, toolchain pins (`packageManager`, `.nvmrc`, a Dockerfile's Node base image) and the profile. A fix that needs a source edit is a held rung.

`OUT` = `$DEP_MAINTENANCE_OUT` if set, else `maintenance-reports/`. `STAMP` = `$DEP_MAINTENANCE_STAMP` if set, else `$(date -u +%Y-%m)`. Every raw scan and check lands in `$OUT/${STAMP}-raw-output.md`, appended section by section by the agents.

## Who does what

Noisy work runs in subagents so its output never floods this context. Arithmetic and row formatting run in scripts so no model has to do them. Agents leave their full results in files under `$OUT` and reply with a summary; read those files with `jq` for the fields a step needs, never whole — everything in this context is re-read on every later turn.

| Who | Job | Steps |
|---|---|---|
| `dep-maintenance:dep-scanner` (Haiku) | Run audits + Trivy or the profile's checks, append verbatim to the raw file, write finding rows to `$OUT/findings-<heading>.json`, return counts | 3, 4, 7, 12, 14 |
| `dep-maintenance:dep-triage` (Sonnet; Opus per Step 9) | Read one package's changelog across its ladder, write the research to `$OUT/triage/[<root>__]<package>.json`, return per-rung verdicts | 9 — one per package, all in one message |
| `dep-maintenance:dep-verifier` (Sonnet) | Build, start, smoke-test the app (and its Docker image), run per-package probes | 4, 12 |
| `dep-maintenance:dep-applier` (Haiku) | Carry out one change order — edit, install, audit → scoped-pin loop, lockfile check, release-age exclusion — and return a receipt | 5, 6, 7, 8, 10, 11, 13 |
| `scripts/ladder.mjs` | Findings → rungs, classes, what each clears, default rung | 7 |
| `scripts/ticks.mjs` | PR body → ticked rungs and conflicts; writes the rows into the PR body (`--fill`, `--settle`) | 1, 10, 15 |

You are the **dispatcher**: you decide which package moves to which version and read the receipts; the applier does the edits and installs. Launch agents by name; pass a `model` only where Step 9 says so. Applier orders run one at a time and never alongside a scanner or verifier — they share the tree. Read an applier receipt's `status` per row, not its prose: anything other than `applied`, `caret_trap` or `release_age_excluded` becomes a held rung with its `note`.

Every applier, scanner and triage order carries `$OUT` and `$OUT/pm.json` (Step 1), so they run the exact commands you resolved instead of looking them up.

## Step 1 — Read the project

1. **Profile.** Read `.github/dep-maintenance.md`. Missing → draft it from `references/profile.md` by reading `package.json` scripts, the Dockerfile, `.nvmrc`, CI files and `.env.example`; mark every guessed field `(guessed)`. Interactive: show it and ask for corrections. *Unattended:* keep the draft — it ships in the PR for review.
2. **Package manager.** Detect it and its version per `references/package-managers.md`, install exactly the version `packageManager` declares, and run each audit command's `--help` once so the flags you use exist in this version.
3. **Commands.** Write `$OUT/pm.json` with the exact strings for this repo, taken from `references/package-managers.md` and checked against `--help`: `{"pm", "version", "install", "frozen_install", "audit_prod", "audit_dev", "why", "lockfile", "override_file", "override_form", "ncu_workspaces": true|false, "release_age_exclude", "roots"}`. `roots` is the profile's **Packages** list (default `["."]`): separate package folders in one repo, each with its own `package.json` and lockfile — not workspaces of one install. Every command runs once per root, from inside it (`cd <root> && …`); `lockfile` and `override_file` are paths relative to the root. All roots must share one package manager — a mix is a ⛔ in Step 1. `override_form` is one worked example for this manager, e.g. npm `{"next": {"postcss": "8.5.23"}}`.
4. **Node.** Read `engines.node` from every root. The running Node must satisfy `engines.node` and `.nvmrc`. Interactive: name the version to switch to and stop. *Unattended:* ⛔ verdict and stop.
5. **Previous PR.** If `$DEP_MAINTENANCE_PR_BODY` points at a file, it's the open maintenance PR's body. Run `node $SKILL_DIR/scripts/ticks.mjs "$DEP_MAINTENANCE_PR_BODY" > $OUT/ticks.json`: its `apply` rows are approvals still owed, its `conflicts` get a ⚠️ line in this cycle's report. Work from `ticks.json`; open the body itself only in Step 15 of apply-ticked. apply-ticked mode works from exactly this file.

**Done when:** profile, `pm.json` and Node are settled, and any previous PR body is parsed into `ticks.json`.

## Step 2 — Branch (interactive only)

`git fetch origin`, then from the profile's base branch create `deps/maintenance-${STAMP}`. A dirty tree or unpushed commits on the base: ask how to proceed.

**Done when:** you're on a fresh branch from an up-to-date base with a clean tree.

## Step 3 — Before scan

`dep-scanner` with heading `Before`, mode `scans`, on the tree exactly as the base ships it — before any install changes it. These are the cycle's counts: a patch release that is itself a security fix gets counted as closed only because this scan saw it open.

**Done when:** `## Before` holds the prod audit, the dev audit and Trivy (lockfile, plus image if the repo has a Dockerfile), and the scanner confirmed Trivy parsed more than zero packages.

## Step 4 — Baseline

`frozen_install`, then in parallel: `dep-scanner` (heading `Baseline`, mode `checks`) and `dep-verifier` (label `baseline`).

**Done when:** both returned and every baseline failure is recorded as pre-existing — not fixed.

## Step 5 — Patch pass

Moves every dependency to the newest patch of its current line, written as exact versions so the install can't walk a caret range into a minor. `dep-applier` op `patch-dry-run` returns the rows.

Two kinds of row look like patches and aren't: a **0.x** package (its author may break on any bump) and a **prerelease** string (a newer beta hash is months of churn). Interactive: ask. *Unattended:* hold both back and write them to `$OUT/held.json`, one ladder-shaped entry per row, so the PR offers each as a tickable row:

```json
[{"root": ".", "package": "drizzle-orm", "installed": "0.45.2", "direct": true, "tree": "prod", "chains": [], "carried": [],
  "hold": "0.x", "rungs": [{"version": "0.45.4", "class": "patch", "clears": [], "clears_all": true}], "ladder": false}]
```

`hold` is `0.x` or `prerelease`. A ticked one comes back in apply-ticked as an ordinary direct order.

Then `dep-applier` op `patch-apply` with those rows as `reject`; it pins any caret-trap row to its exact target.

**Done when:** every 0.x and prerelease row has an answer (unattended: an entry in `held.json`), and the applied set is a from → to table whose every "to" matches the lockfile.

## Step 6 — Toolchain refresh

One `dep-applier` op `toolchain`:

- `packageManager` → latest patch of its current major, with its `+sha512.<hex>` hash.
- `.nvmrc` / `.node-version` and every Dockerfile `FROM node:` → latest patch of their current major line, kept in sync with each other.
- GitHub Actions `uses:` not pinned to a commit SHA → listed in the report as **suggested** pins; workflow files stay untouched — the CI token can't push them.

It installs after, so a Node or package-manager patch that breaks the tree shows up as a regression in Step 12.

**Done when:** each pin is at its latest patch or recorded as already current.

## Step 7 — Scan and build ladders

Re-derive the overrides block (`references/chain-fixes.md`): `dep-applier` op `empty-overrides` (keep its snapshot), then `dep-scanner` with heading `Bare`, mode `scans`. Then:

```bash
node "$SKILL_DIR/scripts/ladder.mjs" "$OUT/findings-Bare.json" > "$OUT/ladders.json"
jq -r '.[] | [.root, .package, .installed, .tree, ([.rungs[] | .version + ":" + .class] | join(" ")), (.carried | length)] | @tsv' "$OUT/ladders.json"
```

Run it from the project root: parent rungs read the bare tree in `node_modules`. `ladders.json` has one entry per package and installed version, with `rungs` (version, class, what it clears, and `fixes_nested` on a parent rung), `default`, `chains`, `direct`, `tree`, `carried` (advisories with no fix published) and `parent_rungs` on a nested entry; the `jq` line is the one-row-per-package view to route from. Route each package by its rungs:

- **Has a patch rung** → Step 8 applies the highest one.
- **Has a minor or major rung** → Step 9.
- **No rungs** → carried.

A finding that came back after its pin was emptied: when its old pin sat above the bare-tree version, run the script with the old pinned version as `installed`, so its classes aren't inflated — see `references/chain-fixes.md`.

**Done when:** `ladders.json` covers every finding, and every package has a route.

## Step 8 — Apply patch rungs

Per package, its **highest patch rung** (`kind` direct or nested, with its chains), in two `dep-applier` op `apply` orders: first every direct row, parent rungs included; then the nested rows whose package `audit_prod` still flags — a nested package a parent rung cleared takes no pin. Each order loops install → audit → chain-scoped pin until each package stops appearing for the advisories its rung clears.

A pin from the snapshot that no finding brought back stays out: it's **retired**, with why.

**Done when:** each applied rung resolves in the lockfile, every new pin is chain-scoped (or flagged where the package manager can't scope), and every retired pin has a reason.

## Step 9 — Triage

Launch one `dep-triage` per package with a minor or major rung, **all in a single message**. Pass `model: "opus"` only for a package that is prod-tree **and** has a high or critical advisory — the risk call a reviewer will act on. Group dev-only packages that share a parent (eslint's tree, a test runner's tree) into one agent. Give each the path to `ladders.json`, its package name(s) with their root, `$OUT`, the bare-tree version where it differs, and the previous PR's rungs for it if there were any — paths and names, not pasted entries.

Triage reads the changelog **once**, from installed to the top rung, tags each notable change with the version it lands in, writes `$OUT/triage/<package>.json`, and replies with a verdict per rung, `recommended`, `probe` and `urgent`.

Rules that override any verdict:

- **Major rungs are held**, whatever the verdict.
- **A dropped pin is re-pinned at its old value**, never left empty — an empty entry rolls the tree back.
- **A package with a high-severity, request-reachable advisory that the applied rung leaves open is `urgent`** and leads the report.
- **A ticked rung in the previous PR is approved** — it applies this cycle like an auto-apply rung.

**Done when:** every minor and major rung has a verdict.

## Step 10 — Apply cleared rungs

Per package, the rung to install:

- *Unattended:* the highest rung that is either patch class or minor with `auto-apply`, or a rung ticked in the previous PR — when that's above what Step 8 applied. Still write the gate sheet.
- *Interactive:* write the gate sheet to `$OUT/${STAMP}-gate-sheet.html`, starting from `references/ledger.html` (structure: `references/ledger-design.md`) and hand over the path. Then ask with `AskUserQuestion`, one question per package, its rungs as options (≤4: the unattended pick, the default rung, the lowest rung clearing every high/critical, and the top rung), each labelled with what it clears and its class. Confirm once more before skipping an urgent package or declining a rung whose pin already exists.
- *apply-ticked:* exactly `ticks.json` → `apply`. A rung below the applied one is installed as ticked too; the advisories it no longer clears move to **Carried** marked "backed off by you". A package in `conflicts` is left as it is.

Apply them as in Step 8: direct rows first, then only the nested rows still flagged. Then read the manifest diff yourself for anything you didn't order — the receipt's `stowaways_reverted` should already explain any.

**Done when:** every approved rung is installed at exactly its version and nothing unapproved moved.

## Step 11 — Fresh-fix guard

Collect every receipt row from Steps 5, 8 and 10: each rung is `applied`, `release_age_excluded` (note it in the report) or held with the receipt's `note` — a `release_age_blocked` row carries its publish date, an `install_failed` row its error code, never a bare "install failed".

**Done when:** every rung ordered is installed, excluded with a note, or held with the reason.

## Step 12 — After checks

In parallel: `dep-scanner` (heading `After`, mode `checks`) and `dep-verifier` (label `after`, the baseline result, and the list of moved packages with each triage `probe`). Every failure is classified **regression**, **pre-existing** or **environment**.

**Done when:** every baseline check has an after counterpart, and every moved package has a probe result or an unreachability grep.

## Step 13 — Revert regressions

For each regression: `dep-applier` op `revert` for the package the verifier names (target = its version on the base), then re-run Step 12. At most **3 rounds**. Each reverted package becomes a held rung carrying the failing check.

Still failing after round 3: revert everything this cycle moved and run Step 12 once more. Clean now → report every moved package as held with the evidence. Still failing → the failure is environmental; say so with that evidence.

**Done when:** zero regressions remain.

## Step 14 — After scan

`dep-scanner` with heading `After`, mode `scans` — run only now, so reverts are reflected and the counts never claim a fix that was rolled back.

**Done when:** `## After` holds the same scans as `## Before`.

## Step 15 — Report

Write, per `references/report.md`:

- `$OUT/applied.json` — `"<package>@<installed>"` (prefixed `<root>/` for a root other than `.`, e.g. `"client/next@15.2.0"`) → the version the tree holds now, or `null`, for every `ladders.json` entry with rungs (apply-ticked: the packages it touched).
- `$OUT/pr-body.md` — the PR description: verdict line first, and the placeholders `{{rows:review}}` / `{{rows:applied}}` where the rows go. Then fill them: `node "$SKILL_DIR/scripts/ticks.mjs" --fill "$OUT/pr-body.md" "$OUT/ladders.json" "$OUT/applied.json" "$OUT/triage" "$OUT/held.json"`. apply-ticked instead copies `$DEP_MAINTENANCE_PR_BODY` to `$OUT/pr-body.md`, runs `--settle "$OUT/pr-body.md" "$OUT/applied.json"`, then edits the prose around the rows.
- `$OUT/${STAMP}-ledger.html` — `cp references/ledger.html`, then write only its `<main>` per `references/ledger-design.md`. Pull each package's `shipped` and `reason` from its triage file with `jq`.
- The slide paste block, inside the PR body.

Then update the profile's **Known traps** with anything this cycle learned the hard way (a service the build needs, a probe parameter, a false alarm), one line each.

**Done when:** `pr-body.md` exists, its first line is a verdict, `node $SKILL_DIR/scripts/ticks.mjs $OUT/pr-body.md` parses every package's rows with no conflicts, and every count traces to `## Before` and the final `## After` in the raw file.

## Step 16 — Commit (interactive only)

Stage only the paths the cycle may edit (see Mode), commit as `chore(deps): maintenance ${STAMP}`, and hand over the PR body path. Pushing and opening the PR are the user's call.

**Done when:** one commit holds the cycle and the tree is clean.
