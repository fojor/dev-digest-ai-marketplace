#!/usr/bin/env node
// Roll a plugin back to the contents of an earlier release, shipped as a NEW, higher
// version. Creates a branch rollback/<plugin>-v<good> from the latest main and commits
// there; merging its PR releases the rollback.
//
//   node scripts/rollback.mjs <plugin> <good-version> [--push] [--dry-run]
//
// Why roll forward instead of restoring the old version number: Claude Code caches
// plugins by version, so users already on the bad version would not be moved back to
// a number they have seen before, while a new patch version reaches everyone through
// the normal update path. History stays linear and nothing needs a force-push.
import {
  assertCleanTree, assertPlugin, bumpSemver, commit, compareSemver, fail, git, latestTag,
  mainRef, mainVersion, manifestPath, parseArgs, pluginDir, prependChangelog, readJson, stampVersion, tagFor,
  tryGit, gitOk, validate, writeJson,
} from "./lib.mjs";

const { flags, positional } = parseArgs(process.argv.slice(2));
const [name, good] = positional;
if (!name || !good) fail("Usage: node scripts/rollback.mjs <plugin> <good-version> [--push] [--dry-run]");

assertCleanTree();
tryGit("fetch", "--quiet", "--tags", "origin", "main"); // best effort: work from the latest main

const goodTag = tagFor(name, good);
if (!tryGit("rev-parse", "-q", "--verify", `refs/tags/${goodTag}`)) fail(`Tag ${goodTag} does not exist`);
if (!gitOk("cat-file", "-e", `${goodTag}:${pluginDir(name)}/.claude-plugin/plugin.json`)) fail(`${goodTag} has no ${pluginDir(name)}`);

const main = mainRef();
const released = mainVersion(name);
if (!released) fail(`${name} is not on ${main}: nothing to roll back`);
const last = latestTag(name);
const lastVersion = last ? last.slice(name.length + 3) : released;
const next = bumpSemver(compareSemver(lastVersion, released) > 0 ? lastVersion : released, "patch");

const undone = git("log", `${goodTag}..${main}`, "--no-merges", "--pretty=format:%s (%h)", "--", pluginDir(name));
if (!undone) fail(`No changes to ${pluginDir(name)} on ${main} since ${goodTag}: nothing to roll back`);

console.log(`${name}: ${released} on ${main} → ${next} with the contents of v${good}`);
console.log("Changes being undone:");
undone.split("\n").forEach((l) => console.log(`  - ${l}`));
if (flags.has("--dry-run")) {
  console.log("Dry run: nothing changed");
  process.exit(0);
}

const branch = `rollback/${name}-v${good}`;
if (tryGit("rev-parse", "-q", "--verify", `refs/heads/${branch}`)) fail(`Branch ${branch} already exists`);
const startBranch = git("rev-parse", "--abbrev-ref", "HEAD");
git("switch", "-q", "-c", branch, main);
assertPlugin(name);

// Replace the whole plugin directory with its state at the good tag, so files added
// after it are removed too. Keep the changelog from main and record the rollback on top.
git("rm", "-rq", "--", pluginDir(name));
git("checkout", goodTag, "--", pluginDir(name));
if (gitOk("cat-file", "-e", `${main}:${pluginDir(name)}/CHANGELOG.md`)) {
  git("checkout", main, "--", `${pluginDir(name)}/CHANGELOG.md`);
}
const manifest = readJson(manifestPath(name));
manifest.version = next;
writeJson(manifestPath(name), manifest);
stampVersion(name, next);
prependChangelog(name, next, [`Rolled back to the contents of v${good}`]);

try {
  validate(name);
} catch {
  git("reset", "-q", "--hard");
  git("switch", "-q", startBranch);
  git("branch", "-D", branch);
  fail("Validation failed: rollback branch removed, nothing committed");
}

commit({ message: `rollback(${name}): v${next} restores v${good}`, files: [pluginDir(name)], push: flags.has("--push") });
