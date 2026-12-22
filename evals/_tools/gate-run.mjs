#!/usr/bin/env node
// Runs the behavior evals the current change needs and writes the eval-gate verdict for its hash.
//
//   node evals/_tools/gate-run.mjs                     run every level the change needs
//   node evals/_tools/gate-run.mjs --levels workflow   re-run only these levels; the other levels are
//                                                      kept from the earlier verdict of the same hash
//   node evals/_tools/gate-run.mjs --dry-run           show the hash, the levels and the commands only
//   options: --base <ref> (default origin/main or EVAL_GATE_BASE) · --max-cost-usd <usd> (per level) ·
//            --model <m> (default sonnet) · --keep-traces (do not delete /tmp/e-* scaffold dirs)
//
// Levels (gate-lib.mjs): smoke = tags smoke+triggering × 3 runs; agent = tag agent × 1 run;
// workflow = tag workflow × 1 run. Every case must pass every run (threshold 1.0).
// Cost never blocks: a case whose median cost is above baseline × 1.2 is listed as a warning
// (baseline: evals/baseline/summary.json, written by cost-report.mjs --json).
//
// Verdict: .claude/cache/eval-gate/verdicts/<hash>.json (+ .md), git-ignored.
// Exit: 0 PASS (or nothing to check) · 3 FAIL · 2 usage error · 1 the run itself broke.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BASE, LEVELS, LEVEL_ORDER, COST_WARN_FACTOR, BASELINE_REL,
  behaviorState, readVerdict, verdictPath, runDir, checkVerdict,
} from './gate-lib.mjs';

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));

export function parseArgs(argv) {
  const o = { levels: null, dryRun: false, base: process.env.EVAL_GATE_BASE || DEFAULT_BASE, maxCost: null, model: 'sonnet', keepTraces: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v; };
    if (a === '--levels') o.levels = val().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--base') o.base = val();
    else if (a === '--max-cost-usd') { o.maxCost = Number(val()); if (!(o.maxCost > 0)) throw new Error('--max-cost-usd must be a positive number'); }
    else if (a === '--model') o.model = val();
    else if (a === '--keep-traces') o.keepTraces = true;
    else throw new Error(`unknown argument ${a}`);
  }
  for (const l of o.levels ?? []) if (!LEVELS[l]) throw new Error(`unknown level "${l}" (levels: ${LEVEL_ORDER.join(', ')})`);
  return o;
}

export function evalArgs(level, { jsonFile, outDir, model, maxCost }) {
  const L = LEVELS[level];
  return [
    'plugin', 'eval', '.',
    ...L.tags.flatMap((t) => ['--tag', t]),
    '--runs', String(L.runs), '-j', String(L.concurrency),
    '--threshold', '1',
    '--scaffold', '--trust-plugin', '--allow-tools', 'Bash', 'Write', 'Edit',
    '--ablation', 'none', '--model', model, '--judge-model', 'sonnet',
    '--max-cost-usd', String(maxCost ?? L.maxCostUsd),
    '--keep-temp', '--json', jsonFile, '--output-dir', outDir, '--no-publish',
  ];
}

/**
 * Level verdict from a cost-report summary ({ cases: { name: summary } }) and the eval exit code.
 * PASS only if the eval exited 0, it ran at least one case, and every case passed every run without errors.
 */
export function levelVerdict({ summary, evalExit, partial }) {
  const reasons = [];
  const cases = summary?.cases ?? {};
  if (evalExit === 2 || partial) reasons.push('the run hit --max-cost-usd and stopped early (partial results)');
  else if (evalExit !== 0 && evalExit !== 1) reasons.push(`claude plugin eval exited ${evalExit}`);
  if (!Object.keys(cases).length) reasons.push('no eval case ran');
  for (const [name, c] of Object.entries(cases)) {
    if (c.passRate < 1) reasons.push(`${name}: ${Math.round(c.passRate * c.runs)}/${c.runs} runs passed${c.failures?.length ? ` — ${c.failures.join('; ')}` : ''}`);
    for (const e of c.errors ?? []) reasons.push(`${name}: run error ${e}`);
  }
  if (evalExit === 1 && !reasons.length) reasons.push('claude plugin eval reported a case below threshold 1.0');
  return { verdict: reasons.length ? 'FAIL' : 'PASS', reasons };
}

/** Cases whose median cost is above baseline × factor. Cases missing from the baseline are skipped. */
export function costWarnings(perCase, baseline, factor = COST_WARN_FACTOR) {
  const base = (Array.isArray(baseline) ? baseline[0] : baseline)?.cases ?? {};
  const out = [];
  for (const [name, c] of Object.entries(perCase)) {
    const b = base[name]?.medCost;
    if (!(b > 0) || !(c.medCost >= 0)) continue;
    if (c.medCost > b * factor) {
      out.push({ case: name, medCost: c.medCost, baseline: b, ratio: c.medCost / b, message: `${name}: median cost $${c.medCost.toFixed(3)} is ${Math.round((c.medCost / b - 1) * 100)}% above baseline $${b.toFixed(3)} (warn at +${Math.round((factor - 1) * 100)}%)` });
    }
  }
  return out;
}

