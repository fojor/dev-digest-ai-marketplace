# Spec: `dev-digest` catalog site on GitHub Pages

| | |
| --- | --- |
| Status | Ready for implementation |
| Date | 2026-12-22 |
| Repository | `fojor/dev-digest-ai-marketplace` (public) |
| Site URL | `https://fojor.github.io/dev-digest-ai-marketplace/` |

## 1. Goal

A static website on GitHub Pages that lets users of the `dev-digest` marketplace find a plugin, skill, agent or
command by keywords, browse the whole catalog with filters, read what each artifact does, see how to install it, and
request an artifact that does not exist yet.

### In scope

1. Keyword search over artifact names and descriptions (§5).
2. Catalog with filters (§6).
3. Artifact pages (§7).
4. "Can't find it? Suggest one" (§8).
5. Quality badges (§9).
6. Build, check and deploy in CI (§10).

### Out of scope

- Any backend, database, user accounts, analytics, cookies or third-party scripts.
- Languages other than English, both for the UI and for search.
- Search over the body text of artifacts; fuzzy, stemmed or semantic search; synonyms.
- Team settings generator, "What's new" feed, RSS, skill-creation wizard, comments/reactions, machine-readable
  `llms.txt`. (A `catalog.json` is produced as a build artifact but is not a supported public API.)

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Hosting | GitHub Pages, deployed by GitHub Actions. The repository is public, so all content may be public. |
| Backend | None. Everything that can be computed is computed in CI at build time. |
| Search fields | `name` and `description` only. |
| Search language | English only. |
| Matching | The query is split into words; an artifact matches if its name or description contains at least one of them. A trailing `s` is dropped on both sides, so `digest` matches `digests` (§5.1). |
| Ranking | By the number of distinct query words found in the artifact. |
| Stop words | Common English words are dropped from the query before matching (§5.2). |
| Badge thresholds | Documented: README ≥ 200 characters; Triggers: description ≥ 80 characters; Recent: updated within 90 days (§9). |
| Build trigger | Full rebuild and deploy on every push to `main`. |
| PR check | The site must build in CI on every pull request; a failed build blocks the PR. |
| UI language | English only. |

## 3. Users and main scenarios

- **Marketplace user** (developer using Claude Code): types "summarize git commits", sees matching cards, opens one,
  copies the install command.
- **Browsing user**: opens the catalog without a query, narrows it by type and tag.
- **User with no match**: gets zero results and opens a pre-filled GitHub issue asking for the artifact.
- **Plugin author**: opens their artifact page to see which quality badges are missing and why.

## 4. Catalog data

### 4.1 What counts as an artifact

| Type | Source | `name` | `description` |
| --- | --- | --- | --- |
| `plugin` | entry in `.claude-plugin/marketplace.json` + `plugins/<p>/.claude-plugin/plugin.json` | manifest `name` | manifest `description` (`plugin.json` wins over `marketplace.json`) |
| `skill` | `plugins/<p>/skills/<s>/SKILL.md` | frontmatter `name` | frontmatter `description` |
| `agent` | `plugins/<p>/agents/<a>.md` | frontmatter `name` | frontmatter `description` |
| `command` | `plugins/<p>/commands/<c>.md` | file name without `.md` (frontmatter has no `name`) | frontmatter `description` |

Hooks (`hooks/hooks.json`) and MCP servers (`.mcp.json`) have no name/description of their own. They are **not**
separate catalog items and are not searchable; they are listed on their plugin's page (§7.2).

The component directories are read from their default locations. If a `plugin.json` sets custom paths
(`skills`, `agents`, `commands`), the build script follows them.

### 4.2 Fields derived for every artifact

