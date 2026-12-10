# Northflank Deployment Guide (NEXUS LMS)

This guide configures **NEXUS LMS** as a single combined **Build & Deploy** service on **Northflank** using the multi-stage [Dockerfile](Dockerfile), serving both the compiled React frontend (`dist/`) and the NestJS API (`dist-server/`) from port `3000` with Neon PostgreSQL.

---

## 1. Prerequisites
- A GitHub/GitLab repository containing this codebase.
- An existing **Neon PostgreSQL** (or Supabase/PostgreSQL) database with your schema and records intact (`RUN_MIGRATIONS=true` runs idempotent SQL migrations without deleting existing records).
- A **Northflank** account (Free Sandbox tier).

---

## 2. Exact Northflank Dashboard Configuration

### Service Creation
1. Open your Northflank project and click **Create -> Service -> Combined service** (builds from Git and deploys the container).
2. **Service name**: `nexus-lms`
3. **Repository & Branch**: Select your Git repository and production branch (e.g. `main`), and enable **Automatic deployment on push**.

### Build Configuration
- **Build type**: `Dockerfile`
- **Build context**: `/`
- **Dockerfile location**: `/Dockerfile`

### Resource Allocation (Free Sandbox)
- **Plan**: Northflank **Free Sandbox** (`nf-compute-20` — `0.2 vCPU`, `512 MB RAM`, 1 instance).
- Avoid enabling paid add-ons or extra replicas unless approved.

### Public Networking
- **Port**: `3000`
- **Protocol**: `HTTP` (Northflank automatically terminates HTTPS/TLS at the edge and forwards `X-Forwarded-*` headers; `trust proxy` is enabled in production).
- **Publicly accessible**: **Enabled**

### Health Check Configuration (Liveness & Readiness Probes)
Configure both probes in **Service -> Settings -> Health checks**:
- **Liveness probe**:
  - **Protocol**: `HTTP`
  - **Path**: `/health`
  - **Port**: `3000`
  - **Initial delay**: `20s`
  - **Period**: `30s`
  - **Timeout**: `5s`
- **Readiness probe**:
  - **Protocol**: `HTTP`
  - **Path**: `/ready`
  - **Port**: `3000`
  - **Initial delay**: `15s`
  - **Period**: `15s`
  - **Timeout**: `5s`
  - Verifies live PostgreSQL connectivity (`SELECT 1`); returns `200` when ready or `503` if the database is unreachable.

---

## 3. Environment Variables & Secrets

Add the following under **Environment -> Runtime variables / Secret group** in Northflank (never commit real values to Git):

| Variable | Value / Example | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables production logging, `trust proxy`, `0.0.0.0` bind, disables Swagger `/api/docs` |
| `PORT` | `3000` | Matches public networking port `3000` |
| `HOST` | `0.0.0.0` | Listens on all container interfaces |
| `RUN_MIGRATIONS` | `true` | Runs idempotent `database/migrate.ts` on startup without deleting data |
| `DATABASE_URL` | *(Neon pooled connection string)* | Store as a **Secret** |
| `DIRECT_DATABASE_URL` | *(Neon direct connection string)* | Store as a **Secret** (defaults to `DATABASE_URL` if omitted) |
| `JWT_ACCESS_SECRET` | *(64-char random hex)* | Store as a **Secret** (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
| `JWT_REFRESH_SECRET` | *(different 64-char random hex)* | Store as a **Secret** (must differ from `JWT_ACCESS_SECRET`) |
| `FRONTEND_URL` | `https://<your-northflank-domain>` | Update once Northflank assigns your domain (or after adding a custom domain) |
| `CORS_ORIGINS` | `https://<your-northflank-domain>,http://localhost,https://localhost,capacitor://localhost` | Comma-separated approved origins (includes Capacitor mobile origins) |
| `APPLICATION_MODE` | `standalone` | Standalone institutional mode |
| `ACADEMIC_TIMEZONE` | `Asia/Kolkata` | Academic day rollover timezone |
| `STORAGE_PROVIDER` | `backblaze` *(recommended)* or `local` | Use `backblaze` for persistent media across container restarts; `local` uses `/app/media-data/objects` |
| `MEDIA_SERVER_URL` | `https://<your-northflank-domain>` | Defaults to `FRONTEND_URL` when `STORAGE_PROVIDER=local` |

*(If `STORAGE_PROVIDER=backblaze`, also set `B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`, `B2_ENDPOINT`, and `B2_REGION` as secrets.)*

---

## 4. Custom Domain & SSL
1. In Northflank, open **Service -> Domains** and click **Add custom domain**.
2. Point your DNS `CNAME` record to the Northflank target hostname.
3. Northflank provisions and renews **Let's Encrypt SSL** automatically.
4. Update `FRONTEND_URL`, `MEDIA_SERVER_URL`, and `CORS_ORIGINS` with your custom `https://` domain and redeploy/restart the service.

---

## 5. Connecting the Mobile App (Capacitor Android)
Once Northflank is live at `https://<your-northflank-domain>`:
1. Build the mobile bundle with `VITE_API_URL=https://<your-northflank-domain>/api pnpm build:web`.
2. Sync to Android (`pnpm exec cap sync android`) and build/install the APK.
3. Ensure `CORS_ORIGINS` on Northflank includes `http://localhost,https://localhost,capacitor://localhost`.
