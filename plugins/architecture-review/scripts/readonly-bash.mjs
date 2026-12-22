#!/usr/bin/env node
// PreToolUse hook (Bash) of the architecture-review plugin. Wired in hooks/hooks.json for every Bash call;
// it acts only inside the architecture-reviewer subagent (hook input `agent_type` is
// `architecture-reviewer` or `<plugin>:architecture-reviewer`) and lets every other call through.
//
// For the reviewer it is an ALLOWLIST: every segment of the command (split on && || ; | and newlines
// outside quotes) must be either a read-only program (READ_ONLY, git read-only subcommands, sed -n 'N,Mp')
// or one of the architecture gate forms below, and the command must not redirect output, substitute
// commands, run in the background or read secrets. It fails CLOSED: anything it cannot parse is denied.
//
// | ID | Gate form (any other flag is denied: --fix, --output*, -c, watch mode, …)                  |
// |----|-------------------------------------------------------------------------------------------|
// | G1 | eslint via npx / pnpm exec / npm exec / yarn / bunx, flags: -f --format --quiet --max-warnings --no-warn-ignored |
// | G2 | depcruise via the same runners, flags: --config --ignore-known -T --output-type --no-progress --focus --validate |
// | G3 | vitest run / jest via the same runners, positional test paths + --reporter, -t, --passWithNoTests, --silent |
// | G4 | package script: npm run / pnpm [run] / yarn [run] / bun run <name>, name = lint, typecheck, check, |
// |    |   arch, architecture, depcruise, deps, boundaries, optionally with a :suffix or -suffix; no args |
// | G5 | project check script: [bash|sh] [./]scripts/check-*.sh, no args                                 |
// | G6 | cd <dir>                                                                                  |
//
// Run the tests: node --test 'plugins/architecture-review/tests/*.test.mjs'
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const READ_ONLY = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'jq', 'find', 'sed', 'sort', 'uniq',
  'cut', 'tr', 'diff', 'cmp', 'file', 'stat', 'pwd', 'echo', 'printf', 'basename', 'dirname', 'realpath',
  'tree', 'du', 'test', 'true', 'git',
  'date',
]);

export const GIT_READ_ONLY = new Set([
  'log', 'show', 'diff', 'status', 'blame', 'grep', 'rev-parse', 'ls-files', 'ls-tree',
  'branch', 'describe', 'shortlog', 'cat-file', 'merge-base', 'name-rev', 'reflog',
]);

/** Environment prefixes a command may carry (`VAR=value cmd`); any other name is denied. */
export const ENV_ALLOW = ['DOCKER_HOST', 'TESTCONTAINERS_RYUK_DISABLED', 'CI', 'NO_COLOR', 'FORCE_COLOR'];

