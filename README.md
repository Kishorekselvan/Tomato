# Tomato Live

Production-style food delivery dispatch, rider assignment, live tracking, **Tomato Sense** delay intelligence, and **Tomato Intelligence Engine** customer support backend — built as a modular monolith with Node.js (ESM), Express, MongoDB Replica Set ACID transactions, Redis GEO/PubSub, BullMQ workers, Socket.IO, and an optional React + Vite operations dashboard.

## Features
- **JWT Auth & RBAC**: `CUSTOMER`, `RESTAURANT`, `RIDER`, `ADMIN` roles with bcrypt hashing, ownership enforcement, and Zod validation.
- **Order State Machine & Idempotency**: `PENDING_PAYMENT -> PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED` (+ policy-enforced `CANCELLED`), immutable `OrderEvent` audit log, and `Idempotency-Key` protection.
- **HMAC-SHA256 Payment Webhook**: Raw-body signature verification with `crypto.timingSafeEqual`, timestamp replay protection, event ID deduplication, and atomic `PENDING_PAYMENT -> PLACED` transition.
- **Transactional Outbox + BullMQ Workers**: Zero lost dispatch events; concurrent dispatch, delayed 30s offer expiry, notification fan-out, ETA calculation, and delay detection.
- **Concurrency-Safe Dispatch Engine**: MongoDB ACID transactions + partial unique indexes guarantee **zero double assignments** and **zero rider capacity violations** under parallel workers.
- **Redis GEO & Presence**: `GEOADD` / `GEOSEARCH` for nearest-rider lookup, 60-second online presence detection, and periodic MongoDB location snapshots.
- **Live Tracking & ETA**: Authenticated Socket.IO rooms (`order:<orderId>`) with `@socket.io/redis-adapter`, SSE stream (`GET /api/orders/:id/track`), and smoothed Haversine-detour ETA.
- **Tomato Sense**: Deterministic SLA delay detection (`RESTAURANT_PREPARATION_DELAY`, `RIDER_STATIONARY`, `TRAFFIC_DELAY`, `LONG_DISTANCE`, `RIDER_DISCONNECTED`) and explainable dispatch decisions.
- **Tomato Intelligence Engine (Customer Support)**: Deterministic, tool-driven support engine (`POST /api/support/ask`) with intent classification (`WHERE_IS_MY_ORDER`, `WHY_IS_MY_ORDER_LATE`, `WHEN_WILL_MY_ORDER_ARRIVE`, `WHAT_IS_MY_ORDER_STATUS`, `ORDER_TIMELINE`, `UNKNOWN`), ownership-verified tools (`getOrderStatus`, `getRiderLocation`, `getOrderETA`, `getOrderTimeline`, `getDelayReason`), fact validation, and grounded response generation — with **zero external LLM or AI API dependencies**.

## Tech Stack
Node.js 22 (ESM) · Express · MongoDB 8 (Replica Set) + Mongoose · Redis + ioredis · BullMQ · Socket.IO + Redis Adapter · Zod · Swagger/OpenAPI · Jest + Supertest · React + Vite · Docker & Docker Compose.

## Quick Start (Docker Compose)

1. Copy `.env.example` to `.env` (optional; `docker-compose.yml` provides working defaults):
   ```bash
   cp .env.example .env
   ```
2. Start all services (MongoDB replica set `rs0` initializes automatically via `mongo-init`):
   ```bash
   docker compose up --build
   ```
3. Verify health & Swagger UI:
   - API Health: `http://localhost:5000/health`
   - API Readiness: `http://localhost:5000/ready`
   - Swagger Docs: `http://localhost:5000/docs`
   - Operations Dashboard: `http://localhost:5173`

## Local Development (Without Docker)

### Prerequisites
- Node.js >= 22
- MongoDB running as a replica set (`rs0`) for transactions
- Redis >= 7

### Installation & Running
```bash
npm install
cp .env.example .env
# Start API and Worker in separate terminals:
npm run dev:api
npm run dev:worker

# Optional Ops Dashboard:
npm run web:install
npm run web:dev

# Optional seed data:
npm run seed
```

## API Documentation & Evaluation

- **Swagger UI**: `GET /docs` (OpenAPI JSON at `GET /docs.json`)
- **Evaluation Endpoint** (`ENABLE_EVAL_ENDPOINT=true`):
  ```bash
  curl -X POST http://localhost:5000/api/eval/actors \
    -H "Content-Type: application/json" \
    -d '{"riders":100,"restaurants":10,"customers":100,"near":{"lat":13.0827,"lng":80.2707},"rider_capacity":2}'
  ```
- **Payment Webhook Signing Example (Node.js)**:
  ```js
  import crypto from 'node:crypto';
  const rawBody = JSON.stringify({ id: 'event_123', type: 'payment.succeeded', data: { order_id: '...', amount: 450 } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac('sha256', 'whsec_aiopen_r2_test').update(`${t}.${rawBody}`).digest('hex');
  // Header: X-Signature: t=${t},v1=${v1}
  ```
- **Socket.IO Tracking**:
  Connect with `auth: { token: '<JWT>' }`, emit `order:subscribe` with `{ orderId }`, and listen for `order.snapshot`, `order.status.updated`, `rider.assigned`, `rider.location.updated`, `eta.updated`, `order.delayed`, and `order.delivered`.

## Testing, Simulator & Benchmark
```bash
# Automated Jest + Supertest suite (includes 100x100 critical race test)
npm test

# Delivery simulator (200 orders, 100 riders, capacity 2, 5s GPS pings)
npm run simulate -- --orders 200 --riders 100 --capacity 2

# 300-order / 100-rider / capacity-2 benchmark (120s target)
npm run benchmark
```

## Documentation
- [Architecture](docs/architecture.md)
- [API Contract](docs/api-contract.md)
- [Dispatch Algorithm & Concurrency](docs/dispatch-algorithm.md)
- [End-to-End Walkthrough](docs/walkthrough.md)

## Known Limitations
- Default ETA routing provider uses Haversine + configurable road detour factor (`ROUTE_DETOUR_FACTOR=1.35`); plug in an OSRM/Google Maps adapter via `etaService.routingProvider` for live traffic road-graph routing.
- MongoDB must run as a replica set (`rs0`) because multi-document ACID transactions are mandatory for dispatch and payment atomicity.
