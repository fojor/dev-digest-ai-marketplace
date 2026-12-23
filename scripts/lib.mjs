// Shared helpers for the release, rollback and CI scripts. Node only, no dependencies.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MARKETPLACE_FILE = ".claude-plugin/marketplace.json";

export function fail(message) {
  console.error(`✘ ${message}`);
  process.exit(1);
}

/** Runs a command and returns its trimmed stdout. Throws on a non-zero exit. */
export function run(cmd, args, { quiet = false } = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", quiet ? "pipe" : "inherit"],
  }).trim();
}

export function git(...args) {
  return run("git", args, { quiet: true });
}

export function tryGit(...args) {
  try {
    return git(...args);
  } catch {
    return null;
  }
}

export function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function writeJson(file, data) {
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

export function pluginDir(name) {
  return join("plugins", name);
}

export function manifestPath(name) {
  return join(pluginDir(name), ".claude-plugin", "plugin.json");
}

/** Tag naming that Claude Code resolves plugin dependency version ranges against. */
export function tagFor(name, version) {
  return `${name}--v${version}`;
}

export function parseArgs(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const positional = argv.filter((a) => !a.startsWith("--"));
  return { flags, positional };
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseSemver(v) {
  const m = SEMVER.exec(v ?? "");
  return m ? m.slice(1).map(Number) : null;
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

export function bumpSemver(current, kind) {
  if (parseSemver(kind)) return kind;
  const [ma, mi, pa] = parseSemver(current) ?? fail(`Current version "${current}" is not x.y.z`);
  if (kind === "major") return `${ma + 1}.0.0`;
  if (kind === "minor") return `${ma}.${mi + 1}.0`;
  if (kind === "patch") return `${ma}.${mi}.${pa + 1}`;
  fail(`Unknown bump "${kind}": use patch, minor, major or an explicit x.y.z`);
}

/** Checks that the plugin exists on disk and is listed in the marketplace. */
export function assertPlugin(name) {
  if (!name) fail("Plugin name is required");
  if (!existsSync(manifestPath(name))) fail(`No manifest at ${manifestPath(name)}`);
  const listed = readJson(MARKETPLACE_FILE).plugins.some((p) => p.name === name);
  if (!listed) fail(`Plugin "${name}" is not listed in ${MARKETPLACE_FILE}`);
}

export function assertCleanTree() {
  if (git("status", "--porcelain")) fail("Working tree has uncommitted changes: commit or stash them first");
}

/** Refuses to run on main: plugin changes reach users through a reviewed PR. */
export function assertFeatureBranch(flags) {
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (branch === "main" && !flags.has("--allow-main")) {
    fail("On main: run this on a branch and merge it through a PR (pass --allow-main to override)");
  }
  return branch;
}

/** Runs the same structural checks as CI. */
export function validate(name) {
  run("claude", ["plugin", "validate", ".", "--strict"]);
  run("claude", ["plugin", "validate", pluginDir(name), "--strict"]);
  run("node", ["scripts/check-frontmatter.mjs", "plugins"]);
}

/**
 * Rewrites the version stamps "<name> v<x.y.z>" in the plugin's Markdown (agents, skills, commands) to `version`,
 * so a report or run log names the release that produced it. README and CHANGELOG are history: left as they are.
 * Returns the files changed.
 */
export function stampVersion(name, version) {
  const re = new RegExp(`\\b${name} v\\d+\\.\\d+\\.\\d+(?![.\\d])`, "g");
  const changed = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { if (!["tests", "node_modules"].includes(e.name)) walk(p); continue; }
      if (!e.name.endsWith(".md") || ["README.md", "CHANGELOG.md"].includes(e.name)) continue;
      const text = readFileSync(p, "utf8");
      const next = text.replace(re, `${name} v${version}`);
      if (next !== text) { writeFileSync(p, next); changed.push(p); }
    }
  };
  walk(pluginDir(name));
  return changed;
}

/** Prepends a section to plugins/<name>/CHANGELOG.md. */
export function prependChangelog(name, version, lines) {
  const file = join(pluginDir(name), "CHANGELOG.md");
  const header = "# Changelog\n\n";
  const existing = existsSync(file) ? readFileSync(file, "utf8").replace(/^# Changelog\s*\n+/, "") : "";
  const date = new Date().toISOString().slice(0, 10);
  const body = lines.length ? lines.map((l) => `- ${l}`).join("\n") : "- No changes recorded";
  writeFileSync(file, `${header}## ${version} (${date})\n\n${body}\n\n${existing}`.trimEnd() + "\n");
  return file;
}

/** Latest release tag of a plugin, or null if it was never released. */
export function latestTag(name) {
  const tags = tryGit("tag", "--list", `${name}--v*`);
  if (!tags) return null;
  return (
    tags
      .split("\n")
      .filter((t) => parseSemver(t.slice(name.length + 3)))
      .sort((a, b) => compareSemver(a.slice(name.length + 3), b.slice(name.length + 3)))
      .pop() ?? null
  );
}

export function commit({ message, files, push }) {
  git("add", "-A", "--", ...files);
  git("commit", "-m", message);
  console.log(`✔ Committed: ${message}`);
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (push) {
    run("git", ["push", "-u", "origin", branch]);
    console.log(`✔ Pushed ${branch}: open a PR to main. Merging it releases the plugin.`);
  } else {
    console.log(`Next: git push -u origin ${branch}, then open a PR to main. Merging it releases the plugin.`);
  }
}

/** origin/main when it exists, else local main. */
export function mainRef() {
  return tryGit("rev-parse", "-q", "--verify", "refs/remotes/origin/main") ? "origin/main" : "main";
}

/** The plugin's version on main (what users install now), or null if it is not there yet. */
export function mainVersion(name, ref = mainRef()) {
  const text = tryGit("show", `${ref}:${manifestPath(name).replaceAll("\\", "/")}`);
  return text ? JSON.parse(text).version ?? null : null;
}

/** True when a git command exits 0 (for checks like `cat-file -e` that print nothing). */
export function gitOk(...args) {
  return tryGit(...args) !== null;
}
