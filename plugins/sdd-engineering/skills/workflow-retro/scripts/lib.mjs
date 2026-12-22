// Shared helpers for the workflow-retro scripts. No dependencies; every git/gh call is best-effort
// (returns null on failure) because a retro must still be written when a tool is missing.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = process.cwd();

/** The plugin this skill ships in: scripts → workflow-retro → skills → <plugin root>. */
export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Value of `--name <value>` / `--name=<value>` in argv, else the env var, else the fallback. */
export function argValue(name, env, fallback) {
  const argv = process.argv;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${name}` && argv[i + 1] !== undefined) return argv[i + 1];
    if (argv[i].startsWith(`--${name}=`)) return argv[i].slice(name.length + 3);
  }
  return (env && process.env[env]) || fallback;
}

/** Repository-relative folder with one sub-folder per feature (plugin setting features_dir). */
export const FEATURES_DIR = String(argValue('features-dir', 'SDD_FEATURES_DIR', 'docs/features')).replace(/^\.\/+|\/+$/g, '');
/** Branch the feature branch is compared against (plugin setting base_branch). */
export const BASE_BRANCH = argValue('base-branch', 'SDD_BASE_BRANCH', 'main');

export function run(cmd, args, { input, cwd = ROOT, env } = {}) {
  try {
    return execFileSync(cmd, args, { cwd, input, env: env ? { ...process.env, ...env } : process.env,
      encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
  } catch { return null; }
}
export const git = (...args) => run('git', args);

export const fmtN = (n) => (!Number.isFinite(n) ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
export const pct = (x, total) => (total ? `${Math.round((100 * x) / total)}%` : '—');
export const oneLine = (s, n = 160) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const iso = (t) => new Date(t).toISOString();

/** Minimal frontmatter reader: scalar `key: value` lines and `key:` followed by `  - item` lists. */
export function frontmatter(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  if (!m) return { text, fm: {} };
  const fm = {};
  let listKey = null;
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (kv) { listKey = kv[2] === '' ? kv[1] : null; fm[kv[1]] = kv[2] === '' ? [] : kv[2].replace(/^['"]|['"]$/g, ''); continue; }
    const item = line.match(/^\s+-\s+(.+)$/);
    if (item && listKey && Array.isArray(fm[listKey])) fm[listKey].push(item[1].trim());
  }
  // the Bash PreToolUse hook command in the agent's own frontmatter (project agents only; plugin agents get
  // theirs from the plugin's hooks/hooks.json — see bashHookFor)
  const hook = m[1].match(/matcher:\s*["']?Bash["']?[\s\S]*?command:\s*'([^']+)'/);
  fm.bashHook = hook ? hook[1] : null;
  return { text, fm, raw: m[1] };
}

const lsDirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name)); } catch { return []; } };

/**
 * Plugin roots to search for agent and skill definitions: this plugin first, then its siblings — both in a
 * marketplace checkout (plugins/<name>/) and in the install cache (<plugin>/<version>/).
 */
export function pluginRoots() {
  const roots = [PLUGIN_ROOT];
  for (const parent of [path.dirname(PLUGIN_ROOT), path.dirname(path.dirname(PLUGIN_ROOT))]) {
    for (const d of lsDirs(parent)) {
      for (const cand of [d, ...lsDirs(d)]) {
        if (!roots.includes(cand) && fs.existsSync(path.join(cand, '.claude-plugin', 'plugin.json'))) roots.push(cand);
      }
    }
  }
  return roots;
}

/** Splits `plugin:name` → { plugin, base }. */
const scoped = (name) => { const i = name.lastIndexOf(':'); return i < 0 ? { plugin: null, base: name } : { plugin: name.slice(0, i).split(':')[0], base: name.slice(i + 1) }; };
const pluginName = (root) => { try { return JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')).name; } catch { return null; } };

/** Definition file of an agent type (`implementer`, `sdd-engineering:implementer`): plugins, then project and user agents. */
export function agentFile(type) {
  const { plugin, base } = scoped(type);
  const cands = pluginRoots().filter((r) => !plugin || pluginName(r) === plugin).map((r) => path.join(r, 'agents', `${base}.md`));
  if (!plugin) cands.push(path.join(ROOT, '.claude', 'agents', `${base}.md`), path.join(process.env.HOME ?? '', '.claude', 'agents', `${base}.md`));
  return cands.find((f) => fs.existsSync(f)) ?? cands[0];
}

/** Path of a skill's SKILL.md (plugins, then project and user skills), or null. */
export function skillFile(name) {
  const { plugin, base } = scoped(name);
  const dirs = pluginRoots().filter((r) => !plugin || pluginName(r) === plugin).map((r) => path.join(r, 'skills', base));
  if (!plugin) dirs.push(path.join(ROOT, '.claude', 'skills', base), path.join(process.env.HOME ?? '', '.claude', 'skills', base));
  for (const dir of dirs) {
    const f = path.join(dir, 'SKILL.md');
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** The plugin root that contains `file`, or null for a project / user file. */
export function pluginOf(file) {
  return pluginRoots().find((r) => file && path.resolve(file).startsWith(r + path.sep)) ?? null;
}

/**
 * Bash hook for an agent type: its own frontmatter hook (project agents), or — for agents of this plugin —
 * the plugin's check-bash.mjs, which picks the profile from agent_type. Returns { cmd, agentType } or null.
 */
export function bashHookFor(type, def) {
  if (def?.fm?.bashHook) return { cmd: def.fm.bashHook, agentType: type };
  const { plugin, base } = scoped(type);
  const script = path.join(PLUGIN_ROOT, 'scripts', 'check-bash.mjs');
  if ((plugin === null || plugin === pluginName(PLUGIN_ROOT)) && fs.existsSync(script)
    && ['spec-creator', 'implementation-planner', 'plan-verifier'].includes(base)) {
    return { cmd: `node "${script}"`, agentType: base };
  }
  return null;
}

/** Glob (`**`, `*`, `?`, `{a,b}`) → RegExp over repo-relative forward-slash paths, as skill-map.json uses them. */
export function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += glob[i + 2] === '/' ? 2 : 1; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') { const end = glob.indexOf('}', i); re += `(?:${glob.slice(i + 1, end).split(',').map(escapeRe).join('|')})`; i = end; }
    else re += escapeRe(c);
  }
  return new RegExp(`^${re}$`);
}
const escapeRe = (s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&');

/**
 * skill name → match(path), built from an optional skill map (`--skill-map <file>`: { "skills": { "<name>":
 * { "paths": [globs], "exclude": [globs], "triggers": { "scope": [globs] } } } }); {} when none is given.
 */
export function skillMatchers() {
  const file = argValue('skill-map', 'SDD_SKILL_MAP', null);
  if (!file) return {};
  let map;
  try { map = JSON.parse(fs.readFileSync(path.resolve(ROOT, file), 'utf8')); } catch { return {}; }
  const out = {};
  for (const [name, s] of Object.entries(map.skills ?? {})) {
    const inc = [...(s.paths ?? []), ...(s.triggers?.scope ?? [])].map(globRe);
    const exc = (s.exclude ?? []).map(globRe);
    out[name] = (p) => inc.some((r) => r.test(p)) && !exc.some((r) => r.test(p));
  }
  return out;
}

/**
 * Version of a definition at time t (ms): `<plugin>@<version>` for a plugin file (plugins are versioned as a
 * whole), otherwise the last commit touching `file` at or before t and how many commits touched it after t.
 */
export function revAt(file, t) {
  const plugin = pluginOf(file);
  if (plugin) {
    let v = null;
    try { const pj = JSON.parse(fs.readFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')); v = `${pj.name}@${pj.version}`; } catch { /* keep null */ }
    return { rev: v, changedSince: 0 };
  }
  const relFile = path.relative(ROOT, file);
  const before = git('log', '-1', `--before=${iso(t)}`, '--format=%h', '--', relFile);
  const after = git('log', `--since=${iso(t)}`, '--format=%h', '--', relFile);
  return { rev: before || null, changedSince: after ? after.split('\n').filter(Boolean).length : 0 };
}

/**
 * Replays a Bash command through a PreToolUse hook command line (`hook` = { cmd, agentType } from bashHookFor);
 * returns the deny reason or null (allowed).
 */
export function replayHook(hook, command) {
  // expand ${VAR} in a project agent's hook line: the project folder for *_PROJECT_DIR, else the environment
  const line = hook.cmd.replace(/"?\$\{([A-Z_]+)\}"?/g, (m, v) => (v.endsWith('PROJECT_DIR') ? ROOT : process.env[v] ?? m));
  const parts = line.match(/'[^']*'|"[^"]*"|\S+/g).map((w) => w.replace(/^['"]|['"]$/g, ''));
  const res = spawnSync(parts[0], parts.slice(1), { cwd: ROOT, encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, agent_type: hook.agentType, cwd: ROOT }) });
  const out = `${res.stdout ?? ''}`.trim();
  if (res.status === 2) return (res.stderr || 'denied (exit 2)').trim();
  if (!out) return null;
  try {
    const j = JSON.parse(out);
    const d = j.hookSpecificOutput ?? j;
    if (d.permissionDecision === 'deny' || j.decision === 'block') return d.permissionDecisionReason ?? j.reason ?? 'denied';
  } catch { /* plain text = no decision */ }
  return null;
}

/** Unified diff for a proposed whole-file change, with a/ b/ repo paths, ready for `git apply`. */
export function makePatch(file, newText, tmpDir) {
  const plugin = pluginOf(file);
  const base = plugin ? path.dirname(plugin) : ROOT; // a plugin file → path relative to the folder holding the plugin
  const relFile = path.relative(base, file);
  const tmp = path.join(tmpDir, `.${path.basename(file)}.${process.pid}.new`);
  fs.writeFileSync(tmp, newText);
  const res = spawnSync('git', ['diff', '--no-index', '--no-color', '--', relFile, tmp], { cwd: base, encoding: 'utf8' });
  fs.rmSync(tmp, { force: true });
  if (!res.stdout) return null;
  return res.stdout
    .replace(/^diff --git .*$/m, `diff --git a/${relFile} b/${relFile}`)
    .replace(/^--- .*$/m, `--- a/${relFile}`)
    .replace(/^\+\+\+ .*$/m, `+++ b/${relFile}`)
    .replace(/^index [0-9a-f]+\.\.[0-9a-f]+.*$/m, (l) => l); // index line kept as is
}

/** Markdown table rows → array of objects keyed by the header cells (for files this skill writes). */
export function parseTable(lines) {
  const rows = lines.filter((l) => l.startsWith('|'));
  if (rows.length < 2) return [];
  const cells = (l) => l.slice(1, -1).split(' | ').map((c) => c.trim());
  const head = cells(rows[0]);
  return rows.slice(2).map((l) => Object.fromEntries(cells(l).map((c, i) => [head[i], c])));
}

// ---------- trend history: <features_dir>/retros.md ----------
export const TREND_FILE = path.join(ROOT, FEATURES_DIR, 'retros.md');
export const RUN_COLS = ['Run', 'Date', 'Feature', 'Branch', 'Prompts', 'Agents', 'Turns', 'Input processed', 'Tokens/AC', 'Agent tok/line',
  'Fix agents', 'Fix share', 'After-run share', 'First pass', 'Verdict', 'Escapes', 'Hook denials', 'Wall', 'Applied proposals'];
export const ROLE_COLS = ['Run', 'Role', 'Model', 'Prompt rev', 'Agents', 'Turns', 'Input processed', 'Easy', 'Hard', 'Hard (size)', 'Turn limits'];

/** Reads the two tables of retros.md → { runs: [...], roles: [...] } (empty when the file does not exist yet). */
export function readTrend(file = TREND_FILE) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { runs: [], roles: [] }; }
  const section = (name) => {
    const i = text.indexOf(`## ${name}`);
    if (i < 0) return [];
    const rest = text.slice(i).split('\n').slice(1);
    const end = rest.findIndex((l) => l.startsWith('## '));
    return parseTable(end < 0 ? rest : rest.slice(0, end));
  };
  return { runs: section('Runs'), roles: section('Roles by run') };
}

