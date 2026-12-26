# Tomato Live — End-to-End Walkthrough

1. **Start Infrastructure & Services**:
   ```bash
   docker compose up --build
   ```
   MongoDB replica set `rs0`, Redis, API (`:5000`), Worker, and Ops Web Dashboard (`:5173`) start automatically.

2. **Provision Actors (Eval Endpoint)**:
   ```bash
   curl -X POST http://localhost:5000/api/eval/actors \
     -H "Content-Type: application/json" \
     -d '{"riders":10,"restaurants":2,"customers":5,"near":{"lat":13.0827,"lng":80.2707},"rider_capacity":2}'
   ```

3. **Create Order (Idempotent)**:
   `POST /api/orders` with `Authorization: Bearer <customer_token>` and `Idempotency-Key: order-1`.
   Order is created in `PENDING_PAYMENT`.

4. **Simulate Payment Webhook**:
   Sign `<t>.<raw_body>` with HMAC-SHA256 using `whsec_aiopen_r2_test` and `POST /api/payments/webhook`.
   Order transitions atomically to `PLACED`.

5. **Restaurant Accepts & Marks Ready**:
   `POST /api/orders/:id/status` with `{ "status": "ACCEPTED" }`, then `{ "status": "READY" }`.
   The transactional outbox enqueues a BullMQ `dispatch` job.

6. **Rider Polls & Accepts Offer**:
   `GET /api/riders/:id/offers` returns `{ "offers": [{ "offer_id": "...", "order_id": "..." }] }`.
   `POST /api/riders/:id/offers/:offerId/accept` assigns the rider atomically.

7. **Live Tracking, ETA & Delivery**:
   Rider sends GPS pings to `POST /api/riders/:id/location` every 5s.
   Customers receive `rider.location.updated` and `eta.updated` on Socket.IO room `order:<id>` or SSE `GET /api/orders/:id/track`.
   Rider transitions order to `PICKED_UP` and `DELIVERED`.
