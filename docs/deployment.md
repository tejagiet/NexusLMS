# Deploy NEXUS LMS

## PostgreSQL

Create or identify an approved development Neon project. Use its pooled PostgreSQL string for `DATABASE_URL` and its direct connection string for `DIRECT_DATABASE_URL`. Preserve provider-supplied query parameters, including TLS options. Load these values only in the API runtime. Run `pnpm db:migrate` against the intended project. Confirm `/api/health` succeeds before opening the web frontend.

## Backblaze B2

Use an approved private bucket and a restricted application key that can access the intended bucket and object prefix. Set `STORAGE_PROVIDER=backblaze` and configure the five `B2_` settings. Add the exact web origin to the bucket CORS configuration for S3-compatible PUT, GET and HEAD requests. Permit the necessary content and Range headers and expose Range response headers if client code needs to read them. Confirm applicable storage, transaction and transfer allowances in the provider console before enabling access. The software reserves application capacity and reports bytes, while the provider retains its own billing and usage counters. [Backblaze S3-compatible API](https://help.backblaze.com/hc/en-us/articles/360047815993-Does-the-B2-S3-Compatible-API-support-Pre-Signed-URLs) · [Backblaze CORS](https://www.backblaze.com/docs/cloud-storage-enable-and-manage-cors-rules)

Use a small original H.264/AAC MP4 to check PUT, completion and playback in the deployed browser. Inspect the browser network panel for a direct B2 GET and an HTTP 206 response after seeking. Check that an unenrolled account receives HTTP 403 from the API when requesting a playback URL. Confirm actual file size and codec before entering lesson duration.

## Web and API

Build the web app from the repository root (`pnpm build:web`, or `pnpm build` for both server and client). Set the Vercel project root to `.` (repository root, configured via `vercel.json`). Deploy the compiled NestJS API (`dist-server/src/server/main.js`) on a Node host with HTTPS. For production, host frontend and backend on HTTPS subdomains of the same registrable domain so the HTTP-only SameSite=Lax refresh cookie works. An HTTPS reverse proxy under the frontend origin also works when its routing is configured for the API. Run `pnpm start` from the repository root after building.

A Cloudflare Tunnel can expose an approved Windows API service through HTTPS. Set the exact external frontend origin in `FRONTEND_URL`. Preserve the host routing and Range response on the media origin. Test session restoration and sign-out under the final hostnames.

## Windows media and migration

Use a dedicated local filesystem directory such as `D:/NEXUS-Media`. Configure both storage providers during migration and keep the API's signing secret on the media service host. The application issues signed URLs for the Windows adapter and Express handles authorized Range delivery. A separate production media process, automatic startup services and optional FFmpeg automation remain planned.

1. Back up PostgreSQL and the destination filesystem. Retain the private Backblaze originals.
2. Preview a batch with `pnpm media:migrate --batch=10`.
3. Transfer it using `pnpm media:migrate --batch=10 --apply`. The command checks the stored byte count and compares SHA-256 of the transfer with the destination file before switching the provider reference.
4. Request a fresh signed URL for each sample and verify Range playback. Repeat batches after verifying the first group.
5. Use `--apply --rollback` to switch migrated references back after checking the B2 object still exists at the expected size.

Live B2 transfer, hosted Neon migration and cross-origin deployment are verification checkpoints for the provisioned environment.
