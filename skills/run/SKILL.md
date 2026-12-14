---
name: run
description: Monthly dependency-security cycle for any npm, pnpm, yarn or bun repo — scan, bump by bump class, triage risky bumps, verify against a baseline, report as one PR.
argument-hint: "[unattended | apply-ticked]"
disable-model-invocation: true
---

# Dependency maintenance cycle

Runs in the project root it's invoked from.

One idea drives every decision: the **bump class** of a finding — the distance from the installed version to the lowest fixed version on its own major line. Patch class applies itself. Minor class applies when triage clears it. Major class is always **held** for a human. A finding still open at the end because its fix was too risky is a success, provided it's recorded and **carried**.

The second idea is the **baseline**: what already passes before the cycle touches anything. A check that fails identically at baseline and after is **pre-existing**; one that flips from pass to fail is a **regression** this cycle caused. A regression is never shipped.

## Mode

From `$ARGUMENTS`:

| Mode | Who's there | Runs | Writes to |
|---|---|---|---|
| *(empty)* — **interactive** | you, at the terminal | Steps 1–16 | `maintenance-reports/`, a local branch and commit |
| `unattended` | nobody (scheduled CI) | Steps 1, 3–15 | `$DEP_MAINTENANCE_OUT` |
| `apply-ticked` | nobody (an `@claude apply ticked` comment) | Steps 1, 4, 10–15 on the ticked rows; Before counts come from the previous PR body | `$DEP_MAINTENANCE_OUT` |

Unattended and apply-ticked never call `AskUserQuestion` and never stop to ask: every place marked *Unattended* says what to do instead. They run headless, so ending your turn ends the run: wait for every subagent and command to return before moving on, and finish only after Step 15 has written `pr-body.md`. They also never commit, push or touch git branches — the workflow already put you on the right tree, and a later job commits what you leave in the working tree after checking every path against an allowlist.

