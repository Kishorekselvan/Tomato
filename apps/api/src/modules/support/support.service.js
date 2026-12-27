import { ORDER_STATUS } from '#shared/constants/index.js';
import { logger } from '../../config/logger.js';
import { classifyIntent, SUPPORT_INTENTS } from './intent.classifier.js';
import { createSupportTools, TOOL_ALLOWLIST } from './support.tools.js';

const STATUS_DESCRIPTIONS = Object.freeze({
  [ORDER_STATUS.PENDING_PAYMENT]: 'awaiting payment confirmation',
  [ORDER_STATUS.PLACED]: 'placed and waiting for the restaurant to accept',
  [ORDER_STATUS.ACCEPTED]: 'accepted and being prepared by the restaurant',
  [ORDER_STATUS.READY]: 'ready for pickup at the restaurant',
  [ORDER_STATUS.PICKED_UP]: 'picked up and on its way to you',
  [ORDER_STATUS.DELIVERED]: 'delivered',
  [ORDER_STATUS.CANCELLED]: 'cancelled',
});

function validateFacts(results) {
  const status = results.getOrderStatus;
  const loc = results.getRiderLocation;
  const eta = results.getOrderETA;
  const timeline = results.getOrderTimeline;
  const delay = results.getDelayReason;

  return {
    status: status?.available ? status.status : null,
    assigned_rider_id: status?.assigned_rider_id ?? null,
    rider_location: loc?.available ? { lat: loc.lat, lng: loc.lng, updated_at: loc.updated_at } : null,
    rider_location_reason: loc && !loc.available ? loc.reason : null,
    eta_minutes: eta?.available ? eta.eta_minutes : null,
    eta_phase: eta?.available ? eta.phase : null,
    eta_reason: eta && !eta.available ? eta.reason : null,
    delay_detected: delay?.available ? Boolean(delay.delay_detected) : null,
    delay_reason: delay?.available && delay.delay_detected ? delay.reason : null,
    delay_evidence: delay?.available && delay.delay_detected ? delay.evidence : [],
    timeline_count: timeline?.available ? timeline.events.length : null,
    timeline: timeline?.available ? timeline.events : null,
    tool_failures: Object.entries(results)
      .filter(([, v]) => v?.tool_error)
      .map(([k]) => k),
  };
}

function generateAnswer(intent, orderId, facts) {
  if (facts.tool_failures.length > 0 && !facts.status) {
    return 'Order information is temporarily unavailable. Please try again shortly.';
  }

  const statusText = STATUS_DESCRIPTIONS[facts.status] || facts.status || 'in an unknown state';

  if (intent === SUPPORT_INTENTS.UNKNOWN) {
    return (
      `I can help with order status, rider location, ETA, timeline, or delay reasons. ` +
      `Your order ${orderId} is currently ${statusText}.`
    );
  }

  if (intent === SUPPORT_INTENTS.ORDER_TIMELINE) {
    if (!facts.timeline || facts.timeline.length === 0) {
      return `No timeline events are currently available for order ${orderId}.`;
    }
    const steps = facts.timeline.map((e) => `${e.to || e.type} at ${new Date(e.at).toISOString()}`).join('; ');
    return `Timeline for order ${orderId}: ${steps}.`;
  }

  if (intent === SUPPORT_INTENTS.WHY_IS_MY_ORDER_LATE) {
    const parts = [`Your order ${orderId} is currently ${statusText}.`];
    if (facts.delay_detected === null) {
      parts.push('Delay analysis is temporarily unavailable.');
    } else if (facts.delay_detected) {
      const ev = facts.delay_evidence?.length ? ` Evidence: ${facts.delay_evidence.join('; ')}.` : '';
      parts.push(`A delay was detected due to ${facts.delay_reason}.${ev}`);
    } else {
      parts.push('No operational delay is currently detected on your order.');
    }
    if (facts.eta_minutes !== null) {
      parts.push(`The current estimated arrival time is ${facts.eta_minutes} minutes.`);
    }
    return parts.join(' ');
  }

  if (intent === SUPPORT_INTENTS.WHEN_WILL_MY_ORDER_ARRIVE) {
    if (facts.status === ORDER_STATUS.DELIVERED) {
      return `Your order ${orderId} has already been delivered.`;
    }
    if (facts.status === ORDER_STATUS.CANCELLED) {
      return `Your order ${orderId} was cancelled.`;
    }
    if (facts.eta_minutes !== null) {
      return `Your order ${orderId} is ${statusText}, and the estimated arrival time is ${facts.eta_minutes} minutes.`;
    }
    return `Your order ${orderId} is ${statusText}, but an estimated arrival time is currently unavailable.`;
  }

  // WHERE_IS_MY_ORDER & WHAT_IS_MY_ORDER_STATUS
  const parts = [`Your order is ${statusText}.`];
  if (intent === SUPPORT_INTENTS.WHERE_IS_MY_ORDER) {
    if (facts.rider_location) {
      parts.push(
        `Your delivery partner's latest reported location is available (${facts.rider_location.lat.toFixed(4)}, ${facts.rider_location.lng.toFixed(4)}).`,
      );
    } else if (facts.status !== ORDER_STATUS.DELIVERED && facts.status !== ORDER_STATUS.CANCELLED) {
      parts.push(`The delivery partner's latest location is currently unavailable (${facts.rider_location_reason || 'UNAVAILABLE'}).`);
    }
  }
  if (facts.eta_minutes !== null) {
    parts.push(`The estimated arrival time is ${facts.eta_minutes} minutes.`);
  } else if (facts.status !== ORDER_STATUS.DELIVERED && facts.status !== ORDER_STATUS.CANCELLED) {
    parts.push('An updated ETA is currently unavailable.');
  }
  return parts.join(' ');
}

/**
 * Tomato Intelligence Engine:
 *   Question -> Intent Classifier -> Entity & Order Validation
 *   -> Controlled Tool Execution -> Fact Validation -> Response Generator
 */
export const supportService = {
  async ask(actor, { question, order_id }) {
    const { intent, tools: plannedTools } = classifyIntent(question);
    const tools = createSupportTools(actor, order_id);

    // Entity & ownership validation always runs first via getOrderStatus.
    const statusResult = await tools.getOrderStatus();

    const rawResults = { getOrderStatus: statusResult };
    const toolsUsed = ['getOrderStatus'];

    for (const toolName of plannedTools) {
      if (toolName === 'getOrderStatus') continue;
      if (!TOOL_ALLOWLIST.includes(toolName)) continue;
      try {
        rawResults[toolName] = await tools[toolName]();
      } catch (err) {
        logger.warn({ err: err.message, toolName, order_id }, 'Support tool execution failed');
        rawResults[toolName] = { available: false, reason: 'TOOL_UNAVAILABLE', tool_error: true };
      }
      toolsUsed.push(toolName);
    }

    const facts = validateFacts(rawResults);
    const answer = generateAnswer(intent, order_id, facts);

    return {
      success: true,
      intent,
      answer,
      order_id,
      facts,
      tools_used: toolsUsed,
      generated_at: new Date().toISOString(),
    };
  },
};
