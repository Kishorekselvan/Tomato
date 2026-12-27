# Tomato Live — API Contract

All errors follow:
```json
{
  "success": false,
  "error": {
    "code": "INVALID_ORDER_TRANSITION",
    "message": "This order transition is not permitted."
  }
}
```

## Health & Docs
- `GET /health` — Liveness probe
- `GET /ready` — Readiness probe (MongoDB + Redis)
- `GET /docs` — Swagger UI
- `GET /docs.json` — OpenAPI 3.0 JSON

## Authentication & Users
- `POST /api/auth/register` — Register `CUSTOMER`, `RESTAURANT`, or `RIDER`
- `POST /api/auth/login` — Authenticate and obtain JWT
- `GET /api/users/me` — Authenticated user profile
- `GET /api/customers/me`, `PATCH /api/customers/me` — Customer profile
- `GET /api/restaurants`, `GET /api/restaurants/:id`, `PATCH /api/restaurants/:id`, `GET /api/restaurants/:id/orders`

## Orders & Tracking
- `POST /api/orders` — Create order in `PENDING_PAYMENT` (supports `Idempotency-Key` header)
- `GET /api/orders/:id` — Get order (`{ id, status, total, ... }`)
- `GET /api/orders/:id/timeline` — Immutable order event history
- `GET /api/orders/:id/track` — Live SSE tracking stream (accepts `Authorization: Bearer` or `?token=`)
- `POST /api/orders/:id/status` — State machine transition (`ACCEPTED`, `READY`, `PICKED_UP`, `DELIVERED`, `CANCELLED`)

## Payments
- `POST /api/payments/webhook` — HMAC-SHA256 (`X-Signature: t=<unix>,v1=<hex>`) signed webhook; transitions `PENDING_PAYMENT -> PLACED`.

## Riders & Dispatch
- `GET /api/riders/:id` — Rider profile & capacity
- `POST /api/riders/:id/location` — Ingest GPS ping into Redis GEO + presence
- `GET /api/riders/:id/offers` — Returns `{ "offers": [{ "offer_id": "...", "order_id": "..." }] }`
- `POST /api/riders/:id/offers/:offerId/accept` — Atomic offer acceptance (409 if expired)
- `POST /api/riders/:id/offers/:offerId/reject` — Reject offer & release capacity

## Tomato Intelligence Engine & Tomato Sense
- `POST /api/support/ask` — Deterministic tool-driven customer support (`{ question, order_id }`) returning `{ success, intent, answer, order_id, facts, tools_used, generated_at }`
- `GET /api/analytics/overview` — Operations dashboard overview (`ADMIN`)
- `GET /api/analytics/orders/:id/delay` — Tomato Sense delay report (`ADMIN`)
- `POST /api/analytics/delays/scan` — Trigger active order delay scan (`ADMIN`)

## Evaluation
- `POST /api/eval/actors` — Provision riders, restaurants, customers with JWTs & Redis GEO (`ENABLE_EVAL_ENDPOINT=true`)
