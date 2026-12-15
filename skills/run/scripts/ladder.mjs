#!/usr/bin/env node
// Builds the version ladder for every vulnerable package from dep-scanner's findings.
//   node ladder.mjs <findings.json> > ladders.json
// findings.json: the scanner's "findings" array (or its whole return object).
// Versions come from `npm view <pkg> versions --json` (the public registry, whatever the package manager).
// Run from the project root after an install: parent rungs read what `<root>/node_modules` holds.
import * as fs from 'node:fs';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const parse = v => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(String(v).trim());
  return m && { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || '' };
};
export const cmp = (a, b) => {
  const x = parse(a), y = parse(b);
  // A prerelease sorts below its release: 1.0.0-rc.1 < 1.0.0.
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch
    || !x.pre - !y.pre || x.pre.localeCompare(y.pre, undefined, { numeric: true });
};

// Bump class from installed to v. On 0.x a minor move breaks like a major does; on 0.0.x every move does.
export const bumpClass = (installed, v) => {
  const i = parse(installed), t = parse(v);
  if (t.major !== i.major) return 'major';
  if (t.minor !== i.minor) return i.major === 0 ? 'major' : 'minor';
  return i.major === 0 && i.minor === 0 && t.patch !== i.patch ? 'major' : 'patch';
};

// The release line semver keeps compatible: the major, or major.minor on 0.x.
const lineOf = p => p.major ? `${p.major}` : `0.${p.minor}`;

// Scanners list fixes as "8.5.10", "7.0.40, 8.5.10" (one per maintained line) or ">=8.5.10" (pnpm audit).
export const fixesOf = f => [...new Set((f.fixed || [])
  .flatMap(s => String(s).split(/\s*(?:,|\|\|)\s*/))
  .map(s => s.trim().replace(/^(>=|>|\^|~|=|v)\s*/, '').split(/\s+/)[0])
  .filter(parse))];

// v clears an advisory if it is at or above a fix on its own release line, or above every listed fix.
export const clears = (v, fixes) => {
  if (!fixes.length) return false;
  const line = lineOf(parse(v));
  const sameLine = fixes.filter(f => lineOf(parse(f)) === line);
  return sameLine.some(f => cmp(v, f) >= 0) || fixes.every(f => cmp(v, f) >= 0);
};

const sevRank = { critical: 4, high: 3, moderate: 2, medium: 2, low: 1 };
const sevOf = s => String(s || '').toLowerCase();

// The version a package manager settles `range` on: an installed version the range still allows (the
// lockfile keeps it), else the newest the registry has. null when nothing matches.
const settle = (reg, root, pkg, range) => {
  const allowed = reg.satisfying(pkg, range).filter(v => parse(v) && !parse(v).pre).sort(cmp);
  const have = reg.installedVersions(root, pkg);
  return allowed.filter(v => have.includes(v)).at(-1) ?? allowed.at(-1) ?? null;
};

// What `chain` (parent>…>package) settles the package on when its parent is at `version`: a version,
// `null` once a new version of some link no longer depends on the next (the package dropped out), or
// `undefined` when the chain can't be shown to move: a link keeps an installed version (and with it the
// lockfile's pins below), a lookup fails, a range is an alias, git or workspace spec, or a peer is one the
// project declares itself.
const resolveChain = (reg, root, chain, version) => {
  const links = chain.split('>');
  let v = version;
  for (let i = 0; i + 1 < links.length; i++) {
    const m = reg.depsOf(links[i], v), next = links[i + 1];
    if (!m) return undefined;
    const range = m.deps[next] ?? m.peers[next];
    if (range === undefined) return null;
    if (m.deps[next] === undefined && reg.declares(root, next)) return undefined;
    if (!/^[\s\d.x*^~<>=|-]+$/.test(range)) return undefined;
    v = settle(reg, root, next, range);
    if (!v) return undefined;
    if (i + 2 < links.length && reg.installedVersions(root, next).includes(v)) return undefined;
  }
  return v;
};

