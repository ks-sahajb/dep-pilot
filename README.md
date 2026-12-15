# dep-pilot

A Claude Code plugin (`dep-pilot`) that runs a monthly dependency-security cycle on any npm, pnpm, yarn or bun repo and reports it as one pull request.

What a cycle does: scans the base branch, bumps patch releases, re-derives overrides, builds a **version ladder** for every vulnerable package (one rung per fix version, each saying which advisories it clears), offers an upgrade of the parent package wherever one fixes a nested package without an override, researches the risky rungs in parallel, applies the highest rung that's safe, proves the app still builds and serves against a baseline, reverts any regression, and writes a PR whose first line is the verdict. Major rungs are always held for a human. The full step list is in [`skills/run/SKILL.md`](skills/run/SKILL.md).

## Layout

| Path | What |
|---|---|
| `skills/run/SKILL.md` | The cycle (`/dep-pilot:run`) |
| `skills/setup/SKILL.md` | Setup in a new project (`/dep-pilot:setup`) |
| `skills/run/references/` | Package-manager differences, overrides, profile template, report format, verification, ledger design and its HTML shell (`ledger.html`) |
| `skills/run/scripts/` | Deterministic parts: `ladder.mjs` (findings → rungs), `ticks.mjs` (PR rows: write, settle, read ticks back), `guard.sh` (allowlist), `test.mjs` (self-checks) |
| `agents/` | `dep-scanner` and `dep-applier` (Haiku), `dep-verifier` (Sonnet), `dep-triage` (Sonnet; Opus for prod high/critical) |
| `.github/workflows/cycle.yml` | Reusable workflow — monthly run, and applying the versions picked in the PR |
| `.github/workflows/lint.yml` | actionlint, shellcheck and the script self-checks on every push |
| `examples/dep-pilot.yml` | The caller workflow a project copies |

## Add it to a project

**Fastest:** install the plugin once (see *Local use*), then run `/dep-pilot:setup` in the project. It checks that a clean checkout installs, builds and serves, writes the two files below, opens a setup PR, and lists only the secrets you still need. To move a project to a newer release, run it again.

By hand:

1. **Workflow.** Copy `examples/dep-pilot.yml` to the project's `.github/workflows/`. Keep `@v2.0.0` (or the newest tag) — never `@main`. The tag pins the workflow, the skill, the agents and the allowlist guard together: `cycle.yml` checks this repo out at its own commit.
2. **Claude auth — one of:**
   - `ANTHROPIC_API_KEY` — **for org and shared repos.** Billed per use from the org's Console account, no 5-hour window, and no dependency on one person's subscription.
   - `CLAUDE_CODE_OAUTH_TOKEN` — from `claude setup-token`, for personal repos. Runs share that person's subscription usage window and stop when the token expires (one year) or the plan changes.
3. **`DEP_PILOT_PR_TOKEN`** — a fine-grained personal access token of someone with write access, scoped to **this repo only**, with **Contents** and **Pull requests** read/write. The PR is opened as that person: `claude-code-action` blocks `npm`/`node` on PRs whose author lacks write access (bots included), which would leave `@claude apply ticked` unable to install. Only the publish job sees it, and that job runs no model. Also, the project's own CI runs on the PR, as it would for any human PR.
4. **`DEP_PILOT_ENV`** — optional dotenv lines the build and start need, e.g. a staging CMS URL. Single-line values only. **Non-secret values only**: the build runs in the model's shell, so the model can read them.
5. **Org settings** (org repos): if the org restricts actions, allow `ks-sahajb/dep-pilot`, `anthropics/claude-code-action` and the `actions/*` ones.
6. **Profile.** Commit `.github/dep-pilot.md` (template: `skills/run/references/profile.md`), or let the first run draft it and correct its `(guessed)` fields in the PR.
   - **Several package folders** (e.g. `client/` + `server/`, each with its own lockfile, no root `package.json`): list them under `## Packages`. One run covers every folder in one PR; rows say which folder a package is in. All folders must use the same package manager.
   - **App needs a local backend** (e.g. a CMS in `server/`): commit a script that starts it, runs a command, and stops it, and use it in the profile's Checks and Start — each Bash call in CI runs in its own process namespace, so a server started in one call is gone in the next.
7. **First run** from the Actions tab (`workflow_dispatch`), then check the PR.

Put the token expiry dates in a calendar: an expired PAT stops publishing, an expired OAuth token stops the run.

## Using the PR

