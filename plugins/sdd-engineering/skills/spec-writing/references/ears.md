# EARS — patterns, rules, examples

EARS (Easy Approach to Requirements Syntax): Mavin, Wilkinson, Harwood, Novak (Rolls-Royce), IEEE RE'09.
It separates the **condition** from the **system response**, so each requirement has one trigger and one
checkable result.

## 1. Patterns

| Pattern | Keyword | Use when | Template |
|---------|---------|----------|----------|
| Ubiquitous | — | always true, no condition | The `<system>` shall `<response>`. |
| Event-driven | WHEN | a discrete event triggers the response | WHEN `<trigger>`, the `<system>` shall `<response>`. |
| State-driven | WHILE | the response holds for as long as a state lasts | WHILE `<state>`, the `<system>` shall `<response>`. |
| Unwanted behaviour | IF … THEN | errors, failures, hostile input, anything that should not happen | IF `<unwanted condition>`, THEN the `<system>` shall `<response>`. |
| Optional feature | WHERE | only when a feature / option / config is present | WHERE `<feature is enabled>`, the `<system>` shall `<response>`. |

Complex requirements combine keywords in this order: `WHERE` → `WHILE` → `WHEN` / `IF … THEN`.
Example: *WHERE auto-review is enabled for the repo, WHILE a review run is in progress, WHEN a new commit
is pushed to the PR, the review run shall be cancelled and a new run queued.* — still one response; if you
need "and" to join two different observable results, split it into two ACs.

## 2. Rules

- `<system>` is something a user or a test can observe: *the PR page Overview tab*, *the Impact
  card*, *the review run*, *the `get_impact` CLI command*, *the Runs list*. Not a class, file or route.
- `<response>` is observable: a value, a text, an element present / absent, a state, a count, a limit with
  a number, a time with a unit.
- Keywords in capitals; `shall` marks a requirement (no `should`, `will`, `must`, `may` in ACs).
- One `shall` per sentence. No `and/or`, `etc.`, `if possible`, `as appropriate`, `properly`, `fast`,
  `user-friendly`, `robust`, `seamless`, `intuitive`, `some`, `several`, `large`.
- No negatives that can't be tested ("shall never be slow"); state the bound ("within 2 s at p95").
- Every unwanted condition found in the analysis becomes an `IF … THEN`, not prose in Edge cases.
- An AC never names a file, function, route, payload field, table or library.

## 3. Bad → good

| Bad | Why | Good |
|-----|-----|------|
| The card should load fast. | vague, no `shall`, no number | WHEN the user opens the PR page Overview tab, the Impact card shall show its content or its empty state within 2 s for a PR with up to 300 changed files. |
| The system shall handle errors. | not observable | IF the repo index is not ready, THEN the Impact card shall show "Index is being built" and a Retry button. |
| The user can filter and sort findings. | two responses, no `shall` | WHEN the user selects a severity filter, the Findings list shall show only findings of that severity. · WHEN the user selects "Sort by file", the Findings list shall order findings by file path, A–Z. |
| `GET /pulls/:id/impact` returns `degraded: true` when … | names a route and a field — HOW | IF the impact is computed from an incomplete index, THEN the Impact card shall show an "incomplete" badge with the reason. |
| The LLM output shall be sanitised. | names a mechanism, result unclear | IF a finding's text contains HTML or script markup, THEN the Findings list shall display it as plain text. |

## 4. Examples per pattern (an imaginary code-review web app)

- Ubiquitous — *The Runs list shall show the model name and the total cost of each run.*
- Event-driven — *WHEN the user presses "Run review", the PR page shall show the run as "queued" within 1 s.*
- State-driven — *WHILE a review run is in progress, the PR page shall show the run's progress and a Cancel button.*
- Unwanted — *IF the LLM provider returns an error, THEN the review run shall end with status "failed" and show the provider's error message without the API key.*
- Optional — *WHERE the repo has accepted conventions, the review run shall list which conventions each finding refers to.*
