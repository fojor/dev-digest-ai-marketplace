// Allow/deny table for scripts/readonly-bash.mjs. Run: node --test 'plugins/architecture-review/tests/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkReviewerCommand, isReviewer } from '../scripts/readonly-bash.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'readonly-bash.mjs');

const ALLOW = [
  'git diff main...HEAD --stat',
  'git merge-base main HEAD',
  'git status --short',
  "sed -n '1,80p' src/app.ts",
  'grep -rn "import" src/domain | head -20',
  'cd packages/api && npx eslint . 2>&1 | tail -n 40',
  'npx eslint src --format json --quiet',
  'pnpm exec depcruise src --config .dependency-cruiser.cjs --output-type err-long',
  'npx depcruise src --validate .dependency-cruiser.js',
  'pnpm exec vitest run test/architecture.test.ts',
  'npx jest test/arch.test.ts --silent',
  'npm run lint',
  'npm run typecheck',
  'pnpm lint',
  'pnpm run arch:check',
  'yarn depcruise',
  'bash scripts/check-contracts.sh',
  './scripts/check-boundaries.sh',
  'CI=1 npx eslint .',
];

const DENY = [
  'rm -rf src',
  'npx eslint . --fix',
  'npx eslint . > out.txt',
  'pnpm exec vitest',
  'npx vitest run -u',
  'npm run build',
  'npm install',
  'pnpm add left-pad',
  'npm run lint -- --fix',
  'yarn install',
  'git checkout main',
  'git commit -m x',
  "sed -i 's/a/b/' x.ts",
  'cat .env',
  'cat config/secrets.json',
  'echo $(whoami)',
  '(cd src && ls)',
  'npx rimraf dist',
  'bash scripts/deploy.sh',
  'node -e "require(\'fs\').writeFileSync(\'x\',\'y\')"',
  'sleep 100 &',
  'FOO=1 npx eslint .',
];

for (const cmd of ALLOW) test(`allow: ${cmd}`, () => assert.equal(checkReviewerCommand(cmd), null));
for (const cmd of DENY) test(`deny: ${cmd}`, () => assert.notEqual(checkReviewerCommand(cmd), null));

test('agent detection', () => {
  assert.equal(isReviewer({ agent_type: 'architecture-reviewer' }), true);
  assert.equal(isReviewer({ agent_type: 'architecture-review:architecture-reviewer' }), true);
  assert.equal(isReviewer({ agent_type: 'implementer' }), false);
  assert.equal(isReviewer({}), false);
});

function run(input) {
  return execFileSync('node', [HOOK], { input: JSON.stringify(input) }).toString();
}

test('hook denies a write inside the reviewer', () => {
  const out = run({ tool_name: 'Bash', agent_type: 'architecture-review:architecture-reviewer', tool_input: { command: 'rm -rf src' } });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'deny');
});

test('hook ignores other agents and the main session', () => {
  assert.equal(run({ tool_name: 'Bash', agent_type: 'implementer', tool_input: { command: 'rm -rf src' } }), '');
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'rm -rf src' } }), '');
});