In every mode the cycle edits only manifests, lockfiles, the overrides block, toolchain pins (`packageManager`, `.nvmrc`, a Dockerfile's Node base image) and the profile. A fix that needs a source edit is a held row.

`OUT` = `$DEP_MAINTENANCE_OUT` if set, else `maintenance-reports/`. `STAMP=$(date +%Y-%m)`. Every raw scan and check lands in `$OUT/${STAMP}-raw-output.md`, appended section by section by the agents.

## Who does what

Noisy work runs in subagents so its output never floods this context:

| Agent | Job | Steps |
|---|---|---|
| `dep-maintenance:dep-scanner` | Run audits + Trivy or the profile's checks, append verbatim to the raw file, return counts + finding rows | 3, 4, 7, 12, 14 |
| `dep-maintenance:dep-triage` | Research ONE minor/major finding, return a verdict JSON | 9 — one per finding, all in one message |
| `dep-maintenance:dep-verifier` | Build, start, smoke-test the app (and its Docker image), run per-package probes | 4, 12 |
| `dep-maintenance:dep-applier` | Carry out one change order — edit, install, audit → scoped-pin loop, lockfile check, release-age exclusion — and return a receipt | 5, 6, 7, 8, 10, 11, 13 |

Each agent's model matches its job: the scanner and applier run commands and follow orders (Haiku), the verifier judges screenshots and failures (Sonnet), triage does the online research and the risk call (Sonnet, escalated to Opus per Step 9). Launch the others by name without a `model` override.

You are the **dispatcher**: you decide which package moves to which version and read the receipts; the applier does the edits and installs. Applier orders run one at a time and never alongside a scanner or verifier — they share the tree. Read an applier receipt's `status` per row, not its prose: anything other than `applied`, `caret_trap` or `release_age_excluded` becomes a held row with its `note`.

## Step 1 — Read the project

1. **Profile.** Read `.github/dep-maintenance.md`. Missing → draft it from `references/profile.md` by reading `package.json` scripts, the Dockerfile, `.nvmrc`, CI files and `.env.example`; mark every guessed field `(guessed)`. Interactive: show it and ask for corrections. *Unattended:* keep the draft — it ships in the PR for review.
2. **Package manager.** Detect it and its version per `references/package-managers.md`, install exactly the version `packageManager` declares, and run each audit command's `--help` once so the flags you use exist in this version.
3. **Node.** The running Node must satisfy `engines.node` and `.nvmrc`. Interactive: name the version to switch to and stop. *Unattended:* ⛔ verdict (Step 15) and stop.
4. **Previous PR.** If `$DEP_MAINTENANCE_PR_BODY` points at a file, it's the open maintenance PR's body. Its ticked rows are approvals still owed; its unticked held rows are context for triage. apply-ticked mode works from exactly this file.

**Done when:** profile, package manager, version and Node are known, and any previous PR body is parsed into ticked and unticked rows.

## Step 2 — Branch (interactive only)

`git fetch origin`, then from the profile's base branch create `deps/maintenance-${STAMP}`. A dirty tree or unpushed commits on the base: ask how to proceed.

**Done when:** you're on a fresh branch from an up-to-date base with a clean tree.

## Step 3 — Before scan

`dep-scanner` with heading `Before`, mode `scans`, on the tree exactly as the base ships it — before any install changes it. These are the cycle's counts: a patch release that is itself a security fix gets counted as closed only because this scan saw it open.

**Done when:** `## Before` holds the prod audit, the dev audit and Trivy (lockfile, plus image if the repo has a Dockerfile), and the scanner confirmed Trivy parsed more than zero packages.

## Step 4 — Baseline

Frozen install (`references/package-managers.md`), then in parallel: `dep-scanner` (heading `Baseline`, mode `checks`) and `dep-verifier` (label `baseline`).

**Done when:** both returned and every baseline failure is recorded as pre-existing — not fixed.

## Step 5 — Patch pass

`npm-check-updates` moves patch and only patch, written as exact versions so the install can't walk a caret range into a minor:

`dep-applier` op `patch-dry-run` returns the rows.

Two kinds of row look like patches and aren't: a **0.x** package (its author may break on any bump) and a **prerelease** string (a newer beta hash is months of churn). Interactive: ask. *Unattended:* hold both back with `--reject` and list them as held rows.

Then `dep-applier` op `patch-apply` with the held rows as `reject`; it pins any caret-trap row to its exact target.

**Done when:** every 0.x and prerelease row has an answer, and the applied set is a from → to table whose every "to" matches the lockfile.

## Step 6 — Toolchain refresh

- `packageManager` → latest patch of its current major, with its `+sha512.<hex>` hash from the registry's `dist.integrity`.
- `.nvmrc` / `.node-version` and every Dockerfile `FROM node:` → latest patch of their current major line, kept in sync with each other.
- GitHub Actions `uses:` not pinned to a commit SHA → list them in the report as **suggested** pins with the SHA (`git ls-remote`); don't edit workflow files — the CI token can't push them.

All three are one `dep-applier` op `toolchain`; it installs after, so a Node or package-manager patch that breaks the tree shows up as a regression in Step 12.

**Done when:** each pin is at its latest patch or recorded as already current.

## Step 7 — Scan and classify

Re-derive the overrides block (`references/chain-fixes.md`): `dep-applier` op `empty-overrides` (keep its snapshot), then `dep-scanner` with heading `Bare`, mode `scans`.

Per advisory record: installed version, every fixed version the scanners name, the **target** (lowest fixed version on the installed major line), the **chain**, direct versus nested, and the bump class:

- **Patch** → Step 8.
- **Minor or major** → Step 9.
- **No fix published** (`<0.0.0`, Trivy status `affected`) → carried.

Classify a returning finding against its old pinned version, not the bare one — see `references/chain-fixes.md`.

**Done when:** every advisory carries installed, target, chain, bump class and a route.

## Step 8 — Apply patch fixes

One `dep-applier` op `apply` with every patch-class row (`kind` direct or nested, with its chains). It loops install → audit → chain-scoped pin until each package stops appearing.

A pin from the snapshot that no finding brought back stays out: it's **retired**, with why.

**Done when:** each patch-class package is gone from the prod audit, every new pin is chain-scoped (or flagged where the package manager can't scope), and every retired pin has a reason.

## Step 9 — Triage

Launch one `dep-triage` per minor/major finding, **all in a single message**. Pass `model: "opus"` only for a row that is prod-tree **and** high or critical — the risk call a reviewer will act on. Every other row (dev-only, moderate, low) runs on the agent's default. Group dev-only rows that share a parent (eslint's tree, a test runner's tree) into one triage agent. Give each: package, installed, target, class, severity, advisory ids, chains, the bare-tree version where it differs, and the previous PR's row for it if there was one. Each returns `auto-apply`, `needs-human` or `carry`, with `shipped`, `risk`, `reachability`, `blast_radius`, `codemod`, `reason` and a `probe`.

Rules that override any verdict:

- **Major class is held**, whatever the verdict.
- **A dropped pin is re-pinned at its old value**, never left empty — an empty entry rolls the tree back.
- **A high-severity, request-reachable row that is held is `urgent`** and leads the report.
- **A ticked row in the previous PR is approved** — it applies this cycle like an auto-apply row.

**Done when:** every minor and major row has a verdict and a route.

## Step 10 — Apply cleared minors

Interactive: write the gate sheet to `$OUT/${STAMP}-gate-sheet.html` (design: `references/ledger-design.md`), hand over the path, then ask with `AskUserQuestion` checkboxes (`multiSelect`, ≤4 questions × 4 options per call). Confirm once more before skipping an urgent row or declining a row whose pin already exists.

*Unattended:* apply the auto-apply and previously-ticked rows; everything else is held. Still write the gate sheet.

*apply-ticked:* apply exactly the rows ticked in `$DEP_MAINTENANCE_PR_BODY` — re-read each row's target from the body, nothing else moves.

Apply them with one `dep-applier` op `apply`. Then read the manifest diff yourself for anything you didn't order — the receipt's `stowaways_reverted` should already explain any.

A row's target is the lowest fixed version; order it at the **latest patch of that target's minor line** (`npm view <pkg> versions`), as Step 5 would on the old line. Note the bump in the row when they differ.

**Done when:** every approved row is installed at its target's latest patch and nothing unapproved moved.

## Step 11 — Fresh-fix guard

Collect every receipt row from Steps 5, 8 and 10: each target is `applied`, `release_age_excluded` (note it in the report) or held with the receipt's `note` — a `release_age_blocked` row carries its publish date, an `install_failed` row its error code, never a bare "install failed".

**Done when:** every target is installed at its target, excluded with a note, or held with the reason.

## Step 12 — After checks

In parallel: `dep-scanner` (heading `After`, mode `checks`) and `dep-verifier` (label `after`, plus the list of moved packages with each triage `probe`). Every failure is classified **regression**, **pre-existing** or **environment**.

**Done when:** every baseline check has an after counterpart, and every moved package has a probe result or an unreachability grep.

## Step 13 — Revert regressions

For each regression: `dep-applier` op `revert` for the package the verifier names (target = its version on the base), then re-run Step 12. Repeat until zero regressions. Each reverted package becomes a held row carrying the failing check. If reverting everything this cycle moved doesn't clear it, the regression is environmental — say so with evidence.

**Done when:** zero regressions remain.

## Step 14 — After scan

`dep-scanner` with heading `After`, mode `scans` — run only now, so reverts are reflected and the counts never claim a fix that was rolled back.

**Done when:** `## After` holds the same scans as `## Before`.

## Step 15 — Report

Write, per `references/report.md`:

- `$OUT/pr-body.md` — the PR description, first line a **verdict line**. Unattended stops at any step with a ⛔ verdict naming that step, still writing whatever sections it has.
- `$OUT/${STAMP}-ledger.html` — design per `references/ledger-design.md`.
- The slide paste block, inside the PR body.

Then update the profile's **Known traps** with anything this cycle learned the hard way (a service the build needs, a probe parameter, a false alarm), one line each.

**Done when:** `pr-body.md` exists, its first line is a verdict, and every count in it traces to `## Before` and the final `## After` in the raw file.

## Step 16 — Commit (interactive only)

Stage only the paths the cycle may edit (see Mode), commit as `chore(deps): maintenance ${STAMP}`, and hand over the PR body path. Pushing and opening the PR are the user's call.

**Done when:** one commit holds the cycle and the tree is clean.
