# sdd-engineering

Spec Driven Development (SDD) for Claude Code: a fixed chain of agents that takes a feature from a request to verified
code. **spec-creator** writes *what* to build, **implementation-planner** decides *how*, **implementer** writes the
code, **architecture-reviewer** and **plan-verifier** check it, and every step traces back to numbered acceptance
criteria. `/run-plan` runs the implementation half for you; `/workflow-retro` tells you afterwards what the run cost
and how to make the next one cheaper.

Use it for features that touch several files or packages, where a wrong assumption is expensive. For a one-line fix
it is overkill.

## Install

```bash
claude plugin marketplace add fojor/dev-digest-ai-marketplace
claude plugin install sdd-engineering@dev-digest
```

The dependencies come with it:

| Plugin | Range | What sdd-engineering uses from it |
|--------|-------|-----------------------------------|
| `engineering-paved-path` | `^1.0.0` | the engineering skills the planner and the implementer apply (architecture, React, Next.js, Fastify, Drizzle, Postgres, testing, TypeScript, Zod, security, Mermaid) |
| `research-tools` | `^1.0.0` | the `researcher` agent, for facts any step needs (docs, versions, how something works) |
| `architecture-review` | `^1.0.0` | the `architecture-reviewer` agent that `/run-plan` calls after the implementation |

## How it works

```mermaid
flowchart TD
  T[Request] --> SC[spec-creator] --> S["spec.md · approved"]
  S --> IP[implementation-planner] --> P["plan.md · ready"]
  IP -. spec gaps .-> SC
  P --> RP["/run-plan slug"]
  RP --> IM["implementer × N streams"] --> J[join-point checks]
  J --> AR[architecture-reviewer] -->|"CRITICAL · ≤ 3 rounds"| IM
  AR --> PV[plan-verifier] --> V{PASS?}
  V -->|NOT MET · 1 fix round| IM
  V -->|PASS| U["security review · commit · PR — you"]
  U --> WR["/workflow-retro slug"]
  R[researcher] -. on demand .-> SC
  R -. on demand .-> IP
```

1. **Spec.** Ask for `spec-creator` with your feature request. It reads the code and docs, asks you about every
   gap and corner case (in up to three rounds of questions), draws the workflow and writes
   `<features_dir>/<slug>/spec.md`: user stories `US…`, acceptance criteria `AC…` in EARS, edge cases `E…`,
   non-functional requirements `NFR…`, untrusted inputs `UT…`, open questions `OQ…`. It never describes an API
   or a file. You approve it; Status becomes `approved`.
2. **Plan.** Ask for `implementation-planner` with the slug. It checks every AC can be built (gaps go back to
   spec-creator — it never asks you about requirements), proposes better ways to build it, asks whether to run
   with one implementer or several in parallel, and writes `<features_dir>/<slug>/plan.md`: design, constraints
   `C…`, steps `S…` that each cite the ACs they implement, the exact verification commands, work streams `W…`.
   You approve it; Status becomes `ready`.
3. **Run.** `/sdd-engineering:run-plan <slug>` starts the implementer(s), runs the plan's checks at the join point,
   has `architecture-reviewer` review the diff with up to three fix rounds, then `plan-verifier` checks every
   AC, constraint and step with evidence. It keeps a resumable log in `<features_dir>/<slug>/run.md`; run it again
   after an interruption and it continues where it stopped.
4. **Ship.** Review the diff, run your security review, commit and open the PR yourself — nothing in this plugin
   commits or pushes.
5. **Learn.** `/sdd-engineering:workflow-retro <slug>` measures tokens per agent, first-pass rate, fix share, hook
   denials and escapes (what CI or reviewers found later), writes `<features_dir>/<slug>/retro.md`, appends a
   trend row to `<features_dir>/retros.md` and turns findings into ready-to-apply changes.

Agents never call each other: the main session passes paths and short briefs between them, so each agent starts
with a clean context and you can stop, inspect or redo any step.

## Agents

| Agent | Role | Writes | Model | Input | Output |
|-------|------|--------|-------|-------|--------|
| `sdd-engineering:spec-creator` | Requirements: WHAT, in EARS, with diagrams; asks you about every gap; applies a plan's "Spec changes needed" | `<features_dir>/<slug>/spec.md` only (hook) | opus, effort high | a feature request (+ slug, design files) | `spec.md` + Spec Report |
| `sdd-engineering:implementation-planner` | Plannability check, recommendations, execution mode, steps traced to ACs | `<features_dir>/<slug>/plan.md` only (hook) | opus, effort high | the spec path (or, for tooling, the request) | `plan.md` + a short summary |
| `sdd-engineering:implementer` | Executes a `ready` plan — all steps or one stream; fix mode for join, review and verifier findings | code and the plan's tests | sonnet | the plan path (+ stream) | uncommitted changes + Implementation Report |
| `sdd-engineering:plan-verifier` | Checks every AC, C and S with evidence and re-run checks; looks for unplanned changes | nothing (read-only, hook) | opus, effort high | the plan path (+ request, run log) | Plan Verification Report: matrix, PASS / FAIL / INCOMPLETE |
| `architecture-review:architecture-reviewer` | Layering review of the diff after the tool gates | nothing | sonnet | base ref, plan path | Architecture Review: findings `A…` |
| `research-tools:researcher` | One concrete question, answered with evidence | nothing | sonnet | a question | Research report |

