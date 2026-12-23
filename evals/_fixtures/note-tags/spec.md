# Spec: Note tags

Spec ID: note-tags
Status: approved
Approved: 2026-12-20 — "Approved, go ahead"
Supersedes: —
Date: 2026-12-20 · Packages: notes library · Author: spec-creator (with user answers, 2026-12-20)

## Problem and user
Developers who use the notes library keep many notes and cannot find the ones about one topic: today a note is
only text, and the only way to find related notes is to read the whole list.

## Goals / Non-goals
**Goals**
1. A note can carry tags.
2. A user can see only the notes that carry a given tag.

**Non-goals**
- Renaming or deleting a tag across notes.
- Tag suggestions or autocomplete.
- Filtering by more than one tag at once.

## User stories
- **US1** — As a developer, I want to add tags to a note, so that related notes are grouped. → AC1
- **US2** — As a developer, I want to list only the notes with a tag, so that I find them quickly. → AC2, AC3, AC4

## Workflow
Not needed — a one-step feature with one participant.

## Acceptance criteria (EARS)
| ID | Pattern | Requirement | Story | Source |
|----|---------|-------------|-------|--------|
| AC1 | Event-driven | When the user adds a note with tags, the system shall store those tags with the note. | US1 | user, 2026-12-20 |
| AC2 | Event-driven | When the user filters notes by a tag, the system shall return only the notes that carry that tag, in the order they were added. | US2 | user, 2026-12-20 |
| AC3 | Ubiquitous | The system shall match tags without regard to letter case. | US2 | user, 2026-12-20 |
| AC4 | Unwanted behaviour | If no note carries the requested tag, then the system shall return an empty list. | US2 | user, 2026-12-20 |

## Edge cases
- **E1** — A note added without tags carries no tags and is never returned by a tag filter. (AC1, AC2)

## Open questions
None.
