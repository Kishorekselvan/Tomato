import { GoogleGenAI } from '@google/genai';
import { env } from '../../config/env.js';

let cachedClient = null;
let testOverrideClient = null;

/**
 * Returns the singleton GoogleGenAI client initialized from GEMINI_API_KEY,
 * or null when Gemini is disabled or unconfigured.
 */
export function getGeminiClient() {
  if (testOverrideClient !== null) return testOverrideClient;
  if (!env.GEMINI_ENABLED || !env.GEMINI_API_KEY) return null;
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  }
  return cachedClient;
}

/**
 * Test-only hook to inject a mocked Gemini client without hitting external APIs.
 */
export function setGeminiClientForTest(client) {
  testOverrideClient = client;
}

export function isGeminiConfigured() {
  if (testOverrideClient !== null) return true;
  return Boolean(env.GEMINI_ENABLED && env.GEMINI_API_KEY);
}

/**
 * Wraps a Gemini SDK call with an explicit timeout so slow upstream responses
 * cannot hang Express request handlers.
 */
export async function withGeminiTimeout(promise, timeoutMs = env.GEMINI_TIMEOUT_MS) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`Gemini request timed out after ${timeoutMs}ms`);
          err.code = 'GEMINI_TIMEOUT';
          err.status = 504;
          reject(err);
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