| Field | Rule |
| --- | --- |
| `id` | `<type>:<plugin>:<name>`; for plugins `plugin:<plugin>:<plugin>`. Unique. |
| `plugin` | the owning plugin's name. |
| `category` | the plugin's `category` from `marketplace.json`, inherited by its components. May be empty. |
| `tags` | union of the plugin's `tags` (`marketplace.json`) and `keywords` (`plugin.json`), lower-cased, de-duplicated, inherited by its components. |
| `version` | the plugin's `plugin.json` `version`. |
| `path` | repository-relative path of the file (or plugin directory). |
| `url` | site route (§11). |
| `sourceUrl` | `https://github.com/fojor/dev-digest-ai-marketplace/blob/main/<path>` (`tree/` for directories). |
| `body` | Markdown body without frontmatter (skills, agents, commands) or the plugin `README.md`. Used for the artifact page only, never for search. |
| `files` | for skills: every file in the skill directory; for plugins: top-level component list. |
| `updatedAt` / `updatedCommit` | date and SHA of the last commit touching `path` (`git log -1 --format=%cI%x09%H -- <path>`). |
| `install` | the commands from §7.3. |
| `badges` | §9. |

### 4.3 `catalog.json`

Written by `scripts/build-catalog.mjs`. The site reads it at build time to generate pages, and the search page loads a
slimmed copy (`search-index.json`: `id`, `type`, `name`, `description`, `plugin`, `category`, `tags`, `url`, `badges`)
in the browser.

```json
{
  "generatedAt": "2026-12-22T10:00:00Z",
  "commit": "abc1234",
  "marketplace": { "name": "dev-digest", "repo": "fojor/dev-digest-ai-marketplace" },
  "items": [
    {
      "id": "skill:digest-tools:change-digest",
      "type": "skill",
      "name": "change-digest",
      "description": "Summarize recent git changes in the current repository as a short developer digest ...",
      "plugin": "digest-tools",
      "category": "productivity",
      "tags": ["changelog", "digest", "git"],
      "version": "0.1.0",
      "path": "plugins/digest-tools/skills/change-digest/SKILL.md",
      "url": "/plugins/digest-tools/skills/change-digest/",
      "sourceUrl": "https://github.com/fojor/dev-digest-ai-marketplace/blob/main/plugins/digest-tools/skills/change-digest/SKILL.md",
      "updatedAt": "2026-12-20T14:03:11Z",
      "updatedCommit": "abc1234",
      "badges": { "versioned": true, "documented": true, "examples": false, "triggers": true, "recent": true }
    }
  ]
}
```

Frontmatter is parsed with a real YAML parser (the `yaml` package), so folded and quoted descriptions work.
`scripts/check-frontmatter.mjs` keeps its own checks; both must agree on what a valid artifact is.

The build **fails** (non-zero exit) on: duplicate `id`, a component without `name` or `description`, a
`marketplace.json` entry whose `source` directory does not exist.

## 5. Search

### 5.1 Algorithm

1. **Tokenize** a string: lower-case it, split on every character that is not `a–z` or `0–9`, drop empty tokens.
   Kebab-case names split naturally: `change-digest` → `change`, `digest`.
2. **Normalize** each token: if it is at least 4 characters long, ends in `s` and does not end in `ss`, drop the final
   `s`. `digests` → `digest`, `commits` → `commit`, `changes` → `change`; `class`, `git`, `bus` stay as they are.
   The rule is applied the same way to query and artifact tokens, so odd stems (`kubernetes` → `kubernete`) still
   match each other.
3. **Query words**: tokenize and normalize the query, drop stop words (§5.2, checked before normalizing),
   de-duplicate.
4. **Artifact words**: the set of normalized tokens of `name` ∪ normalized tokens of `description`. Computed once per
   artifact at load time.
5. **Match**: an artifact matches if at least one query word is in its artifact words. Matching is whole-word after
   normalization: `digest` and `digests` match each other, `digest` does not match `digestion`.
6. **Score** = number of distinct query words found in the artifact words.
7. **Order** (each rule breaks ties of the one before):
   1. score, descending;
   2. number of query words found in the `name`, descending;
   3. type: plugin, skill, agent, command;
   4. `name`, ascending.
8. Search results are then narrowed by the active filters (§6).

If the query is empty, or contains only stop words, there is no search: every artifact (narrowed by filters) is
shown, ordered by type, then name.

### 5.2 Stop words

Without them, a query like "skill for writing a changelog" matches almost every artifact through "for" and "a".
A fixed list lives in `site/src/lib/stopwords.ts`:

`a, an, and, are, as, at, be, by, can, do, for, from, how, i, in, is, it, me, my, need, of, on, or, so, that, the, this, to, want, what, with, you`

