import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isBehaviorPath, requiredLevels, behaviorState, behaviorStateForCommit, checkVerdict, runCommand,
} from '../gate-lib.mjs';
import { makeRepo, write, commitAll, git, rm } from './helpers.mjs';

test('isBehaviorPath: agents, skills, hooks, scripts, plugin.json and evals — not docs, README, site, eval results', () => {
  for (const p of [
    'plugins/sdd-engineering/agents/implementer.md',
    'plugins/x/skills/run-plan/SKILL.md',
    'plugins/x/hooks/hooks.json',
    'plugins/x/scripts/a.mjs',
    'plugins/x/.claude-plugin/plugin.json',
    'evals/sdd-run-plan/case.yaml',
    'evals/_tools/gate-lib.mjs',
    'evals/baseline/summary.json',
  ]) assert.equal(isBehaviorPath(p), true, p);
  for (const p of [
    'README.md', 'plugins/x/README.md', 'plugins/x/CHANGELOG.md', 'plugins/x/tests/a.test.mjs',
    'docs/COST-BASELINE.md', 'site/src/index.astro', 'evals/results/2026/aggregate-result.json',
    '.github/workflows/validate.yml', 'plugins/x/.claude-plugin/marketplace.json',
  ]) assert.equal(isBehaviorPath(p), false, p);
});

test('requiredLevels: no behavior files → none; any → smoke+agent; the run-plan chain → + workflow', () => {
  assert.deepEqual(requiredLevels([]), []);
  assert.deepEqual(requiredLevels(['README.md', 'docs/x.md']), []);
  assert.deepEqual(requiredLevels(['plugins/sdd-engineering/agents/spec-creator.md']), ['smoke', 'agent']);
  assert.deepEqual(requiredLevels(['evals/sdd-unrelated-request/case.yaml']), ['smoke', 'agent']);
  assert.deepEqual(requiredLevels(['plugins/research-tools/.claude-plugin/plugin.json']), ['smoke', 'agent']);
  for (const p of [
    'plugins/sdd-engineering/skills/run-plan/SKILL.md',
    'plugins/sdd-engineering/agents/implementer.md',
    'plugins/sdd-engineering/agents/plan-verifier.md',
    'plugins/architecture-review/agents/architecture-reviewer.md',
    'plugins/architecture-review/.claude-plugin/plugin.json',
    'evals/sdd-run-plan/graders/order.md',
  ]) assert.deepEqual(requiredLevels([p, 'README.md']), ['smoke', 'agent', 'workflow'], p);
  // a non-behavior file of architecture-review does not need anything
  assert.deepEqual(requiredLevels(['plugins/architecture-review/README.md']), []);
});

test('hash: same diff → same hash; README/site/plugin README change → same hash; agent change → other hash', () => {
  const repo = makeRepo();
  try {
    const empty = behaviorState({ repo });
    assert.deepEqual(empty.files, []);
    assert.deepEqual(empty.levels, []);

    write(repo, 'plugins/sdd-engineering/agents/plan-verifier.md', 'verifier v2\n');
    const a = behaviorState({ repo });
    assert.deepEqual(a.files, ['plugins/sdd-engineering/agents/plan-verifier.md']);
    assert.deepEqual(a.levels, ['smoke', 'agent', 'workflow']);
    assert.deepEqual(a.dirty, ['plugins/sdd-engineering/agents/plan-verifier.md']);
    assert.equal(behaviorState({ repo }).hash, a.hash, 'stable on recompute');

    write(repo, 'README.md', '# changed\n');
    write(repo, 'site/index.md', 'changed\n');
    write(repo, 'plugins/sdd-engineering/README.md', 'changed\n');
    write(repo, 'docs/new.md', 'new\n');
    assert.equal(behaviorState({ repo }).hash, a.hash, 'non-behavior changes keep the hash');

    commitAll(repo);
    const committed = behaviorState({ repo });
    assert.equal(committed.hash, a.hash, 'committing does not change the hash');
    assert.deepEqual(committed.dirty, []);
    assert.equal(behaviorStateForCommit({ repo, commit: 'HEAD' }).hash, a.hash, 'commit hash = clean worktree hash');

    write(repo, 'plugins/sdd-engineering/agents/spec-creator.md', 'spec v2\n');
    const b = behaviorState({ repo });
    assert.notEqual(b.hash, a.hash, 'another agent change → another hash');
    assert.deepEqual(b.levels, ['smoke', 'agent', 'workflow']);

    write(repo, 'plugins/sdd-engineering/agents/spec-creator.md', 'spec v1\n');
    assert.equal(behaviorState({ repo }).hash, a.hash, 'reverting the edit restores the hash');
  } finally { rm(repo); }
});

