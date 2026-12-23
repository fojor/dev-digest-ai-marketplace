#!/usr/bin/env node
// Optional git `pre-push` hook: the same eval gate for pushes from any tool on this machine.
// Installed only on request: node evals/_tools/install-git-hook.mjs
//
// Every pushed branch commit that changes behavior files (gate-lib.mjs) must have a PASS verdict for its
// hash (behaviorStateForCommit — equal to the working-tree hash of a clean checkout of that commit).
// It never runs evals: it says which command to run. Branch deletes and tags are not checked.
// Bypass: `git push --no-verify`, or EVAL_GATE=off. Exit 0 = push continues · 1 = push refused.

import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_BASE, behaviorStateForCommit, readVerdict, checkVerdict, runCommand } from './gate-lib.mjs';

const ZERO = /^0+$/;

/** Parse git's pre-push stdin: "<local ref> <local sha> <remote ref> <remote sha>" per line. */
export function parsePushLines(text) {
  return String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [localRef, localSha, remoteRef, remoteSha] = l.split(/\s+/);
    return { localRef, localSha, remoteRef, remoteSha };
  });
}

/** Problems of the pushed refs (empty = push may continue). Deps are injectable for tests. */
export function checkPush({ repo, lines, base = process.env.EVAL_GATE_BASE || DEFAULT_BASE }, deps = {}) {
  const { stateFor = behaviorStateForCommit, verdict = readVerdict } = deps;
  const problems = [];
  for (const l of lines) {
    if (!l.localSha || ZERO.test(l.localSha)) continue; // branch delete
    if (!l.remoteRef?.startsWith('refs/heads/')) continue; // tags etc.
    const branch = l.remoteRef.slice('refs/heads/'.length);
    let s;
    try { s = stateFor({ repo, base, commit: l.localSha }); } catch (e) {
      problems.push(`${branch}: cannot compute the behavior diff of ${l.localSha.slice(0, 10)} against ${base} (${e.message})`);
      continue;
    }
    if (!s.levels.length) continue;
    const v = verdict(repo, s.hash);
    const c = checkVerdict(v, s.levels);
    if (c.ok) continue;
    const redo = v ? [...c.missing, ...c.failed] : s.levels;
    problems.push(`${branch}: commit ${l.localSha.slice(0, 10)} changes ${s.files.length} behavior file(s) and has no PASS eval verdict for ${redo.join(', ')} (hash ${s.hash.slice(0, 16)}). Check out that commit with a clean tree and run \`${runCommand(redo, s.levels)}\`.`);
  }
  return problems;
}

async function main() {
  if (process.env.EVAL_GATE === 'off') return 0;
  const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  let problems;
  try { problems = checkPush({ repo, lines: parsePushLines(data) }); } catch (e) {
    problems = [`eval gate pre-push check failed: ${e.message}`];
  }
  if (!problems.length) return 0;
  process.stderr.write(`\neval gate: push refused — behavior changes without a PASS eval verdict.\n${problems.map((p) => `  - ${p}`).join('\n')}\n(Bypass only if you must: git push --no-verify)\n\n`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
