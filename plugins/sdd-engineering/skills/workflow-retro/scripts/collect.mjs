#!/usr/bin/env node
// workflow-retro collector: reads Claude Code session transcripts (main session + subagents/*.jsonl)
// and writes a compact digest of a multi-agent run: tokens, order, timeline, tools, errors, duplicated
// reads/commands, normalized metrics, prompt versions, model fit, skill cost, replayed hook denials,
// briefs and reports. Read-only on the transcripts and the repo; no dependencies.
//
// Usage:
//   node collect.mjs [<session-id | path/to/session.jsonl> ...] [--session <id>]... [--slug <slug>]
//                    [--feature <slug>] [--since ISO] [--until ISO] [--out <dir>] [--project-dir <dir>] [--keep-retro]
//                    [--features-dir <dir>] [--skill-map <file>]
//   no session and no --slug → the most recently modified session of this project (the current one)
//   --slug <slug>    → every session whose main transcript mentions <features-dir>/<slug>/ (also sets --feature)
//   --features-dir   → the features folder (plugin setting features_dir, default docs/features)
//   --skill-map      → optional JSON mapping skills to the files they cover (see lib.mjs skillMatchers)
//   --feature <slug> → the feature whose spec.md gives the AC count (no session discovery)
//   --since/--until  → time window (local ISO ok, e.g. 2026-12-01T19:00); agents outside it are dropped
//   --keep-retro     → don't cut the main session at the /workflow-retro invocation
//
// Output: <out>/digest.md, <out>/data.json, <out>/briefs/*.md, <out>/reports/*.md; prints the paths.
// Next: node proposals.mjs <out>  ·  node escapes.mjs <out>  ·  node trend.mjs <out>

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ROOT, FEATURES_DIR, PLUGIN_ROOT, fmtN, pct, oneLine, frontmatter, agentFile, skillFile, skillMatchers, revAt, replayHook,
  bashHookFor, git, iso,
} from './lib.mjs';

// ---------- args ----------
const argv = process.argv.slice(2);
const opts = { sessions: [], slug: null, feature: null, out: null, projectDir: null, keepRetro: false, since: -Infinity, until: Infinity };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--slug') opts.slug = argv[++i];
  else if (a === '--feature') opts.feature = argv[++i];
  else if (a === '--session') opts.sessions.push(argv[++i]);
  else if (a === '--out') opts.out = argv[++i];
  else if (a === '--project-dir') opts.projectDir = argv[++i];
  else if (a === '--keep-retro') opts.keepRetro = true;
  else if (a === '--features-dir' || a === '--skill-map' || a === '--base-branch') i++; // read by lib.mjs
  else if (a === '--since') opts.since = Date.parse(argv[++i]);
  else if (a === '--until') opts.until = Date.parse(argv[++i]);
  else if (a === '-h' || a === '--help') { usage(); process.exit(0); }
  else if (a.startsWith('--')) { console.error(`unknown option ${a}`); usage(); process.exit(2); }
  else opts.sessions.push(a);
}
function usage() {
  console.log('node collect.mjs [<session-id|path.jsonl> ...] [--session <id>] [--slug <slug>] [--feature <slug>] [--since ISO] [--until ISO] [--out <dir>] [--project-dir <dir>] [--keep-retro] [--features-dir <dir>] [--skill-map <file>]');
}
if (Number.isNaN(opts.since) || Number.isNaN(opts.until)) fail('--since/--until: not a date');
const feature = opts.feature ?? opts.slug;

const projectDir = opts.projectDir
  ?? path.join(os.homedir(), '.claude', 'projects', ROOT.replace(/[^a-zA-Z0-9]/g, '-'));
if (!fs.existsSync(projectDir)) fail(`no transcript folder ${projectDir} (run from the repo root or pass --project-dir)`);

// ---------- session selection ----------
const allMain = fs.readdirSync(projectDir)
  .filter((f) => f.endsWith('.jsonl'))
  .map((f) => ({ id: f.slice(0, -6), file: path.join(projectDir, f), mtime: fs.statSync(path.join(projectDir, f)).mtimeMs }))
  .sort((a, b) => a.mtime - b.mtime);

let selected;
if (opts.sessions.length) {
  selected = opts.sessions.map((s) => {
    if (s.endsWith('.jsonl') && fs.existsSync(s)) return { id: path.basename(s, '.jsonl'), file: path.resolve(s) };
    const hit = allMain.find((m) => m.id === s || m.id.startsWith(s));
    if (!hit) fail(`session ${s} not found in ${projectDir}`);
    return hit;
  });
} else if (opts.slug) {
  const needle = `${FEATURES_DIR}/${opts.slug}/`;
  selected = allMain.filter((m) => fs.readFileSync(m.file, 'utf8').includes(needle));
  if (!selected.length) fail(`no session mentions ${needle}`);
} else {
  selected = [allMain.at(-1)];
}

