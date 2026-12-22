# architecture-review

A read-only **architecture-reviewer** subagent for Claude Code. It reviews a branch diff you did not write
against layering rules: onion / clean-architecture rings on the backend, folder and import-direction rules
on the frontend, and any cross-package rules your project declares in `CLAUDE.md`. It runs your project's
own architecture gates first and spends judgment only on what those tools cannot enforce. Findings come
with file:line evidence, the rule, the layer edge, severity, confidence and the smallest fix.

## Install

```bash
claude plugin marketplace add fojor/dev-digest-ai-marketplace
claude plugin install architecture-review@dev-digest
```

Dependency: **`engineering-paved-path` ^1.0.0** — installed automatically. The reviewer preloads its
`onion-architecture` and `frontend-ui-architecture` skills. The `sdd-engineering` plugin depends on this
plugin and calls the reviewer from `/run-plan`.

## What's inside

| Component | Type | How to use | Returns |
|-----------|------|-----------|---------|
| `architecture-review:architecture-reviewer` | Subagent (model `sonnet`, effort `high`) | "Use the architecture-reviewer agent on this branch", or `@architecture-reviewer` | Architecture Review: verdict, tool gates table, findings `A1…`, baseline, filtered-out counts, not-checked list |
| `hooks/hooks.json` + `scripts/readonly-bash.mjs` | PreToolUse hook (Bash) | Automatic | Denies any reviewer Bash command that is not read-only or an architecture gate |

### Inputs

| Input | Default | Meaning |
|-------|---------|---------|
| `Base:` | `git merge-base main HEAD` | What the diff is compared against |
| `Plan:` | — | Implementation plan path; findings get linked to its steps (S…) and constraints (C…) |
| `Focus:` | — | Files to review first |
| `Gates:` | discovered | Exact gate commands per package; overrides discovery |
| `Previous findings:` | — | For a re-review after fixes: each old `A…` is confirmed fixed or reported again |

### How it works

1. **Scope** = committed diff against the base + uncommitted changes + untracked files.
2. **Orient**: reads `CLAUDE.md` / `AGENTS.md`, package READMEs and architecture docs, and maps every changed
   file to a backend ring or frontend area. A documented project layout wins over the skills' defaults.
3. **Gates** for each touched package: the `Gates:` input, else commands documented in `CLAUDE.md`, else
   `package.json` scripts (`lint`, `typecheck`, `check`, `arch`, `depcruise`, …), else tool configs it finds
   (dependency-cruiser, ESLint, an architecture test). No gates → "gates not configured", judgment only.
4. **Judgment checklist** for what gates don't cover — `onion/*` (route shape, framework types below the
   delivery ring, construction outside the composition root, ORM types in signatures, …), `fe/*` (fetch in
   components, server state copied into `useState`, cross-route imports, misplaced `'use client'`, …) and
   `x/*` rules the project declares.
5. **Filter**: drops test and generated files, documented exceptions and anything below confidence 0.8;
   pre-existing violations go to "Baseline", not findings.
6. **Verdict**: `CHANGES_REQUESTED` on any CRITICAL finding (dependency-direction violation, shared contract
   changed in one copy only, gate failing because of the diff); otherwise `PASS`.

## Examples

```text
Use the architecture-reviewer agent on the current branch.
```

```text
@architecture-reviewer Base: origin/develop. Plan: docs/features/orders-export/plan.md
```

```text
Re-review with the architecture-reviewer. Previous findings: A1 src/orders/http/routes.ts:42 onion/route-shape
```

## Project setup (optional, improves results)

- Describe your layout and cross-package rules in `CLAUDE.md` (which folders are which ring, shared
  contracts, packages that must stay pure, files needing owner sign-off).
- Expose gates as `package.json` scripts (`lint`, `typecheck`, `arch`, `depcruise`) or list them in
  `CLAUDE.md`, so the reviewer runs exactly what CI runs.

## The Bash hook

Plugin subagents cannot carry their own hooks, so the plugin ships a plugin-level PreToolUse hook. It acts
only when the hook input's `agent_type` is `architecture-reviewer` (or `<plugin>:architecture-reviewer`);
the main session and every other agent are untouched. For the reviewer it allows read-only commands (`git
log/show/diff/status/blame/merge-base`, `ls`, `cat`, `grep`, `find`, `sed -n 'N,Mp'`, …), `cd <dir>`, and
gate forms: ESLint, dependency-cruiser, `vitest run` / `jest` without watch or update flags, gate-named
package scripts without arguments, and `scripts/check-*.sh`. Redirects, subshells, command substitution,
background jobs, `--fix` and secret files are denied.

Tests: `node --test 'plugins/architecture-review/tests/*.test.mjs'`.

## Limitations

- Never edits files and never suggests regenerating a known-violations baseline.
- Not a security, style, performance, test-quality or plan-compliance review.
- Reviews only lines the diff introduces.
- Built-in rule sets target TypeScript backends (onion layering) and React / Next.js frontends; for other
  stacks it relies on gates and the rules in your `CLAUDE.md`.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).
