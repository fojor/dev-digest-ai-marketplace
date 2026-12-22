// Allow/deny table for scripts/write-scope.mjs (spec-creator → specs, implementation-planner → plans).
// Run: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkWritePath, normalizeFeaturesDir } from '../scripts/write-scope.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'write-scope.mjs');

// A throwaway project and scratch dir, realpath'd (macOS /var → /private/var).
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'write-scope-')));
const projectDir = path.join(base, 'repo');
const scratch = path.join(base, 'scratchpad');
for (const d of ['src/app', 'docs/features/legacy-feat', 'docs/features/new-feat', 'docs/features/mine', 'docs/adr', 'specs/mine', scratch]) {
  fs.mkdirSync(path.isAbsolute(d) ? d : path.join(projectDir, d), { recursive: true });
}
after(() => fs.rmSync(base, { recursive: true, force: true }));
// A legacy spec (no Spec ID line) and a spec-creator spec.
fs.writeFileSync(path.join(projectDir, 'docs/features/legacy-feat/spec.md'), '# Legacy — spec & plan\n\nStatus: implemented\n');
fs.writeFileSync(path.join(projectDir, 'docs/features/mine/spec.md'), '# Spec: Mine\n\nSpec ID: mine\nStatus: draft\n');
fs.writeFileSync(path.join(projectDir, 'specs/mine/spec.md'), '# Spec: Mine\n\nSpec ID: mine\nStatus: draft\n');
const opts = { projectDir };

const table = [
  // specs allow
  ['specs', 'docs/features/new-feat/spec.md', true],
  ['specs', 'docs/features/mine/spec.md', true],
  ['specs', 'docs/features/brand-new/spec.md', true],
  // specs deny
  ['specs', 'docs/features/legacy-feat/spec.md', false],
  ['specs', 'docs/features/new-feat/plan.md', false],
  ['specs', 'docs/features/new-feat/design/notes.md', false],
  ['specs', 'docs/features/New Feat/spec.md', false],
  ['specs', 'docs/features/new_feat/spec.md', false],
  ['specs', 'docs/features/spec.md', false],
  ['specs', 'docs/features/a/b/spec.md', false],
  ['specs', 'docs/features/new-feat/../../ONBOARDING.md', false],
  ['specs', 'docs/adr/0005-x.md', false],
  ['specs', 'src/app/page.tsx', false],
  ['specs', '.claude/settings.json', false],
  ['specs', path.join(scratch, 'spec.md'), false],
  ['specs', '', false],
  // plans allow / deny
  ['plans', 'docs/features/team-invites/plan.md', true],
  ['plans', 'docs/features/new-feat/plan.md', true],
  ['plans', 'docs/features/new-feat/spec.md', false],
  ['plans', 'docs/features/new-feat/run.md', false],
  ['plans', 'docs/features/New_Feat/plan.md', false],
  ['plans', 'docs/features/a/b/plan.md', false],
  ['plans', 'docs/features/x/../../ONBOARDING.md', false],
  ['plans', 'src/app/page.tsx', false],
  ['plans', path.join(scratch, 'plan.md'), false],
  ['foo', 'docs/features/new-feat/plan.md', false],
];

for (const [profile, file, allow] of table) {
  test(`${profile}: ${allow ? 'allow' : 'deny'}: ${file || '<empty>'}`, () => {
    const reason = checkWritePath(file, profile, opts);
    if (allow) assert.equal(reason, null);
    else assert.equal(typeof reason, 'string');
  });
}

test('features_dir: a custom folder moves the scope', () => {
  const o = { ...opts, featuresDir: 'specs' };
  assert.equal(checkWritePath('specs/mine/spec.md', 'specs', o), null);
  assert.equal(checkWritePath('specs/other/plan.md', 'plans', o), null);
  assert.equal(typeof checkWritePath('docs/features/new-feat/spec.md', 'specs', o), 'string');
});
test('features_dir: normalised, unsafe values refused', () => {
  assert.equal(normalizeFeaturesDir('./docs/features/'), 'docs/features');
  for (const bad of ['', '/etc', '../x', 'docs/../x', '${user_config.features_dir}', 'C:/x']) {
    assert.equal(normalizeFeaturesDir(bad), null, bad);
    assert.match(checkWritePath('docs/features/new-feat/spec.md', 'specs', { ...opts, featuresDir: bad }), /not a safe/);
  }
});