// ---------- helpers ----------
function fail(msg) { console.error(`workflow-retro: ${msg}`); process.exit(1); }
function readJsonl(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* partial line of a live session */ }
  }
  return out;
}
const blocks = (r) => (Array.isArray(r?.message?.content) ? r.message.content : []);
function textOf(r) {
  const c = r?.message?.content;
  if (typeof c === 'string') return c;
  return blocks(r).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
}
function resultText(b) {
  if (typeof b.content === 'string') return b.content;
  if (Array.isArray(b.content)) return b.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  return '';
}
const ts = (r) => (r?.timestamp ? Date.parse(r.timestamp) : NaN);
const fmtDur = (ms) => {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000); const m = Math.floor(s / 60); const h = Math.floor(m / 60);
  return h ? `${h}h${String(m % 60).padStart(2, '0')}m` : m ? `${m}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};
const hhmm = (t) => new Date(t).toTimeString().slice(0, 8);
const rel = (p) => (p && p.startsWith(ROOT + '/') ? p.slice(ROOT.length + 1) : p);
const normCmd = (c) => oneLine(c, 400).replace(/\s*2>&1\s*\|\s*tail -n?\s*\d+\s*$/, '');
const lineCount = (s) => (s ? String(s).split('\n').length : 0);
// What a Bash command reads and writes, with `cd` tracked: read commands (cat/sed -n/head/tail/nl/less/wc),
// writes by redirect (`> f`, `>> f`, `tee f`) and by python/node heredoc scripts (open(p,'w'), writeFileSync).
// Agents often edit code this way, which bypasses Edit/Write (and the write-scope hooks), so it is counted apart.
function shellOps(cmd) {
  const reads = [], writes = [];
  let lines = 0;
  const bodies = [];
  const stripped = cmd.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2\s*(?=\n|$)/g, (_, _q, _tag, rest, body) => { bodies.push(body); return `<<HEREDOC${bodies.length - 1}${rest}`; });
  let cwd = ROOT;
  // a write target must look like a path, not code (`x > 0`, `>=2`) or a shell variable (`$S/out.txt`)
  const pathLike = (f) => /^['"]?[\w@~.\/\[\]\\${}-]+['"]?$/.test(f) && /[A-Za-z]/.test(f) && (/\//.test(f) || /\.\w{1,5}['"]?$/.test(f));
  const vars = {};
  // unquote, unescape (\[repoId\] → [repoId]) and expand $VAR / ${VAR} set earlier in the same command; unresolved → null
  const clean = (f) => {
    const x = f.replace(/^['"]|['"]$/g, '').replace(/\\(.)/g, '$1').replace(/\$\{?(\w+)\}?/g, (m, v) => vars[v] ?? m).replace(/^~\//, `${os.homedir()}/`);
    return x.includes('$') ? null : x;
  };
  const abs = (f) => { const c = clean(f); return c === null ? null : path.resolve(cwd, c); };
  const inRepo = (f) => { const a = abs(f); const r = a && rel(a); return r && !r.startsWith('/') ? r : null; };
  for (const part0 of stripped.split(/&&|\|\||;|\n/)) {
    const part = part0.trim();
    // quoted text masked, so a '>' inside python -c "…" or awk '…' is not a redirect
    const masked = part.replace(/'[^']*'|"[^"]*"/g, (q) => '_'.repeat(q.length));
    const asg = part.match(/^(?:export\s+)?(\w+)=(\S+)$/);
    if (asg) { const v = clean(asg[2]); if (v !== null) vars[asg[1]] = v; continue; }
    const cd = part.match(/^cd\s+(\S+)$/);
    if (cd) { cwd = abs(cd[1]) ?? cwd; continue; }
    const rd = part.match(/^(cat|sed\s+-n\s+(?:'[^']*'|"[^"]*"|\S+)|head|tail|nl|less|wc)\s+([^<>|]*)$/);
    if (rd) for (const tok of rd[2].split(/\s+/)) {
      if (!tok || tok.startsWith('-') || /^\d+$/.test(tok)) continue;
      if (/^['"]?[\w@.\/\[\]~${}\\-]+\.[a-z]{1,5}['"]?$/i.test(tok)) { const r = inRepo(tok); if (r) reads.push(r); }
    }
    const hd = part.match(/<<HEREDOC(\d+)/);
    for (const m of masked.matchAll(/(?:^|[^\d&<>=!])>>?\s*([^\s;&|<>()]+)/g)) {
      if (/^\/dev\//.test(m[1]) || m[1].startsWith('&') || !pathLike(m[1])) continue;
      const r = inRepo(m[1]);
      if (r) { writes.push(r); if (hd) lines += bodies[+hd[1]].split('\n').length; }
    }
    for (const m of masked.matchAll(/\btee\s+(?:-a\s+)?([^\s;&|<>]+)/g)) { if (!pathLike(m[1])) continue; const r = inRepo(m[1]); if (r) writes.push(r); }
    const interp = /^(python3?|node)\b/.test(part) || /\b(python3?|node)\s+\S+\.(py|mjs|js)\b/.test(part);
    if (hd && interp) {
      const body = bodies[+hd[1]];
      const vars = Object.fromEntries([...body.matchAll(/^\s*(\w+)\s*=\s*['"]([^'"]+)['"]\s*$/gm)].map((m) => [m[1], m[2]]));
      const targets = [
        ...[...body.matchAll(/open\(\s*(?:['"]([^'"]+)['"]|(\w+))\s*,\s*['"][wa]/g)].map((m) => m[1] ?? vars[m[2]]),
        ...[...body.matchAll(/writeFileSync\(\s*(?:['"]([^'"]+)['"]|(\w+))/g)].map((m) => m[1] ?? vars[m[2]]),
        ...[...body.matchAll(/(\w+)\.write_text\(/g)].map((m) => vars[m[1]]),
      ].filter(Boolean);
      for (const f of targets) { const r = inRepo(f); if (r) { writes.push(r); lines += Math.ceil(body.split('\n').length / 2); } }
    }
  }
  // a script file written to scratch and then run (`cat > /tmp/p.py <<EOF … EOF && python3 /tmp/p.py`): scan every heredoc body
  if (/\b(python3?|node)\s+\S+\.(py|mjs|js)\b/.test(stripped)) for (const body of bodies) {
    const vars = Object.fromEntries([...body.matchAll(/^\s*(\w+)\s*=\s*['"]([^'"]+)['"]\s*$/gm)].map((m) => [m[1], m[2]]));
    for (const m of body.matchAll(/open\(\s*(?:['"]([^'"]+)['"]|(\w+))\s*,\s*['"][wa]/g)) {
      const f = m[1] ?? vars[m[2]]; const r = f && inRepo(f);
      if (r && !writes.includes(r)) { writes.push(r); lines += Math.ceil(body.split('\n').length / 2); }
    }
  }
  return { reads, writes, lines };
}
function errorKind(s) {
  if (/PreToolUse|hook error|not in the read-only allowlist|is read-only/i.test(s)) return 'hook-denied';
  if (/denied by the Claude Code auto mode|Permission for this action was denied|user doesn't want|rejected/i.test(s)) return 'permission';
  if (/String to replace not found|old_string|File has not been read yet|modified since read/i.test(s)) return 'edit-mismatch';
  if (/no such file|ENOENT|does not exist/i.test(s)) return 'missing-path';
  if (/Exit code \d+/.test(s)) return 'command-failed';
  return 'other';
}
const isRetroCall = (r) => r.type === 'user' && /<command-name>\/?workflow-retro<\/command-name>/.test(textOf(r));

// ---------- transcript analysis (shared by main session and agents) ----------
function analyse(records, { cutoff = Infinity, since = -Infinity } = {}) {
  const t = {
    requests: new Map(), toolUses: new Map(), toolCounts: {}, errors: [], reads: [], writes: [], bash: [],
    skills: [], agentCalls: [], start: NaN, end: NaN, models: {}, linesAdded: 0, linesRemoved: 0, bashWrites: [],
  };
  for (const r of records) {
    const time = ts(r);
    if (time >= cutoff) break;
    if (time < since) continue;
    if (Number.isFinite(time)) {
      t.start = Number.isFinite(t.start) ? Math.min(t.start, time) : time;
      t.end = Number.isFinite(t.end) ? Math.max(t.end, time) : time;
    }
    if (r.type === 'assistant' && r.message?.usage) {
      const key = r.requestId ?? r.message.id ?? r.uuid;
      t.requests.set(key, { usage: r.message.usage, model: r.message.model, time });
    }
    for (const b of blocks(r)) {
      if (r.type === 'assistant' && b.type === 'tool_use') {
        t.toolUses.set(b.id, { name: b.name, input: b.input ?? {}, time });
        t.toolCounts[b.name] = (t.toolCounts[b.name] ?? 0) + 1;
        const inp = b.input ?? {};
        if (b.name === 'Read' && inp.file_path) t.reads.push({ file: rel(inp.file_path), offset: inp.offset ?? 0 });
        if ((b.name === 'Edit' || b.name === 'Write' || b.name === 'MultiEdit' || b.name === 'NotebookEdit') && inp.file_path) {
          t.writes.push(rel(inp.file_path));
          if (b.name === 'Write') t.linesAdded += lineCount(inp.content);
          if (b.name === 'Edit') { t.linesAdded += lineCount(inp.new_string); t.linesRemoved += lineCount(inp.old_string); }
          if (b.name === 'MultiEdit') for (const e of inp.edits ?? []) { t.linesAdded += lineCount(e.new_string); t.linesRemoved += lineCount(e.old_string); }
        }
        if (b.name === 'Bash' && inp.command) {
          t.bash.push(normCmd(inp.command));
          const ops = shellOps(inp.command);
          for (const f of ops.reads) t.reads.push({ file: f, offset: 0, via: 'bash' });
          for (const f of ops.writes) { t.writes.push(f); t.bashWrites.push(f); }
          t.linesAdded += ops.lines;
        }
        if (b.name === 'Skill' && inp.skill) t.skills.push({ name: inp.skill, time });
        if (b.name === 'Agent' || b.name === 'Task') {
          t.agentCalls.push({ id: b.id, type: inp.subagent_type ?? 'general-purpose', description: inp.description,
            model: inp.model, briefChars: (inp.prompt ?? '').length, time });
        }
      }
      if (r.type === 'user' && b.type === 'tool_result' && b.is_error) {
        const use = t.toolUses.get(b.tool_use_id);
        const inp = use?.input ?? {};
        const text = resultText(b);
        t.errors.push({ kind: errorKind(text), tool: use?.name ?? '?', target: oneLine(inp.command ?? inp.file_path ?? inp.pattern ?? inp.skill ?? '', 100),
          command: use?.name === 'Bash' ? inp.command : undefined, error: oneLine(text, 220), time });
      }
    }
  }
  let input = 0, cacheCreate = 0, cacheRead = 0, output = 0, peak = 0, first = 0;
  const ordered = [...t.requests.values()].sort((a, b) => a.time - b.time);
  for (const [i, q] of ordered.entries()) {
    const u = q.usage;
    input += u.input_tokens ?? 0; cacheCreate += u.cache_creation_input_tokens ?? 0;
    cacheRead += u.cache_read_input_tokens ?? 0; output += u.output_tokens ?? 0;
    const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    if (i === 0) first = ctx;
    peak = Math.max(peak, ctx);
    if (q.model) t.models[q.model] = (t.models[q.model] ?? 0) + 1;
  }
  t.requestTimes = ordered.map((q) => q.time);
  t.tokens = { input, cacheCreate, cacheRead, output, processed: input + cacheCreate + cacheRead, firstContext: first, peakContext: peak,
    cacheHit: input + cacheCreate + cacheRead ? cacheRead / (input + cacheCreate + cacheRead) : 0 };
  t.turns = t.requests.size;
  return t;
}

function parseNotifications(records, cutoff) {
  const out = [];
  for (const r of records) {
    if (r.type !== 'user' || ts(r) >= cutoff) continue;
    const s = textOf(r);
    for (const m of s.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
      const tag = (n) => (m[1].match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)) ?? [])[1]?.trim();
      out.push({ taskId: tag('task-id'), toolUseId: tag('tool-use-id'), status: tag('status'), summary: tag('summary'), time: ts(r) });
    }
  }
  return out;
}

function userInterventions(records, cutoff) {
  const out = [];
  for (const r of records) {
    if (r.type !== 'user' || r.isMeta || r.isSidechain || ts(r) >= cutoff) continue;
    if (blocks(r).some((b) => b.type === 'tool_result')) continue;
    const s = textOf(r).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
    if (!s || s.includes('<task-notification>') || /^<(local-command|bash-input|bash-stdout|artifact-content-authored)/.test(s) || s.startsWith('Caveat:')) continue;
    if (/^This session is being continued from a previous conversation/.test(s)) continue;
    out.push({ time: ts(r), text: oneLine(s.replace(/<\/?command-[a-z]+>/g, ' '), 200) });
  }
  return out;
}

const verdictOf = (report) => (String(report).match(/Verdict[^A-Za-z]{0,6}(PASS|FAIL|INCOMPLETE)/i)?.[1] ?? null)?.toUpperCase() ?? null;
const isFixAgent = (a) => /^\s*Mode:\s*fix\b/im.test(a.brief) || /\bfix(es)?\b|re-?verif|re-?review|round\s*[2-9]/i.test(a.description);

// ---------- collect ----------
const sessions = [];
const agentsById = new Map();
for (const s of selected) {
  const records = readJsonl(s.file).filter((r) => !r.isSidechain);
  const retro = opts.keepRetro ? null : records.find(isRetroCall);
  const cutoff = Math.min(retro ? ts(retro) : Infinity, opts.until);
  const main = analyse(records, { cutoff, since: opts.since });
  const title = (() => { try { return JSON.parse(fs.readFileSync(path.join(projectDir, s.id, 'custom-title.json'), 'utf8')).customTitle; } catch { return ''; } })();
  const notifications = parseNotifications(records, cutoff);
  sessions.push({ id: s.id, title, main, records, notifications, interventions: userInterventions(records, cutoff).filter((i) => i.time >= opts.since), cutoff });

  const subDir = path.join(projectDir, s.id, 'subagents');
  if (!fs.existsSync(subDir)) continue;
  for (const f of fs.readdirSync(subDir).filter((x) => /^agent-.*\.jsonl$/.test(x))) {
    const agentId = f.slice(6, -6);
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(path.join(subDir, `agent-${agentId}.meta.json`), 'utf8')); } catch { /* fork copy or old run */ }
    // a 'btw' fork copies the parent's subagents/*.jsonl without meta.json: keep one copy per agentId, the one with meta
    const prev = agentsById.get(agentId);
    if (prev && (prev.hasMeta || !meta)) continue;
    const recs = readJsonl(path.join(subDir, f));
    const a = analyse(recs);
    if (!(a.start < cutoff) || a.start < opts.since) continue; // spawned by the retro itself, or outside the window
    meta ??= {};
    const firstUser = recs.find((r) => r.type === 'user');
    const brief = textOf(firstUser);
    let report = '';
    for (const r of recs) for (const b of blocks(r)) if (b.type === 'tool_use' && b.name === 'SubagentHandback') report = b.input?.message ?? report;
    if (!report) { const last = [...recs].reverse().find((r) => r.type === 'assistant' && textOf(r).trim()); report = textOf(last); }
    const notes = notifications.filter((n) => n.taskId === agentId || (meta.toolUseId && n.toolUseId === meta.toolUseId));
    const turnLimit = notes.some((n) => /turn limit|max(imum)? turns/i.test(n.summary ?? '')) || /stopped at its \d+-turn limit/.test(report.slice(0, 300));
    agentsById.set(agentId, { session: s.id, agentId, gitBranch: firstUser?.gitBranch ?? null, hasMeta: Boolean(meta.agentType), type: meta.agentType ?? '?', description: meta.description ?? '',
      toolUseId: meta.toolUseId, depth: meta.spawnDepth ?? 1, background: meta.requestShape === 'background', finished: meta.finished,
      model: meta.model ?? Object.keys(a.models)[0] ?? '?', ...a, brief, report, notes, turnLimit });
  }
}
if (!sessions.length) fail('nothing selected');
const agents = [...agentsById.values()].sort((x, y) => x.start - y.start);

// the orchestrator's share while agents ran (first launch → last agent end) and after the last agent (rework)
for (const s of sessions) {
  const mine = agents.filter((a) => a.session === s.id);
  const lastEnd = mine.length ? Math.max(...mine.map((a) => a.end)) : NaN;
  s.window = mine.length ? analyse(s.records, { since: Math.min(...mine.map((a) => a.start)) - 60_000, cutoff: Math.min(s.cutoff, lastEnd + 1) }) : null;
  s.afterRun = mine.length ? analyse(s.records, { since: lastEnd + 1, cutoff: s.cutoff }) : null;
  delete s.records;
}
agents.forEach((a, i) => { a.n = i + 1; a.label = `#${a.n} ${a.type}`; });
for (const a of agents) {
  const parent = agents.find((p) => p.agentCalls.some((c) => c.id === a.toolUseId));
  a.parent = parent ? parent.label : 'main';
  a.attempt = agents.filter((o) => o.type === a.type && o.description === a.description && o.start <= a.start).length;
  a.parallelWith = agents.filter((o) => o !== a && o.start < a.end && a.start < o.end).map((o) => `#${o.n}`);
  a.fix = isFixAgent(a);
  a.verdict = /verifier|reviewer/.test(a.type) ? verdictOf(a.report) : null;
}