/** Scaffold dirs (`<tmp>/e-XXXX`) of the runs in an eval result, from their trace paths. */
export function scaffoldDirs(result) {
  const roots = new Set([os.tmpdir(), '/tmp', '/private/tmp'].map((d) => { try { return fs.realpathSync(d); } catch { return d; } }));
  const dirs = new Set();
  for (const c of result?.cases ?? []) {
    for (const runs of Object.values(c.arms ?? {})) {
      for (const r of runs ?? []) {
        if (!r.tracePath) continue;
        const dir = path.dirname(path.dirname(r.tracePath)); // <tmp>/e-XXXX/out/trace.jsonl
        if (/^e-[A-Za-z0-9]+$/.test(path.basename(dir)) && roots.has(path.dirname(dir))) dirs.add(dir);
      }
    }
  }
  return [...dirs];
}

/**
 * Delete a kept scaffold dir. `--keep-temp` leaves it read-only with a mode-000 `sealed/` inside,
 * so directories get u+rwx back before the recursive delete.
 */
export function removeScaffold(dir) {
  const open = (p) => {
    let st;
    try { st = fs.lstatSync(p); } catch { return; }
    if (!st.isDirectory()) return;
    fs.chmodSync(p, 0o700);
    for (const e of fs.readdirSync(p)) open(path.join(p, e));
  };
  open(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}

export function buildVerdict({ state, levels, previous, baseline, claudeVersion, now = new Date() }) {
  const merged = { ...(previous?.hash === state.hash ? previous.levels : {}), ...levels };
  const perCase = {};
  for (const l of LEVEL_ORDER) {
    for (const [name, c] of Object.entries(merged[l]?.cases ?? {})) perCase[name] = { level: l, ...c };
  }
  const check = checkVerdict({ levels: merged }, state.levels);
  return {
    version: 1,
    hash: state.hash,
    sha: state.head,
    base: state.base,
    mergeBase: state.mergeBase,
    files: state.files,
    required: state.levels,
    levels: merged,
    perCase,
    verdict: check.ok ? 'PASS' : 'FAIL',
    missing: check.missing,
    failedLevels: check.failed,
    costWarnings: costWarnings(perCase, baseline),
    claudeVersion,
    date: now.toISOString(),
  };
}

export function formatReport(v) {
  const L = [];
  L.push(`# Eval gate: ${v.verdict}`, '');
  L.push(`- hash \`${v.hash.slice(0, 16)}\` · commit \`${v.sha.slice(0, 10)}\` · base ${v.base.ref} · ${v.date}`);
  L.push(`- changed behavior files (${v.files.length}): ${v.files.slice(0, 12).map((f) => `\`${f}\``).join(', ')}${v.files.length > 12 ? ', …' : ''}`);
  L.push(`- required levels: ${v.required.join(', ')}`, '');
  L.push('| Level | Verdict | Cases | Eval cost | Date |', '|---|---|---|---|---|');
  for (const l of LEVEL_ORDER) {
    const x = v.levels[l];
    if (!x) { if (v.required.includes(l)) L.push(`| ${l} | MISSING | — | — | — |`); continue; }
    L.push(`| ${l} | ${x.verdict} | ${Object.keys(x.cases).length} | ${x.costUsd != null ? `$${x.costUsd.toFixed(2)}` : '—'} | ${x.date} |`);
  }
  L.push('', '| Case | Level | Pass | Median cost | Median latency |', '|---|---|---|---|---|');
  for (const [n, c] of Object.entries(v.perCase)) {
    L.push(`| ${n} | ${c.level} | ${c.pass ? 'yes' : 'NO'} (${Math.round(c.passRate * 100)}% of ${c.runs}) | $${c.medCost.toFixed(3)} | ${c.medLatency}s |`);
  }
  const reasons = LEVEL_ORDER.flatMap((l) => (v.levels[l]?.reasons ?? []).map((r) => `${l}: ${r}`));
  if (reasons.length) L.push('', '## Failures', '', ...reasons.map((r) => `- ${r}`));
  if (v.missing.length) L.push('', `Missing levels: ${v.missing.join(', ')} — run \`node evals/_tools/gate-run.mjs --levels ${v.missing.join(',')}\`.`);
  L.push('', '## Cost warnings (do not block)', '', v.costWarnings.length ? v.costWarnings.map((w) => `- ${w.message}`).join('\n') : 'none');
  return L.join('\n') + '\n';
}

