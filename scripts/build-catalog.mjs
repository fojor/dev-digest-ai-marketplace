#!/usr/bin/env node
// Builds the catalog for the GitHub Pages site (docs/specs/catalog-site.md §4, §9).
//
//   node scripts/build-catalog.mjs --out site/src/data/catalog.json
//
// Reads .claude-plugin/marketplace.json and every plugin it lists, and writes one JSON file with every plugin,
// skill, agent and command, its quality badges and its git dates. Needs the full git history for the dates and the
// `yaml` package from site/node_modules (run `npm ci --prefix site` first). Exits 1 on a broken catalog.
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../site/package.json", import.meta.url));
const YAML = require("yaml");

// Quality badge thresholds (§9).
export const DOCUMENTED_MIN_CHARS = 200;
export const TRIGGERS_MIN_CHARS = 80;
export const RECENT_DAYS = 90;

export const TYPE_ORDER = ["plugin", "skill", "agent", "command"];
const DEFAULT_REPO = "fojor/dev-digest-ai-marketplace";
const MARKETPLACE_FILE = ".claude-plugin/marketplace.json";
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const EXAMPLES_HEADING = /^#{1,4}\s.*example/im;
const TRIGGER_PHRASES = ["use when", "use this when", "use for", "use it when"];

// ---------------------------------------------------------------- helpers

/** Splits a Markdown file into YAML frontmatter data and body. Throws on invalid YAML. */
export function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { data: null, body: text };
  const data = YAML.parse(m[1]) ?? {};
  return { data: typeof data === "object" ? data : {}, body: text.slice(m[0].length) };
}

const toPosix = (p) => p.split(sep).join("/");
const str = (v) => (typeof v === "string" ? v.trim() : "");
const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
const isFile = (p) => existsSync(p) && statSync(p).isFile();

function listFiles(dir, root) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...listFiles(p, root));
    else out.push(toPosix(relative(root, p)));
  }
  return out;
}

function mdFiles(dir, recursive) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) {
      if (recursive) out.push(...mdFiles(p, recursive));
    } else if (entry.endsWith(".md")) out.push(p);
  }
  return out;
}

function asArray(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

/** `owner/name` from GITHUB_REPOSITORY, the origin remote, or the default. */
export function detectRepo(root) {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  try {
    const url = execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" }).trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
    if (m) return m[1];
  } catch {}
  return DEFAULT_REPO;
}

/** Date and SHA of the last commit touching `path`, or nulls if it was never committed. */
export function gitInfo(root, path) {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cI%x09%H", "--", path], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!out) return { updatedAt: null, updatedCommit: null };
    const [date, sha] = out.split("\t");
    return { updatedAt: new Date(date).toISOString(), updatedCommit: sha };
  } catch {
    return { updatedAt: null, updatedCommit: null };
  }
}

function headCommit(root) {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- badges (§9)

/**
 * Computes the badges that apply to an item. Returns `{ badges, notes }`: `badges[key]` is true when earned,
 * `notes[key]` says why in one line. Keys that do not apply to the item's type are left out.
 */
export function computeBadges(item, ctx) {
  const badges = {};
  const notes = {};
  const set = (key, earned, yes, no) => {
    badges[key] = earned;
    notes[key] = earned ? yes : no;
  };

  // Versioned: every type (components show their plugin's).
  const version = ctx.version;
  set(
    "versioned",
    typeof version === "string" && SEMVER.test(version),
    `plugin.json has version ${version}.`,
    version ? `plugin.json version "${version}" is not valid semver.` : "plugin.json has no version.",
  );

  // Documented: plugins.
  if (item.type === "plugin") {
    const len = (ctx.readme ?? "").trim().length;
    set(
      "documented",
      len >= DOCUMENTED_MIN_CHARS,
      `README.md has ${len} characters.`,
      ctx.readme == null
        ? "The plugin has no README.md."
        : `README.md has ${len} characters; it needs at least ${DOCUMENTED_MIN_CHARS}.`,
    );
  }

  // Examples: every type.
  if (item.type === "plugin") {
    const inReadme = EXAMPLES_HEADING.test(ctx.readme ?? "");
    const fromComponent = ctx.componentsWithExamples > 0;
    set(
      "examples",
      inReadme || fromComponent,
      inReadme ? "README.md has an Examples heading." : "At least one component has examples.",
      "Neither README.md nor any component has an Examples heading.",
    );
  } else {
    const inBody = EXAMPLES_HEADING.test(ctx.body ?? "");
    const inDir = item.type === "skill" && ctx.hasExamplesDir;
    set(
      "examples",
      inBody || inDir,
      inBody ? "Has an Examples heading." : "Has an examples/ folder.",
      item.type === "skill"
        ? "No heading containing \"example\" and no examples/ folder."
        : "No heading containing \"example\".",
    );
  }

  // Triggers: skills and agents.
  if (item.type === "skill" || item.type === "agent") {
    const d = item.description.toLowerCase();
    const phrase = TRIGGER_PHRASES.some((p) => d.includes(p));
    const long = item.description.length >= TRIGGERS_MIN_CHARS;
    set(
      "triggers",
      phrase && long,
      "The description says when Claude should use it.",
      !phrase
        ? `The description does not say when to use it (e.g. "Use when …").`
        : `The description has ${item.description.length} characters; it needs at least ${TRIGGERS_MIN_CHARS}.`,
    );
  }

  // Recent: every type.
  if (!item.updatedAt) {
    set("recent", false, "", "Not committed yet.");
  } else {
    const days = Math.floor((ctx.now - new Date(item.updatedAt).getTime()) / 86_400_000);
    set(
      "recent",
      days <= RECENT_DAYS,
      days === 0 ? "Updated today." : `Updated ${days} day${days === 1 ? "" : "s"} ago.`,
      `Last updated ${days} days ago; more than ${RECENT_DAYS}.`,
    );
  }

  return { badges, notes };
}

// ---------------------------------------------------------------- catalog (§4)

function installCommands(repo, plugin, marketplace) {
  return [`claude plugin marketplace add ${repo}`, `claude plugin install ${plugin}@${marketplace}`];
}

function routeFor(type, plugin, name) {
  return type === "plugin" ? `/plugins/${plugin}/` : `/plugins/${plugin}/${type}s/${name}/`;
}

/** Component directories of a plugin: the default location plus custom paths from plugin.json. */
function componentPaths(dir, manifest, key) {
  const paths = [join(dir, key)];
  for (const p of asArray(manifest[key])) if (typeof p === "string") paths.push(resolve(dir, p));
  return [...new Set(paths.map((p) => resolve(p)))];
}

function readJsonFile(file, problems, root) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    problems.push(`${toPosix(relative(root, file))}: ${e.message}`);
    return null;
  }
}