// ---------- per agent: prompt version, limits, model fit, skill cost, hook replays ----------
const matchers = skillMatchers();
const skillTokens = {};
const tokensOfSkill = (name) => {
  if (!(name in skillTokens)) { const f = skillFile(name); skillTokens[name] = f ? Math.round(fs.statSync(f).size / 4) : null; }
  return skillTokens[name];
};
const hookChecks = [];
for (const a of agents) {
  const file = agentFile(a.type);
  const def = fs.existsSync(file) ? frontmatter(file) : null;
  a.definition = def ? (file.startsWith(ROOT + path.sep) ? path.relative(ROOT, file) : file) : null;
  a.maxTurns = def?.fm.maxTurns ? Number(def.fm.maxTurns) : null;
  a.configuredModel = def?.fm.model ?? null;
  a.prompt = def ? revAt(file, a.start) : null;

  // model fit: how hard the task was for this agent (thresholds documented in SKILL.md)
  const realErrors = a.errors.filter((e) => e.kind !== 'hook-denied').length;
  const ratio = a.maxTurns ? a.turns / a.maxTurns : null;
  // quality = the agent struggled with the task (a model / prompt signal); size = the task was too big (a scope / brief signal)
  const quality = [a.attempt > 1 && 'relaunched', realErrors >= 3 && `${realErrors} errors`].filter(Boolean);
  const size = [a.turnLimit && 'turn limit', (ratio ?? 0) >= 0.9 && 'turns ≥ 90%', a.tokens.peakContext >= 180_000 && 'peak ≥ 180K'].filter(Boolean);
  a.hardBy = { quality, size };
  const hard = quality.length > 0 || size.length > 0;
  const easy = !hard && realErrors <= 1 && (ratio === null ? a.turns <= 25 : ratio <= 0.5) && a.tokens.peakContext < 120_000;
  a.fit = hard ? (quality.length ? 'hard' : 'hard (size)') : easy ? 'easy' : 'normal';
  a.fitWhy = [a.turnLimit && 'turn limit', a.attempt > 1 && `attempt ${a.attempt}`, realErrors >= 3 && `${realErrors} errors`,
    ratio !== null && `${a.turns}/${a.maxTurns} turns`, `peak ${fmtN(a.tokens.peakContext)}`].filter(Boolean).join(', ');

  // skill cost: preloaded (frontmatter skills:) + loaded with the Skill tool; replay = size × turns it stayed in context
  const loads = [...(Array.isArray(def?.fm.skills) ? def.fm.skills.map((name) => ({ name, time: a.start, how: 'preload' })) : []),
    ...a.skills.map((s) => ({ ...s, how: 'Skill' }))];
  const touched = [...new Set([...a.writes, ...a.reads.map((r) => r.file)])];
  a.skillCost = loads.map((l) => {
    const size = tokensOfSkill(l.name);
    const turnsCarried = a.requestTimes.filter((t) => t >= l.time).length;
    const base = l.name.split(':').pop();
    const sf = skillFile(l.name);
    const skillDir = sf ? path.dirname(sf) + path.sep : null;
    const refsRead = skillDir ? touched.filter((f) => path.resolve(ROOT, f).startsWith(skillDir)).length : 0;
    const relevant = matchers[base] ? touched.filter((f) => matchers[base](f)).length : null;
    const used = refsRead > 0 || relevant > 0 ? 'used' : relevant === 0 ? 'no matching file' : 'n/a (no skill map)';
    return { skill: l.name, how: l.how, tokens: size, turnsCarried, replay: size ? size * turnsCarried : null, matchingFiles: relevant, refsRead, used };
  });

  // hook denials: replay the FULL command through the agent's hook as it is today
  const hook = bashHookFor(a.type, def);
  for (const e of a.errors.filter((x) => x.kind === 'hook-denied' && x.command)) {
    const reasonNow = hook ? replayHook(hook, e.command) : undefined;
    hookChecks.push({ agent: a.label, type: a.type, hook, command: e.command,
      reasonThen: e.error, reasonNow: reasonNow === undefined ? 'no hook found' : reasonNow, fixedSince: reasonNow === null });
  }
}