// ---------- main ----------

function claudeVersion() {
  try { return execFileSync('claude', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}

function runLevel(level, { repo, dir, o }) {
  const levelDir = path.join(dir, level);
  fs.rmSync(levelDir, { recursive: true, force: true });
  fs.mkdirSync(levelDir, { recursive: true });
  const jsonFile = path.join(levelDir, 'result.json');
  const summaryFile = path.join(levelDir, 'summary.json');
  const args = evalArgs(level, { jsonFile, outDir: levelDir, model: o.model, maxCost: o.maxCost });
  console.log(`\n▶ ${level}: claude ${args.join(' ')}\n`);
  const r = spawnSync('claude', args, { cwd: repo, stdio: 'inherit' });
  if (r.error) throw new Error(`cannot start claude: ${r.error.message}`);
  if (!fs.existsSync(jsonFile)) {
    return { verdict: 'FAIL', reasons: [`claude plugin eval exited ${r.status} without writing ${jsonFile}`], cases: {}, costUsd: null, evalExit: r.status, date: new Date().toISOString() };
  }
  const result = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const rep = spawnSync(process.execPath, [path.join(TOOLS_DIR, 'cost-report.mjs'), jsonFile, '--json', summaryFile], { cwd: repo, encoding: 'utf8' });
  process.stdout.write(rep.stdout ?? '');
  if (rep.status !== 0) throw new Error(`cost-report failed: ${rep.stderr}`);
  const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'))[0];
  const lv = levelVerdict({ summary, evalExit: r.status, partial: result.partial });
  const cases = Object.fromEntries(Object.entries(summary.cases).map(([n, c]) => [n, {
    pass: c.passRate === 1 && !c.errors.length, passRate: c.passRate, runs: c.runs, medCost: c.medCost, medLatency: c.medLatency,
  }]));
  if (!o.keepTraces) {
    for (const d of scaffoldDirs(result)) {
      try { removeScaffold(d); } catch (e) { console.warn(`warning: could not delete ${d} (${e.message})`); }
    }
  }
  return { ...lv, cases, costUsd: result.costUsd ?? null, evalExit: r.status, resultFile: path.relative(repo, jsonFile), date: new Date().toISOString() };
}

function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); return 2; }
  let state;
  try { state = behaviorState({ repo: process.cwd(), base: o.base }); } catch (e) { console.error(`eval gate: ${e.message}`); return 1; }
  const { repo } = state;

  if (!state.levels.length) {
    console.log(`No behavior changes against ${state.base.ref} (merge-base ${state.mergeBase.slice(0, 10)}): the gate needs no verdict.`);
    return 0;
  }
  const levels = o.levels ?? state.levels;
  console.log(`eval gate · hash ${state.hash.slice(0, 16)} · ${state.files.length} changed behavior file(s) · required: ${state.levels.join(', ')} · running: ${levels.join(', ')}`);
  if (state.dirty.length) {
    console.log(`note: uncommitted behavior changes (${state.dirty.join(', ')}). The verdict covers them; a push is allowed once they are committed as they are.`);
  }
  if (o.dryRun) {
    for (const l of levels) console.log(`  claude ${evalArgs(l, { jsonFile: '<result.json>', outDir: '<dir>', model: o.model, maxCost: o.maxCost }).join(' ')}`);
    return 0;
  }

  const dir = runDir(repo, state.hash);
  const results = {};
  for (const l of LEVEL_ORDER.filter((x) => levels.includes(x))) {
    try { results[l] = runLevel(l, { repo, dir, o }); } catch (e) { console.error(`eval gate: ${l} broke: ${e.message}`); return 1; }
  }

  let baseline = null;
  const bp = path.join(repo, BASELINE_REL);
  if (fs.existsSync(bp)) baseline = JSON.parse(fs.readFileSync(bp, 'utf8'));
  const v = buildVerdict({ state, levels: results, previous: readVerdict(repo, state.hash), baseline, claudeVersion: claudeVersion() });

  const jsonPath = verdictPath(repo, state.hash);
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
  fs.writeFileSync(jsonPath, JSON.stringify(v, null, 2) + '\n');
  const md = formatReport(v);
  fs.writeFileSync(verdictPath(repo, state.hash, 'md'), md);
  console.log('\n' + md);
  console.log(`Verdict: ${path.relative(repo, jsonPath)}`);

  try {
    const after = behaviorState({ repo, base: o.base });
    if (after.hash !== state.hash) console.log('⚠ behavior files changed while the evals ran: this verdict is for the state at the start, not the current one.');
  } catch { /* reported above if it matters */ }
  return v.verdict === 'PASS' ? 0 : 3;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
