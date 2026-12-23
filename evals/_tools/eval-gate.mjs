#!/usr/bin/env node
// PreToolUse hook (Bash) of this repository (wired in .claude/settings.json; plugin users do not get it).
// `gh pr create` and `git push` need a PASS eval-gate verdict for the current behavior hash when the
// branch changes behavior files (gate-lib.mjs). The hook never runs evals: it checks the verdict and says
// which command to run.
//  - every `git push` is gated, not only to a branch with an open PR: a push is how a change reaches the
//    PR either way, and asking `gh` about PRs costs a network call per push and fails open offline;
//  - a push with uncommitted behavior changes is refused: what is pushed would not be what was evaluated;
//  - `git push --dry-run | --delete | :branch | --help` and `gh pr create --help` are not gated.
// Off only with EVAL_GATE=off in the environment Claude Code runs with (e.g. settings.local.json "env");
// a prefix inside the command does not count. Unreadable input → allowed, with a note on stderr.

import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_BASE, behaviorState, readVerdict, checkVerdict, runCommand, verdictPath } from './gate-lib.mjs';

// ---------- command parsing ----------

/** Quote-aware split of a shell command into segments (&&, ||, ;, |, &, newline, parens) of word tokens. */
export function splitShell(cmd) {
  const segments = [];
  let words = [];
  let cur = '';
  let has = false;
  let quote = null;
  const endWord = () => { if (has) words.push(cur); cur = ''; has = false; };
  const endSeg = () => { endWord(); if (words.length) segments.push(words); words = []; };
  const heredocs = []; // pending { delim, strip } — their bodies start at the next newline and are data
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (!quote && cmd.startsWith('<<<', i)) { endWord(); i += 2; continue; } // here-string: its word is an argument
    if (!quote && c === '<' && cmd[i + 1] === '<') {
      // here-document: `<<[-] [quotes]DELIM`
      let j = i + 2;
      const strip = cmd[j] === '-';
      if (strip) j++;
      while (cmd[j] === ' ' || cmd[j] === '\t') j++;
      let delim = '';
      while (j < cmd.length && !/[\s;&|<>()]/.test(cmd[j])) { if (!`'"\\`.includes(cmd[j])) delim += cmd[j]; j++; }
      if (delim) { endWord(); heredocs.push({ delim, strip }); i = j - 1; continue; }
    }
    if (!quote && c === '\n' && heredocs.length) {
      endSeg();
      let k = i + 1;
      for (const h of heredocs.splice(0)) {
        for (;;) {
          if (k >= cmd.length) break;
          const nl = cmd.indexOf('\n', k);
          const line = cmd.slice(k, nl < 0 ? cmd.length : nl);
          k = nl < 0 ? cmd.length : nl + 1;
          if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) break;
        }
      }
      i = k - 1;
      continue;
    }
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < cmd.length) cur += cmd[++i];
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (c === '\\' && i + 1 < cmd.length) {
      if (cmd[i + 1] === '\n') { i++; continue; } // line continuation
      cur += cmd[++i]; has = true; continue;
    }
    if (c === ' ' || c === '\t') { endWord(); continue; }
    if (c === '\n' || c === ';') { endSeg(); continue; }
    if (c === '&' || c === '|') { endSeg(); if (cmd[i + 1] === c) i++; continue; }
    if (c === '(' || c === ')' || c === '{' || c === '}' || c === '`') { endSeg(); continue; }
    if (c === '$' && cmd[i + 1] === '(') { endSeg(); i++; continue; }
    cur += c; has = true;
  }
  endSeg();
  return segments;
}

const WRAPPERS = new Set(['env', 'command', 'time', 'nice', 'nohup', 'exec', 'builtin', 'sudo', 'xargs']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);

/** Drop leading VAR=value assignments and wrappers like `env`, `command`. */
function stripPrefix(words) {
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) { i++; continue; }
    if (WRAPPERS.has(w)) { i++; while (i < words.length && words[i].startsWith('-')) i++; continue; }
    break;
  }
  return words.slice(i);
}

const base = (w) => path.basename(w ?? '');
const HARMLESS_PUSH = new Set(['--dry-run', '-n', '--delete', '-d', '--help', '-h']);

/**
 * Find a gated action in a shell command: { kind: 'pr-create' | 'push', cwd } or null.
 * `cwd` follows `cd <dir>` segments and `git -C <dir>`, relative to `startCwd`.
 * `sh -c '<script>'` is parsed recursively.
 */