// ---------- duplication ----------
const transcripts = [
  ...sessions.map((s) => ({ label: sessions.length > 1 ? `main ${s.id.slice(0, 8)}` : 'main', t: s.main })),
  ...agents.map((a) => ({ label: a.label, t: a })),
];
const readers = new Map();
for (const { label, t } of transcripts) for (const r of t.reads) {
  if (!readers.has(r.file)) readers.set(r.file, new Map());
  const m = readers.get(r.file); m.set(label, (m.get(label) ?? 0) + 1);
}
const crossReads = [...readers.entries()].filter(([, m]) => m.size >= 2)
  .map(([file, m]) => ({ file, by: [...m.entries()].map(([l, c]) => (c > 1 ? `${l}×${c}` : l)), readers: m.size, total: [...m.values()].reduce((x, y) => x + y, 0) }))
  .sort((x, y) => y.readers - x.readers || y.total - x.total);
const reReads = [];
for (const { label, t } of transcripts) {
  const c = {};
  for (const r of t.reads) c[r.file] = (c[r.file] ?? 0) + 1;
  for (const [file, n] of Object.entries(c)) if (n >= 3) reReads.push({ who: label, file, n });
}
reReads.sort((x, y) => y.n - x.n);
const cmdBy = new Map();
for (const { label, t } of transcripts) for (const c of t.bash) {
  if (!cmdBy.has(c)) cmdBy.set(c, new Map());
  const m = cmdBy.get(c); m.set(label, (m.get(label) ?? 0) + 1);
}
const repeatedCmds = [...cmdBy.entries()]
  .map(([cmd, m]) => ({ cmd, by: [...m.entries()].map(([l, c]) => (c > 1 ? `${l}×${c}` : l)), total: [...m.values()].reduce((x, y) => x + y, 0) }))
  .filter((x) => x.total >= 2).sort((x, y) => y.total - x.total);

