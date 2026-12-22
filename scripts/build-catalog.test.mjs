// Tests for build-catalog.mjs. Run with `npm test --prefix site` (needs site/node_modules for `yaml`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildCatalog, computeBadges, parseFrontmatter } from "./build-catalog.mjs";

const NOW = Date.parse("2026-12-22T00:00:00Z");
const DAY = 86_400_000;
const LONG_README = "# p\n\n" + "This plugin does useful things. ".repeat(10);

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "catalog-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content));
  }
  return root;
}

const marketplace = (plugins) => ({ name: "mk", metadata: { pluginRoot: "./plugins" }, plugins });
const build = (root, gitDate = NOW) =>
  buildCatalog(root, {
    now: NOW,
    repo: "o/r",
    commit: "abc",
    gitInfo: () => ({ updatedAt: gitDate ? new Date(gitDate).toISOString() : null, updatedCommit: gitDate ? "sha1" : null }),
  });

function basicRepo(extra = {}) {
  return fixture({
    ".claude-plugin/marketplace.json": marketplace([
      { name: "p", source: "./plugins/p", category: "productivity", tags: ["Git", "digest"] },
    ]),
    "plugins/p/.claude-plugin/plugin.json": { name: "p", version: "1.2.3", description: "Plugin P", keywords: ["git", "changelog"] },
    "plugins/p/README.md": LONG_README,
    "plugins/p/skills/s1/SKILL.md":
      "---\nname: s1\ndescription: >\n  Summarizes things for the team in a short form. Use when the user asks\n  for a summary of recent work.\n---\n\n# S1\n\n## Examples\n\n- one\n",
    "plugins/p/skills/s1/reference.md": "ref",
    "plugins/p/agents/a1.md": "---\nname: a1\ndescription: Reviews code.\n---\nBody",
    "plugins/p/commands/c1.md": "---\ndescription: Runs c1\n---\nDo it",
    "plugins/p/hooks/hooks.json": { hooks: { PreToolUse: [], Stop: [] } },
    "plugins/p/.mcp.json": { mcpServers: { db: {} } },
    ...extra,
  });
}

test("parseFrontmatter handles folded YAML and missing frontmatter", () => {
  const { data, body } = parseFrontmatter("---\nname: x\ndescription: >\n  a\n  b\n---\nBody");
  assert.equal(data.description, "a b\n");
  assert.equal(body, "Body");
  assert.equal(parseFrontmatter("no frontmatter").data, null);
});

