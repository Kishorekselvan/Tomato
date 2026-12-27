# Tomato Live — Production Deployment Guide (Vercel + Railway + MongoDB Atlas + Redis)

## Architecture Overview
- **Vercel (`apps/web`)**: React + Vite Operations Dashboard (static SPA).
- **Railway Service 1 (`tomato-live-api`)**: Express.js API, Socket.IO, and SSE (`docker/Dockerfile.api`, `railway.api.json`).
- **Railway Service 2 (`tomato-live-worker`)**: BullMQ background workers & recovery schedulers (`docker/Dockerfile.worker`, `railway.worker.json`).
- **Railway Redis**: TCP Redis instance (GEO, presence, Pub/Sub, Socket.IO adapter, BullMQ).
- **MongoDB Atlas**: Replica-set cluster (ACID transactions, source of truth).

---

## Step-by-Step Deployment Order

### Step 1: Push Project to GitHub
Push your repository to GitHub (`main` branch). Ensure `.env` is ignored by `.gitignore`.

### Step 2: Create MongoDB Atlas Cluster
1. Open [MongoDB Atlas](https://cloud.mongodb.com) → **Create** → choose **M0** (free) or **M10+** cluster (all Atlas clusters run as replica sets, which is required for multi-document transactions).
2. Choose the region closest to your Railway region (e.g. `us-east-1` / `ap-south-1`).

### Step 3: Configure Atlas Database User & IP Access
1. In Atlas left sidebar: **Database Access** → **Add New Database User**.
   - Authentication Method: **Password** (`tomato_app_user`).
   - Built-in Role: **Read and write to any database** (least privilege for `tomato_live` DB: `readWrite@tomato_live`).
   - URL-encode any special characters in the password (`@`, `:`, `/`, `#`, `%`).
2. In Atlas left sidebar: **Network Access** → **Add IP Address**.
   - For Railway dynamic outbound IPs (unless using Railway Static IPs/Pro), allow `0.0.0.0/0` or your Railway static outbound IP range.
3. Click **Database** → **Connect** → **Drivers** → copy the SRV URI:
   `mongodb+srv://<user>:<password>@<cluster>.mongodb.net/tomato_live?retryWrites=true&w=majority`

### Step 4: Create Railway Project
1. Open [Railway](https://railway.app) → **New Project** → **Empty Project**.

### Step 5: Deploy Railway Redis
1. Click **+ Create** → **Database** → **Add Redis**.
2. Once provisioned, open the Redis service → **Variables** tab and note `REDIS_URL` (TCP URL, e.g. `redis://default:...@redis.railway.internal:6379`). Do **not** use a REST-only Redis service.

### Step 6: Deploy Express API on Railway
1. Click **+ Create** → **GitHub Repo** → select your `Tomato` repository.
2. Open the new service → **Settings**:
   - **Service Name**: `tomato-live-api`
   - **Root Directory**: leave empty / `/` (MUST be repository root so `docker/Dockerfile.api` can copy `package.json`, `packages/`, `apps/api/`, `scripts/`).
   - **Config-as-code / Config File Path**: `railway.api.json` (or manually set **Builder**: `Dockerfile`, **Dockerfile Path**: `docker/Dockerfile.api`, **Start Command**: `npm run start:api`, **Healthcheck Path**: `/ready`).
3. Under **Networking** → **Public Networking** → **Generate Domain** (e.g. `https://tomato-live-api-production.up.railway.app`).

### Step 7: Configure API Environment Variables
In `tomato-live-api` → **Variables** → **RAW Editor**, paste from `docs/deployment/railway-api.env.example` and fill in:
- `NODE_ENV=production`
- `MONGO_URI=<your Atlas SRV URI>`
- `REDIS_URL=${{Redis.REDIS_URL}}`
- `JWT_SECRET=<32+ char random secret>`
- `WEBHOOK_SECRET=<explicit secret>` (or `whsec_aiopen_r2_test` for competition eval)
- `CORS_ORIGINS=http://localhost:5173` (temporarily; you will update this in Step 15 after Vercel deploys)
- `TRUST_PROXY=1`
- `ENABLE_EVAL_ENDPOINT=false` (`true` only if running competition evaluator)

### Step 8: Deploy Background Worker on Railway
1. In the same Railway project, click **+ Create** → **GitHub Repo** → select the same `Tomato` repository.
2. Open the new service → **Settings**:
   - **Service Name**: `tomato-live-worker`
   - **Root Directory**: `/` (repository root)
   - **Config File Path**: `railway.worker.json` (or **Builder**: `Dockerfile`, **Dockerfile Path**: `docker/Dockerfile.worker`, **Start Command**: `npm run start:worker`).
   - Do **not** generate a public domain for the worker.
   - Keep **Replicas** at `1` so schedulers do not duplicate work unnecessarily.

### Step 9: Configure Worker Environment Variables
In `tomato-live-worker` → **Variables**, copy from `docs/deployment/railway-worker.env.example` using the **exact same** `MONGO_URI`, `REDIS_URL=${{Redis.REDIS_URL}}`, `JWT_SECRET`, and `WEBHOOK_SECRET` as the API service.

### Step 10: Verify API Health & Readiness
Open:
- `https://<your-railway-api-domain>/health` → `{"status":"ok","service":"tomato-live-api",...}`
- `https://<your-railway-api-domain>/ready` → `{"ready":true,"checks":{"mongodb":true,"redis":true}}`
- `https://<your-railway-api-domain>/docs` → Swagger UI loads.
And check `tomato-live-worker` **Logs** for `"MongoDB connected"` and `"Tomato Live worker started"`.

### Step 11: Import GitHub Repository into Vercel
1. Open [Vercel](https://vercel.com) → **Add New…** → **Project** → import your `Tomato` GitHub repository.

### Step 12: Configure Vercel Root Directory & Build Settings
1. **Root Directory**: click **Edit** → select `apps/web`.
2. **Framework Preset**: `Vite`.
3. **Build Command**: `npm run build`.
4. **Output Directory**: `dist`.

### Step 13: Set Vercel Environment Variable
Under **Environment Variables**, add:
- Name: `VITE_API_URL`
- Value: `https://<your-railway-api-domain>` (no trailing slash, e.g. `https://tomato-live-api-production.up.railway.app`)
- Never add `MONGO_URI`, `REDIS_URL`, `JWT_SECRET`, or `WEBHOOK_SECRET` to Vercel.

### Step 14: Deploy Frontend
Click **Deploy**. Note your assigned public URL (e.g. `https://tomato-live.vercel.app`).

### Step 15: Update Backend CORS with the Actual Vercel URL
1. Go back to Railway → `tomato-live-api` → **Variables**.
2. Set `CORS_ORIGINS=https://tomato-live.vercel.app` (if you also want Vercel preview URLs, add them comma-separated).

### Step 16: Redeploy Backend
Railway automatically redeploys `tomato-live-api` when variables change (or click **Deployments** → **Redeploy**).

### Step 17: Create Admin Account Securely
Run the seed script once against your Atlas cluster (or via Railway CLI `railway run`):
```bash
ALLOW_PRODUCTION_SEED=true \
SEED_ADMIN_EMAIL=admin@tomato.live \
SEED_ADMIN_PASSWORD="YourStrongAdminPassword123!" \
MONGO_URI="mongodb+srv://..." \
REDIS_URL="redis://..." \
JWT_SECRET="..." \
WEBHOOK_SECRET="..." \
node scripts/seed.js
```

### Step 18: Perform Login & Dashboard Verification
1. Open `https://tomato-live.vercel.app`.
2. Enter your admin email and password and click **Sign In**.
3. Verify the dashboard loads metrics (`Active Orders`, `Online Riders`, `Available Capacity`, `Tomato Sense`).

### Step 19: Test Socket.IO
Check the header of the Operations Dashboard: it should display `Socket.IO: Connected (live)` in green.

### Step 20: Test Complete Order-Dispatch Lifecycle
Run our verification script against your live Railway API:
```bash
API_URL=https://tomato-live-api-production.up.railway.app \
ADMIN_EMAIL=admin@tomato.live \
ADMIN_PASSWORD="YourStrongAdminPassword123!" \
node scripts/verify-deployment.js
```

---

## Optional Alternative: Render
If deploying on Render instead of Railway:
1. Create a **Render Redis** instance.
2. Create a **Web Service** (`Docker`, path `docker/Dockerfile.api`, root `.`, health check `/ready`, start `npm run start:api`).
3. Create a **Background Worker** (`Docker`, path `docker/Dockerfile.worker`, root `.`, start `npm run start:worker`).
4. Set the same environment variables (`MONGO_URI`, `REDIS_URL`, `JWT_SECRET`, `WEBHOOK_SECRET`, `CORS_ORIGINS`, `TRUST_PROXY=1`).
