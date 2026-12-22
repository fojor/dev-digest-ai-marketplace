#!/usr/bin/env node
// workflow-retro proposals: turns the measurable signals of a run into ready-to-apply changes, each with
// evidence, the trend metric it should move, a structured op (applied by apply.mjs) and a patch preview.
//   hook denials (replayed, still denied) → allowlist patch + test row (safe read-only programs)
//                                         → prompt line in the agent definition (anything else)
//   turn limit                            → maxTurns ×1.5 in the agent frontmatter
//   model fit (trend history + this run)  → model: sonnet (opus role easy 3× in a row) / opus or more turns
//   preloaded skill never relevant        → drop it from the frontmatter skills:
//   Skill-tool loads never relevant       → prompt line: load a skill only for the steps it covers
//   code written through Bash             → prompt line: Edit/Write only
//   report > 20K chars                    → prompt line: cap the report
// Judgement-based proposals (missed ACs, briefs, plan template) are added by the model to proposals.json in the
// same op format (see SKILL.md). A proposal on a file of an installed plugin (agent, hook, skill) cannot be applied in
// the project — the plugin cache is replaced on update — so it is marked `upstream` and kept as a patch for the
// plugin's repository. Usage: node proposals.mjs <out-dir> [--trend <retros.md>] [--features-dir <dir>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, PLUGIN_ROOT, frontmatter, agentFile, pluginOf, readTrend, TREND_FILE, applyOp, makePatch, replayHook, fmtN, oneLine, run, fitSeq } from './lib.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const outDir = argv[0];
if (!outDir || !fs.existsSync(path.join(outDir, 'data.json'))) { console.error('usage: node proposals.mjs <out-dir with data.json> [--trend <retros.md>]'); process.exit(2); }
const trendFile = argv.includes('--trend') ? path.resolve(argv[argv.indexOf('--trend') + 1]) : TREND_FILE;
const d = JSON.parse(fs.readFileSync(path.join(outDir, 'data.json'), 'utf8'));
const escapes = fs.existsSync(path.join(outDir, 'escapes.json')) ? JSON.parse(fs.readFileSync(path.join(outDir, 'escapes.json'), 'utf8')) : null;
const patchDir = path.join(outDir, 'proposals');
fs.rmSync(patchDir, { recursive: true, force: true });
fs.mkdirSync(patchDir, { recursive: true });

const proposals = [];
const covered = []; // signals whose fix is already in the files
// project files are repo-relative; plugin files stay absolute (they live outside the project)
const relp = (f) => (pluginOf(f) ? f : path.relative(ROOT, f));
const isUpstream = (f) => Boolean(pluginOf(path.resolve(ROOT, f))) || !path.resolve(ROOT, f).startsWith(ROOT + path.sep);
const read = (f) => fs.readFileSync(f, 'utf8');
function propose(p) {
  const id = `P${proposals.length + 1}`;
  // preview patch: all ops of this proposal applied to the current files
  const byFile = {};
  for (const op of p.ops) {
    const f = path.resolve(ROOT, op.file);
    byFile[op.file] = applyOp(byFile[op.file] ?? read(f), op);
  }
  const diff = Object.entries(byFile).map(([f, text]) => makePatch(path.resolve(ROOT, f), text, os.tmpdir()) ?? '').join('');
  const patch = path.join(patchDir, `${id}-${p.kind}.patch`);
  fs.writeFileSync(patch, diff);
  const upstream = p.ops.some((op) => isUpstream(op.file));
  const check = upstream ? 'upstream (plugin file — send the patch to the plugin repository)'
    : run('git', ['apply', '--check', patch]) !== null ? 'applies' : 'DOES NOT APPLY';
  proposals.push({ id, status: 'proposed', ...p, upstream, patch: path.relative(outDir, patch), applies: check });
}
const agentsOf = (type) => d.agents.filter((a) => a.type === type);
const pluginScripts = path.join(PLUGIN_ROOT, 'scripts');
const defOf = (type) => { const f = agentFile(type); return fs.existsSync(f) ? { file: relp(f), ...frontmatter(f) } : null; };
const date = new Date(d.agents[0]?.start ?? d.totals.start).toISOString().slice(0, 10);
const LESSONS = 'Lessons from workflow retros';

