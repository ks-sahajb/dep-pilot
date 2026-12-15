#!/usr/bin/env node
// Reads the ticks back out of a maintenance PR body (format: skills/run/references/report.md → Rows).
//   node ticks.mjs <pr-body.md> > ticks.json
// Each row group starts with `<!-- dm {json} -->`; its checkbox lines are `- [x] **pkg** → version …`.
// One tick that differs from `applied` is an order; no tick, or the applied one, changes nothing;
// two or more ticks are a conflict and that package is left alone.
import { readFileSync } from 'node:fs';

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

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(JSON.stringify(readTicks(readFileSync(process.argv[2], 'utf8')), null, 2) + '\n');
}
