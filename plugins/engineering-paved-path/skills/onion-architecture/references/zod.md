# Zod — parse at the boundary, trust inside

Zod is a **boundary tool**. The core works with types that are already proven valid.
Principle: "Parse, don't validate" (Alexis King) — turn untrusted input into a precise type
once, where it enters, instead of re-checking it all over the core. For Zod API usage see skill
`zod`. Check which Zod major your project pins (3 or 4) before copying examples.

## Where untrusted data enters — and who parses it

| Entry point | Parsed in | With |
|---|---|---|
| HTTP request params/query/body | `http/schemas.ts`, attached to the route `schema` | fastify-type-provider-zod |
| HTTP response (our own output) | route `schema.response` | serializer compiler (guards against leaking extra fields) |
| jsonb / loosely-typed DB columns | `infrastructure/mappers.ts` | contract schema (e.g. `OrderSnapshot.parse`) |
| LLM structured output | the LLM adapter or pure core | Zod → JSON Schema + repair |
| Third-party API / SDK responses we don't fully trust | `src/adapters/<name>/` | adapter-local schema or explicit mapping |
| env / config | the config loader | config schema |
| local secrets file | the secrets adapter | (never log the values) |

After that point, functions take typed values and **do not call `.parse` again**.

## Domain types are plain TypeScript

```ts
// modules/orders/domain/types.ts
import type { OrderStatus, Currency } from '@app/contracts'; // type-only reuse of vocabulary
export type OrderId = string & { readonly __brand: 'OrderId' };
export interface Order {
  id: OrderId; tenantId: TenantId; status: OrderStatus; currency: Currency;
  totalCents: number; shippingAddress: Address; revision: number;
}
```

- No `import { z } from 'zod'` in `domain/` — domain never runs Zod.
- Invariants that must hold for every instance (non-empty name, positive revision) are enforced
  by a factory/policy in `domain/` with plain code, and by the HTTP schema at the edge.
- Branded ids are optional; use them where mixing ids is a real risk.

## Contracts vs domain

Transport contracts describe the **API** (often `snake_case`), shared with the client. They
change when the UI needs change. The domain changes when business rules change. Keep them separate:

- `http/presenter.ts`: `presentOrder(o: Order): OrderDto` (domain → contract).
- `http/` command mapping: `toUpdateOrderCommand(body): OrderPatch` (contract → domain input).
- If contracts are copied into several packages instead of shared, change every copy together.

## Errors

- A failed parse at the HTTP edge is handled by the error handler (validation error → 422/400).
- A failed parse in a mapper means **our own stored data is corrupt** — let it throw (500 + log),
  don't convert it into a validation error for the user.
- Don't use Zod errors as business errors; throw a `DomainError`.
