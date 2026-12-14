# Package managers

Everything that differs between npm, pnpm, yarn and bun. Flags drift between majors — Step 1 runs each command's `--help` once; when this table and `--help` disagree, `--help` wins and the profile's Known traps gets a line.

## Detect

| Lockfile | Manager |
|---|---|
| `pnpm-lock.yaml` | pnpm |
| `package-lock.json`, `npm-shrinkwrap.json` | npm |
| `yarn.lock` + `.yarnrc.yml` (or `yarn --version` ≥ 2) | yarn berry |
| `yarn.lock` alone | yarn classic |
| `bun.lock`, `bun.lockb` | bun |

More than one lockfile: `packageManager` in `package.json` decides, and the stray lockfile is a Known trap. Install the declared version exactly — `npm i -g "<name>@<version>"` with the `+sha…` suffix stripped — rather than trusting whatever the machine has. Corepack isn't bundled with every Node major.

## Commands

| | npm | pnpm | yarn classic | yarn berry | bun |
|---|---|---|---|---|---|
| Frozen install | `npm ci` | `pnpm i --frozen-lockfile` | `yarn --frozen-lockfile` | `yarn --immutable` | `bun install --frozen-lockfile` |
| Install | `npm i` | `pnpm i` | `yarn` | `yarn` | `bun install` |
| Prod audit | `npm audit --omit=dev --json` | `pnpm audit --prod --json` | `yarn audit --groups dependencies --json` | `yarn npm audit --all --recursive --environment production --json` | `bun audit --json` |
| Dev audit | `npm audit --json` | `pnpm audit --dev --json` | `yarn audit --groups devDependencies --json` | `yarn npm audit --all --recursive --json` | — |
| Why | `npm explain <p>` | `pnpm why <p>` | `yarn why <p>` | `yarn why <p>` | `bun why <p>` |
| Workspaces flag for ncu | `--workspaces --root` | `--workspaces --root` | `--workspaces --root` | `--workspaces --root` | `--workspaces --root` |

Audit exit codes are non-zero whenever anything is found; parse the JSON and ignore the code. yarn classic prints NDJSON (one object per line). bun's audit has no prod-only switch — split prod from dev by checking each finding's chain against `devDependencies`.

## Overrides

| Manager | Where | Chain-scoped form |
|---|---|---|
| pnpm ≥ 11 | `pnpm-workspace.yaml` → `overrides:` (pnpm 11 no longer reads `package.json#pnpm`) | `"parent>pkg": "1.2.3"` |
| pnpm ≤ 10 | whichever it reads — it warns on stdout about the field it ignores | `"parent>pkg": "1.2.3"` |
| npm | `package.json` → `overrides` | nested: `{ "parent": { "pkg": "1.2.3" } }` |
| yarn (both) | `package.json` → `resolutions` | `"parent/pkg": "1.2.3"` |
| bun | `package.json` → `overrides` (or `resolutions`) | top-level only — the pin is global; say so in the ledger |

pnpm extras worth using:

- A pnpm **catalog** entry (`catalog:`) that already names the package: change the catalog, don't add a second pin.
- `"pkg@": "1.2.3"` (convergence) rewrites only edges whose declared range already allows that version — compatible consumers move, incompatible ones stay. Exact version only; can't combine with `parent>`.
- `"pkg": "-"` removes a package; an unused optional dependency removed is a fix in itself.

## Release-age gates

A security release younger than the gate installs an older version or fails to resolve:

| Manager | Setting | Single-version exclusion |
|---|---|---|
| pnpm | `minimumReleaseAge` (minutes; 1440 by default from pnpm 11) | `minimumReleaseAgeExclude: ["pkg@1.2.3"]` |
| yarn berry | `npmMinimalAgeGate` | `npmPreapprovedPackages` |
| bun | `install.minimumReleaseAge` in `bunfig.toml` | `install.minimumReleaseAgeExcludes` |

Exclude the one version, never lower the gate.

## Install failures (pnpm)

Classify, don't just report "install failed":

| Code | Meaning | Route |
|---|---|---|
| `ERR_PNPM_IGNORED_BUILDS` | a new or bumped package ships a build script `strictDepBuilds` blocks | held — a human approves the build script |
| `ERR_PNPM_TARBALL_INTEGRITY` | the bytes don't match the lockfile's hash | held — never `--update-checksums` unattended |
| patch failure | a `patchedDependencies` patch no longer applies to the new version | held — the patch needs a rewrite |
| lockfile version | the lockfile was written by a newer pnpm major | fix the `packageManager` pin first |

`trustPolicy: no-downgrade` refusing a bump means the new version has weaker publish provenance than earlier ones — hold it as a supply-chain signal.

## Lockfile parse guard

`pnpm-lock.yaml` can hold two YAML documents; a scanner that reads only the first sees no packages and reports zero vulnerabilities without failing. Trivy runs with `--list-all-pkgs`, and a lockfile result with zero packages is a scanner failure, not a clean bill.
