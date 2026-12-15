# Ledger design

Contents: [Structure](#structure) · [Sections](#sections) · [The gate sheet](#the-gate-sheet)

The ledger and the gate sheet are local HTML files, read as outcomes, not as a story. **Start each
from `references/ledger.html`**: `cp` it, set the title, and write only what goes inside `<main>`.
Its `<head>` already holds the palette (accent = cleared, amber = open or carried, red = high
severity or failing), the type, the light/dark theming and the classes listed in its top comment —
leave it as it is. Put every version, chain and advisory id in `.mono`.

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