// ---------- 1. hook denials ----------
const SAFE_ADD = new Set(['nl', 'comm', 'column', 'fold', 'paste', 'od', 'xxd', 'hexdump', 'tac', 'rev', 'expand', 'unexpand',
  'md5', 'md5sum', 'shasum', 'sha1sum', 'sha256sum', 'cksum', 'which', 'date', 'seq', 'numfmt']);
const LINE = {
  xargs: { key: /xargs/, text: '`xargs` is denied: search with Grep/Glob, or list with `find … -name` and then Read the files.' },
  loop: { key: /\bloops?\b|`for`/, text: 'No shell loops (`for` / `while`): one command per call, or Grep/Glob over the files.' },
  cd: { key: /no `cd`|absolute paths/i, text: 'No `cd`: use absolute paths, `git -C <dir>` or the path arguments of Read/Grep/Glob.' },
  interp: { key: /interpreter|`python3?`|`awk`/, text: 'No interpreters (`python3`, `node`, `awk`, `perl`): read with Read/Grep and reason over the output yourself.' },
  redirect: { key: /redirect/i, text: 'No output redirection (`>`, `>>`, `tee`): read command output directly; shorten it with `| tail -n 40`.' },
  subst: { key: /subshell|\$\(/, text: 'No `$( )`, backticks, `( … )` subshells or `$?` probes: run each check as its own command and read its exit status from the result.' },
  checks: { key: /exact (check )?commands|Verification table/i, text: 'Run checks only in the forms the hook allows (its header lists them) — copy the commands from the plan\'s Verification table, without extra flags or wrappers.' },
};
function classify(reason) {
  const prog = reason.match(/'([^']+)' is not in the read-only allowlist/)?.[1];
  if (prog && SAFE_ADD.has(prog)) return { cls: 'allow', prog };
  if (prog === 'xargs') return { cls: 'xargs' };
  if (['for', 'while', 'do', 'done', 'if', 'then', 'fi'].includes(prog)) return { cls: 'loop' };
  if (prog === 'cd') return { cls: 'cd' };
  if (['python', 'python3', 'node', 'awk', 'perl', 'bash', 'sh', 'zsh', 'ruby'].includes(prog)) return { cls: 'interp' };
  if (/redirection/i.test(reason)) return { cls: 'redirect' };
  if (/substitution|subshell|\$\?/i.test(reason)) return { cls: 'subst' };
  if (/may run only|documented checks|not allowed for|flag/i.test(reason)) return { cls: 'checks' };
  return { cls: 'other', prog };
}
const live = d.hookChecks.filter((h) => !h.fixedSince && h.hook);
const fixedNow = d.hookChecks.filter((h) => h.fixedSince);
if (fixedNow.length) covered.push(`${fixedNow.length} hook denial(s) are allowed by today's hooks (fixed after the run): ${[...new Set(fixedNow.map((h) => h.agent))].join(', ')}`);

