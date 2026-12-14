# maintenance-skill

A Claude Code plugin (`dep-maintenance`) that runs a monthly dependency-security cycle on any npm, pnpm, yarn or bun repo and reports it as one pull request.

What a cycle does: scans the base branch, bumps patch releases, re-derives overrides, researches every minor/major fix in parallel, applies what's safe, proves the app still builds and serves against a baseline, reverts any regression, and writes a PR whose first line is the verdict. Majors are always held for a human. The full step list is in [`skills/run/SKILL.md`](skills/run/SKILL.md).

## Layout

| Path | What |
|---|---|
| `skills/run/` | The cycle (`/dep-maintenance:run`) and its references |
| `agents/` | Subagents: `dep-scanner` and `dep-applier` (Haiku), `dep-verifier` (Sonnet), `dep-triage` (Opus) |
| `.github/workflows/cycle.yml` | Reusable workflow — monthly run and `@claude apply ticked` |
| `examples/dep-maintenance.yml` | The caller workflow a project copies |

## Add it to a project

1. Copy `examples/dep-maintenance.yml` to the project's `.github/workflows/`.
2. Add repo secrets:
   - `CLAUDE_CODE_OAUTH_TOKEN` — from `claude setup-token` (valid one year; every cron stops when it expires).
   - `DEP_MAINTENANCE_ENV` — optional; dotenv lines the build and start need, e.g. a staging CMS URL. Single-line values only.
3. Settings → Actions → General → enable **Allow GitHub Actions to create and approve pull requests**. If the org restricts which actions may run, allow `ks-sahajb/maintenance-skill`, `anthropics/claude-code-action` and the `actions/*` ones.
4. Run it once from the Actions tab. The first run drafts `.github/dep-maintenance.md` (the project profile) and ships it in the PR — correct the `(guessed)` fields there.

## Using the PR

- **Needs your review** rows are checkboxes. Tick the ones to apply and comment `@claude apply ticked`.
- Next month's run updates the same PR if it's still open: it re-runs from the base branch and carries ticked rows as approvals.
- A run that can't finish opens a draft PR (or comments on the open one) whose first line starts with ⛔.
- Ledger, gate sheet, raw scan output and Claude's transcript (`claude-transcript.json`) are attached to the workflow run as artifacts. On a public repo anyone with read access can download them.

PRs opened with the workflow's `GITHUB_TOKEN` don't trigger other workflows; the cycle runs the checks itself and reports them in the PR.

## Safety

The model runs with a read-only token. A second job, with no model, re-checks that every changed path is a manifest, lockfile, overrides file, Node/package-manager pin, Dockerfile `FROM`/`ARG` line or the profile, then commits and pushes. Anything else fails the run.

## Local use

```bash
claude plugin marketplace add ~/code/testing/maintenance-skill
claude plugin install dep-maintenance@maintenance-skill
```

Then `/dep-maintenance:run` in a project: interactive, asks about held rows, writes reports to `maintenance-reports/` and commits to a local `deps/maintenance-YYYY-MM` branch.