### 5.3 Behaviour

- Search runs in the browser on every input change, debounced by 150 ms.
- Query and filters are kept in the URL: `?q=summarize+git&type=skill&tag=git`. Opening that URL restores the state;
  the browser back button walks through earlier states (`history.replaceState` while typing, `pushState` on filter
  changes).
- A live count is shown and announced to screen readers ("3 results for "summarize git"").
- Matched words are highlighted in the card's name and description: every word whose normalized form (§5.1) is a
  query word, so `digests` in a description is highlighted for the query `digest`.

### 5.4 Examples (with today's catalog)

| Query | Words | Result |
| --- | --- | --- |
| `summarize git commits` | summarize, git, commit | `change-digest` only (score 3) |
| `Digest` | digest | `digest-tools`, then `change-digest` (both score 1, both match in the name; plugin first by type) |
| `digests` | digest | same as `Digest` |
| `changes` | change | `change-digest` (name match), then `digest-tools` ("changes" in its description) |
| `kubernetes` | kubernete | no results → §8 |
| `the for a` | (all stop words) | full catalog, no search |

> The `digest-tools` description is "Skills for producing short developer digests of recent repository changes": for
> `summarize git commits` none of the words appear in it, so it is not in the results.

## 6. Catalog with filters

The home page (`/`) is the catalog: search box at the top, filters on the left (collapsed into a "Filters" button on
narrow screens), cards on the right.

### 6.1 Facets

| Facet | Values | Selection |
| --- | --- | --- |
| Type | plugin, skill, agent, command | multi |
| Plugin | plugin names | multi |
| Category | categories from `marketplace.json` | multi |
| Tag | all tags | multi; show the 10 most common, "Show all" for the rest |
| Quality | the badges from §9 | multi; "has badge" |

- Values inside one facet combine with **OR**; facets combine with **AND**; filters combine with the search with
  **AND**.
- Each value shows the number of items it would leave given the current query and the *other* facets. Values with 0
  stay visible but disabled, unless already selected.
- "Clear all" resets query and filters.
- Facets with fewer than two values are hidden (for example "Plugin" while there is one plugin).

### 6.2 Card

```
[SKILL]  change-digest                                    digest-tools · v0.1.0
Summarize recent git changes in the current repository as a short developer
digest grouped by area (features, fixes, …
#digest  #git  #changelog                         ✓ Triggers  ✓ Recent
[ Copy install command ]                                        View source ↗
```

- Type label, name (link to the artifact page), plugin and version.
- Description clamped to 3 lines, with highlighted matches.
- Up to 3 tags (clicking one adds it as a filter), earned quality badges.
- "Copy install command" copies `claude plugin install <plugin>@dev-digest` and shows "Copied" for 2 s. For a component
  this installs the plugin that contains it; the button's tooltip says so.
- The whole card is not a link (it contains other controls); the name is.

## 7. Artifact pages

### 7.1 Skill, agent, command page

1. Breadcrumb: Catalog › `<plugin>` › `<name>`.
2. Header: type label, name, plugin (link), version, earned badges.
3. Description, in full. For skills and agents a note under it: "Claude decides when to use this from the description
   above."
4. Install block (§7.3).
5. Body: the Markdown body rendered to HTML (§12, security).
6. Files (skills only): list of files in the skill directory, each linked to GitHub.
7. Quality checklist (§9): every badge with ✓ or ✗ and a one-line reason, so authors know what to fix.
8. Footer: "Last updated <date> in <short SHA>" (link to the commit), "View source on GitHub".
9. "Also in `<plugin>`": cards of the other components of the same plugin.

### 7.2 Plugin page

Same layout, plus:

- Body is the plugin's `README.md`; if there is none, the description only.
- Components: lists of skills, agents and commands (cards), and of hooks (event names from `hooks/hooks.json`) and MCP
  servers (server names from `.mcp.json`), as plain lists.
- Author and `repository`/`homepage` from `plugin.json` when present.

### 7.3 Install block

Shown on every artifact page, each command with a copy button:

```bash
claude plugin marketplace add fojor/dev-digest-ai-marketplace
claude plugin install <plugin>@dev-digest
```

