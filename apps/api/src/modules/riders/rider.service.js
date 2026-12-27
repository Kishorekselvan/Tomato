import { ROLES, OFFER_STATUS } from '#shared/constants/index.js';
import { SOCKET_EVENTS, ROOMS } from '#shared/events/index.js';
import { env } from '../../config/env.js';
import { Errors } from '../../shared/errors.js';
import { haversineKm } from '../../shared/geo.js';
import {
  getRiderLocation,
  getRiderOrders,
  isOnline,
  getLastSeen,
  reconcileSingleRiderOrders,
  upsertRiderLocation,
} from '../../infrastructure/redis/geo.js';
import { publishRealtime } from '../../infrastructure/realtime/publisher.js';
import { riderRepository } from './rider.repository.js';
import { Offer } from '../dispatch/offer.model.js';
import { Order } from '../orders/order.model.js';
import { etaService } from '../tracking/eta.service.js';

export const riderService = {
  async getProfile(riderId) {
    const rider = await riderRepository.findById(riderId);
    if (!rider) throw Errors.notFound('Rider');
    const [loc, lastSeenMap] = await Promise.all([getRiderLocation(riderId), getLastSeen([riderId])]);
    const lastSeen = lastSeenMap.get(String(riderId)) ?? null;
    const online = isOnline(lastSeen);
    const locAgeSec = loc?.receivedAt ? Math.max(0, Math.round((Date.now() - loc.receivedAt) / 1000)) : null;
    return {
      id: String(rider._id),
      name: rider.name,
      status: rider.status,
      capacity: rider.capacity,
      active_orders: rider.activeOrders,
      reserved_slots: rider.reservedSlots,
      available_capacity: Math.max(0, rider.capacity - rider.activeOrders - rider.reservedSlots),
      online,
      last_seen: lastSeen ? new Date(lastSeen).toISOString() : null,
      location: online ? loc : null,
      location_stale: Boolean(loc && !online),
      location_age_sec: locAgeSec,
      stats: rider.stats,
    };
  },

  async updateLocation(actor, riderId, ping) {
    if (actor.role !== ROLES.ADMIN && actor.id !== String(riderId)) {
      throw Errors.forbidden('Only the authenticated rider can update their own location.', 'NOT_RESOURCE_OWNER');
    }

    const rider = await riderRepository.findById(riderId);
    if (!rider) throw Errors.notFound('Rider');

    const nowMs = Date.now();
    const pingTs = ping.timestamp ? new Date(ping.timestamp).getTime() : nowMs;

    if (nowMs - pingTs > env.LOCATION_MAX_AGE_SEC * 1000) {
      throw Errors.badRequest('STALE_LOCATION', 'Location ping timestamp is too old.');
    }
    if (pingTs - nowMs > env.LOCATION_MAX_FUTURE_SEC * 1000) {
      throw Errors.badRequest('FUTURE_LOCATION', 'Location ping timestamp is too far in the future.');
    }

    const prevLoc = await getRiderLocation(riderId);
    const { accepted, changed, duplicate, ts: latestTs } = await upsertRiderLocation(riderId, {
      lat: ping.lat,
      lng: ping.lng,
      heading: ping.heading,
      speed: ping.speed,
      ts: pingTs,
    });

    if (!accepted) {
      throw Errors.badRequest(
        'OUT_OF_ORDER_PING',
        `Location ping (${new Date(pingTs).toISOString()}) is older than latest recorded ping (${new Date(latestTs).toISOString()}).`,
      );
    }

    // Periodically persist a conditional snapshot in MongoDB (only if ts is newer).
    const lastSnapAt = rider.lastKnownLocation?.at ? new Date(rider.lastKnownLocation.at).getTime() : 0;
    if (changed && nowMs - lastSnapAt >= env.LOCATION_SNAPSHOT_INTERVAL_SEC * 1000) {
      riderRepository
        .updateLastKnownLocation(riderId, { lat: ping.lat, lng: ping.lng, at: new Date(nowMs), ts: pingTs })
        .catch(() => {});
    }

    // Fan out realtime location & ETA updates for active orders assigned to this rider.
    // MongoDB remains authoritative: compare actual membership when rider has active orders.
    const movedMeters = prevLoc ? haversineKm(prevLoc, ping) * 1000 : Infinity;
    let activeOrderIds = await getRiderOrders(riderId).catch(() => []);
    if (rider.activeOrders > 0) {
      const dbOrders = await Order.find(
        { assignedRiderId: riderId, status: { $in: ['READY', 'PICKED_UP'] } },
        { _id: 1 },
      ).lean();
      const mongoIds = dbOrders.map((o) => String(o._id));
      reconcileSingleRiderOrders(riderId, mongoIds).catch(() => {});
      activeOrderIds = mongoIds;
    }

    if (changed && activeOrderIds.length) {
      const orderRooms = activeOrderIds.map((oid) => ROOMS.order(oid));
      await publishRealtime([...orderRooms, ROOMS.OPS], SOCKET_EVENTS.RIDER_LOCATION_UPDATED, {
        riderId: String(riderId),
        orderIds: activeOrderIds,
        lat: ping.lat,
        lng: ping.lng,
        heading: ping.heading ?? null,
        speed: ping.speed ?? null,
        version: pingTs,
        pingTimestamp: new Date(pingTs).toISOString(),
      });

      if (movedMeters >= env.ETA_MIN_MOVE_METERS) {
        await Promise.all(
          activeOrderIds.map((oid) =>
            etaService.recalculateForOrder(oid, { lat: ping.lat, lng: ping.lng, speed: ping.speed, ts: pingTs }).catch(() => null),
          ),
        );
      }
    } else if (changed) {
      await publishRealtime(ROOMS.OPS, SOCKET_EVENTS.RIDER_LOCATION_UPDATED, {
        riderId: String(riderId),
        lat: ping.lat,
        lng: ping.lng,
        heading: ping.heading ?? null,
        speed: ping.speed ?? null,
        version: pingTs,
        pingTimestamp: new Date(pingTs).toISOString(),
      });
    }

    return {
      rider_id: String(riderId),
      lat: duplicate && prevLoc ? prevLoc.lat : ping.lat,
      lng: duplicate && prevLoc ? prevLoc.lng : ping.lng,
      online: true,
      duplicate,
      updated_at: new Date(latestTs).toISOString(),
    };
  },

  async listPendingOffers(actor, riderId) {
    if (actor.role !== ROLES.ADMIN && actor.id !== String(riderId)) {
      throw Errors.forbidden('You can only view your own offers.', 'NOT_RESOURCE_OWNER');
    }
    const now = new Date();
    const offers = await Offer.find({
      riderId,
      status: OFFER_STATUS.PENDING,
      expiresAt: { $gt: now },
    })
      .sort({ createdAt: -1 })
      .lean();

    // Exact required contract: { offers: [{ offer_id, order_id }] }
    return {
      offers: offers.map((o) => ({
        offer_id: String(o._id),
        order_id: String(o.orderId),
      })),
    };
  },
};
