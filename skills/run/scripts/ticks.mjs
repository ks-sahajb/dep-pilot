#!/usr/bin/env node
// Reads the ticks back out of a maintenance PR body (format: skills/run/references/report.md → Rows).
//   node ticks.mjs <pr-body.md> > ticks.json
// Each row group starts with `<!-- dm {json} -->`; its checkbox lines are `- [x] <!-- pick pkg@version --> …`
// (v1.1 bodies: `- [x] **pkg** → version …`, still read). Parse markers, never the visible text.
// One tick that differs from `applied` is an order; no tick, or the applied one, changes nothing;
// two or more ticks are a conflict and that package is left alone.
//   node ticks.mjs --settle <pr-body.md> <applied.json>
// (apply-ticked) rewrites each group's marker and ticks in place to what the tree now holds.
//   node ticks.mjs --fill <pr-body.md> <ladders.json> <applied.json> <triage-dir> [held.json]
// writes the rows in place of `{{rows:review}}` and `{{rows:applied}}`, so no model types them.
// held.json: ladder-shaped entries with `hold: "0.x" | "prerelease"` for patch-pass rows held back (Step 5).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { cmp } from './ladder.mjs';

const sevRank = { critical: 4, high: 3, moderate: 2, medium: 2, low: 1 };
const bySev = (a, b) => (sevRank[b.severity] || 0) - (sevRank[a.severity] || 0);

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// "1 critical, 2 high" — only the levels worth a reader's attention.
const serious = list => ['critical', 'high'].map(s => [s, list.filter(c => c.severity === s).length]).filter(([, n]) => n).map(([s, n]) => `${n} ${s}`).join(', ');

// The applied.json key for a ladder entry or marker: `pkg@installed`, prefixed `<root>/` outside the repo root.
export const keyOf = e => `${e.root && e.root !== '.' ? `${e.root}/` : ''}${e.package}@${e.installed}`;

// Ticks edit the PR body, which triggers nothing; the comment is the one trigger.
export const APPLY_LINE = '**When you are done, comment `@claude apply ticked` on this PR.**';

// One group per ladder entry with a choice. `applied` is the version the tree holds now (or null);
// `verdicts` maps rung version → {verdict, why} from triage.
export function writeRows(entry, applied, verdicts = {}) {
  const { package: pkg, installed, rungs } = entry;
  const all = rungs.at(-1).clears.length + entry.carried.length;
  const parents = [...new Set(entry.chains.map(c => c.split('>')[0]))].filter(p => p !== pkg);
  const where = entry.direct || !parents.length ? 'used directly by this project' : `pulled in by ${parents.join(', ')}`;
  const risk = serious(rungs.at(-1).clears.concat(entry.carried.map(() => ({}))));
  const meta = { ...(entry.root && entry.root !== '.' && { root: entry.root }), package: pkg, installed, applied, kind: entry.direct ? 'direct' : 'nested', chains: entry.chains, direct: entry.direct };
  const folder = meta.root ? ` in \`${meta.root}/\`` : '';
  // A parent rung fixes this package by upgrading what pulls it in; its row sits in the parent's group.
  const copy = parents.length > 1 ? 'the copy under it' : 'it';
  const upgrade = (entry.parent_rungs || []).map(p => `upgrading ${p.parent} to \`${p.version}\` fixes ${copy} (its row)`).join(', ');
  const issues = entry.hold ? `no known issues · held: ${entry.hold === 'prerelease' ? 'prerelease, each build may change a lot' : '0.x, any release may break'}` : `${plural(all, 'known issue')}${risk ? ` (${risk})` : ''}`;
  const lines = [`<!-- dm ${JSON.stringify(meta)} -->`, `**${pkg}** \`${installed}\`${folder} — ${where} · ${issues}${upgrade ? ` · ${upgrade}` : ''}`];
  let warned = null; // a rung carries every change below it, so a warning holds for the rungs above it
  for (const r of rungs) {
    const v = verdicts[r.version], hi = serious(r.clears);
    const fixes = entry.hold ? 'routine update' : r.clears.length === all ? `fixes all ${all}` : `fixes ${r.clears.length} of ${all}`;
    const note = r.class === 'major' ? '⚠️ major version — may need code changes'
      : v?.verdict === 'needs-human' ? `⚠️ ${v.why || 'needs a person to check'}`
      : warned ? `⚠️ includes the \`${warned}\` change`
      : v?.verdict === 'auto-apply' ? '✅ checked, safe'
      : r.class === 'patch' && !entry.hold ? '✅ patch'
      : 'not checked';
    if (v?.verdict === 'needs-human' && !warned) warned = r.version;
    const nested = r.fixes_nested && `fixes ${r.fixes_nested.join(', ')} with no override`;
    const parts = [`${fixes}${hi ? ` (${hi})` : ''}`, nested, note, r.newest_patch && r.version !== applied && 'newest', r.version === applied && '**applied now**'].filter(Boolean);
    lines.push(`- [${r.version === applied ? 'x' : ' '}] <!-- pick ${pkg}@${r.version} --> \`${r.version}\` — ${parts.join(' · ')}`);
  }
  return lines.join('\n');
}

