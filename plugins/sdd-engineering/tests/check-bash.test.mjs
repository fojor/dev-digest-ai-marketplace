// Allow/deny table for scripts/check-bash.mjs, profile `verify` (plan-verifier).
// Run: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkCheckCommand } from '../scripts/check-bash.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-bash.mjs');

const ALLOW = [
  // K1 package scripts
  'npm test', 'npm run typecheck', 'npm run lint', 'npm test -- src/a.test.ts', 'pnpm typecheck', 'pnpm -s typecheck',
  'pnpm run test:unit', 'npx -y pnpm@10 typecheck', 'npx -y pnpm@10 test', 'yarn lint', 'bun run check', 'corepack pnpm test',
  'npm run check-types',
  // K2 tools
  'npx eslint .', 'npx eslint src --max-warnings 0', 'npx --no eslint .', 'pnpm exec eslint src', 'npx tsc --noEmit',
  'npx tsc --noEmit -p tsconfig.json', 'pnpm exec vitest run', 'pnpm vitest run src/a.test.ts', 'npx vitest run -t "case"',
  'npx jest src', 'yarn jest', 'pnpm exec depcruise src --config .dependency-cruiser.cjs', 'npx prettier --check .',
  'npx biome check .', 'bunx vitest run',
  // K3 other languages
  'node --test evals/', 'go test ./...', 'go vet ./...', 'cargo test', 'cargo clippy', 'pytest -q', 'python -m pytest tests',
  'ruff check .', 'mypy src',
  // K4 / K5 / read-only
  'cd packages/api && pnpm test 2>&1 | tail -n 40', 'curl -s http://localhost:3000/api/health',
  'curl -sS -o /dev/null -w "%{http_code}" http://127.0.0.1:8080/', 'git -C packages/api diff --stat', 'cmp a b && cmp c d',
  'CI=1 npm test',
];

const DENY = [
  'npm install', 'npm ci', 'pnpm add zod', 'npm run build', 'npm run lint:fix', 'npm run format', 'npm run test:watch',
  'npm run lint -- --fix', 'npx eslint . --fix', 'npx eslint . -o out.txt', 'npx tsc', 'npx tsc -w --noEmit',
  'pnpm exec vitest', 'npx vitest', 'npx vitest run -u', 'npx vitest run --coverage', 'npx jest --updateSnapshot',
  'npx jest --watch', 'npx prettier --write .', 'npx biome check --apply .', 'npx biome format .', 'npx cowsay hi',
  'cargo clippy --fix', 'ruff check --fix .', 'go test ./... -o bin', 'curl -X POST http://localhost:3000/api',
  'curl https://example.com', 'curl -d x http://localhost:3000', 'npm test > out.txt', 'cd a b', 'rm -rf dist',
  'node scripts/migrate.mjs', 'echo $(id)', 'for f in *; do cat $f; done', 'npm test &', 'FOO=1 npm test',
  'git commit -m x', 'cat .env',
];

for (const cmd of ALLOW) test(`verify allow: ${cmd}`, () => assert.equal(checkCheckCommand(cmd, 'verify'), null));
for (const cmd of DENY) test(`verify deny: ${cmd}`, () => assert.equal(typeof checkCheckCommand(cmd, 'verify'), 'string'));

test('readonly profile: no check forms', () => {
  assert.equal(typeof checkCheckCommand('npm test', 'readonly'), 'string');
  assert.equal(typeof checkCheckCommand('cd src', 'readonly'), 'string');
  assert.equal(checkCheckCommand('git status', 'readonly'), null);
});
test('unknown profile denies everything', () => {
  assert.equal(typeof checkCheckCommand('git status', 'nope'), 'string');
});

function runHook(command, agentType) {
  return execFileSync('node', [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, agent_type: agentType }) }).toString();
}
test('stdin: plan-verifier may run the checks', () => {
  assert.equal(runHook('npm test 2>&1 | tail -n 40', 'plan-verifier'), '');
  assert.equal(runHook('pnpm typecheck', 'sdd-engineering:plan-verifier'), '');
});
test('stdin: plan-verifier may not fix', () => {
  const d = JSON.parse(runHook('npx eslint . --fix', 'plan-verifier')).hookSpecificOutput;
  assert.equal(d.permissionDecision, 'deny');
  assert.match(d.permissionDecisionReason, /^plan-verifier may run only read-only commands and the project's checks/);
});
test('stdin: non-Bash tools pass through', () => {
  const out = execFileSync('node', [HOOK], { input: JSON.stringify({ tool_name: 'Read', tool_input: {}, agent_type: 'plan-verifier' }) }).toString();
  assert.equal(out, '');
});
