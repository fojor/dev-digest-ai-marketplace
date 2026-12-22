// Allow/deny table for the read-only command check (scripts/lib/shell.mjs) used by check-bash.mjs for
// spec-creator and implementation-planner.
// Run: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkCommand, ownAgent } from '../scripts/lib/shell.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-bash.mjs');

const ALLOW = [
  "date README.md",
  "find src test -type f -mmin -45 -print | head -n 20 && date",
  'git log --oneline -5 -- docs/features/export-csv/spec.md',
  "git branch --show-current | tr '/' '-'",
  "jq '.scripts' package.json",
  'grep -rn "a|b" src',
  "sed -n '1,80p' TESTING.md",
  'ls -la 2>/dev/null',
  "find . -name '*.ts' -not -path '*/node_modules/*'",
  'git diff main...HEAD --stat',
  'head -50 a && wc -l b',
  'git status --short -- docs/features/x',
  'git branch --list',
  'git branch --contains abc123',
  'git reflog',
  'git reflog show HEAD',
  'sort -u a.txt',
  'uniq a.txt',
  "sed -n '$p' f",
  // harmless redirect, allowed env prefix
  'git log 2>&1 | head -5',
  'DOCKER_HOST=unix://$HOME/.orbstack/run/docker.sock ls',
];

const DENY = [
  'echo "$(rm x)"',
  'echo `id`',
  'cat a > b',
  'cat a >> b',
  'sed -i s/a/b/ f',
  'find . -delete',
  'find . -exec rm {} \\;',
  'git checkout x',
  'git branch -D x',
  'cat ~/.ssh/id_rsa',
  'cat ~/.aws/credentials',
  'cat .env.local',
  "echo 'unterminated",
  'rm x',
  'node -e 1',
  'npm i',
  'pnpm install',
  'git log --output=x',
  'git diff --output x',
  'git grep -Orm foo',
  'git grep --open-files-in-pager=rm foo',
  'git reflog expire --all',
  'git reflog delete HEAD@{0}',
  'git branch newname',
  'sort -o out in',
  'uniq in out',
  'tree -o out',
  'rg --pre touch x',
  'file -C -m x',
  "sed -n 'w out' f",
  "sed -n '1p;w out' f",
  "sed 's/a/b/' f",
  "awk '{print}' f",
  'GIT_EXTERNAL_DIFF=touch git diff',
  'ls &',
  "sed -n '1,5p' f '--in-place'",
  '',
];

for (const cmd of ALLOW) {
  test(`allow: ${cmd}`, () => assert.equal(checkCommand(cmd), null));
}
for (const cmd of DENY) {
  test(`deny: ${cmd || '<empty>'}`, () => assert.equal(typeof checkCommand(cmd), 'string'));
}

test('ownAgent: bare and plugin-scoped names of this plugin, nothing else', () => {
  assert.equal(ownAgent('spec-creator', ['spec-creator']), 'spec-creator');
  assert.equal(ownAgent('sdd-engineering:spec-creator', ['spec-creator']), 'spec-creator');
  assert.equal(ownAgent('other-plugin:spec-creator', ['spec-creator']), null);
  assert.equal(ownAgent('implementer', ['spec-creator']), null);
  assert.equal(ownAgent(undefined, ['spec-creator']), null);
  assert.equal(ownAgent('a:b:c', ['c']), null);
});

function runHook(command, agentType) {
  const input = { tool_name: 'Bash', tool_input: { command } };
  if (agentType) input.agent_type = agentType;
  return execFileSync('node', [HOOK], { input: JSON.stringify(input) }).toString();
}

test('stdin: an allowed command prints nothing', () => {
  assert.equal(runHook('git log 2>&1 | head -1', 'implementation-planner'), '');
});
test('stdin: a denied command names the agent', () => {
  const out = JSON.parse(runHook('rm x', 'sdd-engineering:implementation-planner'));
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^implementation-planner is read-only/);
});
test('stdin: spec-creator is read-only too', () => {
  const out = JSON.parse(runHook('cat x > y', 'spec-creator'));
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^spec-creator is read-only/);
});
test('stdin: the main session (no agent_type) is not restricted', () => {
  assert.equal(runHook('rm x'), '');
});
test('stdin: the implementer and other plugins\' agents are not restricted', () => {
  assert.equal(runHook('rm x', 'implementer'), '');
  assert.equal(runHook('rm x', 'architecture-review:architecture-reviewer'), '');
  assert.equal(runHook('rm x', 'another-plugin:spec-creator'), '');
});
test('stdin: unparseable input is denied', () => {
  const out = execFileSync('node', [HOOK], { input: 'not json' }).toString();
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'deny');
});
