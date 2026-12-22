# Changelog

## 1.0.0 (2026-12-22)

- First release: read-only `architecture-reviewer` agent that discovers and runs the project's architecture gates, then reviews the diff against onion, frontend and project-declared cross-package rules
- PreToolUse hook that limits the reviewer's Bash to read-only commands and gate forms
- Requires `engineering-paved-path` ^1.0.0 (preloaded skills `onion-architecture`, `frontend-ui-architecture`)
