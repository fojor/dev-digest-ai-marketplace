# Examples — bad → good

Bad snippets show common shapes found in legacy Node backends; good snippets show the target
shape. They are sketches, not copy-paste-ready code. The running example is an `orders` module.

## 1. Service builds its own repository and holds the container

```ts
// ✘ modules/orders/service.ts
export class OrdersService {
  private repo: OrdersRepository;
  constructor(private container: Container) {
    this.repo = new OrdersRepository(container.db);     // concrete Drizzle class, built in the core
  }
  async quoteShipping(carrier: Carrier) {
    const gw = await this.container.shipping(carrier);  // reaches into the service locator
    …
  }
}
```

```ts
// ✔ modules/orders/application/orders.service.ts
export interface OrdersDeps {
  orders: OrdersRepository;                             // port from ../domain/ports.ts
  uow: UnitOfWork<{ orders: OrdersRepository }>;
  shippingFor: (c: Carrier) => Promise<ShippingGateway>;
}
export class OrdersService {
  constructor(private readonly d: OrdersDeps) {}
  async quoteShipping(carrier: Carrier, parcel: Parcel): Promise<Quote[]> {
    try { return await (await this.d.shippingFor(carrier)).quote(parcel); } catch { return []; }
  }
}

// ✔ modules/orders/index.ts — wiring lives here
const service = new OrdersService({
  orders: c.ordersRepo, uow: c.ordersUow, shippingFor: (p) => c.shipping(p),
});
```

Why: the dependencies are visible in the type, the service is unit-testable with three fakes,
and only the composition root knows about Drizzle.

## 2. Business rule hidden in the repository, two writes without a transaction

```ts
// ✘ modules/orders/repository.ts
async update(tenantId, id, patch) {
  const existing = await this.getById(tenantId, id);
  const revised = isMaterialChange(existing, patch);              // business decision
  const nextRevision = revised ? existing.revision + 1 : existing.revision;
  const [row] = await this.db.update(t.orders).set({ …, revision: nextRevision }) … ;
  if (revised && row) await this.snapshotRevision(row, nextRevision);   // 2nd write, no tx
  return row;
}
```

```ts
// ✔ modules/orders/domain/policies.ts — pure, unit-tested
export function applyOrderPatch(order: Order, patch: OrderPatch): { next: Order; revised: boolean } {
  const changed = isMaterialChange(order, patch);
  const next = { ...order, ...definedOnly(patch), revision: changed ? order.revision + 1 : order.revision };
  return { next, revised: changed };
}

// ✔ modules/orders/application/orders.service.ts
async update(tenant: TenantId, id: OrderId, patch: OrderPatch): Promise<Order> {
  return this.d.uow.run(async ({ orders }) => {
    const current = await orders.byId(tenant, id);
    if (!current) throw new OrderNotFound(`Order ${id} not found`);
    const { next, revised } = applyOrderPatch(current, patch);
    await orders.save(next);
    if (revised) await orders.appendRevision(snapshotOf(next));
    return next;
  });
}
```

## 3. Route talks to the database

```ts
// ✘ modules/invoices/routes.ts
app.get('/customers/:id/invoices', async (req) => {
  const rows = await app.container.db.select().from(t.invoices).where(…);   // SQL in delivery
  return rows.map(…);
});
```

```ts
// ✔ http/routes.ts → application → port → infrastructure
app.get('/customers/:id/invoices', { schema: { params: IdParams, response: { 200: InvoiceList } } },
  async (req) => {
    const { tenantId } = await getContext(auth, req);
    return presentInvoices(await invoices.listForCustomer(tenantId, req.params.id));
  });
```

## 4. Row type leaking out; DTO built from the row

```ts
// ✘ modules/orders/helpers.ts — Drizzle row → API DTO in one jump, used by the service
export function toOrderDto(row: OrderRow): OrderDto { return { …, shipping_address: row.shippingAddress, status: row.status as OrderStatus }; }
```

```ts
// ✔ infrastructure/mappers.ts      row → domain   (knows Drizzle)
export const toOrder = (row: OrderRow): Order => ({ id: row.id as OrderId, shippingAddress: row.shippingAddress, status: asOrderStatus(row.status), … });
// ✔ http/presenter.ts              domain → contract   (knows the API)
export const presentOrder = (o: Order): OrderDto => ({ id: o.id, shipping_address: o.shippingAddress, status: o.status, … });
```

The service signature becomes `Promise<Order>` (domain), never `OrderRow` and never the
transport contract.

## 5. "Not found" as `undefined` + hand-made 404 in every route

```ts
// ✘ routes.ts (repeated in every handler)
const order = await service.get(tenantId, req.params.id);
if (!order) throw new NotFoundError('Order not found');
```

```ts
// ✔ use case throws a domain error; one handler maps it
// domain/errors.ts
export class OrderNotFound extends DomainError { readonly code = 'order_not_found'; }
// platform/errors.ts
export const DOMAIN_STATUS = { order_not_found: 404 } as const;
// route
return presentOrder(await service.get(tenantId, req.params.id));
```

Keep the status and envelope clients see (`404`, `{ error: { code, message } }`). Before
switching a generic code like `not_found` to a specific one, search the clients for code that
branches on the old value.

## 6. Domain importing outward

```ts
// ✘ modules/orders/domain/policies.ts
import { z } from 'zod';                                   // runtime Zod in domain
import type { OrderRow } from '../../../db/rows.js';       // infrastructure type
import { NotFoundError } from '../../../platform/errors.js'; // HTTP-aware error
```

```ts
// ✔
import type { OrderStatus } from '@app/contracts';         // type-only shared vocabulary
import type { Order, OrderPatch } from './types.js';
import { DomainError } from '../../_shared/domain/errors.js';
```
