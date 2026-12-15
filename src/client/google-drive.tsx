import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, AlertTriangle, CheckCircle2, Cloud, CloudOff, FileText, Film,
  HardDrive, Play, RefreshCw, RotateCcw, Trash2, Upload, X
} from 'lucide-react';
import { api, apiUploadChunk, directPutDriveChunk, probeVideoDurationSeconds, resolveMediaUrl } from './api';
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
  onProgress: (uploadedBytes: number, speedBps: number, etaSeconds: number | null) => void;
}): Promise<{ fileId?: string; completedViaDirect: boolean }> {
  let offset = opts.initialOffset ?? 0;
  let useDirect = Boolean(opts.directUploadUrl);
  let directFileId: string | undefined;
  let completedViaDirect = false;
  const startedAt = Date.now();
  const baseOffset = offset;

  const report = (currentTotalBytes: number) => {
    const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
    const sessionBytes = Math.max(0, currentTotalBytes - baseOffset);
    const speedBps = sessionBytes / elapsedSec;
    const remaining = Math.max(0, opts.file.size - currentTotalBytes);
    const eta = speedBps > 0 ? remaining / speedBps : null;
    opts.onProgress(currentTotalBytes, speedBps, eta);
  };

  while (offset < opts.file.size) {
    if (opts.signal?.aborted) throw new Error('Upload cancelled');
    const stepSize = useDirect ? (opts.directChunkSize || 32 * 1024 * 1024) : (opts.proxyChunkSize || 32 * 1024 * 1024);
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
        if (res.status >= 200 && res.status < 300) {
          directFileId = res.fileId;
          completedViaDirect = true;
          offset = opts.file.size;
        } else {
          offset = res.nextOffset ?? end;
        }
        report(offset);
        continue;
      } catch (err) {
        if (err instanceof Error && err.message === 'DIRECT_CORS_OR_NETWORK' && offset === 0) {
          useDirect = false;
          continue;
        }
        throw err;
      }
    }

    const res = await apiUploadChunk<{ uploadedBytes?: number; googleDriveFileId?: string }>(
      opts.proxyPath,
      blob,
      contentRange,
      opts.signal,
      opts.proxyHeaders,
      loadedInChunk => report(Math.min(opts.file.size, offset + loadedInChunk))
    );
    if (res.googleDriveFileId) directFileId = res.googleDriveFileId;
    offset = res.uploadedBytes ?? end;
    report(offset);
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
  videoId?: string;
  uploadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  status: 'queued' | 'uploading' | 'completed' | 'failed' | 'cancelled';
  error?: string;
};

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
  const [drag, setDrag] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [lessonId, setLessonId] = useState(selectedLessonId || lessons[0]?.id || '');
  const [replaceVideoId, setReplaceVideoId] = useState('');
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());

  useEffect(() => {
    if (selectedLessonId) setLessonId(selectedLessonId);
  }, [selectedLessonId]);

  const videosQ = useQuery({
    queryKey: ['course-drive-videos', courseId],
    queryFn: () => api<DriveVideoAsset[]>(`/videos/course/${courseId}`)
  });

  function updateItem(localId: string, patch: Partial<UploadQueueItem>) {
    setQueue(prev => prev.map(item => (item.localId === localId ? { ...item, ...patch } : item)));
  }

  async function runUpload(item: UploadQueueItem, resumeExisting = false) {
    const ac = new AbortController();
    controllersRef.current.set(item.localId, ac);
    updateItem(item.localId, { status: 'uploading', error: undefined });

    try {
      let videoId = item.videoId;
      let offset = 0;
      let proxyChunkSize = 32 * 1024 * 1024;
      let directUploadUrl: string | undefined;
      let directChunkSize: number | undefined;
      const mimeType = item.file.type || 'video/mp4';

      if (resumeExisting && videoId) {
        const st = await api<{ uploadedBytes: number }>(`/videos/upload/${videoId}/status`);
        offset = st.uploadedBytes || 0;
      } else {
        const detectedDuration = await probeVideoDurationSeconds(item.file);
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
          duration: detectedDuration,
          replaceVideoId: replaceVideoId || undefined
        });
        videoId = init.videoId;
        proxyChunkSize = init.chunkSize || proxyChunkSize;
        directUploadUrl = init.directUploadUrl;
        directChunkSize = init.directChunkSize;
        updateItem(item.localId, { videoId });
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
        onProgress: (uploadedBytes, speedBps, etaSeconds) => {
          updateItem(item.localId, { uploadedBytes, speedBps, etaSeconds });
        }
      });

      await api(`/videos/upload/${videoId}/complete`, 'POST', result.fileId ? { googleDriveFileId: result.fileId } : {});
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
    const items: UploadQueueItem[] = Array.from(files).map(file => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      title: title.trim() || lessonTitle,
      description: description.trim(),
      lessonId,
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
    for (const item of items) {
      void runUpload(item, false);
    }
  }

  return (
    <div className="panel stack" style={{ marginTop: 12 }}>
      <div className="panel-head" style={{ marginBottom: 0 }}>
        <div>
          <h4><HardDrive size={16} /> Google Drive Resumable Video Upload</h4>
          <small className="muted">Upload one or more course videos (MP4, WebM, MOV, MKV · up to 6 GB each) directly to Google Drive with automatic folder organization.</small>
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
                    {item.status === 'uploading' && item.speedBps > 0 ? ` · ${fmtBytes(item.speedBps)}/s · ETA ${fmtEta(item.etaSeconds)}` : ''}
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
          {videosQ.data!.map(v => (
            <div key={v.id} className="inset inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>{lessons.find(l => l.id === v.lessonId)?.title || 'Lesson video'}</strong>
                <small className="muted" style={{ display: 'block' }}>
                  {fmtBytes(v.fileSize)} · Upload: {v.uploadStatus} · Visibility: {v.publicationStatus}
                </small>
              </div>
              <div className="inline">
                {v.uploadStatus === 'COMPLETED' && v.publicationStatus !== 'PUBLISHED' && (
                  <Action run={async () => {
                    await api(`/videos/${v.id}/publish`, 'POST');
                    await videosQ.refetch();
                  }}>
                    Publish
                  </Action>
                )}
                <Action className="secondary" run={async () => {
                  if (!window.confirm(`Delete "${v.title}" from Google Drive?`)) return;
                  await api(`/videos/${v.id}`, 'DELETE');
                  await videosQ.refetch();
                }}>
                  <Trash2 size={14} /> Delete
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
  const [streamError, setStreamError] = useState('');
  const lastSavedAt = useRef(0);
  const restored = useRef(false);

  const playbackQ = useQuery({
    queryKey: ['drive-playback', video.id],
    queryFn: () => api<{ url: string; expiresIn: number }>(`/videos/${video.id}/playback-url`),
    initialData: video.playbackUrl ? { url: video.playbackUrl, expiresIn: video.playbackUrlExpiresIn ?? 3600 } : undefined,
    initialDataUpdatedAt: video.playbackUrl ? Date.now() : undefined,
    staleTime: 30 * 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: q => (q.state.data ? Math.max(30_000, (q.state.data.expiresIn - 60) * 1000) : false)
  });

  const streamUrl = playbackQ.data?.url ? resolveMediaUrl(playbackQ.data.url) : '';

  useEffect(() => {
    setStreamError('');
  }, [streamUrl]);

  async function saveProgress(currentTime: number, duration: number, force = false) {
    const now = Date.now();
    if (!force && now - lastSavedAt.current < 5000) return;
    lastSavedAt.current = now;
    try {
      await api(`/videos/${video.id}/progress`, 'POST', {
        playbackPosition: currentTime,
        watchedDuration: currentTime,
        duration: Number.isFinite(duration) ? duration : undefined,
        completed: duration > 0 && currentTime / duration >= 0.9
      });
      onProgressSaved?.();
    } catch {}
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="panel-head" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 8 }}>
        <div>
          {lessonTitle && <strong className="inline"><Play size={15} /> {lessonTitle}</strong>}
          {video.description && <small className="muted" style={{ display: 'block' }}>{video.description}</small>}
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const el = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
            if (!el) return;
            if (el.requestFullscreen) void el.requestFullscreen();
            else el.webkitEnterFullscreen?.();
          }}
        >
          Fullscreen
        </button>
      </div>

      <ErrorMessage error={playbackQ.error} />
      {playbackQ.isPending && <Loading />}
      {streamUrl && (
        <video
          key={video.id}
          ref={videoRef}
          src={streamUrl}
          controls
          playsInline
          controlsList="nodownload noplaybackrate"
          disablePictureInPicture
          preload="auto"
          style={{ width: '100%', borderRadius: 10, background: '#0b1220' }}
          onLoadedMetadata={e => {
            const el = e.currentTarget;
            setStreamError('');
            const actualDuration = Number.isFinite(el.duration) && el.duration >= 1 ? Math.round(el.duration) : 0;
            if (!restored.current && video.playbackPosition && video.playbackPosition > 0 && Number.isFinite(el.duration)) {
              restored.current = true;
              el.currentTime = Math.min(video.playbackPosition, Math.max(0, el.duration - 2));
            }
            if (actualDuration > 0 && actualDuration !== Math.round(video.duration ?? 0)) {
              void saveProgress(el.currentTime || 0, actualDuration, true);
            }
          }}
          onTimeUpdate={e => {
            const el = e.currentTarget;
            void saveProgress(el.currentTime, el.duration, false);
          }}
          onPause={e => {
            const el = e.currentTarget;
            void saveProgress(el.currentTime, el.duration, true);
          }}
          onEnded={e => {
            const el = e.currentTarget;
            void saveProgress(el.duration || el.currentTime, el.duration, true);
          }}
          onError={() => setStreamError('Unable to stream video from Google Drive. Verify connection and permissions.')}
        />
      )}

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
  const [lessonId, setLessonId] = useState(selectedLessonId || lessons[0]?.id || '');
  const [docTitle, setDocTitle] = useState('');
  const [busyPct, setBusyPct] = useState<number | null>(null);
  const [error, setError] = useState('');
  const pickerRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (selectedLessonId) setLessonId(selectedLessonId);
  }, [selectedLessonId]);

  const docsQ = useQuery({
    queryKey: ['course-documents', courseId],
    queryFn: () => api<CourseDocumentAsset[]>(`/documents/course/${courseId}`)
  });

  async function uploadPdf(file?: File) {
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Select a valid PDF document.');
      return;
    }
    setError('');
    setBusyPct(0);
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
        onProgress: uploaded => setBusyPct(Math.min(100, Math.round((uploaded / file.size) * 100)))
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
      setBusyPct(null);
    }
  }

  return (
    <div className="panel stack" style={{ marginTop: 12 }}>
      <div className="panel-head" style={{ marginBottom: 0 }}>
        <div>
          <h4><FileText size={16} /> Course Notes Document Upload (PDF)</h4>
          <small className="muted">Upload PDF study notes (up to 6 GB) for students to read directly inside the app.</small>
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

      <div className="row wrap">
        <button
          type="button"
          className="primary"
          disabled={busyPct !== null}
          onClick={() => pickerRef.current?.click()}
        >
          <Upload size={15} /> {busyPct !== null ? `Uploading PDF (${busyPct}%)…` : 'Upload PDF Notes'}
        </button>
      </div>

      {busyPct !== null && <progress value={busyPct} max={100} />}
      {error && <small style={{ color: '#dc2626' }}>{error}</small>}

      {(docsQ.data?.length ?? 0) > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <strong style={{ fontSize: '.9rem' }}>Uploaded PDF Notes</strong>
          {docsQ.data!.map(doc => (
            <div key={doc.id} className="inset inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>{doc.title}</strong>
                <small className="muted" style={{ display: 'block' }}>{fmtBytes(doc.fileSize)} · PDF Notes</small>
              </div>
              <div className="inline">
                {doc.viewUrl && (
                  <button type="button" className="secondary" onClick={() => onOpenDocument(doc)}>
                    <FileText size={14} /> Open PDF
                  </button>
                )}
                <Action
                  className="secondary"
                  run={async () => {
                    await api(`/documents/${doc.id}`, 'DELETE');
                    await Promise.all([docsQ.refetch(), onDone()]);
                  }}
                >
                  <Trash2 size={14} /> Delete
                </Action>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
