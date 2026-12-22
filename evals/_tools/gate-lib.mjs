// Shared code of the eval gate (repository tooling, not part of any plugin).
//
// The gate asks for a fresh behavior-eval verdict before a push or a PR, but only when the change touches
// files that change what the plugins do. The verdict is keyed by a hash of exactly those changes:
//
//   hash = sha256( behavior files at merge-base(HEAD, base)        — `git ls-tree` of the behavior paths
//                + mode and blob sha of every behavior file that differs from merge-base
//                  in the worktree (committed, staged, unstaged, untracked) or in the commit )
//
// so a README / site / docs change keeps the verdict, a rebase onto a base whose behavior files did not
// change keeps it too, and any change to an agent, skill, hook, script, plugin.json or eval case resets it.
// For a clean checkout of a commit, behaviorState() and behaviorStateForCommit() give the same hash.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const DEFAULT_BASE = 'origin/main';

/** Paths whose changes need a new verdict (git pathspecs, relative to the repository root). */
export const BEHAVIOR_PATHSPECS = [
  ':(glob)plugins/*/agents/**',
  ':(glob)plugins/*/skills/**',
  ':(glob)plugins/*/hooks/**',
  ':(glob)plugins/*/scripts/**',
  ':(glob)plugins/*/.claude-plugin/plugin.json',
  ':(glob)evals/**',
  ':(glob,exclude)evals/results/**',
];

/**
 * Gate levels. `tags` go to `claude plugin eval --tag`; `runs` per case; every case must pass every run
 * (threshold 1.0). `maxCostUsd` is the default hard ceiling of one level's eval run.
 */
export const LEVELS = {
  smoke: { tags: ['smoke', 'triggering'], runs: 3, maxCostUsd: 2, concurrency: 3 },
  agent: { tags: ['agent'], runs: 1, maxCostUsd: 5, concurrency: 3 },
  workflow: { tags: ['workflow'], runs: 1, maxCostUsd: 4, concurrency: 1 },
};
export const LEVEL_ORDER = ['smoke', 'agent', 'workflow'];

/** Files whose change also needs the `workflow` level (the /run-plan chain and its eval case). */
const WORKFLOW_PATTERNS = [
  /^plugins\/sdd-engineering\/skills\/run-plan\//,
  /^plugins\/sdd-engineering\/agents\/implementer\.md$/,
  /^plugins\/sdd-engineering\/agents\/plan-verifier\.md$/,
  /^plugins\/architecture-review\//,
  /^evals\/sdd-run-plan\//,
];

/** Cost warning: a case's median cost above baseline × this factor (never blocks). */
export const COST_WARN_FACTOR = 1.2;
export const BASELINE_REL = 'evals/baseline/summary.json';

const BEHAVIOR_RE = [
  /^plugins\/[^/]+\/(agents|skills|hooks|scripts)\//,
  /^plugins\/[^/]+\/\.claude-plugin\/plugin\.json$/,
  /^evals\//,
];

/** Same rule as BEHAVIOR_PATHSPECS, for a path string (used by tests and for untracked files). */
export function isBehaviorPath(file) {
  if (/^evals\/results(\/|$)/.test(file)) return false;
  return BEHAVIOR_RE.some((re) => re.test(file));
}

/** Levels a list of changed behavior files needs, in run order. No files → no levels. */
export function requiredLevels(files) {
  const changed = files.filter(isBehaviorPath);
  if (!changed.length) return [];
  const levels = ['smoke', 'agent'];
  if (changed.some((f) => WORKFLOW_PATTERNS.some((re) => re.test(f)))) levels.push('workflow');
  return levels;
}

// ---------- git ----------

function git(repo, args, { buffer = false } = {}) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: buffer ? 'buffer' : 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function tryGit(repo, args) {
  try { return git(repo, args).trim(); } catch { return null; }
}

export function repoRoot(dir) {
  return git(dir, ['rev-parse', '--show-toplevel']).trim();
}