// ---------- totals and normalized metrics ----------
const sum = (arr, f) => arr.reduce((acc, x) => acc + f(x), 0);
const all = [...sessions.map((s) => s.main), ...agents];
const totals = {
  agents: agents.length, sessions: sessions.length,
  processed: sum(all, (t) => t.tokens.processed), output: sum(all, (t) => t.tokens.output),
  cacheRead: sum(all, (t) => t.tokens.cacheRead), turns: sum(all, (t) => t.turns),
  start: Math.min(...all.map((t) => t.start).filter(Number.isFinite)), end: Math.max(...all.map((t) => t.end).filter(Number.isFinite)),
  errors: sum(all, (t) => t.errors.length),
};
const byType = {};
for (const a of agents) {
  const b = (byType[a.type] ??= { runs: 0, processed: 0, output: 0, turns: 0, ms: 0, models: {} });
  b.runs++; b.processed += a.tokens.processed; b.output += a.tokens.output; b.turns += a.turns; b.ms += a.end - a.start;
  b.models[a.model] = (b.models[a.model] ?? 0) + 1;
}
const byModel = {};
for (const a of agents) byModel[a.model] = (byModel[a.model] ?? 0) + a.tokens.processed;
for (const s of sessions) for (const [m, n] of Object.entries(s.main.models)) byModel[`${m} (main)`] = (byModel[`${m} (main)`] ?? 0) + (n / (s.main.turns || 1)) * s.main.tokens.processed;

