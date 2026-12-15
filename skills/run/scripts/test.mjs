#!/usr/bin/env node
// Self-checks for the deterministic parts of the cycle. Run: node scripts/test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLadders, bumpClass, cmp } from './ladder.mjs';
import { readTicks, fillRows, settleRows, keyOf } from './ticks.mjs';

const here = dirname(fileURLToPath(import.meta.url));

// --- ladder: the AZUNA postcss case — four advisories, four different fixes.
const postcss = ['8.4.31', '8.4.49', '8.5.0', '8.5.10', '8.5.11', '8.5.12', '8.5.18', '8.5.23', '8.5.35', '8.6.0-beta.1'];
const f = (id, sev, fixed) => ({ package: 'postcss', installed: '8.4.31', fixed: [fixed], severity: sev, advisories: [id], chains: ['next>postcss'], direct: false, tree: 'prod' });
const [l] = buildLadders([
  f('CVE-41305', 'moderate', '8.5.10'), f('CVE-45623', 'high', '8.5.12'),
  f('CVE-73646', 'high', '8.5.18'), f('CVE-69153', 'moderate', '8.5.23'),
], () => postcss);
assert.deepEqual(l.rungs.map(r => r.version), ['8.5.10', '8.5.12', '8.5.18', '8.5.23', '8.5.35']);
assert.deepEqual(l.rungs.map(r => r.clears.length), [1, 2, 3, 4, 4]);
assert.equal(l.default, '8.5.35');
assert.equal(l.ladder, true);
assert.ok(l.rungs.every(r => r.class === 'minor'));

// Fixes listed per major line: 7.x installed takes the 7.x fix; the 8.x fix is a major rung.
const [m] = buildLadders([{ package: 'x', installed: '7.0.1', fixed: ['7.0.40, 8.5.10'], severity: 'high', advisories: ['A'], tree: 'dev' }],
  () => ['7.0.1', '7.0.40', '7.0.41', '8.5.10']);
assert.deepEqual(m.rungs.map(r => [r.version, r.class]), [['7.0.40', 'patch'], ['7.0.41', 'patch']]);
assert.equal(m.default, '7.0.41');

// No fix published → carried, no ladder. 0.x minor counts as major.
const [c] = buildLadders([{ package: 'y', installed: '1.0.0', fixed: [], severity: 'low', advisories: ['B'] }], () => ['1.0.0']);
assert.deepEqual([c.carried, c.ladder, c.default], [['B'], false, null]);
assert.equal(bumpClass('0.3.1', '0.4.0'), 'major');

// --- ticks
const body = `
<!-- dm {"package":"postcss","installed":"8.4.31","applied":"8.5.35","kind":"nested","chains":["next>postcss"]} -->
- [ ] **postcss** → 8.5.18 (minor · clears 3/4)
- [x] **postcss** → 8.5.23 (minor · clears 4/4)
- [ ] **postcss** → 8.5.35 (minor · clears 4/4 · newest patch)
<!-- dm {"package":"next","installed":"15.3.9","applied":null,"kind":"direct","chains":[]} -->
- [x] **next** → 15.5.29
- [x] **next** → 16.1.2
<!-- dm {"package":"sharp","installed":"0.34.1","applied":null,"kind":"direct","chains":[]} -->
- [ ] **sharp** → 0.35.6
`;
const t = readTicks(body);
assert.deepEqual(t.apply.map(a => [a.package, a.from, a.to]), [['postcss', '8.5.35', '8.5.23']]);
assert.deepEqual(t.conflicts.map(x => x.package), ['next']);
assert.deepEqual(t.unchanged, ['sharp']);

// --- rows: rendered rows round-trip through readTicks; held ladders go to review, settled ones to applied.
const filled = fillRows('R\n{{rows:review}}\nA\n{{rows:applied}}', [l, m, c],
  e => ({ postcss: '8.5.18', x: '7.0.41' })[e.package],
  e => e.package === 'postcss' ? { '8.5.23': { verdict: 'needs-human', why: 'stricter source maps' } } : {});
