#!/usr/bin/env node
// Opt-in installer of the eval-gate git pre-push hook (evals/_tools/git-pre-push.mjs).
//   node evals/_tools/install-git-hook.mjs              install / update
//   node evals/_tools/install-git-hook.mjs --status     show what is installed
//   node evals/_tools/install-git-hook.mjs --uninstall
// Never overwrites a pre-push hook it did not write, and does nothing when core.hooksPath points to a
// hook manager (husky, lefthook…): it prints how to call the check from there instead.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const MARKER = '# eval-gate pre-push hook';
const HOOK_REL = 'evals/_tools/git-pre-push.mjs';

export function hookScript() {
  return `#!/bin/sh
${MARKER} — installed by evals/_tools/install-git-hook.mjs
# Refuses a push of behavior changes without a PASS eval verdict. Bypass: git push --no-verify.
# Remove with: node evals/_tools/install-git-hook.mjs --uninstall
top="$(git rev-parse --show-toplevel)" || exit 1
script="$top/${HOOK_REL}"
if [ ! -f "$script" ]; then
  echo "eval gate: $script not found on this checkout — push not checked" >&2
  exit 0
fi
exec node "$script" "$@"
`;
}

const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

export function hookLocation(repo) {
  let custom = '';
  try { custom = git(repo, ['config', '--get', 'core.hooksPath']); } catch { /* not set */ }
  const dir = path.resolve(repo, git(repo, ['rev-parse', '--git-path', 'hooks']));
  return { dir, file: path.join(dir, 'pre-push'), customHooksPath: custom || null };
}

/** Returns { status, message }; status ∈ installed | updated | removed | absent | foreign | managed. */
export function run(repo, action = 'install') {
  const { dir, file, customHooksPath } = hookLocation(repo);
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const ours = existing?.includes(MARKER) ?? false;
  const manual = `call it from your own pre-push hook: node "$(git rev-parse --show-toplevel)/${HOOK_REL}" "$@" (pass stdin through)`;

  if (action === 'status') {
    if (!existing) return { status: 'absent', message: `No pre-push hook at ${file}.` };
    return ours
      ? { status: 'installed', message: `The eval-gate pre-push hook is installed at ${file}.` }
      : { status: 'foreign', message: `${file} is another pre-push hook (not the eval gate).` };
  }
  if (action === 'uninstall') {
    if (!existing) return { status: 'absent', message: `Nothing to remove: no pre-push hook at ${file}.` };
    if (!ours) return { status: 'foreign', message: `${file} was not written by the eval gate — left untouched.` };
    fs.rmSync(file);
    return { status: 'removed', message: `Removed ${file}.` };
  }
  if (customHooksPath && !ours) {
    return { status: 'managed', message: `core.hooksPath is set to "${customHooksPath}" (a hook manager). Not installing there; ${manual}.` };
  }
  if (existing && !ours) {
    return { status: 'foreign', message: `${file} already exists and was not written by the eval gate — not overwritten. To add the check, ${manual}.` };
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, hookScript(), { mode: 0o755 });
  fs.chmodSync(file, 0o755);
  return { status: ours ? 'updated' : 'installed', message: `${ours ? 'Updated' : 'Installed'} ${file}. Pushes of behavior changes now need a PASS eval verdict for the pushed commit; bypass with git push --no-verify.` };
}

function main() {
  const args = process.argv.slice(2);
  const action = args.includes('--uninstall') ? 'uninstall' : args.includes('--status') ? 'status' : 'install';
  const unknown = args.filter((a) => !['--uninstall', '--status'].includes(a));
  if (unknown.length) { console.error(`unknown argument ${unknown[0]}\nUsage: node evals/_tools/install-git-hook.mjs [--status | --uninstall]`); return 2; }
  let repo;
  try { repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim(); } catch {
    console.error('Not inside a git repository.'); return 1;
  }
  const r = run(repo, action);
  console.log(r.message);
  return ['foreign', 'managed'].includes(r.status) && action === 'install' ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