let acCount = null, specFile = null;
if (feature) {
  specFile = path.join(FEATURES_DIR, feature, 'spec.md');
  try { acCount = new Set(fs.readFileSync(path.join(ROOT, specFile), 'utf8').match(/\bAC\d+\b/g) ?? []).size || null; } catch { specFile = null; }
}
const agentTokens = sum(agents, (a) => a.tokens.processed);
const fixAgents = agents.filter((a) => a.fix);
const verifiers = agents.filter((a) => /(^|:)plan-verifier$/.test(a.type));
const linesChanged = sum(agents, (a) => a.linesAdded + a.linesRemoved);
const afterRun = sum(sessions, (s) => s.afterRun?.tokens.processed ?? 0);
const firstStart = agents[0]?.start ?? totals.start;
const norm = {
  feature, acCount, specFile, linesChanged, linesAdded: sum(agents, (a) => a.linesAdded),
  tokensPerAC: acCount ? totals.processed / acCount : null, agentTokensPerAC: acCount ? agentTokens / acCount : null,
  tokensPerLine: linesChanged ? agentTokens / linesChanged : null,
  fixAgents: fixAgents.length, fixTokens: sum(fixAgents, (a) => a.tokens.processed),
  fixShare: agentTokens ? sum(fixAgents, (a) => a.tokens.processed) / agentTokens : 0,
  afterRunTokens: afterRun, afterRunShare: totals.processed ? afterRun / totals.processed : 0,
  relaunches: agents.filter((a) => a.attempt > 1).length,
  // first pass = the first verification passed with no fix round and no re-launch (no verifier → judged on fixes alone)
  firstPass: fixAgents.length === 0 && agents.every((a) => a.attempt === 1) && [null, 'PASS'].includes(verifiers[0]?.verdict ?? null),
  verdictFirst: verifiers[0]?.verdict ?? null, verdictFinal: verifiers.at(-1)?.verdict ?? null, verifierRuns: verifiers.length,
  // prompt version: the plugin version, plus the last project commit to its own agent / skill folders, if any
  agentsRev: [revAt(path.join(PLUGIN_ROOT, 'agents', 'implementer.md'), firstStart).rev,
    git('log', '-1', `--before=${iso(firstStart)}`, '--format=%h', '--', path.join('.claude', 'agents'), path.join('.claude', 'skills'))]
    .filter(Boolean).join(' + ') || null,
  agentsChangedSince: (git('log', `--since=${iso(firstStart)}`, '--format=%h', '--', path.join('.claude', 'agents'), path.join('.claude', 'skills')) ?? '').split('\n').filter(Boolean).length,
  // the branch the run happened on (from the transcripts), not today's checkout
  branch: (() => { const c = {}; for (const a of agents) if (a.gitBranch) c[a.gitBranch] = (c[a.gitBranch] ?? 0) + 1;
    return Object.entries(c).sort((x, y) => y[1] - x[1])[0]?.[0] ?? git('rev-parse', '--abbrev-ref', 'HEAD'); })(),
  runEnd: agents.length ? Math.max(...agents.map((a) => a.end)) : totals.end,
};

// ---------- write ----------
const outDir = path.resolve(opts.out ?? path.join(os.tmpdir(), 'workflow-retro', selected[0].id.slice(0, 8)));
fs.mkdirSync(path.join(outDir, 'briefs'), { recursive: true });
fs.mkdirSync(path.join(outDir, 'reports'), { recursive: true });
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
for (const a of agents) {
  const base = `${String(a.n).padStart(2, '0')}-${a.type.replace(/:/g, '-')}-${slugify(a.description)}.md`;
  a.briefFile = path.join(outDir, 'briefs', base);
  a.reportFile = path.join(outDir, 'reports', base);
  fs.writeFileSync(a.briefFile, a.brief);
  fs.writeFileSync(a.reportFile, a.report);
}