- The PR opens with one line and one highlighted box saying whether anything needs you, then *What changed* and a before → after security table. Everything else is folded.
- **Your choice** lists each package that has more than one fixing version: one checkbox per version, saying how many issues it fixes and whether it was checked safe (✅) or needs a person (⚠️); the applied one is ticked. **Tick one version per package, then comment `@claude apply ticked`.** That comment re-runs the cycle on your picks, and the bot replies saying who asked. Only people with write access can tick.
- A package pulled in by another one can also be fixed by upgrading that parent: its row says *upgrading X to `v` fixes it (its row)*, and the parent's row says *fixes … with no override*. Prefer the parent upgrade; the override versions stay as the fallback.
- Picking a lower version backs off; what it leaves open moves to *Not fixed yet*. Two ticks on one package: that package is left alone and the PR says so. If an apply run fails, comment again to retry. Ticking alone starts nothing, so it leaves no runs in the Actions history.
- The ticks are read from hidden `<!-- pick … -->` markers, so the visible wording can change without breaking anything.
- Next month's run updates the same PR if it's still open: it re-runs from the base branch and carries ticked rungs as approvals.
- A run that can't finish opens a draft PR (or comments on the open one) whose first line starts with ⛔.
- Ledger, gate sheet, raw scan output and Claude's transcript (`claude-transcript.json`) are attached to the workflow run as artifacts. On a public repo anyone with read access can download them.

## Token use

Measured on the first AZUNA cycle (v1.0): $4.08, of which Opus triage was $2.86. Since then:

- Triage runs on Sonnet; Opus only for a prod package with a high or critical advisory. Dev-only packages sharing a parent share one agent.
- Agents write full results to files under `$OUT` (`findings-<heading>.json`, `triage/<package>.json`, the raw file) and reply with a summary, so the main thread's context — re-read every turn — holds only what it routes on.
- Agents read tool output through `jq`, `--jq`, `head` and single-file diffs instead of printing it whole, and triage never re-runs `npm audit`.
- PR rows come from `ticks.mjs --fill`/`--settle`, and the ledger's CSS from `ledger.html`, instead of being written out by the model.
- The scanner, applier and triage skip the project's `CLAUDE.md` (`omitClaudeMd`); the verifier keeps it.

`claude-transcript.json` in the run artifacts has `modelUsage` per model, to check a change against.

## Safety

- **Two jobs.** The model runs in `run` with a read-only token, and `git commit`, `git push` and `gh`'s write commands denied; triage may read release notes through `gh api`, which the read-only token keeps read-only. `publish` holds the write token and runs no model.
- **The Claude credential is visible to the model's shell.** Claude Code's credential scrub (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`) also turns on its Bash sandbox on Linux, which makes `package.json`, lockfiles and `node_modules/.bin` read-only to every command, so the cycle can't run with it. Triage reads untrusted changelogs, so a prompt injection there could print `CLAUDE_CODE_OAUTH_TOKEN`/`ANTHROPIC_API_KEY`. Limit the damage: for an org, use an `ANTHROPIC_API_KEY` from a dedicated workspace with a spend limit; for a personal token, revoke it if a run ever looks odd. The shell's `GITHUB_TOKEN` is read-only either way.
- **Allowlist guard** (`skills/run/scripts/guard.sh`), run in both jobs: every changed path must be a manifest, lockfile, overrides file, Node/package-manager pin, Dockerfile `FROM`/`ARG` line or the profile. Within those files it also rejects any `package.json` change outside the dependency maps, overrides and `packageManager` (so never `scripts`), package-manager config keys that run code or change the registry, and lockfile downloads from anywhere but the public npm registry. A repo that installs from a private registry fails that last check until its registry is added to the guard.
- **Pinned everything.** Actions by commit SHA, the plugin by the caller's tag, Trivy and actionlint by version and checksum, `npm-check-updates` and Playwright by version.
- **Limits.** `--max-turns` on the main thread (input `max_turns`, default 200), `maxTurns` on every agent, a job timeout (default 240 minutes), and a cap of 3 revert rounds.
- **Loops.** Comment-triggered runs skip closed PRs and the workflow's own comments.

## Releasing

Push to `main`, wait for `lint` to pass, then tag: `git tag v1.x.y && git push origin v1.x.y`. Projects move to it by editing the tag in their caller workflow — so a bad push never reaches a project by itself.

## Upgrading from v1 (`dep-maintenance`)

v2.0.0 renamed the plugin from `dep-maintenance` (repo `maintenance-skill`) to `dep-pilot`. Running `/dep-pilot:setup` in the project does steps 2–3 for you.

1. Merge or close the open PR on `deps/maintenance`, then delete that branch. v2 uses `dep-pilot/updates`.
2. `git mv .github/workflows/dep-maintenance.yml .github/workflows/dep-pilot.yml` and replace its contents with `examples/dep-pilot.yml`.
3. `git mv .github/dep-maintenance.md .github/dep-pilot.md`.
4. Set the secrets under their new names, then delete the old ones: `DEP_PILOT_PR_TOKEN` (was `DEP_MAINTENANCE_PR_TOKEN`) and, if you used it, `DEP_PILOT_ENV` (was `DEP_MAINTENANCE_ENV`). `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_API_KEY` keep their names.
5. Locally: `claude plugin uninstall dep-maintenance@maintenance-skill`, `claude plugin marketplace remove maintenance-skill`, then install as below.

## Local use

```bash
claude plugin marketplace add ks-sahajb/dep-pilot
claude plugin install dep-pilot@dep-pilot
claude plugin marketplace update dep-pilot   # after each release
```

Then `/dep-pilot:run` in a project: interactive, asks about each ladder, writes reports to `dep-pilot-reports/` and commits to a local `dep-pilot/updates-YYYY-MM` branch.
