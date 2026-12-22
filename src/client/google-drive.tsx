import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, AlertTriangle, ArrowDown, ArrowUp, Check, CheckCircle2, Cloud, CloudOff, FileText, Film,
  Folder, FolderOpen, HardDrive, Link2, Pencil, Play, RefreshCw, RotateCcw, Search, Trash2, Upload, X
} from 'lucide-react';
import { api, apiUploadChunk, directPutDriveChunk, probeDriveUploadOffset, probeVideoDurationSeconds, resolveMediaUrl } from './api';
import { Action, ErrorMessage, Loading } from './ui';

async function uploadResumableFile(opts: {
  file: File;
  mimeType: string;
  initialOffset?: number;
  directUploadUrl?: string;
  directChunkSize?: number;
  proxyPath: string;
  proxyChunkSize?: number;
  proxyHeaders?: Record<string, string>;
  signal?: AbortSignal;
  onProgress: (uploadedBytes: number, speedBps: number, etaSeconds: number | null, transport: 'direct' | 'relay') => void;
}): Promise<{ fileId?: string; completedViaDirect: boolean }> {
  let offset = opts.initialOffset ?? 0;
  let useDirect = Boolean(opts.directUploadUrl);
  let directFileId: string | undefined;
  let completedViaDirect = false;

  const startedAt = Date.now();
  const baseOffset = offset;
  let sampleAt = startedAt;
  let sampleBytes = offset;
  let ewmaSpeedBps = 0;
  let lastEmitAt = 0;
  let chunkRetries = 0;

  const report = (currentTotalBytes: number, force = false) => {
    const now = Date.now();
    if (!force && now - lastEmitAt < 150) return;
    lastEmitAt = now;

    const dt = (now - sampleAt) / 1000;
    if (dt >= 0.4 && currentTotalBytes >= sampleBytes) {
      const instantBps = (currentTotalBytes - sampleBytes) / dt;
      ewmaSpeedBps = ewmaSpeedBps > 0 ? ewmaSpeedBps * 0.6 + instantBps * 0.4 : instantBps;
      sampleAt = now;
      sampleBytes = currentTotalBytes;
    }

    const totalElapsed = Math.max(0.25, (now - startedAt) / 1000);
    const avgBps = Math.max(0, currentTotalBytes - baseOffset) / totalElapsed;
    const speedBps = ewmaSpeedBps > 0 ? ewmaSpeedBps : avgBps;
    const remaining = Math.max(0, opts.file.size - currentTotalBytes);
    const eta = speedBps > 0 ? remaining / speedBps : null;
    opts.onProgress(currentTotalBytes, speedBps, eta, useDirect ? 'direct' : 'relay');
  };

  while (offset < opts.file.size) {
    if (opts.signal?.aborted) throw new Error('Upload cancelled');
    const adaptiveDirectStep = ewmaSpeedBps >= 5 * 1024 * 1024
      ? 256 * 1024 * 1024
      : (opts.directChunkSize || 128 * 1024 * 1024);
    const stepSize = useDirect ? adaptiveDirectStep : (opts.proxyChunkSize || 64 * 1024 * 1024);
    const end = Math.min(offset + stepSize, opts.file.size);
    const blob = opts.file.slice(offset, end);
    const contentRange = `bytes ${offset}-${end - 1}/${opts.file.size}`;

    if (useDirect && opts.directUploadUrl) {
      try {
        const res = await directPutDriveChunk(
          opts.directUploadUrl,
          blob,
          contentRange,
          opts.mimeType,
          opts.signal,
          loadedInChunk => report(Math.min(opts.file.size, offset + loadedInChunk))
        );
        chunkRetries = 0;
        if (res.status >= 200 && res.status < 300) {
          directFileId = res.fileId;
          completedViaDirect = true;
          offset = opts.file.size;
        } else {
          offset = res.nextOffset ?? end;
        }
        report(offset, true);
        continue;
      } catch (err) {
        if (opts.signal?.aborted || (err instanceof Error && err.message === 'Upload cancelled')) {
          throw err;
        }
        if (err instanceof Error && err.message === 'DIRECT_CORS_OR_NETWORK') {
          if (chunkRetries < 2) {
            chunkRetries += 1;
            try {
              const probed = await probeDriveUploadOffset(opts.directUploadUrl, opts.file.size, opts.signal);
              if (probed.status >= 200 && probed.status < 300) {
                directFileId = probed.fileId;
                completedViaDirect = true;
                offset = opts.file.size;
                report(offset, true);
                break;
              }
              if (typeof probed.nextOffset === 'number' && probed.nextOffset >= offset) {
                offset = probed.nextOffset;
              }
              await new Promise(r => setTimeout(r, 250 * chunkRetries));
              continue;
            } catch {}
          }
          // Fall back cleanly to server relay without losing progress
          chunkRetries = 0;
          useDirect = false;
          continue;
        }
        throw err;
      }
    }

    try {
      const res = await apiUploadChunk<{ uploadedBytes?: number; googleDriveFileId?: string }>(
        opts.proxyPath,
        blob,
        contentRange,
        opts.signal,
        opts.proxyHeaders,
        loadedInChunk => report(Math.min(opts.file.size, offset + loadedInChunk))
      );
      chunkRetries = 0;
      if (res.googleDriveFileId) directFileId = res.googleDriveFileId;
      offset = res.uploadedBytes ?? end;
      report(offset, true);
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.message === 'Upload cancelled')) {
        throw err;
      }
      if (chunkRetries < 2) {
        chunkRetries += 1;
        await new Promise(r => setTimeout(r, 300 * chunkRetries));
        continue;
      }
      throw err;
    }
  }

  return { fileId: directFileId, completedViaDirect };
}

type StorageStatusResponse = {
  connected: boolean;
  account: {
    id: string;
    provider: string;
    email: string | null;
    googleAccountId: string | null;
    rootFolderId: string | null;
    connectionStatus: string;
    lastError: string | null;
    lastCheckedAt: string | null;
  } | null;
  quota: {
    totalStorage: number;
    usedStorage: number;
    availableStorage: number;
    usedPercent: number;
    warningLevel: 'none' | '80' | '90' | '95';
  };
  metrics: {
    totalVideos: number;
    activeUploads: number;
    failedUploads: number;
    publishedVideos: number;
    activePlaybackSessions: number;
    maxConcurrentStreams: number;
    totalStreamedBytes: number;
    googleApiErrors: number;
  };
  oauthTestingNotice: string;
};

export type DriveVideoAsset = {
  id: string;
  courseId: string;
  lessonId: string;
  title: string;
  description: string | null;
  fileName: string;
  fileSize: number;
  mimeType: string;
  duration: number | null;
  uploadStatus: string;
  publicationStatus: string;
  sourceType?: 'UPLOADED' | 'LINKED' | string;
  uploadedBytes: number;
  sessionStatus: string | null;
  playbackPosition: number | null;
  completionPercentage: number | null;
  isCompleted: boolean | null;
  playbackUrl?: string;
  playbackUrlExpiresIn?: number;
};

function fmtBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i >= 2 ? 2 : 0)} ${units[i]}`;
}

function fmtEta(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds % 60);
  return `${m}m ${s}s`;
}

function fmtDuration(seconds: number | null | undefined) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

type DriveBrowseItem = {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  isVideo?: boolean;
  isDocument?: boolean;
  sizeBytes: number;
  durationSeconds: number | null;
  modifiedTime: string | null;
  webViewLink: string | null;
};

type DriveBrowseResponse = {
  kind?: 'video' | 'document' | 'all';
  rootFolderId: string | null;
  folder: { id: string; name: string; parentId: string | null };
  items: DriveBrowseItem[];
  nextPageToken: string | null;
};

function DriveLocationBrowser({
  courseId,
  kind,
  actionLabel,
  linkingId,
  notice,
  error,
  onAttach
}: {
  courseId: string;
  kind: 'video' | 'document';
  actionLabel: string;
  linkingId: string | null;
  notice: string;
  error: string;
  onAttach: (fileIdOrUrl: string, suggestedTitle?: string, suggestedDuration?: number | null, trackingId?: string) => Promise<void>;
}) {
  const [driveFolderId, setDriveFolderId] = useState('root');
  const [driveSearchInput, setDriveSearchInput] = useState('');
  const [driveSearch, setDriveSearch] = useState('');
  const [driveUrlOrId, setDriveUrlOrId] = useState('');

  const driveBrowseQ = useQuery({
    queryKey: ['google-drive-browse', courseId, kind, driveFolderId, driveSearch],
    queryFn: () => {
      const qs = new URLSearchParams({ folderId: driveFolderId, courseId, kind });
      if (driveSearch.trim()) qs.set('q', driveSearch.trim());
      return api<DriveBrowseResponse>(`/videos/drive/browse?${qs.toString()}`);
    }
  });

  return (
    <div className="inset stack" style={{ gap: 10 }}>
      <div className="inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div className="inline" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            className={driveFolderId === 'root' ? '' : 'secondary'}
            onClick={() => setDriveFolderId('root')}
          >
            <HardDrive size={14} /> My Drive
          </button>
          <button
            type="button"
            className={driveFolderId === 'nexus' ? '' : 'secondary'}
            onClick={() => setDriveFolderId('nexus')}
          >
            <Folder size={14} /> NEXUS-LMS
          </button>
          <button
            type="button"
            className={driveFolderId === 'all' ? '' : 'secondary'}
            onClick={() => setDriveFolderId('all')}
          >
            {kind === 'document' ? <FileText size={14} /> : <Film size={14} />}
            {kind === 'document' ? 'All Drive PDFs' : 'All Drive Videos'}
          </button>
          {driveBrowseQ.data?.folder.parentId && driveFolderId !== 'root' && driveFolderId !== 'all' && (
            <button
              type="button"
              className="secondary"
              onClick={() => setDriveFolderId(driveBrowseQ.data!.folder.parentId || 'root')}
            >
              <ArrowUp size={14} /> Up
            </button>
          )}
        </div>
        <div className="inline" style={{ flexWrap: 'wrap', gap: 6 }}>
          <input
            value={driveSearchInput}
            onChange={e => setDriveSearchInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                setDriveSearch(driveSearchInput.trim());
              }
            }}
            placeholder="Search Drive filename..."
            style={{ minWidth: 190 }}
          />
          <button type="button" className="secondary" onClick={() => setDriveSearch(driveSearchInput.trim())}>
            <Search size={14} /> Search
          </button>
          <button type="button" className="secondary" onClick={() => void driveBrowseQ.refetch()}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      <div className="inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <small className="muted">
          Location: <strong>{driveBrowseQ.data?.folder.name || (driveFolderId === 'all' ? (kind === 'document' ? 'All Accessible Drive PDFs' : 'All Accessible Drive Videos') : 'My Drive')}</strong>
        </small>
        <small className="muted">Need folders outside NEXUS-LMS? Use Storage Settings -&gt; Grant Drive Read Access.</small>
      </div>

      <div className="inline" style={{ gap: 8, flexWrap: 'wrap' }}>
        <input
          value={driveUrlOrId}
          onChange={e => setDriveUrlOrId(e.target.value)}
          placeholder="Or paste Google Drive file link / ID (e.g. https://drive.google.com/file/d/...)"
          style={{ flex: 1, minWidth: 240 }}
        />
        <button
          type="button"
          disabled={!driveUrlOrId.trim() || linkingId !== null}
          onClick={async () => {
            await onAttach(driveUrlOrId, undefined, undefined, 'manual-url');
            setDriveUrlOrId('');
          }}
        >
          <Link2 size={14} /> {linkingId === 'manual-url' ? 'Linking...' : 'Attach Drive Link'}
        </button>
      </div>

      {notice && <div className="notice">{notice}</div>}
      {error && <ErrorMessage error={error} />}
      {driveBrowseQ.isLoading && <Loading />}
      {driveBrowseQ.isError && <ErrorMessage error={driveBrowseQ.error} />}

      {!driveBrowseQ.isLoading && !driveBrowseQ.isError && (
        <div className="stack" style={{ gap: 6, maxHeight: 320, overflowY: 'auto' }}>
          {(driveBrowseQ.data?.items.length ?? 0) === 0 ? (
            <div className="muted" style={{ padding: '8px 4px', fontSize: '.9rem' }}>
              No matching folders or files found in this Drive location. Try switching to All Drive files, pasting a Drive URL above, or granting Drive Read Access in Storage Settings.
            </div>
          ) : (
            driveBrowseQ.data!.items.map(item => (
              <div key={item.id} className="inset inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div className="inline" style={{ gap: 8, minWidth: 0 }}>
                  {item.isFolder ? <Folder size={16} /> : kind === 'document' ? <FileText size={16} /> : <Film size={16} />}
                  <div>
                    <strong>{item.name}</strong>
                    <small className="muted" style={{ display: 'block' }}>
                      {item.isFolder
                        ? 'Google Drive Folder'
                        : `${fmtBytes(item.sizeBytes)}${fmtDuration(item.durationSeconds) ? ` · ${fmtDuration(item.durationSeconds)}` : ''} · ${item.mimeType}`}
                    </small>
                  </div>
                </div>
                {item.isFolder ? (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => { setDriveFolderId(item.id); setDriveSearch(''); setDriveSearchInput(''); }}
                  >
                    <FolderOpen size={14} /> Open Folder
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={linkingId !== null}
                    onClick={() => void onAttach(item.id, item.name.replace(/\.[a-z0-9]{2,5}$/i, ''), item.durationSeconds, item.id)}
                  >
                    <Link2 size={14} /> {linkingId === item.id ? 'Adding...' : actionLabel}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function GoogleDriveStorageDashboard() {
  const client = useQueryClient();
  const statusQ = useQuery({
    queryKey: ['google-drive-status'],
    queryFn: () => api<StorageStatusResponse>('/storage/status')
  });
  const [notice, setNotice] = useState<string>('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const driveState = params.get('drive');
    const reason = params.get('reason');
    if (driveState === 'connected') {
      setNotice('Google Drive connected successfully.');
      void client.invalidateQueries({ queryKey: ['google-drive-status'] });
    } else if (driveState === 'error') {
      setNotice(`Google Drive connection failed: ${reason || 'Unknown error'}`);
    }
  }, [client]);

  const data = statusQ.data;
  const warningLevel = data?.quota.warningLevel ?? 'none';

  return (
    <section className="panel stack">
      <div className="panel-head" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3><Cloud size={18} /> Google Drive Video Storage</h3>
          <small className="muted">
            Single institutional Google Drive account (drive.file scope) for private course video hosting and streaming.
          </small>
        </div>
        <div className="inline" style={{ flexWrap: 'wrap' }}>
          {data?.connected ? (
            <>
              <Action className="secondary" run={async () => {
                await api('/storage/google/usage');
                await statusQ.refetch();
                setNotice('Refreshed live Google Drive storage quota.');
              }}>
                <RefreshCw size={15} /> Refresh Usage
              </Action>
              <Action className="secondary" run={async () => {
                const res = await api<{ url: string }>('/storage/reconnect', 'POST');
                window.location.href = res.url;
              }}>
                <RotateCcw size={15} /> Reconnect
              </Action>
              <Action className="secondary" run={async () => {
                const res = await api<{ url: string }>('/storage/reconnect?fullDrive=1', 'POST');
                window.location.href = res.url;
              }}>
                <FolderOpen size={15} /> Grant Drive Read Access
              </Action>
              <Action className="secondary" run={async () => {
                if (!window.confirm('Disconnect Google Drive? Existing video metadata stays in PostgreSQL, but streaming and uploads will pause until reconnected.')) return;
                await api('/storage/disconnect', 'DELETE');
                await statusQ.refetch();
                setNotice('Google Drive disconnected.');
              }}>
                <CloudOff size={15} /> Disconnect
              </Action>
            </>
          ) : (
            <Action run={async () => {
              const res = await api<{ url: string }>('/storage/google/connect');
              window.location.href = res.url;
            }}>
              <Cloud size={15} /> Connect Google Drive
            </Action>
          )}
        </div>
      </div>

      {notice && <p className="success" role="status" style={{ margin: 0 }}>{notice}</p>}
      <ErrorMessage error={statusQ.error} />
      {statusQ.isPending && <Loading />}

      {data && (
        <>
          {warningLevel !== 'none' && (
            <div className="inset" style={{ borderLeft: `4px solid ${warningLevel === '95' ? '#dc2626' : '#d97706'}` }}>
              <strong className="inline"><AlertTriangle size={16} /> Storage capacity warning ({warningLevel}% threshold reached)</strong>
              <p className="muted" style={{ margin: '4px 0 0' }}>
                Used {data.quota.usedPercent}% of allocated Google Drive quota. Consider removing draft/unused videos or adding capacity.
              </p>
            </div>
          )}

          {data.account?.connectionStatus === 'RECONNECT_REQUIRED' && (
            <div className="inset" style={{ borderLeft: '4px solid #dc2626' }}>
              <strong className="inline"><AlertTriangle size={16} /> Reconnection required</strong>
              <p className="muted" style={{ margin: '4px 0 0' }}>
                {data.account.lastError || 'Refresh token expired or revoked. Click Reconnect above to re-authorize Google Drive.'}
              </p>
            </div>
          )}

          <div className="inset stack" style={{ gap: 8 }}>
            <div className="panel-head" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>{data.account?.email || 'No Google Drive account connected'}</strong>
                <small className="muted" style={{ display: 'block' }}>
                  Root folder ID: {data.account?.rootFolderId || 'Not initialized'}
                  {data.account?.lastCheckedAt ? ` · Last checked ${new Date(data.account.lastCheckedAt).toLocaleString()}` : ''}
                </small>
              </div>
              <span className="pill">
                {data.account?.connectionStatus || 'NOT_CONNECTED'}
              </span>
            </div>
            <div className="panel-head" style={{ marginBottom: 0 }}>
              <span>{fmtBytes(data.quota.usedStorage)} used of {fmtBytes(data.quota.totalStorage)}</span>
              <span>{fmtBytes(data.quota.availableStorage)} available ({data.quota.usedPercent}%)</span>
            </div>
            <div className="meter" aria-label={`Google Drive used ${data.quota.usedPercent}%`}>
              <div style={{ width: `${data.quota.usedPercent}%` }} />
            </div>
          </div>

          <div className="stats monitor-stats">
            <article className="stat">
              <span><Film size={18} /></span>
              <strong>{data.metrics.totalVideos}</strong>
              <small>{data.metrics.publishedVideos} published</small>
            </article>
            <article className="stat">
              <span><Upload size={18} /></span>
              <strong>{data.metrics.activeUploads}</strong>
              <small>{data.metrics.failedUploads} failed uploads</small>
            </article>
            <article className="stat">
              <span><Activity size={18} /></span>
              <strong>{data.metrics.activePlaybackSessions} / {data.metrics.maxConcurrentStreams}</strong>
              <small>Active playback sessions · {fmtBytes(data.metrics.totalStreamedBytes)} streamed</small>
            </article>
            <article className="stat">
              <span>{data.metrics.googleApiErrors > 0 ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}</span>
              <strong>{data.metrics.googleApiErrors}</strong>
              <small>Google API errors (session)</small>
            </article>
          </div>

          <small className="muted">{data.oauthTestingNotice}</small>
        </>
      )}
    </section>
  );
}

type UploadQueueItem = {
  localId: string;
  file: File;
  title: string;
  description: string;
  lessonId: string;
  replaceVideoId?: string;
  videoId?: string;
  uploadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  transport?: 'direct' | 'relay';
  status: 'queued' | 'uploading' | 'completed' | 'failed' | 'cancelled';
  error?: string;
};

const MAX_CONCURRENT_FILE_UPLOADS = 2;

function fmtMbps(bytesPerSec: number) {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 Mbps';
  const mbps = (bytesPerSec * 8) / 1_000_000;
  return `${mbps >= 10 ? mbps.toFixed(1) : mbps.toFixed(2)} Mbps`;
}

export function GoogleDriveVideoUploader({
  courseId,
  lessons,
  selectedLessonId,
  onDone
}: {
  courseId: string;
  lessons: { id: string; title: string }[];
  selectedLessonId: string;
  onDone: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState<'upload' | 'drive'>('upload');
  const [drag, setDrag] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [lessonId, setLessonId] = useState(selectedLessonId || lessons[0]?.id || '');
  const [replaceVideoId, setReplaceVideoId] = useState('');
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [driveNotice, setDriveNotice] = useState('');
  const [driveError, setDriveError] = useState('');
  const [editingVideoId, setEditingVideoId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editLessonId, setEditLessonId] = useState('');
  const [editDurationSec, setEditDurationSec] = useState('');
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const activeUploadsRef = useRef(0);
  const pendingUploadsRef = useRef<UploadQueueItem[]>([]);

  useEffect(() => {
    if (selectedLessonId) setLessonId(selectedLessonId);
  }, [selectedLessonId]);

  const videosQ = useQuery({
    queryKey: ['course-drive-videos', courseId],
    queryFn: () => api<DriveVideoAsset[]>(`/videos/course/${courseId}`)
  });
  const trashedVideosQ = useQuery({
    queryKey: ['course-drive-videos-trash', courseId],
    queryFn: () => api<(DriveVideoAsset & { deletedAt?: string })[]>(`/videos/course/${courseId}/trash`)
  });

  async function attachDriveFile(fileIdOrUrl: string, suggestedTitle?: string, suggestedDuration?: number | null, trackingId?: string) {
    if (!lessonId) {
      setDriveError('Select a target lesson first.');
      return;
    }
    setDriveError('');
    setDriveNotice('');
    setLinkingId(trackingId || fileIdOrUrl);
    try {
      const lessonTitle = lessons.find(l => l.id === lessonId)?.title || 'Lesson video';
      await api('/videos/link-drive', 'POST', {
        courseId,
        lessonId,
        fileIdOrUrl: fileIdOrUrl.trim(),
        title: title.trim() || suggestedTitle || lessonTitle,
        description: description.trim() || undefined,
        duration: suggestedDuration && suggestedDuration > 0 ? suggestedDuration : undefined,
        replaceVideoId: replaceVideoId || undefined,
        publishImmediately: true
      });
      setTitle('');
      setDescription('');
      setReplaceVideoId('');
      setDriveNotice('Added video from Google Drive location to the selected lesson.');
      await Promise.all([videosQ.refetch(), onDone()]);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to link video from Google Drive.');
    } finally {
      setLinkingId(null);
    }
  }

  function updateItem(localId: string, patch: Partial<UploadQueueItem>) {
    setQueue(prev => prev.map(item => (item.localId === localId ? { ...item, ...patch } : item)));
  }

  function pumpQueue() {
    while (activeUploadsRef.current < MAX_CONCURRENT_FILE_UPLOADS && pendingUploadsRef.current.length > 0) {
      const next = pendingUploadsRef.current.shift()!;
      activeUploadsRef.current += 1;
      void runUpload(next, false).finally(() => {
        activeUploadsRef.current = Math.max(0, activeUploadsRef.current - 1);
        pumpQueue();
      });
    }
  }

  async function runUpload(item: UploadQueueItem, resumeExisting = false) {
    const ac = new AbortController();
    controllersRef.current.set(item.localId, ac);
    updateItem(item.localId, { status: 'uploading', error: undefined });

    try {
      let videoId = item.videoId;
      let offset = 0;
      let proxyChunkSize = 64 * 1024 * 1024;
      let directUploadUrl: string | undefined;
      let directChunkSize: number | undefined;
      const mimeType = item.file.type || 'video/mp4';
      const durationPromise = resumeExisting ? Promise.resolve(undefined) : probeVideoDurationSeconds(item.file);

      if (resumeExisting && videoId) {
        const st = await api<{ uploadedBytes: number }>(`/videos/upload/${videoId}/status`);
        offset = st.uploadedBytes || 0;
      } else {
        const fastDuration = await Promise.race([
          durationPromise,
          new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), 350))
        ]);
        const init = await api<{
          videoId: string; chunkSize: number; directUploadUrl?: string; directChunkSize?: number;
        }>('/videos/upload/init', 'POST', {
          courseId,
          lessonId: item.lessonId,
          title: item.title,
          description: item.description || undefined,
          fileName: item.file.name,
          fileSize: item.file.size,
          mimeType,
          duration: fastDuration,
          replaceVideoId: item.replaceVideoId || undefined
        });
        videoId = init.videoId;
        proxyChunkSize = init.chunkSize || proxyChunkSize;
        directUploadUrl = init.directUploadUrl;
        directChunkSize = init.directChunkSize;
        updateItem(item.localId, { videoId, transport: directUploadUrl ? 'direct' : 'relay' });
      }

      const result = await uploadResumableFile({
        file: item.file,
        mimeType,
        initialOffset: offset,
        directUploadUrl,
        directChunkSize,
        proxyPath: `/videos/upload/${videoId}/chunk`,
        proxyChunkSize,
        signal: ac.signal,
        onProgress: (uploadedBytes, speedBps, etaSeconds, transport) => {
          updateItem(item.localId, { uploadedBytes, speedBps, etaSeconds, transport });
        }
      });

      const resolvedDuration = await Promise.race([
        durationPromise,
        new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), 150))
      ]);
      await api(`/videos/upload/${videoId}/complete`, 'POST', {
        ...(result.fileId ? { googleDriveFileId: result.fileId } : {}),
        ...(resolvedDuration ? { duration: resolvedDuration } : {})
      });
      updateItem(item.localId, { status: 'completed', uploadedBytes: item.file.size, etaSeconds: 0 });
      await Promise.all([videosQ.refetch(), onDone()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      const cancelled = ac.signal.aborted || msg.toLowerCase().includes('cancel');
      updateItem(item.localId, {
        status: cancelled ? 'cancelled' : 'failed',
        error: cancelled ? 'Cancelled by user' : msg
      });
    } finally {
      controllersRef.current.delete(item.localId);
    }
  }

  function enqueueFiles(files: FileList | null) {
    if (!files?.length || !lessonId) return;
    const lessonTitle = lessons.find(l => l.id === lessonId)?.title || 'Lesson video';
    const items: UploadQueueItem[] = Array.from(files).map((file, idx) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      title: title.trim() || lessonTitle,
      description: description.trim(),
      lessonId,
      replaceVideoId: idx === 0 ? replaceVideoId || undefined : undefined,
      uploadedBytes: 0,
      totalBytes: file.size,
      speedBps: 0,
      etaSeconds: null,
      status: 'queued'
    }));
    setQueue(prev => [...items, ...prev]);
    setTitle('');
    setDescription('');
    setReplaceVideoId('');
    pendingUploadsRef.current.push(...items);
    pumpQueue();
  }

  return (
    <div className="panel stack" style={{ marginTop: 12 }}>
      <div className="panel-head" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h4><HardDrive size={16} /> Google Drive Course Video</h4>
          <small className="muted">Upload a new video (up to 6 GB) or attach an existing video directly from a Google Drive folder or file link.</small>
        </div>
        <div className="inline" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className={mode === 'upload' ? '' : 'secondary'}
            onClick={() => setMode('upload')}
          >
            <Upload size={14} /> Upload File
          </button>
          <button
            type="button"
            className={mode === 'drive' ? '' : 'secondary'}
            onClick={() => setMode('drive')}
          >
            <FolderOpen size={14} /> Add from Drive Location
          </button>
        </div>
      </div>

      <div className="form-row">
        <label>
          Target lesson
          <select value={lessonId} onChange={e => setLessonId(e.target.value)}>
            {lessons.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
          </select>
        </label>
        <label>
          Video title (optional)
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Defaults to selected lesson title" />
        </label>
        <label>
          Replace existing video (optional)
          <select value={replaceVideoId} onChange={e => setReplaceVideoId(e.target.value)}>
            <option value="">New video</option>
            {(videosQ.data ?? []).map(v => <option key={v.id} value={v.id}>{v.title}</option>)}
          </select>
        </label>
      </div>

      <label>
        Description (optional)
        <input value={description} onChange={e => setDescription(e.target.value)} placeholder="Topic notes or lecture overview" />
      </label>

      {mode === 'upload' ? (
        <div
          className={'upload-zone' + (drag ? ' dragging' : '')}
          onDragOver={e => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); enqueueFiles(e.dataTransfer.files); }}
        >
          <Upload size={19} />
          <label>
            Drag &amp; drop or select one or multiple video files
            <input
              type="file"
              multiple
              accept="video/mp4,video/webm,video/quicktime,video/x-matroska"
              onChange={e => {
                enqueueFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      ) : (
        <DriveLocationBrowser
          courseId={courseId}
          kind="video"
          actionLabel="Add to Lesson"
          linkingId={linkingId}
          notice={driveNotice}
          error={driveError}
          onAttach={attachDriveFile}
        />
      )}

      {queue.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          {queue.map(item => {
            const pct = item.totalBytes > 0 ? Math.min(100, Math.round((item.uploadedBytes / item.totalBytes) * 100)) : 0;
            return (
              <div key={item.localId} className="inset stack" style={{ gap: 6 }}>
                <div className="panel-head" style={{ marginBottom: 0 }}>
                  <strong>{item.title} ({fmtBytes(item.totalBytes)})</strong>
                  <span className="pill">{item.status.toUpperCase()}</span>
                </div>
                <progress value={pct} max={100} />
                <div className="inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <small className="muted">
                    {pct}% · {fmtBytes(item.uploadedBytes)} / {fmtBytes(item.totalBytes)}
                    {item.status === 'uploading' && item.speedBps > 0
                      ? ` · ${fmtMbps(item.speedBps)} (${fmtBytes(item.speedBps)}/s)${item.transport === 'direct' ? ' · Direct Drive' : ' · Server Relay'} · ETA ${fmtEta(item.etaSeconds)}`
                      : ''}
                  </small>
                  <div className="inline">
                    {item.status === 'uploading' && (
                      <button type="button" className="secondary" onClick={() => controllersRef.current.get(item.localId)?.abort()}>
                        <X size={14} /> Cancel
                      </button>
                    )}
                    {item.status === 'failed' && item.videoId && (
                      <button type="button" className="secondary" onClick={() => void runUpload(item, true)}>
                        <RotateCcw size={14} /> Retry
                      </button>
                    )}
                  </div>
                </div>
                {item.error && <small style={{ color: '#dc2626' }}>{item.error}</small>}
              </div>
            );
          })}
        </div>
      )}

      {(videosQ.data?.length ?? 0) > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <strong style={{ fontSize: '.9rem' }}>Google Drive Course Videos</strong>
          {videosQ.data!.map(v => {
            const isEditing = editingVideoId === v.id;
            return (
              <div key={v.id} className="inset stack" style={{ gap: 8 }}>
                <div className="inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong>{v.title || lessons.find(l => l.id === v.lessonId)?.title || 'Lesson video'}</strong>
                    <small className="muted" style={{ display: 'block' }}>
                      Lesson: {lessons.find(l => l.id === v.lessonId)?.title || 'Unassigned'}
                      {' · '}{fmtBytes(v.fileSize)}
                      {fmtDuration(v.duration) ? ` · ${fmtDuration(v.duration)}` : ''}
                      {' · '}{v.sourceType === 'LINKED' ? 'Linked from Drive' : 'Uploaded'}
                      {' · '}{v.publicationStatus}
                    </small>
                  </div>
                  <div className="inline" style={{ flexWrap: 'wrap' }}>
                    {v.uploadStatus === 'COMPLETED' && (
                      <Action
                        className="secondary"
                        run={async () => {
                          if (v.publicationStatus === 'PUBLISHED') {
                            await api(`/videos/${v.id}`, 'PATCH', { publicationStatus: 'DRAFT' });
                          } else {
                            await api(`/videos/${v.id}/publish`, 'POST');
                          }
                          await Promise.all([videosQ.refetch(), onDone()]);
                        }}
                      >
                        {v.publicationStatus === 'PUBLISHED' ? 'Set Draft' : 'Publish'}
                      </Action>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        if (isEditing) {
                          setEditingVideoId(null);
                        } else {
                          setEditingVideoId(v.id);
                          setEditTitle(v.title);
                          setEditLessonId(v.lessonId);
                          setEditDurationSec(v.duration ? String(Math.round(v.duration)) : '');
                        }
                      }}
                    >
                      <Pencil size={14} /> {isEditing ? 'Close' : 'Edit'}
                    </button>
                    <Action className="secondary" run={async () => {
                      await api(`/videos/${v.id}`, 'DELETE');
                      await Promise.all([videosQ.refetch(), trashedVideosQ.refetch(), onDone()]);
                    }}>
                      <Trash2 size={14} /> Move to Trash
                    </Action>
                    <Action className="secondary" run={async () => {
                      if (!window.confirm(`Permanently delete "${v.title}"? This cannot be undone.${v.sourceType === 'UPLOADED' ? ' Uploaded copy in Google Drive will also be deleted.' : ' The original file in your Google Drive will stay safe.'}`)) return;
                      await api(`/videos/${v.id}?permanent=1`, 'DELETE');
                      await Promise.all([videosQ.refetch(), trashedVideosQ.refetch(), onDone()]);
                    }}>
                      <X size={14} /> Delete Permanently
                    </Action>
                  </div>
                </div>
                {isEditing && (
                  <div className="form-row" style={{ alignItems: 'flex-end' }}>
                    <label>
                      Video Title
                      <input value={editTitle} onChange={e => setEditTitle(e.target.value)} />
                    </label>
                    <label>
                      Assigned Lesson
                      <select value={editLessonId} onChange={e => setEditLessonId(e.target.value)}>
                        {lessons.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
                      </select>
                    </label>
                    <label>
                      Duration (seconds)
                      <input
                        type="number"
                        min={1}
                        max={86400}
                        value={editDurationSec}
                        onChange={e => setEditDurationSec(e.target.value)}
                        placeholder="Auto"
                      />
                    </label>
                    <Action run={async () => {
                      const parsedDur = editDurationSec.trim() ? Number(editDurationSec) : undefined;
                      await api(`/videos/${v.id}`, 'PATCH', {
                        title: editTitle.trim() || v.title,
                        lessonId: editLessonId || v.lessonId,
                        ...(parsedDur && Number.isFinite(parsedDur) && parsedDur >= 1 ? { duration: Math.round(parsedDur) } : {})
                      });
                      setEditingVideoId(null);
                      await Promise.all([videosQ.refetch(), onDone()]);
                    }}>
                      <Check size={14} /> Save Video
                    </Action>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(trashedVideosQ.data?.length ?? 0) > 0 && (
        <div className="stack" style={{ gap: 6, marginTop: 6 }}>
          <strong style={{ fontSize: '.9rem' }}>Deleted Videos · Trash ({trashedVideosQ.data!.length})</strong>
          {trashedVideosQ.data!.map(v => (
            <div key={v.id} className="inset inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>{v.title}</strong>
                <small className="muted" style={{ display: 'block' }}>
                  Lesson: {lessons.find(l => l.id === v.lessonId)?.title || 'Lesson'}
                  {' · '}{fmtBytes(v.fileSize)}
                  {' · '}{v.sourceType === 'LINKED' ? 'Linked from Drive' : 'Uploaded'}
                  {v.deletedAt ? ` · Deleted ${new Date(v.deletedAt).toLocaleDateString()}` : ''}
                </small>
              </div>
              <div className="inline" style={{ flexWrap: 'wrap' }}>
                <Action run={async () => {
                  await api(`/videos/${v.id}/restore`, 'POST');
                  await Promise.all([videosQ.refetch(), trashedVideosQ.refetch(), onDone()]);
                }}>
                  <RotateCcw size={14} /> Restore Video
                </Action>
                <Action className="secondary" run={async () => {
                  if (!window.confirm(`Permanently delete "${v.title}" from Trash?${v.sourceType === 'UPLOADED' ? ' Its uploaded file in Google Drive will be permanently deleted.' : ''}`)) return;
                  await api(`/videos/${v.id}?permanent=1`, 'DELETE');
                  await Promise.all([videosQ.refetch(), trashedVideosQ.refetch(), onDone()]);
                }}>
                  <Trash2 size={14} /> Delete Permanently
                </Action>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export type CourseDocumentAsset = {
  id: string;
  courseId: string;
  lessonId: string | null;
  title: string;
  fileSize: number;
  mimeType: string;
  sourceType?: 'UPLOADED' | 'LINKED' | string;
  sortOrder?: number | null;
  createdAt: string;
  viewUrl?: string;
};

export function GoogleDriveVideoPlayer({
  video,
  lessonTitle,
  onProgressSaved
}: {
  video: DriveVideoAsset;
  lessonTitle?: string;
  onProgressSaved?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [useFallbackStream, setUseFallbackStream] = useState(false);
  const [streamError, setStreamError] = useState('');
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const markedStartedRef = useRef<string>('');

  const playbackQ = useQuery({
    queryKey: ['drive-playback', video.id],
    queryFn: () => api<{ url: string; embedUrl?: string; expiresIn: number }>(`/videos/${video.id}/playback-url`),
    staleTime: 30 * 60_000,
    refetchOnWindowFocus: false
  });

  const embedUrl = playbackQ.data?.embedUrl || '';
  const streamUrl = playbackQ.data?.url ? resolveMediaUrl(playbackQ.data.url) : (video.playbackUrl ? resolveMediaUrl(video.playbackUrl) : '');
  const showEmbed = Boolean(embedUrl && !useFallbackStream);

  useEffect(() => {
    setStreamError('');
    setIsBuffering(false);
    setUseFallbackStream(false);
  }, [video.id]);

  // Mark lesson as "In Progress" once on open (no continuous heartbeats or second-by-second tracking).
  useEffect(() => {
    if (markedStartedRef.current === video.id) return;
    markedStartedRef.current = video.id;
    void api(`/videos/${video.id}/progress`, 'POST', {
      playbackPosition: 0,
      watchedDuration: 0,
      completed: Boolean(video.isCompleted)
    })
      .then(() => onProgressSaved?.())
      .catch(() => {});
  }, [video.id]);

  // Release fallback stream immediately when switching lessons or leaving page.
  useEffect(() => {
    return () => {
      const el = videoRef.current;
      if (el) {
        el.pause();
        el.removeAttribute('src');
        el.load();
      }
    };
  }, [video.id, useFallbackStream]);

  function skipBy(seconds: number) {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration)) return;
    el.currentTime = Math.min(Math.max(0, el.currentTime + seconds), el.duration);
  }

  function toggleFullscreen() {
    const el = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el.requestFullscreen) void el.requestFullscreen();
    else el.webkitEnterFullscreen?.();
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="panel-head" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 8 }}>
        <div>
          {lessonTitle && <strong className="inline"><Play size={15} /> {lessonTitle}</strong>}
          {video.description && <small className="muted" style={{ display: 'block' }}>{video.description}</small>}
        </div>
        <div className="inline" style={{ flexWrap: 'wrap', gap: 6 }}>
          {!showEmbed && (
            <>
              <button type="button" className="secondary" onClick={() => skipBy(-10)} title="Back 10 seconds">
                -10s
              </button>
              <button type="button" className="secondary" onClick={() => skipBy(10)} title="Forward 10 seconds">
                +10s
              </button>
              <select
                aria-label="Playback speed"
                value={playbackRate}
                onChange={e => {
                  const rate = Number(e.target.value);
                  setPlaybackRate(rate);
                  if (videoRef.current) videoRef.current.playbackRate = rate;
                }}
                style={{ width: 'auto', minHeight: 34, padding: '4px 8px' }}
              >
                {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(rate => (
                  <option key={rate} value={rate}>{rate}x</option>
                ))}
              </select>
              <button type="button" className="secondary" onClick={toggleFullscreen}>
                Fullscreen
              </button>
            </>
          )}
          {embedUrl && streamUrl && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setStreamError('');
                setUseFallbackStream(prev => !prev);
              }}
            >
              {showEmbed ? 'Use fallback stream' : 'Use Drive player'}
            </button>
          )}
        </div>
      </div>

      <ErrorMessage error={playbackQ.error} />
      {playbackQ.isPending && !embedUrl && <Loading />}

      {showEmbed ? (
        <div style={{ position: 'relative', width: '100%', paddingTop: '56.25%', borderRadius: 10, overflow: 'hidden', background: '#0b1220' }}>
          <iframe
            key={embedUrl}
            src={embedUrl}
            title={lessonTitle || video.title || 'Course video'}
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            sandbox="allow-scripts allow-same-origin allow-presentation"
            referrerPolicy="strict-origin-when-cross-origin"
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
          />
          {/* Subtle translucent shield over the top-right Google Drive pop-out icon */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: 6,
              right: 6,
              width: 48,
              height: 48,
              zIndex: 2,
              background: 'rgba(255, 255, 255, 0.08)',
              backdropFilter: 'blur(14px)',
              WebkitBackdropFilter: 'blur(14px)',
              borderRadius: 10,
              cursor: 'default'
            }}
          />
        </div>
      ) : streamUrl ? (
        <>
          {isBuffering && !streamError && (
            <small className="muted">Buffering video stream…</small>
          )}
          <video
            key={video.id}
            ref={videoRef}
            src={streamUrl}
            controls
            playsInline
            controlsList="nodownload"
            preload="metadata"
            style={{ width: '100%', borderRadius: 10, background: '#0b1220' }}
            onLoadedMetadata={e => {
              e.currentTarget.playbackRate = playbackRate;
              setStreamError('');
              setIsBuffering(false);
            }}
            onWaiting={() => setIsBuffering(true)}
            onStalled={() => setIsBuffering(true)}
            onPlaying={() => {
              setIsBuffering(false);
              setStreamError('');
            }}
            onCanPlay={() => setIsBuffering(false)}
            onEnded={e => {
              const duration = Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : undefined;
              void api(`/videos/${video.id}/progress`, 'POST', {
                playbackPosition: duration ?? 0,
                watchedDuration: duration ?? 0,
                duration,
                completed: true
              })
                .then(() => onProgressSaved?.())
                .catch(() => {});
            }}
            onError={() => {
              setIsBuffering(false);
              setStreamError('Unable to stream video right now. Check your internet connection and tap Retry.');
            }}
          />
        </>
      ) : null}

      {(streamError || playbackQ.error) && (
        <div className="row wrap">
          {streamError && <small style={{ color: '#dc2626' }}>{streamError}</small>}
          <Action className="secondary" run={async () => { setStreamError(''); await playbackQ.refetch(); }}>
            Retry video stream
          </Action>
        </div>
      )}
    </div>
  );
}

export function GoogleDriveDocumentUploader({
  courseId,
  lessons,
  selectedLessonId,
  onOpenDocument,
  onDone
}: {
  courseId: string;
  lessons: { id: string; title: string }[];
  selectedLessonId?: string;
  onOpenDocument: (doc: CourseDocumentAsset) => void;
  onDone: () => Promise<unknown>;
}) {
  const [docMode, setDocMode] = useState<'upload' | 'drive'>('upload');
  const [lessonId, setLessonId] = useState(selectedLessonId || lessons[0]?.id || '');
  const [docTitle, setDocTitle] = useState('');
  const [docStats, setDocStats] = useState<{ pct: number; speedBps: number; transport: 'direct' | 'relay' } | null>(null);
  const [error, setError] = useState('');
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [driveNotice, setDriveNotice] = useState('');
  const [driveError, setDriveError] = useState('');
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editDocTitle, setEditDocTitle] = useState('');
  const [editDocLessonId, setEditDocLessonId] = useState('');
  const pickerRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (selectedLessonId) setLessonId(selectedLessonId);
  }, [selectedLessonId]);

  const docsQ = useQuery({
    queryKey: ['course-documents', courseId],
    queryFn: () => api<CourseDocumentAsset[]>(`/documents/course/${courseId}`)
  });
  const trashedDocsQ = useQuery({
    queryKey: ['course-documents-trash', courseId],
    queryFn: () => api<(CourseDocumentAsset & { deletedAt?: string })[]>(`/documents/course/${courseId}/trash`)
  });

  async function attachDriveDocument(fileIdOrUrl: string, suggestedTitle?: string, _duration?: number | null, trackingId?: string) {
    setDriveError('');
    setDriveNotice('');
    setLinkingId(trackingId || fileIdOrUrl);
    try {
      const fallbackTitle = lessons.find(l => l.id === lessonId)?.title
        ? `${lessons.find(l => l.id === lessonId)!.title} Notes`
        : suggestedTitle || 'Course Notes';
      await api('/documents/link-drive', 'POST', {
        courseId,
        lessonId: lessonId || null,
        fileIdOrUrl: fileIdOrUrl.trim(),
        title: docTitle.trim() || suggestedTitle || fallbackTitle
      });
      setDocTitle('');
      setDriveNotice('Added PDF document from Google Drive location.');
      await Promise.all([docsQ.refetch(), onDone()]);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to link PDF from Google Drive.');
    } finally {
      setLinkingId(null);
    }
  }

  async function uploadPdf(file?: File) {
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Select a valid PDF document.');
      return;
    }
    setError('');
    setDocStats({ pct: 0, speedBps: 0, transport: 'direct' });
    try {
      const fallbackTitle = lessons.find(l => l.id === lessonId)?.title
        ? `${lessons.find(l => l.id === lessonId)!.title} Notes`
        : 'Course Notes';
      const chosenTitle = docTitle.trim() || fallbackTitle;
      const init = await api<{
        documentId: string; uploadToken: string; chunkSize: number; directUploadUrl?: string; directChunkSize?: number;
      }>('/documents/upload/init', 'POST', {
        courseId,
        lessonId: lessonId || undefined,
        title: chosenTitle,
        fileName: file.name,
        fileSize: file.size,
        mimeType: 'application/pdf'
      });
      const result = await uploadResumableFile({
        file,
        mimeType: 'application/pdf',
        directUploadUrl: init.directUploadUrl,
        directChunkSize: init.directChunkSize,
        proxyPath: `/documents/upload/${init.documentId}/chunk`,
        proxyChunkSize: init.chunkSize,
        proxyHeaders: { 'x-upload-token': init.uploadToken },
        onProgress: (uploaded, speedBps, _eta, transport) => {
          setDocStats({
            pct: Math.min(100, Math.round((uploaded / file.size) * 100)),
            speedBps,
            transport
          });
        }
      });
      if (result.completedViaDirect && result.fileId) {
        await api(`/documents/upload/${init.documentId}/complete`, 'POST', {
          uploadToken: init.uploadToken,
          googleDriveFileId: result.fileId
        });
      }
      setDocTitle('');
      await Promise.all([docsQ.refetch(), onDone()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF upload failed');
    } finally {
      setDocStats(null);
    }
  }

  return (
    <div className="panel stack" style={{ marginTop: 12 }}>
      <div className="panel-head" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h4><FileText size={16} /> Course Notes Documents (PDF)</h4>
          <small className="muted">Upload PDF study notes (up to 6 GB) or attach an existing PDF directly from Google Drive.</small>
        </div>
        <div className="inline" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className={docMode === 'upload' ? '' : 'secondary'}
            onClick={() => setDocMode('upload')}
          >
            <Upload size={14} /> Upload PDF
          </button>
          <button
            type="button"
            className={docMode === 'drive' ? '' : 'secondary'}
            onClick={() => setDocMode('drive')}
          >
            <FolderOpen size={14} /> Add PDF from Drive
          </button>
        </div>
      </div>

      <div className="form-row">
        <label>
          Topic / Lesson
          <select value={lessonId} onChange={e => setLessonId(e.target.value)}>
            <option value="">General course notes</option>
            {lessons.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
          </select>
        </label>
        <label>
          Document notes title (optional)
          <input value={docTitle} onChange={e => setDocTitle(e.target.value)} placeholder="Defaults to topic title Notes" />
        </label>
      </div>

      <input
        ref={pickerRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: 'none' }}
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          void uploadPdf(file);
        }}
      />

      {docMode === 'upload' ? (
        <>
          <div className="row wrap">
            <button
              type="button"
              className="primary"
              disabled={docStats !== null}
              onClick={() => pickerRef.current?.click()}
            >
              <Upload size={15} /> {docStats !== null ? `Uploading PDF (${docStats.pct}%)…` : 'Upload PDF Notes'}
            </button>
            {docStats && docStats.speedBps > 0 && (
              <small className="muted">
                {fmtMbps(docStats.speedBps)} ({fmtBytes(docStats.speedBps)}/s) · {docStats.transport === 'direct' ? 'Direct Drive' : 'Server Relay'}
              </small>
            )}
          </div>

          {docStats !== null && <progress value={docStats.pct} max={100} />}
          {error && <small style={{ color: '#dc2626' }}>{error}</small>}
        </>
      ) : (
        <DriveLocationBrowser
          courseId={courseId}
          kind="document"
          actionLabel="Attach PDF"
          linkingId={linkingId}
          notice={driveNotice}
          error={driveError}
          onAttach={attachDriveDocument}
        />
      )}

      {(docsQ.data?.length ?? 0) > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <strong style={{ fontSize: '.9rem' }}>Course PDF Notes ({docsQ.data!.length})</strong>
          {docsQ.data!.map((doc, idx) => {
            const isEditing = editingDocId === doc.id;
            const assignedLesson = lessons.find(l => l.id === doc.lessonId)?.title || 'General course notes';
            return (
              <div key={doc.id} className="inset stack" style={{ gap: 8 }}>
                <div className="inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong>{doc.title}</strong>
                    <small className="muted" style={{ display: 'block' }}>
                      {assignedLesson} · {fmtBytes(doc.fileSize)} · {doc.sourceType === 'LINKED' ? 'Linked from Drive' : 'Uploaded'}
                    </small>
                  </div>
                  <div className="inline" style={{ flexWrap: 'wrap' }}>
                    {doc.viewUrl && (
                      <button type="button" className="secondary" onClick={() => onOpenDocument(doc)}>
                        <FileText size={14} /> Open PDF
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      disabled={idx === 0}
                      title="Move up"
                      onClick={async () => {
                        await api('/documents/reorder', 'POST', { courseId, documentId: doc.id, direction: 'up' });
                        await Promise.all([docsQ.refetch(), onDone()]);
                      }}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={idx === docsQ.data!.length - 1}
                      title="Move down"
                      onClick={async () => {
                        await api('/documents/reorder', 'POST', { courseId, documentId: doc.id, direction: 'down' });
                        await Promise.all([docsQ.refetch(), onDone()]);
                      }}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        if (isEditing) {
                          setEditingDocId(null);
                        } else {
                          setEditingDocId(doc.id);
                          setEditDocTitle(doc.title);
                          setEditDocLessonId(doc.lessonId ?? '');
                        }
                      }}
                    >
                      <Pencil size={14} /> {isEditing ? 'Close' : 'Edit'}
                    </button>
                    <Action
                      className="secondary"
                      run={async () => {
                        await api(`/documents/${doc.id}`, 'DELETE');
                        await Promise.all([docsQ.refetch(), trashedDocsQ.refetch(), onDone()]);
                      }}
                    >
                      <Trash2 size={14} /> Move to Trash
                    </Action>
                    <Action
                      className="secondary"
                      run={async () => {
                        if (!window.confirm(`Permanently delete "${doc.title}"?${doc.sourceType === 'UPLOADED' ? ' Uploaded copy in Google Drive will also be deleted.' : ''}`)) return;
                        await api(`/documents/${doc.id}?permanent=1`, 'DELETE');
                        await Promise.all([docsQ.refetch(), trashedDocsQ.refetch(), onDone()]);
                      }}
                    >
                      <X size={14} /> Delete Permanently
                    </Action>
                  </div>
                </div>
                {isEditing && (
                  <div className="form-row" style={{ alignItems: 'flex-end' }}>
                    <label>
                      Document Title
                      <input value={editDocTitle} onChange={e => setEditDocTitle(e.target.value)} />
                    </label>
                    <label>
                      Topic / Lesson
                      <select value={editDocLessonId} onChange={e => setEditDocLessonId(e.target.value)}>
                        <option value="">General course notes</option>
                        {lessons.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
                      </select>
                    </label>
                    <Action run={async () => {
                      await api(`/documents/${doc.id}`, 'PATCH', {
                        title: editDocTitle.trim() || doc.title,
                        lessonId: editDocLessonId || null
                      });
                      setEditingDocId(null);
                      await Promise.all([docsQ.refetch(), onDone()]);
                    }}>
                      <Check size={14} /> Save PDF
                    </Action>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(trashedDocsQ.data?.length ?? 0) > 0 && (
        <div className="stack" style={{ gap: 6, marginTop: 6 }}>
          <strong style={{ fontSize: '.9rem' }}>Deleted PDFs · Trash ({trashedDocsQ.data!.length})</strong>
          {trashedDocsQ.data!.map(doc => (
            <div key={doc.id} className="inset inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>{doc.title}</strong>
                <small className="muted" style={{ display: 'block' }}>
                  {fmtBytes(doc.fileSize)} · {doc.sourceType === 'LINKED' ? 'Linked from Drive' : 'Uploaded'}
                  {doc.deletedAt ? ` · Deleted ${new Date(doc.deletedAt).toLocaleDateString()}` : ''}
                </small>
              </div>
              <div className="inline" style={{ flexWrap: 'wrap' }}>
                <Action run={async () => {
                  await api(`/documents/${doc.id}/restore`, 'POST');
                  await Promise.all([docsQ.refetch(), trashedDocsQ.refetch(), onDone()]);
                }}>
                  <RotateCcw size={14} /> Restore PDF
                </Action>
                <Action className="secondary" run={async () => {
                  if (!window.confirm(`Permanently delete "${doc.title}" from Trash?${doc.sourceType === 'UPLOADED' ? ' Its uploaded file in Google Drive will also be deleted.' : ''}`)) return;
                  await api(`/documents/${doc.id}?permanent=1`, 'DELETE');
                  await Promise.all([docsQ.refetch(), trashedDocsQ.refetch(), onDone()]);
                }}>
                  <Trash2 size={14} /> Delete Permanently
                </Action>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
