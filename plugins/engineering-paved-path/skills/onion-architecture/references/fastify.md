# Fastify 5 — the delivery adapter

Fastify is a **mechanism**: it turns HTTP into calls on use cases and results back into HTTP.
Everything Fastify-specific stays in `modules/<f>/http/`, `modules/<f>/index.ts` and the app root.
For general Fastify usage (hooks, logging, schemas, performance) see skill `fastify-best-practices`.

## 1. Thin handlers

A handler has exactly four steps:

```ts
app.put('/orders/:id', { schema: { params: IdParams, body: UpdateOrderBody, response: { 200: OrderDto } } },
  async (req) => {
    const { tenantId } = await getContext(auth, req);               // 1. context
    const order = await orders.update(tenantId, req.params.id,      // 2. one use case,
      toUpdateOrderCommand(req.body));                             //    plain values
    return presentOrder(order);                                     // 3. present
  });                                                               // 4. errors → handler
```

Not allowed in a handler: `container.db`, Drizzle, SDK calls, loops over business rules,
calling two use cases and combining results (make that one use case), `if (!x) throw new NotFoundError()`
in new code (the use case throws `OrderNotFound`).

## 2. Nothing Fastify crosses inward

- Never pass `req`, `reply`, `FastifyInstance`, `FastifyBaseLogger` to a service.
- `getContext(auth, req)` (in `_shared/context.ts`) is a delivery helper: it reads the request
  and returns `{ tenantId, userId }` — pass those strings on. Give it the `AuthProvider` port,
  not the container.
- Logging from application code goes through a small `Logger` port (or return data and let
  the route log), not `app.log`.

## 3. Validation and serialization at the edge

- Request: `schema: { params, querystring, body }` with Zod via `fastify-type-provider-zod`
  (match its major to your Zod major: v4.x pairs with Zod 3, v5+ requires Zod 4).
  `validatorCompiler` / `serializerCompiler` are registered once in the app root.
- Response: declare `response: { 200: Contract }` for new routes — the serializer checks that
  the presenter output matches the transport contract; a mismatch becomes a logged 500
  (`isResponseSerializationError` branch in the error handler), never a leaked object.
- Map body → command in `http/` (snake_case DTO → camelCase domain input). The service never
  sees `shipping_address`-style DTO keys.

## 4. Errors: domain codes, one HTTP mapping

```ts
// modules/_shared/domain/errors.ts  (inner — no HTTP)
export abstract class DomainError extends Error {
  abstract readonly code: string;
  constructor(message: string, readonly details?: unknown) { super(message); this.name = new.target.name; }
}
// modules/orders/domain/errors.ts
export class OrderNotFound extends DomainError { readonly code = 'order_not_found'; }

// platform/errors.ts (delivery) — the only place that knows statuses
export const DOMAIN_STATUS: Record<string, number> = { order_not_found: 404, order_already_shipped: 409 };
// app.ts setErrorHandler: if (err instanceof DomainError) reply.status(DOMAIN_STATUS[err.code] ?? 400) …
```

Keep one error envelope (e.g. `{ error: { code, message, details } }`) and the
Zod/serialization branches. An HTTP-aware `AppError(code, message, statusCode)` may remain for
delivery-layer code and legacy modules during migration.

## 5. One module = one encapsulated plugin built by a factory

```ts
// modules/orders/index.ts — composition for this module
import type { FastifyPluginAsync } from 'fastify';
export default (async (app) => {
  const c = app.container;                     // allowed here: this file IS composition
  const service = new OrdersService({ orders: c.ordersRepo, uow: c.ordersUow, payments: () => c.payments() });
  await app.register(ordersRoutes, { service, auth: c.auth });
}) satisfies FastifyPluginAsync;
```

- Register modules statically in one `modules/index.ts` (explicit beats autoload).
- Routes receive `{ service, auth }` via plugin options; they don't touch `app.container`.
- Fastify encapsulation: decorators/hooks registered inside a module plugin stay inside it.
  Don't wrap module plugins with `fastify-plugin` (that leaks them to the root); only the app
  root decorates `container`.

## 6. SSE and long-running work

- SSE routes are delivery. The use case publishes through a `RunEvents` port
  (`publish(runId, event)`); the SSE route subscribes to the in-memory bus that implements it.
- Kicking off work (an in-process launch or `JobRunner.enqueue`) is done by the use case via a
  `JobScheduler`/`RunLauncher` port; the infrastructure implementation owns the `.catch` that
  records failures.
