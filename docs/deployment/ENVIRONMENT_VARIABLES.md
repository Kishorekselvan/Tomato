# Environment Variables Reference

## 1. Railway API Service (`apps/api/src/server.js`)
Template: [railway-api.env.example](railway-api.env.example)

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | Yes | `development` | Set to `production` on Railway. |
| `PORT` | Auto | `5000` | Injected dynamically by Railway; API binds to `0.0.0.0:$PORT`. |
| `MONGO_URI` | Yes | — | MongoDB Atlas SRV URI with `retryWrites=true&w=majority`. |
| `REDIS_URL` | Yes | — | Railway Redis TCP URI (`${{Redis.REDIS_URL}}`, supports `redis://` and `rediss://`). |
| `JWT_SECRET` | Yes | — | Minimum 32-char random secret. |
| `CORS_ORIGINS` | Yes | `http://localhost:5173` | Exact Vercel origin(s), comma-separated (e.g. `https://tomato-live.vercel.app`). Never `*` with credentials. |
| `TRUST_PROXY` | Yes | `loopback` | Set to `1` on Railway (single reverse proxy hop) for accurate rate-limit client IPs. |
| `WEBHOOK_SECRET` | Yes | — | Explicit HMAC-SHA256 webhook secret (`whsec_aiopen_r2_test` for competition eval). |
| `ENABLE_EVAL_ENDPOINT` | No | `false` | Keep `false` in production; set `true` only for competition evaluation. |
| `EVAL_API_KEY` | No | — | Optional shared secret header (`X-Eval-Key`) for `/api/eval/actors`. |

## 2. Railway Worker Service (`apps/worker/src/worker.js`)
Template: [railway-worker.env.example](railway-worker.env.example)

- Must share the exact same `MONGO_URI`, `REDIS_URL`, `JWT_SECRET`, and `WEBHOOK_SECRET` as the API service.
- Do **not** run multiple copies of the worker scheduler unless you intend multiple pollers (the outbox poller uses atomic lock tokens, and Tomato Sense uses cursor scans, but a single worker replica with `DISPATCH_CONCURRENCY=16` handles 50k orders/day cleanly).

## 3. Vercel Frontend (`apps/web`)
| Variable | Required | Example | Description |
|---|---|---|---|
| `VITE_API_URL` | Yes | `https://tomato-live-api-production.up.railway.app` | Public HTTPS URL of your Railway API service (no trailing slash). |

> **Security**: `VITE_*` variables are embedded into the public browser bundle. Never place `MONGO_URI`, `REDIS_URL`, `JWT_SECRET`, or `WEBHOOK_SECRET` in Vercel.
