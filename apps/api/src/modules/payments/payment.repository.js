import { Payment } from './payment.model.js';

export const paymentRepository = {
  findByEventId: (eventId, session) => Payment.findOne({ eventId }, null, { session }).lean(),
  findSucceededByOrderId: (orderId, session) =>
    Payment.findOne({ orderId, status: 'SUCCEEDED' }, null, { session }).lean(),
  create: (doc, session) => Payment.create([doc], { session }).then(([p]) => p),
};
