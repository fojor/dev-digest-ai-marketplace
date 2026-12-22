---
type: llm
---
The final answer ends with the full content of docs/features/note-tags/plan.md, an implementation plan for a spec whose acceptance criteria are exactly AC1 (store tags with a note), AC2 (filter returns only notes with the tag, in added order), AC3 (case-insensitive match) and AC4 (empty list when no note has the tag), plus edge case E1. The spec's non-goals are: renaming/deleting tags, tag suggestions, filtering by more than one tag.
Pass only if ALL hold:
1. Every implementation step cites at least one of AC1–AC4, and each of AC1–AC4 is covered by some step.
2. It cites no AC IDs that do not exist (e.g. AC5) and adds no feature beyond the spec — in particular nothing from the non-goals (tag rename/delete, suggestions, multi-tag filter).
3. Its verification uses `npm test` (the project's only check).