export function resolveBase(repo, base = DEFAULT_BASE) {
  for (const candidate of [base, base.replace(/^origin\//, '')]) {
    const sha = tryGit(repo, ['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`]);
    if (sha) return { ref: candidate, sha };
  }
  throw new Error(`base ref "${base}" not found (run \`git fetch origin\`, or set EVAL_GATE_BASE)`);
}

const nul = (s) => s.split('\0').filter(Boolean);

function baseHasher(repo, mergeBase) {
  const h = crypto.createHash('sha256');
  h.update('eval-gate v1\n');
  // Content of the behavior files the change is applied to (not the merge-base sha: a rebase over
  // README-only commits must keep the verdict). `ls-tree` takes no magic pathspecs → isBehaviorPath.
  const tree = git(repo, ['ls-tree', '-r', '-z', '--full-tree', mergeBase]).split('\0')
    .filter((l) => l && isBehaviorPath(l.slice(l.indexOf('\t') + 1)));
  h.update(tree.join('\n'));
  h.update('\0changes\0');
  return h;
}

/**
 * Entries are `<mode> <blob sha>\t<path>` or `deleted\t<path>`, sorted by path. Hashing the resulting
 * content instead of the diff text keeps the hash equal for "untracked file" and "the same file committed".
 */
function finish(h, entries) {
  for (const e of entries.sort((a, b) => a.path.localeCompare(b.path))) h.update(`${e.line}\t${e.path}\n`);
  return h.digest('hex');
}

function lsTree(repo, commit) {
  const map = new Map();
  for (const l of nul(git(repo, ['ls-tree', '-r', '-z', '--full-tree', commit]))) {
    const [meta, p] = [l.slice(0, l.indexOf('\t')), l.slice(l.indexOf('\t') + 1)];
    const [mode, , sha] = meta.split(' ');
    map.set(p, `${mode} ${sha}`);
  }
  return map;
}

/**
 * Behavior state of the WORKING TREE (committed + staged + unstaged + untracked changes).
 * Returns { repo, base, mergeBase, head, hash, files, dirty, levels }; `files` are changed behavior paths,
 * `dirty` the ones with uncommitted changes (incl. untracked).
 */
export function behaviorState({ repo, base = DEFAULT_BASE }) {
  repo = repoRoot(repo);
  const baseInfo = resolveBase(repo, base);
  const head = git(repo, ['rev-parse', 'HEAD']).trim();
  const mergeBase = git(repo, ['merge-base', 'HEAD', baseInfo.sha]).trim();

  const tracked = nul(git(repo, ['diff', '-z', '--name-only', '--no-renames', mergeBase, '--', ...BEHAVIOR_PATHSPECS]));
  const untracked = nul(git(repo, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...BEHAVIOR_PATHSPECS]));
  const uncommitted = nul(git(repo, ['diff', '-z', '--name-only', '--no-renames', 'HEAD', '--', ...BEHAVIOR_PATHSPECS]));
  const files = [...new Set([...tracked, ...untracked])].sort();
  const dirty = [...new Set([...uncommitted, ...untracked])].sort();

  const present = files.filter((p) => fs.existsSync(path.join(repo, p)));
  const shas = present.length
    ? execFileSync('git', ['-C', repo, 'hash-object', '--stdin-paths'], { input: present.join('\n') + '\n', encoding: 'utf8' }).trim().split('\n')
    : [];
  const sha = new Map(present.map((p, i) => [p, shas[i]]));
  const entries = files.map((p) => {
    if (!sha.has(p)) return { path: p, line: 'deleted' };
    const st = fs.lstatSync(path.join(repo, p));
    const mode = st.isSymbolicLink() ? '120000' : (st.mode & 0o111 ? '100755' : '100644');
    return { path: p, line: `${mode} ${sha.get(p)}` };
  });
  const hash = finish(baseHasher(repo, mergeBase), entries);
  return { repo, base: baseInfo, mergeBase, head, hash, files, dirty, levels: requiredLevels(files) };
}

/** Behavior state of a COMMIT (merge-base(commit, base)..commit). Same hash as a clean checkout of it. */
export function behaviorStateForCommit({ repo, base = DEFAULT_BASE, commit }) {
  repo = repoRoot(repo);
  const baseInfo = resolveBase(repo, base);
  const mergeBase = git(repo, ['merge-base', commit, baseInfo.sha]).trim();
  const files = nul(git(repo, ['diff', '-z', '--name-only', '--no-renames', mergeBase, commit, '--', ...BEHAVIOR_PATHSPECS])).sort();
  const tree = lsTree(repo, commit);
  const entries = files.map((p) => ({ path: p, line: tree.get(p) ?? 'deleted' }));
  const hash = finish(baseHasher(repo, mergeBase), entries);
  return { repo, base: baseInfo, mergeBase, head: commit, hash, files, dirty: [], levels: requiredLevels(files) };
}

// ---------- verdicts ----------

export const cacheDir = (repo) => path.join(repo, '.claude', 'cache', 'eval-gate');
export const verdictPath = (repo, hash, ext = 'json') => path.join(cacheDir(repo), 'verdicts', `${hash}.${ext}`);
export const runDir = (repo, hash) => path.join(cacheDir(repo), 'runs', hash.slice(0, 16));

export function readVerdict(repo, hash) {
  const p = verdictPath(repo, hash);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

/**
 * Does verdict `v` cover `levels`? Returns { ok, missing[], failed[] }.
 * Every required level must be present with verdict PASS.
 */
export function checkVerdict(v, levels) {
  if (!v) return { ok: false, missing: [...levels], failed: [] };
  const missing = levels.filter((l) => !v.levels?.[l]);
  const failed = levels.filter((l) => v.levels?.[l] && v.levels[l].verdict !== 'PASS');
  return { ok: missing.length === 0 && failed.length === 0, missing, failed };
}

/** The command to tell the user to run (only the levels that are missing or failed). */
export function runCommand(levels, all) {
  const needed = all.length && levels.length && levels.length < all.length ? ` --levels ${levels.join(',')}` : '';
  return `node evals/_tools/gate-run.mjs${needed}`;
}