const [rev, app] = filled.split('\nA\n');
assert.match(rev, /- \[x\] <!-- pick postcss@8\.5\.18 --> `8\.5\.18` — fixes 3 of 4 \(2 high\) · .* · \*\*applied now\*\*$/m);
assert.match(rev, /pick postcss@8\.5\.23 --> `8\.5\.23` — fixes all 4 \(2 high\) · ⚠️ stricter source maps/);
assert.match(rev, /pick postcss@8\.5\.35 --> `8\.5\.35` — fixes all 4 \(2 high\) · ⚠️ includes the `8\.5\.23` change · newest/);
assert.match(rev, /pulled in by next · 4 known issues \(2 high\)/);
assert.match(rev, /- \[ \] <!-- apply -->/);
assert.match(app, /- \[x\] <!-- pick x@7\.0\.41 -->/);
assert.doesNotMatch(filled, /pick y@/);
const pick = (b, from, to) => b.replace(`- [x] <!-- pick ${from} -->`, `- [ ] <!-- pick ${from} -->`).replace(`- [ ] <!-- pick ${to} -->`, `- [x] <!-- pick ${to} -->`);
const rt = readTicks(filled);
assert.deepEqual([rt.apply, rt.conflicts, rt.requested], [[], [], false]);
const ticked = pick(filled, 'postcss@8.5.18', 'postcss@8.5.12').replace('- [ ] <!-- apply -->', '- [x] <!-- apply -->');
const tt = readTicks(ticked);
assert.deepEqual([tt.apply.map(a => a.to), tt.requested], [['8.5.12'], true]);
// Scoped names split on the last @.
assert.equal(readTicks('<!-- dm {"package":"@a/b","installed":"1.0.0","applied":null} -->\n- [x] <!-- pick @a/b@1.2.0 --> `1.2.0`').apply[0].to, '1.2.0');