and a link to the README section about installing for a whole team repository.

## 8. "Can't find it? Suggest one"

- Shown as a prominent panel when a search returns no results, and as a small link under the results otherwise.
- The panel says "No artifacts match "<query>"." and has a button **Suggest an artifact**.
- The button opens a new GitHub issue from an issue form, pre-filled through URL parameters:

  `https://github.com/fojor/dev-digest-ai-marketplace/issues/new?template=artifact-request.yml&title=<title>&query=<query>&type=<type>`

  - `title`: `Artifact request: <query>` (truncated to 80 characters).
  - `query`: the raw query; `type`: the single selected type filter, if exactly one is selected.
  - All values URL-encoded. No other data is sent.
- New file `.github/ISSUE_TEMPLATE/artifact-request.yml`, label `artifact-request`, fields:
  - `query` (input): "What did you search for?"
  - `type` (dropdown): skill / agent / command / plugin / not sure
  - `need` (textarea, required): "What should it do, and when would you use it?"
  - `examples` (textarea): "Example prompts or situations"
- Opening the issue requires a GitHub account; the panel says so. Issues must be enabled on the repository.

## 9. Quality badges

Computed in CI by `build-catalog.mjs`. They are informational: a missing badge never fails the build.

| Badge | Applies to | Earned when |
| --- | --- | --- |
| **Versioned** | plugin (shown on its components too) | `plugin.json` has a `version` that is valid semver. |
| **Documented** | plugin | the plugin directory has a `README.md` with at least 200 characters of text. |
| **Examples** | skill, agent, command, plugin | the body has a heading containing "example" (`/^#{1,4}\s.*example/im`), or (skills) the directory has an `examples/` folder. A plugin earns it when its README has such a heading or any of its components earns it. |
| **Triggers** | skill, agent | the description says when to use it: contains "use when", "use this when", "use for" or "use it when" (case-insensitive) and is at least 80 characters. |
| **Recent** | all | `updatedAt` is within the last 90 days at build time. |

- Cards show earned badges only. The artifact page shows the full checklist (§7.1).
- Each badge has a tooltip with its rule, e.g. "Triggers: the description says when Claude should use it."
- Thresholds (200, 80, 90) are constants at the top of `build-catalog.mjs`.
- **Recent** depends on the build date: a page can lose the badge only after a rebuild. That is accepted: there is no
  scheduled rebuild (builds run only on push to `main`).

