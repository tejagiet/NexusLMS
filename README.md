# NEXUS LMS

NEXUS LMS is a standalone institutional learning workspace. The current repository implements the core course-to-faculty-verification workflow and seven role-based portals. See [project status](PROJECT_STATUS.md) for the tested scope and remaining requirements.

## Windows demo

Use Node.js 22 or newer and pnpm 9.15.9. Run the following from the repository root.

```powershell
pnpm install --frozen-lockfile
```

Copy `.env.example` to `.env` if the file does not already exist. Configure the fields below. Generate two distinct secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and choose a private demo password of at least 8 characters.

```dotenv
FRONTEND_URL=http://127.0.0.1:5173
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres?sslmode=disable&connection_limit=1
DIRECT_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres?sslmode=disable&connection_limit=1
APPLICATION_MODE=standalone
STORAGE_PROVIDER=local
LOCAL_STORAGE_PATH=./media-data/objects
MEDIA_SERVER_URL=http://127.0.0.1:3001
```

Start the local PostgreSQL-compatible development database in one terminal, then seed and start the unified API and web app in another.

```powershell
pnpm db:local
```

```powershell
pnpm db:seed
pnpm dev
```

Open [NEXUS LMS](http://127.0.0.1:5173) and use the password configured in `.env`. The browser origin must match `FRONTEND_URL`. The embedded database is for development and testing. It binds to loopback and stores data under `media-data`.

| Portal | Fictional email prefix |
| --- | --- |
| Student | student |
| Second student for permission checks | student2 |
| Lecturer | lecturer |
| Lab Technician | lab |
| Head of Department | hod |
| Vice Principal | viceprincipal |
| Principal | principal |
| System Administration | admin |

Append `@demo.nexus.invalid` to each prefix. The first student PIN is `DEMO-PIN-1` and the lecturer employee ID is `DEMO-EMP-3`. The demo seed is blocked when `NODE_ENV=production`.

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm build` | Build both the API (`tsc`) and web client (`vite build`) |
| `pnpm test` | Run unit and isolated API workflow tests with loopback TCP |
| `pnpm db:migrate` | Deploy the checked-in migration to the configured PostgreSQL database |
| `pnpm media:migrate` | Preview migration of ready Backblaze media references |
| `pnpm start` | Start the compiled backend (`dist-server/src/server/main.js`) |
| `pnpm start:prod` | Run optional idempotent migrations (`RUN_MIGRATIONS=true`) and start production server (`scripts/start-prod.mjs`) |

The API exposes `/health`, `/ready`, `/api/health`, `/api/ready`, and `/api/docs` (disabled in production unless `ENABLE_SWAGGER=true`). See [NORTHFLANK_DEPLOYMENT.md](NORTHFLANK_DEPLOYMENT.md) for combined Northflank container deployment, or the [deployment guide](docs/deployment.md), [NEXUS integration design](INTEGRATION_GUIDE.md) and [demonstration guide](docs/learning/live-demonstration.md).

## Hosted Neon profile

The supplied Neon development database has the initial LMS migration and fictional demo records. Backend-only overrides are saved in the ignored `.env.cloud.local` file. From the repository root, run `pnpm dev:cloud` to start the Neon-backed API and frontend. Run the regular local-profile commands for the offline demo.

The hosted database profile currently uses the local media adapter. Once Backblaze accepts an application key scoped to the private bucket, configure the bucket name, S3 endpoint, region and credentials in the cloud override and select `STORAGE_PROVIDER=backblaze`.

## Course lifecycle and student administration

Use Course management to filter by status, open a draft and edit its details. Under Manage course, authorized reviewers can publish, hide, archive, delete or restore a course. Deleted courses appear in the Deleted tab. Restoration returns a deleted course to Draft for review before publication.

The Students portal entry supports authorized registration and directory search. See MODIFICATION_STATUS.md for implementation coverage and pending enhancements.

## Vercel frontend

Import the repository as a Vercel project at the repository root (configured via `vercel.json`). In Vercel, set the server-side `NEXUS_API_ORIGIN` variable to the public HTTPS origin of the NestJS service. Set `FRONTEND_URL` on the NestJS service to the exact public frontend origin, and use `NODE_ENV=production`. Leave `VITE_API_URL` blank to use the same-origin proxy in `api/nexus.js`. Browser media URLs are issued by the API and need publicly reachable storage. Keep database credentials and storage keys in the API service.

Verify the deployment with the landing page, sign-in, a reload of Students and a selected student's analytics page.
