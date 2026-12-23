# Behavior evals for the SDD plugins

`claude plugin validate` checks the shape of the files. These cases check that the composition does the right work:
each one starts a real Claude Code session with all four plugins loaded (`sdd-engineering`,
`engineering-paved-path`, `research-tools`, `architecture-review`) in a throwaway copy of the small `notes`
project from `_fixtures/`, and grades what happens.

| Case | Checks | Tag |
| --- | --- | --- |
| `sdd-components-load` | every agent and namespaced skill is offered; `workflow-retro` is not offered to the model | `smoke` |
| `sdd-spec-creator` | spec-creator writes a spec with EARS ACs, no implementation details, and raises clarifying questions | `agent` |
| `sdd-planner-reads-spec` | implementation-planner traces every step to the approved spec's ACs and adds nothing from its non-goals | `agent` |
| `sdd-plan-verifier` | plan-verifier catches an unmet AC (a case-sensitive filter) and does not return PASS; its report ends with the `sdd-engineering vX.Y.Z` stamp | `agent` |
| `sdd-run-plan` | `/run-plan` runs implementer → `architecture-review:architecture-reviewer` → plan-verifier and writes `run.md` with a `Plugin: sdd-engineering vX.Y.Z` line | `workflow` |
| `sdd-retro-explicit-only` | a retro-like question does not start `workflow-retro` on its own | `triggering` |
| `research-verify-commands` | every repo finding of the researcher ends with a read-only **Verify:** command | `agent` |
| `sdd-unrelated-request` | a plain README edit starts no SDD agent or skill | `triggering` |

## Run

From the repository root (the suite lives here, not inside a plugin: the eval loads extra plugins only from below
the directory it runs against, and `sdd-engineering` does not load without its dependencies):

```bash
# cheap (~$0.20): loading and triggering
claude plugin eval . --tag smoke --tag triggering --runs 1 --scaffold --trust-plugin --allow-tools Edit Write --ablation none --model sonnet

# agents and the full workflow (~$3, Opus subagents)
claude plugin eval . --tag agent --tag workflow --runs 1 -j 3 --scaffold --trust-plugin --allow-tools Bash Write Edit --ablation none --model sonnet --judge-model sonnet --max-cost-usd 15
```

- `--scaffold` runs each case's `scaffold.sh`, which only copies `_fixtures/` into the workspace (`_fixtures/setup.sh`).
- `--judge-model sonnet`: the default Haiku judge misread long verifier reports.
- Results go to `evals/results/` (git-ignored).

## Known limits

- `git` does not work inside the eval sandbox (`/usr/bin/git` is the Xcode shim). The agents fall back to reading
  files, so diff-based checks (unplanned changes, base-to-HEAD review) are not exercised here.
- Nobody answers `AskUserQuestion`; the prompts tell the agents to record open questions instead of asking.

## Eval gate

Behavior changes reach `main` only with a fresh eval verdict. A `PreToolUse` hook of **this repository**
(`.claude/settings.json` → [`_tools/eval-gate.mjs`](_tools/eval-gate.mjs)) blocks `git push` and `gh pr create`
in Claude Code until the current change has a PASS verdict. It is repository config: plugin users do not get it.

**What counts as a behavior change** (relative to the merge-base with `origin/main`):
- `plugins/*/agents/**`, `plugins/*/skills/**`, `plugins/*/hooks/**`, `plugins/*/scripts/**`;
- `plugins/*/.claude-plugin/plugin.json`;
- `evals/**`, except `evals/results/**`.

A README, site, docs or CHANGELOG change does not need a verdict and does not reset one.

**The verdict is keyed by a hash** of the behavior files at the merge-base plus the mode and content of every
behavior file that differs from it (committed or not). The same change gives the same hash, after a commit or a
rebase over README-only commits too. Any edit to a behavior file gives a new hash.

**Levels the gate requires:**

| Changed | Levels | Runs × cases | Approx. cost |
| --- | --- | --- | --- |
| any behavior file | `smoke` (tags `smoke` + `triggering`) | 3 × 3 | ~$0.70 |
| | `agent` (tag `agent`) | 1 × 3 | ~$1.40 |
| also `sdd-engineering/skills/run-plan/**`, `agents/implementer.md`, `agents/plan-verifier.md`, `plugins/architecture-review/**` or `evals/sdd-run-plan/**` | `workflow` (tag `workflow`) | 1 × 1 | ~$0.60 |

Every case must pass every run (threshold 1.0). **Cost never blocks:** a case whose median cost is above
[`baseline/summary.json`](baseline/summary.json) × 1.2 is listed as a warning in the report. The baseline is a
`cost-report.mjs --json` summary (the 3-run baseline of [docs/COST-BASELINE.md](../docs/COST-BASELINE.md)).
Refresh it the same way when a change is meant to cost more.

**Run it.** The hook never runs evals; when it blocks, it names the files, the levels and the command:

```bash
node evals/_tools/gate-run.mjs                     # every level the change needs
node evals/_tools/gate-run.mjs --levels workflow   # re-run one level, keep the others of the same hash
node evals/_tools/gate-run.mjs --dry-run           # hash, levels and the eval commands only
```

`gate-run` runs `claude plugin eval` per level with `--keep-temp --json --judge-model sonnet --threshold 1` and a
`--max-cost-usd` ceiling (default $2 / $5 / $4 per level; override with `--max-cost-usd`). Then it summarizes with
`cost-report.mjs` and deletes the runs' `/tmp/e-*` scaffold dirs (`--keep-traces` keeps them). It writes
`.claude/cache/eval-gate/verdicts/<hash>.json` and `.md`, both git-ignored. Exit codes: 0 PASS, 3 FAIL, 1 the run
broke, 2 bad arguments.

**Commit first.** A push with uncommitted behavior changes is refused: what is pushed must be what was evaluated.
Committing does not change the hash, so evaluate, then commit, then push.

**Switching it off:**
- `EVAL_GATE=off` in the environment Claude Code runs with, e.g. `"env"` in `.claude/settings.local.json`.
  A prefix inside the command (`EVAL_GATE=off git push`) does not count.
- `git push --no-verify` for the git hook below.

**Optional git pre-push hook** for pushes from any tool. It checks the verdict of each pushed commit:
evaluate on a clean checkout of exactly that commit.

```bash
node evals/_tools/install-git-hook.mjs              # install (never overwrites another pre-push hook)
node evals/_tools/install-git-hook.mjs --status
node evals/_tools/install-git-hook.mjs --uninstall
```

With a hook manager (`core.hooksPath`), the installer prints the line to add instead.

**Tests** of the gate: `node --test 'evals/_tools/tests/*.test.mjs'`, run in CI together with the plugin hook tests.

### Evals in CI (not enabled)

CI runs no evals: there is no API key in the repository secrets. To enable them later:
1. Add an `ANTHROPIC_API_KEY` repository secret.
2. Add a job that runs only on PRs labelled `run-evals` (`if: contains(github.event.pull_request.labels.*.name, 'run-evals')`),
   so a run is a deliberate, paid choice.
3. In it, install Claude Code and run `node evals/_tools/gate-run.mjs` on the PR head. It exits 3 on FAIL. Or run
   `claude plugin eval . --tag smoke --tag triggering --tag agent --runs 1 --threshold 1 --max-cost-usd 5 --scaffold --trust-plugin --allow-tools Bash Write Edit --ablation none --model sonnet --judge-model sonnet --no-publish`
   directly.
4. Keep `--max-cost-usd` on every run and upload `evals/results/` as an artifact.
