import crypto from 'node:crypto';
import { ORDER_STATUS, PAYMENT_STATUS, SYSTEM_ACTOR } from '#shared/constants/index.js';
import { OUTBOX_EVENTS } from '#shared/events/index.js';
import { env } from '../../config/env.js';
import { runInTransaction } from '../../config/database.js';
import { Errors } from '../../shared/errors.js';
import { recordOutbox, publishSoon } from '../../infrastructure/events/outbox.service.js';
import { orderRepository } from '../orders/order.repository.js';
import { orderStateMachine } from '../orders/order.stateMachine.js';
import { paymentRepository } from './payment.repository.js';

/**
 * Parses `X-Signature: t=<unix seconds>,v1=<hex>` and verifies HMAC-SHA256(secret, `${t}.${rawBody}`)
 * using `crypto.timingSafeEqual`. Rejects forged signatures and expired/replayed timestamps.
 */
export function verifyWebhookSignature({ header, rawBody, secret = env.WEBHOOK_SECRET, toleranceSec = env.WEBHOOK_TOLERANCE_SEC, nowSec = Math.floor(Date.now() / 1000) }) {
  if (!header || typeof header !== 'string') {
    throw Errors.unauthorized('Missing X-Signature header.', 'MISSING_SIGNATURE');
  }
  const parts = Object.fromEntries(
    header
      .split(',')
      .map((p) => p.trim().split('='))
      .filter(([k, v]) => k && v),
  );
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1 || !/^[a-f0-9]{64}$/i.test(v1)) {
    throw Errors.unauthorized('Malformed X-Signature header.', 'INVALID_SIGNATURE');
  }

  if (Math.abs(nowSec - t) > toleranceSec) {
    throw Errors.unauthorized('Webhook timestamp is expired or too far in the future.', 'EXPIRED_WEBHOOK_TIMESTAMP');
  }

  const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const expectedHex = crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');

  const sigBuf = Buffer.from(v1, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw Errors.unauthorized('Invalid webhook signature.', 'INVALID_SIGNATURE');
  }
}

export function signWebhookPayload(rawBody, timestampSec = Math.floor(Date.now() / 1000), secret = env.WEBHOOK_SECRET) {
  const payload = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
  const sig = crypto.createHmac('sha256', secret).update(`${timestampSec}.${payload}`).digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

export const paymentService = {
  async handleWebhook({ signatureHeader, rawBody, event, signatureVerified = false }) {
    if (!signatureVerified) {
      verifyWebhookSignature({ header: signatureHeader, rawBody });
    }

    const { id: eventId, type, data } = event;
    const orderId = data.order_id;
    const currency = (data.currency || env.PAYMENT_CURRENCY).toUpperCase();

    // Fast path idempotency check
    const existingEvent = await paymentRepository.findByEventId(eventId);
    if (existingEvent) {
      return {
        received: true,
        duplicate: true,
        event_id: eventId,
        order_id: String(existingEvent.orderId),
        status: existingEvent.status,
      };
    }

    try {
      const result = await runInTransaction(async (session) => {
        const dupInTx = await paymentRepository.findByEventId(eventId, session);
        if (dupInTx) {
          return { duplicate: true, payment: dupInTx, outbox: [] };
        }

        const order = await orderRepository.findById(orderId, session);
        if (!order) {
          throw Errors.notFound('Order', 'ORDER_NOT_FOUND');
        }

        if (currency !== (order.currency || env.PAYMENT_CURRENCY).toUpperCase()) {
          throw Errors.unprocessable('CURRENCY_MISMATCH', `Expected currency ${order.currency}, got ${currency}.`);
        }

        if (Math.abs(data.amount - order.total) > 0.01) {
          throw Errors.unprocessable('AMOUNT_MISMATCH', `Payment amount ${data.amount} does not match order total ${order.total}.`);
        }

        if (type === 'payment.failed') {
          const payment = await paymentRepository.create(
            { orderId: order._id, eventId, amount: data.amount, currency, status: PAYMENT_STATUS.FAILED },
            session,
          );
          const ob = await recordOutbox(session, {
            type: OUTBOX_EVENTS.PAYMENT_FAILED,
            aggregateType: 'Payment',
            aggregateId: payment._id,
            payload: { orderId: String(order._id), eventId, amount: data.amount },
          });
          return { duplicate: false, payment, outbox: [ob] };
        }

        // payment.succeeded
        const alreadyPaid = await paymentRepository.findSucceededByOrderId(order._id, session);
        if (alreadyPaid || order.status !== ORDER_STATUS.PENDING_PAYMENT) {
          throw Errors.conflict('DUPLICATE_PAYMENT', 'Order has already been paid or is no longer awaiting payment.');
        }

        const payment = await paymentRepository.create(
          { orderId: order._id, eventId, amount: data.amount, currency, status: PAYMENT_STATUS.SUCCEEDED },
          session,
        );

        const transitionRes = await orderStateMachine.transitionOrder({
          orderId: order._id,
          toStatus: ORDER_STATUS.PLACED,
          actor: SYSTEM_ACTOR,
          extraSet: { paymentId: payment._id },
          outerSession: session,
        });

        const payOb = await recordOutbox(session, {
          type: OUTBOX_EVENTS.PAYMENT_SUCCEEDED,
          aggregateType: 'Payment',
          aggregateId: payment._id,
          payload: { orderId: String(order._id), paymentId: String(payment._id), eventId, amount: data.amount },
        });

        return {
          duplicate: false,
          payment,
          outbox: [...transitionRes.outboxToPublish, payOb],
        };
      });

      if (result.outbox.length) {
        publishSoon(result.outbox);
      }

      return {
        received: true,
        duplicate: result.duplicate,
        event_id: eventId,
        order_id: String(result.payment.orderId),
        status: result.payment.status,
      };
    } catch (err) {
      if (err.code === 11000) {
        // Distinguish duplicate eventId vs duplicate succeeded payment on order
        const byEvent = await paymentRepository.findByEventId(eventId);
        if (byEvent) {
          return {
            received: true,
            duplicate: true,
            event_id: eventId,
            order_id: String(byEvent.orderId),
            status: byEvent.status,
          };
        }
        throw Errors.conflict('DUPLICATE_PAYMENT', 'Order has already been paid.');
      }
      throw err;
    }
  },
};
