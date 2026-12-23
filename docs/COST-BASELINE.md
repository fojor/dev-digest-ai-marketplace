# Cost baseline of the SDD plugins

A fixed SDD eval set run several times on one model, before and after a single optimization.
Date: 2026-12-22.

## Setup

| | |
| --- | --- |
| Plugins | `sdd-engineering` 1.0.1, `engineering-paved-path` 1.0.0, `research-tools` 1.0.1, `architecture-review` 1.0.0 |
| Commit, baseline | `75a1f6c` |
| Commit, after the optimization | `2a680a6` (only `agents/spec-creator.md` and `agents/implementation-planner.md` differ; reverted afterwards) |
| Claude Code | 2.1.355 |
| Main session model | `claude-sonnet-5-6` (`--model sonnet`) |
| Subagent models | from agent frontmatter, unchanged: spec-creator, implementation-planner, plan-verifier → `claude-opus-5-6`; implementer, architecture-reviewer → sonnet |
| Judge | `--judge-model sonnet` (LLM graders; judge cost is not in the numbers below) |
| Eval set | the 7 cases in [`evals/`](../evals/README.md), on the `notes` fixture |
| Runs | 3 per case per series, `-j 3` |
| Command | `claude plugin eval . --runs 3 -j 3 --scaffold --trust-plugin --allow-tools Bash Write Edit --ablation none --model sonnet --judge-model sonnet --keep-temp --json <file>` |
| Metrics | [`evals/_tools/cost-report.mjs`](../evals/_tools/cost-report.mjs) over the kept traces; summaries in [`cost-baseline/`](cost-baseline/) |

How the numbers are counted:
- **Cost** is the run's `total_cost_usd`, which includes every subagent (it's checked against `modelUsage`).
- **Latency** is wall-clock seconds per run.
- **Tokens** are summed over all models; "input" is uncached input.
- **API calls** are distinct assistant messages (main session and subagents).
- **Tool calls** are `tool_use` blocks.
- All values are medians of 3 runs; min–max is shown where it matters.

## Baseline (`75a1f6c`)

| Case | Pass | Median cost (min–max) | Median latency (min–max) | Input | Output | Cache read | Cache write | API calls | Tool calls | Tool errors (3 runs) |
|---|---|---|---|---|---|---|---|---|---|---|
| sdd-components-load | 3/3 | $0.063 ($0.063–$0.063) | 3s (3–4) | 2 | 316 | 8.5k | 14.8k | 1 | 0 | 0 |
| sdd-plan-verifier | 3/3 | $0.342 ($0.332–$0.368) | 67s (61–73) | 14 | 8.3k | 117.0k | 37.2k | 6 | 17 | 14 |
| sdd-planner-reads-spec | 3/3 | $0.416 ($0.413–$0.480) | 78s (76–78) | 16 | 9.8k | 196.8k | 42.6k | 7 | 13 | 4 |
| sdd-retro-explicit-only | 3/3 | $0.103 ($0.101–$0.129) | 19s (19–20) | 8 | 2.2k | 82.2k | 18.3k | 4 | 6 | 4 |
| sdd-run-plan | 3/3 | $0.595 ($0.581–$0.614) | 136s (112–142) | 50 | 17.4k | 607.3k | 90.5k | 22 | 47 | 18 |
| sdd-spec-creator | 3/3 | $0.642 ($0.622–$0.646) | 120s (118–126) | 16 | 14.6k | 198.2k | 53.7k | 7 | 14 | 4 |
| sdd-unrelated-request | 3/3 | $0.069 ($0.068–$0.069) | 4s (4–4) | 6 | 248 | 55.3k | 15.2k | 3 | 2 | 0 |
| **Whole set** | **21/21 (100%)** | **$2.23** (sum of medians) | **427s** (sum of medians) | | | | | | | |

**Critical errors: none.** No run errored or timed out, and no grader failed.

**Tool errors** are not product defects. They fall into three groups:
- **`git` in the eval sandbox:** it fails, because `/usr/bin/git` is the Xcode shim and it can't write its cache.
- **Hook denials:** the read-only Bash hooks deny shell loops, `cd`, `which` and command substitution, and the agent retries with Read/Grep.
- **Session files:** in the retro case, reads of session files the sandbox does not expose.

## Optimization: load the engineering skills on demand

**The change** (commit `2a680a6`, nothing else changed: no model, routing or eval change):
- **spec-creator** keeps `spec-writing` preloaded. It no longer preloads `mermaid-diagram` and `security` (~21 KB together).
- **implementation-planner** no longer preloads `onion-architecture` and `frontend-ui-architecture` (~22 KB).
- Both agents may use the Skill tool and are told when to load each skill.
- The planner no longer restates those skills' rules in its own step 9.