// Review: nothing applied, or a rung above the applied one (an allowed one would have been applied).
// Applied: the other ladders. The apply instruction follows the review rows whenever any rows exist.
export function fillRows(body, ladders, appliedOf, verdictsOf) {
  const review = [], done = [];
  for (const e of ladders) {
    if (!e.rungs.length) continue;
    const applied = appliedOf(e) ?? null, verdicts = verdictsOf(e);
    const held = applied === null || e.rungs.some(r => cmp(r.version, applied) > 0);
    if (held) review.push(writeRows(e, applied, verdicts));
    else if (e.ladder) done.push(writeRows(e, applied, verdicts));
  }
  const choose = review.length
    ? `Pick **one** version per package — lower changes less, higher fixes more.\n\n${review.join('\n\n')}\n\n${APPLY_LINE}`
    : done.length ? `Nothing needs a choice. To change an applied version, tick it under *Change an applied version*.\n\n${APPLY_LINE}` : 'Nothing needs a choice.';
  // Replacer functions: a `$&` or `$'` in a triage note is text, not a replacement pattern.
  return body.replace('{{rows:review}}', () => choose).replace('{{rows:applied}}', () => done.join('\n\n') || '_No alternatives._');
}

const PICK = /^\s*- \[([ xX])\] <!-- pick (.+)@([^@\s]+) -->/;
const OLD = /^\s*- \[([ xX])\] \*\*([^*\s]+)\*\* → (\S+)/;

export function readTicks(body) {
  const out = { apply: [], unchanged: [], conflicts: [] };
  let group = null;
  const flush = () => {
    if (!group) return;
    const { meta, ticked } = group;
    if (ticked.length > 1) out.conflicts.push({ package: meta.package, installed: meta.installed, ticked });
    else if (ticked.length === 1 && ticked[0] !== meta.applied) out.apply.push({ ...meta, from: meta.applied ?? meta.installed, to: ticked[0] });
    else out.unchanged.push(meta.package);
    group = null;
  };
  for (const line of body.split('\n')) {
    const m = /^\s*<!--\s*dm\s+(\{.*\})\s*-->\s*$/.exec(line);
    if (m) {
      flush();
      // A marker someone edited by hand: that group is left alone and the PR says so; the rest still apply.
      try { group = { meta: JSON.parse(m[1]), ticked: [] }; }
      catch { out.conflicts.push({ marker: m[1].slice(0, 80), reason: 'marker is not valid JSON' }); }
      continue;
    }
    const row = PICK.exec(line) || OLD.exec(line);
    if (row && group && row[2] === group.meta.package && row[1] !== ' ') group.ticked.push(row[3]);
  }
  flush();
  return out;
}

// apply-ticked: move each touched group's marker and tick to what the tree now holds.
export function settleRows(body, appliedOf) {
  let meta = null, to;
  return body.split('\n').map(line => {
    const m = /^(\s*)<!--\s*dm\s+(\{.*\})\s*-->\s*$/.exec(line);
    if (m) {
      try { meta = JSON.parse(m[2]); } catch { meta = null; return line; }
      to = appliedOf(meta);
      if (to === undefined) return line;
      return `${m[1]}<!-- dm ${JSON.stringify({ ...meta, applied: to })} -->`;
    }
    const row = PICK.exec(line);
    if (!row || !meta || row[2] !== meta.package || to === undefined) return line;
    const rest = line.slice(row[0].length).replace(/ · \*\*applied now\*\*$/, '');
    return row[3] === to ? `- [x] <!-- pick ${row[2]}@${row[3]} -->${rest} · **applied now**` : `- [ ] <!-- pick ${row[2]}@${row[3]} -->${rest}`;
  }).join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const read = f => readFileSync(f, 'utf8');
  if (process.argv[2] === '--settle') {
    const [body, applied] = process.argv.slice(3);
    const map = JSON.parse(read(applied));
    writeFileSync(body, settleRows(read(body), m => map[keyOf(m)]));
  } else if (process.argv[2] === '--fill') {
    const [body, ladders, applied, dir, held] = process.argv.slice(3);
    const appliedMap = JSON.parse(read(applied));
    const verdictsOf = e => {
      const f = join(dir, `${e.root && e.root !== '.' ? `${e.root}__` : ''}${e.package.replace('/', '__')}.json`);
      if (!existsSync(f)) return {};
      const t = [].concat(JSON.parse(read(f))).find(x => x.package === e.package && (x.root || '.') === e.root) || {};
      return Object.fromEntries((t.rungs || []).map(r => [r.version, r]));
    };
    const entries = JSON.parse(read(ladders)).concat(held && existsSync(held) ? JSON.parse(read(held)) : []);
    writeFileSync(body, fillRows(read(body), entries, e => appliedMap[keyOf(e)], verdictsOf));
  } else process.stdout.write(JSON.stringify(readTicks(read(process.argv[2])), null, 2) + '\n');
}
