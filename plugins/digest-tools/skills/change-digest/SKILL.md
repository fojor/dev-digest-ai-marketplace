---
name: change-digest
description: Summarize recent git changes in the current repository as a short developer digest grouped by area (features, fixes, refactors, dependencies). Use when the user asks "what changed", "summarize recent commits", "write a digest/changelog for the last N days", or wants release notes from git history.
---

# Change digest

Produce a concise digest of recent changes in the current git repository.

## Steps

1. Determine the range. Use what the user named (a tag, a branch, "last 7 days"). Default to the last 7 days:
   `git log --since="7 days ago" --no-merges --pretty=format:'%h %an %s'`
2. For commits whose subject is unclear, look at `git show --stat <sha>` to see which areas they touch.
3. Group the changes:
   - **Features**: new user-visible behaviour
   - **Fixes**: bug fixes
   - **Refactors / internal**: no behaviour change
   - **Dependencies / tooling**: package bumps, CI, build
4. Write one line per change, in plain language, with the short SHA in parentheses. Merge commits that belong to the same change.
5. Finish with a one-sentence overview of the period.

## Rules

- Do not invent changes: every line must map to at least one commit.
- Leave out trivial commits (typos, formatting) unless the user asks for everything.
- If the range has no commits, say so instead of producing an empty digest.