test('hash: an untracked behavior file hashes the same before and after it is committed', () => {
  const repo = makeRepo();
  try {
    write(repo, 'plugins/sdd-engineering/skills/new-skill/SKILL.md', 'new\n');
    const before = behaviorState({ repo });
    assert.deepEqual(before.files, ['plugins/sdd-engineering/skills/new-skill/SKILL.md']);
    assert.deepEqual(before.dirty, before.files);
    commitAll(repo);
    assert.equal(behaviorState({ repo }).hash, before.hash);
    assert.equal(behaviorStateForCommit({ repo, commit: 'HEAD' }).hash, before.hash);
  } finally { rm(repo); }
});

test('hash: executable bit and deletions count; eval results do not', () => {
  const repo = makeRepo();
  try {
    write(repo, 'plugins/sdd-engineering/hooks/guard.sh', '#!/bin/sh\n');
    const plain = behaviorState({ repo }).hash;
    fs.chmodSync(path.join(repo, 'plugins/sdd-engineering/hooks/guard.sh'), 0o755);
    assert.notEqual(behaviorState({ repo }).hash, plain, 'mode change → other hash');
    commitAll(repo);
    const s = behaviorState({ repo });
    assert.equal(behaviorStateForCommit({ repo, commit: 'HEAD' }).hash, s.hash, 'mode survives the commit');

    write(repo, 'evals/results/2026/aggregate-result.json', '{}');
    assert.equal(behaviorState({ repo }).hash, s.hash, 'evals/results is ignored');

    fs.rmSync(path.join(repo, 'plugins/sdd-engineering/agents/spec-creator.md'));
    const del = behaviorState({ repo });
    assert.notEqual(del.hash, s.hash);
    assert.ok(del.files.includes('plugins/sdd-engineering/agents/spec-creator.md'));
  } finally { rm(repo); }
});

test('hash: a rebase over a README-only base commit keeps it; over a base agent change it changes', () => {
  const repo = makeRepo();
  try {
    write(repo, 'plugins/sdd-engineering/agents/spec-creator.md', 'spec v2\n');
    commitAll(repo);
    const h = behaviorState({ repo }).hash;

    git(repo, 'checkout', '-q', 'main');
    write(repo, 'README.md', '# main moved\n');
    commitAll(repo, 'readme on main');
    git(repo, 'checkout', '-q', 'feature');
    git(repo, 'rebase', '-q', 'main');
    assert.equal(behaviorState({ repo }).hash, h, 'README-only base change keeps the hash');

    git(repo, 'checkout', '-q', 'main');
    write(repo, 'plugins/sdd-engineering/agents/plan-verifier.md', 'verifier on main\n');
    commitAll(repo, 'agent on main');
    git(repo, 'checkout', '-q', 'feature');
    git(repo, 'rebase', '-q', 'main');
    assert.notEqual(behaviorState({ repo }).hash, h, 'base behavior change → other hash');
  } finally { rm(repo); }
});

test('missing base ref → a clear error', () => {
  const repo = makeRepo();
  try {
    assert.throws(() => behaviorState({ repo, base: 'origin/nope' }), /base ref "origin\/nope" not found/);
  } finally { rm(repo); }
});

test('checkVerdict: every required level must be PASS', () => {
  assert.deepEqual(checkVerdict(null, ['smoke', 'agent']), { ok: false, missing: ['smoke', 'agent'], failed: [] });
  const v = { levels: { smoke: { verdict: 'PASS' }, agent: { verdict: 'FAIL' } } };
  assert.deepEqual(checkVerdict(v, ['smoke']), { ok: true, missing: [], failed: [] });
  assert.deepEqual(checkVerdict(v, ['smoke', 'agent', 'workflow']), { ok: false, missing: ['workflow'], failed: ['agent'] });
});

test('runCommand names --levels only for a subset', () => {
  assert.equal(runCommand(['smoke', 'agent'], ['smoke', 'agent']), 'node evals/_tools/gate-run.mjs');
  assert.equal(runCommand(['workflow'], ['smoke', 'agent', 'workflow']), 'node evals/_tools/gate-run.mjs --levels workflow');
});
