/**
 * Deterministic Intent Classifier for the Tomato Intelligence Engine.
 * Uses text normalization, common typo correction, and configurable phrase/keyword
 * dictionaries — zero external LLM or network calls.
 */

export const SUPPORT_INTENTS = Object.freeze({
  WHERE_IS_MY_ORDER: 'WHERE_IS_MY_ORDER',
  WHY_IS_MY_ORDER_LATE: 'WHY_IS_MY_ORDER_LATE',
  WHEN_WILL_MY_ORDER_ARRIVE: 'WHEN_WILL_MY_ORDER_ARRIVE',
  WHAT_IS_MY_ORDER_STATUS: 'WHAT_IS_MY_ORDER_STATUS',
  ORDER_TIMELINE: 'ORDER_TIMELINE',
  UNKNOWN: 'UNKNOWN',
});

const TYPO_MAP = Object.freeze({
  whre: 'where',
  wher: 'where',
  ordr: 'order',
  oder: 'order',
  delivry: 'delivery',
  delivary: 'delivery',
  dealy: 'delay',
  delayd: 'delayed',
  dealyed: 'delayed',
  arive: 'arrive',
  arriv: 'arrive',
  statu: 'status',
  staus: 'status',
  timline: 'timeline',
  histroy: 'history',
  ridr: 'rider',
  pikup: 'pickup',
  pickd: 'picked',
  reac: 'reach',
  whn: 'when',
});

export const INTENT_RULES = Object.freeze({
  [SUPPORT_INTENTS.WHY_IS_MY_ORDER_LATE]: {
    phrases: [
      'why is my order late',
      'why is my food delayed',
      'why is it taking so long',
      'what is holding up',
      'why delayed',
      'reason for delay',
    ],
    keywords: ['why', 'late', 'delay', 'delayed', 'slow', 'stuck', 'overdue', 'holding'],
    tools: ['getOrderStatus', 'getOrderTimeline', 'getDelayReason', 'getOrderETA'],
  },
  [SUPPORT_INTENTS.WHERE_IS_MY_ORDER]: {
    phrases: [
      'where is my order',
      'where is my food',
      'track my food',
      'track my order',
      'where is the rider',
      'where is my delivery',
      'picked up my order',
      'has my delivery partner',
    ],
    keywords: ['where', 'track', 'location', 'map', 'rider', 'partner', 'picked'],
    tools: ['getOrderStatus', 'getRiderLocation', 'getOrderETA'],
  },
  [SUPPORT_INTENTS.WHEN_WILL_MY_ORDER_ARRIVE]: {
    phrases: [
      'when will my order arrive',
      'when will it reach me',
      'when will my food come',
      'how long will it take',
      'how much longer',
      'what is the eta',
      'estimated arrival',
    ],
    keywords: ['when', 'eta', 'arrive', 'reach', 'long', 'minutes', 'time', 'soon'],
    tools: ['getOrderStatus', 'getOrderETA'],
  },
  [SUPPORT_INTENTS.ORDER_TIMELINE]: {
    phrases: [
      'order timeline',
      'order history',
      'event log',
      'show timeline',
      'all updates',
      'step by step',
    ],
    keywords: ['timeline', 'history', 'events', 'log', 'steps'],
    tools: ['getOrderTimeline', 'getOrderStatus'],
  },
  [SUPPORT_INTENTS.WHAT_IS_MY_ORDER_STATUS]: {
    phrases: [
      'what is my order status',
      'what is happening with my delivery',
      'status of my order',
      'is my order ready',
      'is my order confirmed',
      'order update',
    ],
    keywords: ['status', 'state', 'happening', 'ready', 'accepted', 'confirmed', 'preparing', 'update'],
    tools: ['getOrderStatus', 'getOrderETA'],
  },
});

export function normalizeQuestion(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((w) => TYPO_MAP[w] || w)
    .join(' ');
}

export function classifyIntent(question) {
  const normalized = normalizeQuestion(question);
  if (!normalized) {
    return { intent: SUPPORT_INTENTS.UNKNOWN, tools: ['getOrderStatus'], normalized };
  }

  const tokens = new Set(normalized.split(' '));
  let bestIntent = SUPPORT_INTENTS.UNKNOWN;
  let bestScore = 0;

  for (const [intent, rule] of Object.entries(INTENT_RULES)) {
    let score = 0;
    for (const phrase of rule.phrases) {
      if (normalized.includes(phrase)) score += 5;
    }
    for (const kw of rule.keywords) {
      if (tokens.has(kw)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIntent = intent;
    }
  }

  if (bestScore === 0) {
    return { intent: SUPPORT_INTENTS.UNKNOWN, tools: ['getOrderStatus'], normalized };
  }

  return {
    intent: bestIntent,
    tools: [...INTENT_RULES[bestIntent].tools],
    normalized,
  };
}
