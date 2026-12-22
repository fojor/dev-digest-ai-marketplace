# Composition root, DI and background work

## The composition root

The container (e.g. `src/platform/container.ts`), the app root and each `modules/<f>/index.ts`
factory are the **only** code allowed to `new` concrete adapters, repositories and services.
A good container has lazy getters, an overrides object for tests and secret-backed adapter
construction.

Mark Seemann: compose the object graph at the entry point, and **never let the container leak
out of the composition root**. Using it as a bag that services reach into is the Service
Locator anti-pattern: dependencies become invisible, tests need the whole container, and any
service can grab any adapter.

## Narrow dependencies instead of the container

```ts
// ✘ service locator
export class OrdersService {
  private repo: OrdersRepository;
  constructor(private container: Container) { this.repo = new OrdersRepository(container.db); }
  async quote(p: Carrier) { const rates = await this.container.shipping(p); … }
}

// ✔ narrow deps
export interface OrdersDeps {
  orders: OrdersRepository;                       // port
  uow: UnitOfWork<{ orders: OrdersRepository }>;  // port
  shippingFor: (c: Carrier) => Promise<ShippingGateway>;  // port factory, not the container
}
export class OrdersService { constructor(private readonly d: OrdersDeps) {} }
```

- Deps are **ports or functions**, never concrete classes and never the container.
- Lazy/async adapters (a client per provider, an API that needs a token) are passed as factories
  (`shippingFor`, `github: () => Promise<GitHubClient>`) so construction stays in the root.
- Config values a use case needs are passed as plain values (`{ storageDir }`), not the whole config.

## Container getters become port-typed

```ts
get ordersRepo(): OrdersRepository /* port */ { return (this._ordersRepo ??= new DrizzleOrdersRepository(this.db)); }
get ordersUow(): UnitOfWork<{ orders: OrdersRepository }> { return (this._ordersUow ??= new DrizzleOrdersUow(this.db)); }
```

Tests then override with fakes through the container's overrides — or, better, construct the
service directly with fakes and skip the container entirely.

## No DI library needed

Hand-written wiring ("Pure DI") is enough for most services and keeps `tsx`/vitest/bundler
paths identical. Container libraries (`@fastify/awilix` and similar) add request scopes and
name-based resolution you rarely need and make the graph less explicit — adopt one only for a
concrete reason.

## Background work and events

| Mechanism | Ring | Core sees it as |
|---|---|---|
| Job runner (queue + `jobs` table) | infrastructure | `JobScheduler` port: `enqueue(kind, payload): Promise<JobId>` |
| In-process fire-and-forget launch | infrastructure | `RunLauncher` port: `launch(ids): void` |
| In-memory SSE fan-out | infrastructure | `RunEvents` port: `publish(runId, event)` |
| Boot-time reaper of stale runs | application use case called from the root | — |

Any promise an implementation creates and doesn't await (an enqueued job's `done`, a
fire-and-forget launch) **must** get a `.catch` that writes the failure to the job/run row. An
unhandled rejection takes down the whole process (Node ≥ 15).

## Security controls are not architecture

Local-only guards, bind addresses, helmet and rate limits are security controls — architecture
refactors must not move or weaken them.
