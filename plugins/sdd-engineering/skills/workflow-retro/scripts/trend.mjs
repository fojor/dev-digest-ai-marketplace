#!/usr/bin/env node
// workflow-retro trend: upserts this run into <features_dir>/retros.md — one row in "Runs", one row per role in
// "Roles by run" — and regenerates the "Aggregates" section (first-pass rate, medians, model fit, prompt versions).
// Run it after the retro is written, so --escapes and --applied carry your judgement, not only the raw counts.
// Usage: node trend.mjs <out-dir> [--escapes <n>] [--verdict <PASS|FAIL|INCOMPLETE>] [--applied P1,P3] [--file <retros.md>] [--features-dir <dir>] [--dry-run]
// --applied defaults to <out>/applied.json (written by apply.mjs); --escapes defaults to the raw candidates of escapes.json, shown as 'n?'.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, TREND_FILE, RUN_COLS, ROLE_COLS, readTrend, parseN, fmtN, pct, fitSeq } from './lib.mjs';

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const outDir = argv[0];
if (!outDir || !fs.existsSync(path.join(outDir, 'data.json'))) { console.error('usage: node trend.mjs <out-dir with data.json> [--escapes n] [--verdict V] [--applied P1,P2] [--file f] [--dry-run]'); process.exit(2); }
const file = opt('--file') ? path.resolve(opt('--file')) : TREND_FILE;
const d = JSON.parse(fs.readFileSync(path.join(outDir, 'data.json'), 'utf8'));
let escapes = opt('--escapes');
if (escapes === null && fs.existsSync(path.join(outDir, 'escapes.json'))) {
  const e = JSON.parse(fs.readFileSync(path.join(outDir, 'escapes.json'), 'utf8'));
  escapes = `${e.items.filter((i) => i.attributable).length}?`; // raw candidates, '?' = not judged yet
}
const n = d.norm;
const date = new Date(d.agents[0]?.start ?? d.totals.start).toISOString().slice(0, 10);
const runId = `${date}·${n.feature ?? 'run'}·${(d.sessions[0]?.id ?? '').slice(0, 8)}`;
const dur = (ms) => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m` : `${m}m`; };

const runRow = {
  Run: runId, Date: date, Feature: n.feature ?? '—', Branch: n.branch ?? '—', Prompts: n.agentsRev ?? '—', Agents: d.totals.agents,
  Turns: d.totals.turns, 'Input processed': fmtN(d.totals.processed), 'Tokens/AC': n.tokensPerAC ? fmtN(n.tokensPerAC) : '—',
  'Agent tok/line': n.tokensPerLine ? fmtN(n.tokensPerLine) : '—', 'Fix agents': n.fixAgents, 'Fix share': pct(n.fixTokens, d.agents.reduce((a, x) => a + x.tokens.processed, 0)),
  'After-run share': pct(n.afterRunTokens, d.totals.processed), 'First pass': n.firstPass ? 'yes' : 'no',
  Verdict: opt('--verdict') ?? (n.verdictFinal ? `${n.verdictFirst}→${n.verdictFinal}` : '—'), Escapes: escapes ?? '—',
  'Hook denials': d.hookChecks.length, Wall: dur(d.totals.end - d.totals.start),
  'Applied proposals': opt('--applied') ?? (fs.existsSync(path.join(outDir, 'applied.json')) ? JSON.parse(fs.readFileSync(path.join(outDir, 'applied.json'), 'utf8')).join(',') || '—' : '—'),
};
const roleRows = [];
const groups = {};
for (const a of d.agents) (groups[`${a.type}|${a.model}|${a.prompt?.rev ?? '—'}`] ??= []).push(a);
for (const [k, list] of Object.entries(groups)) {
  const [role, model, rev] = k.split('|');
  roleRows.push({ Run: runId, Role: role, Model: model.replace('claude-', ''), 'Prompt rev': rev, Agents: list.length,
    Turns: list.reduce((s, a) => s + a.turns, 0), 'Input processed': fmtN(list.reduce((s, a) => s + a.tokens.processed, 0)),
    Easy: list.filter((a) => a.fit === 'easy').length, Hard: list.filter((a) => a.fit === 'hard').length, 'Hard (size)': list.filter((a) => a.fit === 'hard (size)').length, 'Turn limits': list.filter((a) => a.turnLimit).length });
}

const hist = readTrend(file);
const runs = [...hist.runs.filter((r) => r.Run !== runId), runRow].sort((a, b) => a.Run.localeCompare(b.Run));
const roles = [...hist.roles.filter((r) => r.Run !== runId), ...roleRows].sort((a, b) => a.Run.localeCompare(b.Run) || a.Role.localeCompare(b.Role));

// ---------- aggregates ----------
const median = (xs) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : NaN; };
const last = (xs, k) => xs.slice(-k);
const fp = (rs) => `${rs.filter((r) => r['First pass'] === 'yes').length}/${rs.length}`;
const A = [];
A.push(`- First-pass rate: ${fp(runs)} runs (last 5: ${fp(last(runs, 5))}).`);
A.push(`- Median tokens per AC: ${fmtN(median(runs.map((r) => parseN(r['Tokens/AC']))))} (last 5: ${fmtN(median(last(runs, 5).map((r) => parseN(r['Tokens/AC']))))}).`);
A.push(`- Median fix share: ${median(runs.map((r) => parseFloat(r['Fix share'])))}% · median after-run share: ${median(runs.map((r) => parseFloat(r['After-run share'])))}%.`);
A.push(`- Escapes (judged, in agent files): ${runs.map((r) => r.Escapes).join(' · ')}.`, '');
A.push('### Model fit by role (all runs)', '');
A.push('Sequence: E easy · n normal · H hard by quality (re-launch, ≥ 3 errors) · S hard by size only (turn limit, ≥ 90% turns, peak ≥ 180K). Signal: opus role easy in its last 3 → try sonnet; sonnet role H in half of its last 4 → opus or a better prompt; S in half, or 2+ turn limits → narrow the scope / more turns. proposals.mjs acts on this.', '');
A.push(`| Role | Model | Agents | Easy | Hard | Turn limits | Last 4 (newest last) | Signal |`, '| --- | --- | --- | --- | --- | --- | --- | --- |');
const fit = {};
for (const r of roles) (fit[`${r.Role}|${r.Model}`] ??= []).push(r);
for (const [k, list] of Object.entries(fit)) {
  const [role, model] = k.split('|');
  const sum = (c) => list.reduce((s, r) => s + (Number(r[c]) || 0), 0);
  const seq = list.flatMap(fitSeq);
  const l4 = last(seq, 4);
  // H = hard by quality (model signal), S = hard by size only (scope signal), E = easy, n = normal
  const signal = /opus/.test(model) && seq.length >= 3 && last(seq, 3).every((x) => x === 'E') ? 'try sonnet'
    : /sonnet|haiku/.test(model) && l4.length >= 2 && l4.filter((x) => x === 'H').length >= l4.length / 2 ? 'opus or a better prompt' : sum('Turn limits') >= 2 || l4.filter((x) => x === 'S').length >= l4.length / 2 ? 'narrow scope / more turns'
    : seq.length < 3 ? 'not enough runs' : 'keep';
  A.push(`| ${role} | ${model} | ${sum('Agents')} | ${sum('Easy')} | ${sum('Hard') + sum('Hard (size)')} | ${sum('Turn limits')} | ${l4.join(' ') || '—'} | ${signal} |`);
}
A.push('', '### Prompt versions by role (A/B)', '');
A.push('Compare rows of the same role: a new prompt rev should lower turns or input per agent, or the hard count, without more escapes.', '');
A.push('| Role | Prompt rev | Runs | Agents | Turns / agent | Input / agent | Hard |', '| --- | --- | --- | --- | --- | --- | --- |');
const pv = {};
for (const r of roles) (pv[`${r.Role}|${r['Prompt rev']}`] ??= []).push(r);
for (const [k, list] of Object.entries(pv).sort()) {
  const [role, rev] = k.split('|');
  const ag = list.reduce((s, r) => s + Number(r.Agents), 0);
  A.push(`| ${role} | ${rev} | ${new Set(list.map((r) => r.Run)).size} | ${ag} | ${Math.round(list.reduce((s, r) => s + Number(r.Turns), 0) / ag)} | ${fmtN(list.reduce((s, r) => s + parseN(r['Input processed']), 0) / ag)} | ${list.reduce((s, r) => s + Number(r.Hard), 0)} |`);
}

const table = (cols, rows) => [`| ${cols.join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${cols.map((c) => String(r[c] ?? '—')).join(' | ')} |`)];
const out = [
  '# Workflow retros — trend', '',
  'One row per multi-agent run, written by `/sdd-engineering:workflow-retro` (its `scripts/trend.mjs`). Re-running the retro of a run',
  'replaces its rows. Columns: **Prompts** = the sdd-engineering plugin version (+ the last commit to the project’s own agents / skills) at the run; **Tokens/AC** = all input processed ÷ ACs in the spec;',
  '**Agent tok/line** = agents\' input ÷ lines they wrote; **Fix share** = tokens of fix / re-verify agents; **After-run share** = orchestrator tokens after the',
  'last agent (rework); **Escapes** = defects found after the run in agent-written files (`n?` = raw candidates, not judged); **Applied proposals** = retro',
  'proposals applied after this run (their effect shows in the next rows).', '',
  '## Runs', '', ...table(RUN_COLS, runs), '',
  '## Roles by run', '', ...table(ROLE_COLS, roles), '',
  '## Aggregates', '', 'Regenerated on every run — do not edit by hand.', '', ...A, '',
].join('\n');
if (argv.includes('--dry-run')) { console.log(out); process.exit(0); }
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, out);
console.log(`trend: ${file.startsWith(ROOT + '/') ? path.relative(ROOT, file) : file} · ${runs.length} run(s) · this run ${runId}`);