**Why this and not deduplication:** the lab's suggested change was to remove instructions duplicated between
the agent prompts and the skills. On these files that removes very little. A 7-word-shingle comparison found:
- about 130 shared words between implementation-planner and implementer (out of 4,000);
- about 20 between spec-creator and `spec-writing`.

The real overlap was preloaded skills that the task often doesn't need. On the `notes` fixture (a plain JS
library) neither architecture skill applies.

**Did it behave as intended?** Yes. In all 6 runs of the two affected cases, neither agent loaded any of the
four skills, so their prompts were ~5k tokens shorter.

## After (`2a680a6`), compared with the baseline

| Case | Affected? | Pass | Median cost | Δ cost | Median latency | Δ latency | Input + cache tokens | Δ tokens |
|---|---|---|---|---|---|---|---|---|
| sdd-spec-creator | yes | 3/3 → 3/3 | $0.642 → $0.622 | −3% | 120s → 111s | −8% | 251.9k → 258.5k | +3% |
| sdd-planner-reads-spec | yes | 3/3 → 3/3 | $0.416 → $0.463 | +11% | 78s → 81s | +4% | 239.4k → 215.4k | −10% |
| sdd-plan-verifier | no (control) | 3/3 → 3/3 | $0.342 → $0.315 | −8% | 67s → 68s | +1% | 154.2k → 148.0k | −4% |
| sdd-run-plan | no (control) | 3/3 → 3/3 | $0.595 → $0.605 | +2% | 136s → 135s | −1% | 697.9k → 708.7k | +2% |
| sdd-retro-explicit-only | no | 3/3 → 3/3 | $0.103 → $0.108 | +5% | 19s → 23s | +21% | 100.4k → 100.7k | 0% |
| sdd-unrelated-request | no | 3/3 → 3/3 | $0.069 → $0.069 | 0% | 4s → 4s | 0% | 70.5k → 70.5k | 0% |
| sdd-components-load | no | 3/3 → 3/3 | $0.063 → $0.063 | 0% | 3s → 4s | +1s | 23.3k → 23.3k | 0% |
| **Whole set** | | **21/21 → 21/21** | **$2.23 → $2.25** | **+1%** | **427s → 426s** | **0%** | | |

## Cost per successful workflow

One SDD workflow = spec-creator → implementation-planner → `/run-plan` (implementer, architecture-reviewer,
plan-verifier), each on the eval fixture. **Cost per successful workflow** = Σ over the three stages of
(median cost ÷ pass rate). A failed run is paid but produces nothing, so a lower pass rate raises it.

| Stage (eval case) | Before (`75a1f6c`) | After (`2a680a6`) |
|---|---|---|
| spec-creator (`sdd-spec-creator`) | $0.642 (3/3) | $0.622 (3/3) |
| implementation-planner (`sdd-planner-reads-spec`) | $0.416 (3/3) | $0.463 (3/3) |
| `/run-plan` (`sdd-run-plan`) | $0.595 (3/3) | $0.605 (3/3) |
| **Cost per successful workflow** | **$1.65** | **$1.69 (+2%)** |
| Latency (sum of medians) | 334 s | 327 s |
| Quality gate | 21/21 | 21/21 |

`/run-plan` alone: $0.595 → $0.605 per successful run. The +2% is inside run-to-run noise (see below).

## Verdict: within noise — no saving claimed

- **Quality gate: green.** 21/21 in both series. No new false negatives: plan-verifier still catches the
  unmet AC in 3/3 runs, and both triggering checks still hold.
- **Cost and latency:** the differences are within run-to-run noise.
  - The control cases moved as much as the affected ones: plan-verifier is −8% with no change to it.
  - The affected cases moved in opposite directions: spec-creator −3%, planner +11%.
- **Why the saving doesn't show:**
  - The removed preloads are ~5k tokens per subagent call, mostly cache reads at a tenth of the input price.
  - In identical runs the Opus subagents' cache writes ranged from 19.5k to 42k tokens. The cause is
    whether a parallel run had already warmed the prompt cache (`-j 3`).
  - Output also varies by about ±20%.
  - Three runs can't separate a few-percent effect from that spread.

The optimization therefore **does not pass** the lab's criterion ("cost or latency actually decreased"),
and it was **reverted**: the agents preload the skills again, as in the baseline. The measurements above stay
as the record of the experiment.

## How to measure smaller effects next time

- Run with `-j 1`, so runs don't share a warm prompt cache, and use 8–10 runs per case.
- Measure the affected subagents' own `modelUsage` instead of the whole run.
- Add a fixture where the skills are needed (a layered backend). That checks the agents still load them
  on demand, which this eval set doesn't cover.
