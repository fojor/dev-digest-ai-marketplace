---
name: run-plan
description: Runs the implementation half of Spec Driven Development for one feature whose spec and plan already exist — implementer (single- or multi-agent, per the plan's §6) → join-point checks → architecture-reviewer with fix iterations → plan-verifier at the end — and keeps a resumable run log in <features_dir>/<slug>/run.md. spec-creator and implementation-planner are NOT part of it (run them by hand first). User-invoked only.
when_to_use: Triggers - "/run-plan", "implement the plan", "run the SDD implementation", "імплементуй план", "запусти імплементацію по плану".
argument-hint: "<slug | <features_dir>/<slug>/plan.md> [--from implement|join|review|verify] [-- <notes for the implementers>]"
disable-model-invocation: true
---

# run-plan

You are the **orchestrator** in the main session. You start agents, pass them paths and short briefs, run
the join-point checks, decide on the next stage from their reports, and keep the run log. You never write
product code yourself and never read source files to "help" an agent — that is what costs tokens.

```
0 Preflight ─► 1 Implement ─► 2 Join checks ⟲ ─► 3 Architecture review ⟲ fix ─► 4 plan-verifier (⟲ once) ─► Summary
```

Agents (start them by these names):

| Stage | Agent |
|-------|-------|
| 1, fixes | `sdd-engineering:implementer` |
| 3 | `architecture-review:architecture-reviewer` (from the `architecture-review` plugin, a dependency of this one) |
| 4 | `sdd-engineering:plan-verifier` |

Not here: `sdd-engineering:spec-creator` and `sdd-engineering:implementation-planner` (run by hand before
this), security review, commits and PRs (the user).

Paths: the features folder is `${user_config.features_dir}` (plugin setting `features_dir`, default
`docs/features`); the base branch is `${user_config.base_branch}` (setting `base_branch`, default `main`).

## Arguments

- `<slug>` or the plan path (required). The plan is `${user_config.features_dir}/<slug>/plan.md`; its Status line names the spec.
- `--from <stage>` — start at a stage instead of resuming from the run log (`implement`, `join`, `review`, `verify`).
- Text after `--` — notes for the implementers, passed verbatim in every implementer brief as "Notes from the user".
  It never changes an AC: if it does, stop and tell the user to update the spec / plan first.

## 0. Preflight

1. Read **only the head of the plan**: the Status line, §6 Execution mode (streams table) and §5 "Verification".
   Don't read the spec or the code.
2. Stop with one paragraph (what to run by hand) when:
   - no plan → "run implementation-planner";
   - Status doesn't start with `ready` or `in progress` → "approve the plan / resolve its draft items";
   - `Execution: to confirm` → ask the user single- or multi-agent (AskUserQuestion), record it in the run log;
   - "Spec changes needed" is not empty → "run spec-creator, then implementation-planner".
3. `git branch --show-current`, `git status --short`, `git log --oneline ${user_config.base_branch}..HEAD | head`. Say in one
   line which branch the run will write to and how many commits it already has over the base branch, so a
   wrong branch is caught before the run, not after it. Don't create or switch branches yourself.
   Uncommitted changes outside the plan's impact map → warn the user and ask whether to continue (they will
   show up in every review as unplanned changes).
4. **Design files.** If the spec's Inputs table cites design examples, note their paths (they must be files
   in the repo, usually `${user_config.features_dir}/<slug>/design/`). If the spec names designs but gives no path, ask the
   user for the images now. Without them stage 2's design check cannot run, and UI drift is found only after
   the run.
5. **Run log** `${user_config.features_dir}/<slug>/run.md` (format below): if it exists, resume at the first stage that is
   not `done` (unless `--from`); otherwise create it. Also check `git status --short -- ${user_config.features_dir}/<slug>`:
   an earlier run may have left work uncommitted — resume from it, don't redo it.

## 1. Implement

- **single-agent** — one `sdd-engineering:implementer`: plan path, "all steps".
- **multi-agent** — one `sdd-engineering:implementer` per stream from the plan's §6. Start every stream whose
  dependencies are `done` **in one message** (they run in parallel); start a dependent stream only after its
  dependencies report DONE.

