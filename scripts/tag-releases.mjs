#!/usr/bin/env node
// Run on main after a merge: creates the missing <plugin>--v<version> tag for every
// plugin whose current version has no tag yet. Tags mark releases for rollbacks and
// for dependency version ranges; users still install from main.
//
//   node scripts/tag-releases.mjs [--push]
import { existsSync, readdirSync } from "node:fs";
import { git, manifestPath, readJson, tagFor, tryGit } from "./lib.mjs";

const push = process.argv.includes("--push");
const created = [];

for (const name of existsSync("plugins") ? readdirSync("plugins") : []) {
  if (!existsSync(manifestPath(name))) continue;
  const { version } = readJson(manifestPath(name));
  const tag = tagFor(name, version);
  if (tryGit("rev-parse", "-q", "--verify", `refs/tags/${tag}`)) continue;
  git("tag", "-a", tag, "-m", `${name} v${version}`);
  created.push(tag);
  console.log(`✔ Tagged ${tag}`);
}

if (created.length && push) {
  git("push", "origin", ...created.map((t) => `refs/tags/${t}`));
  console.log("✔ Pushed tags");
}
if (!created.length) console.log("No new releases to tag");
