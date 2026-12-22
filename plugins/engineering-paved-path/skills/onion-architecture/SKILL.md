---
name: onion-architecture
description: Enforces Onion Architecture in a TypeScript/Node backend — which ring a file belongs to (domain / application / infrastructure / http), the inward-only dependency rule, and how to apply it with Fastify 5, Drizzle, Zod, a hand-written DI composition root, background jobs/SSE and external SDK adapters. Use when creating or changing a backend module, route, service, use case, repository, mapper, adapter or port; when deciding "where does this code go"; when reviewing a backend PR; or when migrating a legacy module. Triggers - "onion", "layers", "clean/hexagonal architecture", "ports and adapters", "new module", "repository", "use case", "where should this go", "архітектура модуля", "шари", "куди покласти", "цибулева архітектура".
---

# Onion Architecture — TypeScript backend

**Scope:** backend source (`src/**` of a Node service, plus any pure "core" package it uses).
Not frontend code (→ `frontend-ui-architecture`), not end-to-end tests.
**One rule above all:** source-code dependencies point **inward only**. An inner ring never
imports, names, or receives a type from an outer ring.

```
 http/ · infrastructure/ · src/adapters · src/db · composition root      ← outer: mechanisms
   application/  (use cases, orchestration, transactions via ports)
     domain/ports.ts  (repository + gateway interfaces the core needs)
       domain/  (entities, value types, pure policies, domain errors)  ← inner: policy
 a pure core package = domain + application, no infrastructure
```

## Target module layout

```
src/modules/<feature>/
  domain/          types.ts · policies.ts · errors.ts · ports.ts        pure TS, no I/O
  application/     <feature>.service.ts                                 use cases
  infrastructure/  <feature>.repository.ts · mappers.ts                 Drizzle lives here
  http/            routes.ts · schemas.ts · presenter.ts                Fastify + Zod live here
  index.ts         export default createModule(deps) → FastifyPluginAsync
```

Small modules may drop empty folders, but **never merge rings into one file**.
Cross-module shared code goes to `modules/_shared/` (same ring rules apply) or, if it is a
port for an external system, a shared ports file (e.g. `src/ports/`).

## Allowed imports

| From ↓ may import → | domain | application | infrastructure | http | `src/db`, `src/adapters`, `src/platform` | `drizzle-orm`, `fastify`, SDKs | `zod` (runtime) | shared contracts package |
|---|---|---|---|---|---|---|---|---|
| **domain** | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ | `import type` only |
| **application** | ✔ | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ | types + port interfaces |
| **infrastructure** | ✔ | ports/types | ✔ | ✘ | `db/`, `adapters/` | `drizzle-orm` | ✔ (parse JSON cols) | ✔ |
| **http** | types, errors | ✔ | ✘ | ✔ | error mapping, request context | `fastify` | ✔ | ✔ |
| **index.ts** (module factory) | ✔ | ✔ | ✔ | ✔ | type of deps only | `fastify` types | — | — |
| **pure core package** | — | — | ✘ | ✘ | ✘ | one LLM/SDK adapter file at most | ✔ (structured output) | ✔ |

A module never imports another module's folder — talk through a port or through the composition root.

## Where does this code go?

| The code… | Ring / file |
|---|---|
| decides something business-y from data already in memory (version bump, status transition, pricing rule) | `domain/policies.ts` — pure function, unit-tested without mocks |
| names a business failure ("order not found", "run already finished") | `domain/errors.ts` — subclass of `DomainError` (`modules/_shared/domain/errors.ts`) with a `code`, **no HTTP status** |
| describes what the core needs from the outside world (load/save, call an API, enqueue a job) | `domain/ports.ts` interface (module-local) or the shared ports file (shared external system) |
| sequences steps for one user intent, checks existence/tenancy, opens a transaction | `application/<feature>.service.ts` |
| builds SQL, touches `t.<table>`, `db.transaction`, `$inferSelect` | `infrastructure/<feature>.repository.ts` |
| converts DB row ⇄ domain type, parses a jsonb column | `infrastructure/mappers.ts` |
| reads `req`/`reply`, declares a Zod body/params/response schema, sets status codes | `http/routes.ts` + `http/schemas.ts` |
| converts domain type → API contract (transport DTO) | `http/presenter.ts` |
| calls an SDK (octokit, openai, simple-git, …) | `src/adapters/<name>/` behind a port + an in-memory fake for tests |
| `new`s anything concrete (repo, adapter, service) | the composition root (e.g. `src/platform/container.ts`) or the module's `index.ts` factory — nowhere else |

## Rules per tool (short form — details in `references/`)

