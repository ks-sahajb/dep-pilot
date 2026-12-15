---
name: setup
description: Sets up the monthly dep-pilot workflow in the current repo — surveys the project, checks that a clean CI checkout installs, builds and serves, writes the caller workflow and the profile, and opens one setup PR, leaving only the secrets to the user. Use when someone wants dependency maintenance added to a project, or wants an existing setup moved to this plugin version.
argument-hint: "[base branch]"
---

# Set up dep-pilot

Runs in the root of the project to set up. `SKILL_DIR` is this skill's base directory; the plugin root is `$SKILL_DIR/../..`. The goal is one PR that works on its first scheduled run, and a short list of secrets for the user. Nothing outside the project changes, and nothing is pushed to the base branch.

## Rules

- **Verify; don't assume.** Every value written into the profile was seen working on a clean checkout, or is marked `(guessed)`.
- **The user only does tokens.** Fix what a setup PR can fix (lockfile out of sync, a missing `.gitignore`, the Node version). Anything else — failing lint or build, open PRs, an app that needs a backend — goes to the user as one question with a recommended answer, before writing files.
- **Leave the machine as you found it.**
  - Work in a git worktree under the scratchpad (or `$TMPDIR`), never in the user's checkout.
  - Before starting a server, check the port is free; a server left on it by someone else answers your smoke tests with its own pages.
  - Start servers with `setsid … & pid=$!` and stop them with `kill -- -$pid`, so their child processes stop too. Never use `pkill`/`killall` by name.
  - Don't name a shell variable `path`: in zsh it is `PATH`.

## 1. Version and existing setup

- `VERSION=v$(jq -r .version "$SKILL_DIR/../../.claude-plugin/plugin.json")`. Check that the tag exists: `git ls-remote --tags https://github.com/ks-sahajb/dep-pilot "$VERSION"`. If it doesn't, stop; the plugin is newer than its last release.
- `REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)`, and the base branch is `$ARGUMENTS` or `gh repo view --json defaultBranchRef -q .defaultBranchRef.name`.
- Is `.github/workflows/dep-maintenance.yml` (the v1 name) on the base branch? The job is the v1 → v2 rename in README → *Upgrading from v1*: in one PR, rename the workflow and profile files, replace the workflow with the example at `$VERSION`, and end the hand-off with the secrets to set under their new names. Skip Steps 2–4.
- Is `.github/workflows/dep-pilot.yml` already on the base branch?
  - **With an older `cycle.yml@vX`:** the job is a pin bump. Change every `@vX` to `$VERSION`, open the PR (Step 5), and skip Steps 2–4.
  - **With `$VERSION` already:** say so and stop.

## 2. Survey (read-only, base branch)

Find out what CI will meet. Collect:

| What | How |
|---|---|
| Package manager | the lockfile (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock[b]`). A 0-byte lockfile is a stub; ignore it and note it as a Known trap |
| Package folders | no root `package.json`, but `*/package.json` with their own lockfiles → `## Packages`. They must share one manager |
| Node | CI uses the root `.nvmrc`/`.node-version`, else `lts/*`. Compare it with `engines.node`, `Dockerfile` `FROM node:` and `.github/workflows/*` `node-version`. If they disagree, or `lts/*` breaks `engines`, the setup PR adds `.nvmrc` |
| Checks | scripts named like typecheck/tsc, lint, test, build. Next.js typecheck needs `next-env.d.ts`, so put it after build when that file is gitignored |
| Start | the `start` script, its port, and a ready check |
| Pages | `app/**/page.*`, `pages/**`, router files; list every top-level route, with what proves it rendered |
| Services | `.env.example`, `process.env.*`/`import.meta.env.*` reads, Supabase, Prisma or other DB URLs, CMS fetches during build, `docker-compose.yml` |
| Ignore | `git -c core.excludesfile=/dev/null status --short` after a build: anything listed besides your files would land in the dep-pilot PR, so the setup PR fixes `.gitignore`. A personal global gitignore hides this locally |
| Audit | the manager's audit, counted by severity, for the PR body |

## 3. Baseline on a clean checkout

In the worktree, with the Node version CI will use (`nvm`/`fnm` if installed), run what CI runs:

1. The frozen install (`npm ci`, `pnpm i --frozen-lockfile`, `yarn --immutable`/`--frozen-lockfile`, `bun install --frozen-lockfile`).
2. Every check, in order.
3. Start the app, wait for ready, and request every page.

Sort each failure:

| Failure | What to do |
|---|---|
| Frozen install: lockfile out of sync | Run the plain install, confirm the frozen install then passes, and commit the lockfile alone in the setup PR (`fix(deps): sync lockfile`) |
| Build output shows as untracked | Add the framework's standard `.gitignore` entries |
| Lint, typecheck or build errors in source | Ask. Recommend a separate fix PR before setup: the cycle's baseline must pass, or every run stops at Step 4 |
| Build or pages need a backend that isn't running | Ask, recommending the first option that fits. **(a)** A reachable staging URL, passed as non-secret dotenv lines in `DEP_PILOT_ENV`. **(b)** A backend in this repo, such as a CMS in `server/`: commit `.github/with-<name>.sh`, which starts it, runs one command, and stops it with the process-group kill above, then use it in Checks and Start. Its data comes from a committed export, which the user creates. **(c)** Mark the affected pages as `skip` in the profile with the reason |
| Open PRs that conflict with each other | Mention them only. Merging is the user's call |

## 4. Files

- `.github/workflows/dep-pilot.yml`: copy `$SKILL_DIR/../../examples/dep-pilot.yml` as is, with every `@v…` set to `$VERSION`.
- `.github/dep-pilot.md`: fill the template in `$SKILL_DIR/../run/references/profile.md`.
  - Use the verified values, and `(guessed)` only where Step 3 couldn't check.
  - Leave out `## Packages` for a single root package.
  - Known traps get what you learned in Steps 2–3, one line each.
- `.nvmrc`, `.gitignore` and the lockfile sync only when Steps 2–3 call for them, each in its own commit.

## 5. PR

On the branch `chore/dep-pilot-setup` (or `chore/dep-pilot-$VERSION` for a pin bump), commit, push, and run `gh pr create --base <base>`. The PR body covers:

- what each file does;
- the baseline results (install, each check, pages that returned 200, the Node version);
- the audit counts;
- anything the user must still do.

Never merge it yourself.

## 6. Hand-off

Run `gh secret list -R $REPO` and end with only the steps that are still missing, as commands:

1. **Claude auth**, one of these:
   - personal repo: `claude setup-token`, then `gh secret set CLAUDE_CODE_OAUTH_TOKEN -R $REPO`
   - org repo: `gh secret set ANTHROPIC_API_KEY -R $REPO`, with a key from a workspace that has a spend limit
2. **PR token:** a fine-grained token from https://github.com/settings/personal-access-tokens/new, for **this repo only**, with **Contents** and **Pull requests** read/write. Then `gh secret set DEP_PILOT_PR_TOKEN -R $REPO`.
3. **Only if Step 3 chose option (a):** `gh secret set DEP_PILOT_ENV -R $REPO < env.txt`. Non-secret values only.
4. **Org repos that restrict actions:** allow `ks-sahajb/dep-pilot`, `anthropics/claude-code-action` and `actions/*`.
5. Merge the setup PR, then run the first cycle: `gh workflow run dep-pilot.yml -R $REPO`.

Add one more line: put the expiry dates of both tokens in a calendar.
