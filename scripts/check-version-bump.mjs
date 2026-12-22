#!/usr/bin/env node
// CI check for pull requests: every plugin whose files changed against the base
// branch must have a higher version in plugin.json. Without a bump, users who already
// installed the plugin keep the cached copy, while new installs get the new files
// under the same version number.
//
//   node scripts/check-version-bump.mjs <base-ref>     e.g. origin/main
import { existsSync, readdirSync } from "node:fs";
import { compareSemver, fail, git, mainVersion, manifestPath, parseSemver, pluginDir, readJson } from "./lib.mjs";

const base = process.argv[2] ?? fail("Usage: node scripts/check-version-bump.mjs <base-ref>");
const mergeBase = git("merge-base", base, "HEAD");
const problems = [];

for (const name of existsSync("plugins") ? readdirSync("plugins") : []) {
  if (!existsSync(manifestPath(name))) continue;
  const changed = git("diff", "--name-only", mergeBase, "HEAD", "--", pluginDir(name));
  if (!changed) continue;

  const head = readJson(manifestPath(name)).version;
  const before = mainVersion(name, mergeBase);
  if (!parseSemver(head)) {
    problems.push(`${name}: version "${head}" in plugin.json is not x.y.z`);
  } else if (before && compareSemver(head, before) <= 0) {
    problems.push(`${name}: files changed but version is still ${head} (base has ${before}). Run: node scripts/release.mjs ${name} patch`);
  } else {
    console.log(`✔ ${name}: ${before ?? "new"} → ${head}`);
  }
}

if (problems.length) fail(problems.join("\n  "));
console.log("Version bumps OK");