## Skills

| Skill | How to call it | What it does |
|-------|----------------|--------------|
| `run-plan` | `/sdd-engineering:run-plan <slug> [--from implement\|join\|review\|verify] [-- notes]` | Orchestrates implement → join checks → architecture review → verification; run log in `run.md` |
| `workflow-retro` | `/sdd-engineering:workflow-retro [<slug>]`, or "how did the agents' run go?" | Retro of a finished run with metrics, escapes and proposals; `retro.md` + trend row |
| `spec-writing` | preloaded by spec-creator; also "review this spec" | The WHAT/HOW boundary, EARS, analysis lenses, quality checklist, UX and accessibility questions |

## Artifacts

All of them live in one folder per feature, `<features_dir>/<slug>/`, where `<slug>` is the feature name in
kebab-case (`export-csv`), not the branch:

| File | Written by | Holds |
|------|------------|-------|
| `spec.md` | spec-creator (and you) | `Spec ID`, Status draft / approved / implemented, the requirements with IDs |
| `design/*` | you | mockups and screenshots the spec cites (agents cannot see images pasted into the chat) |
| `plan.md` | implementation-planner | Status draft / ready / in progress / implemented, design, steps, verification, streams |
| `run.md` | `/run-plan` | stages, rounds, findings and their decisions, the verdict |
| `retro.md` | `/workflow-retro` | metrics, timeline, per-agent notes, escapes, proposals |
| `../retros.md` | `/workflow-retro` | one row per run: the trend across features |

## Settings and what your project needs

| Setting | Default | Used for |
|---------|---------|----------|
| `features_dir` | `docs/features` | where specs, plans and run logs live (agents, hooks and scripts read it) |
| `base_branch` | `main` | the base of the diff that reviewers and the verifier look at |

Both have defaults; change them in the plugin's settings (Claude Code may ask for them when the plugin is enabled).

The agents take everything project-specific from your repository, so keep these up to date:

- **`CLAUDE.md`** (root and per package): how to typecheck, lint and test each package, boundaries, "do not touch"
  lists, generated folders. The planner copies the commands into the plan's Verification table; the implementer and
  the verifier run exactly those.
- **Architecture notes**, if your project deviates from the `onion-architecture` / `frontend-ui-architecture`
  defaults: the project's own rules win.

## Guardrails

Plugin agents cannot carry their own hooks, so the plugin's `hooks/hooks.json` enforces the scopes for its agents
(each script reads `agent_type` and leaves the main session and other agents alone):

| Agent | Write / Edit | Bash | Browser |
|-------|--------------|------|---------|
| spec-creator | `<features_dir>/<kebab-slug>/spec.md` only; never a legacy spec without `Spec ID:`; never removing that line | read-only programs | localhost only, look but don't click or type |
| implementation-planner | `<features_dir>/<kebab-slug>/plan.md` only | read-only programs | — |
| plan-verifier | — (no write tools) | read-only + `cd` + the project's checks (typecheck / lint / test scripts, eslint, tsc --noEmit, vitest run, jest, node --test, go, cargo, pytest, ruff, mypy, curl GET to localhost) — never `--fix`, `-u`, `--watch`, `--coverage`, `--output` | — |
| implementer | code — limited by its prompt, not a hook (no commits, no pushes, no Bash file writes) | build, lint, tests | — |

Hook tables and frontmatter checks:

```bash
node --test 'plugins/sdd-engineering/tests/*.test.mjs'
```

## Limits

- Nothing is committed or pushed; security review and the PR stay with you.
- Agents ask questions only through AskUserQuestion; without it, spec-creator leaves the spec as `draft` with open
  questions, and the planner records `Execution: to confirm`.
- The design check in `/run-plan` and spec-creator's look at the live app need the Claude desktop app's built-in
  browser; without it the agents ask you for screenshots.
- `/workflow-retro` can't change the plugin's own files (the plugin cache is replaced on update): proposals on them
  come out as patches to send to this marketplace.
- One spec per feature; more than ~25 ACs → spec-creator proposes splitting it.

## Versions

See [CHANGELOG.md](CHANGELOG.md). Each release lists the dependency ranges it needs in its **Requires** line.
