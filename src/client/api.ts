const DEFAULT_MOBILE_SERVER = 'https://api.nexusgpoly.in';

try {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    localStorage.removeItem('nexus_server_url');
    localStorage.removeItem('nexus_server_url_v2');
  }
} catch {}

export type MobileBackAction = 'minimize' | 'double_back' | 'confirm';
export type MobileExitMode = 'close' | 'minimize';
export type MobileSensitivity = 'relaxed' | 'standard' | 'responsive';
export type MobileDeviceSettings = {
  backAction: MobileBackAction;
  exitMode: MobileExitMode;
  sensitivity: MobileSensitivity;
  keepScreenAwake: boolean;
  hapticFeedback: boolean;
  textScale: number;
  notificationsGranted: boolean;
  backgroundAllowed: boolean;
  sdkInt?: number;
};

export type MobileUpdateState = {
  installedVersionCode: number;
  installedVersionName: string;
  remoteVersionCode: number;
  remoteVersionName: string;
  releaseNotes: string;
  updateAvailable: boolean;
  downloaded: boolean;
  downloading: boolean;
  canInstallPackages: boolean;
  autoUpdateEnabled: boolean;
  lastCheckedAt: number;
  lastError: string;
};

type NexusDeviceApi = {
  getSettings?: () => string;
  updateSettings?: (backAction: string, sensitivity: string, keepScreenAwake: boolean, exitMode: string, hapticFeedback: boolean, textScale: number) => void;
  setDrawerOpen?: (open: boolean) => void;
  minimizeApp?: () => void;
  exitApp?: () => void;
  requestNotificationPermission?: () => boolean;
  requestBackgroundActivityPermission?: () => boolean;
  showNotification?: (title: string, body: string) => boolean;
  syncNotificationSession?: (userId: string, token: string, apiBase: string, seenIdsJson: string) => void;
  markNotificationsSeen?: (idsJson: string) => void;
  clearNotificationSession?: () => void;
  getUpdateState?: () => string;
  checkForAppUpdates?: (force: boolean) => void;
  installAppUpdate?: () => boolean;
};

function nexusBridge(): NexusDeviceApi | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as { NexusDevice?: NexusDeviceApi }).NexusDevice;
}

export function getMobileSettings(): MobileDeviceSettings {
  try {
    const raw = nexusBridge()?.getSettings?.();
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MobileDeviceSettings>;
      return {
        backAction: parsed.backAction ?? 'double_back',
        exitMode: parsed.exitMode ?? 'close',
        sensitivity: parsed.sensitivity ?? 'standard',
        keepScreenAwake: parsed.keepScreenAwake ?? true,
        hapticFeedback: parsed.hapticFeedback ?? true,
        textScale: typeof parsed.textScale === 'number' ? parsed.textScale : 100,
        notificationsGranted: Boolean(parsed.notificationsGranted),
        backgroundAllowed: Boolean(parsed.backgroundAllowed),
        sdkInt: parsed.sdkInt
      };
    }
  } catch {}
  return {
    backAction: 'double_back',
    exitMode: 'close',
    sensitivity: 'standard',
    keepScreenAwake: true,
    hapticFeedback: true,
    textScale: 100,
    notificationsGranted: false,
    backgroundAllowed: false
  };
}

export function updateMobileSettings(next: Pick<MobileDeviceSettings, 'backAction' | 'exitMode' | 'sensitivity' | 'keepScreenAwake' | 'hapticFeedback' | 'textScale'>) {
  try {
    nexusBridge()?.updateSettings?.(next.backAction, next.sensitivity, next.keepScreenAwake, next.exitMode, next.hapticFeedback, next.textScale);
  } catch {}
}

export function syncDrawerState(open: boolean) {
  try {
    nexusBridge()?.setDrawerOpen?.(open);
  } catch {}
}

export function minimizeMobileApp() {
  try {
    nexusBridge()?.minimizeApp?.();
  } catch {}
}

export function exitMobileApp() {
  try {
    nexusBridge()?.exitApp?.();
  } catch {}
}

export function requestMobileNotificationPermission() {
  try {
    return Boolean(nexusBridge()?.requestNotificationPermission?.());
  } catch {
    return false;
  }
}

export function requestMobileBackgroundActivity() {
  try {
    return Boolean(nexusBridge()?.requestBackgroundActivityPermission?.());
  } catch {
    return false;
  }
}

export function sendMobileNotification(title: string, body: string): boolean {
  try {
    return Boolean(nexusBridge()?.showNotification?.(title, body));
  } catch {
    return false;
  }
}

