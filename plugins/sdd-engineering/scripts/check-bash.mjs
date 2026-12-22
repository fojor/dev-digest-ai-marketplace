#!/usr/bin/env node
// PreToolUse hook (Bash) for the sdd-engineering agents that must not change the project through Bash.
// Wired in hooks/hooks.json as:  node check-bash.mjs
// It reads the tool call from stdin and looks at `agent_type`:
//   spec-creator, implementation-planner → profile `readonly`: read-only programs only
//   plan-verifier                         → profile `verify`: read-only + `cd <dir>` + the check forms below
//   anything else (the main session, implementer, agents of other plugins) → not this hook's business: allowed
//
// Check forms (profile `verify`). Every form has a flag denylist shared by all of them: --fix*, -u, --update*,
// --updateSnapshot, --write, -w (watch), --watch*, --coverage, --output*, --outputFile, -o, --output-file,
// --cache-location. Anything else that is not read-only is denied.
//
// | ID  | Form                                                                                       |
// |-----|--------------------------------------------------------------------------------------------|
// | K1  | <pm> run <script> · <pm> <script> · npm test   — script ∈ typecheck|type-check|check-types|   |
// |     | lint|test|check, optionally ':<suffix>'; never a script whose name contains fix|write|format |
// |     | |update|watch; pm ∈ npm, pnpm, yarn, bun (with `npx -y pnpm@<v>` / `corepack pnpm` too)      |
// | K2  | <runner> <tool> …   — runner ∈ npx [-y] [--no], pnpm [exec|dlx], yarn [exec], bunx;          |
// |     | tool ∈ eslint, tsc (needs --noEmit), vitest (needs `run`), jest, depcruise,               |
// |     | dependency-cruiser, prettier (needs --check), biome (check|lint|ci only, no --apply)       |
// | K3  | node --test [files] · go test|vet · cargo test|check|clippy · pytest · ruff check · mypy    |
// | K4  | cd <dir>                                                                                   |
// | K5  | curl GET http://127.0.0.1:<port>/… or http://localhost:<port>/… (flags -s -S -f -i -L       |
// |     | --max-time <n> -w <fmt>, -o /dev/null only)                                                |
// Run the table: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import process from 'node:process';
import {
  splitSegments, checkReadOnlySegment, normalizeWord, stripEnvPrefix, words, deny, readStdinJson, isMain, ownAgent,
} from './lib/shell.mjs';

export const AGENT_PROFILES = {
  'spec-creator': 'readonly',
  'implementation-planner': 'readonly',
  'plan-verifier': 'verify',
};

export const PROFILES = { readonly: [], verify: ['K1', 'K2', 'K3', 'K4', 'K5'] };

const DENIED_FLAG = /^(--fix(\b|-|=)|-u$|--update|--updateSnapshot|--write\b|-w$|--watch|--coverage|--output|--outputFile|-o$|--output-file|--cache-location|--apply)/;
const SCRIPT_NAME = /^(typecheck|type-check|check-types|lint|test|check)(:[\w.-]+)?$/;
const SCRIPT_BAD = /fix|write|format|update|watch|snapshot/i;

function badFlag(args, tool) {
  for (const a of args) {
    if (!a.startsWith('-')) continue;
    const flag = a.split('=')[0];
    if (DENIED_FLAG.test(flag)) return `'${tool} ${flag}' writes files or keeps running`;
  }
  return null;
}

const CURL_FLAGS = {
  '-s': null, '--silent': null, '-S': null, '--show-error': null, '-f': null, '--fail': null,
  '-i': null, '--include': null, '-L': null, '--max-time': /^\d+$/, '-w': /.+/, '--write-out': /.+/,
  '-o': ['/dev/null'], '--output': ['/dev/null'],
};
const LOCAL_URL = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;