export function detectGated(cmd, startCwd) {
  let cwd = startCwd;
  for (const raw of splitShell(String(cmd ?? ''))) {
    const words = stripPrefix(raw);
    if (!words.length) continue;
    const prog = base(words[0]);
    if (prog === 'cd' || prog === 'pushd') {
      const dir = words.find((w, i) => i > 0 && !w.startsWith('-'));
      if (dir && !dir.startsWith('~') && !dir.includes('$')) cwd = path.resolve(cwd, dir);
      continue;
    }
    if (SHELLS.has(prog)) {
      const c = words.indexOf('-c');
      if (c > 0 && words[c + 1]) {
        const inner = detectGated(words[c + 1], cwd);
        if (inner) return inner;
      }
      continue;
    }
    if (prog === 'gh') {
      const pr = words.indexOf('pr', 1);
      const flags = words.slice(1).filter((w) => w.startsWith('-'));
      if (pr > 0 && words[pr + 1] === 'create' && !flags.some((f) => f === '--help' || f === '-h')) return { kind: 'pr-create', cwd };
      continue;
    }
    if (prog === 'git') {
      let i = 1;
      let dir = cwd;
      while (i < words.length && words[i].startsWith('-')) {
        const opt = words[i];
        if (opt === '-C') { dir = path.resolve(dir, words[i + 1] ?? '.'); i += 2; continue; }
        if (['-c', '--git-dir', '--work-tree', '--namespace'].includes(opt)) { i += 2; continue; }
        i++;
      }
      if (words[i] !== 'push') continue;
      const args = words.slice(i + 1);
      const harmless = args.some((a) => HARMLESS_PUSH.has(a)) || args.some((a) => /^:/.test(a));
      if (!harmless) return { kind: 'push', cwd: dir };
    }
  }
  return null;
}

// ---------- gate ----------

/** Plugin files first (they are what changes behavior), then evals/; at most `n` lines. */
export const listFiles = (xs, n = 8) => {
  const sorted = [...xs].sort((a, b) => Number(!a.startsWith('plugins/')) - Number(!b.startsWith('plugins/')) || a.localeCompare(b));
  return sorted.slice(0, n).map((f) => `  - ${f}`).join('\n') + (xs.length > n ? `\n  - … and ${xs.length - n} more` : '');
};
const list = listFiles;

/** Decide for a gated action: { allow: true } or { allow: false, reason }. Deps are injectable for tests. */
export function evaluateGate({ kind, cwd }, deps = {}) {
  const {
    state: getState = (repo) => behaviorState({ repo, base: process.env.EVAL_GATE_BASE || DEFAULT_BASE }),
    verdict: getVerdict = readVerdict,
    repoOf = (dir) => execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(),
  } = deps;

  let repo;
  try { repo = repoOf(cwd); } catch { return { allow: true }; } // not a git checkout → not ours

  const action = kind === 'push' ? '`git push`' : '`gh pr create`';
  let s;
  try { s = getState(repo); } catch (e) {
    return { allow: false, reason: `eval gate: cannot compute the behavior diff (${e.message}). Fix that and retry; the user can switch the gate off with EVAL_GATE=off.` };
  }
  if (!s.levels.length) return { allow: true };

  if (s.dirty.length) {
    return {
      allow: false,
      reason: `eval gate: ${action} is blocked — behavior files have uncommitted changes, so what would be pushed is not what an eval verdict covers:\n${list(s.dirty)}\nCommit (or stash) them, then retry. The change needs a PASS verdict for: ${s.levels.join(', ')}${checkVerdict(getVerdict(repo, s.hash), s.levels).ok ? ' (it has one for the current files, and committing keeps it)' : ` — run \`${runCommand(s.levels, s.levels)}\``}.`,
    };
  }

  const v = getVerdict(repo, s.hash);
  const check = checkVerdict(v, s.levels);
  if (check.ok) return { allow: true };

  const short = s.hash.slice(0, 16);
  const redo = [...check.missing, ...check.failed];
  const cmd = runCommand(v ? redo : s.levels, s.levels);
  const head = `eval gate: ${action} is blocked — this branch changes plugin behavior files against ${s.base.ref}:\n${list(s.files)}\nRequired eval levels: ${s.levels.join(', ')}.`;
  if (!v) {
    return { allow: false, reason: `${head}\nThere is no eval verdict for the current behavior hash ${short} (never run, or the files changed since). Run \`${cmd}\` (it runs the real evals: ~$0.70 for smoke, ~$1.50 for agent, ~$0.60 for workflow, a few minutes), then retry.` };
  }
  const failed = check.failed.map((l) => `  - ${l}: ${(v.levels[l].reasons ?? []).slice(0, 3).join('; ') || 'FAIL'}`).join('\n');
  return {
    allow: false,
    reason: `${head}\nThe verdict for hash ${short} does not cover them:${check.missing.length ? `\n  missing levels: ${check.missing.join(', ')}` : ''}${failed ? `\n  failed levels:\n${failed}` : ''}\nFix the cause (report: ${verdictPath(repo, s.hash, 'md')}), then run \`${cmd}\` and retry.`,
  };
}

// ---------- hook entry ----------

export function hookDecision(input, deps = {}) {
  if (input?.tool_name && input.tool_name !== 'Bash') return null;
  const cwd = input?.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const gated = detectGated(input?.tool_input?.command, cwd);
  if (!gated) return null;
  let d;
  try { d = evaluateGate(gated, deps); } catch (e) {
    d = { allow: false, reason: `eval gate failed (${e.message}); not allowing ${gated.kind} until it works. The user can set EVAL_GATE=off.` };
  }
  if (d.allow) return null;
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.reason } };
}

async function main() {
  if (process.env.EVAL_GATE === 'off') return;
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  let input;
  try { input = JSON.parse(data); } catch {
    process.stderr.write('eval gate: hook input is not JSON — command not checked\n');
    return;
  }
  const out = hookDecision(input);
  if (out) process.stdout.write(JSON.stringify(out));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
