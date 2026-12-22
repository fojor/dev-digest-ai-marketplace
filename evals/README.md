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
| `sdd-plan-verifier` | plan-verifier catches an unmet AC (a case-sensitive filter) and does not return PASS | `agent` |
| `sdd-run-plan` | `/run-plan` runs implementer → `architecture-review:architecture-reviewer` → plan-verifier and writes `run.md` | `workflow` |
| `sdd-retro-explicit-only` | a retro-like question does not start `workflow-retro` on its own | `triggering` |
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
