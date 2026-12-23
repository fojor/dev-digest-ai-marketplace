# Lab close-out: checklist and evidence

Date: 2026-12-23. Each item names where the evidence is or the command that shows it. Items marked
**pending** need a step that has not run yet (they say which).

| # | Item | Status | Evidence |
| --- | --- | --- | --- |
| 1 | The marketplace lives apart from DevDigest | done | own repository `fojor/dev-digest-ai-marketplace`; no DevDigest paths under `plugins/` (`grep -rniE "devdigest\|apps/(client\|server)" plugins` finds nothing) |
| 2 | Contribution, security, releases and cost baseline are documented | done | [README](../README.md) Contributing, Releases and rollbacks, Release channels; [SECURITY.md](../SECURITY.md); [COST-BASELINE.md](COST-BASELINE.md) |
| 3 | Four plugins with their own boundaries, owners and versions | done | README "Plugins" table (boundary, dependencies, owner); [CODEOWNERS](../.github/CODEOWNERS); `version` in each `plugin.json`, `CHANGELOG.md` per plugin |
| 4 | Dependencies resolve without errors | done | `claude plugin validate --strict` in CI; installing `sdd-engineering` installs the other three (`auto: true` in `~/.claude/plugins/installed_plugins.json`) |
| 5 | GitHub Pages shows the current catalog with dependencies and README | done | https://fojor.github.io/dev-digest-ai-marketplace/ is deployed by `pages.yml` from every `main` commit; plugin pages show versions, dependencies and the README |
| 6 | `architecture-reviewer` has no DevDigest-specific paths | done | `grep -rniE "devdigest\|dev-digest/" plugins/architecture-review` finds nothing |
| 7 | `sdd-engineering` uses namespaced dependencies | done | agent frontmatter preloads `engineering-paved-path:*` skills; `/run-plan` calls `architecture-review:architecture-reviewer`; eval `sdd-components-load` checks the namespaced names |
| 8 | Validation, behavior evals and negative evals are green | done | CI `validate` (validate, frontmatter, 315 unit tests) and `site`; eval gate: smoke 9/9 and agent 4/4 on the 1.1.0 branch, workflow 1/1 on PR #5; negative controls: `sdd-retro-explicit-only` 3/3 FAIL on the unfixed skill (PR #5), `research-verify-commands` 3/3 FAIL on research-tools 1.0.1 |
| 9 | `1.0.0` installs into another existing project | done | in the existing `dev-digest` project: `claude plugin marketplace add fojor/dev-digest-ai-marketplace#stable` registers `dev-digest-stable`; `claude plugin install research-tools@dev-digest-stable --scope local` installs **1.0.0** from `stable` (`ed66566`), no Verify rule, no version footer |
| 10 | Supporting files and scripts survive the plugin cache | done | `~/.claude/plugins/cache/dev-digest/sdd-engineering/1.0.0/scripts` matches the repository (`diff -rq`); its `check-bash.mjs` hook runs from the cache; hooks use `${CLAUDE_PLUGIN_ROOT}` |
| 11 | The cost experiment has a baseline, a quality gate and an honest result | done | [COST-BASELINE.md](COST-BASELINE.md): 21/21 before and after, change within noise, reverted, no saving claimed; [evals/baseline/summary.json](../evals/baseline/summary.json) feeds the eval gate's cost warning |
| 12 | Catalog update and plugin update are checked separately | **pending** 1.1.0 merge | in `dev-digest` with research-tools 1.0.1: `claude plugin marketplace update dev-digest` → the installed plugin stays 1.0.1; then `claude plugin update research-tools@dev-digest` → 1.1.0 |
| 13 | New 1.1.0 behavior is confirmed by an eval | done | research-tools 1.1.0: every repo finding ends with a **Verify:** command. Eval `research-verify-commands`: 3/3 PASS on 1.1.0, 3/3 FAIL on 1.0.1 (no Verify lines), and PASS again in the eval gate |
| 14 | The stable channel returns `1.0.0`, then the smoke eval passes | done | branch `stable` (pushed): catalog `dev-digest-stable`, `research-tools` restored from `research-tools--v1.0.0`; installs 1.0.0 (item 9); eval gate on it: smoke 9/9, agent 3/3. Limitation below |

## Cost of the close-out runs

| Run | Cost |
| --- | --- |
| `research-verify-commands` on 1.1.0, 3 runs | $0.56 |
| the same on 1.0.1 (negative control), 3 runs | $0.41 |
| eval gate, 1.1.0 branch, before PR #5 merged (smoke, agent, workflow) | $2.89 |
| eval gate, 1.1.0 branch, after PR #5 merged (smoke, agent) | $2.22 |
| eval gate, `stable` (smoke, agent) | $2.08 |
| **Total** | **≈ $8.16** (agent runs; LLM judge cost not included) |

The second 1.1.0 gate run was needed only because PR #5 merged while the first one ran: the verdict hash is relative
to the merge-base, so a moved base resets it even when no behavior file changed.

## Finding: dependencies do not follow the stable channel

Installing `sdd-engineering@dev-digest-stable` in a scratch repository auto-installed `research-tools@dev-digest-stable`
**1.0.1** (`a52e7bd`, the tag `research-tools--v1.0.1`), not the 1.0.0 on the `stable` branch. Dependency ranges
(`^1.0.0`) resolve against `<plugin>--v<version>` tags of the repository, and the highest matching tag wins, so once
`research-tools--v1.1.0` exists the dependency gets 1.1.0. The stable channel pins **directly installed** plugins
only. Options, not applied: make stable dependents use exact ranges (a stable-only manifest change), or document it
as a channel limitation (done in the README).
