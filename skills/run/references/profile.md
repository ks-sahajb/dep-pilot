# Profile

Each project commits `.github/dep-maintenance.md` — the repo knowledge the cycle can't safely guess. Step 1 drafts it when missing; Step 15 appends to **Known traps**. Keep it short: a field the cycle can derive in one command doesn't belong here.

## Template

```markdown
# Dependency maintenance profile

## Base branch
main

## Packages
<!-- only for separate package folders in one repo (not workspaces); omit for a single package at the root -->
- client
- server

## Checks
<!-- package.json script names, run in this order; baseline vs after compares each -->
- typecheck: pnpm typecheck
- lint: pnpm lint
- build: pnpm build

## Start
<!-- how to serve the built app, the port, and how to know it's up -->
- command: pnpm start
- port: 3000
- ready: GET / returns 200

## Services
<!-- anything the build or start needs, and how CI reaches it -->
- CMS API: env NEXT_PUBLIC_BASE_API_URL (CI: from DEP_MAINTENANCE_ENV secret)

## Docker
<!-- none, or: build context, run command, port, ready check -->
none

## Smoke pages
<!-- the narrowest set of pages that exercises the app's main paths; each with what proves it rendered -->
- / — hero heading and nav render
- /news — at least one article card

## Known traps
<!-- one line each, newest last; the cycle appends here -->
- next/image requests need q=40 (images.qualities is [25,40,100])
```

## Drafting

| Field | Source |
|---|---|
| Base branch | `git symbolic-ref refs/remotes/origin/HEAD` |
| Packages | folders holding a `package.json` + lockfile pair, when the root has no `package.json` |
| Checks | `package.json` scripts named like typecheck/tsc, lint, test, build — in that order |
| Start | `start` script; port from the framework default or the script's flags |
| Services | `.env.example` entries pointing at a host (`*_URL`, `*_HOST`, `localhost:` values) |
| Docker | `Dockerfile` at the root: its `EXPOSE`, `HEALTHCHECK`, and run command |
| Smoke pages | top-level routes (`app/*/page.*`, `pages/*`, a router file); pick ≤ 5 |

Mark every drafted value `(guessed)`; a human removes the marker when they confirm it.
