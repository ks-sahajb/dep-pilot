#!/usr/bin/env node
// Self-checks for the deterministic parts of the cycle. Run: node scripts/test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLadders, bumpClass } from './ladder.mjs';
import { readTicks, fillRows, settleRows } from './ticks.mjs';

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
assert.match(rev, /- \[x\] \*\*postcss\*\* → 8\.5\.18 — minor · clears 3\/4/);
assert.match(rev, /→ 8\.5\.23 — .*triage: needs-human — stricter source maps/);
assert.match(app, /- \[x\] \*\*x\*\* → 7\.0\.41 — patch/);
assert.doesNotMatch(filled, /\*\*y\*\*/);
const rt = readTicks(filled);
assert.deepEqual([rt.apply, rt.conflicts], [[], []]);
assert.deepEqual(readTicks(filled.replace('- [ ] **postcss** → 8.5.12', '- [x] **postcss** → 8.5.12').replace('- [x] **postcss** → 8.5.18', '- [ ] **postcss** → 8.5.18')).apply.map(a => a.to), ['8.5.12']);

// settle: after `@claude apply ticked` moved postcss to 8.5.12, the body says so and has no orders left.
const ticked = filled.replace('- [ ] **postcss** → 8.5.12', '- [x] **postcss** → 8.5.12').replace('- [x] **postcss** → 8.5.18', '- [ ] **postcss** → 8.5.18');
const settled = settleRows(ticked, mm => ({ 'postcss@8.4.31': '8.5.12' })[`${mm.package}@${mm.installed}`]);
assert.match(settled, /"applied":"8\.5\.12"/);
assert.match(settled, /- \[x\] \*\*postcss\*\* → 8\.5\.12 .* · applied$/m);
assert.doesNotMatch(settled, /→ 8\.5\.18 .*applied$/m);
assert.deepEqual(readTicks(settled).apply, []);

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

console.log('ok — ladder, ticks, rows, guard');
