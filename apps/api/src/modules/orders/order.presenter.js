const id = (v) => (v ? String(v) : null);

/** Public JSON representation of an order (always contains id, status and total). */
export function presentOrder(o) {
  return {
    id: String(o._id),
    status: o.status,
    total: o.total,
    currency: o.currency,
    customer_id: id(o.customerId),
    restaurant_id: id(o.restaurantId),
    rider_id: id(o.assignedRiderId),
    active_offer_id: id(o.activeOfferId),
    items: (o.items || []).map((i) => ({ name: i.name, price: i.price, quantity: i.quantity, menu_item_id: i.menuItemId })),
    pickup_location: o.pickupLocation,
    delivery_location: o.deliveryLocation,
    eta_minutes: o.eta?.minutes ?? null,
    promised_delivery_at: o.promisedDeliveryAt ?? null,
    timeline: {
      placed_at: o.placedAt ?? null,
      accepted_at: o.acceptedAt ?? null,
      ready_at: o.readyAt ?? null,
      assigned_at: o.assignedAt ?? null,
      picked_up_at: o.pickedUpAt ?? null,
      delivered_at: o.deliveredAt ?? null,
      cancelled_at: o.cancelledAt ?? null,
    },
    cancel_reason: o.cancelReason ?? null,
    created_at: o.createdAt,
    updated_at: o.updatedAt,
  };
}

export function presentOrderEvent(e) {
  return {
    id: String(e._id),
    type: e.type,
    from: e.from,
    to: e.to,
    actor_role: e.actor?.role,
    reason: e.reason,
    data: e.data ?? null,
    at: e.at,
  };
}
