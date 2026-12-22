# UX heuristics and accessibility — as spec questions

Use these to find gaps and to propose UX improvements to the user. A proposal becomes a requirement only
after the user adopts it.

## 1. Nielsen's 10 usability heuristics

| Heuristic | Ask about the feature | Typical requirement |
|-----------|----------------------|---------------------|
| Visibility of system status | Does the user always know what is happening (queued, running, done, failed)? | WHILE …, the … shall show … |
| Match with the real world | Do labels use the reviewer's words (PR, finding, file), not internal ones? | Exact label texts |
| User control and freedom | Can the user cancel, undo, go back? | WHEN the user presses Cancel, … |
| Consistency and standards | Does it look and behave like the product's existing screens (cards, badges, tabs)? | "shall use the same … as the Findings tab" |
| Error prevention | Can a destructive or paid action be triggered by accident? | Confirmation for delete / paid run |
| Recognition rather than recall | Is the needed context on screen, not remembered from another page? | Show the PR / repo name where it's needed |
| Flexibility and efficiency | Shortcuts, deep links, remembered filters for frequent users? | Deep link per item, persisted filter |
| Aesthetic and minimalist design | Is anything shown that the user doesn't need for the task? | Collapse secondary details |
| Recognise, diagnose, recover from errors | Does every error say what happened and what to do next? | `IF … THEN … shall show "<message>" and a <Retry / Open settings> action` |
| Help and documentation | Is a new concept explained where it appears? | Tooltip / empty-state text |

## 2. WCAG 2.2 level AA — what a spec should state

| Success criterion | Spec requirement to consider |
|-------------------|------------------------------|
| 1.1.1 Non-text content | Icons and charts that carry meaning have a text alternative |
| 1.4.1 Use of color | Severity / status is not conveyed by color alone (also text or icon) |
| 1.4.3 Contrast (minimum) | Text contrast ≥ 4.5:1 (≥ 3:1 for large text), in light and dark theme |
| 1.4.10 Reflow | Usable at 320 CSS px width without horizontal scrolling (except code / diff views) |
| 1.4.11 Non-text contrast | Controls and focus indicators ≥ 3:1 against adjacent colors |
| 2.1.1 Keyboard | Every action reachable and operable by keyboard |
| 2.4.3 Focus order | Focus moves in a logical order; dialogs trap and return focus |
| 2.4.7 Focus visible · 2.4.11 Focus not obscured | The focused element is visible and not hidden by sticky headers or panels |
| 2.5.8 Target size (minimum) | Pointer targets ≥ 24×24 CSS px or enough spacing |
| 3.3.1 Error identification · 3.3.2 Labels | Form errors are described in text next to the field; every input has a label |
| 4.1.2 Name, role, value | Custom widgets (tree, toggle, accordion) expose name, role and state |
| 4.1.3 Status messages | Progress and result messages are announced without moving focus |

## 3. Product conventions to check

Before writing UI requirements, look up the project's own conventions (its `CLAUDE.md`, README, design system)
and turn the ones that matter into requirements or non-goals, for example:

- Where UI text comes from (an i18n library?) — the spec gives the default-locale text; other locales are a
  non-goal unless the user says otherwise.
- Which themes are supported (light / dark) — a visual requirement holds in each of them.
- A paid action (an LLM call, a cloud job) shows its expected cost, or at least that it costs money, before it
  starts — if the user agrees this matters.
