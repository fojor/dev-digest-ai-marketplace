# Drizzle + Postgres — infrastructure

Drizzle is how we *store* things, not what our things *are*. It lives in `modules/<f>/infrastructure/`,
`src/db/**` and the composition root. For query/schema/migration techniques see skills
`drizzle-orm-patterns` and `postgresql-table-design`.

## 1. Port first, Drizzle second

Declare what the use case needs, in domain vocabulary, in `domain/ports.ts`:

```ts
// modules/orders/domain/ports.ts
import type { Order, OrderId, OrderRevision, TenantId } from './types.js';
export interface OrdersRepository {
  byId(t: TenantId, id: OrderId): Promise<Order | null>;
  list(t: TenantId, filter?: { status?: OrderStatus }): Promise<Order[]>;
  insert(order: NewOrder): Promise<Order>;
  save(order: Order): Promise<void>;            // persists the state the use case decided
  appendRevision(r: OrderRevision): Promise<void>;
  delete(t: TenantId, id: OrderId): Promise<boolean>;
}
```

Rules for port design (Fowler's Repository: "a collection-like interface for domain objects"):
- Method names speak the domain (`byId`, `save`, `appendRevision`), not SQL (`selectWhere`, `upsertRow`).
- Inputs and outputs are domain types. No `OrderRow`, no `$inferSelect`, no `SQL`, no `PgTransaction`.
- Return `null` for "absent"; the **use case** decides whether that is an `OrderNotFound` error.
- Read-model queries for screens (joins, aggregates, pagination) may get their own port
  (`OrdersQueries`) returning view types — CQRS-lite — instead of bloating the repository.

## 2. Repository implements the port, mapper converts

```ts
// modules/orders/infrastructure/orders.repository.ts
import { and, eq } from 'drizzle-orm';
import * as t from '../../../db/schema.js';
import type { Db } from '../../../db/client.js';
import type { OrdersRepository } from '../domain/ports.js';
import { toOrder } from './mappers.js';

export class DrizzleOrdersRepository implements OrdersRepository {
  constructor(private readonly db: Db) {}           // the root Db or a tx — see §4
  async byId(tenant, id) {
    const [row] = await this.db.select().from(t.orders)
      .where(and(eq(t.orders.tenantId, tenant), eq(t.orders.id, id)));
    return row ? toOrder(row) : null;
  }
  // …
}
```

```ts
// modules/orders/infrastructure/mappers.ts — the ONLY place that knows both shapes
export const toOrder = (row: OrderRow): Order => ({ id: row.id as OrderId, status: asOrderStatus(row.status), … });
export const toOrderRevision = (row: OrderRevisionRow): OrderRevision =>
  ({ …, snapshot: OrderSnapshot.parse(row.snapshotJson) });   // jsonb parsed at the boundary
```

- `text` columns holding enums are narrowed in the mapper; prefer a parse or an exhaustive
  check over a bare `as` cast for data written by older code.
- `Date` stays `Date` in the domain; ISO strings are a presenter concern.

## 3. No business rules in repositories

Smell: `OrdersRepository.update` decides that a changed address bumps the revision and writes
a snapshot. That is a **domain policy**. Target:

```ts
// domain/policies.ts
export function applyOrderPatch(order: Order, patch: OrderPatch): { next: Order; revised: boolean } { … }
// application/orders.service.ts
const { next, revised } = applyOrderPatch(current, patch);
await uow.run(async ({ orders }) => {
  await orders.save(next);
  if (revised) await orders.appendRevision(snapshotOf(next));
});
```

A repository may still make *storage* decisions: `onConflictDoNothing`, cascades, `returning()`,
choosing indexes, batching.

## 4. Transactions: Unit of Work port over `db.transaction`

The use case owns the transaction boundary, but must not see Drizzle. Pattern (as in Sentry's
"atomic repositories" article, adapted so `tx` doesn't reach the use case):

```ts
// modules/_shared/domain/unit-of-work.ts  (inner)
export interface UnitOfWork<R> { run<T>(work: (repos: R) => Promise<T>): Promise<T>; }

// modules/orders/infrastructure/orders.uow.ts  (outer)
export class DrizzleOrdersUow implements UnitOfWork<{ orders: OrdersRepository }> {
  constructor(private readonly db: Db) {}
  run<T>(work: (r: { orders: OrdersRepository }) => Promise<T>) {
    return this.db.transaction((tx) => work({ orders: new DrizzleOrdersRepository(tx) }));
  }
}
```

- Repositories take `Db` in the constructor and the same class serves both paths: with recent
  drizzle-orm versions the `tx` passed to `db.transaction` typechecks as `PostgresJsDatabase<typeof schema>`.
  Verify with `tsc` on your version before adding a separate `Tx` type.
- Throwing inside `work` rolls back (Drizzle rolls back on a rejected callback). Don't call
  `tx.rollback()` from application code — throw a `DomainError`.
- Nested `uow.run` → Drizzle savepoints; avoid unless you need partial rollback.
- Single-statement use cases don't need a UoW; use the plain repository.
- Two writes without a transaction (insert + snapshot) is exactly the bug class this pattern closes.

## 5. What stays in infrastructure

- `src/db/schema/` and row types are infrastructure; import them only in `infrastructure/`.
- Migrations are generated and applied by explicit commands (`drizzle-kit generate` → `migrate`), not on boot.
- Shared repositories exposed on the container become **port-typed** getters
  (`get ordersRepo(): OrdersRepository`), constructed with the Drizzle implementation.

## 6. Tests

| What | How | Suffix |
|---|---|---|
| Policies (`domain/`) | plain unit tests, no mocks | `*.test.ts` |
| Use cases (`application/`) | in-memory fakes of ports (`Map`-backed repository, fake UoW that just calls `work(repos)`) | `*.test.ts` |
| Drizzle repositories + mappers | real Postgres via Testcontainers | `*.it.test.ts` |
