import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parsePushLines, checkPush } from '../git-pre-push.mjs';
import { run, MARKER } from '../install-git-hook.mjs';
import { behaviorStateForCommit, verdictPath } from '../gate-lib.mjs';
import { makeRepo, write, commitAll, git, rm } from './helpers.mjs';

const ZERO = '0'.repeat(40);

test('parsePushLines', () => {
  assert.deepEqual(parsePushLines(`refs/heads/f abc refs/heads/f ${ZERO}\n\n`), [
    { localRef: 'refs/heads/f', localSha: 'abc', remoteRef: 'refs/heads/f', remoteSha: ZERO },
  ]);
});

test('checkPush: behavior commit without verdict refused; with PASS allowed; deletes, tags, docs-only skipped', () => {
  const repo = makeRepo();
  try {
    write(repo, 'README.md', '# docs only\n');
    commitAll(repo);
    const docsSha = git(repo, 'rev-parse', 'HEAD');
    assert.deepEqual(checkPush({ repo, base: 'main', lines: parsePushLines(`refs/heads/feature ${docsSha} refs/heads/feature ${ZERO}`) }), []);

    write(repo, 'plugins/sdd-engineering/agents/spec-creator.md', 'spec v2\n');
    commitAll(repo);
    const sha = git(repo, 'rev-parse', 'HEAD');
    const lines = parsePushLines(`refs/heads/feature ${sha} refs/heads/feature ${ZERO}`);
    const problems = checkPush({ repo, base: 'main', lines });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /feature: commit .* no PASS eval verdict for smoke, agent/);

    assert.deepEqual(checkPush({ repo, base: 'main', lines: parsePushLines(`(delete) ${ZERO} refs/heads/old ${sha}`) }), []);
    assert.deepEqual(checkPush({ repo, base: 'main', lines: parsePushLines(`refs/tags/v1 ${sha} refs/tags/v1 ${ZERO}`) }), []);

    const s = behaviorStateForCommit({ repo, base: 'main', commit: sha });
    const p = verdictPath(repo, s.hash);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ levels: { smoke: { verdict: 'PASS' }, agent: { verdict: 'FAIL' } } }));
    assert.match(checkPush({ repo, base: 'main', lines })[0], /for agent/);
    fs.writeFileSync(p, JSON.stringify({ levels: { smoke: { verdict: 'PASS' }, agent: { verdict: 'PASS' } } }));
    assert.deepEqual(checkPush({ repo, base: 'main', lines }), []);
  } finally { rm(repo); }
});

test('install-git-hook: installs, updates, never overwrites a foreign hook, respects core.hooksPath', () => {
  const repo = makeRepo();
  try {
    assert.equal(run(repo, 'status').status, 'absent');
    assert.equal(run(repo, 'install').status, 'installed');
    const file = path.join(repo, '.git', 'hooks', 'pre-push');
    assert.ok(fs.readFileSync(file, 'utf8').includes(MARKER));
    assert.ok(fs.statSync(file).mode & 0o100, 'executable');
    assert.equal(run(repo, 'install').status, 'updated');
    assert.equal(run(repo, 'uninstall').status, 'removed');

    fs.writeFileSync(file, '#!/bin/sh\necho mine\n');
    assert.equal(run(repo, 'install').status, 'foreign');
    assert.equal(fs.readFileSync(file, 'utf8'), '#!/bin/sh\necho mine\n');
    assert.equal(run(repo, 'uninstall').status, 'foreign');
    fs.rmSync(file);

    git(repo, 'config', 'core.hooksPath', '.husky');
    const r = run(repo, 'install');
    assert.equal(r.status, 'managed');
    assert.match(r.message, /evals\/_tools\/git-pre-push\.mjs/);
  } finally { rm(repo); }
});
