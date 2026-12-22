#!/usr/bin/env node
// Checks that every skill, agent and command in plugins/ has YAML frontmatter
// with a non-empty `name` (skills/agents) and `description`, and that a skill's
// name matches its directory. Exits 1 on any problem.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, basename, dirname, relative } from "node:path";

const root = process.argv[2] ?? "plugins";
const problems = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".md")) check(p);
  }
}

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].trim();
  }
  return fields;
}

function check(file) {
  const parts = file.split(/[\\/]/);
  const isSkill = basename(file) === "SKILL.md";
  const isAgent = parts.includes("agents");
  const isCommand = parts.includes("commands");
  if (!isSkill && !isAgent && !isCommand) return;

  const rel = relative(process.cwd(), file);
  const fm = frontmatter(readFileSync(file, "utf8"));
  if (!fm) return problems.push(`${rel}: missing YAML frontmatter`);
  if (!fm.description) problems.push(`${rel}: missing description`);
  else if (fm.description.length > 1024) problems.push(`${rel}: description longer than 1024 characters`);
  if (isSkill || isAgent) {
    if (!fm.name) problems.push(`${rel}: missing name`);
    else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name)) problems.push(`${rel}: name must be kebab-case`);
  }
  if (isSkill && fm.name && fm.name !== basename(dirname(file))) {
    problems.push(`${rel}: name "${fm.name}" does not match directory "${basename(dirname(file))}"`);
  }
}

walk(root);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("Frontmatter OK");
