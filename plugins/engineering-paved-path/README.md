# engineering-paved-path

The "paved path" for a TypeScript web stack: skills that tell Claude how to write, place and
review React / Next.js frontend code and Fastify / Drizzle / Postgres backend code, plus
cross-cutting skills for TypeScript, Zod, security, testing and diagrams.

Use it on its own in any project with this stack, or as a dependency: `architecture-review` and
`sdd-engineering` from this marketplace build on it.

## Install

```bash
claude plugin marketplace add fojor/dev-digest-ai-marketplace
claude plugin install engineering-paved-path@dev-digest
```

The plugin has no dependencies.

## Skills

Skills load on demand: Claude picks one when your request matches its description. You can also
name a skill in your request ("use engineering-paved-path:onion-architecture").

| Skill | Group | Use it when… |
|---|---|---|
| `engineering-paved-path:react-best-practices` | Frontend | Writing or reviewing React components: anti-patterns, state, hooks rules |
| `engineering-paved-path:next-best-practices` | Frontend | Working with the Next.js App Router: file conventions, RSC boundaries, data fetching, metadata, images, route handlers |
| `engineering-paved-path:frontend-ui-architecture` | Frontend / Architecture | Deciding where frontend code goes: components, hooks, helpers, constants, types, API layer, import direction, `"use client"` boundaries |
| `engineering-paved-path:fastify-best-practices` | Backend | Building Fastify servers: routes, plugins, JSON-schema validation, hooks, errors, logging, performance |
| `engineering-paved-path:drizzle-orm-patterns` | Backend | Drizzle schemas, queries, relations, transactions, migrations |
| `engineering-paved-path:postgresql-table-design` | Backend | Designing Postgres tables: data types, indexes, constraints |
| `engineering-paved-path:onion-architecture` | Backend / Architecture | Deciding which ring backend code belongs to (domain / application / infrastructure / http), ports and adapters, composition root, reviewing layering |
| `engineering-paved-path:react-testing-library` | Testing | Writing React tests with RTL and Vitest, preferring user-flow tests over many tiny ones |
| `engineering-paved-path:typescript-expert` | Full-stack | Type-level programming, compiler performance, tooling, migrations |
| `engineering-paved-path:zod` | Full-stack | Zod schemas, parsing, error handling, type inference |
| `engineering-paved-path:security` | Full-stack | Reviewing or writing code that handles auth, user input, uploads, secrets, API endpoints (OWASP Top 10:2025) |
| `engineering-paved-path:mermaid-diagram` | Docs | Drawing flowcharts, sequence diagrams, ERDs and other Mermaid diagrams in Markdown |

The two architecture skills are a pair: `onion-architecture` for the backend,
`frontend-ui-architecture` for the frontend. Both cover structure and dependency direction,
not performance (that's `react-best-practices` / `next-best-practices`).

## Examples

```text
Where should the code that checks whether an order can be cancelled go?
→ onion-architecture: a pure policy in domain/policies.ts, called from the use case.

Split this 400-line page component and move the fetch out of it.
→ frontend-ui-architecture + react-best-practices: route _components, a lib/hooks query, pure helpers.

Add a POST /invoices route with validation.
→ fastify-best-practices + zod + onion-architecture: thin handler, schema at the edge, use case, presenter.

Review this diff for security issues.
→ security: OWASP-based checks, tracing where each input comes from.
```

## Using these skills from other plugins

Plugins refer to these skills by namespace, `engineering-paved-path:<skill>`:

- in a subagent's frontmatter: `skills: [engineering-paved-path:onion-architecture]`;
- in agent or skill text: "follow `engineering-paved-path:react-best-practices`".

A plugin that does this declares a dependency in its `plugin.json`:

```json
"dependencies": [{ "name": "engineering-paved-path", "version": "^1.0.0" }]
```

Renaming or removing a skill is a breaking change (major version), because other plugins
refer to it by name.

## Requirements and assumptions

- The skills assume TypeScript with React 19 / Next.js 15+ on the frontend and Node with
  Fastify 5, Drizzle and Postgres on the backend. If a skill names a version, check what your
  project has installed before you copy an example.
- The architecture skills recommend checks (dependency-cruiser, ESLint import rules) but don't
  install them. Adding them is up to your project.

## Limitations

- The skills are guidance. They don't run linters, tests or migrations.
- Your project's own `CLAUDE.md` rules win when they conflict with a skill.
- No evals ship with this release.

## Attribution

Several skills are vendored from community sources and kept close to the original:

| Skill | Source |
|---|---|
| `fastify-best-practices` | `mcollina/fastify-best-practices` (Matteo Collina) |
| `zod` | Community Zod best-practices skill (v1.0.0, January 2026); sources: [colinhacks/zod](https://github.com/colinhacks/zod) |
| `typescript-expert` | Community skill (`source: community`) |
| `security` | Based on OWASP Top 10:2025 and community security skills, including [agamm/claude-code-owasp](https://github.com/agamm/claude-code-owasp); full list in `skills/security/references.md` |
| `react-testing-library` | Rewrite of a community RTL skill; sources in `skills/react-testing-library/README.md` |
| `react-best-practices`, `next-best-practices`, `drizzle-orm-patterns`, `postgresql-table-design`, `mermaid-diagram` | Community skills, vendored with minimal changes |

`onion-architecture` and `frontend-ui-architecture` are original to this marketplace. Their
sources are in `skills/onion-architecture/references/sources.md` and
`skills/frontend-ui-architecture/README.md`.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).