/** "9.42M" / "115.6K" / "512" → number */
export const parseN = (s) => { const m = String(s ?? '').match(/^([\d.]+)\s*([KM]?)/); return m ? Number(m[1]) * (m[2] === 'M' ? 1e6 : m[2] === 'K' ? 1e3 : 1) : NaN; };

// ---------- proposal ops (shared by proposals.mjs, apply.mjs and proposals the model adds by hand) ----------
// { file, type: 'replace', old, new }            — `old` must occur exactly once
// { file, type: 'insertAfterLine', anchor, text } — after the bullet/paragraph whose line contains `anchor` (body, not frontmatter)
// { file, type: 'appendSection', heading, text } — a bullet at the end of `## heading` (created at the end of the file if missing)
// { file, type: 'removeLine', line }             — the exact line, once
/** Applies one op to `text`; returns the new text or throws with a reason. */
export function applyOp(text, op) {
  if (op.type === 'replace') {
    const n = text.split(op.old).length - 1;
    if (n !== 1) throw new Error(`replace: 'old' occurs ${n} times`);
    return text.replace(op.old, () => op.new);
  }
  if (op.type === 'removeLine') {
    const lines = text.split('\n');
    const i = lines.indexOf(op.line);
    if (i < 0) throw new Error(`removeLine: line not found: ${op.line}`);
    lines.splice(i, 1);
    return lines.join('\n');
  }
  if (op.type === 'insertAfterLine') {
    const lines = text.split('\n');
    const fmEnd = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    let i = lines.findIndex((l, k) => k > fmEnd && l.includes(op.anchor));
    if (i < 0) throw new Error(`insertAfterLine: anchor not found: ${op.anchor}`);
    // end of the bullet (every following line indented deeper, sub-bullets included) or of the paragraph (up to a blank line / list / heading)
    const bullet = /^(\s*)[-*]\s/.exec(lines[i]);
    const indentOf = (l) => l.match(/^\s*/)[0].length;
    while (i + 1 < lines.length && lines[i + 1].trim()
      && (bullet ? indentOf(lines[i + 1]) > bullet[1].length : !/^\s*([-*]\s|#|\|)/.test(lines[i + 1]))) i++;
    const indent = bullet ? bullet[1] : '';
    lines.splice(i + 1, 0, ...op.text.split('\n').map((l) => (l ? indent + l : l)));
    return lines.join('\n');
  }
  if (op.type === 'appendSection') {
    const lines = text.replace(/\n+$/, '').split('\n');
    const h = lines.findIndex((l) => l.trim() === `## ${op.heading}`);
    if (h < 0) return `${lines.join('\n')}\n\n## ${op.heading}\n\n${op.text}\n`;
    let end = lines.findIndex((l, k) => k > h && /^#{1,2} /.test(l));
    if (end < 0) end = lines.length;
    while (end > h + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, op.text);
    return `${lines.join('\n')}\n`;
  }
  throw new Error(`unknown op type ${op.type}`);
}

/** A Roles-by-run row → its agents as a fit sequence: E easy, H hard by quality, S hard by size, n normal. */
export const fitSeq = (r) => {
  const n = (c) => Number(r[c]) || 0;
  return [...Array(n('Easy')).fill('E'), ...Array(n('Hard')).fill('H'), ...Array(n('Hard (size)')).fill('S'),
    ...Array(Math.max(0, n('Agents') - n('Easy') - n('Hard') - n('Hard (size)'))).fill('n')];
};