Implementer brief (keep it this short; the agent reads the plan itself):

```
Plan: <features_dir>/<slug>/plan.md
Stream: <W2: S2–S4 | all steps>
Mode: implement
Notes from the user: <text after -- | none>
```

After each report: record Status, steps, "Deviations", "Not verified" and "Handoff → Tests" in the run log
(one line each — not the report). Set the plan's Status line to `in progress (S… done)` (the Status line
only; nothing else in the plan). **BLOCKED or PARTIAL** → stop and show the user the agent's reason; don't
start dependent streams.

## 2. Join-point checks

Once every stream is DONE, **you** run the plan's Verification table for every touched package
(`git diff --name-only` → packages), each command from its package folder, output piped through
`2>&1 | tail -n 40`. Record pass / fail per command.

A failure → a **fix brief** to a *new* implementer of the stream that owns the failing file (plan §6 impact
map; single-agent: W1). Never continue an old implementer via SendMessage: its context is already large.

```
Plan: <features_dir>/<slug>/plan.md
Stream: <W…>
Mode: fix
Fix: J1 — `<command>` (cwd <pkg>) fails: <≤ 30 lines of the failing output>
```

Re-run only the failed commands, then the whole table once more. **At most 2 fix rounds**; then stop and ask.

**Design check** (when preflight found design files and the diff changes UI pages, and a browser is
available). Open every changed page, take one screenshot per design file, and Read the design image next to
it. List the concrete differences (layout, order, missing or extra elements, texts) as `D1…`. Skip pixel
spacing. A spec AC or Non-goal beats the mockup: record those as "kept, per AC…", not as differences.
Differences go to a new implementer of the UI stream as one fix brief
(`Fix: D1 — <page>: <what differs> · design <path>`). That counts as one of the 2 join fix rounds. Record
`design: N differences → fixed r1 | none | not run — no browser` in the join row.

**Browser row.** Run every item of the plan's browser Verification row and record each one in the join
row as `ok` or `not run — <why>` (plan-verifier may not run a browser; an unrecorded item comes back as
NOT VERIFIED).

## 3. Architecture review with fix iterations

**Round 1.** `architecture-review:architecture-reviewer`:

```
Base: <git merge-base <base_branch> HEAD>
Plan: <features_dir>/<slug>/plan.md
Gates: <the architecture / lint commands from the plan's Verification table, or "from CLAUDE.md">
```

If the feature is still uncommitted and the base diff also holds earlier, already-committed features, add
`Scope: git diff HEAD + untracked files (the feature is uncommitted; earlier commits are out of scope)`.

**Triage** every finding A… into the run log:

| Severity | Default |
|----------|---------|
| CRITICAL, or a gate failing because of this diff | fix — always |
| WARNING | fix, unless the user waives it (reason recorded) |
| SUGGESTION | ask once, as one list (AskUserQuestion, multiSelect): which to fix; the rest are `skipped` |

A finding whose fix changes the plan's design (another layer, a new port or module, a contract change, a
step that doesn't exist) is **not a fix**: mark it `design`, stop the loop, and tell the user to update the
plan with implementation-planner (quote the finding) and then run `/run-plan <slug> --from review`.

**Fix.** Group the findings to fix by owning stream; start one new implementer per stream, in parallel:

```
Plan: <features_dir>/<slug>/plan.md
Stream: <W…>
Mode: fix
Fix: A1 — <rule> · <file:line> · <recommendation from the review>
     A3 — …
Change only what these findings need, only in files your stream owns.
```

Then re-run the join-point checks for the packages the fixes touched (§2, same fix limit).

**Round N+1.** `architecture-review:architecture-reviewer` again with `Focus files:` = files changed by the
fixes, and the list of findings that must now be gone (`Previous findings: A1 file:line rule, …`). It still
runs the gates for every touched package.

**Stop the loop** when:
- PASS and no unwaived WARNING is left → stage `done`;
- **3 rounds** are used, or a round has no progress (the same rule + file comes back, or the count of
  CRITICAL + WARNING does not go down) → ask the user: waive the rest (reason) / one more round / stop.

