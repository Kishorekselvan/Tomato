# Tomato Live — Architecture

Tomato Live is a **modular monolith** with an Express API gateway and a separately running BullMQ background worker process sharing domain modules, MongoDB models, and Redis infrastructure.

## High-Level Topology

```text
CLIENTS (Customers, Restaurants, Riders, Ops Dashboard)
   │  REST (HTTPS/JSON) + Socket.IO + SSE
   ▼
EXPRESS API GATEWAY (apps/api/src/server.js)
   ├── Auth & RBAC (JWT + bcrypt + ownership checks)
   ├── Orders & State Machine (ACID transitions + Outbox)
   ├── Payments (HMAC-SHA256 raw-body webhook + deduplication)
   ├── Riders & Location (Redis Lua atomic GEOADD/ZADD/HSET/LPUSH + presence)
   ├── Tracking & ETA (Socket.IO Redis adapter + SSE buffered snapshot + monotonic ETA)
   ├── Tomato Sense (Cursor-paginated deterministic delay intelligence)
   ├── AI Support (Model-driven function calling + deterministic fallback)
   └── Evaluation Harness (/api/eval/actors)
   │
   ├──────────────────────────┬──────────────────────────┐
   ▼                          ▼                          ▼
MONGODB (Replica Set rs0)   REDIS (GEO + Presence)     BULLMQ QUEUES
- Source of truth           - GEO index & presence     - dispatch
- ACID transactions         - Pub/Sub realtime         - offer-expiry
- Transactional Outbox      - Socket.IO adapter        - payment / eta / delay
   │                                                     │
   └──────────────────────────┬──────────────────────────┘
                              ▼
BACKGROUND WORKERS (apps/worker/src/worker.js)
   ├── Dispatch Processor (concurrent)
   ├── Offer Expiry Processor (delayed jobs + sweeper)
   ├── Outbox Poller (250ms batch claim)
   ├── Notification Processor (Pub/Sub -> Socket.IO + SSE)
   ├── ETA Processor
   └── Tomato Sense Delay Scanner
```

## Source of Truth vs. Ephemeral State

- **MongoDB (Source of Truth)**: Users, Customers, Restaurants, Riders (capacity ledger), Orders, OrderEvents (immutable), Payments, Offers, DelayAlerts, and OutboxEvents.
- **Redis (Speed & Realtime)**: Rider `GEOSEARCH` index (`tomato:riders:geo`), 60s presence ZSET (`tomato:riders:presence`), latest GPS ping hash & trail list, Socket.IO Redis adapter, Pub/Sub fan-out (`tomato:realtime`), and BullMQ queues.
- **Never Redis-only for correctness**: Even if Redis has stale data or multiple workers run concurrently, MongoDB transactions and partial unique indexes enforce zero double assignments and zero capacity violations.
