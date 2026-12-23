# Dev Digest AI marketplace

A [Claude Code plugin marketplace](https://code.claude.com/docs/en/plugins/create-marketplace) named **`dev-digest`**.

**Browse and search the catalog:** https://fojor.github.io/dev-digest-ai-marketplace/

## Plugins

| Plugin | What it does | Boundary | Depends on | Owner |
| --- | --- | --- | --- | --- |
| [`sdd-engineering`](plugins/sdd-engineering) | Spec Driven Development workflow: spec-creator, implementation-planner, implementer and plan-verifier agents, `/run-plan`, `/workflow-retro` | the SDD process: specs, plans, runs, verification; writes only under `features_dir` except the implementer | the three below | @fojor |
| [`engineering-paved-path`](plugins/engineering-paved-path) | Shared engineering skills: React, Next.js, Fastify, Drizzle, PostgreSQL, architecture, testing, TypeScript, Zod, security, Mermaid | knowledge only: skills, no agents or hooks | — | @fojor |
| [`research-tools`](plugins/research-tools) | Read-only `researcher` agent that answers one question with cited evidence | read-only; no hooks | — | @fojor |
| [`architecture-review`](plugins/architecture-review) | Read-only `architecture-reviewer` agent for layering and import rules | read-only, enforced by its Bash hook; no project-specific paths | `engineering-paved-path` | @fojor |

Versions and changes: each plugin's `plugin.json` and `CHANGELOG.md`, or the [catalog](https://fojor.github.io/dev-digest-ai-marketplace/).
Owners review every change to their plugin ([CODEOWNERS](.github/CODEOWNERS)); security reports: [SECURITY.md](SECURITY.md).

Installing `sdd-engineering` also installs the other three as dependencies.

## Install

```bash
claude plugin marketplace add fojor/dev-digest-ai-marketplace
claude plugin install sdd-engineering@dev-digest
```

Inside a session the same works with `/plugin marketplace add …` and `/plugin install …`.
For the stable channel, or to pin a ref, see [Release channels](#release-channels).

### For a whole team repository

Run once in the team repository and commit `.claude/settings.json`:

```bash
claude plugin marketplace add fojor/dev-digest-ai-marketplace --scope project
```

Then add `"enabledPlugins": { "sdd-engineering@dev-digest": true }` to the same file.
`enabledPlugins` does not install anything: each contributor still runs
`claude plugin install sdd-engineering@dev-digest --scope project` once, after trusting the folder.

**Headless runs (`claude -p`, CI).** Agents read their skills' reference files from the plugin cache
(`~/.claude/plugins/cache/<marketplace>/…`), which is outside the project. An interactive session asks once; a headless
run has no one to ask and the read is denied, so the agent works without its references. Give the cache to headless
runs: `claude -p "…" --add-dir ~/.claude/plugins/cache`.

### Private repository access

Claude Code has no token of its own and runs git non-interactively. Use either:

- SSH with the key loaded in `ssh-agent`, or
- HTTPS through a credential helper: `gh auth login && gh auth setup-git`
  (set `CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1` if you have no SSH key).

Never put a token in the marketplace URL: it ends up in plain text in `settings.json`.

## Updates

Auto-update is **off** by default for third-party marketplaces. Turn it on in `/plugin` → Marketplaces → `dev-digest`, or update by hand:

```bash
claude plugin marketplace update dev-digest
claude plugin update sdd-engineering@dev-digest
```

If an update does not show up, remove `~/.claude/plugins/cache/dev-digest` and install again.

## Contributing

### Layout

```
.claude-plugin/marketplace.json      catalog (the only required file)
plugins/<plugin>/
  .claude-plugin/plugin.json         manifest; nothing else goes in .claude-plugin/
  skills/<skill>/SKILL.md
  agents/  commands/  hooks/hooks.json  .mcp.json  scripts/
```

### Rules

- **Names are permanent.** Plugin and marketplace names are kebab-case and never renamed (use `displayName`, or a `renames` map if unavoidable). No `claude-`, `anthropic-` or `cc-plugin-` prefixes.
- **Entry name = manifest name.** The `name` in `marketplace.json` must match `plugin.json`.
- **Versioning: semver in `plugin.json` only.** Every PR that changes a plugin bumps its `version` (CI enforces it; see [Releases](#releases-and-rollbacks)). Never also set `version` in `marketplace.json` (`plugin.json` silently wins).
- **Stay inside the plugin directory.** Installed plugins are copied to a cache, so `../` paths break. Use `${CLAUDE_PLUGIN_ROOT}` for bundled files and `${CLAUDE_PLUGIN_DATA}` for state that must survive updates.
- **Hooks scripts:** commit as executable (`git update-index --chmod=+x path`), quote `"${CLAUDE_PLUGIN_ROOT}"`, prefer Node or Python over Bash for Windows users. Put them in `scripts/`, not a top-level `bin/`.
- **No secrets, no Git LFS.** Secrets go through `userConfig` with `sensitive: true` and `${user_config.KEY}`.
- **Skill descriptions decide triggering:** say what the skill does *and when to use it*, with concrete phrases (max 1024 characters).

### Check before a PR

```bash
claude plugin validate . --strict
claude plugin validate plugins/<plugin> --strict
node scripts/check-frontmatter.mjs plugins
```

`validate` does not catch a wrong `source` path; test a real install:

```bash
claude plugin marketplace add ./
claude plugin install <plugin>@dev-digest
```

Or load one plugin for a single session: `claude --plugin-dir ./plugins/<plugin>`.

CI ([.github/workflows/validate.yml](.github/workflows/validate.yml)) runs the same checks on every PR.

Behavior evals for the SDD plugins (real agent runs, not in CI because they cost tokens): [evals/README.md](evals/README.md).

**Eval gate.** In Claude Code, `git push` and `gh pr create` are blocked until a change to plugin agents, skills, hooks,
scripts, `plugin.json` or `evals/` has a PASS eval verdict. Run `node evals/_tools/gate-run.mjs` (from ~$2) when it asks;
see [evals/README.md#eval-gate](evals/README.md#eval-gate).

### Catalog site

The site in `site/` is built from the plugins on every push to `main` and deployed to GitHub Pages
([spec](docs/specs/catalog-site.md)). To preview it locally:

```bash
npm ci --prefix site
npm run dev --prefix site
```

`npm run dev` builds the catalog first (`scripts/build-catalog.mjs`) and serves the site at
http://localhost:4321/dev-digest-ai-marketplace/. Run `npm test --prefix site` for the unit tests.

## Releases and rollbacks

Users install plugins from the `main` branch, not from tags, and Claude Code updates a
user's cached copy only when the plugin's `version` changes. So:

- **Merging to `main` is the release.** A PR that changes `plugins/<name>/` without a higher
  version fails CI (`scripts/check-version-bump.mjs`): otherwise existing users keep the old
  copy while new installs get new files under the same number.
- **Tags are created by CI** after the merge ([tag-releases.yml](.github/workflows/tag-releases.yml)):
  `<plugin>--v<version>`, the format Claude Code resolves plugin dependency ranges against.
  They mark what each release contained, which is what rollbacks restore.

### Release channels

| Channel | Add | Install as | What it holds |
| --- | --- | --- | --- |
| latest | `claude plugin marketplace add fojor/dev-digest-ai-marketplace` | `<plugin>@dev-digest` | `main`: every release as soon as it merges |
| stable | `claude plugin marketplace add fojor/dev-digest-ai-marketplace#stable` | `<plugin>@dev-digest-stable` | the `stable` branch: only versions promoted after they proved themselves on latest |

The two catalogs have different names (`dev-digest`, `dev-digest-stable`), so a user can add both. The `stable` branch is
`main` with some plugin folders held at an earlier release tag (today `research-tools` at `research-tools--v1.0.0`).
Promote a version by updating the plugin's folder on `stable` from its tag, in a PR to `stable`:

```bash
git checkout stable && git checkout -b promote/research-tools-1.1.0
git rm -rq plugins/research-tools && git checkout research-tools--v1.1.0 -- plugins/research-tools
```

Before merging, run the smoke evals on the branch: `claude plugin eval . --tag smoke --tag triggering --runs 3 --scaffold --trust-plugin --ablation none --model sonnet`.
**Limitation:** the stable catalog pins plugins you install directly. A **dependency** is resolved against the
`<plugin>--v<version>` tags of this repository and takes the highest tag in its range. For example,
`sdd-engineering@dev-digest-stable` pulls `research-tools` 1.0.1 (and 1.1.0 once tagged), not stable's 1.0.0.
Check what a dependency really got with `claude plugin list`.

Pinning a whole catalog to any other branch or tag works the same way (`…marketplace add fojor/dev-digest-ai-marketplace#<ref>`);
plugin tags have the form `<plugin>--v<version>`.

### Release a plugin

On your feature branch, after the plugin changes are committed:

```bash
node scripts/release.mjs research-tools patch --dry-run   # preview version and changelog
node scripts/release.mjs research-tools patch --push      # or minor, major, x.y.z
```

It bumps `version` in `plugin.json`, adds a section to `plugins/<name>/CHANGELOG.md` from the
commits since the last tag, runs the validators and commits. Open a PR; merging it releases.

### Roll back a plugin

```bash
node scripts/rollback.mjs research-tools 1.0.0 --dry-run  # shows the commits being undone
node scripts/rollback.mjs research-tools 1.0.0 --push
```

It creates branch `rollback/<plugin>-v<good>` from the latest `main`, restores the plugin
directory exactly as it was at tag `<plugin>--v<good>`, and gives it a **new higher patch
version** (e.g. 0.1.1 is bad → rollback ships as 0.1.2 with 0.1.0's files). Rolling forward
is deliberate: users already on the bad version are only moved by a version they have not
seen, and history needs no force-push or tag deletion. Merge the PR to ship it.

Users with auto-update off still have to run `claude plugin update <plugin>@dev-digest`.
Tell them in the release channel when a rollback fixes something serious.

To pull a plugin entirely, remove its entry from `marketplace.json` (add it to `renames`
with `null`) in a PR.
