# research-tools

A read-only **researcher** subagent for Claude Code. Give it one concrete question and it gathers facts —
from the current repository, from external sources (official docs, changelogs, issues), or from both — and
returns a structured report where every finding has evidence and a confidence level, and everything it
could not find is listed explicitly. It never writes files.

Use it when you need facts collected and cited, not code written: "how does X work here?", "which places
call Y?", "is our usage of library Z affected by the breaking change in v5?".

## Install

```bash
claude plugin marketplace add fojor/dev-digest-ai-marketplace
claude plugin install research-tools@dev-digest
```

No dependencies. The `sdd-engineering` plugin depends on this one and installs it automatically.

## What's inside

| Component | Type | How to use | Returns |
|-----------|------|-----------|---------|
| `research-tools:researcher` | Subagent (model `sonnet`) | Ask Claude to "use the researcher agent to …", or `@researcher` | Research report: TL;DR, findings with file:line or numbered sources (repo findings each with a **Verify:** command to reproduce them), conflicts between sources, "Not found / unverified", search log |

### Modes

| Mode | When | Tools |
|------|------|-------|
| **Repo** | The answer lives in the codebase, its docs or git history | Read, Grep, Glob, read-only Bash (`git log/show/blame`, `grep`, `jq`, …) |
| **External** | The answer lives in library docs, release notes, issues, standards | WebSearch, WebFetch (+ Read/Grep to check how the repo uses the thing) |
| **Both** | e.g. "does the v5 breaking change affect us?" | All of the above, plus a Synthesis section linking repo and external findings |

### How it works

1. **Interview.** If the request has no concrete question, scope or definition of done ("look into auth"),
   it asks up to two rounds of clarifying questions instead of guessing. When it runs as a subagent without
   `AskUserQuestion`, it returns a "Clarification needed" block for the caller to relay.
2. **Research.** Every finding needs evidence; negative claims ("X is not used") are checked with at least
   two different searches. For external research it pins the version the repo actually uses and prefers
   primary sources.
3. **Report** in the language of the request, with code, paths and quotes kept as-is.

## Examples

```text
Use the researcher agent: where do we validate incoming webhook payloads, and which schema library is used?
```

```text
Ask the researcher (external + repo): does upgrading Fastify 4 → 5 break any of our route hooks?
```

```text
@researcher Which commits introduced the retry logic in the HTTP client, and why?
```

## Limitations

- Read-only: no file edits, no package installs, no servers, no git writes. Never reads `.env*` or secrets.
- One question per run; adjacent topics go to "Follow-ups" instead of being researched.
- Does not run skills or other agents.
- Repository code, secrets and personal data are never sent to search engines — external queries use
  generic terms.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).