test('specs: a Write needs the Spec ID line in its content', () => {
  const file = 'docs/features/new-feat/spec.md';
  assert.equal(checkWritePath(file, 'specs', { ...opts, content: '# Spec: X\n\nSpec ID: new-feat\nStatus: draft\n' }), null);
  assert.match(checkWritePath(file, 'specs', { ...opts, content: '# Spec: X\n\nStatus: draft\n' }), /no "Spec ID/);
});
test('specs: an edit may not delete the Spec ID line', () => {
  const file = 'docs/features/mine/spec.md';
  assert.equal(checkWritePath(file, 'specs', { ...opts, edits: [{ old_string: 'Status: draft', new_string: 'Status: approved' }] }), null);
  assert.equal(checkWritePath(file, 'specs', { ...opts, edits: [{ old_string: 'Spec ID: mine\n', new_string: 'Spec ID: mine\n' }] }), null);
  assert.match(checkWritePath(file, 'specs', { ...opts, edits: [{ old_string: 'Spec ID: mine\n', new_string: '' }] }), /removes/);
});
test('absolute project paths are accepted like relative ones', () => {
  assert.equal(checkWritePath(path.join(projectDir, 'docs/features/new-feat/plan.md'), 'plans', opts), null);
});

function runHook(input, ...args) {
  return execFileSync('node', [HOOK, ...args], { input: JSON.stringify({ cwd: projectDir, ...input }) }).toString();
}

test('stdin: spec-creator cannot write code', () => {
  const out = runHook({ agent_type: 'spec-creator', tool_name: 'Write', tool_input: { file_path: 'src/app/page.tsx', content: 'x' } }, 'docs/features');
  const decision = JSON.parse(out).hookSpecificOutput;
  assert.equal(decision.permissionDecision, 'deny');
  assert.match(decision.permissionDecisionReason, /^spec-creator may only write feature specs/);
});
test('stdin: the plugin-scoped agent name is recognised', () => {
  const out = runHook({ agent_type: 'sdd-engineering:implementation-planner', tool_name: 'Edit', tool_input: { file_path: 'src/app/page.tsx', old_string: 'a', new_string: 'b' } });
  assert.match(JSON.parse(out).hookSpecificOutput.permissionDecisionReason, /^implementation-planner may only write implementation plans/);
});
test('stdin: implementation-planner may write its plan', () => {
  assert.equal(runHook({ agent_type: 'implementation-planner', tool_name: 'Write', tool_input: { file_path: 'docs/features/new-feat/plan.md', content: '# Plan' } }, 'docs/features'), '');
});
test('stdin: spec-creator cannot overwrite a legacy spec', () => {
  const out = runHook({ agent_type: 'spec-creator', tool_name: 'Write', tool_input: { file_path: 'docs/features/legacy-feat/spec.md', content: 'Spec ID: legacy-feat\n' } });
  assert.match(JSON.parse(out).hookSpecificOutput.permissionDecisionReason, /legacy spec/);
});
test('stdin: spec-creator may write a new spec with a Spec ID line', () => {
  assert.equal(runHook({ agent_type: 'spec-creator', tool_name: 'Write', tool_input: { file_path: 'docs/features/brand-new/spec.md', content: '# Spec: B\n\nSpec ID: brand-new\n' } }), '');
});
test('stdin: the features_dir argument is honoured', () => {
  assert.equal(runHook({ agent_type: 'spec-creator', tool_name: 'Edit', tool_input: { file_path: 'specs/mine/spec.md', old_string: 'Status: draft', new_string: 'Status: approved' } }, 'specs'), '');
});
test('stdin: missing file_path is denied for an own agent', () => {
  assert.equal(JSON.parse(runHook({ agent_type: 'spec-creator', tool_name: 'Write', tool_input: {} })).hookSpecificOutput.permissionDecision, 'deny');
});
test('stdin: the main session, the implementer and other agents are not restricted', () => {
  const ti = { file_path: 'src/app/page.tsx', content: 'x' };
  assert.equal(runHook({ tool_name: 'Write', tool_input: ti }), '');
  assert.equal(runHook({ agent_type: 'implementer', tool_name: 'Write', tool_input: ti }), '');
  assert.equal(runHook({ agent_type: 'sdd-engineering:implementer', tool_name: 'Write', tool_input: ti }), '');
  assert.equal(runHook({ agent_type: 'other-plugin:spec-creator', tool_name: 'Write', tool_input: ti }), '');
});

// The hook gets features_dir from CLAUDE_PLUGIN_OPTION_FEATURES_DIR (not from ${user_config.…} in args: an unset
// option stops Claude Code from starting the hook at all, and a hook that fails to start does not block the call).
import { spawnSync as spawnSyncEnv } from 'node:child_process';
import { fileURLToPath as toPathEnv } from 'node:url';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinEnv, dirname as dirnameEnv } from 'node:path';

test('features_dir: argv, then CLAUDE_PLUGIN_OPTION_FEATURES_DIR, then docs/features', () => {
  const script = joinEnv(dirnameEnv(toPathEnv(import.meta.url)), '..', 'scripts', 'write-scope.mjs');
  const cwd = realpathSync(mkdtempSync(joinEnv(tmpdir(), 'ws-env-')));
  const run = (file, env = {}) => {
    const input = JSON.stringify({ agent_type: 'sdd-engineering:spec-creator', cwd, tool_name: 'Write',
      tool_input: { file_path: joinEnv(cwd, file), content: '# X\nSpec ID: demo\n' } });
    const { CLAUDE_PLUGIN_OPTION_FEATURES_DIR: _drop, ...base } = process.env;
    const r = spawnSyncEnv(process.execPath, [script], { input, env: { ...base, ...env }, encoding: 'utf8' });
    return r.stdout.includes('"deny"') ? 'deny' : 'allow';
  };
  assert.equal(run('docs/features/demo/spec.md'), 'allow');
  assert.equal(run('specs/demo/spec.md'), 'deny');
  assert.equal(run('specs/demo/spec.md', { CLAUDE_PLUGIN_OPTION_FEATURES_DIR: 'specs' }), 'allow');
  assert.equal(run('docs/features/demo/spec.md', { CLAUDE_PLUGIN_OPTION_FEATURES_DIR: 'specs' }), 'deny');
});
