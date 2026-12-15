# Chain fixes

Mechanics for nested findings — a vulnerable package some other dependency pulls in.

## Where the block lives

Per manager, in `package-managers.md` → Overrides. Write to the file the installed version actually reads; a pin in an ignored field is a silent no-op.

## Parent rungs — upgrade before you pin

A pin forces a version the parent never declared; a newer parent that asks for the fix itself is the change its authors tested. `ladder.mjs` looks for one per nested finding: across each parent's current major, the newest patch on the lowest minor line whose dependency ranges move every chain through that parent onto a fixed version, or drop the package. It adds that version to the parent's ladder with `fixes_nested`, and marks the nested entry with `parent_rungs`.

A chain only counts as moved when the lockfile would move it. A package manager keeps an installed version whenever the new range still allows it, along with everything locked beneath it, so each link must settle on a version not yet installed until the vulnerable package itself is reached. A peer the project declares is the project's copy and never moves with the parent. A failed lookup, an alias or a git range is unknown, and unknown is never a fix — the pin stays the route.

The two routes can stack: a package pulled in through two parents may clear through one parent's rung and still need a pin under the other.

## Scope every pin to its chain

Write the manager's chain-scoped form (pnpm `"parent>package"`, npm nested object, yarn `"parent/package"`). The chain comes straight from the audit's paths (`.>next>postcss` → parent `next`, package `postcss`).

A bare `"package": "version"` rewrites the version for every consumer in the tree, including the ones that were resolving fine — keep it for the rare case where the fix genuinely applies universally, and say so when you do.

## Whack-a-mole

Three shapes, all of which look like the fix failed:

**One package, many parents.** Pinning `anymatch>picomatch` clears one path; the next audit surfaces `readdirp>picomatch`, then `micromatch>picomatch`, then `@parcel/watcher>picomatch`. Re-run the prod audit after every install and keep adding scoped pins until the package stops appearing. Budget several rounds — five parents for one package is ordinary.

**A framework ships its own copy.** `next` carries its own `sharp` and `postcss` beside the ones you declare directly, so bumping the direct dependency leaves the framework's pinned copy vulnerable. When a package you just bumped is still flagged, read the chain: `.>next>sharp` wants `"next>sharp"`, not another direct bump.

**A vendored lockfile.** A Trivy target inside `node_modules/.pnpm/<pkg>@<v>/node_modules/<pkg>/bun.lock` describes that package's internal pins, not your installed tree. No override touches it; only upgrading that parent does.

## Stale pins, and re-deriving

A pin freezes a version. The version it froze was fixed when it was written and is a **stale pin** the moment a new advisory lands on it — last cycle's `basic-ftp` fix becomes this cycle's `basic-ftp` finding, wearing the disguise of a pin that's already handled.

So each cycle re-derives the whole block instead of appending to it:

1. Snapshot the existing block verbatim, chains included.
2. Empty it. Remove every entry uniformly rather than guessing which ones are load-bearing — a pin held for a non-security reason surfaces as a Step 12 regression, and Step 13 restores it as load-bearing, with the evidence.
3. Install, then scan the bare tree.
4. What comes back gets a fresh pin at the current fixed version. What doesn't come back stays out: its parent ships a fixed version natively now, and the pin was holding the tree back for nothing. Report those as retired, with why.

A returning finding whose old pin sat **above** the bare-tree version needs care in both directions. Classify it against the pinned version, not the bare one, or it reaches the gate wearing an inflated bump class — a patch dressed as a minor, declined on a risk it never carried. And if its new target is declined, re-pin it at the old value rather than dropping it: an empty entry does not hold the tree where it was, it rolls back to the bare version and hands back a fix that already shipped.

Matching the scan against the snapshot also separates a finding that's carried over from a just-removed pin from one that's genuinely new this cycle — match on package name **and** chain, since the same package arriving through a different parent is a new finding wearing a familiar name.

## Verify the pin took

Run the manager's *why* command for what the tree resolved, then filter the prod audit JSON down to the chains still flagged for that package — those chains are exactly the next round's work list. pnpm:

```bash
pnpm audit --prod --json | jq -r '.advisories|to_entries[]|.value|select(.module_name=="<package>")|[.findings[].paths[]]|unique[]'
```
