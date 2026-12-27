import 'dotenv/config';
import { z } from 'zod';

const bool = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));
const num = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : Number(v)))
    .pipe(z.number().finite());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: num(5000),
  LOG_LEVEL: z.string().default('info'),
  MONGO_URI: z.string().default('mongodb://localhost:27017/tomato_live?replicaSet=rs0'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  REDIS_HOST: z.string().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('12h'),
  BCRYPT_ROUNDS: num(10),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  TRUST_PROXY: z.string().default('loopback'),
  RATE_LIMIT_WINDOW_MS: num(60_000),
  RATE_LIMIT_MAX: num(6000),
  WEBHOOK_SECRET: z.string().min(8, 'WEBHOOK_SECRET is required'),
  WEBHOOK_TOLERANCE_SEC: num(300),
  PAYMENT_CURRENCY: z.string().default('INR'),
  ENABLE_EVAL_ENDPOINT: bool(false),
  EVAL_API_KEY: z.string().optional(),
  // Dispatch
  OFFER_TTL_SEC: num(30),
  DISPATCH_RADIUS_KM: num(8),
  DISPATCH_CANDIDATE_LIMIT: num(50),
  DISPATCH_RETRY_BASE_MS: num(2000),
  DISPATCH_RETRY_MAX_MS: num(30_000),
  DISPATCH_MAX_RETRIES: num(30),
  DISPATCH_STRATEGY: z.enum(['nearest', 'enhanced']).default('nearest'),
  DISPATCH_CONCURRENCY: num(16),
  // Presence & location
  RIDER_OFFLINE_AFTER_SEC: num(60),
  LOCATION_MAX_AGE_SEC: num(30),
  LOCATION_MAX_FUTURE_SEC: num(10),
  LOCATION_SNAPSHOT_INTERVAL_SEC: num(30),
  // ETA
  AVG_URBAN_SPEED_KMPH: num(22),
  TRAFFIC_MULTIPLIER: num(1.25),
  ROUTE_DETOUR_FACTOR: num(1.35),
  HANDOFF_BUFFER_MIN: num(3),
  ETA_SMOOTHING_ALPHA: num(0.4),
  ETA_MIN_MOVE_METERS: num(50),
  DEFAULT_SLA_MIN: num(40),
  // Tomato Sense
  DELAY_THRESHOLD_MIN: num(5),
  DISPATCH_DELAY_THRESHOLD_MIN: num(5),
  STATIONARY_THRESHOLD_MIN: num(3),
  STATIONARY_RADIUS_M: num(40),
  TRAFFIC_SPEED_THRESHOLD_KMPH: num(10),
  LONG_DISTANCE_KM: num(8),
  DELAY_SCAN_INTERVAL_SEC: num(30),
  // Outbox
  OUTBOX_POLL_MS: num(250),
  OUTBOX_BATCH_SIZE: num(200),
  OUTBOX_MAX_ATTEMPTS: num(10),
  // Gemini AI Support
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
  GEMINI_ENABLED: bool(true),
  GEMINI_TIMEOUT_MS: num(15_000),
  GEMINI_MAX_TOOL_ITERATIONS: num(5),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

export const env = Object.freeze(parsed.data);
export const isTest = env.NODE_ENV === 'test';
export const isProd = env.NODE_ENV === 'production';
