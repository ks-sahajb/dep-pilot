# Ledger design

Contents: [Tokens](#tokens) · [Type](#type) · [Structure](#structure) · [Theming](#theming) · [Sections](#sections) · [The gate sheet](#the-gate-sheet)

The visual treatment for the cycle ledger (a local HTML file, not a published Artifact). The ledger is **read as outcomes, not as a story** — a
team scanning for what moved, what broke, and what's still open. So it gets a utilitarian-technical
treatment: real typographic hierarchy and a considered palette, no hero, no flourish.

## Tokens

Three roles, and a palette whose neutrals carry a hue bias toward the accent so they read as chosen
rather than inherited:

| Token | Job |
|---|---|
| `--paper` / `--raised` / `--sunk` | page ground, table/card surface, table header |
| `--ink` / `--ink-2` / `--ink-3` | headings, body, captions and labels |
| `--rule` / `--rule-soft` | table borders, inner row dividers |
| `--accent` | **cleared** — a finding closed, a check passing |
| `--amber` | **open or carried** — held by decision, still to do |
| `--red` | **high severity, or a failing check** |

Semantic colour is separate from decoration: accent/amber/red only ever encode state. A green-biased
neutral set with a deep teal accent suits a security ledger; pick the bias from the project's own
world rather than reusing that one.

## Type

Three faces, three jobs — load them from Google Fonts, and give every face a real fallback stack,
since the file is often opened offline from a downloaded artifact:

- **Display** — headings and the scoreboard numbers. Something with archival or industrial bearing.
- **Body** — running prose, kept near 68ch.
- **Mono** — every version, chain, CVE id and byte count, plus uppercase letter-spaced labels. Set
  `font-variant-numeric: tabular-nums` wherever digits sit in a column.

Versions and chains in mono is the load-bearing choice: `8.5.18 → 8.5.26` and
`next>postcss>nanoid` are the ledger's actual content, and proportional type makes them unscannable.

## Structure

**Scoreboard first.** A strip of tiles above everything, each showing a before→after pair: prod
audit, high/critical, Trivy, dev audit. The reader learns the outcome before any prose. Render an
unchanged count as `6 → 6` in amber rather than hiding it.

One tile breaks the before→after shape and carries the bump-class triad instead — `6 · 3 · 0`
labelled *patch · minor · major*. It tells the reader how much risk the cycle took before they read
a single row.

**Tables are the primary device**, not cards. Every table sits in its own `overflow-x: auto`
container so the page body never scrolls sideways. Encode severity as an inset left stripe on the
first cell plus a bordered pill — state readable at a glance, without colour being the only channel.

**Callouts carry the reasoning** — why a stale pin caused a finding, why a blocker dissolved, what
gap a probe closed. One per section at most.

Skip numbered markers. The cycle has ordered steps; the ledger reporting it does not, and numbering
outcomes invents a sequence the reader doesn't need.

## Theming

Three viewer states, so tokens get defined three times: complete light palette on bare `:root`, then
token-only redefinitions under `@media (prefers-color-scheme: dark)` guarded as
`:root:not([data-theme="light"])`, then again under `:root[data-theme="dark"]`. Style components
through tokens only — a colour whose sole definition sits inside a media or `[data-theme]` block
never applies in the unstamped default state. `body` sets an explicit token background.

## Sections

Order them so the answer comes before the audit trail:

1. **Changes by bump class** — the ledger's spine, and the one section worth getting right. One
   sub-table per class, in this order:

   | Sub-table | Holds |
   |---|---|
   | Major | Applied, declined, and majors that arrived transitively inside another upgrade |
   | Minor | Everything that passed the gate |
   | Patch | Everything that applied itself |
   | No version movement | A manifest corrected to match what was already installed |
   | No fix published | Nothing to classify — installed version, and that no fix exists |

   Columns: package · `installed → fixed` · where it lives (direct / override / transitive) · what
   shipped between the two versions · behaviour risk.

   **An empty class keeps its heading and says so.** "Major — none applied" tells the reader the
   cycle took no major risk; a dropped section leaves them guessing whether it was considered.

   The **between** column is where the work is. Run it per release, name the CVE or GHSA, and lead
   on deliberate semantics changes over severity — a URI parser that starts honouring backslashes,
   a source map that stops loading without `from`, a navigation helper that normalises colon URLs
   differently. Triage already gathered this for the minor and major rows; carry it across.
   The patch rows need fresh reading, and they are where an unannounced behaviour change hides.

   Where upstream publishes nothing for a range, **say so in the cell**. A silent gap reads as "no
   changes"; an undocumented range is precisely the reason that package got a probe.

2. **The override block** — the snapshot, what was re-derived, what was retired with why, and what
   proved load-bearing with the evidence.
3. **Still open** — each finding with its reason: no fix published, or fix declined.
4. **Health verification** — baseline vs after per check, then the probe table, then failures
   classified as regression / pre-existing / environment.
5. **What next month inherits.**
6. **Surfaced, but not dependency work.**

Footer points at `maintenance-reports/${STAMP}-raw-output.md` and states what the working tree
carries.

## The gate sheet

The same tokens and the same three type roles, and local in the same way — written to
`$OUT/${STAMP}-gate-sheet.html`, never published. What differs is when it is read:
*before* the cycle acts, not after. Three consequences:

- **No scoreboard.** Nothing has happened yet. The sheet opens on the count of rows awaiting a
  decision, split by bump class, and nothing else.
- **A recommendation column, and it carries the weight.** Every other column is evidence for it.
  Give the recommended answer a pill of its own — `apply` / `hold` / `decline` — in the same
  accent/amber/red that encodes state everywhere else, so the sheet's default reads at a glance
  and the reader is only looking for the rows they want to overturn.
- **One block per package, its ladder inside.** Each rung is a line with its version, class, what it
  clears and triage's verdict; the recommended rung carries the pill. A reader choosing a lower
  rung sees at once which advisories that leaves open.
- **Rows must survive being read out of order.** The reader jumps to whichever package they care
  about, so no row may lean on a sentence in the row above it. Repeat the chain, repeat the
  severity, and never write "same as above".

Sort by bump class descending, then severity — the rows that can break something come first, and
the reader meets the real decisions before the routine ones. Close with the recommended set
restated as a list, so accepting the default is one glance rather than a re-read of the table.