export async function syncNativeNotificationSession(userId: string) {
  if (!isNativeApp()) return;
  try {
    const res = await api<{ token: string; userId: string }>('/auth/notification-token');
    const seenJson = typeof localStorage !== 'undefined'
      ? (localStorage.getItem(`nexus_seen_notifs_${userId}`) || '[]')
      : '[]';
    nexusBridge()?.syncNotificationSession?.(userId, res.token, getApiOrigin(), seenJson);
  } catch {}
}

export function syncNativeSeenNotifications(ids: string[]) {
  if (!isNativeApp()) return;
  try {
    nexusBridge()?.markNotificationsSeen?.(JSON.stringify(ids.slice(-150)));
  } catch {}
}

export function clearNativeNotificationSession() {
  if (!isNativeApp()) return;
  try {
    nexusBridge()?.clearNotificationSession?.();
  } catch {}
}

export function getMobileUpdateState(): MobileUpdateState | null {
  if (!isNativeApp()) return null;
  try {
    const raw = nexusBridge()?.getUpdateState?.();
    if (!raw) return null;
    return JSON.parse(raw) as MobileUpdateState;
  } catch {
    return null;
  }
}

export function checkMobileAppUpdates(force = true) {
  if (!isNativeApp()) return;
  try {
    nexusBridge()?.checkForAppUpdates?.(force);
  } catch {}
}

export function installMobileAppUpdate(): boolean {
  if (!isNativeApp()) return false;
  try {
    return Boolean(nexusBridge()?.installAppUpdate?.());
  } catch {
    return false;
  }
}

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (nexusBridge()) return true;
  const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export function syncNativeStatusBar(style: 'LIGHT' | 'DARK') {
  if (!isNativeApp()) return;
  const cap = (window as { Capacitor?: { Plugins?: { SystemBars?: { setStyle?: (opts: { style: string; bar?: string }) => Promise<void> } } } }).Capacitor;
  void cap?.Plugins?.SystemBars?.setStyle?.({ style, bar: 'StatusBar' }).catch(() => {});
}

function normalizeApiBase(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned) return '/api';
  return cleaned.endsWith('/api') ? cleaned : `${cleaned}/api`;
}

export function getServerBaseUrl(): string {
  if (!isNativeApp()) {
    const envUrl = import.meta.env.VITE_API_URL;
    return envUrl ? envUrl.trim().replace(/\/api\/?$/, '').replace(/\/+$/, '') : '';
  }
  return DEFAULT_MOBILE_SERVER;
}

export function getApiOrigin(): string {
  if (isNativeApp()) return normalizeApiBase(DEFAULT_MOBILE_SERVER);
  const envUrl = import.meta.env.VITE_API_URL;
  return envUrl ? normalizeApiBase(envUrl) : '/api';
}

export function getAuthHeaders(): Record<string, string> {
  return {
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
    ...(activeRole ? { 'X-Nexus-Role': activeRole } : {})
  };
}

export function resolveMediaUrl(url: string): string {
  if (!url || !isNativeApp()) return url;
  if (url.startsWith('/')) {
    return getServerBaseUrl() + url;
  }
  try {
    const parsed = new URL(url);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      const target = new URL(getServerBaseUrl());
      parsed.protocol = target.protocol;
      parsed.host = target.host;
      return parsed.toString();
    }
  } catch {}
  return url;
}

export type Viewer = { id: string; name: string; email: string; roles: string[]; departmentId: string | null };
type Session = { token: string; user: Viewer };
let token = '';
let activeRole = '';
export function setActiveRole(role: string) { activeRole = role; }
let refresh: Promise<Session> | undefined;

function retryAfterDelayMs(response: Response, attempt: number): number {
  const raw = response.headers.get('retry-after');
  if (raw) {
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs > 0) return Math.min(8000, secs * 1000);
    const until = Date.parse(raw);
    if (Number.isFinite(until)) return Math.min(8000, Math.max(300, until - Date.now()));
  }
  return Math.min(6000, 600 * 2 ** attempt + Math.floor(Math.random() * 350));
}

