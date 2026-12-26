import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { createSupportTools } from './support.tools.js';

function selectToolsForQuestion(question) {
  const q = question.toLowerCase();
  const calls = ['getOrderStatus'];
  if (q.includes('where') || q.includes('location') || q.includes('rider') || q.includes('map')) {
    calls.push('getRiderLocation', 'getOrderETA');
  }
  if (q.includes('when') || q.includes('eta') || q.includes('arrive') || q.includes('long') || q.includes('time')) {
    calls.push('getOrderETA', 'getOrderTimeline');
  }
  if (q.includes('late') || q.includes('delay') || q.includes('why') || q.includes('slow') || q.includes('stuck')) {
    calls.push('getDelayReason', 'getOrderTimeline', 'getOrderETA');
  }
  return [...new Set(calls)];
}

function buildDeterministicAnswer(question, toolResults) {
  const status = toolResults.getOrderStatus;
  const eta = toolResults.getOrderETA;
  const loc = toolResults.getRiderLocation;
  const delay = toolResults.getDelayReason;

  const parts = [`Your order ${status.order_id} is currently ${status.status}.`];

  if (eta?.available) {
    parts.push(`Estimated arrival is in ${eta.eta_minutes} minute(s) (phase: ${eta.phase}).`);
  } else if (status.status === 'DELIVERED') {
    parts.push('Your order has already been delivered.');
  } else if (status.status === 'CANCELLED') {
    parts.push('This order was cancelled.');
  } else {
    parts.push('An updated ETA is not available yet.');
  }

  if (loc) {
    if (loc.available) {
      parts.push(`Rider ${loc.rider_id} was last seen at (${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}).`);
    } else {
      parts.push(`Rider location is currently unavailable (${loc.reason}).`);
    }
  }

  if (delay) {
    if (delay.delay_detected) {
      parts.push(
        `A delay of ~${delay.predicted_delay_minutes} minute(s) was detected (${delay.reason}, confidence ${Math.round(delay.confidence * 100)}%).`,
      );
    } else {
      parts.push('No operational delay is currently detected on your order.');
    }
  }

  return parts.join(' ');
}

async function askGeminiWithFacts(question, toolResults) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.AI_MODEL)}:generateContent?key=${encodeURIComponent(env.AI_API_KEY)}`;
  const systemPrompt =
    'You are Tomato Live customer support. Answer concisely using ONLY the verified tool facts provided. Never invent status, coordinates, ETAs, or delay reasons. If a field is unavailable, state that clearly.';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.AI_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `${systemPrompt}\n\nCustomer question: ${question}\n\nVerified tool outputs:\n${JSON.stringify(toolResults, null, 2)}`,
              },
            ],
          },
        ],
        generationConfig: { temperature: 0.2, maxOutputTokens: 256 },
      }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) throw new Error('Empty Gemini response');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export const supportService = {
  async ask(actor, { question, order_id }) {
    const tools = createSupportTools(actor, order_id);
    const selected = selectToolsForQuestion(question);

    const toolResults = {};
    for (const name of selected) {
      toolResults[name] = await tools[name]();
    }

    let answer;
    let provider = 'deterministic';

    if (env.AI_PROVIDER === 'gemini' && env.AI_API_KEY) {
      try {
        answer = await askGeminiWithFacts(question, toolResults);
        provider = 'gemini';
      } catch (err) {
        logger.warn({ err: err.message }, 'AI provider failed, falling back to deterministic support response');
        answer = buildDeterministicAnswer(question, toolResults);
      }
    } else {
      answer = buildDeterministicAnswer(question, toolResults);
    }

    return {
      order_id,
      answer,
      provider,
      tools_called: selected,
      data: toolResults,
    };
  },
};
