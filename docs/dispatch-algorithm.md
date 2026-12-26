# Dispatch Algorithm & Concurrency Control

## Sequence Diagram

```mermaid
sequenceDiagram
    participant R as Restaurant
    participant API as Express API
    participant DB as MongoDB (Replica Set)
    participant OB as Outbox Poller
    participant Q as BullMQ
    participant W as Dispatch Worker
    participant RD as Redis GEO
    participant D as Rider

    R->>API: POST /api/orders/:id/status { READY }
    API->>DB: Tx: Order->READY + OrderEvent + OutboxEvent(DISPATCH_REQUESTED)
    DB-->>API: Commit
    API-->>R: 200 OK
    OB->>DB: Claim PENDING outbox events
    OB->>Q: Enqueue dispatch job (deterministic jobId)
    W->>Q: Consume dispatch job
    W->>RD: GEOSEARCH nearby riders + ZMSCORE presence
    W->>DB: Tx: Reserve rider slot + Insert PENDING Offer + Set order.activeOfferId
    DB-->>W: Commit
    W->>Q: Enqueue OFFER_EXPIRY delayed job (30s) + Notify Rider via Socket.IO
    alt Rider accepts before expiresAt
        D->>API: POST /api/riders/:id/offers/:offerId/accept
        API->>DB: Tx: Verify PENDING & expiresAt > now, reservedSlots->activeOrders, Order.assignedRiderId=riderId
        DB-->>API: Commit
        API-->>D: 200 OK
    else Rider rejects or 30s expires
        W->>DB: Tx: Offer->EXPIRED (if reservationReleasedAt==null), reservedSlots-1, Order.activeOfferId=null, Outbox(DISPATCH_REQUESTED)
        DB-->>W: Commit
    end
```

## How Double Assignment Is Prevented
1. **Partial Unique Index on Offers**:
   - `uniq_pending_offer_per_order`: `{ orderId: 1 }` with `partialFilterExpression: { status: 'PENDING' }` guarantees at most **one** active offer per order.
   - `uniq_accepted_offer_per_order`: `{ orderId: 1, status: 1 }` with `partialFilterExpression: { status: 'ACCEPTED' }` guarantees at most **one** accepted offer per order.
2. **Conditional Atomic Updates inside ACID Transactions**:
   - Offer creation updates `Order` only if `{ _id, status: 'READY', assignedRiderId: null, activeOfferId: null }`.
   - Rider capacity reservation updates `Rider` only if `{ _id, status: 'ACTIVE', $expr: { $lt: [{ $add: ['$activeOrders', '$reservedSlots'] }, '$capacity'] } }`.
   - Offer acceptance converts `reservedSlots` -> `activeOrders` and binds `assignedRiderId` in a single MongoDB transaction.

## How Late Acceptance Is Rejected
- `offer.expiresAt` in MongoDB is the **authoritative** source of truth.
- `acceptOffer` checks `expiresAt > now` both before and inside the `findOneAndUpdate` filter (`expiresAt: { $gt: now }`).
- Even if the BullMQ delayed expiry job has not yet run, any acceptance after `expiresAt` is immediately rejected with **HTTP 409 (`OFFER_EXPIRED`)**.
- Expiry releases capacity **at most once** by conditioning on `reservationReleasedAt: null` and `reservationConvertedAt: null`.