async function request(path: string, method: string, data?: unknown, signal?: AbortSignal) {
  return fetch(getApiOrigin() + path, {
    method, credentials: 'include', signal, headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(activeRole ? { 'X-Nexus-Role': activeRole } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
}
async function checked(response: Response) {
  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const isHtml = contentType.includes('text/html');
    const error = isHtml ? {} : await response.json().catch(() => ({}));
    if (error && (error.message || Array.isArray(error.message))) {
      throw new Error(Array.isArray(error.message) ? error.message.join(', ') : String(error.message));
    }
    if (response.status === 413) throw new Error('The uploaded file or request is too large (413).');
    if (response.status === 429) throw new Error('Server is temporarily busy (429). Please wait a moment and try again.');
    if (response.status === 502) throw new Error('Backend server is temporarily unavailable (502). Please retry in a moment.');
    if (response.status === 503) throw new Error('Service is temporarily unavailable (503). Please retry shortly.');
    if (response.status === 504) throw new Error('The request timed out waiting for the backend (504).');
    if (isHtml) throw new Error('Received an unexpected HTML response from the API endpoint (' + response.status + ').');
    throw new Error('Request failed (' + response.status + ')');
  }
  return response;
}
async function parseJsonResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error('Received an unexpected HTML page instead of JSON from the API. Check the backend proxy configuration.');
  }
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('Invalid JSON response from server.');
  }
}
export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const upperMethod = method.toUpperCase();
  const canRetry429 = upperMethod === 'GET' || upperMethod === 'HEAD';
  let response = await request(path, method, data);
  if (response.status === 401 && !path.startsWith('/auth/')) {
    await restore();
    response = await request(path, method, data);
  }
  for (let attempt = 0; canRetry429 && response.status === 429 && attempt < 2; attempt++) {
    await new Promise(resolve => setTimeout(resolve, retryAfterDelayMs(response, attempt)));
    response = await request(path, method, data);
  }
  return parseJsonResponse<T>(await checked(response));
}

export async function apiUploadChunk<T>(
  path: string,
  chunk: Blob,
  contentRange: string,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>,
  onLoaded?: (loadedBytesInChunk: number) => void
): Promise<T> {
  const sendXhr = () =>
    new Promise<{ status: number; bodyText: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PATCH', getApiOrigin() + path);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('Content-Range', contentRange);
      if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      if (activeRole) xhr.setRequestHeader('X-Nexus-Role', activeRole);
      if (extraHeaders) {
        for (const [k, v] of Object.entries(extraHeaders)) xhr.setRequestHeader(k, v);
      }
      if (signal) {
        if (signal.aborted) {
          reject(new Error('Upload cancelled'));
          return;
        }
        signal.addEventListener('abort', () => xhr.abort(), { once: true });
      }
      if (onLoaded) {
        xhr.upload.onprogress = evt => {
          if (evt.lengthComputable) onLoaded(evt.loaded);
        };
      }
      xhr.onload = () => resolve({ status: xhr.status, bodyText: xhr.responseText || '' });
      xhr.onerror = () => reject(new Error('Chunk upload network error'));
      xhr.onabort = () => reject(new Error('Upload cancelled'));
      xhr.send(chunk);
    });

  let res = await sendXhr();
  if (res.status === 401) {
    await restore();
    res = await sendXhr();
  }
  if (res.status < 200 || res.status >= 300) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const parsed = JSON.parse(res.bodyText);
      errMsg = Array.isArray(parsed.message) ? parsed.message.join(', ') : parsed.message || errMsg;
    } catch {}
    throw new Error(errMsg);
  }
  return JSON.parse(res.bodyText) as T;
}

