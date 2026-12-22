#!/usr/bin/env node
// PreToolUse hook (Write|Edit|MultiEdit|NotebookEdit) that limits WHERE the sdd-engineering agents may write.
// Wired in hooks/hooks.json as:  node write-scope.mjs
// The features folder comes from argv[2] (tests), else CLAUDE_PLUGIN_OPTION_FEATURES_DIR (the plugin's
// features_dir option), else docs/features. It is NOT passed as ${user_config.features_dir} in args: an unset
// option makes Claude Code refuse to start the hook, and a hook that fails to start does not block the call.
// It reads the tool call from stdin and looks at `agent_type`:
//   spec-creator            → <features_dir>/<kebab-slug>/spec.md only, never a legacy spec (an existing
//                             spec.md without a `Spec ID:` line), never removing that line
//   implementation-planner  → <features_dir>/<kebab-slug>/plan.md only
//   anything else (the main session, implementer, agents of other plugins) → not this hook's business: allowed
// Paths are resolved against the session's cwd (the project root), symlinks are resolved through the nearest
// existing parent (macOS /tmp → /private/tmp), and `..` cannot escape the project.
// Fails CLOSED for its own agents: missing path, bad features_dir or unparseable input → deny.
// Run the table: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { deny, readStdinJson, isMain, ownAgent } from './lib/shell.mjs';

export const AGENT_PROFILES = { 'spec-creator': 'specs', 'implementation-planner': 'plans' };

/** Denied for every profile, even when an allow pattern matches. */
export const ALWAYS_DENY = [/(^|\/)node_modules\//, /(^|\/)\.git\//, /(^|\/)\.claude\//, /(^|\/)CLAUDE\.md$/];

const KEBAB = '[a-z0-9]+(?:-[a-z0-9]+)*';

/** Normalizes a repository-relative folder ("./docs/features/" → "docs/features"); null when it is unsafe. */
export function normalizeFeaturesDir(dir) {
  const d = String(dir ?? '').trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
  if (!d || d.startsWith('/') || /^[A-Za-z]:/.test(d) || d.split('/').some((s) => s === '..' || s === '.' || s === '')) return null;
  if (d.includes('${')) return null; // an unsubstituted ${user_config.…} placeholder
  return d;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function profiles(featuresDir) {
  const base = escapeRe(featuresDir);
  return {
    specs: {
      label: `feature specs (${featuresDir}/<slug>/spec.md)`,
      pathRegex: new RegExp(`^${base}/${KEBAB}/spec\\.md$`),
      // A spec in the spec-creator format carries this line; an existing file without it is a legacy spec.
      marker: /^Spec ID: /m,
    },
    plans: {
      label: `implementation plans (${featuresDir}/<slug>/plan.md)`,
      pathRegex: new RegExp(`^${base}/${KEBAB}/plan\\.md$`),
    },
  };
}

/** Resolves symlinks through the nearest existing ancestor; the rest of the path is kept as is. */
export function realish(p) {
  let dir = path.resolve(p);
  const tail = [];
  while (!fs.existsSync(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) break;
    tail.unshift(path.basename(dir));
    dir = parent;
  }
  let real = dir;
  try { real = fs.realpathSync(dir); } catch { /* keep */ }
  return path.join(real, ...tail);
}

/**
 * Returns a reason when the profile may not write filePath, otherwise null.
 * `content` is the full new file of a Write call, `edits` the [{old_string, new_string}] of an Edit/MultiEdit;
 * a profile with a `marker` requires it in the new content and in any existing file it changes, and refuses an
 * edit that deletes it.
 */
export function checkWritePath(filePath, profile, { projectDir, featuresDir = 'docs/features', content, edits } = {}) {
  const dir = normalizeFeaturesDir(featuresDir);
  if (!dir) return `features_dir '${featuresDir ?? ''}' is not a safe repository-relative folder`;
  const spec = profiles(dir)[profile];
  if (!spec) return `unknown profile '${profile ?? ''}'`;
  if (!filePath || typeof filePath !== 'string') return 'no file path in the tool call';
  if (!projectDir) return 'no project directory';
  const root = realish(projectDir);
  const real = realish(path.resolve(root, filePath));
  const rel = path.relative(root, real);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return `${real} is outside the project`;
  const posix = rel.split(path.sep).join('/');
  if (ALWAYS_DENY.some((re) => re.test(posix))) return `${posix} is never writable by this agent`;
  if (!spec.pathRegex.test(posix)) return `${posix} is outside its scope (the feature slug must be kebab-case)`;
  if (spec.marker) {
    let existing = null;
    try { existing = fs.readFileSync(real, 'utf8'); } catch { /* new file */ }
    if (existing !== null && !spec.marker.test(existing)) {
      return `${posix} is a legacy spec without a "Spec ID:" line; it is never overwritten — ask the user for a new slug`;
    }
    if (typeof content === 'string' && !spec.marker.test(content)) {
      return `${posix}: the new spec has no "Spec ID: <slug>" line`;
    }
    for (const e of edits ?? []) {
      if (spec.marker.test(String(e?.old_string ?? '')) && !spec.marker.test(String(e?.new_string ?? ''))) {
        return `${posix}: the edit removes the "Spec ID:" line`;
      }
    }
  }
  return null;
}

/** Decides one hook call; returns the deny message or null. Exported for the tests. */
export function decide(input, featuresDir) {
  const agent = ownAgent(input?.agent_type, Object.keys(AGENT_PROFILES));
  if (!agent) return null;
  const profile = AGENT_PROFILES[agent];
  const dir = normalizeFeaturesDir(featuresDir);
  const label = dir ? profiles(dir)[profile].label : 'files in the features folder';
  const ti = input.tool_input ?? {};
  const file = ti.file_path ?? ti.notebook_path;
  const content = input.tool_name === 'Write' ? ti.content : undefined;
  const edits = Array.isArray(ti.edits) ? ti.edits : ('old_string' in ti ? [ti] : undefined);
  const reason = checkWritePath(file, profile, { projectDir: input.cwd || process.cwd(), featuresDir, content, edits });
  return reason ? `${agent} may only write ${label}: ${reason}. Report the change you need instead.` : null;
}

if (isMain(import.meta.url)) {
  const featuresDir = process.argv[2] || process.env.CLAUDE_PLUGIN_OPTION_FEATURES_DIR || 'docs/features';
  let input;
  try {
    input = await readStdinJson();
  } catch {
    deny('sdd-engineering write-scope: the hook could not parse the tool call.');
  }
  const msg = decide(input, featuresDir);
  if (msg) deny(msg);
  process.exit(0);
}
