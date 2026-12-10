const SERVER_URL_STORAGE_KEY = 'nexus_server_url_v2';
const DEFAULT_MOBILE_SERVER = 'https://lms.gietpoly.in';
const KNOWN_MOBILE_SERVERS = [
  'https://lms.gietpoly.in',
  'http://192.168.1.33:3001',
  'http://192.168.137.1:3001'
];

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
  sdkInt?: number;
};

type NexusDeviceApi = {
  getSettings?: () => string;
  updateSettings?: (backAction: string, sensitivity: string, keepScreenAwake: boolean, exitMode: string, hapticFeedback: boolean, textScale: number) => void;
  setDrawerOpen?: (open: boolean) => void;
  minimizeApp?: () => void;
  exitApp?: () => void;
  requestNotificationPermission?: () => boolean;
  showNotification?: (title: string, body: string) => boolean;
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
    notificationsGranted: false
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

export function sendMobileNotification(title: string, body: string): boolean {
  try {
    return Boolean(nexusBridge()?.showNotification?.(title, body));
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

export function getServerBaseUrl(): string {
  if (!isNativeApp()) {
    const envUrl = import.meta.env.VITE_API_URL;
    return envUrl ? envUrl.replace(/\/api\/?$/, '') : '';
  }
  try {
    const saved = localStorage.getItem(SERVER_URL_STORAGE_KEY)?.trim();
    if (saved && /^https?:\/\//i.test(saved)) return saved.replace(/\/+$/, '');
  } catch {}
  const envUrl = import.meta.env.VITE_API_URL;
  return (envUrl ? envUrl.replace(/\/api\/?$/, '') : DEFAULT_MOBILE_SERVER).replace(/\/+$/, '');
}

export function setServerBaseUrl(url: string) {
  const clean = url.trim().replace(/\/api\/?$/, '').replace(/\/+$/, '');
  try {
    if (clean) localStorage.setItem(SERVER_URL_STORAGE_KEY, clean);
    else localStorage.removeItem(SERVER_URL_STORAGE_KEY);
  } catch {}
  refresh = undefined;
}

export function getApiOrigin(): string {
  if (isNativeApp()) return getServerBaseUrl() + '/api';
  return import.meta.env.VITE_API_URL || '/api';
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

async function request(path: string, method: string, data?: unknown, signal?: AbortSignal) {
  return fetch(getApiOrigin() + path, {
    method, credentials: 'include', signal, headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(activeRole ? { 'X-Nexus-Role': activeRole } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
}
async function checked(response: Response) {
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(Array.isArray(error.message) ? error.message.join(', ') : error.message || 'Request failed (' + response.status + ')');
  }
  return response;
}
export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  let response = await request(path, method, data);
  if (response.status === 401 && !path.startsWith('/auth/')) {
    await restore();
    response = await request(path, method, data);
  }
  return (await checked(response)).json();
}

export async function apiUploadChunk<T>(
  path: string,
  chunk: Blob,
  contentRange: string,
  signal?: AbortSignal
): Promise<T> {
  const send = () =>
    fetch(getApiOrigin() + path, {
      method: 'PATCH',
      credentials: 'include',
      signal,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Range': contentRange,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(activeRole ? { 'X-Nexus-Role': activeRole } : {})
      },
      body: chunk
    });
  let response = await send();
  if (response.status === 401) {
    await restore();
    response = await send();
  }
  return (await checked(response)).json();
}
async function probeHealth(baseUrl: string, timeoutMs = 2000): Promise<string> {
  const timer = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs));
  const check = fetch(`${baseUrl}/api/health`).then(res => {
    if (!res.ok) throw new Error('unhealthy');
    return baseUrl;
  });
  return Promise.race([check, timer]);
}

async function resolveWorkingMobileServer() {
  if (!isNativeApp()) return;
  const current = getServerBaseUrl();
  const candidates = [current, ...KNOWN_MOBILE_SERVERS.filter(u => u !== current)];
  try {
    const working = await Promise.any(candidates.map(u => probeHealth(u, 2500)));
    if (working !== current) setServerBaseUrl(working);
  } catch {}
}

export function restore() {
  if (!refresh) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Error('Session restore timed out'));
      }, 4500);
    });
    const reqPromise = request('/auth/refresh', 'POST', undefined, controller?.signal)
      .then(async res => {
        if (isNativeApp() && (res.status >= 500 || res.status === 404)) {
          await resolveWorkingMobileServer();
          return request('/auth/refresh', 'POST', undefined, controller?.signal);
        }
        return res;
      })
      .catch(async () => {
        await resolveWorkingMobileServer();
        return request('/auth/refresh', 'POST', undefined, controller?.signal);
      })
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
export async function login(identifier: string, password: string) {
  let session: Session;
  try {
    session = await api<Session>('/auth/login', 'POST', { identifier, password });
  } catch (err) {
    const msg = String(err).toLowerCase();
    const retryable = err instanceof TypeError || msg.includes('fetch') || msg.includes('connect') || msg.includes('not been configured') || msg.includes('unreachable') || msg.includes('(50');
    if (!isNativeApp() || !retryable) {
      throw err;
    }
    await resolveWorkingMobileServer();
    session = await api<Session>('/auth/login', 'POST', { identifier, password });
  }
  token = session.token;
  return session.user;
}
export async function logout() {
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
