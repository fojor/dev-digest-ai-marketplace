import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, evalArgs, levelVerdict, costWarnings, scaffoldDirs, removeScaffold, buildVerdict, formatReport } from '../gate-run.mjs';
import { makeRepo, write, rm, GIT_ENV } from './helpers.mjs';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'gate-run.mjs');

test('parseArgs: levels, dry run, ceilings; unknown level or flag → error', () => {
  const o = parseArgs(['--levels', 'workflow,agent', '--dry-run', '--max-cost-usd', '3', '--keep-traces']);
  assert.deepEqual(o.levels, ['workflow', 'agent']);
  assert.equal(o.dryRun, true);
  assert.equal(o.maxCost, 3);
  assert.equal(o.keepTraces, true);
  assert.throws(() => parseArgs(['--levels', 'nope']), /unknown level/);
  assert.throws(() => parseArgs(['--what']), /unknown argument/);
  assert.throws(() => parseArgs(['--max-cost-usd', '0']), /positive/);
});

test('evalArgs: tags, runs, threshold 1, sonnet judge, cost ceiling, kept traces, no publishing', () => {
  const a = evalArgs('smoke', { jsonFile: 'r.json', outDir: 'd', model: 'sonnet' });
  const s = a.join(' ');
  assert.match(s, /^plugin eval \. --tag smoke --tag triggering --runs 3 /);
  for (const part of ['--threshold 1', '--judge-model sonnet', '--max-cost-usd 2', '--keep-temp', '--json r.json', '--ablation none', '--scaffold', '--trust-plugin', '--no-publish']) {
    assert.ok(s.includes(part), part);
  }
  assert.match(evalArgs('agent', { jsonFile: 'r', outDir: 'd', model: 'sonnet', maxCost: 9 }).join(' '), /--tag agent --runs 1 .*--max-cost-usd 9/);
  assert.match(evalArgs('workflow', { jsonFile: 'r', outDir: 'd', model: 'sonnet' }).join(' '), /--tag workflow --runs 1/);
});

const okCase = { runs: 3, passRate: 1, medCost: 0.06, medLatency: 3, errors: [], failures: [] };

test('levelVerdict: all cases pass every run → PASS; any miss, error, partial run or empty set → FAIL', () => {
  assert.deepEqual(levelVerdict({ summary: { cases: { a: okCase } }, evalExit: 0 }), { verdict: 'PASS', reasons: [] });
  const fail = levelVerdict({ summary: { cases: { a: okCase, b: { ...okCase, passRate: 2 / 3, failures: ['g1: missed'] } } }, evalExit: 1 });
  assert.equal(fail.verdict, 'FAIL');
  assert.match(fail.reasons[0], /b: 2\/3 runs passed — g1: missed/);
  assert.equal(levelVerdict({ summary: { cases: { a: { ...okCase, errors: ['timeout'] } } }, evalExit: 0 }).verdict, 'FAIL');
  assert.match(levelVerdict({ summary: { cases: { a: okCase } }, evalExit: 2 }).reasons[0], /max-cost-usd/);
  assert.match(levelVerdict({ summary: { cases: {} }, evalExit: 0 }).reasons[0], /no eval case ran/);
  assert.equal(levelVerdict({ summary: { cases: { a: okCase } }, evalExit: 1 }).verdict, 'FAIL', 'eval exit 1 alone fails');
});

test('costWarnings: above baseline × 1.2 warns; at or below, or not in baseline, does not', () => {
  const baseline = [{ cases: { a: { medCost: 0.10 }, b: { medCost: 0.10 } } }];
  const w = costWarnings({ a: { medCost: 0.121 }, b: { medCost: 0.12 }, c: { medCost: 5 } }, baseline);
  assert.equal(w.length, 1);
  assert.equal(w[0].case, 'a');
  assert.match(w[0].message, /21% above baseline \$0\.100/);
  assert.deepEqual(costWarnings({ a: { medCost: 1 } }, null), []);
});

test('scaffoldDirs: only <tmp>/e-XXXX parents of trace paths', () => {
  const tmp = fs.realpathSync(os.tmpdir());
  const result = { cases: [{ arms: { with: [
    { tracePath: '/private/tmp/e-AbC123/out/trace.jsonl' },
    { tracePath: path.join(tmp, 'e-Zz9/out/trace.jsonl') },
    { tracePath: '/home/me/e-nope/out/trace.jsonl' },
    { tracePath: '/private/tmp/other/out/trace.jsonl' },
    { tracePath: null },
  ] } }] };
  const dirs = scaffoldDirs(result);
  assert.ok(dirs.includes(path.join(tmp, 'e-Zz9')));
  assert.ok(!dirs.some((d) => d.includes('nope') || d.includes('other')));
});