function checkCurl(rawArgs) {
  // combined boolean short flags: -sS → -s -S
  const args = rawArgs.flatMap((a) => (/^-[sSfiL]{2,}$/.test(a) ? [...a.slice(1)].map((c) => `-${c}`) : [a]));
  const urls = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (!a.startsWith('-')) { urls.push(a); continue; }
    const eq = a.indexOf('=');
    const flag = eq > 0 ? a.slice(0, eq) : a;
    if (!Object.hasOwn(CURL_FLAGS, flag)) return `'curl ${flag}' is not an allowed flag`;
    const rule = CURL_FLAGS[flag];
    if (rule === null) continue;
    const value = eq > 0 ? a.slice(eq + 1) : args[++i];
    if (value === undefined) return `'curl ${flag}' needs a value`;
    if (!(Array.isArray(rule) ? rule.includes(value) : rule.test(value))) return `'curl ${flag} ${value}' is not allowed`;
  }
  if (!urls.length) return "'curl' needs a URL";
  const bad = urls.find((u) => !LOCAL_URL.test(u));
  return bad ? `'curl' may only GET http://127.0.0.1:<port> or http://localhost:<port> (got '${bad}')` : null;
}

/** Strips a package-manager prefix; returns { pm, rest } or null. */
function packageManager(w) {
  if (w[0] === 'npx' && w[1] === '-y' && /^pnpm(@[\w.-]+)?$/.test(w[2] ?? '')) return { pm: 'pnpm', rest: w.slice(3) };
  if (w[0] === 'corepack' && /^(pnpm|yarn)$/.test(w[1] ?? '')) return { pm: w[1], rest: w.slice(2) };
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(w[0])) return { pm: w[0], rest: w.slice(1) };
  return null;
}

const TOOLS = new Set(['eslint', 'tsc', 'vitest', 'jest', 'depcruise', 'dependency-cruiser', 'prettier', 'biome']);

function checkTool(tool, args) {
  const flag = badFlag(args, tool);
  if (flag) return flag;
  if (tool === 'tsc' && !args.includes('--noEmit')) return "'tsc' is allowed only with --noEmit";
  if (tool === 'vitest' && args[0] !== 'run') return "'vitest' without 'run' starts watch mode";
  if (tool === 'prettier' && !args.includes('--check')) return "'prettier' is allowed only with --check";
  if (tool === 'biome' && !['check', 'lint', 'ci'].includes(args[0])) return "'biome' is allowed only as check, lint or ci";
  return null;
}

/**
 * Matches one segment (env prefix already stripped, normalized words) against the check forms.
 * Returns { form, reason } when a form recognizes the command, or null when none does.
 */