test("collects plugins, skills, agents and commands with derived fields", () => {
  const root = basicRepo();
  try {
    const { catalog, problems } = build(root);
    assert.deepEqual(problems, []);
    assert.deepEqual(
      catalog.items.map((i) => i.id),
      ["plugin:p:p", "skill:p:s1", "agent:p:a1", "command:p:c1"],
    );
    const [plugin, skill, , command] = catalog.items;
    assert.deepEqual(plugin.tags, ["changelog", "digest", "git"]);
    assert.equal(skill.category, "productivity");
    assert.deepEqual(skill.tags, plugin.tags);
    assert.equal(skill.version, "1.2.3");
    assert.equal(skill.url, "/plugins/p/skills/s1/");
    assert.equal(skill.sourceUrl, "https://github.com/o/r/blob/main/plugins/p/skills/s1/SKILL.md");
    assert.deepEqual(skill.files, ["SKILL.md", "reference.md"]);
    assert.ok(!skill.body.startsWith("---"));
    assert.equal(command.name, "c1");
    assert.equal(command.url, "/plugins/p/commands/c1/");
    assert.deepEqual(plugin.install, ["claude plugin marketplace add o/r", "claude plugin install p@mk"]);
    assert.deepEqual(plugin.hooks, ["PreToolUse", "Stop"]);
    assert.deepEqual(plugin.mcpServers, ["db"]);
    assert.equal(plugin.sourceUrl, "https://github.com/o/r/tree/main/plugins/p");
    assert.equal(catalog.marketplace.repo, "o/r");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails on a component without description, a missing source and duplicate ids", () => {
  const root = fixture({
    ".claude-plugin/marketplace.json": marketplace([
      { name: "p", source: "./plugins/p" },
      { name: "p", source: "./plugins/p" },
      { name: "gone", source: "./plugins/gone" },
    ]),
    "plugins/p/.claude-plugin/plugin.json": { name: "p", version: "1.0.0", description: "P" },
    "plugins/p/skills/s/SKILL.md": "---\nname: s\n---\n",
  });
  try {
    const { problems } = build(root);
    assert.ok(problems.some((p) => p.includes("SKILL.md: missing description")), problems.join("\n"));
    assert.ok(problems.some((p) => p.includes('"gone" source ./plugins/gone does not exist')), problems.join("\n"));
    assert.ok(problems.some((p) => p.includes("duplicate id plugin:p:p")), problems.join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("badges on the basic fixture", () => {
  const root = basicRepo();
  try {
    const byId = Object.fromEntries(build(root).catalog.items.map((i) => [i.id, i.badges]));
    assert.deepEqual(byId["plugin:p:p"], { versioned: true, documented: true, examples: true, recent: true });
    assert.deepEqual(byId["skill:p:s1"], { versioned: true, examples: true, triggers: true, recent: true });
    assert.deepEqual(byId["agent:p:a1"], { versioned: true, examples: false, triggers: false, recent: true });
    assert.deepEqual(byId["command:p:c1"], { versioned: true, examples: false, recent: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Each badge rule, true and false.
const base = { type: "skill", description: "x", updatedAt: new Date(NOW).toISOString() };
const ctx = { now: NOW, version: "1.0.0", body: "", hasExamplesDir: false };

test("Versioned", () => {
  assert.equal(computeBadges(base, ctx).badges.versioned, true);
  assert.equal(computeBadges(base, { ...ctx, version: "1.0.0-beta.1" }).badges.versioned, true);
  assert.equal(computeBadges(base, { ...ctx, version: "1.0" }).badges.versioned, false);
  assert.equal(computeBadges(base, { ...ctx, version: null }).badges.versioned, false);
});

test("Documented (plugins only)", () => {
  const plugin = { ...base, type: "plugin" };
  assert.equal(computeBadges(plugin, { ...ctx, readme: LONG_README }).badges.documented, true);
  assert.equal(computeBadges(plugin, { ...ctx, readme: "# short" }).badges.documented, false);
  assert.equal(computeBadges(plugin, { ...ctx, readme: null }).badges.documented, false);
  assert.ok(!("documented" in computeBadges(base, ctx).badges));
});

test("Examples", () => {
  assert.equal(computeBadges(base, { ...ctx, body: "## Usage examples\n" }).badges.examples, true);
  assert.equal(computeBadges(base, { ...ctx, hasExamplesDir: true }).badges.examples, true);
  assert.equal(computeBadges(base, { ...ctx, body: "Try: example prompt" }).badges.examples, false);
  assert.equal(computeBadges({ ...base, type: "command" }, { ...ctx, hasExamplesDir: true }).badges.examples, false);
  const plugin = { ...base, type: "plugin" };
  assert.equal(computeBadges(plugin, { ...ctx, readme: "# P\n## Examples", componentsWithExamples: 0 }).badges.examples, true);
  assert.equal(computeBadges(plugin, { ...ctx, readme: "# P", componentsWithExamples: 1 }).badges.examples, true);
  assert.equal(computeBadges(plugin, { ...ctx, readme: "# P", componentsWithExamples: 0 }).badges.examples, false);
});

test("Triggers (skills and agents)", () => {
  const good = "Summarizes recent commits as a digest for the team. Use when the user asks what changed.";
  assert.equal(computeBadges({ ...base, description: good }, ctx).badges.triggers, true);
  assert.equal(computeBadges({ ...base, type: "agent", description: good }, ctx).badges.triggers, true);
  assert.equal(computeBadges({ ...base, description: "Use when asked." }, ctx).badges.triggers, false);
  assert.equal(computeBadges({ ...base, description: good.replace("Use when", "Handy if") }, ctx).badges.triggers, false);
  assert.ok(!("triggers" in computeBadges({ ...base, type: "command", description: good }, ctx).badges));
});

test("Recent", () => {
  const at = (days) => ({ ...base, updatedAt: new Date(NOW - days * DAY).toISOString() });
  assert.equal(computeBadges(at(90), ctx).badges.recent, true);
  assert.equal(computeBadges(at(91), ctx).badges.recent, false);
  assert.equal(computeBadges({ ...base, updatedAt: null }, ctx).badges.recent, false);
  assert.equal(computeBadges({ ...base, updatedAt: null }, ctx).notes.recent, "Not committed yet.");
});
