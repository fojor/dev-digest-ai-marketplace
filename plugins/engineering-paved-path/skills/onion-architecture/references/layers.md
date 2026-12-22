# Layers — definitions, typical paths, enforcement rules

## The rings

Onion Architecture (Palermo, 2008) puts an **independent object model** at the center; each
outer ring may depend on any ring inside it, never the reverse. Inner rings **declare
interfaces**; outer rings **implement** them. Infrastructure (DB, HTTP, SDKs, file system) is
pushed to the edge so the core is testable without it. Clean Architecture's "dependency rule"
and Hexagonal's "ports & adapters" are the same idea with different names — see `sources.md`.

| Ring | Contains | Knows about | Typical location |
|---|---|---|---|
| **Domain model** | entity/value types, pure policies, domain errors | nothing outside itself (+ `import type` from a shared kernel) | `modules/<f>/domain/{types,policies,errors}.ts`; a pure core package |
| **Domain services / ports** | interfaces the core needs from the world | domain model | `modules/<f>/domain/ports.ts`; a shared ports file (LLM provider, git client, payment gateway, secrets provider, auth provider) |
| **Application** | use cases: load → apply policy → save, tenancy checks, transactions via UoW port, publishing events via port | domain + ports | `modules/<f>/application/*.service.ts` |
| **Infrastructure** | implementations of ports: Drizzle repositories, mappers, SDK adapters, job runner, SSE bus, secrets/config loaders | everything inside | `modules/<f>/infrastructure/`, `src/adapters/**`, `src/db/**`, `src/platform/{jobs,sse,config}.ts` |
| **Delivery (HTTP)** | Fastify routes, request/response schemas, presenters, error → status mapping | application + domain types | `modules/<f>/http/`, the app's error handler, request-context helper |
| **Composition root** | constructs and wires everything | everything | `src/platform/container.ts`, `src/app.ts`, `modules/<f>/index.ts` factories |

### Shared kernel
A shared package often mixes two things:
- **Port interfaces** — legitimately inner; application may import them.
- **Zod transport contracts** — API ⇄ client DTOs. Domain may reuse their *inferred types*
  through `import type` (enums such as `Provider`, `Status`) to avoid duplicating vocabularies,
  but must not call the schemas at runtime and must not treat a transport DTO as its own model.
  Presenters do the domain → DTO mapping.

### A `platform/` folder is not one ring
Classify per file: the container is the composition root; job runner, SSE bus, config loader,
resilience/retry helpers are infrastructure; security middleware (local-only guards, rate
limits, helmet) is delivery and must not be weakened by architecture refactors. An error module
that mixes codes and HTTP statuses should be split: the `DomainError` base (code only) moves to
`modules/_shared/domain/errors.ts`; the code → status table stays in delivery.

## Enforcement rules (dependency-cruiser)

Keep the config as the source of truth (don't copy it into docs — it drifts). Run it from a
unit test; freeze legacy violations in a known-violations baseline. Recommended rules:

| Rule | Forbids |
|---|---|
| `domain-is-pure` | `modules/*/domain/` importing anything but domain code (any module's `domain/`, incl. `_shared/domain`) and the shared kernel |
| `domain-shared-types-only` | runtime (non-`import type`) imports of the shared kernel from `domain/` |
| `application-no-outer-rings` | `modules/*/application/` → `infrastructure/`, `http/`, `src/db`, `src/adapters`, `src/platform`, drizzle-orm, fastify, postgres, zod, SDKs |
| `no-drizzle-outside-infrastructure` | drizzle-orm / `db/schema` / row types outside `infrastructure/`, `src/db`, `src/adapters`, `src/platform`, `app.ts` |
| `no-sdk-outside-adapters` | octokit, openai, @anthropic-ai, simple-git and other SDKs outside `src/adapters` |
| `no-cross-module-imports` | `modules/A/**` → `modules/B/**` (except `_shared`) |
| `adapters-no-modules` | `src/adapters/**` → `src/modules/**` |
| `no-container-in-core` | `domain/`/`application/` → the container |
| `core-package-is-pure` | the pure core package → drizzle-orm, postgres, fastify, simple-git, `fs`, `child_process`, backend source |
| `no-circular` | import cycles (type-only included) |

Notes:
- Ring rules bite only on files inside ring folders; legacy flat modules are covered by the
  drizzle/SDK/cross-module/cycle rules.
- `tsPreCompilationDeps: true` keeps `import type` edges visible, which `domain-shared-types-only`
  relies on and which makes type-only cycles count.
- Probe every rule with a deliberately bad file when you write it.
- Compare npm targets by package name (pnpm store paths embed versions), so a dependency bump
  doesn't invalidate the baseline.

## Migrating a legacy module

Migrate **one module per PR**, behaviour-identical, with existing tests green before and after.
Don't mix a migration with feature work.

1. Create `domain/types.ts` with the fields the use cases read (named like the rows at first),
   `domain/errors.ts`, `domain/ports.ts` describing what the service needs.
2. Move the repository to `infrastructure/`, make it `implements` the port, add `mappers.ts`
   only where a row and its domain type diverge.
3. Change the service constructor from the container to a narrow deps object; build it in the
   module's `index.ts` (or a container getter). Pass lazily-resolved adapters as factories.
4. Move routes to `http/`; replace hand-made 404s with domain errors mapped by the error handler.
5. Move business decisions out of the repository into `domain/policies.ts`; wrap multi-write
   use cases in a `UnitOfWork`.
6. Remove the module's entries from the depcruise baseline.

Patterns worth copying: a single-aggregate atomic write may run `db.transaction` inside one
repository method — use a UoW only when a use case spans several repository calls. Other
modules are reached through module-local ports that they satisfy structurally — no
cross-module import. Start with a small, well-tested module as the pilot and use it as the
reference for the rest.
