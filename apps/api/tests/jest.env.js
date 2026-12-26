process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-at-least-32-chars';
process.env.WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
process.env.MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27019/tomato_live_test?replicaSet=rs0';
process.env.REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6380';
process.env.ENABLE_EVAL_ENDPOINT = 'true';
process.env.BCRYPT_ROUNDS = '4';
process.env.OFFER_TTL_SEC = process.env.OFFER_TTL_SEC || '30';
process.env.AI_PROVIDER = 'none';