// settle: after the apply moved postcss to 8.5.12, the body says so, the apply box is clear, no orders left.
const settled = settleRows(ticked, mm => ({ 'postcss@8.4.31': '8.5.12' })[`${mm.package}@${mm.installed}`]);
assert.match(settled, /"applied":"8\.5\.12"/);
assert.match(settled, /- \[x\] <!-- pick postcss@8\.5\.12 --> .* · \*\*applied now\*\*$/m);
assert.doesNotMatch(settled, /8\.5\.18` .*applied now/);
assert.match(settled, /- \[ \] <!-- apply -->/);
assert.deepEqual([readTicks(settled).apply, readTicks(settled).requested], [[], false]);

// --- roots: the same package in two folders gets two ladders, two groups and two keys.
const two = buildLadders(['client', 'server'].map(root => ({ ...f('CVE-45623', 'high', '8.5.12'), root })), () => postcss);
assert.deepEqual(two.map(e => [e.root, keyOf(e)]), [['client', 'client/postcss@8.4.31'], ['server', 'server/postcss@8.4.31']]);
assert.equal(keyOf(l), 'postcss@8.4.31');
const both = fillRows('{{rows:review}}', two, () => null, () => ({}));
assert.match(both, /\*\*postcss\*\* `8\.4\.31` in `client\/`/);
const rr = readTicks(both.replace('- [ ] <!-- pick postcss@8.5.12', '- [x] <!-- pick postcss@8.5.12'));
assert.deepEqual(rr.apply.map(a => [a.root, a.to]), [['client', '8.5.12']]);

// --- parent rungs: a fake registry. editor 3.22 → html 3.22 (peer dom ^20.8.9); html 3.30 drops dom.
const reg = (pkgs, installed, declared = {}) => {
  const range = r => v => r.startsWith('^') ? v.split('.')[0] === r.slice(1).split('.')[0] && cmp(v, r.slice(1)) >= 0
    : r.startsWith('>=') ? cmp(v, r.slice(2)) >= 0 : v === r;
  return {
    satisfying: (pkg, r) => Object.keys(pkgs[pkg] || {}).filter(range(r)),
    // `peer:name` keys are peer dependencies.
    depsOf: (pkg, v) => {
      const m = pkgs[pkg]?.[v];
      if (!m) return null;
      const [peers, deps] = [true, false].map(p => Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith('peer:') === p).map(([k, r]) => [k.replace('peer:', ''), r])));
      return { deps, peers };
    },
    installedOf: (root, pkg) => [].concat(installed[pkg] ?? [])[0] ?? null,
    installedVersions: (root, pkg) => [].concat(installed[pkg] ?? []),
    declares: (root, pkg) => pkg in declared,
  };
};
const pkgs = {
  editor: { '3.22.0': { html: '3.22.0' }, '3.22.4': { html: '3.22.0' }, '3.30.0': { html: '^3.30.0' }, '3.30.2': { html: '^3.30.0' }, '4.0.0': {} },
  html: { '3.22.0': { 'peer:dom': '^20.8.9' }, '3.30.0': {}, '3.30.1': {} },
  dom: { '20.8.9': {}, '20.14.6': {}, '21.0.4': {} },
  // kit's new loader range still allows the installed 2.5.5, so the lockfile keeps it and its locked esb,
  // though the newest loader, or the fixed esb copy installed elsewhere, would clear it.
  kit: { '0.31.0': { loader: '^2.5.0' }, '0.31.9': { loader: '^2.0.0' }, '0.32.0': { loader: '^2.0.0' } },
  loader: { '2.0.0': {}, '2.5.0': { esb: '0.18.20' }, '2.5.5': { esb: '>=0.18.20' }, '2.6.0': { esb: '^0.25.0' } },
  esb: { '0.18.20': {}, '0.25.0': {} },
};
const versions = pkg => Object.keys({ ...pkgs, next: { '16.2.2': 1, '16.2.12': 1, '16.4.6': 1 } }[pkg] || {});
const dom = { package: 'dom', installed: '20.8.9', fixed: ['21.0.4'], severity: 'high', advisories: ['D1'], chains: ['editor>html>dom'], direct: false, tree: 'prod' };
const esb = { package: 'esb', installed: '0.18.20', fixed: ['0.25.0'], severity: 'moderate', advisories: ['E1'], chains: ['kit>loader>esb'], direct: false, tree: 'dev' };
const tree = { editor: '3.22.0', html: '3.22.0', dom: '20.8.9', kit: '0.31.0', loader: '2.5.5', esb: ['0.18.20', '0.25.0'] };
const pr = buildLadders([dom, esb], versions, reg(pkgs, tree));
const ed = pr.find(e => e.package === 'editor');
assert.deepEqual(pr.map(e => e.package), ['editor', 'dom', 'esb'], 'the parent sits just before the package it fixes');
assert.deepEqual(ed.rungs.map(r => [r.version, r.class, r.fixes_nested]), [['3.30.2', 'minor', ['dom']]], 'newest patch on the lowest fixing line');
assert.deepEqual([ed.direct, ed.rungs[0].clears.map(c => c.id)], [true, ['D1']]);
assert.deepEqual(pr.find(e => e.package === 'dom').parent_rungs, [{ parent: 'editor', version: '3.30.2' }]);
assert.equal(pr.find(e => e.package === 'esb').parent_rungs, undefined, 'the new range still allows the installed loader: override only');
assert.equal(buildLadders([dom], versions).find(e => e.package === 'editor'), undefined, 'no registry, no parent rungs');
// A peer the project declares itself is the project's copy, even when the parent's new peer range
// excludes it (the manager warns, it doesn't swap): upgrading the parent can't move it.
pkgs.plug = { '1.0.0': { 'peer:lint': '>=7.0.0' }, '1.1.0': { 'peer:lint': '>=10.0.0' } };
pkgs.lint = { '7.0.0': {}, '9.0.0': { rc: '^1.0.0' }, '10.0.0': {} };
pkgs.rc = { '1.0.0': { yaml: '^4.1.1' } };
pkgs.yaml = { '4.1.1': {} };
const yaml = { package: 'yaml', installed: '4.1.1', fixed: ['4.2.0'], severity: 'moderate', advisories: ['Y1'], chains: ['plug>lint>rc>yaml'], direct: false, tree: 'dev' };
assert.equal(buildLadders([yaml], versions, reg(pkgs, { plug: '1.0.0', lint: '9.0.0', rc: '1.0.0', yaml: '4.1.1' }, { lint: 1 })).find(e => e.package === 'plug'), undefined, 'declared peer: no parent rung');
// A lookup that fails mid-chain is unknown, not a dropped dependency.
const good = reg(pkgs, tree);
const flaky = { ...good, depsOf: (pkg, v) => pkg === 'html' ? null : good.depsOf(pkg, v) };
assert.equal(buildLadders([dom], versions, flaky).find(e => e.package === 'editor'), undefined, 'failed lookup: no parent rung');

// A parent with its own ladder takes the rung beside its own; each rung says what it fixes.
pkgs.next = { '16.2.2': { postcss: '8.4.31' }, '16.2.12': { postcss: '8.4.31' }, '16.4.6': { postcss: '8.5.12' } };
pkgs.postcss = { '8.4.31': {}, '8.5.12': {} };
const nx = buildLadders([
  { package: 'next', installed: '16.2.2', fixed: ['16.2.12'], severity: 'critical', advisories: ['N1'], chains: [], direct: true, tree: 'prod' },
  { ...f('CVE-45623', 'high', '8.5.12') },
], pkg => pkg === 'postcss' ? postcss : versions(pkg), reg(pkgs, { next: '16.2.2', postcss: '8.4.31' }));
assert.deepEqual(nx.find(e => e.package === 'next').rungs.map(r => [r.version, r.clears.map(c => c.id), r.fixes_nested]),
  [['16.2.12', ['N1'], undefined], ['16.4.6', ['N1', 'CVE-45623'], ['postcss']]]);

// Rows: the parent's row says what it fixes, the nested header points at it, and a tick on it is a direct order.
const prRows = fillRows('{{rows:review}}', pr, () => null, () => ({}));
assert.match(prRows, /pick editor@3\.30\.2 --> `3\.30\.2` — fixes all 1 \(1 high\) · fixes dom with no override/);
assert.match(prRows, /\*\*dom\*\* `20\.8\.9` — pulled in by editor · .* · upgrading editor to `3\.30\.2` fixes it \(its row\)/);
const edTick = readTicks(prRows.replace('- [ ] <!-- pick editor@3.30.2', '- [x] <!-- pick editor@3.30.2'));
assert.deepEqual(edTick.apply.map(a => [a.package, a.kind, a.to]), [['editor', 'direct', '3.30.2']]);

// --- guard: allowed dependency edits pass; source, scripts, Dockerfile RUN and foreign registries fail.
const repo = mkdtempSync(join(tmpdir(), 'guard-'));
const sh = (cmd) => execFileSync('bash', ['-c', cmd], { cwd: repo, encoding: 'utf8', stdio: 'pipe' });
const guard = () => { try { sh(`git add -A && bash ${join(here, 'guard.sh')}`); return 'pass'; } catch { return 'fail'; } };
const reset = () => sh('git reset -q --hard && git clean -qfd');
sh('git init -q && git config user.email t@t && git config user.name t');
writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'a', scripts: { build: 'x' }, dependencies: { a: '1.0.0' } }));
writeFileSync(join(repo, 'Dockerfile'), 'FROM node:22.1.0\nRUN echo hi\n');
writeFileSync(join(repo, 'package-lock.json'), '{}\n');
mkdirSync(join(repo, 'src')); writeFileSync(join(repo, 'src/a.js'), '1\n');
sh('git add -A && git commit -qm base');

const cases = [
  ['dependency bump', 'pass', () => writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'a', scripts: { build: 'x' }, dependencies: { a: '1.0.1' } }))],
  ['Dockerfile FROM', 'pass', () => writeFileSync(join(repo, 'Dockerfile'), 'FROM node:22.2.0\nRUN echo hi\n')],
  ['source edit', 'fail', () => writeFileSync(join(repo, 'src/a.js'), '2\n')],
  ['scripts edit', 'fail', () => writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'a', scripts: { build: 'curl evil' }, dependencies: { a: '1.0.0' } }))],
  ['Dockerfile RUN', 'fail', () => writeFileSync(join(repo, 'Dockerfile'), 'FROM node:22.1.0\nRUN curl evil\n')],
  ['foreign registry', 'fail', () => writeFileSync(join(repo, 'package-lock.json'), '{\n  "resolved": "https://evil.example/a.tgz"\n}\n')],
];
for (const [name, want, edit] of cases) { reset(); edit(); assert.equal(guard(), want, `guard: ${name}`); }

console.log('ok — ladder, parent rungs, ticks, rows, guard');
