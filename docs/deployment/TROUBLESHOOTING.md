# Deployment Troubleshooting

### 1. Login shows `Unexpected token 'T', "The page c"... is not valid JSON` or `HTTP 404`
- **Cause**: `VITE_API_URL` was not set in Vercel (or has a trailing slash/wrong domain), so `fetch('/api/auth/login')` hit Vercel's static host and returned an HTML 404 page instead of the Railway API.
- **Fix**: Set `VITE_API_URL=https://<your-railway-api-domain>` in Vercel Project Settings → Environment Variables and **Redeploy** Vercel (Vite bakes `VITE_*` variables at build time).

### 2. CORS error in browser console or Socket.IO failing to connect
- **Cause**: `CORS_ORIGINS` on Railway `tomato-live-api` does not match the exact `https://...vercel.app` origin.
- **Fix**: Update `CORS_ORIGINS=https://your-exact-domain.vercel.app` in Railway API variables and redeploy.

### 3. `/ready` returns `503` (`mongodb: false`)
- **Cause**: MongoDB Atlas Network Access blocks Railway's outbound IP, or password special characters in `MONGO_URI` were not URL-encoded.
- **Fix**: Check Atlas → Network Access and URL-encode special characters (`@` → `%40`, `#` → `%23`, etc.).

### 4. `MongoServerError: Transaction numbers are only allowed on a replica set member`
- **Cause**: Connected to a standalone `mongod` without `--replSet rs0`.
- **Fix**: Use MongoDB Atlas (all clusters are replica sets) or local `mongod --replSet rs0`.

### 5. Railway Docker build fails with `COPY packages ./packages: not found`
- **Cause**: Service **Root Directory** in Railway was set to `apps/api` or `apps/worker` instead of `/`.
- **Fix**: Set Railway Service Settings → **Root Directory** to `/` (repository root).

### 6. Redis TLS `ECONNRESET` or `ETIMEDOUT`
- **Cause**: Provider requires TLS (`rediss://`) or private networking URL.
- **Fix**: On Railway within the same project, use `${{Redis.REDIS_URL}}`. For external TLS Redis, use `rediss://:...`.
