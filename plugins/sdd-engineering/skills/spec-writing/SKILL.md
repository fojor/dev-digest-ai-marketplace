---
name: spec-writing
description: How to write a feature requirements spec for Spec Driven Development (<features_dir>/<slug>/spec.md) — the WHAT/HOW boundary between spec and plan, EARS acceptance criteria, requirement quality (ISO/IEC/IEEE 29148), the analysis lenses that find gaps and corner cases, workflow diagrams inside a spec, UX heuristics and accessibility requirements, and the self-check before writing. Preloaded by the spec-creator agent; also use when reviewing or editing a spec by hand. Triggers - "write a spec", "requirements", "acceptance criteria", "EARS", "edge cases", "user stories", "SDD spec", "напиши специфікацію", "вимоги", "критерії приймання".
---

# Spec writing

A spec says **what** a feature must do, for whom, and how anyone can check it. The **how** — routes,
payloads, contracts, events, files, layers, tables, libraries, steps — belongs to implementation-planner
(`${user_config.features_dir}/<slug>/plan.md`). Every acceptance criterion (AC) will be checked by plan-verifier against
the code, so an AC that two people read differently is a defect of the spec.

References (read when the step needs them, not up front):
- [references/ears.md](references/ears.md) — EARS patterns, combined forms, good / bad rewrites, examples
- [references/quality.md](references/quality.md) — ISO/IEC/IEEE 29148 characteristics and the pre-write self-check
- [references/ux-a11y.md](references/ux-a11y.md) — Nielsen's 10 heuristics and WCAG 2.2 AA turned into spec questions

## 1. The WHAT / HOW boundary

| In the spec (WHAT) | In the plan (HOW) — never in the spec |
|--------------------|----------------------------------------|
| Who the user is, the problem, goals, non-goals | Files, modules, classes, functions, layers |
| User stories, ACs, edge cases, NFRs with numbers | API routes, request / response payloads, schemas, event names |
| Workflow diagrams: what the user and the system do, in business terms | Sequence of calls between services, DB tables, migrations, queues |
| Names the user sees: a screen, a card, a button label, a message text, a config option, a CLI command or tool the user calls | Library choices, caching strategy, algorithms, step order, effort |
| Which parts of the product take part and what each must show or keep when another fails | How they talk to each other (protocol, endpoint, schema) |
| Which inputs are untrusted and what must happen to them | Which sanitiser or validator does it |

Test: if a requirement would still be true after the implementation is rewritten from scratch, it belongs
in the spec. If it names something only a developer sees, it belongs in the plan — write the observable
effect instead, or an Open question "for implementation-planner".

## 2. Analysis lenses — finding gaps and corner cases

Go through every lens that applies. Each finding is a **gap** (the request is silent), a **conflict** (with
existing behaviour, another spec, a rule in the project's `CLAUDE.md` or docs), a **corner case** or a **UX
improvement**. Cite evidence: `file:line`, a design file, a URL of the running app, a doc section.

- **States** of every screen and result: empty, loading, partial / degraded, error, stale, huge (100+ items,
  long text, long names), first use vs. returning use, every supported theme.
- **A dependency fails**: an external API down or rate-limited, an LLM provider error / timeout / malformed
  output, data not ready yet, database down, a background job cancelled or crashed mid-way.
- **Concurrency and repetition**: double submit, a re-run while a run is in progress, two tabs, retries,
  what happens to data produced by an earlier version of the feature.
- **Participants**: which part of the product (UI, server, background job, CLI, integration) produces
  each piece of data the user sees and which one shows it; what the user sees when one of them fails or
  returns less. Business terms only — the wiring is the planner's.
- **Inputs and trust**: every input's origin; which come from outside the product's control (user text,
  uploaded files, third-party API fields, repository content, LLM output) and what must happen when they are
  hostile — prompt injection, HTML / Markdown injection, huge payloads, secrets in content, path traversal in
  file names. Use the `engineering-paved-path:security` skill's checklists for the threat list.
- **Limits and cost**: sizes, counts, timeouts, tokens / money per run; what the user sees at the cap.
- **UX and accessibility**: [references/ux-a11y.md](references/ux-a11y.md).
- **Security and privacy**: secrets never in the DB, logs or UI; who may trigger what.
- **Measurability**: every vague word in the request (fast, simple, robust, many, large) becomes a number
  or a question.

Don't pad: skip a lens with nothing to say, and propose — don't silently add — requirements the user did
not ask for.

## 3. EARS in one table

One requirement = one sentence = one `shall` = one observable result. Details and examples:
[references/ears.md](references/ears.md).

| Pattern | Template |
|---------|----------|
| Ubiquitous | The `<system>` shall `<response>`. |
| Event-driven | WHEN `<trigger>`, the `<system>` shall `<response>`. |
| State-driven | WHILE `<state>`, the `<system>` shall `<response>`. |
| Unwanted behaviour | IF `<unwanted condition>`, THEN the `<system>` shall `<response>`. |
| Optional feature | WHERE `<feature / option is enabled>`, the `<system>` shall `<response>`. |

Combinations keep this order: `WHERE … WHILE … WHEN … , the … shall …` (or `IF … THEN` for unwanted).

## 4. Diagrams in a spec

The spec-writer draws them; the user may give only a design example or nothing at all.
Syntax and diagram types — the `engineering-paved-path:mermaid-diagram` skill.

- **What to draw**: the user's workflow (`flowchart`), the states an item goes through (`stateDiagram-v2`),
  who takes part in a scenario and what passes between them in business terms (`sequenceDiagram` with
  participants such as *User*, *Web UI*, *Background job*, *External service*, *LLM provider*).
- **What never to draw**: routes, payloads, schemas, tables, queues, class or module structure — those are
  the plan's.
- **Diagrams illustrate ACs; they never add requirements.** Every decision branch, state and arrow must
  map to a US, AC or edge case; label branches with those IDs where it helps. A step that has no AC is a
  gap: write the AC or an Open question, don't leave it only in the picture.
- At most ~15 nodes per diagram; split larger flows. Quote labels with special characters. No beta
  diagram types (GitHub must render them).
- One line under each diagram: what it shows and which IDs it covers.

## 5. Before writing — self-check

- **Design examples are files.** Every design, mockup or screenshot the spec relies on is a file in the repo,
  normally `${user_config.features_dir}/<slug>/design/<name>.png`, and the Inputs and provenance table cites that path,
  never only a name like "the dashboard mockup". An image pasted into the chat lives only in that
  session: the planner, the implementers and the verifiers never see it. If the user only pasted images,
  ask them to save the files there before the spec is approved. A spec that cites a design by name only
  stays `draft`. A path outside the repo (a session's temp `images/` folder, `/private/tmp/…`) counts as
  "by name only": it is gone in the next session.

Run the checklist in [references/quality.md](references/quality.md) §2 on the whole draft. Fix every
failure before Write; never hand over a spec with a known failure without listing it in Open questions.
