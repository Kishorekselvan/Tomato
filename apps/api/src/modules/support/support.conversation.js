import crypto from 'node:crypto';

const MAX_CONVERSATIONS = 500;
const MAX_MESSAGES_PER_CONVERSATION = 12;
const CONVERSATION_TTL_MS = 30 * 60 * 1000;

const store = new Map();

function makeKey(actorId, conversationId, orderId) {
  return `${String(actorId)}:${String(conversationId)}:${String(orderId)}`;
}

function pruneExpired() {
  const now = Date.now();
  for (const [k, entry] of store.entries()) {
    if (now - entry.updatedAt > CONVERSATION_TTL_MS) {
      store.delete(k);
    }
  }
  while (store.size > MAX_CONVERSATIONS) {
    const oldestKey = store.keys().next().value;
    if (!oldestKey) break;
    store.delete(oldestKey);
  }
}

export const supportConversationStore = {
  resolveConversationId(providedId) {
    return providedId || `conv_${crypto.randomUUID()}`;
  },

  getHistory(actorId, conversationId, orderId) {
    pruneExpired();
    const key = makeKey(actorId, conversationId, orderId);
    const entry = store.get(key);
    if (!entry) return [];
    if (Date.now() - entry.updatedAt > CONVERSATION_TTL_MS) {
      store.delete(key);
      return [];
    }
    // Refresh recency
    store.delete(key);
    store.set(key, entry);
    return entry.messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  },

  appendTurn(actorId, conversationId, orderId, userText, assistantText) {
    pruneExpired();
    const key = makeKey(actorId, conversationId, orderId);
    const existing = store.get(key)?.messages || [];
    const next = [
      ...existing,
      { role: 'user', text: String(userText) },
      { role: 'model', text: String(assistantText) },
    ].slice(-MAX_MESSAGES_PER_CONVERSATION);
    store.delete(key);
    store.set(key, { updatedAt: Date.now(), messages: next });
  },

  clearForTest() {
    store.clear();
  },
};
