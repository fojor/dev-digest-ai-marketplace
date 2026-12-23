#!/usr/bin/env node
// Prepare a plugin release on the current branch: bump the version in plugin.json,
// add a CHANGELOG section, validate and commit. Merging the branch into main is the
// release: users install plugins from main, and get an update only when the version
// changes. After the merge, CI tags it as <plugin>--v<version>.
//
//   node scripts/release.mjs <plugin> <patch|minor|major|x.y.z> [--push] [--dry-run] [--allow-main]
import {
  assertCleanTree, assertFeatureBranch, assertPlugin, bumpSemver, commit, compareSemver, fail,
  git, latestTag, mainVersion, manifestPath, parseArgs, pluginDir, prependChangelog, readJson, stampVersion,
  validate, writeJson,
} from "./lib.mjs";

const { flags, positional } = parseArgs(process.argv.slice(2));
const [name, kind] = positional;
if (!name || !kind) fail("Usage: node scripts/release.mjs <plugin> <patch|minor|major|x.y.z> [--push] [--dry-run]");

assertPlugin(name);
assertCleanTree();
assertFeatureBranch(flags);

const manifest = readJson(manifestPath(name));
const current = manifest.version;
const released = mainVersion(name); // null for a plugin not yet on main
const base = released ?? current;
const next = bumpSemver(base, kind);

if (released && compareSemver(next, released) <= 0) fail(`New version ${next} must be higher than ${released} on main`);
if (!released && compareSemver(next, current) < 0) fail(`New version ${next} is lower than ${current}`);

const previousTag = latestTag(name);
const range = previousTag ? `${previousTag}..HEAD` : "HEAD";
const log = git("log", range, "--no-merges", "--pretty=format:%s (%h)", "--", pluginDir(name));
const lines = log ? log.split("\n") : [];
if (previousTag && lines.length === 0) fail(`No commits touch ${pluginDir(name)} since ${previousTag}: nothing to release`);

console.log(`${name}: ${released ?? "(new plugin)"} → ${next}${previousTag ? `, changes since ${previousTag}` : ""}`);
lines.forEach((l) => console.log(`  - ${l}`));
if (flags.has("--dry-run")) {
  console.log("Dry run: nothing changed");
  process.exit(0);
}

const snapshot = git("rev-parse", "HEAD");
manifest.version = next;
writeJson(manifestPath(name), manifest);
stampVersion(name, next);
prependChangelog(name, next, lines);

try {
  validate(name);
} catch {
  git("reset", "-q", "--hard", snapshot);
  git("clean", "-fq", "--", pluginDir(name));
  fail("Validation failed: changes reverted, nothing committed");
}

commit({ message: `release(${name}): v${next}`, files: [pluginDir(name)], push: flags.has("--push") });