// Parent rungs: for a nested entry, the newest patch on the lowest line of each parent's current major
// whose own dependency ranges move every chain through that parent onto a version clearing every fixable
// advisory (references/chain-fixes.md → Parent rungs).
// ponytail: checks the newest patch per minor line; misses a fix that lands mid-line.
const parentRungs = (entry, fixable, reg) => {
  const byParent = new Map();
  for (const c of entry.chains) {
    const chain = c.replace(/^\.>/, '');
    const [parent] = chain.split('>');
    if (parent === entry.package) continue;
    byParent.set(parent, [...(byParent.get(parent) || []), chain]);
  }
  const found = [];
  for (const [parent, chains] of byParent) {
    const installed = reg.installedOf(entry.root, parent);
    if (!parse(installed) || parse(installed).pre) continue;
    const lines = new Map();
    for (const v of reg.versionsOf(parent)) {
      const p = parse(v);
      if (!p || p.pre || cmp(v, installed) <= 0 || bumpClass(installed, v) === 'major') continue;
      if (!lines.has(p.minor) || cmp(v, lines.get(p.minor)) > 0) lines.set(p.minor, v);
    }
    const fixedAt = v => chains.every(ch => {
      const r = resolveChain(reg, entry.root, ch, v);
      return r === null || (r !== undefined && fixable.every(a => clears(r, a.fixes)));
    });
    const version = [...lines.values()].sort(cmp).find(fixedAt);
    if (version) found.push({ parent, installed, version, fixedAt });
  }
  return found;
};