export async function directPutDriveChunk(
  uploadUrl: string,
  chunk: Blob,
  contentRange: string,
  contentType: string,
  signal?: AbortSignal,
  onLoaded?: (loadedBytesInChunk: number) => void
): Promise<{ status: number; nextOffset?: number; fileId?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Range', contentRange);
    xhr.setRequestHeader('Content-Type', contentType);
    if (signal) {
      if (signal.aborted) {
        reject(new Error('Upload cancelled'));
        return;
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    if (onLoaded) {
      xhr.upload.onprogress = evt => {
        if (evt.lengthComputable) onLoaded(evt.loaded);
      };
    }
    xhr.onload = () => {
      if (xhr.status === 308) {
        const range = xhr.getResponseHeader('Range');
        const m = range?.match(/bytes=\d+-(\d+)/i);
        resolve({ status: 308, nextOffset: m ? Number(m[1]) + 1 : undefined });
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        let fileId: string | undefined;
        try {
          fileId = (JSON.parse(xhr.responseText || '{}') as { id?: string }).id;
        } catch {}
        resolve({ status: xhr.status, fileId });
        return;
      }
      reject(new Error(`Google Drive upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('DIRECT_CORS_OR_NETWORK'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    xhr.send(chunk);
  });
}

export async function probeDriveUploadOffset(
  uploadUrl: string,
  totalBytes: number,
  signal?: AbortSignal
): Promise<{ status: number; nextOffset?: number; fileId?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Range', `bytes */${totalBytes}`);
    if (signal) {
      if (signal.aborted) {
        reject(new Error('Upload cancelled'));
        return;
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.onload = () => {
      if (xhr.status === 308) {
        const range = xhr.getResponseHeader('Range');
        const m = range?.match(/bytes=\d+-(\d+)/i);
        resolve({ status: 308, nextOffset: m ? Number(m[1]) + 1 : 0 });
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        let fileId: string | undefined;
        try {
          fileId = (JSON.parse(xhr.responseText || '{}') as { id?: string }).id;
        } catch {}
        resolve({ status: xhr.status, nextOffset: totalBytes, fileId });
        return;
      }
      reject(new Error(`Probe failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('DIRECT_CORS_OR_NETWORK'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    xhr.send();
  });
}
export function restore() {
  if (!refresh) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Error('Session restore timed out'));
      }, 6000);
    });
    const reqPromise = request('/auth/refresh', 'POST', undefined, controller?.signal)
      .then(checked)
      .then(res => res.json() as Promise<Session>)
      .then(session => {
        token = session.token;
        return session;
      });
    refresh = Promise.race([reqPromise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
      refresh = undefined;
    });
  }
  return refresh;
}
export type LoginResult =
  | { requiresTwoFactor: false; user: Viewer }
  | { requiresTwoFactor: true; challengeToken: string; user: { id: string; name: string; email: string } };

export async function login(identifier: string, password: string): Promise<LoginResult> {
  const res = await api<(Session & { requiresTwoFactor?: false }) | { requiresTwoFactor: true; challengeToken: string; user: { id: string; name: string; email: string } }>(
    '/auth/login',
    'POST',
    { identifier, password }
  );
  if ('requiresTwoFactor' in res && res.requiresTwoFactor) {
    return { requiresTwoFactor: true, challengeToken: res.challengeToken, user: res.user };
  }
  token = (res as Session).token;
  return { requiresTwoFactor: false, user: (res as Session).user };
}

export async function verifyTwoFactorLogin(challengeToken: string, code: string): Promise<Viewer> {
  const session = await api<Session>('/auth/login/2fa', 'POST', { challengeToken, code });
  token = session.token;
  return session.user;
}

export function parseClientStudentPin(rawPin?: string | null) {
  const cleaned = (rawPin ?? '').trim().toUpperCase();
  const match = cleaned.match(/^(\d{2})(\d{3})-([A-Za-z]{2,8})-(\d{1,4})$/);
  if (!match) return null;
  const [, yy, collegeCode, branchCode, serial] = match;
  return {
    formatted: `${yy}${collegeCode}-${branchCode.toUpperCase()}-${serial.padStart(3, '0')}`,
    joinedYear: `20${yy}`,
    collegeCode,
    branchCode: branchCode.toUpperCase(),
    pinNumber: serial.padStart(3, '0')
  };
}
export async function logout() {
  clearNativeNotificationSession();
  await api('/auth/logout', 'POST');
  token = '';
  activeRole = '';
}
export async function downloadReport(date: string) {
  return downloadFile('/reports/daily?date=' + encodeURIComponent(date), 'nexus-daily-' + date + '.csv');
}
export async function downloadFile(path: string, filename: string) {
  let response = await request(path, 'GET');
  if (response.status === 401) { await restore(); response = await request(path, 'GET'); }
  const url = URL.createObjectURL(await (await checked(response)).blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function academicDate() {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-');
}
export function academicDeadline(value: FormDataEntryValue | null) { return String(value) + ':00+05:30'; }
export function label(value?: string | null) {
  if (!value) return '—';
  return value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

export function probeVideoDurationSeconds(file: File): Promise<number | undefined> {
  if (typeof document === 'undefined' || (!file.type.startsWith('video/') && !/\.(mp4|webm|mov|mkv|m4v)$/i.test(file.name))) {
    return Promise.resolve(undefined);
  }
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const vid = document.createElement('video');
    vid.preload = 'metadata';
    const done = (val?: number) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      vid.removeAttribute('src');
      resolve(val);
    };
    const timer = setTimeout(() => done(undefined), 5000);
    vid.onloadedmetadata = () => {
      const sec = Number.isFinite(vid.duration) && vid.duration > 0 ? Math.min(86400, Math.max(1, Math.round(vid.duration))) : undefined;
      done(sec);
    };
    vid.onerror = () => done(undefined);
    vid.src = url;
  });
}
