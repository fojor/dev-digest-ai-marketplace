// Allow/deny table for scripts/browser-readonly.mjs (spec-creator looks at the local app, never touches it).
// Run: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkBrowserCall } from '../scripts/browser-readonly.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'browser-readonly.mjs');
const B = 'mcp__Claude_Browser__';

const ALLOW = [
  [`${B}navigate`, { url: 'http://localhost:3000/reports' }],
  [`${B}navigate`, { url: 'localhost:5173' }],
  [`${B}navigate`, { url: 'https://127.0.0.1:8443/' }],
  [`${B}navigate`, { url: 'http://[::1]:3000' }],
  [`${B}navigate`, { url: 'back' }],
  ['mcp__remote-devices__Claude_Browser__navigate', { url: 'http://localhost:3000' }],
  ...['screenshot', 'zoom', 'scroll', 'scroll_to', 'hover', 'wait'].map((action) => [`${B}computer`, { action }]),
];
const DENY = [
  [`${B}navigate`, { url: 'https://example.com' }],
  [`${B}navigate`, { url: 'file:///etc/passwd' }],
  [`${B}navigate`, { url: 'http://localhost.evil.com' }],
  [`${B}navigate`, { url: '' }],
  ...['left_click', 'type', 'key', 'left_click_drag', 'double_click'].map((action) => [`${B}computer`, { action }]),
  [`${B}javascript_tool`, { text: '1' }],
  [`${B}form_input`, {}],
];
for (const [tool, input] of ALLOW) test(`allow: ${tool} ${JSON.stringify(input)}`, () => assert.equal(checkBrowserCall(tool, input), null));
for (const [tool, input] of DENY) test(`deny: ${tool} ${JSON.stringify(input)}`, () => assert.equal(typeof checkBrowserCall(tool, input), 'string'));

const runHook = (input) => execFileSync('node', [HOOK], { input: JSON.stringify(input) }).toString();
test('stdin: spec-creator cannot click', () => {
  const d = JSON.parse(runHook({ agent_type: 'spec-creator', tool_name: `${B}computer`, tool_input: { action: 'left_click' } })).hookSpecificOutput;
  assert.equal(d.permissionDecision, 'deny');
  assert.match(d.permissionDecisionReason, /^spec-creator may only look/);
});
test('stdin: the main session may click', () => {
  assert.equal(runHook({ tool_name: `${B}computer`, tool_input: { action: 'left_click' } }), '');
});
