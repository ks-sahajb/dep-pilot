#!/usr/bin/env node
// Reads the ticks back out of a maintenance PR body (format: skills/run/references/report.md → Rows).
//   node ticks.mjs <pr-body.md> > ticks.json
// Each row group starts with `<!-- dm {json} -->`; its checkbox lines are `- [x] **pkg** → version …`.
// One tick that differs from `applied` is an order; no tick, or the applied one, changes nothing;
// two or more ticks are a conflict and that package is left alone.
//   node ticks.mjs --settle <pr-body.md> <applied.json>
// (apply-ticked) rewrites each group's marker and ticks in place to what the tree now holds.
//   node ticks.mjs --fill <pr-body.md> <ladders.json> <applied.json> <triage-dir>
// writes the rows in place of `{{rows:review}}` and `{{rows:applied}}`, so no model types them.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { cmp } from './ladder.mjs';

const sevRank = { critical: 4, high: 3, moderate: 2, medium: 2, low: 1 };
const bySev = (a, b) => (sevRank[b.severity] || 0) - (sevRank[a.severity] || 0);

// One group per ladder entry with a choice. `applied` is the version the tree holds now (or null);
// `verdicts` maps rung version → {verdict, why} from triage.
export function writeRows(entry, applied, verdicts = {}) {
  const { package: pkg, installed, rungs } = entry;
  const all = rungs.at(-1).clears.length + entry.carried.length;
  const high = new Set(rungs.flatMap(r => r.clears).filter(c => sevRank[c.severity] >= 3).map(c => c.id)).size;
  const via = entry.direct ? 'direct' : `via ${[...new Set(entry.chains.map(c => c.split('>')[0]))].join(', ')}`;
  const meta = { package: pkg, installed, applied, kind: entry.direct ? 'direct' : 'nested', chains: entry.chains, direct: entry.direct };
  const lines = [`<!-- dm ${JSON.stringify(meta)} -->`, `**${pkg}** ${installed} (${via}) — ${all} advisories${high ? `, ${high} high/critical` : ''}`];
  for (const r of rungs) {
    const ids = [...r.clears].sort(bySev).map(c => `${c.severity} ${c.id}`).join(', ');
    const v = verdicts[r.version];
    const verdict = r.class === 'major' ? 'held (major)' : v ? `triage: ${v.verdict}${v.why ? ` — ${v.why}` : ''}` : r.class === 'patch' ? 'patch' : 'triage: none';
    const tags = [r.class, `clears ${r.clears.length}/${all} (${ids})`, r.newest_patch && 'newest patch', verdict, r.version === applied && 'applied'].filter(Boolean);
    lines.push(`- [${r.version === applied ? 'x' : ' '}] **${pkg}** → ${r.version} — ${tags.join(' · ')}`);
  }
  return lines.join('\n');
}

// Review: nothing applied, or a rung above the applied one that triage or the class held. Applied: the rest of the ladders.
export function fillRows(body, ladders, appliedOf, verdictsOf) {
  const review = [], done = [];
  for (const e of ladders) {
    if (!e.rungs.length) continue;
    const applied = appliedOf(e) ?? null, verdicts = verdictsOf(e);
    // Any rung above the applied one was held: an allowed one would have been applied.
    const held = applied === null || e.rungs.some(r => cmp(r.version, applied) > 0);
    if (held) review.push(writeRows(e, applied, verdicts));
    else if (e.ladder) done.push(writeRows(e, applied, verdicts));
  }
  return body.replace('{{rows:review}}', review.join('\n\n') || '_Nothing held._').replace('{{rows:applied}}', done.join('\n\n'));
}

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
    if (m) { flush(); group = { meta: JSON.parse(m[1]), ticked: [] }; continue; }
    const row = /^\s*- \[([ xX])\] \*\*([^*\s]+)\*\* → (\S+)/.exec(line);
    if (row && group && row[2] === group.meta.package && row[1] !== ' ') group.ticked.push(row[3]);
  }
  flush();
  return out;
}

export function settleRows(body, appliedOf) {
  let meta = null, to;
  return body.split('\n').map(line => {
    const m = /^(\s*)<!--\s*dm\s+(\{.*\})\s*-->\s*$/.exec(line);
    if (m) {
      meta = JSON.parse(m[2]); to = appliedOf(meta);
      if (to === undefined) return line;
      return `${m[1]}<!-- dm ${JSON.stringify({ ...meta, applied: to })} -->`;
    }
    const row = /^(\s*- )\[[ xX]\]( \*\*([^*\s]+)\*\* → (\S+).*?)( · applied)?$/.exec(line);
    if (!row || !meta || row[3] !== meta.package || to === undefined) return line;
    return row[4] === to ? `${row[1]}[x]${row[2]} · applied` : `${row[1]}[ ]${row[2]}`;
  }).join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const read = f => readFileSync(f, 'utf8');
  if (process.argv[2] === '--settle') {
    const [body, applied] = process.argv.slice(3);
    const map = JSON.parse(read(applied));
    writeFileSync(body, settleRows(read(body), m => map[`${m.package}@${m.installed}`]));
  } else if (process.argv[2] === '--fill') {
    const [body, ladders, applied, dir] = process.argv.slice(3);
    const appliedMap = JSON.parse(read(applied));
    const verdictsOf = e => {
      const f = join(dir, `${e.package.replace('/', '__')}.json`);
      if (!existsSync(f)) return {};
      const t = [].concat(JSON.parse(read(f))).find(x => x.package === e.package) || {};
      return Object.fromEntries((t.rungs || []).map(r => [r.version, r]));
    };
    writeFileSync(body, fillRows(read(body), JSON.parse(read(ladders)), e => appliedMap[`${e.package}@${e.installed}`], verdictsOf));
  } else process.stdout.write(JSON.stringify(readTicks(read(process.argv[2])), null, 2) + '\n');
}