// 1a. safe programs → allowlist patch, verified by replaying the denied commands through a patched copy of the hooks
const allowProgs = [...new Set(live.map((h) => classify(h.reasonNow)).filter((c) => c.cls === 'allow').map((c) => c.prog))];
if (allowProgs.length) {
  // the read-only allowlist lives in this plugin's scripts/lib/shell.mjs; its table in tests/readonly-bash.test.mjs
  const hookSrc = path.join(pluginScripts, 'lib', 'shell.mjs');
  const testSrc = path.join(PLUGIN_ROOT, 'tests', 'readonly-bash.test.mjs');
  const setLine = fs.existsSync(hookSrc) ? read(hookSrc).split('\n').find((l) => /'git',\s*$/.test(l)) ?? null : null;
  if (setLine && fs.existsSync(testSrc)) {
    const ops = [{ file: hookSrc, type: 'replace', old: `${setLine}\n`, new: `${setLine}\n  ${allowProgs.map((p) => `'${p}'`).join(', ')},\n` }];
    // replay through a patched temp copy
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-hooks-'));
    fs.cpSync(pluginScripts, tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'lib', 'shell.mjs'), applyOp(read(hookSrc), ops[0]));
    const cmds = live.filter((h) => allowProgs.includes(classify(h.reasonNow).prog));
    const after = cmds.map((h) => ({ ...h, after: replayHook({ ...h.hook, cmd: h.hook.cmd.split(pluginScripts).join(tmp) }, h.command) }));
    fs.rmSync(tmp, { recursive: true, force: true });
    const testCases = [...new Set([...allowProgs.map((p) => `${p} README.md`), ...after.filter((h) => !h.after).map((h) => h.command)])];
    ops.push({ file: testSrc, type: 'replace', old: 'const ALLOW = [\n', new: `const ALLOW = [\n  // workflow-retro ${date}: read-only programs agents reached for\n${testCases.map((c) => `  ${JSON.stringify(c)},`).join('\n')}\n` });
    propose({ kind: 'hook-allowlist', priority: 'high', target: `${hookSrc} (+ test)`, title: `Allow read-only ${allowProgs.join(', ')} in the Bash hooks`,
      change: `Add ${allowProgs.map((p) => `\`${p}\``).join(', ')} to READ_ONLY (used by readonly-bash and check-bash) and allow-table rows to the hook test.`,
      evidence: cmds.map((h) => `${h.agent}: \`${oneLine(h.command, 80)}\``).join('; '),
      effect: `Hook denials −${cmds.length}; ${after.filter((h) => h.after).length ? `${after.filter((h) => h.after).length} command(s) still denied for another reason (see the prompt-line proposal)` : 'every replayed command passes'}.`,
      metric: 'Hook denials', verify: `node --test '${path.join(PLUGIN_ROOT, 'tests')}/*.test.mjs'`, ops });
  }
}

// 1b. everything else → one prompt proposal per agent definition, next to the line that describes its hook
const byType = {};
for (const h of live) { const c = classify(h.reasonNow); if (c.cls !== 'allow') (byType[h.type] ??= []).push({ ...h, ...c }); }
for (const [type, hs] of Object.entries(byType)) {
  const def = defOf(type);
  if (!def) continue;
  const classes = [...new Set(hs.map((h) => h.cls))];
  const lines = [], already = [];
  for (const cls of classes) {
    const spec = LINE[cls] ?? { key: /^$/, text: `Denied by the hook: ${oneLine(hs.find((h) => h.cls === cls).reasonNow, 140)} — use Read/Grep/Glob instead.` };
    if (spec.key.test(def.text)) already.push(cls); else lines.push(spec.text);
  }
  const label = { xargs: 'xargs', loop: 'shell loops', cd: 'cd', interp: 'interpreters', redirect: 'output redirection', subst: 'subshells / $( )', checks: 'check command forms' };
  if (already.length) covered.push(`${type}: the prompt already forbids ${already.map((c) => label[c] ?? c).join(', ')} — the agent still hit it (${hs.filter((h) => already.includes(h.cls)).length}×); consider making the rule more prominent`);
  if (!lines.length) continue;
  const hookName = def.fm.bashHook?.match(/([\w-]+\.mjs)/)?.[1];
  const anchorOk = hookName && def.text.split('\n---').slice(1).join('\n---').includes(hookName);
  const ops = anchorOk
    ? [{ file: def.file, type: 'insertAfterLine', anchor: hookName, text: lines.map((l) => `- ${l}`).join('\n') }]
    : lines.map((l) => ({ file: def.file, type: 'appendSection', heading: LESSONS, text: `- ${l}` }));
  propose({ kind: 'hook-prompt', priority: hs.length >= 2 ? 'high' : 'medium', target: def.file, title: `Tell ${type} what its Bash hook denies`,
    change: lines.join(' '), evidence: hs.map((h) => `${h.agent}: ${oneLine(h.reasonNow, 70)} — \`${oneLine(h.command, 60)}\``).join('; '),
    effect: `Hook denials −${hs.length} wasted turn(s) for ${type}.`, metric: 'Hook denials', verify: 'next retro: hook denials of this role', ops });
}

