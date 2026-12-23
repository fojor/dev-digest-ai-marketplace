// The run log and the plan-verifier report name the release that produced them ("sdd-engineering vX.Y.Z").
// scripts/release.mjs and scripts/rollback.mjs rewrite the stamps; this test catches a stamp left behind.
// Run: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { name, version } = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));

function markdown(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'tests' ? [] : markdown(p);
    return e.name.endsWith('.md') && !['README.md', 'CHANGELOG.md'].includes(e.name) ? [p] : [];
  });
}

const stamps = markdown(ROOT).flatMap((file) =>
  [...fs.readFileSync(file, 'utf8').matchAll(new RegExp(`\\b${name} v(\\d+\\.\\d+\\.\\d+)(?![.\\d])`, 'g'))]
    .map((m) => ({ file: path.relative(ROOT, file), version: m[1] })));

test('the run log and the verifier report carry a version stamp', () => {
  const files = new Set(stamps.map((s) => s.file));
  assert.ok(files.has(path.join('skills', 'run-plan', 'SKILL.md')), 'run-plan run log');
  assert.ok(files.has(path.join('agents', 'plan-verifier.md')), 'plan-verifier footer');
});

test(`every version stamp equals plugin.json (${version})`, () => {
  const wrong = stamps.filter((s) => s.version !== version).map((s) => `${s.file}: v${s.version}`);
  assert.deepEqual(wrong, []);
});