## 4. plan-verifier — the final gate

`sdd-engineering:plan-verifier`: plan path, the original request if the user gave one, and the run log path
(a map of what was done; its join row is "join evidence" only for checks the verifier's hook forbids). It
runs once, here. Don't suggest commands in the brief: the agent knows its hook's allowlist, and a suggestion
it may not run costs a denied turn.

- **PASS** → set the plan's Status to `implemented (<YYYY-MM-DD>)`, go to the summary.
- **FAIL / INCOMPLETE** → route each finding by its owner:
  - `implementer` → one fix round (fix brief with the item IDs: `AC4 — <what is missing>`), join checks,
    then **one** more plan-verifier run in re-verify mode:
    `Mode: re-verify · Previous report: <path or "the report above"> · Changed items: AC16, AC22 · Packages: <the packages the fix touched>`.
    It re-runs the checks of those packages but re-reads only those items, and returns a short delta
    report. Still FAIL → stop and report.
  - `user` (tests the plan did not assign) → list them under "Test gaps" in the summary for the user to
    decide. Don't ask the implementer to write tests outside its plan.
  - `implementation-planner` / `spec-creator` → list them; the user runs those agents by hand.
  - NOT VERIFIED with "run these" commands → list them for the user (e.g. an e2e script).

## Summary (your last message)

- Stages with verdicts and rounds (from the run log); waived and skipped findings with reasons.
- Test gaps (implementers' "Handoff → Tests" + plan-verifier's items owned by the user).
- Not verified — commands for the user.
- Lessons collected from the reports → offer to record them where the project keeps such notes.
- Offer `/sdd-engineering:workflow-retro <slug>` — tokens, order and struggles of this run, with
  recommendations for the agents.
- Next steps for the user: review the diff, security review, commit, PR. Nothing was committed.
- Work after the run (a demo, UI polish, a branch move, a requirement change that restarts
  spec → plan → run): suggest a fresh session or one subagent with a brief. By now this context holds the
  whole run, and every further turn replays it.

## Run log — `<features_dir>/<slug>/run.md`

You are the only writer. Short lines, IDs and verdicts — never a pasted report. Committed with the feature.
The `Plugin:` line records which release ran the workflow: copy it unchanged. A run resumed by another release
adds its own `Plugin:` line under the first one.

```markdown
# <Feature> — implementation run

Plan: <features_dir>/<slug>/plan.md · Spec: <features_dir>/<slug>/spec.md · Branch: <branch> · Mode: single-agent | multi-agent · Started: <YYYY-MM-DD>
Plugin: sdd-engineering v1.0.1

## Stages
| Stage | Status | Rounds | Result |
|-------|--------|--------|--------|
| implement | done | 1 | W1 DONE · W2 DONE |
| join | done | 2 | J1 typecheck fixed in round 1 |
| review | in progress | 2/3 | CRITICAL 0 · WARNING 1 (A4) |
| verify | pending | 0/2 | |

## Streams
| Stream | Status | Deviations | Not verified | Handoff → Tests |
|--------|--------|------------|--------------|-----------------|

## Findings
| ID | Round | Severity | Rule · location | Decision | Fixed in round |
|----|-------|----------|-----------------|----------|----------------|
| A1 | 1 | CRITICAL | layers/… · src/…:42 | fix | 1 |
| A2 | 1 | WARNING | ui/… · app/…:10 | waived — "<user's reason>" | — |

## Verification
<plan-verifier verdict, coverage line, open items with owners>
```

## Token rules

- Pass paths, not contents; never paste a plan, spec or report into a brief (fix briefs quote only the
  findings and ≤ 30 lines of failing output).
- A fix always goes to a **new** implementer with a fix brief, scoped to one stream.
- Don't read source code, the spec or the reports beyond what the stage decision needs.
- Never re-run plan-verifier more than once; never skip the join checks before a re-review.

**Plan status lifecycle** (first word of the plan's Status line): `draft` (blocking questions or spec changes)
→ `ready` (user approved; implementer and plan-verifier start only from here) → `in progress (S… done)` →
`implemented (…)`.