// ---------- 2. turn limits → maxTurns ----------
const limited = {};
for (const a of d.agents.filter((x) => x.turnLimit)) (limited[a.type] ??= []).push(a);
for (const [type, as] of Object.entries(limited)) {
  const def = defOf(type);
  if (!def?.fm.maxTurns) { covered.push(`${type} hit its turn limit but has no maxTurns in a definition file`); continue; }
  const cur = Number(def.fm.maxTurns);
  const next = Math.ceil((cur * 1.5) / 10) * 10;
  propose({ kind: 'max-turns', priority: 'high', target: def.file, title: `Raise ${type} maxTurns ${cur} → ${next}`,
    change: `maxTurns: ${next}. Also check its brief: a scoped brief (one stream, explicit stop condition) is the cheaper fix when the peak context is high.`,
    evidence: as.map((a) => `${a.label} stopped at its limit (${a.turns} turns, peak ${fmtN(a.tokens.peakContext)})`).join('; '),
    effect: 'Turn limits → 0 for this role; a partial report no longer needs a SendMessage continuation.', metric: 'Roles by run → Turn limits', verify: 'next retro',
    ops: [{ file: def.file, type: 'replace', old: `\nmaxTurns: ${def.fm.maxTurns}\n`, new: `\nmaxTurns: ${next}\n` }] });
}

// ---------- 3. model fit from the trend history + this run ----------
const hist = readTrend(trendFile);
const runId = `${date}·${d.norm.feature ?? 'run'}·${(d.sessions[0]?.id ?? '').slice(0, 8)}`;
// chronological per role × model: history rows (run ids start with the date) with this run in its place
const letter = (a) => ({ easy: 'E', hard: 'H', 'hard (size)': 'S' })[a.fit] ?? 'n';
const entries = [...hist.roles.filter((x) => x.Run !== runId).map((r) => ({ run: r.Run, key: `${r.Role}|${r.Model}`, seq: fitSeq(r) })),
  ...d.agents.map((a) => ({ run: runId, key: `${a.type}|${a.model.replace('claude-', '')}`, seq: [letter(a)] }))].sort((x, y) => x.run.localeCompare(y.run));
const seqs = {};
for (const e of entries) (seqs[e.key] ??= []).push(...e.seq);
const runEscapes = escapes ? escapes.items.filter((i) => i.attributable).length : 0;
for (const [k, seq] of Object.entries(seqs)) {
  const [type, model] = k.split('|');
  const def = defOf(type);
  if (!def?.fm.model) continue;
  const last3 = seq.slice(-3), last4 = seq.slice(-4);
  if (/opus/.test(model) && def.fm.model === 'opus' && last3.length === 3 && last3.every((x) => x === 'E')) {
    if (/verifier|reviewer/.test(type) && runEscapes) { covered.push(`${type} is easy on opus, but this run has ${runEscapes} escape candidate(s): not downgrading a judge`); continue; }
    propose({ kind: 'model-down', priority: 'medium', target: def.file, title: `Try ${type} on sonnet`,
      change: 'model: sonnet for the next 2 runs; revert when the role turns hard or an escape is attributed to it.',
      evidence: `last ${last3.length} ${type} agents on opus were all easy (${seq.join(' ')})`, effect: 'Same work on a cheaper model; watch Hard and Escapes in retros.md.',
      metric: 'Model fit by role', verify: 'next 2 retros', ops: [{ file: def.file, type: 'replace', old: '\nmodel: opus\n', new: '\nmodel: sonnet\n' }] });
  }
  const hard = last4.filter((x) => x === 'H').length;
  const sizeOnly = last4.filter((x) => x === 'S').length;
  if (sizeOnly >= Math.max(1, last4.length / 2) && !limited[type]) covered.push(`${type}: ${sizeOnly} of its last ${last4.length} agents were too big (turns or context), not failing — a scope fix (smaller streams, tighter brief), not a model change; judge it in the retro (${seq.join(' ')})`);
  if (/sonnet|haiku/.test(model) && def.fm.model !== 'opus' && last4.length >= 2 && hard >= last4.length / 2 && !limited[type]) {
    propose({ kind: 'model-up', priority: 'medium', target: def.file, title: `Move ${type} to opus (or narrow its scope)`,
      change: 'model: opus — or first a prompt fix for what made them fail (see their errors in the digest).',
      evidence: `${hard} of the last ${last4.length} ${type} agents were hard by quality: re-launched or ≥ 3 errors (${seq.join(' ')})`, effect: 'Fewer hard runs / fix rounds for this role.',
      metric: 'Model fit by role', verify: 'next 2 retros', ops: [{ file: def.file, type: 'replace', old: `\nmodel: ${def.fm.model}\n`, new: '\nmodel: opus\n' }] });
  }
}

