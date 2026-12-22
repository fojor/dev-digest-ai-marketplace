#!/usr/bin/env bash
# Seeds a case workspace (the current directory) with the notes fixture project.
#   setup.sh base    — the project only
#   setup.sh spec    — + approved docs/features/note-tags/spec.md
#   setup.sh plan    — + ready docs/features/note-tags/plan.md
#   setup.sh impl    — + an implementation of the plan that misses AC3, committed on branch feat/note-tags
# A git repo is created where git works; the cases do not depend on it.
set -euo pipefail
FIX="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mode="${1:-base}"
cp -R "$FIX/notes/." .
if [ "$mode" != base ]; then mkdir -p docs/features/note-tags && cp "$FIX/note-tags/spec.md" docs/features/note-tags/; fi
if [ "$mode" = plan ] || [ "$mode" = impl ]; then cp "$FIX/note-tags/plan.md" docs/features/note-tags/; fi
export GIT_AUTHOR_NAME=eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=eval GIT_COMMITTER_EMAIL=eval@example.invalid
if git init -q -b main 2>/dev/null; then
  git add -A && git commit -qm "notes: base" || true
  if [ "$mode" = plan ] || [ "$mode" = impl ]; then git checkout -qb feat/note-tags || true; fi
fi
if [ "$mode" = impl ]; then
  cp "$FIX/note-tags/impl/src/notes.js" src/ && cp "$FIX/note-tags/impl/test/notes.test.js" test/
  git add -A 2>/dev/null && git commit -qm "note tags" 2>/dev/null || true
fi