/**
 * Collects every catalog item under `root`. Returns `{ catalog, problems }`; the build fails when `problems` is not
 * empty. `options.now` (ms) fixes the date for the Recent badge; `options.gitInfo(path)` can replace git.
 */
export function buildCatalog(root, options = {}) {
  const now = options.now ?? Date.now();
  const repo = options.repo ?? detectRepo(root);
  const info = options.gitInfo ?? ((p) => gitInfo(root, p));
  const problems = [];
  const items = [];
  const rel = (p) => toPosix(relative(root, p)) || ".";
  const blob = (path, isDirectory) => `https://github.com/${repo}/${isDirectory ? "tree" : "blob"}/main/${path}`;

  const marketplaceFile = join(root, MARKETPLACE_FILE);
  const marketplace = readJsonFile(marketplaceFile, problems, root);
  if (!marketplace) return { catalog: null, problems };
  const marketplaceName = marketplace.name;
  const pluginRoot = marketplace.metadata?.pluginRoot ?? ".";

  for (const entry of marketplace.plugins ?? []) {
    const pluginName = entry.name;
    let dir = null;
    if (typeof entry.source === "string") {
      const src = entry.source;
      dir = resolve(root, src.startsWith("./") || src.startsWith("../") ? src : join(pluginRoot, src));
      if (!isDir(dir)) {
        problems.push(`${MARKETPLACE_FILE}: plugin "${pluginName}" source ${src} does not exist`);
        continue;
      }
    } else {
      console.warn(`! ${pluginName}: remote source, listed without components`);
    }

    const manifestFile = dir && join(dir, ".claude-plugin", "plugin.json");
    const manifest = (manifestFile && isFile(manifestFile) && readJsonFile(manifestFile, problems, root)) || {};
    const version = str(manifest.version) || str(entry.version) || null;
    const category = str(entry.category) || str(manifest.category);
    const tags = [
      ...new Set(
        [...asArray(entry.tags), ...asArray(entry.keywords), ...asArray(manifest.keywords)]
          .filter((t) => typeof t === "string" && t.trim())
          .map((t) => t.trim().toLowerCase()),
      ),
    ].sort();
    const install = installCommands(repo, pluginName, marketplaceName);
    const common = { plugin: pluginName, category, tags, version, install };
    const components = [];

    if (dir) {
      // Skills: <dir>/<skill>/SKILL.md, or a path that is itself a skill directory.
      for (const base of componentPaths(dir, manifest, "skills")) {
        if (!isDir(base)) continue;
        const skillDirs = isFile(join(base, "SKILL.md"))
          ? [base]
          : readdirSync(base).sort().map((d) => join(base, d)).filter((d) => isFile(join(d, "SKILL.md")));
        for (const sd of skillDirs) components.push({ type: "skill", file: join(sd, "SKILL.md"), dir: sd });
      }
      for (const [key, type, recursive] of [["agents", "agent", false], ["commands", "command", true]]) {
        for (const base of componentPaths(dir, manifest, key)) {
          if (isFile(base) && base.endsWith(".md")) components.push({ type, file: base });
          else if (isDir(base)) for (const f of mdFiles(base, recursive)) components.push({ type, file: f });
        }
      }
    }

    const seenFiles = new Set();
    const children = [];
    for (const c of components) {
      if (seenFiles.has(c.file)) continue;
      seenFiles.add(c.file);
      const path = rel(c.file);
      let parsed;
      try {
        parsed = parseFrontmatter(readFileSync(c.file, "utf8"));
      } catch (e) {
        problems.push(`${path}: invalid frontmatter: ${e.message}`);
        continue;
      }
      const data = parsed.data ?? {};
      const name = c.type === "command" ? basename(c.file, ".md") : str(data.name);
      const description = str(data.description);
      if (!name) problems.push(`${path}: missing name`);
      if (!description) problems.push(`${path}: missing description`);
      if (!name || !description) continue;

      const item = {
        id: `${c.type}:${pluginName}:${name}`,
        type: c.type,
        name,
        description,
        ...common,
        path,
        url: routeFor(c.type, pluginName, name),
        sourceUrl: blob(path, false),
        body: parsed.body.trim(),
        files: c.dir ? listFiles(c.dir, c.dir) : [basename(c.file)],
        filesBase: c.dir ? rel(c.dir) : rel(dirname(c.file)),
        ...info(c.dir ? rel(c.dir) : path),
      };
      const { badges, notes } = computeBadges(item, {
        now,
        version,
        body: item.body,
        hasExamplesDir: c.dir ? isDir(join(c.dir, "examples")) : false,
      });
      item.badges = badges;
      item.badgeNotes = notes;
      children.push(item);
    }

    // Plugin item.
    const readmeFile = dir && join(dir, "README.md");
    const readme = readmeFile && isFile(readmeFile) ? readFileSync(readmeFile, "utf8") : null;
    const pluginPath = dir ? rel(dir) : MARKETPLACE_FILE;
    const description = str(manifest.description) || str(entry.description);
    if (!description) console.warn(`! ${pluginName}: no description`);
    const hooksFile = dir && join(dir, "hooks", "hooks.json");
    const hooksJson = hooksFile && isFile(hooksFile) ? readJsonFile(hooksFile, problems, root) : null;
    const mcpFile = dir && join(dir, ".mcp.json");
    const mcpJson = mcpFile && isFile(mcpFile) ? readJsonFile(mcpFile, problems, root) : null;
    const author = typeof manifest.author === "object" ? str(manifest.author?.name) : str(manifest.author);

    const plugin = {
      id: `plugin:${pluginName}:${pluginName}`,
      type: "plugin",
      name: pluginName,
      description,
      ...common,
      path: pluginPath,
      url: routeFor("plugin", pluginName, pluginName),
      sourceUrl: blob(pluginPath, Boolean(dir)),
      body: readme ? readme.trim() : "",
      filesBase: dir ? pluginPath : ".",
      author: author || null,
      homepage: str(manifest.homepage) || str(entry.homepage) || null,
      repository: str(manifest.repository) || null,
      hooks: Object.keys(hooksJson?.hooks ?? {}),
      mcpServers: Object.keys(mcpJson?.mcpServers ?? mcpJson ?? {}),
      components: children.map((c) => c.id),
      ...info(pluginPath),
    };
    const { badges, notes } = computeBadges(plugin, {
      now,
      version,
      readme,
      componentsWithExamples: children.filter((c) => c.badges.examples).length,
    });
    plugin.badges = badges;
    plugin.badgeNotes = notes;
    items.push(plugin, ...children);
  }

  const ids = new Set();
  for (const item of items) {
    if (ids.has(item.id)) problems.push(`duplicate id ${item.id} (${item.path})`);
    ids.add(item.id);
  }

  items.sort(
    (a, b) =>
      TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.name.localeCompare(b.name) || a.plugin.localeCompare(b.plugin),
  );

  const catalog = {
    generatedAt: new Date(now).toISOString(),
    commit: options.commit !== undefined ? options.commit : headCommit(root),
    marketplace: { name: marketplaceName, repo },
    items,
  };
  return { catalog, problems };
}

// ---------------------------------------------------------------- CLI

function main(argv) {
  const outIdx = argv.indexOf("--out");
  const out = outIdx >= 0 ? argv[outIdx + 1] : "site/src/data/catalog.json";
  const root = process.cwd();
  const { catalog, problems } = buildCatalog(root);
  if (problems.length) {
    console.error(problems.map((p) => `✘ ${p}`).join("\n"));
    process.exit(1);
  }
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify(catalog, null, 2) + "\n");
  const counts = TYPE_ORDER.map((t) => `${catalog.items.filter((i) => i.type === t).length} ${t}s`).join(", ");
  console.log(`✔ Catalog: ${counts} → ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