**Fastify** (`references/fastify.md`) — delivery adapter, outermost.
1. A handler does: Zod-parsed input → request context → **one** use-case call with plain values → presenter. Nothing else.
2. `FastifyRequest`, `FastifyReply`, `FastifyInstance` never enter application/domain.
3. Use cases throw `DomainError`s; one `setErrorHandler` maps `code → status`. Routes don't translate `undefined` into 404 by hand.
4. Each module is one encapsulated plugin built by a factory that receives its deps; only the app root decorates the container.

**Drizzle** (`references/drizzle.md`) — infrastructure.
1. `drizzle-orm`, `db/schema*`, row types are imported only in `infrastructure/`, `src/db/`, the composition root.
2. A repository **implements a port** from `domain/ports.ts` and returns **domain types via mappers**, never raw rows.
3. No business rules inside repositories (e.g. "config change bumps version" is a domain policy the use case applies).
4. Multi-write use cases run through a `UnitOfWork` port; its Drizzle implementation wraps `db.transaction(tx => …)` and hands out tx-bound repositories. `tx` never appears in application code.

**Zod** (`references/zod.md`) — boundaries only.
1. Parse untrusted data **once, where it enters**: HTTP schema, jsonb mapper, LLM structured output, config/env, secrets file.
2. Domain types are plain TS (branded where useful); `domain/` never calls Zod at runtime.
3. Shared contracts are transport DTOs. Presenters map domain → contract.

**DI / composition root** (`references/composition-root.md`).
1. The composition root (plus module `index.ts` factories) is the only place that constructs concrete classes.
2. Use cases take a **narrow deps object** (`{ orders, uow, payments }`), never the container — passing the container is the Service Locator anti-pattern.
3. Tests replace ports with in-memory fakes; use-case tests need no Docker.

**Background work & events.** Application talks to `JobScheduler` / `RunEvents` ports; the job runner and SSE bus are infrastructure. Any promise an adapter does not await gets a `.catch` that records the failure — an unhandled rejection kills a Node process.

**External SDKs.** Imported only under `src/adapters/**`. The adapter translates SDK errors into an `ExternalServiceError` and SDK shapes into port types.

**Pure core packages.** No `fs`, `child_process`, `drizzle-orm`, `postgres`, `fastify`; side effects only through injected ports. Keep them that way.

## Checklists

**New module**
- [ ] Folders `domain/ application/ infrastructure/ http/` + `index.ts` factory; registered with the app.
- [ ] Ports declared in `domain/ports.ts`; Drizzle repo implements them; mapper row ⇄ domain.
- [ ] Service constructor takes `{ …ports }`, not the container; wiring in `index.ts`.
- [ ] Domain errors with codes; codes added to the error-handler map.
- [ ] Unit tests: policies (pure) + service (fakes). Integration tests: repository only.
- [ ] Architecture check green, no new baseline entries.

**Reviewing a backend diff** — flag any of:
- `drizzle-orm` / `db/schema` / `container.db` outside `infrastructure/`, `src/db`, the composition root.
- `fastify` types or `req` passed below `http/`.
- The container as a constructor/function parameter in new code.
- `new SomethingRepository(` / `new SomethingAdapter(` outside the composition root.
- A route doing more than parse → context → one call → present.
- A repository deciding business outcomes; a domain file importing Zod or anything outward.
- A row type (`*Row`, `$inferSelect`) or an SDK type in a service signature.
- An import from another module's folder.

## Legacy code

Modules written before these rules (flat `routes.ts / service.ts / repository.ts`, services
taking the container, routes using `db`) follow this policy:
- **New code follows the rules even inside a legacy module** — don't add another violation to match the file's style.
- Touching a legacy file? Fix the violation on the lines you change if it's local; don't start a whole-module refactor uninvited.
- Freeze known violations in a baseline; the architecture check fails only on **new** ones. Remove baseline entries as modules migrate.
- Full module migration: `references/layers.md` → "Migrating a legacy module".

## Enforcement

Encode the import table in a dependency-cruiser config and run it in the unit test suite
(e.g. `test/architecture.test.ts`), so CI fails on any violation that is not in the baseline.

- Check locally: `npx depcruise src --config .dependency-cruiser.cjs --ignore-known`.
- The check fails on **new** violations → fix the import; never regenerate the baseline to hide one.
- When a baseline entry is **fixed**, regenerate so the baseline only shrinks:
  `npx depcruise-baseline src --config .dependency-cruiser.cjs`.
- Compare npm targets by package name, so dependency bumps don't break the baseline.

Rule names and what they catch: `references/layers.md` → "Enforcement rules".

## References

- `references/layers.md` — ring definitions, typical paths, depcruise rules, legacy migration
- `references/fastify.md` · `references/drizzle.md` · `references/zod.md` · `references/composition-root.md`
- `references/sources.md` — articles and docs this skill is based on
- `examples.md` — bad → good pairs
- Related skills (tool usage, not layering): `fastify-best-practices`, `drizzle-orm-patterns`, `zod`, `typescript-expert`, `postgresql-table-design`