export function matchCheckForm(w) {
  if (w[0] === 'cd') {
    return { form: 'K4', reason: w.length === 2 && !w[1].startsWith('-') ? null : "'cd' takes exactly one directory" };
  }
  if (w[0] === 'curl') return { form: 'K5', reason: checkCurl(w.slice(1)) };

  // K2 direct tools through a runner
  let runnerRest = null;
  if (w[0] === 'npx') { runnerRest = w.slice(1); while (['-y', '--yes', '--no'].includes(runnerRest[0])) runnerRest = runnerRest.slice(1); }
  else if (w[0] === 'bunx') runnerRest = w.slice(1);
  else if ((w[0] === 'pnpm' && ['exec', 'dlx'].includes(w[1])) || (w[0] === 'yarn' && w[1] === 'exec')) runnerRest = w.slice(2);
  else if (w[0] === 'yarn' && TOOLS.has(w[1])) runnerRest = w.slice(1);
  if (runnerRest && TOOLS.has(runnerRest[0])) return { form: 'K2', reason: checkTool(runnerRest[0], runnerRest.slice(1)) };
  if (w[0] === 'npx' && !(w[1] === '-y' && /^pnpm/.test(w[2] ?? ''))) {
    return { form: 'K2', reason: `'npx ${runnerRest?.[0] ?? ''}' is not one of the allowed checks (${[...TOOLS].join(', ')})` };
  }

  // K1 package scripts
  const pm = packageManager(w);
  if (pm) {
    let rest = pm.rest;
    if (rest[0] === '-s' || rest[0] === '--silent') rest = rest.slice(1);
    if (rest[0] === 'run' || rest[0] === 'run-script') rest = rest.slice(1);
    const script = rest[0];
    if (!script) return { form: 'K1', reason: `'${pm.pm}' needs a script name` };
    if (TOOLS.has(script)) return { form: 'K2', reason: checkTool(script, rest.slice(1)) };
    if (!SCRIPT_NAME.test(script) || SCRIPT_BAD.test(script)) {
      return { form: 'K1', reason: `'${pm.pm} ${script}' is not a check script (typecheck, lint, test, check)` };
    }
    return { form: 'K1', reason: badFlag(rest.slice(1), `${pm.pm} ${script}`) };
  }

  // K3 other languages' checks
  if (w[0] === 'node' && w[1] === '--test') return { form: 'K3', reason: badFlag(w.slice(2), 'node --test') };
  if (w[0] === 'go' && ['test', 'vet'].includes(w[1])) return { form: 'K3', reason: badFlag(w.slice(2), `go ${w[1]}`) };
  if (w[0] === 'cargo' && ['test', 'check', 'clippy'].includes(w[1])) return { form: 'K3', reason: badFlag(w.slice(2), `cargo ${w[1]}`) };
  if (w[0] === 'pytest' || (w[0] === 'python' && w[1] === '-m' && w[2] === 'pytest')) return { form: 'K3', reason: badFlag(w.slice(w[0] === 'pytest' ? 1 : 3), 'pytest') };
  if (w[0] === 'ruff' && w[1] === 'check') return { form: 'K3', reason: badFlag(w.slice(2), 'ruff check') };
  if (w[0] === 'mypy') return { form: 'K3', reason: badFlag(w.slice(1), 'mypy') };
  return null;
}

/** Returns a reason when the command is not allowed for the profile, otherwise null. */
export function checkCheckCommand(command, profile) {
  const allowed = PROFILES[profile];
  if (!allowed) return `unknown profile '${profile ?? ''}'`;
  const split = splitSegments(command);
  if (split.reason) return split.reason;
  for (const seg of split.segments) {
    const env = stripEnvPrefix(seg);
    if (env.reason) return env.reason;
    const w = words(env.rest).map(normalizeWord);
    const match = allowed.length ? matchCheckForm(w) : null;
    if (match) {
      if (match.reason) return match.reason;
      continue;
    }
    const reason = checkReadOnlySegment(seg);
    if (reason) return reason;
  }
  return null;
}

const HINT = {
  readonly: "Use Read/Grep/Glob, or a read-only command (git log|show|diff|status|blame, ls, cat, grep, jq, find, sed -n 'N,Mp').",
  verify: 'Allowed: read-only commands, cd, and the checks typecheck / lint / test through npm|pnpm|yarn|bun scripts, '
    + 'eslint, tsc --noEmit, vitest run, jest, depcruise, prettier --check, node --test, go test|vet, cargo test|check|clippy, '
    + 'pytest, ruff check, mypy, curl GET to localhost — no --fix, -u, --watch, --coverage or --output, no redirects, '
    + 'subshells, $?, loops or xargs. Run each command plainly and pipe to tail -n 40.',
};

/** Decides one hook call; returns the deny message or null. Exported for the tests. */
export function decide(input) {
  if (input?.tool_name !== 'Bash') return null;
  const agent = ownAgent(input.agent_type, Object.keys(AGENT_PROFILES));
  if (!agent) return null;
  const profile = AGENT_PROFILES[agent];
  const reason = checkCheckCommand(input.tool_input?.command, profile);
  if (!reason) return null;
  return profile === 'readonly'
    ? `${agent} is read-only: ${reason}. ${HINT.readonly}`
    : `${agent} may run only read-only commands and the project's checks: ${reason}. ${HINT.verify}`;
}

if (isMain(import.meta.url)) {
  let input;
  try {
    input = await readStdinJson();
  } catch {
    deny('sdd-engineering check-bash: the hook could not parse the tool call.');
  }
  const msg = decide(input);
  if (msg) deny(msg);
  process.exit(0);
}
