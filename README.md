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
- **Tomato Intelligence Engine (Customer Support)**: Gemini-powered (`@google/genai`) conversational support (`POST /api/support/ask`) with genuine AI function calling over ownership-verified backend tools (`getOrderStatus`, `getRiderLocation`, `getOrderETA`, `getOrderTimeline`, `getDelayReason`), multi-turn server-side conversation history, strict allowlist/argument validation, and safe fallback when Gemini is disabled or unavailable.

## Gemini AI Customer Support & Delay Classification

### 1. Creating a Gemini API Key (Google AI Studio)
1. Open [Google AI Studio](https://aistudio.google.com/apikey) and sign in with your Google account.
2. Click **Create API Key**, select or create a Google Cloud project, and copy the generated key.
3. Never commit the key to Git or expose it in `apps/web` / GitHub Pages environment variables.

### 2. Environment Variables (Backend Only)
```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.8-flash
GEMINI_ENABLED=true
GEMINI_TIMEOUT_MS=15000
GEMINI_MAX_TOOL_ITERATIONS=5
```
Set `GEMINI_ENABLED=false` (or omit `GEMINI_API_KEY`) to disable Gemini calls while keeping `POST /api/support/ask` safely operational with verified order status fallback.

### 3. How Tool Calling Works
1. `POST /api/support/ask` authenticates the JWT user (`CUSTOMER` or `ADMIN`) and verifies order ownership before any Gemini call.
2. Gemini receives the question, bounded server-side conversation history (`conversation_id` scoped per `actorId + orderId`), and the 5 allowlisted `FunctionDeclaration` schemas.
3. Gemini requests only the backend tools needed (`getOrderStatus`, `getRiderLocation`, `getOrderETA`, `getOrderTimeline`, `getDelayReason`), which execute exclusively on the server against MongoDB/Redis.
4. `GET /api/analytics/orders/:id/delay/ai` (Admin) classifies Tomato Sense telemetry into structured JSON (`delay_detected`, `delay_category`, `explanation`, `evidence`, `confidence`) without manufacturing evidence.

### 4. Testing AI Support
```bash
# Unit tests with mocked Gemini client (12 cases)
NODE_ENV=test JWT_SECRET=test-jwt-secret-must-be-at-least-32-chars WEBHOOK_SECRET=whsec_test_secret_12345 \
  node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --forceExit apps/api/tests/gemini.support.test.js

# Optional live Gemini integration test (requires real GEMINI_API_KEY)
GEMINI_API_KEY=your_key node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --forceExit apps/api/tests/gemini.live.test.js
```

### 5. Deploying on Render (API Service)
In your Render API service **Environment** settings, add:
- `GEMINI_API_KEY` = your Google AI Studio API key (marked as secret)
- `GEMINI_MODEL` = `gemini-3.8-flash`
- `GEMINI_ENABLED` = `true`

Do **not** add `GEMINI_API_KEY` to GitHub Pages / `apps/web` build variables.

## Tech Stack
Node.js 22 (ESM) · Express · MongoDB 8 (Replica Set) + Mongoose · Redis + ioredis · BullMQ · Socket.IO + Redis Adapter · Zod · Swagger/OpenAPI · Jest + Supertest · React + Vite · Docker & Docker Compose.

## Quick Start (Docker Compose)

1. Copy `.env.example` to `.env` and set strong secrets (`MONGO_ROOT_USER`, `MONGO_ROOT_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET` >= 32 chars, `WEBHOOK_SECRET`):
   ```bash
   cp .env.example .env
   ```
2. Start all services (MongoDB replica set `rs0` with auth & keyfile initializes automatically via `mongo-init`; MongoDB and Redis stay on the private Docker network):
   ```bash
   docker compose up --build
   ```
   For local development with loopback-only database port bindings (`127.0.0.1:27017` and `127.0.0.1:6379`):
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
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
# Isolated Docker test infrastructure (mongo-test rs0 + redis-test)
npm run test:infra:up
npm run test:docker     # runs full Jest suite inside dedicated test-runner container
npm run test:infra:down

# Or run Jest directly against local MongoDB rs0 + Redis:
npm test
npm run test:race       # race, concurrency & reliability suites

# Delivery simulator (200 orders, 100 riders, capacity 2, 5s GPS pings)
npm run simulate -- --orders 200 --riders 100 --capacity 2

# 300-order / 100-rider / capacity-2 benchmark (120s target, isolated synthetic data)
npm run benchmark
```

## Initial Administrator Seeding
`npm run seed` is restricted to non-production environments by default and reads `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` from the environment (never printing credentials or tokens). To seed in production, set `ALLOW_PRODUCTION_SEED=true` and `SEED_ADMIN_PASSWORD` (>= 12 chars) explicitly.

## Documentation
- [Architecture](docs/architecture.md)
- [API Contract](docs/api-contract.md)
- [Dispatch Algorithm & Concurrency](docs/dispatch-algorithm.md)
- [End-to-End Walkthrough](docs/walkthrough.md)

## Known Limitations
- Default ETA routing provider uses Haversine + configurable road detour factor (`ROUTE_DETOUR_FACTOR=1.35`); plug in an OSRM/Google Maps adapter via `etaService.routingProvider` for live traffic road-graph routing.
- MongoDB must run as a replica set (`rs0`) because multi-document ACID transactions are mandatory for dispatch and payment atomicity.
