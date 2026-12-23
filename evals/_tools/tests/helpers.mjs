// Throwaway git repositories for the eval-gate tests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
};

export const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function write(repo, rel, text) {
  const p = path.join(repo, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

/** A repo with `main` (one plugin, evals, README) and a checked-out `feature` branch at the same commit. */
export function makeRepo() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'eval-gate-test-')));
  git(repo, 'init', '-q', '-b', 'main');
  write(repo, 'README.md', '# test\n');
  write(repo, 'plugins/sdd-engineering/agents/plan-verifier.md', 'verifier v1\n');
  write(repo, 'plugins/sdd-engineering/agents/spec-creator.md', 'spec v1\n');
  write(repo, 'plugins/sdd-engineering/.claude-plugin/plugin.json', '{"name":"sdd-engineering","version":"1.0.0"}\n');
  write(repo, 'plugins/sdd-engineering/README.md', 'plugin readme\n');
  write(repo, 'evals/sdd-components-load/case.yaml', 'name: x\n');
  write(repo, 'site/index.md', 'site\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'checkout', '-q', '-b', 'feature');
  return repo;
}

export const commitAll = (repo, msg = 'change') => { git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', msg); };
export const rm = (repo) => fs.rmSync(repo, { recursive: true, force: true });