export function buildLadders(findings, versionsOf, reg = null) {
  const groups = new Map();
  // A row naming several installed versions ("3.3.11, 5.1.7") is one row per version.
  const rows = findings.flatMap(f => String(f.installed ?? '').split(/\s*,\s*/).map(installed => ({ ...f, installed })));
  for (const f of rows) {
    if (!parse(f.installed)) { process.stderr.write(`ladder: skipped ${f.package} — installed "${f.installed}" is not a version\n`); continue; }
    // A repo with several package folders (profile `## Packages`) gets one ladder per folder.
    const root = f.root || '.';
    const key = `${root}:${f.package}@${f.installed}`;
    const g = groups.get(key) || { root, package: f.package, installed: f.installed, direct: false, trees: new Set(), chains: new Set(), advisories: new Map(), alias: new Map() };
    g.direct ||= !!f.direct;
    String(f.tree || '').split('|').filter(Boolean).forEach(t => g.trees.add(t));
    (f.chains || []).forEach(c => g.chains.add(c));
    // A row's ids are aliases of one advisory (its GHSA and CVE ids), so the audit's row and Trivy's merge.
    const ids = f.advisories?.length ? f.advisories : [f.package];
    const id = ids.map(i => g.alias.get(i)).find(Boolean) ?? ids[0];
    ids.forEach(i => g.alias.set(i, id));
    const a = g.advisories.get(id) || { id, severity: sevOf(f.severity), fixes: [] };
    if ((sevRank[sevOf(f.severity)] || 0) > (sevRank[a.severity] || 0)) a.severity = sevOf(f.severity);
    a.fixes = [...new Set([...a.fixes, ...fixesOf(f)])];
    g.advisories.set(id, a);
    groups.set(key, g);
  }

  const out = [], pending = [], fixableOf = new Map();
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
    fixableOf.set(out.at(-1), fixable);
    if (reg && !g.direct) pending.push([out.at(-1), fixable]);
  }

  // Each parent rung lands on the parent's own entry (made if missing) as an ordinary direct rung,
  // so ticks, triage and the applier treat it like any other version. Every rung of that entry is
  // checked against the nested package, so a higher one says whether it fixes it too.
  for (const [entry, fixable] of pending) {
    for (const { parent, installed, version, fixedAt } of parentRungs(entry, fixable, { ...reg, versionsOf })) {
      let p = out.find(e => e.root === entry.root && e.package === parent && e.installed === installed);
      if (!p) {
        p = { root: entry.root, package: parent, installed, direct: true, tree: entry.tree, chains: [], carried: [], rungs: [], default: null, ladder: false };
        out.splice(out.indexOf(entry), 0, p);
      }
      if (!p.rungs.some(r => r.version === version)) {
        const own = (fixableOf.get(p) || []).filter(a => clears(version, a.fixes));
        p.rungs.push({ version, class: bumpClass(installed, version), clears: own.map(a => ({ id: a.id, severity: a.severity })),
          clears_all: own.length === (fixableOf.get(p) || []).length, newest_patch: false });
        p.rungs.sort((a, b) => cmp(a.version, b.version));
        if (!fixableOf.has(p)) p.rungs.forEach((r, i) => { r.newest_patch = i === p.rungs.length - 1; });
        p.ladder = p.rungs.length >= 2;
      }
      for (const r of p.rungs) {
        if (!fixedAt(r.version)) continue;
        r.clears.push(...fixable.map(a => ({ id: a.id, severity: a.severity, via: entry.package })));
        r.fixes_nested = [...new Set([...(r.fixes_nested || []), entry.package])];
      }
      (entry.parent_rungs ||= []).push({ parent, version });
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const findings = Array.isArray(raw) ? raw : raw.findings;
  const cache = new Map();
  const versionsOf = pkg => {
    if (!cache.has(pkg)) {
      // A private or unpublished package has no ladder; its advisories stay carried.
      try { cache.set(pkg, [].concat(JSON.parse(execFileSync('npm', ['view', pkg, 'versions', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })))); }
      catch { process.stderr.write(`ladder: registry lookup failed for ${pkg}\n`); cache.set(pkg, []); }
    }
    return cache.get(pkg);
  };
  const view = (...args) => {
    try { return JSON.parse(execFileSync('npm', ['view', ...args, '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) || 'null'); }
    catch { return null; } // E404: no version matches
  };
  const memo = fn => { const m = new Map(); return (...a) => { const k = a.join('\0'); if (!m.has(k)) m.set(k, fn(...a)); return m.get(k); }; };
  const reg = {
    satisfying: memo((pkg, range) => [].concat(view(`${pkg}@${range}`, 'version') ?? [])),
    depsOf: memo((pkg, v) => {
      const m = view(`${pkg}@${v}`);
      if (!m) return null; // a failed lookup is unknown, never "dropped"
      // Required peers count: pnpm and npm 7+ install them when the project doesn't.
      const peers = Object.fromEntries(Object.entries(m.peerDependencies || {}).filter(([k]) => !m.peerDependenciesMeta?.[k]?.optional));
      return { deps: { ...m.optionalDependencies, ...m.dependencies }, peers };
    }),
    declares: (root, pkg) => {
      try {
        const m = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
        return [m.dependencies, m.devDependencies, m.optionalDependencies].some(d => d && pkg in d);
      } catch { return false; }
    },
    // Every installed copy: pnpm names its store folders `name@version`, the others nest node_modules.
    installedVersions: memo((root, pkg) => {
      const store = `${root}/node_modules/.pnpm`, at = `${pkg.replace('/', '+')}@`;
      if (existsSync(store)) return readdirSync(store).filter(d => d.startsWith(at)).map(d => d.slice(at.length).split(/[_(]/)[0]);
      return [...new Set([`${root}/node_modules/${pkg}/package.json`, ...(fs.globSync?.(`${root}/node_modules/**/node_modules/${pkg}/package.json`) ?? [])] // ponytail: Node < 22 sees top-level copies only
        .filter(f => existsSync(f)).map(f => JSON.parse(readFileSync(f, 'utf8')).version))];
    }),
    installedOf: (root, pkg) => {
      try { return JSON.parse(readFileSync(`${root}/node_modules/${pkg}/package.json`, 'utf8')).version; } catch { return null; }
    },
  };
  process.stdout.write(JSON.stringify(buildLadders(findings, versionsOf, reg), null, 2) + '\n');
}
