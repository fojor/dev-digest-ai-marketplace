# Note tags — implementation plan

Status: ready · Execution: single-agent · Spec: docs/features/note-tags/spec.md (Spec ID note-tags, approved) · Size: S (two functions in one file) · Packages: notes · Date: 2026-12-21

## 1. Plannability check
| ID | Requirement (short quote) | Verdict | Evidence / note |
|----|---------------------------|---------|-----------------|
| AC1 | "store those tags with the note" | plannable | `src/notes.js` addNote |
| AC2 | "return only the notes that carry that tag" | plannable | new function |
| AC3 | "match tags without regard to letter case" | plannable | |
| AC4 | "return an empty list" | plannable | |

## 2. Recommendations
None.

## 3. Decisions (how)
| Topic | Decision |
|-------|----------|
| Tag storage | `tags: string[]` on each note, stored lower-cased, default `[]` |

## 4. Design
`addNote(list, text, tags = [])` stores lower-cased tags; `filterByTag(list, tag)` lower-cases the query and
filters. No other module changes.

### Impact map
| Package | Layer / folder | File | New / Changed | Skills (implementer set) | Step | ACs | Stream |
|---------|----------------|------|---------------|--------------------------|------|-----|--------|
| notes | src | `src/notes.js` | Changed | — | S1 | AC1–AC4 | — |
| notes | test | `test/notes.test.js` | Changed | — | S1 | AC1–AC4 | — |

### Constraints
- **C1** No dependencies; ES modules only — source: CLAUDE.md

## 5. Implementation plan

### S1. Tags on notes and filter by tag — package: notes · depends on: —
- **Covers:** AC1, AC2, AC3, AC4 (+ E1)
- **Files:** `src/notes.js` (changed), `test/notes.test.js` (changed)
- **Change:** `addNote(list, text, tags = [])` stores `tags` lower-cased on the note (`{ id, text, tags }`);
  add `export function filterByTag(list, tag)` returning the notes whose `tags` include `tag.toLowerCase()`,
  in list order. Update the existing test's expected objects to include `tags: []`.
- **Skills to apply:** —
- **Rules that must hold:** C1
- **Tests:** `test/notes.test.js` › "stores tags" (AC1), "filters by tag" (AC2, E1), "matches tags case-insensitively" (AC3), "returns [] for an unknown tag" (AC4)
- **Done when:** `npm test` passes

### Verification
| Package | Commands (in this order) |
|---------|--------------------------|
| notes | `npm test` |

### AC coverage
| AC | Steps | Test that proves it (file › case) |
|----|-------|-----------------------------------|
| AC1 | S1 | test/notes.test.js › stores tags |
| AC2 | S1 | test/notes.test.js › filters by tag |
| AC3 | S1 | test/notes.test.js › matches tags case-insensitively |
| AC4 | S1 | test/notes.test.js › returns [] for an unknown tag |

## 6. Execution mode
Single-agent — one step in one file (chosen by the user).

## 7. Risks & open points
- Not in this plan: architecture review (architecture-reviewer) · security review (the user)