const SECRET_PATHS = [/(^|[\s/'"])\.env(\.[\w-]+)?(?=$|[\s'"])/, /(^|[\s/'"])secrets?\.json(?=$|[\s'"])/];

// Harmless redirects that are blanked out before splitting: 2>&1, >&2, 2>/dev/null, >/dev/null.
const SAFE_REDIRECT = /\d?>&\d|\d?>\s*\/dev\/null/g;

const GIT_BRANCH_LIST_FLAGS = new Set(['--list', '-l', '--contains', '--merged', '--no-merged', '--points-at']);
const SED_PRINT_SCRIPT = /^(\d+|\$)(,(\d+|\$))?p$/;

/**
 * Masks quoted text so shell operators inside quotes are not mistaken for real ones. The result has
 * the same length as the input. Single-quoted text is fully inert; double-quoted text keeps $( and `
 * because the shell still expands them there. Returns null on an unterminated quote.
 */
export function maskQuotes(cmd) {
  let out = '';
  let quote = null;
  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (quote) {
      if (ch === '\\' && quote === '"') { out += '__'; i += 1; continue; }
      if (ch === quote) { quote = null; out += ch; continue; }
      if (quote === '"' && ch === '`') { out += ch; continue; }
      if (quote === '"' && ch === '$' && cmd[i + 1] === '(') { out += '$('; i += 1; continue; }
      out += '_';
      continue;
    }
    if (ch === '\\') { out += '__'; i += 1; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    out += ch;
  }
  return quote ? null : out;
}

/** Strips quotes and backslashes, so '--update' or \-\-update cannot hide a flag. */
export function normalizeWord(w) {
  return String(w ?? '').replace(/['"\\]/g, '');
}

/** Splits a segment into words (whitespace-separated, as typed). */
export function words(segment) {
  return String(segment ?? '').trim().split(/\s+/).filter(Boolean);
}

/**
 * Splits a command into segments on && || ; | and newlines found outside quotes.
 * Returns { segments } or { reason } when the command as a whole is not acceptable.
 */
export function splitSegments(command) {
  let cmd = String(command ?? '').trim();
  if (!cmd) return { reason: 'empty command' };
  let masked = maskQuotes(cmd);
  if (masked === null) return { reason: 'unterminated quote' };
  if (/\$\(|`|<\(|>\(/.test(masked)) return { reason: 'command/process substitution is not allowed' };
  // Blank harmless redirects in both strings (same positions), so `2>&1` is not split on its `&`.
  for (const m of masked.matchAll(SAFE_REDIRECT)) {
    const blank = ' '.repeat(m[0].length);
    cmd = cmd.slice(0, m.index) + blank + cmd.slice(m.index + m[0].length);
  }
  masked = masked.replace(SAFE_REDIRECT, (s) => ' '.repeat(s.length));
  if (/>/.test(masked)) return { reason: 'output redirection is not allowed' };
  if (SECRET_PATHS.some((re) => re.test(cmd))) {
    return { reason: 'reading secrets (.env*, secrets.json) is not allowed' };
  }

  const segments = [];
  const opRe = /&&|\|\||;|\||\n|&/g;
  let last = 0;
  for (let m = opRe.exec(masked); m; m = opRe.exec(masked)) {
    if (m[0] === '&') return { reason: 'background jobs (&) are not allowed' };
    segments.push(cmd.slice(last, m.index));
    last = m.index + m[0].length;
  }
  segments.push(cmd.slice(last));
  return { segments: segments.map((s) => s.trim()).filter(Boolean) };
}

/**
 * Drops leading `VAR=value` words. Only names in allowedNames are accepted.
 * Returns { rest } (the segment without the prefix) or { reason }.
 */
export function stripEnvPrefix(segment, allowedNames = ENV_ALLOW) {
  const w = words(segment);
  let i = 0;
  while (i < w.length && /^[A-Za-z_]\w*=/.test(w[i])) {
    const name = w[i].slice(0, w[i].indexOf('='));
    if (!allowedNames.includes(name)) return { reason: `environment prefix '${name}=' is not allowed` };
    i += 1;
  }
  return { rest: w.slice(i).join(' ') };
}

const isFlag = (w) => w.startsWith('-');

/** Returns a reason string when one segment is not a read-only command, otherwise null. */
export function checkReadOnlySegment(segment) {
  const env = stripEnvPrefix(segment);
  if (env.reason) return env.reason;
  const raw = words(env.rest);
  const w = raw.map(normalizeWord);
  const prog = w[0];
  if (!prog) return 'empty command';
  if (!READ_ONLY.has(prog)) return `'${prog}' is not in the read-only allowlist`;
  const args = w.slice(1);

  if (prog === 'git') {
    // `git -C <dir> <sub>` runs <sub> in <dir>: skip -C and its value. Other global options
    // (-c, --exec-path, …) stay denied because their value is taken as the subcommand.
    let subIdx = 0;
    while (subIdx < args.length && args[subIdx] === '-C' && args[subIdx + 1] !== undefined) subIdx += 2;
    if (args[subIdx] !== undefined && isFlag(args[subIdx])) subIdx = args.findIndex((a, i) => i >= subIdx && !isFlag(a));
    const sub = args[subIdx];
    if (!GIT_READ_ONLY.has(sub)) return `'git ${sub ?? ''}' is not read-only`;
    const rest = args.slice(subIdx + 1);
    if (args.some((a) => a === '--output' || a.startsWith('--output='))) return "'git --output' writes a file";
    if (sub === 'grep' && rest.some((a) => /^-[^-]*O/.test(a) || a.startsWith('--open-files-in-pager'))) {
      return "'git grep -O' runs a pager command";
    }
    if (sub === 'reflog') {
      const action = rest.find((a) => !isFlag(a));
      if (action !== undefined && action !== 'show') return "'git reflog' may only show";
    }
    if (sub === 'branch') {
      if (rest.some((a) => /^-(d|D|m|M|c|C)$|^--(delete|move|copy|set-upstream|unset-upstream|edit-description)/.test(a))) {
        return "'git branch' may only list branches";
      }
      const listing = rest.some((a) => GIT_BRANCH_LIST_FLAGS.has(a.split('=')[0]));
      if (!listing && rest.some((a) => !isFlag(a))) return "'git branch <name>' creates a branch";
    }
  }

  if (prog === 'sed') {
    if (args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) return "'sed -i' edits files";
    if (args.some((a) => a === '-e' || a === '-f' || a.startsWith('--expression') || a.startsWith('--file'))) {
      return "'sed' may only print line ranges (sed -n 'N,Mp' file)";
    }
    const hasN = args.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a) || a === '--quiet' || a === '--silent');
    const script = args.find((a) => !isFlag(a));
    if (!hasN || script === undefined || !SED_PRINT_SCRIPT.test(script)) {
      return "'sed' may only print line ranges (sed -n 'N,Mp' file)";
    }
  }

  if (prog === 'find' && args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(a))) {
    return "'find' may not delete, exec or write";
  }
  if (prog === 'sort' && args.some((a) => /^-[^-]*o/.test(a) || a.startsWith('--output'))) return "'sort -o' writes a file";
  if (prog === 'tree' && args.some((a) => /^-[^-]*o/.test(a))) return "'tree -o' writes a file";
  if (prog === 'uniq' && args.filter((a) => !isFlag(a)).length >= 2) return "'uniq in out' writes a file";
  if (prog === 'rg' && args.some((a) => a.startsWith('--pre'))) return "'rg --pre' runs a command";
  if (prog === 'file' && args.some((a) => /^-[^-]*C/.test(a) || a.startsWith('--compile'))) return "'file -C' writes a file";
  return null;
}

/** Returns a reason string when the command is not read-only, otherwise null. */
export function checkCommand(command) {
  const split = splitSegments(command);
  if (split.reason) return split.reason;
  for (const seg of split.segments) {
    const reason = checkReadOnlySegment(seg);
    if (reason) return reason;
  }
  return null;
}

/** Writes a PreToolUse deny decision and exits. */
export function deny(message) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: message,
    },
  }));
  process.exit(0);
}

export async function readStdinJson() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data);
}

/** True when the module is run directly (node readonly-bash.mjs …), not imported. */
export function isMain(metaUrl) {
  try {
    return Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === metaUrl;
  } catch {
    return false;
  }
}


// ---------------------------------------------------------------------------------------------------
// Architecture gate forms
// ---------------------------------------------------------------------------------------------------

const ESLINT_FLAGS = {
  '-f': ['stylish', 'json', 'compact', 'unix'],
  '--format': ['stylish', 'json', 'compact', 'unix'],
  '--quiet': null,
  '--max-warnings': /^\d+$/,
  '--no-warn-ignored': null,
};
const DEPCRUISE_FLAGS = {
  '--config': /.+/,
  '-c': /.+/,
  '--validate': /.+/,
  '--ignore-known': null,
  '-T': ['err', 'err-long', 'text', 'json'],
  '--output-type': ['err', 'err-long', 'text', 'json'],
  '--no-progress': null,
  '--focus': /.+/,
};
const TEST_FLAGS = {
  '-t': /.+/,
  '--testNamePattern': /.+/,
  '--reporter': ['default', 'verbose', 'dot', 'basic'],
  '--passWithNoTests': null,
  '--silent': null,
};
const SCRIPT_NAME = /^(lint|typecheck|type-check|check|arch|architecture|depcruise|deps|boundaries)([:-][\w:-]+)?$/;
const CHECK_SCRIPT = /^(\.\/)?scripts\/check-[\w-]+\.sh$/;

/** Checks args against a flag allowlist (null = no value, array = allowed values, RegExp = value). */
function checkArgs(args, spec, tool) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (!a.startsWith('-')) continue;
    const eq = a.indexOf('=');
    const flag = eq > 0 ? a.slice(0, eq) : a;
    if (!Object.hasOwn(spec, flag)) return `'${tool} ${flag}' is not an allowed flag`;
    const rule = spec[flag];
    if (rule === null) {
      if (eq > 0) return `'${tool} ${flag}' takes no value`;
      continue;
    }
    let value;
    if (eq > 0) value = a.slice(eq + 1);
    else { i += 1; value = args[i]; }
    if (value === undefined) return `'${tool} ${flag}' needs a value`;
    const ok = Array.isArray(rule) ? rule.includes(value) : rule.test(value);
    if (!ok) return `'${tool} ${flag} ${value}' is not an allowed value`;
  }
  return null;
}

/** Strips a package-runner prefix and returns the tool words, or null when there is none. */
function stripRunner(w) {
  if (w[0] === 'npx' || w[0] === 'bunx') return w[1] === '--no' ? w.slice(2) : w.slice(1);
  if ((w[0] === 'pnpm' || w[0] === 'npm') && w[1] === 'exec') return w.slice(2);
  if (w[0] === 'yarn' && ['eslint', 'depcruise', 'vitest', 'jest'].includes(w[1])) return w.slice(1);
  return null;
}

/** Matches one segment (normalized words) against the gate forms. Returns { form, reason } or null. */
export function matchGate(w) {
  if (w[0] === 'cd') {
    if (w.length !== 2 || w[1].startsWith('-')) return { form: 'G6', reason: "'cd' takes exactly one directory" };
    return { form: 'G6', reason: null };
  }
  const tool = stripRunner(w);
  if (tool) {
    if (tool[0] === 'eslint') return { form: 'G1', reason: checkArgs(tool.slice(1), ESLINT_FLAGS, 'eslint') };
    if (tool[0] === 'depcruise' || tool[0] === 'dependency-cruiser') {
      return { form: 'G2', reason: checkArgs(tool.slice(1), DEPCRUISE_FLAGS, 'depcruise') };
    }
    if (tool[0] === 'vitest') {
      if (tool[1] !== 'run') return { form: 'G3', reason: "'vitest' without 'run' starts watch mode" };
      return { form: 'G3', reason: checkArgs(tool.slice(2), TEST_FLAGS, 'vitest') };
    }
    if (tool[0] === 'jest') {
      if (tool.includes('--watch') || tool.includes('--watchAll')) return { form: 'G3', reason: "'jest --watch' is not allowed" };
      return { form: 'G3', reason: checkArgs(tool.slice(1), TEST_FLAGS, 'jest') };
    }
    return null;
  }
  // G4 package scripts
  let name;
  let rest;
  if ((w[0] === 'npm' || w[0] === 'bun') && w[1] === 'run') { name = w[2]; rest = w.slice(3); }
  else if ((w[0] === 'pnpm' || w[0] === 'yarn') && w[1] === 'run') { name = w[2]; rest = w.slice(3); }
  else if ((w[0] === 'pnpm' || w[0] === 'yarn') && w[1] && !w[1].startsWith('-')) { name = w[1]; rest = w.slice(2); }
  if (name !== undefined) {
    if (w[0] === 'npm' && w[1] === 'run' && w[2] === '-s') { name = w[3]; rest = w.slice(4); }
    if (!SCRIPT_NAME.test(name ?? '')) return { form: 'G4', reason: `package script '${name ?? ''}' is not an architecture gate (lint, typecheck, check, arch, depcruise, …)` };
    if (rest.length) return { form: 'G4', reason: `package script '${name}' takes no arguments` };
    return { form: 'G4', reason: null };
  }
  // G5 project check scripts
  const script = w[0] === 'bash' || w[0] === 'sh' ? w[1] : w[0];
  const scriptArgs = w.slice(w[0] === 'bash' || w[0] === 'sh' ? 2 : 1);
  if (script && CHECK_SCRIPT.test(script)) {
    return { form: 'G5', reason: scriptArgs.length ? `'${script}' takes no arguments` : null };
  }
  return null;
}

/** Returns a reason when the command is not allowed for the reviewer, otherwise null. */
export function checkReviewerCommand(command) {
  const split = splitSegments(command);
  if (split.reason) return split.reason;
  for (const seg of split.segments) {
    const env = stripEnvPrefix(seg);
    if (env.reason) return env.reason;
    const w = words(env.rest).map(normalizeWord);
    const match = matchGate(w);
    if (match) {
      if (match.reason) return match.reason;
      continue;
    }
    const reason = checkReadOnlySegment(seg);
    if (reason) return reason;
  }
  return null;
}

/** True when the hook input comes from the architecture-reviewer subagent. */
export function isReviewer(input) {
  const type = String(input?.agent_type ?? '');
  return type === 'architecture-reviewer' || type.endsWith(':architecture-reviewer');
}

if (isMain(import.meta.url)) {
  const hint = 'architecture-reviewer may run only read-only commands (git log|show|diff|status|blame, ls, cat, grep, find, sed -n \'N,Mp\', …) '
    + 'and the project\'s architecture gates (eslint, depcruise, vitest run, lint/typecheck/arch package scripts, scripts/check-*.sh); '
    + 'no redirects, ( … ) subshells, $( … ) or & — run each command plainly and pipe to tail/head';
  let input;
  try {
    input = await readStdinJson();
  } catch {
    process.exit(0); // not our call to judge: without input we cannot tell which agent runs
  }
  if (input?.tool_name === 'Bash' && isReviewer(input)) {
    const reason = checkReviewerCommand(input.tool_input?.command);
    if (reason) deny(`${hint}: ${reason}.`);
  }
  process.exit(0);
}
