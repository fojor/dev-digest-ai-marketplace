# Security

## Reporting a vulnerability

Report privately through GitHub: **Security → Report a vulnerability** on this repository (a private security
advisory). Do not open a public issue with details. If private reporting is not available, open an issue that
only asks the owners in [CODEOWNERS](.github/CODEOWNERS) for a private contact.

Expect an answer within 5 working days. A fix ships as a new plugin version (see
[Releases and rollbacks](README.md#releases-and-rollbacks)); a bad version is rolled forward, never deleted.

## What installing a plugin from this marketplace means

Plugins run as you, with your permissions, in every project where they are enabled. Review a plugin before you
install it, and review the diff before you update it (`claude plugin update` shows only the version).

| Plugin | Runs code on your machine | What that code does |
| --- | --- | --- |
| `engineering-paved-path` | only when Claude runs `skills/typescript-expert/scripts/ts_diagnostic.py` | runs `tsc`/`node`/`npm` diagnostics in the current project |
| `research-tools` | no hooks, no scripts | — |
| `architecture-review` | `PreToolUse` hook on `Bash` (`scripts/readonly-bash.mjs`) | blocks write commands of the reviewer agent; reads the hook input only |
| `sdd-engineering` | `PreToolUse` hooks on `Write`/`Edit`, `Bash` and the browser tools (`scripts/*.mjs`); `workflow-retro` scripts on explicit `/workflow-retro` | the hooks only allow or deny tool calls (write scope, read-only Bash, read-only browser); the retro scripts read local Claude Code transcripts and `git`, and call `gh` read-only for CI and PR status |

No plugin makes network calls of its own, stores credentials or sends telemetry. Hooks are Node scripts with no
npm dependencies, referenced through `${CLAUDE_PLUGIN_ROOT}`.

## Rules for contributors

- **No secrets** in the repository. A plugin that needs one declares it in `userConfig` with `sensitive: true`.
- **No new network access, `child_process` or shell-outs in hooks** without saying so in the PR and in the table above.
- **Hooks fail closed only on purpose.** A hook that cannot parse its input must not lock the user out of a tool;
  document the choice in the script header.
- **Pinned actions.** GitHub Actions are pinned by commit SHA; update them in their own PR.
- **Every plugin change bumps its version** (CI enforces it), so users always know when code changed.

## Repository tooling

`evals/` and `.claude/settings.json` are for contributors of this repository, not for plugin users.
`claude plugin eval --scaffold` runs the cases' `scaffold.sh` as you: run the evals only from a checkout you trust.