const st = { hash: 'h'.repeat(64), head: 'c'.repeat(40), base: { ref: 'origin/main' }, mergeBase: 'm', files: ['plugins/x/agents/a.md'], levels: ['smoke', 'agent'] };
const lvl = (verdict, cases) => ({ verdict, reasons: verdict === 'PASS' ? [] : ['x: failed'], cases, costUsd: 0.5, date: 'd' });

test('buildVerdict: PASS only when every required level passes; --levels merges with the same hash', () => {
  const first = buildVerdict({ state: st, levels: { smoke: lvl('PASS', { s: { pass: true, passRate: 1, runs: 3, medCost: 0.06, medLatency: 3 } }), agent: lvl('FAIL', { a: { pass: false, passRate: 0, runs: 1, medCost: 0.4, medLatency: 70 } }) } });
  assert.equal(first.verdict, 'FAIL');
  assert.deepEqual(first.failedLevels, ['agent']);
  assert.equal(first.perCase.a.level, 'agent');

  const rerun = buildVerdict({ state: st, previous: first, levels: { agent: lvl('PASS', { a: { pass: true, passRate: 1, runs: 1, medCost: 0.4, medLatency: 70 } }) } });
  assert.equal(rerun.verdict, 'PASS');
  assert.equal(rerun.levels.smoke.verdict, 'PASS', 'smoke kept from the earlier verdict');

  const other = buildVerdict({ state: { ...st, hash: 'z'.repeat(64) }, previous: first, levels: { agent: lvl('PASS', {}) } });
  assert.equal(other.verdict, 'FAIL', 'a verdict of another hash is not merged');
  assert.deepEqual(other.missing, ['smoke']);
});

test('buildVerdict: cost warnings do not change the verdict; the report lists them', () => {
  const v = buildVerdict({
    state: st,
    levels: { smoke: lvl('PASS', { s: { pass: true, passRate: 1, runs: 3, medCost: 1, medLatency: 3 } }), agent: lvl('PASS', {}) },
    baseline: [{ cases: { s: { medCost: 0.06 } } }],
  });
  assert.equal(v.verdict, 'PASS');
  assert.equal(v.costWarnings.length, 1);
  const md = formatReport(v);
  assert.match(md, /# Eval gate: PASS/);
  assert.match(md, /s: median cost \$1\.000/);
});

test('gate-run process: no behavior change → exit 0; --dry-run prints the commands and runs nothing', () => {
  const repo = makeRepo();
  try {
    const none = spawnSync(process.execPath, [RUN], { cwd: repo, encoding: 'utf8', env: GIT_ENV });
    assert.equal(none.status, 0, none.stderr);
    assert.match(none.stdout, /No behavior changes/);

    write(repo, 'plugins/sdd-engineering/agents/spec-creator.md', 'spec v2\n');
    const dry = spawnSync(process.execPath, [RUN, '--dry-run'], { cwd: repo, encoding: 'utf8', env: GIT_ENV });
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /required: smoke, agent · running: smoke, agent/);
    assert.match(dry.stdout, /uncommitted behavior changes/);
    assert.match(dry.stdout, /claude plugin eval \. --tag smoke --tag triggering --runs 3/);
    assert.ok(!fs.existsSync(path.join(repo, '.claude', 'cache')), 'dry run writes nothing');

    const bad = spawnSync(process.execPath, [RUN, '--levels', 'x'], { cwd: repo, encoding: 'utf8', env: GIT_ENV });
    assert.equal(bad.status, 2);
  } finally { rm(repo); }
});

test('removeScaffold: deletes a read-only kept dir with a mode-000 sealed/ inside', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'e-'));
  fs.mkdirSync(path.join(d, 'sealed', 'home'), { recursive: true });
  fs.writeFileSync(path.join(d, 'sealed', 'home', 'f'), 'x');
  fs.mkdirSync(path.join(d, 'out'));
  fs.writeFileSync(path.join(d, 'out', 'trace.jsonl'), '{}');
  fs.chmodSync(path.join(d, 'sealed', 'home'), 0o500);
  fs.chmodSync(path.join(d, 'sealed'), 0o000);
  fs.chmodSync(path.join(d, 'out'), 0o500);
  fs.chmodSync(d, 0o500);
  assert.throws(() => fs.rmSync(d, { recursive: true, force: true }));
  removeScaffold(d);
  assert.equal(fs.existsSync(d), false);
});