Today's catalog (once committed; Recent needs a commit date): `change-digest` earns Versioned, Triggers, Recent; not Examples. `digest-tools` earns Versioned,
Documented, Recent; not Examples. (Its README's "Try: …" line is not an Examples heading.)

## 10. Build, check, deploy

### 10.1 Stack

- **Astro** (static output) in `site/`, TypeScript, no UI framework. Search and filters are one client-side script
  (`site/src/lib/search.ts`, `site/src/scripts/catalog.ts`).
- Markdown rendering at build time: Astro's Markdown pipeline (remark/rehype) with `rehype-sanitize`.
- Node 24 (as in the existing workflow). Dependencies locked with `site/package-lock.json`.
- `base: "/dev-digest-ai-marketplace/"` in `astro.config.mjs`; all internal links go through the base.

### 10.2 Steps

```
npm ci --prefix site
node scripts/build-catalog.mjs --out site/src/data/catalog.json    # needs full git history
npm run build --prefix site                                        # → site/dist
```

### 10.3 Pull requests: `validate.yml`

Add a job `site` next to `validate`, on the same triggers:

- `actions/checkout` with `fetch-depth: 0` (for `updatedAt`).
- Run §10.2. Any failure fails the check.
- Upload `site/dist` as a workflow artifact (retention 7 days) so reviewers can download and preview it.

Both `validate` and `site` are required checks on `main`.

### 10.4 Deploy: new `.github/workflows/pages.yml`

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false
```

- Job `build`: checkout (`fetch-depth: 0`), run the marketplace validation steps from `validate.yml` (so a broken
  `main` is never deployed), run §10.2, `actions/upload-pages-artifact` with `site/dist`.
- Job `deploy` (needs `build`, environment `github-pages`): `actions/deploy-pages`.
- All actions pinned to a commit SHA, as in `validate.yml`.
- Every push to `main` rebuilds and redeploys the whole site.

### 10.5 One-time repository setup (manual)

Done by the repository owner.

- Repository Settings → Pages (`https://github.com/fojor/dev-digest-ai-marketplace/settings/pages`) → Build and
  deployment → Source: **GitHub Actions**. Not the account-level page `github.com/settings/pages`: that one only
  verifies custom domains. No custom domain is used; the site is served at the URL in the header.
- Settings → Branches: add the `site` check to the required checks for `main`.
- Issues enabled; create the `artifact-request` label.

## 11. Routes

| Route | Page |
| --- | --- |
| `/` | catalog and search |
| `/plugins/<plugin>/` | plugin page |
| `/plugins/<plugin>/skills/<name>/` | skill page |
| `/plugins/<plugin>/agents/<name>/` | agent page |
| `/plugins/<plugin>/commands/<name>/` | command page |
| `/404.html` | not found, with a search box |

All routes are prefixed with the base path. Artifact names are kebab-case, so they are safe in URLs as they are.

## 12. Non-functional requirements

- **Performance**: home page ≤ 100 KB transferred (gzip) excluding `search-index.json`; first results visible ≤ 1 s
  on a fast 4G connection with 500 artifacts; a search on 1 000 artifacts takes ≤ 16 ms.
- **Without JavaScript**: the catalog page still lists every artifact (server-rendered), and every artifact page works;
  only search and filters need JavaScript.
- **Accessibility**: WCAG 2.1 AA. Full keyboard use, visible focus, labelled controls, result count in an
  `aria-live="polite"` region, color is never the only signal (badges have text).
- **Responsive**: usable from 360 px wide. Light and dark theme following `prefers-color-scheme`.
- **Browsers**: last two versions of Chrome, Edge, Firefox, Safari.
- **Security**: artifact content comes from pull requests, so rendered Markdown is sanitized (no raw `<script>`,
  `on*` attributes, `javascript:` links, `<iframe>`). Relative links and images in Markdown are rewritten to GitHub
  `blob/` and `raw/` URLs of the artifact's directory. No third-party scripts, fonts or trackers; no cookies or
  `localStorage`.
- **Privacy**: the query never leaves the browser, except in the issue URL that the user chooses to open.

## 13. Repository changes

```
docs/specs/catalog-site.md                 this spec
scripts/build-catalog.mjs                  new: catalog + badges (§4, §9)
site/                                      new: Astro project
  astro.config.mjs  package.json  package-lock.json
  src/pages/index.astro
  src/pages/plugins/[plugin]/index.astro
  src/pages/plugins/[plugin]/[kind]/[name].astro
  src/pages/404.astro
  src/lib/search.ts  src/lib/stopwords.ts
  src/scripts/catalog.ts
  src/data/catalog.json                    generated, git-ignored
.github/workflows/validate.yml             + job `site`
.github/workflows/pages.yml                new
.github/ISSUE_TEMPLATE/artifact-request.yml new
README.md                                  + link to the site, + how to preview it locally
.gitignore                                 site/node_modules, site/dist, site/src/data/catalog.json
```

## 14. Acceptance criteria

1. A push to `main` deploys the site to the Pages URL; a push that fails validation deploys nothing.
2. A pull request that breaks the catalog build (e.g. a skill without `description`) fails the `site` check.
3. Every plugin, skill, agent and command in `plugins/` has a card and a page; no other items exist.
4. Search follows §5.1 exactly; unit tests for `search.ts` cover tokenizing, trailing-`s` normalization, stop words, whole-word matching,
   scoring, every tie-break rule, and the examples in §5.4.
5. Filters follow §6.1; the URL restores query and filters; facet counts are correct.
6. Zero results show the suggest panel; its button opens the issue form with title, query and type filled in.
7. Badges match the rules in §9 for every item; unit tests for `build-catalog.mjs` cover each rule's true and false
   case.
8. A Markdown body containing `<script>` or a `javascript:` link renders without them.
9. Lighthouse on the home page: Accessibility ≥ 95, Performance ≥ 90.

## 15. Open questions

None.
