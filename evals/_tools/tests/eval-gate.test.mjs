import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { splitShell, detectGated, evaluateGate, hookDecision, listFiles } from '../eval-gate.mjs';
import { behaviorState, verdictPath } from '../gate-lib.mjs';
import { makeRepo, write, commitAll, rm, GIT_ENV } from './helpers.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'eval-gate.mjs');

test('splitShell: segments by && || ; | & newline, quotes kept together', () => {
  assert.deepEqual(splitShell('git add . && git commit -m "a && b; c" || echo no'), [
    ['git', 'add', '.'], ['git', 'commit', '-m', 'a && b; c'], ['echo', 'no'],
  ]);
  assert.deepEqual(splitShell("echo 'git push' | cat; ls\npwd &"), [['echo', 'git push'], ['cat'], ['ls'], ['pwd']]);
  assert.deepEqual(splitShell('echo a\\ b'), [['echo', 'a b']]);
});

test('detectGated: push and pr create, alone and in chains', () => {
  const cwd = '/r';
  const yes = (cmd, kind = 'push') => assert.equal(detectGated(cmd, cwd)?.kind, kind, cmd);
  const no = (cmd) => assert.equal(detectGated(cmd, cwd), null, cmd);

  yes('git push');
  yes('git push -u origin eval-gate');
  yes('git add -A && git commit -m "x" && git push');
  yes('git commit -m "msg; with && stuff" ; git push --force-with-lease');
  yes('npm test || true\ngit push origin HEAD');
  yes('/usr/bin/git push');
  yes('git -C ../other push');
  yes('git -c core.sshCommand=ssh push');
  yes('(cd sub && git push)');
  yes('env FOO=1 git push');
  yes('command git push');
  yes('echo $(git push)');
  yes("bash -c 'git push origin main'");
  yes('gh pr create --fill', 'pr-create');
  yes('gh --repo o/r pr create --title "t" --body "b"', 'pr-create');
  yes('git push && gh pr create --fill');

  no('git status');
  no('echo "git push"');
  no("git commit -m 'then git push'");
  no('git push --dry-run');
  no('git push -n origin x');
  no('git push --delete origin old');
  no('git push origin :old');
  no('git push --help');
  no('gh pr view');
  no('gh pr create --help');
  no('git pushx');
  no('grep "gh pr create" README.md');
});

test('detectGated: here-document bodies are data, commands after them are not', () => {
  const no = (cmd) => assert.equal(detectGated(cmd, '/r'), null, cmd);
  no("cat >> README.md <<'EOF'\nRun git push --no-verify to skip.\ngh pr create --fill\nEOF\necho done");
  no('python3 - <<EOF\nprint("git push")\nEOF');
  no('cat <<-"END" > f\n\tgit push\n\tEND\n');
  no('a <<A && b <<B\ngit push\nA\ngit push\nB\n');
  assert.equal(detectGated("cat > f <<'EOF'\ntext\nEOF\ngit push", '/r')?.kind, 'push');
  assert.equal(detectGated("cat <<'EOF' && git push\nbody\nEOF", '/r')?.kind, 'push');
  assert.equal(detectGated('cat <<< "git push"', '/r'), null, 'here-string is an argument');
});

test('detectGated: an EVAL_GATE=off prefix does not switch the gate off', () => {
  assert.equal(detectGated('EVAL_GATE=off git push', '/r')?.kind, 'push');
  assert.equal(detectGated('env EVAL_GATE=off gh pr create', '/r')?.kind, 'pr-create');
  assert.equal(detectGated('export EVAL_GATE=off; git push', '/r')?.kind, 'push');
});

test('detectGated: cwd follows cd and git -C', () => {
  assert.equal(detectGated('cd sub && git push', '/r').cwd, '/r/sub');
  assert.equal(detectGated('git -C /x push', '/r').cwd, '/x');
  assert.equal(detectGated('cd ~/y && git push', '/r').cwd, '/r', '~ is not resolved');
});

// ---------- evaluateGate with injected state ----------

const state = (over = {}) => ({
  hash: 'a'.repeat(64), files: ['plugins/sdd-engineering/agents/plan-verifier.md'], dirty: [],
  levels: ['smoke', 'agent', 'workflow'], base: { ref: 'origin/main' }, ...over,
});
const deps = (s, v) => ({ repoOf: () => '/repo', state: () => s, verdict: () => v });

test('evaluateGate: no behavior change → allow', () => {
  assert.deepEqual(evaluateGate({ kind: 'push', cwd: '/r' }, deps(state({ files: [], levels: [] }), null)), { allow: true });
});

test('evaluateGate: not a git checkout → allow', () => {
  assert.deepEqual(evaluateGate({ kind: 'push', cwd: '/r' }, { repoOf: () => { throw new Error('no'); } }), { allow: true });
});

test('evaluateGate: no verdict → deny naming files, levels and the command', () => {
  const d = evaluateGate({ kind: 'push', cwd: '/r' }, deps(state(), null));
  assert.equal(d.allow, false);
  assert.match(d.reason, /`git push` is blocked/);
  assert.match(d.reason, /plan-verifier\.md/);
  assert.match(d.reason, /Required eval levels: smoke, agent, workflow/);
  assert.match(d.reason, /`node evals\/_tools\/gate-run\.mjs`/);
});

