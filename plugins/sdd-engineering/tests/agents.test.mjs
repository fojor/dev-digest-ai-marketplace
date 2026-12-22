// Frontmatter and wiring checks for the plugin's agents, skills and hooks (dependency-free: line regexes).
// Run: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
const DEPS = (MANIFEST.dependencies ?? []).map((d) => (typeof d === 'string' ? d : d.name));
const AGENTS_DIR = path.join(ROOT, 'agents');
const WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
const IGNORED_IN_PLUGINS = ['hooks', 'mcpServers', 'permissionMode'];

export function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return null;
  const fm = { skills: [], keys: [] };
  let inSkills = false;
  for (const line of m[1].split('\n')) {
    const top = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (top) {
      fm.keys.push(top[1]);
      inSkills = top[1] === 'skills';
      if (top[2] !== '') fm[top[1]] = top[2].trim();
      continue;
    }
    const item = line.match(/^\s+-\s+(\S.*)$/);
    if (inSkills && item) fm.skills.push(item[1].trim());
  }
  return fm;
}
const list = (s) => (s ? s.split(',').map((t) => t.trim()).filter(Boolean) : []);

/** Where a `plugin:skill` reference resolves: this plugin, or a sibling plugin folder in a marketplace checkout. */
function skillExists(ref) {
  const [plugin, skill] = ref.split(':');
  const root = plugin === MANIFEST.name ? ROOT : path.join(ROOT, '..', plugin);
  if (!fs.existsSync(root)) return null; // sibling not checked out here (installed cache): can't tell
  return fs.existsSync(path.join(root, 'skills', skill, 'SKILL.md'));
}

const files = fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.md'));

test('the four SDD agents are present', () => {
  for (const name of ['spec-creator', 'implementation-planner', 'implementer', 'plan-verifier']) {
    assert.ok(files.includes(`${name}.md`), `${name}.md missing`);
  }
});

for (const file of files) {
  const name = file.replace(/\.md$/, '');
  const fm = parseFrontmatter(fs.readFileSync(path.join(AGENTS_DIR, file), 'utf8'));

  test(`${name}: frontmatter is well-formed`, () => {
    assert.ok(fm, 'no frontmatter block');
    assert.equal(fm.name, name, 'name must equal the file name');
    assert.ok(fm.description && fm.description.length > 20, 'description is empty');
    assert.ok(['sonnet', 'opus', 'haiku', 'inherit'].includes(fm.model), `unknown model ${fm.model}`);
    const tools = list(fm.tools);
    const disallowed = list(fm.disallowedTools);
    assert.ok(tools.length > 0, 'tools must be an explicit allowlist');
    assert.deepEqual(tools.filter((t) => disallowed.includes(t)), [], 'tools and disallowedTools overlap');
  });

  test(`${name}: no frontmatter fields that plugin agents ignore`, () => {
    for (const k of IGNORED_IN_PLUGINS) assert.ok(!fm.keys.includes(k), `${k} is ignored for plugin agents — use hooks/hooks.json`);
  });

  test(`${name}: preloaded skills are namespaced and come from this plugin or a declared dependency`, () => {
    for (const s of fm.skills) {
      assert.match(s, /^[\w-]+:[\w-]+$/, `skill ${s} must be <plugin>:<skill>`);
      const plugin = s.split(':')[0];
      assert.ok(plugin === MANIFEST.name || DEPS.includes(plugin), `${plugin} is not a dependency in plugin.json`);
      assert.notEqual(skillExists(s), false, `skill ${s} not found`);
    }
  });
}

test('plan-verifier has no write tool', () => {
  const fm = parseFrontmatter(fs.readFileSync(path.join(AGENTS_DIR, 'plan-verifier.md'), 'utf8'));
  for (const t of WRITE_TOOLS) {
    assert.ok(!list(fm.tools).includes(t), `${t} in tools`);
    assert.ok(list(fm.disallowedTools).includes(t), `${t} not in disallowedTools`);
  }
});

test('spec-creator: browser tools are look-only, only Write and Edit may write', () => {
  const fm = parseFrontmatter(fs.readFileSync(path.join(AGENTS_DIR, 'spec-creator.md'), 'utf8'));
  const tools = list(fm.tools);
  for (const t of ['mcp__Claude_Browser__javascript_tool', 'mcp__Claude_Browser__form_input', 'mcp__Claude_Browser__preview_start', 'MultiEdit', 'NotebookEdit']) {
    assert.ok(!tools.includes(t), `${t} in tools`);
  }
});

test('every namespaced skill or agent mentioned in agent and skill bodies belongs to this plugin or a dependency', () => {
  const texts = [...files.map((f) => path.join(AGENTS_DIR, f)),
    ...fs.readdirSync(path.join(ROOT, 'skills')).map((s) => path.join(ROOT, 'skills', s, 'SKILL.md'))]
    .map((f) => fs.readFileSync(f, 'utf8'));
  const known = new Set([MANIFEST.name, ...DEPS]);
  for (const t of texts) {
    for (const m of t.matchAll(/`((?:engineering-paved-path|research-tools|architecture-review|sdd-engineering)):([\w-]+)`/g)) {
      assert.ok(known.has(m[1]), `${m[0]} — ${m[1]} is not a dependency`);
    }
  }
});

test('hooks.json points at scripts that exist, in exec form', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
  const entries = Object.values(hooks).flat().flatMap((m) => m.hooks);
  assert.ok(entries.length >= 3);
  for (const h of entries) {
    assert.equal(h.command, 'node');
    const script = h.args[0].replace('${CLAUDE_PLUGIN_ROOT}', ROOT);
    assert.ok(fs.existsSync(script), `${h.args[0]} does not exist`);
  }
});

test('plugin.json declares the three dependencies with ^1.0.0', () => {
  for (const name of ['engineering-paved-path', 'research-tools', 'architecture-review']) {
    const dep = MANIFEST.dependencies.find((d) => d.name === name);
    assert.ok(dep, `${name} missing`);
    assert.equal(dep.version, '^1.0.0');
  }
});