// ---------- 4. skills ----------
const preUnused = {};
for (const a of d.agents) for (const s of a.skillCost.filter((x) => x.how === 'preload' && x.used === 'no matching file')) (preUnused[`${a.type}|${s.skill}`] ??= []).push({ a, s });
for (const [k, list] of Object.entries(preUnused)) {
  const [type, skill] = k.split('|');
  const def = defOf(type);
  const line = def?.raw.split('\n').find((l) => l.trim() === `- ${skill}`);
  if (!line) continue;
  const replay = list.reduce((x, { s }) => x + (s.replay ?? 0), 0);
  const usedElsewhere = d.agents.some((a) => a.type === type && a.skillCost.some((s) => s.skill === skill && s.used === 'used'));
  if (usedElsewhere) continue;
  propose({ kind: 'skill-preload', priority: replay >= 100_000 ? 'medium' : 'low', target: def.file, title: `Stop preloading ${skill} into ${type}`,
    change: `Remove \`${skill}\` from skills: — the agent can still load it with the Skill tool when a step touches its files. Confirm over one more run if the feature had no such files by design.`,
    evidence: list.map(({ a, s }) => `${a.label}: ${s.turnsCarried} turns carried, ≈${fmtN(s.replay)} replayed, 0 matching files`).join('; '),
    effect: `≈${fmtN(replay)} fewer replayed tokens per run of this role.`, metric: 'Input processed of the role', verify: 'next retro: skill cost table',
    ops: [{ file: def.file, type: 'removeLine', line }] });
}
const skillToolUnused = d.agents.flatMap((a) => a.skillCost.filter((s) => s.how === 'Skill' && s.used === 'no matching file').map((s) => ({ a, s })));
for (const type of [...new Set(skillToolUnused.map((x) => x.a.type))]) {
  const def = defOf(type);
  const list = skillToolUnused.filter((x) => x.a.type === type);
  const replay = list.reduce((x, { s }) => x + (s.replay ?? 0), 0);
  if (!def || replay < 50_000 || /only (for|when) the step/i.test(def.text)) continue;
  propose({ kind: 'skill-load', priority: 'low', target: def.file, title: `${type}: load a skill only for the steps it covers`,
    change: 'Load a skill with the Skill tool right before the first step whose files it covers, not all skills at the start.',
    evidence: list.map(({ a, s }) => `${a.label} ${s.skill} (≈${fmtN(s.replay)})`).join('; '), effect: `≈${fmtN(replay)} fewer replayed tokens.`,
    metric: 'Input processed of the role', verify: 'next retro: skill cost table',
    ops: [{ file: def.file, type: 'appendSection', heading: LESSONS, text: '- Load a skill with the Skill tool right before the first step whose files it covers — not every skill at the start; an unused skill is replayed on every later turn.' }] });
}