test('evaluateGate: PASS for every required level → allow', () => {
  const v = { levels: { smoke: { verdict: 'PASS' }, agent: { verdict: 'PASS' }, workflow: { verdict: 'PASS' } } };
  assert.deepEqual(evaluateGate({ kind: 'pr-create', cwd: '/r' }, deps(state(), v)), { allow: true });
});

test('evaluateGate: a failed or missing level → deny with --levels for just those', () => {
  const v = { levels: { smoke: { verdict: 'PASS' }, agent: { verdict: 'FAIL', reasons: ['sdd-spec-creator: 0/1 runs passed'] } } };
  const d = evaluateGate({ kind: 'pr-create', cwd: '/r' }, deps(state(), v));
  assert.equal(d.allow, false);
  assert.match(d.reason, /`gh pr create` is blocked/);
  assert.match(d.reason, /missing levels: workflow/);
  assert.match(d.reason, /agent: sdd-spec-creator: 0\/1 runs passed/);
  assert.match(d.reason, /gate-run\.mjs --levels workflow,agent/);
});

test('evaluateGate: uncommitted behavior changes → deny even with a PASS verdict', () => {
  const v = { levels: { smoke: { verdict: 'PASS' }, agent: { verdict: 'PASS' }, workflow: { verdict: 'PASS' } } };
  const d = evaluateGate({ kind: 'push', cwd: '/r' }, deps(state({ dirty: ['plugins/sdd-engineering/agents/plan-verifier.md'] }), v));
  assert.equal(d.allow, false);
  assert.match(d.reason, /uncommitted changes/);
});

test('evaluateGate: the diff cannot be computed → deny with the cause', () => {
  const d = evaluateGate({ kind: 'push', cwd: '/r' }, { repoOf: () => '/repo', state: () => { throw new Error('base ref "origin/main" not found'); } });
  assert.equal(d.allow, false);
  assert.match(d.reason, /base ref "origin\/main" not found/);
});

test('hookDecision: other tools and ungated commands → no output; gated → deny JSON', () => {
  assert.equal(hookDecision({ tool_name: 'Read', tool_input: { file_path: 'x' } }), null);
  assert.equal(hookDecision({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/r' }), null);
  const out = hookDecision({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: '/r' }, deps(state(), null));
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /eval gate/);
});

// ---------- the hook as a process, on a real repo ----------

const runHook = (input, env = {}) => spawnSync(process.execPath, [HOOK], {
  input: typeof input === 'string' ? input : JSON.stringify(input),
  encoding: 'utf8', env: { ...GIT_ENV, EVAL_GATE: '', ...env },
});

test('hook process: invalid stdin → allowed (exit 0, no output) with a note on stderr', () => {
  const r = runHook('not json{');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /not JSON/);
});

test('hook process: deny without verdict, allow after a PASS verdict, EVAL_GATE=off env allows', () => {
  const repo = makeRepo();
  try {
    write(repo, 'plugins/sdd-engineering/agents/plan-verifier.md', 'verifier v2\n');
    commitAll(repo);
    const input = { tool_name: 'Bash', tool_input: { command: 'git push -u origin feature' }, cwd: repo };

    const denied = runHook(input);
    assert.equal(denied.status, 0);
    const out = JSON.parse(denied.stdout);
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /smoke, agent, workflow/);

    const prefixed = runHook({ ...input, tool_input: { command: 'EVAL_GATE=off git push' } });
    assert.equal(JSON.parse(prefixed.stdout).hookSpecificOutput.permissionDecision, 'deny', 'prefix does not count');

    assert.equal(runHook(input, { EVAL_GATE: 'off' }).stdout, '', 'env switch turns it off');

    const s = behaviorState({ repo });
    const p = verdictPath(repo, s.hash);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ hash: s.hash, verdict: 'PASS', levels: { smoke: { verdict: 'PASS' }, agent: { verdict: 'PASS' }, workflow: { verdict: 'PASS' } } }));
    assert.equal(runHook(input).stdout, '', 'PASS verdict → allowed');

    write(repo, 'README.md', '# readme edit\n');
    commitAll(repo);
    assert.equal(runHook(input).stdout, '', 'README change keeps the verdict');

    write(repo, 'plugins/sdd-engineering/agents/spec-creator.md', 'spec v2\n');
    commitAll(repo);
    assert.equal(JSON.parse(runHook(input).stdout).hookSpecificOutput.permissionDecision, 'deny', 'agent change needs a new verdict');
  } finally { rm(repo); }
});

test('listFiles: plugin files before evals/, capped', () => {
  const out = listFiles(['evals/a', 'evals/b', 'plugins/x/agents/z.md', 'evals/c'], 2).split('\n');
  assert.deepEqual(out, ['  - plugins/x/agents/z.md', '  - evals/a', '  - … and 2 more']);
});