const L = [];
const row = (...c) => L.push(`| ${c.join(' | ')} |`);
const head = (...c) => { row(...c); row(...c.map(() => '---')); };
L.push(`# Workflow retro digest`, '');
L.push(`Sessions: ${sessions.map((s) => `${s.id.slice(0, 8)}${s.title ? ` "${s.title}"` : ''}`).join(', ')}`);
L.push(`Window: ${iso(totals.start).slice(0, 16)} → ${iso(totals.end).slice(0, 16)} UTC (${fmtDur(totals.end - totals.start)} wall) · Branch: ${norm.branch ?? '?'}${feature ? ` · Feature: ${feature}` : ''}`);
L.push(`Agent prompts + skills at run start: ${norm.agentsRev ?? '?'}${norm.agentsChangedSince ? ` (${norm.agentsChangedSince} commit(s) to the project's own agent / skill folders since — check a rule existed at run time before calling it ignored)` : ''}`);
if (!opts.keepRetro && sessions.some((s) => Number.isFinite(s.cutoff))) L.push('Main session cut at the /workflow-retro call (the retro itself is not counted).');
L.push('', '## Totals', '');
head('Agents', 'Turns (API calls)', 'Input processed', 'of it cache reads', 'Output', 'Tool errors');
row(totals.agents, totals.turns, fmtN(totals.processed), `${fmtN(totals.cacheRead)} (${pct(totals.cacheRead, totals.processed)})`, fmtN(totals.output), totals.errors);
L.push('', '"Input processed" = input + cache writes + cache reads summed over every API call: the real cost driver (turns × context).', '');

L.push('## Normalized metrics', '');
head('Metric', 'Value', 'How');
row('ACs in spec', acCount ?? '—', specFile ? `unique AC ids in ${specFile}` : 'pass --feature <slug>');
row('Tokens per AC (all / agents only)', acCount ? `${fmtN(norm.tokensPerAC)} / ${fmtN(norm.agentTokensPerAC)}` : '—', 'input processed ÷ ACs');
row('Lines written by agents', `${fmtN(linesChanged)} (+${fmtN(norm.linesAdded)})`, 'Edit/Write/MultiEdit old+new lines + Bash-written estimate, rework included');
row('Agent tokens per written line', fmtN(norm.tokensPerLine), 'agents input processed ÷ lines');
row('First pass', norm.firstPass ? 'yes' : 'no', 'first plan-verifier verdict PASS, no fix agent, no re-launch');
row('Fix agents · their token share', `${norm.fixAgents} · ${pct(norm.fixTokens, agentTokens)}`, 'brief "Mode: fix" or a fix/re-verify task');
row('Orchestrator after the last agent', `${fmtN(afterRun)} (${pct(afterRun, totals.processed)})`, 'rework / polish the agents left to the main session');
row('plan-verifier verdict (first → final)', norm.verifierRuns ? `${norm.verdictFirst ?? '?'} → ${norm.verdictFinal ?? '?'} (${norm.verifierRuns} run(s))` : '—', 'Verdict line of the reports');
L.push('');

L.push('## Token split', '');
head('Who', 'Runs', 'Turns', 'Input processed', 'Share', 'Output', 'Wall time');
for (const s of sessions) row(sessions.length > 1 ? `main ${s.id.slice(0, 8)}` : 'main (orchestrator)', 1, s.main.turns, fmtN(s.main.tokens.processed),
  pct(s.main.tokens.processed, totals.processed), fmtN(s.main.tokens.output), fmtDur(s.main.end - s.main.start));
for (const s of sessions) if (s.window) row(`↳ main while agents ran${sessions.length > 1 ? ` ${s.id.slice(0, 8)}` : ''}`, '', s.window.turns, fmtN(s.window.tokens.processed),
  pct(s.window.tokens.processed, totals.processed), fmtN(s.window.tokens.output), fmtDur(s.window.end - s.window.start));
for (const [type, b] of Object.entries(byType).sort((x, y) => y[1].processed - x[1].processed)) row(type, b.runs, b.turns, fmtN(b.processed),
  pct(b.processed, totals.processed), fmtN(b.output), fmtDur(b.ms));
L.push('', `By model: ${Object.entries(byModel).sort((x, y) => y[1] - x[1]).map(([m, n]) => `${m.replace('claude-', '')} ${fmtN(n)}`).join(' · ')}`, '');

L.push('## Agents in launch order', '');
head('#', 'Agent', 'Task', 'Model', 'Parent', 'Start', 'Duration', 'Turns', 'Ctx first→peak', 'Input processed', 'Output', 'Errors', 'Parallel with', 'Brief', 'Report', 'Flags');
for (const a of agents) {
  const flags = [a.turnLimit && 'TURN LIMIT', a.attempt > 1 && `attempt ${a.attempt}`, a.fix && 'fix', a.verdict && `verdict ${a.verdict}`, a.finished === false && 'not finished',
    a.notes.find((n) => n.status && n.status !== 'completed')?.status, !a.hasMeta && 'no meta.json'].filter(Boolean).join('; ');
  row(a.n, a.type, oneLine(a.description, 50), a.model.replace('claude-', ''), a.parent, hhmm(a.start), fmtDur(a.end - a.start),
    a.maxTurns ? `${a.turns}/${a.maxTurns}` : a.turns, `${fmtN(a.tokens.firstContext)}→${fmtN(a.tokens.peakContext)}`, fmtN(a.tokens.processed),
    fmtN(a.tokens.output), a.errors.length, a.parallelWith.join(' ') || '—', `${fmtN(a.brief.length)} ch`, `${fmtN(a.report.length)} ch`, flags || '—');
}
L.push('');

if (agents.length) {
  L.push('## Timeline', '', '```mermaid', 'gantt', '  dateFormat x', '  axisFormat %H:%M', '  section main');
  for (const s of sessions) L.push(`  orchestrator ${s.id.slice(0, 8)} : ${s.main.start}, ${Math.max(s.main.end, s.main.start + 1000)}`);
  for (const sec of [...new Set(agents.map((a) => a.type))]) {
    L.push(`  section ${sec}`);
    for (const a of agents.filter((x) => x.type === sec)) L.push(`  #${a.n} ${oneLine(a.description, 40).replace(/[:#;]/g, ' ')} : ${a.start}, ${Math.max(a.end, a.start + 1000)}`);
  }
  L.push('```', '');
}

L.push('## Prompt versions and model fit', '');
L.push(`Fit: **hard** = re-launched or ≥ 3 real errors (quality: a model / prompt signal); **hard (size)** = turn limit, ≥ 90% of maxTurns or peak ≥ 180K only (the task or brief was too big: a scope signal); **easy** = none of that, ≤ 1 real error, ≤ 50% of maxTurns, peak < 120K. One run is a hint; proposals.mjs uses the history in ${FEATURES_DIR}/retros.md.`, '');
head('#', 'Agent', 'Definition @ run start', 'Changed since', 'Configured model', 'Ran on', 'Fit', 'Why');
for (const a of agents) row(a.n, a.type, a.prompt?.rev ? `${a.definition} @ ${a.prompt.rev}` : (a.definition ?? 'built-in'),
  a.prompt?.changedSince ? `${a.prompt.changedSince} commit(s)` : '—', a.configuredModel ?? '—', a.model.replace('claude-', ''), a.fit, a.fitWhy);
L.push('');

L.push('## Skill cost', '');
L.push('Replay ≈ SKILL.md size (chars ÷ 4) × turns it stayed in context — mostly cache reads, but it raises every turn\'s context. "no matching file" = the agent touched no file the skill covers in the --skill-map file and read none of its references.', '');
const skillRows = agents.flatMap((a) => a.skillCost.map((s) => ({ a, s })));
if (skillRows.length) {
  head('#', 'Agent', 'Skill', 'How', '≈ tokens', 'Turns carried', '≈ replay', 'Matching files', 'Verdict');
  for (const { a, s } of skillRows) row(a.n, a.type, s.skill, s.how, fmtN(s.tokens), s.turnsCarried, fmtN(s.replay), s.matchingFiles ?? '—', s.used);
  const unused = skillRows.filter(({ s }) => s.used === 'no matching file');
  L.push('', `Loaded but not used: ${unused.length} · ≈ replay ${fmtN(sum(unused, ({ s }) => s.replay ?? 0))} tokens.`);
} else L.push('No skills loaded.');
L.push('');

L.push('## Tools per transcript', '');
head('Who', 'Tool calls', 'Top tools', 'Files read (unique)', 'Files written', 'of them via Bash', 'Bash');
for (const { label, t } of transcripts) {
  const top = Object.entries(t.toolCounts).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(', ');
  row(label, sum(Object.values(t.toolCounts), (x) => x), top || '—', `${t.reads.length} (${new Set(t.reads.map((r) => r.file)).size})`,
    new Set(t.writes).size, new Set(t.bashWrites).size || '', t.bash.length);
}
L.push('');

const bashWriters = agents.filter((a) => a.bashWrites.length && a.toolCounts && (a.definition ? /\bEdit\b/.test(fs.readFileSync(path.join(ROOT, a.definition), 'utf8').match(/^tools:.*$/m)?.[0] ?? '') : true));
if (bashWriters.length) {
  L.push('> **Files written through Bash** (heredoc / python / redirect) instead of Edit/Write: '
    + bashWriters.map((a) => `${a.label} ${new Set(a.bashWrites).size} file(s)`).join(', ')
    + '. These writes bypass the write-scope hooks, leave no reviewable Edit diff in the transcript, and their line counts are estimates.', '');
}
L.push('## Struggle signals', '');
const errs = transcripts.flatMap(({ label, t }) => t.errors.map((e) => ({ who: label, ...e })));
if (errs.length) {
  const kinds = [...new Set(errs.map((e) => e.kind))];
  L.push('### Tool errors by kind', '');
  head('Who', ...kinds);
  for (const who of [...new Set(errs.map((e) => e.who))]) row(who, ...kinds.map((k) => errs.filter((e) => e.who === who && e.kind === k).length || ''));
  L.push('', 'hook-denied = a turn spent on a command the agent\'s hook forbids; edit-mismatch = stale file view; command-failed = non-zero exit (a real failing check or a bad command).', '');
  L.push('### Tool errors (is_error results)', '');
  head('Who', 'Time', 'Kind', 'Tool', 'Target', 'Error');
  for (const e of errs.slice(0, 60)) row(e.who, hhmm(e.time), e.kind, e.tool, `\`${e.target.replace(/\|/g, '\\|')}\``, e.error.replace(/\|/g, '\\|'));
  if (errs.length > 60) L.push(`… ${errs.length - 60} more in data.json`);
  L.push('');
}
if (hookChecks.length) {
  L.push('### Hook denials replayed through today\'s hook (full command)', '');
  head('Agent', 'Hook', 'Today', 'Command (start)');
  for (const h of hookChecks) row(h.agent, h.hook ? path.basename(h.hook.cmd.split(/\s+/).find((w) => /\.m?js"?$/.test(w)) ?? h.hook.cmd).replace(/"$/, '') : '—', h.fixedSince ? '**allowed now**' : oneLine(h.reasonNow, 120).replace(/\|/g, '\\|'),
    `\`${oneLine(h.command, 120).replace(/\|/g, '\\|').replace(/`/g, "'")}\``);
  L.push('', 'Full commands in data.json → hookChecks; proposals.mjs turns them into an allowlist patch or a prompt line.', '');
}
const limits = agents.filter((a) => a.turnLimit);
if (limits.length) L.push(`- Turn limit hit: ${limits.map((a) => a.label).join(', ')} — the result is partial.`);
const retries = agents.filter((a) => a.attempt > 1);
if (retries.length) L.push(`- Re-launched with the same task: ${retries.map((a) => `${a.label} (attempt ${a.attempt})`).join(', ')}.`);
for (const a of agents) for (const n of a.notes.filter((x) => x.status && x.status !== 'completed')) L.push(`- ${a.label}: ${n.status} — ${oneLine(n.summary, 120)}`);
const ivs = sessions.flatMap((s) => s.interventions.filter((i) => i.time >= (agents[0]?.start ?? 0)));
if (ivs.length) {
  L.push('', '### User messages after the first agent started (human interventions)', '');
  const during = ivs.filter((i) => i.time <= norm.runEnd), after = ivs.filter((i) => i.time > norm.runEnd);
  for (const i of during) L.push(`- ${hhmm(i.time)} — ${i.text}`);
  if (after.length) {
    L.push('', `After the last agent finished: ${after.length} message(s) — rework, polish or follow-ups done by the orchestrator, not by the agents:`, '');
    for (const i of after.slice(0, 25)) L.push(`- ${hhmm(i.time)} — ${i.text}`);
    if (after.length > 25) L.push(`- … ${after.length - 25} more in data.json`);
  }
}
L.push('');

L.push('## Duplication', '', '### Files read by 2+ transcripts', '');
if (crossReads.length) { for (const x of crossReads.slice(0, 25)) L.push(`- \`${x.file}\` — ${x.by.join(', ')}`); } else L.push('None.');
L.push('', '### Files read 3+ times by the same transcript', '');
if (reReads.length) { for (const x of reReads.slice(0, 20)) L.push(`- ${x.who}: \`${x.file}\` ×${x.n}`); } else L.push('None.');
L.push('', '### Commands run 2+ times', '');
if (repeatedCmds.length) { for (const x of repeatedCmds.slice(0, 20)) L.push(`- \`${x.cmd.replace(/`/g, "'").slice(0, 160)}\` — ${x.by.join(', ')}`); } else L.push('None.');
L.push('');

L.push('## Briefs and reports', '');
for (const a of agents) L.push(`- ${a.label} "${oneLine(a.description, 60)}": brief ${a.briefFile} · report ${a.reportFile}`);
L.push('');

fs.writeFileSync(path.join(outDir, 'digest.md'), L.join('\n'));
const strip = ({ brief, report, toolUses, requests, requestTimes, ...rest }) => rest;
fs.writeFileSync(path.join(outDir, 'data.json'), JSON.stringify({
  generated: new Date().toISOString(), totals, norm, byType, byModel,
  sessions: sessions.map((s) => ({ ...s, main: strip(s.main), window: s.window && strip(s.window), afterRun: s.afterRun && strip(s.afterRun) })),
  agents: agents.map(strip), hookChecks, crossReads, reReads, repeatedCmds,
}, null, 1));

console.log(`digest: ${path.join(outDir, 'digest.md')}`);
console.log(`data:   ${path.join(outDir, 'data.json')}`);
console.log(`agents: ${totals.agents} · turns ${totals.turns} · input processed ${fmtN(totals.processed)} · output ${fmtN(totals.output)} · errors ${totals.errors} · wall ${fmtDur(totals.end - totals.start)}`);