// ---------- 5. code written through Bash ----------
const bashWriters = {};
for (const a of d.agents.filter((x) => (x.bashWrites ?? []).length)) {
  const def = defOf(a.type);
  if (def && /^tools:.*\b(Edit|Write)\b/m.test(def.raw)) (bashWriters[a.type] ??= []).push(a);
}
for (const [type, as] of Object.entries(bashWriters)) {
  const def = defOf(type);
  if (/heredoc|cat >|inline python|(writing|changing|change) (any )?files? (only )?(with|through) (Bash|Edit)/i.test(def.text)) { covered.push(`${type}: the prompt already forbids writing through Bash, yet ${as.length} agent(s) did`); continue; }
  const files = as.reduce((x, a) => x + new Set(a.bashWrites).size, 0);
  propose({ kind: 'bash-writes', priority: 'high', target: def.file, title: `${type}: write code with Edit/Write, not Bash`,
    change: 'Edit files only with Edit/Write/MultiEdit — never `cat > file <<EOF`, `tee`, or python/node scripts that rewrite files.',
    evidence: as.map((a) => `${a.label}: ${new Set(a.bashWrites).size} file(s) via Bash`).join('; '),
    effect: `${files} file write(s) become visible to write-scope hooks and reviewable as Edit diffs; fewer whole-file rewrites.`,
    metric: 'Tools per transcript → of them via Bash', verify: 'next retro',
    ops: [{ file: def.file, type: 'appendSection', heading: LESSONS, text: '- Change files only with Edit / Write / MultiEdit — never `cat > file <<EOF`, `tee`, or a python/node script that rewrites a file: those bypass the write-scope hooks and leave no reviewable diff.' }] });
}

// ---------- 6. oversized reports ----------
const big = {};
for (const a of d.agents.filter((x) => x.report && x.report.length > 20_000)) (big[a.type] ??= []).push(a);
for (const [type, as] of Object.entries(big)) {
  const def = defOf(type);
  if (!def || /under ~?\d+K characters|report.*≤ ?\d+K/i.test(def.text)) continue;
  propose({ kind: 'report-size', priority: 'low', target: def.file, title: `${type}: cap the final report`,
    change: 'Final report ≤ ~8K characters: verdict/status, the table, open items. Long evidence goes into the file the agent writes, not into the report.',
    evidence: as.map((a) => `${a.label}: ${fmtN(a.report.length)} chars`).join('; '),
    effect: 'The orchestrator re-reads every report on each later turn: a smaller report lowers its context for the rest of the run.',
    metric: 'Input processed (main while agents ran)', verify: 'next retro: Report column',
    ops: [{ file: def.file, type: 'appendSection', heading: LESSONS, text: '- Keep the final report under ~8K characters: status or verdict, the main table, open items. Put long evidence in the file you write, not in the report — the caller re-reads the report on every later turn.' }] });
}

// ---------- write ----------
const L = ['# Proposals', ''];
L.push(`Run: ${runId} · generated ${new Date().toISOString().slice(0, 16)} · apply with \`node ${path.join(SCRIPT_DIR, 'apply.mjs')} ${outDir} P1 P3 …\` (proposals marked upstream are patches for the plugin repository, not applied here)`, '');
L.push('Each proposal is a ready change: a structured op in proposals.json (applied in order, so proposals on one file do not conflict) and a patch preview in proposals/. Add your own judgement-based proposals to proposals.json in the same op format.', '');
if (proposals.length) {
  L.push('| ID | Priority | Kind | Target | Proposal | Evidence | Expected effect (metric) | Patch |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const p of proposals) L.push(`| ${p.id} | ${p.priority} | ${p.kind} | \`${p.target}\` | **${p.title}.** ${p.change} | ${p.evidence.replace(/\|/g, '\\|')} | ${p.effect} (${p.metric}) | ${p.patch} (${p.applies}) |`);
} else L.push('No script-generated proposals for this run.');
L.push('');
if (covered.length) L.push('## Already covered or not proposed', '', ...covered.map((c) => `- ${c}`), '');
fs.writeFileSync(path.join(outDir, 'proposals.md'), L.join('\n'));
fs.writeFileSync(path.join(outDir, 'proposals.json'), JSON.stringify({ run: runId, proposals }, null, 1));
console.log(`proposals: ${path.join(outDir, 'proposals.md')} · ${proposals.length} proposal(s)${proposals.some((p) => p.applies !== 'applies') ? ' · SOME DO NOT APPLY' : ''} · ${covered.length} already covered`);
