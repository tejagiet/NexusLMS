# NEXUS LMS — Google Drive Video Integration Guide

## 1. Overview
NEXUS LMS uses a single institutional **Google Drive** account (`https://www.googleapis.com/auth/drive.file` scope) for private course video storage, resumable uploads, and protected HTTP byte-range streaming.

- **Only administrators** connect/manage the Google Drive storage account in **Administration -> Storage**.
- **Faculty and administrators** upload, publish, replace, and delete course videos directly inside **Course -> Manage course -> Curriculum**.
- **Enrolled students** stream published videos inside NEXUS using their existing NEXUS session without needing any Google account or Drive sharing links.

---

## 2. Environment Configuration
Set the following variables in `.env` (never commit `.env` or `client_secret_*.json` to Git):

```env
PORT=3000
FRONTEND_URL=http://localhost:5173
GOOGLE_CLIENT_ID=<from-oauth-json>
GOOGLE_CLIENT_SECRET=<from-oauth-json>
GOOGLE_REDIRECT_URI=http://localhost:3000/auth/callback
GOOGLE_TOKEN_ENCRYPTION_KEY=<64-char-random-hex>
```

> **Important:** The registered Google OAuth redirect URI is `http://localhost:3000/auth/callback` (and authorized JS origin is `http://localhost:3000`). Run the backend with `PORT=3000` so Google redirects directly to `http://localhost:3000/auth/callback`.

---

## 3. Automatic Folder Structure
When videos are uploaded, NEXUS automatically creates and caches folder IDs in PostgreSQL (`google_drive_folders`):

```text
NEXUS-LMS/
  Departments/
    <Branch>/
      <Academic-Year>/
        <Semester>/
          <Subject>/
            <Course>/
              Lessons/
                Videos/
```

---

## 4. Database Schema
Migration `20261210000000_google_drive_storage` adds:
- `storage_accounts`: Stores encrypted refresh token (`AES-256-GCM`), connected Google email, quota (`total_storage`, `used_storage`), `root_folder_id`, and `connection_status`.
- `google_drive_folders`: Caches Drive folder IDs by path to avoid duplicate folders or repeated searches.
- `video_assets`: Stores video metadata, Drive file/folder IDs, upload & publication status.
- `video_upload_sessions`: Stores encrypted Drive resumable session URIs, `uploaded_bytes`, `retry_count`, and status.
- `video_progress`: Stores per-student `playback_position`, `watched_duration`, `completion_percentage`, and `is_completed`.

---

## 5. OAuth Testing Mode vs Production Publishing
While your Google Cloud OAuth consent screen is in **Testing** mode:
1. Only explicitly listed **Test Users** can authorize the storage account.
2. Google expires OAuth refresh tokens after **7 days**.
3. If `connection_status` changes to `RECONNECT_REQUIRED`, open **Administration -> Storage** and click **Reconnect**.

Before production deployment:
- Publish the Google Cloud OAuth consent screen (or configure an internal Google Workspace app) and update `GOOGLE_REDIRECT_URI` to your production `https://<domain>/auth/callback` URI in both Google Cloud Console and your runtime secrets.

---

## 6. Security & Streaming Notes
- Refresh tokens and resumable upload session URIs are encrypted at rest with **AES-256-GCM** using `GOOGLE_TOKEN_ENCRYPTION_KEY`.
- Files in Google Drive remain **private** (no public link sharing is enabled).
- `GET /api/videos/:id/stream` validates NEXUS authentication, course enrollment, and video publication status before streaming with `Range` / `206 Partial Content` and upstream `AbortController` cancellation on client disconnect.
- Note: Private streaming prevents unauthorized direct file downloads via Drive links, but cannot prevent screen recording on a user's device.
- Google Drive imposes per-account API rate and concurrent download limits; `GOOGLE_DRIVE_MAX_CONCURRENT_STREAMS` (default `10`) protects playback stability and can be tuned after load testing.
