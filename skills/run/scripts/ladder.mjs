#!/usr/bin/env node
// Builds the version ladder for every vulnerable package from dep-scanner's findings.
//   node ladder.mjs <findings.json> > ladders.json
// findings.json: the scanner's "findings" array (or its whole return object).
// Versions come from `npm view <pkg> versions --json` (the public registry, whatever the package manager).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const parse = v => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(String(v).trim());
  return m && { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || '' };
};
export const cmp = (a, b) => {
  const x = parse(a), y = parse(b);
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
};

// Bump class from installed to v. On 0.x a minor move breaks like a major does.
export const bumpClass = (installed, v) => {
  const i = parse(installed), t = parse(v);
  if (t.major !== i.major) return 'major';
  if (t.minor !== i.minor) return i.major === 0 ? 'major' : 'minor';
  return 'patch';
};

// Scanners list fixes as "8.5.10" or "7.0.40, 8.5.10" (one per maintained line).
const fixesOf = f => [...new Set((f.fixed || []).flatMap(s => String(s).split(/[,\s|]+/)).filter(parse))];

// v clears an advisory if it is at or above a fix on its own major line, or above every listed fix.
// ponytail: line-by-major heuristic; an advisory with separate fixes per minor line (rare) can read as cleared one line early.
export const clears = (v, fixes) => {
  if (!fixes.length) return false;
  const p = parse(v);
  const sameLine = fixes.filter(f => parse(f).major === p.major);
  return sameLine.some(f => cmp(v, f) >= 0) || fixes.every(f => cmp(v, f) >= 0);
};

const sevRank = { critical: 4, high: 3, moderate: 2, medium: 2, low: 1 };

export function buildLadders(findings, versionsOf) {
  const groups = new Map();
  for (const f of findings) {
    if (!parse(f.installed)) continue;
    // A repo with several package folders (profile `## Packages`) gets one ladder per folder.
    const root = f.root || '.';
    const key = `${root}:${f.package}@${f.installed}`;
    const g = groups.get(key) || { root, package: f.package, installed: f.installed, direct: false, trees: new Set(), chains: new Set(), advisories: new Map() };
    g.direct ||= !!f.direct;
    if (f.tree) g.trees.add(f.tree);
    (f.chains || []).forEach(c => g.chains.add(c));
    for (const id of f.advisories || [f.package]) {
      const a = g.advisories.get(id) || { id, severity: f.severity, fixes: [] };
      if ((sevRank[f.severity] || 0) > (sevRank[a.severity] || 0)) a.severity = f.severity;
      a.fixes = [...new Set([...a.fixes, ...fixesOf(f)])];
      g.advisories.set(id, a);
    }
    groups.set(key, g);
  }

  const out = [];
  for (const g of groups.values()) {
    const advisories = [...g.advisories.values()];
    const fixable = advisories.filter(a => a.fixes.some(f => cmp(f, g.installed) > 0));
    const base = {
      root: g.root, package: g.package, installed: g.installed, direct: g.direct,
      tree: g.trees.has('prod') ? 'prod' : 'dev', chains: [...g.chains].sort(),
      carried: advisories.filter(a => !fixable.includes(a)).map(a => a.id),
    };
    if (!fixable.length) { out.push({ ...base, rungs: [], default: null, ladder: false }); continue; }

    const published = versionsOf(g.package).filter(v => { const p = parse(v); return p && !p.pre && cmp(v, g.installed) > 0; }).sort(cmp);
    // Candidates: the lowest published version clearing each advisory, then the newest patch on the clear-all line.
    const lowestClearing = ids => published.find(v => ids.every(id => clears(v, g.advisories.get(id).fixes)));
    const cand = new Set(fixable.map(a => lowestClearing([a.id])).filter(Boolean));
    const clearAll = lowestClearing(fixable.map(a => a.id));
    let newestPatch = null;
    if (clearAll) {
      const c = parse(clearAll);
      newestPatch = published.filter(v => { const p = parse(v); return p.major === c.major && p.minor === c.minor; }).at(-1);
      cand.add(clearAll).add(newestPatch);
    }
    const rungs = [...cand].sort(cmp).map(v => {
      const ids = fixable.filter(a => clears(v, a.fixes));
      return {
        version: v, class: bumpClass(g.installed, v),
        clears: ids.map(a => ({ id: a.id, severity: a.severity })),
        clears_all: ids.length === fixable.length,
        newest_patch: v === newestPatch,
      };
    });
    out.push({ ...base, rungs, default: newestPatch, ladder: rungs.length >= 2 });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const findings = Array.isArray(raw) ? raw : raw.findings;
  const cache = new Map();
  const versionsOf = pkg => {
    if (!cache.has(pkg)) {
      const json = execFileSync('npm', ['view', pkg, 'versions', '--json'], { encoding: 'utf8' });
      cache.set(pkg, [].concat(JSON.parse(json)));
    }
    return cache.get(pkg);
  };
  process.stdout.write(JSON.stringify(buildLadders(findings, versionsOf), null, 2) + '\n');
}
