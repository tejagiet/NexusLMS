import { Component, lazy, type ReactNode, StrictMode, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowRight, Award, BarChart3, Bell, BookOpen, Building2, CalendarDays, CheckCircle2, ChevronRight, ClipboardCheck, Download, Globe, GraduationCap, Layers, LayoutDashboard, Lock, LogOut, Mail, Menu, Moon, Phone, Plus, RefreshCw, Scale, Search, Settings, ShieldCheck, Smartphone, Sun, Trophy, UserCircle, Users, X } from 'lucide-react';
import { useAcademicContext } from './academic-context';
import {
  academicDate,
  api,
  checkMobileAppUpdates,
  exitMobileApp,
  getMobileSettings,
  getMobileUpdateState,
  installMobileAppUpdate,
  isNativeApp,
  label,
  login,
  logout,
  minimizeMobileApp,
  type MobileUpdateState,
  requestMobileNotificationPermission,
  restore,
  sendMobileNotification,
  setActiveRole,
  syncDrawerState,
  syncNativeNotificationSession,
  syncNativeSeenNotifications,
  syncNativeStatusBar,
  verifyTwoFactorLogin
} from './api';
import type { Viewer } from './api';
import { CourseCard } from './courses';
import type { Notice } from './operations';
import type { Course, Daily, MonitoringSummary } from './types';
import { Landing } from './landing';
import { usePageSeo } from './seo';
import { Action, Area, Empty, ErrorMessage, Field, Form, Loading, PageTitle } from './ui';
import './style.css';

const AcademicExplorer = lazy(() => import('./academics').then(m => ({ default: m.AcademicExplorer })));
const SectionWorkspace = lazy(() => import('./academics').then(m => ({ default: m.SectionWorkspace })));
const Catalog = lazy(() => import('./courses').then(m => ({ default: m.Catalog })));
const CoursePage = lazy(() => import('./courses').then(m => ({ default: m.CoursePage })));
const NewCourse = lazy(() => import('./courses').then(m => ({ default: m.NewCourse })));
const DailyLearning = lazy(() => import('./daily').then(m => ({ default: m.DailyLearning })));
const Monitoring = lazy(() => import('./daily').then(m => ({ default: m.Monitoring })));
const Administration = lazy(() => import('./operations').then(m => ({ default: m.Administration })));
const Notices = lazy(() => import('./operations').then(m => ({ default: m.Notices })));
const Rankings = lazy(() => import('./operations').then(m => ({ default: m.Rankings })));
const StudentAnalyticsPage = lazy(() => import('./students').then(m => ({ default: m.StudentAnalyticsPage })));
const Students = lazy(() => import('./students').then(m => ({ default: m.Students })));
const AdminRankingsPage = lazy(() => import('./portals').then(m => ({ default: m.AdminRankingsPage })));
const EvaluationSchemesAdmin = lazy(() => import('./portals').then(m => ({ default: m.EvaluationSchemesAdmin })));
const ExecutiveDashboardPage = lazy(() => import('./portals').then(m => ({ default: m.ExecutiveDashboardPage })));
const FacultyWorkspacePage = lazy(() => import('./portals').then(m => ({ default: m.FacultyWorkspacePage })));
const StudentAcademicProfilePage = lazy(() => import('./portals').then(m => ({ default: m.StudentAcademicProfilePage })));
const StudentResultsPortal = lazy(() => import('./portals').then(m => ({ default: m.StudentResultsPortal })));

const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (failureCount >= 2) return false;
        const msg = error instanceof Error ? error.message : String(error ?? '');
        return /\b429\b|temporarily busy|too many requests|network|fetch/i.test(msg);
      },
      retryDelay: attempt => Math.min(8000, 1000 * 2 ** attempt),
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false
    }
  }
});
const portal: Record<string, string> = { STUDENT: 'Student', LECTURER: 'Lecturer', LAB_TECHNICIAN: 'Lab Technician', HOD: 'Head of Department', VICE_PRINCIPAL: 'Vice Principal', PRINCIPAL: 'Principal', ADMIN: 'System Administration' };

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <img src="/nexus-logo.png" alt="NEXUS LMS" width={40} height={40} />
      </span>
      <div>
        <strong>NEXUS<span> LMS</span></strong>
        <small>Academic workspace</small>
      </div>
    </div>
  );
}

function DownloadApkPage() {
  usePageSeo({
    title: 'Download NEXUS LMS Android App (.apk) — GIET Polytechnic College',
    description:
      'Download the official release-signed NEXUS LMS Android APK for nexusgpoly.in with push academic notices, course streaming, and notebook tracking.',
    path: '/download-apk'
  });
  useEffect(() => { syncNativeStatusBar('LIGHT'); }, []);
  const versionQ = useQuery({
    queryKey: ['public-mobile-version'],
    queryFn: () => api<{
      appId: string;
      versionCode: number;
      versionName: string;
      apkUrl: string;
      apkSizeBytes: number | null;
      releaseNotes?: string;
      updatedAt?: string;
    }>('/mobile/version'),
    staleTime: 60_000
  });
  const meta = versionQ.data;
  const ver = meta?.versionName || '1.6.7';
  const buildNo = meta?.versionCode ?? 14;
  const sizeText = meta?.apkSizeBytes ? `${(meta.apkSizeBytes / (1024 * 1024)).toFixed(1)} MB` : 'Verified APK';
  return (
    <main className="content" style={{ maxWidth: 920, margin: '0 auto' }}>
      <div className="section-head" style={{ marginBottom: 16 }}>
        <PageTitle
          tag="Mobile Application"
          title="Download NEXUS LMS for Android (.apk)"
          description="Install the release-signed Android app connected to nexusgpoly.in with push notifications and course streaming."
        />
        <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
          <Link className="secondary" to="/">
            Home
          </Link>
          <Link className="secondary" to="/contact">
            Contact
          </Link>
          <Link className="primary" to="/login">
            Open Portal <ArrowRight size={16} />
          </Link>
        </div>
      </div>

      <section className="hero" style={{ marginBottom: 18 }}>
        <div>
          <span className="eyebrow">v{ver} (Build {buildNo}) · {sizeText} · Android 8.0 – 17 · edu.giet.nexuslms</span>
          <h2>NEXUS LMS Mobile App</h2>
          <p>
            {meta?.releaseNotes ||
              'Official release-signed mobile workspace opening directly into your institutional portal at nexusgpoly.in with push academic alerts, in-app updates, and contact support.'}
          </p>
          <a className="hero-button" href="/downloads/NEXUS-LMS.apk" download="NEXUS-LMS.apk">
            <Download size={18} /> Download NEXUS-LMS.apk (v{ver})
          </a>
        </div>
        <div className="hero-art"><i /><i /><i /><Smartphone size={82} strokeWidth={1.1} /></div>
      </section>

      <div className="split">
        <section className="panel stack">
          <h3><CheckCircle2 size={17} /> Included mobile features</h3>
          <ul className="list">
            <li><ShieldCheck size={16} /> Release-signed HTTPS-only connection to <code>nexusgpoly.in</code></li>
            <li><Download size={16} /> Built-in App Updates page &amp; release notifications</li>
            <li><Bell size={16} /> High-priority push alerts for academic notices, results &amp; notebook verification</li>
            <li><Phone size={16} /> Direct Contact &amp; Support page delivered to Administration Contact Mails</li>
            <li><Lock size={16} /> Locked bottom navigation bar &amp; persistent session restore</li>
          </ul>
        </section>
        <section className="panel stack">
          <h3>How to install on Android</h3>
          <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8, color: 'var(--muted)' }}>
            <li>Tap <strong>Download NEXUS-LMS.apk</strong> above to save the signed installer ({sizeText}).</li>
            <li>Open the downloaded <code>NEXUS-LMS.apk</code> and allow installs from your browser when prompted.</li>
            <li>Sign in with your Student PIN (e.g. <code>24295-AI-001</code>), Employee ID, or Email and tap <strong>Allow</strong> on Notifications.</li>
          </ol>
        </section>
      </div>
    </main>
  );
}

function PublicContactPage() {
  const [sentInfo, setSentInfo] = useState('');
  usePageSeo({
    title: 'Contact & Support — NEXUS LMS | GIET Polytechnic College',
    description:
      'Contact GIET Polytechnic College academic coordinators, department HODs, and NEXUS LMS portal administration at nexusgpoly.in.',
    path: '/contact'
  });
  useEffect(() => { syncNativeStatusBar('LIGHT'); }, []);
  return (
    <main className="content" style={{ maxWidth: 900, margin: '0 auto' }}>
      <div className="section-head" style={{ marginBottom: 16 }}>
        <PageTitle
          tag="Campus Helpdesk"
          title="Contact & Support — GIET Polytechnic College"
          description="Send a message directly to Administration — no sign-in required."
        />
        <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
          <Link className="secondary" to="/">
            Home
          </Link>
          <Link className="secondary" to="/download-apk">
            Android APK
          </Link>
          <Link className="primary" to="/login">
            Sign in <ArrowRight size={16} />
          </Link>
        </div>
      </div>

      <div className="split">
        <section className="panel stack">
          <div className="profile-card-head">
            <span className="profile-card-icon"><Building2 size={20} /></span>
            <div>
              <h3>Institutional Portal</h3>
              <small className="muted">GIET Polytechnic College · NEXUS LMS</small>
            </div>
          </div>
          <dl className="kv profile-kv">
            <div>
              <dt>Official web portal</dt>
              <dd><a className="text-link" href="https://nexusgpoly.in">https://nexusgpoly.in</a></dd>
            </div>
            <div>
              <dt>Android package ID</dt>
              <dd><code>edu.giet.nexuslms</code></dd>
            </div>
            <div>
              <dt>Account help</dt>
              <dd>Sign in with your Student PIN (<code>24295-AI-001</code>), Employee ID, or institutional email.</dd>
            </div>
          </dl>
        </section>

        <section className="panel stack">
          <div className="profile-card-head">
            <span className="profile-card-icon"><Mail size={20} /></span>
            <div>
              <h3>Send Contact Mail to Administration</h3>
              <small className="muted">Anyone can send a support message — delivered straight to the Administration inbox.</small>
            </div>
          </div>
          {sentInfo && <small className="success">{sentInfo}</small>}
          <Form
            text="Send message"
            submit={async form => {
              const res = await api<{ ok: boolean; recipientsNotified: number }>('/contact/message', 'POST', {
                senderName: String(form.get('senderName') ?? '').trim(),
                senderEmail: String(form.get('senderEmail') ?? '').trim(),
                mobile: String(form.get('mobile') ?? '').trim() || undefined,
                category: String(form.get('category') ?? 'General Help'),
                subject: String(form.get('subject') ?? '').trim(),
                message: String(form.get('message') ?? '').trim()
              });
              if (res.ok) {
                setSentInfo('Message sent successfully to Administration.');
              }
            }}
          >
            <div className="form-row">
              <Field name="senderName" title="Your full name" placeholder="Enter your name" />
              <Field name="senderEmail" title="Your email address" type="email" placeholder="you@gmail.com" />
            </div>
            <div className="form-row">
              <label>Category
                <select name="category" defaultValue="General Help">
                  <option>General Help</option>
                  <option>Account / Login Issue</option>
                  <option>Course / Video Issue</option>
                  <option>Technical Support</option>
                </select>
              </label>
              <Field name="mobile" title="Callback mobile (optional)" type="tel" placeholder="+919876543210" required={false} />
            </div>
            <Field name="subject" title="Subject" placeholder="Briefly describe your issue" />
            <label>Message
              <textarea name="message" rows={4} minLength={5} maxLength={2000} required placeholder="Write your message for Administration…" />
            </label>
          </Form>
        </section>
      </div>
    </main>
  );
}

function AppUpdatesPage() {
  const native = isNativeApp();
  const [updateState, setUpdateState] = useState<MobileUpdateState | null>(() => getMobileUpdateState());
  const versionQ = useQuery({
    queryKey: ['mobile-version-manifest'],
    queryFn: () => api<{
      appId: string;
      versionCode: number;
      versionName: string;
      apkUrl: string;
      apkSizeBytes: number | null;
      releaseNotes?: string;
      updatedAt?: string;
    }>('/mobile/version'),
    staleTime: 60_000
  });

  useEffect(() => {
    if (!native) return;
    const refresh = () => setUpdateState(getMobileUpdateState());
    refresh();
    const onUpdate = (next: MobileUpdateState) => setUpdateState(next);
    (window as { __nexusOnAppUpdate?: (state: MobileUpdateState) => void }).__nexusOnAppUpdate = onUpdate;
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      delete (window as { __nexusOnAppUpdate?: (state: MobileUpdateState) => void }).__nexusOnAppUpdate;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [native]);

  const latest = versionQ.data;
  const installedCode = updateState?.installedVersionCode ?? null;
  const remoteCode = updateState?.remoteVersionCode ?? latest?.versionCode ?? null;
  const remoteName = updateState?.remoteVersionName || latest?.versionName || '1.6.7';
  const hasNewer = Boolean(native && installedCode !== null && remoteCode !== null && remoteCode > installedCode);
  const apkUrl = latest?.apkUrl || 'https://nexusgpoly.in/downloads/NEXUS-LMS.apk';
  const sizeMb = latest?.apkSizeBytes ? `${(latest.apkSizeBytes / (1024 * 1024)).toFixed(1)} MB` : 'Ready';

  return (
    <div className="stack">
      <PageTitle
        tag="Mobile Release & OTA"
        title="App Updates"
        description="Check the installed NEXUS LMS Android version, download automatic updates, or get the latest installer."
      />

      <section className="hero">
        <div>
          <span className="eyebrow">
            {native
              ? `Installed v${updateState?.installedVersionName ?? '—'} (Build ${installedCode ?? '—'})`
              : `Latest APK v${remoteName} · ${sizeMb}`}
          </span>
          <h2>
            {updateState?.downloading
              ? 'Downloading Latest App Update…'
              : hasNewer
                ? `Update Ready: v${remoteName}`
                : native
                  ? 'Your App Is Up to Date'
                  : `NEXUS LMS v${remoteName}`}
          </h2>
          <p>
            {latest?.releaseNotes ||
              'Automatic background checks keep your mobile app synchronized with nexusgpoly.in releases.'}
          </p>
          <div className="inline" style={{ flexWrap: 'wrap', marginTop: 12 }}>
            {native ? (
              <>
                <button
                  type="button"
                  className="hero-button"
                  onClick={() => {
                    checkMobileAppUpdates(true);
                    void versionQ.refetch();
                  }}
                >
                  <RefreshCw size={17} /> {updateState?.downloading ? 'Checking for Updates…' : 'Check for Updates'}
                </button>
                {(hasNewer || updateState?.downloaded) && (
                  <button type="button" className="secondary" onClick={() => installMobileAppUpdate()}>
                    <Download size={16} /> Install v{remoteName} Update
                  </button>
                )}
                <a className="secondary" href={apkUrl} download="NEXUS-LMS.apk">
                  <Download size={16} /> Download APK
                </a>
              </>
            ) : (
              <>
                <a className="hero-button" href={apkUrl} download="NEXUS-LMS.apk">
                  <Download size={17} /> Download NEXUS-LMS.apk (v{remoteName})
                </a>
                <button type="button" className="secondary" onClick={() => void versionQ.refetch()}>
                  <RefreshCw size={16} /> Refresh Version
                </button>
              </>
            )}
          </div>
          {updateState?.lastError && <small className="error" style={{ display: 'block', marginTop: 8 }}>{updateState.lastError}</small>}
        </div>
        <div className="hero-art"><i /><i /><i /><Smartphone size={82} strokeWidth={1.1} /></div>
      </section>

      <div className="profile-grid">
        <section className="panel stack">
          <h3>Version Status</h3>
          <ErrorMessage error={versionQ.error} />
          {versionQ.isPending ? <Loading /> : (
            <dl className="kv profile-kv">
              {native && (
                <div>
                  <dt>Installed app version</dt>
                  <dd>v{updateState?.installedVersionName ?? '—'} (Build {installedCode ?? '—'})</dd>
                </div>
              )}
              <div>
                <dt>Latest server release</dt>
                <dd>v{remoteName} (Build {latest?.versionCode ?? remoteCode ?? '—'})</dd>
              </div>
              <div>
                <dt>Installer size</dt>
                <dd>{sizeMb}</dd>
              </div>
              <div>
                <dt>Automatic updates</dt>
                <dd>{native ? (updateState?.autoUpdateEnabled ? 'Enabled (checks automatically on launch & background sync)' : 'Manual') : 'Enabled inside Android APK'}</dd>
              </div>
              {latest?.updatedAt && (
                <div>
                  <dt>Release timestamp</dt>
                  <dd>{new Date(latest.updatedAt).toLocaleString()}</dd>
                </div>
              )}
            </dl>
          )}
        </section>

        <section className="panel stack">
          <h3>What happens automatically</h3>
          <ul className="list">
            <li><CheckCircle2 size={16} /> The Android app automatically checks <code>nexusgpoly.in</code> for newer verified releases.</li>
            <li><Download size={16} /> When a new release is published, you receive a high-priority notification and can download it right from your browser.</li>
            <li><Bell size={16} /> Release-signed with HTTPS-only transport security for clean device verification.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

type ContactDirectoryResponse = {
  institution: string;
  portalUrl: string;
  appId: string;
  contacts: Array<{
    id: string;
    name: string;
    email: string;
    mobile: string | null;
    employeeId: string | null;
    role: string;
    departmentId: string | null;
    departmentName: string | null;
  }>;
};

function ContactPage({ user }: { user: Viewer }) {
  const [sentInfo, setSentInfo] = useState('');
  const dirQ = useQuery({
    queryKey: ['contact-directory', user.id],
    queryFn: () => api<ContactDirectoryResponse>('/contact/directory')
  });

  return (
    <div className="stack">
      <PageTitle
        tag="Campus Helpdesk"
        title="Contact & Support"
        description="Reach GIET Polytechnic College coordinators, administration contacts, or send a direct support message."
      />

      <div className="profile-grid">
        <section className="panel stack">
          <div className="profile-card-head">
            <span className="profile-card-icon">
              <Building2 size={20} />
            </span>
            <div>
              <h3>{dirQ.data?.institution ?? 'GIET Polytechnic College'}</h3>
              <small className="muted">Institutional portal &amp; administrative directory</small>
            </div>
          </div>

          <dl className="kv profile-kv">
            <div>
              <dt>Official web portal</dt>
              <dd>
                <a className="text-link" href={dirQ.data?.portalUrl ?? 'https://nexusgpoly.in'} target="_blank" rel="noreferrer">
                  <Globe size={14} /> {dirQ.data?.portalUrl ?? 'https://nexusgpoly.in'}
                </a>
              </dd>
            </div>
            <div>
              <dt>Android package ID</dt>
              <dd><code>{dirQ.data?.appId ?? 'edu.giet.nexuslms'}</code></dd>
            </div>
          </dl>

          <h4 style={{ marginTop: 6, marginBottom: 4 }}>Department HOD Contact</h4>
          <ErrorMessage error={dirQ.error} />
          {dirQ.isPending ? <Loading /> : (
            <div className="stack">
              {(dirQ.data?.contacts ?? []).length ? (
                (dirQ.data?.contacts ?? []).map(c => (
                  <div key={c.id} className="inset stack" style={{ gap: 6 }}>
                    <div className="panel-head" style={{ marginBottom: 0 }}>
                      <strong>{c.name}</strong>
                      <span className="pill">{portal[c.role] ?? label(c.role)}</span>
                    </div>
                    <small className="muted">
                      {c.departmentName ? `${c.departmentName}${c.employeeId ? ` · ID ${c.employeeId}` : ''}` : (c.employeeId ? `ID ${c.employeeId}` : 'Institutional Administration')}
                    </small>
                    <div className="inline" style={{ flexWrap: 'wrap', gap: 12 }}>
                      <a className="text-link" href={`mailto:${c.email}`}>
                        <Mail size={14} /> {c.email}
                      </a>
                      {c.mobile && (
                        <a className="text-link" href={`tel:${c.mobile}`}>
                          <Phone size={14} /> {c.mobile}
                        </a>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <p className="muted">No active coordinator contacts listed yet. Use the support form to message Administration.</p>
              )}
            </div>
          )}
        </section>

        <section className="panel stack">
          <div className="profile-card-head">
            <span className="profile-card-icon">
              <Mail size={20} />
            </span>
            <div>
              <h3>Send a support message</h3>
              <small className="muted">Delivered directly to your department HOD and system administrators.</small>
            </div>
          </div>

          <Form
            text="Send Message"
            submit={async data => {
              const res = await api<{ ok: boolean; recipientsNotified: number }>('/contact/message', 'POST', {
                category: String(data.get('category') ?? 'General Inquiry'),
                subject: String(data.get('subject') ?? ''),
                message: String(data.get('message') ?? ''),
                mobile: String(data.get('mobile') ?? '') || null
              });
              setSentInfo(`Support message sent (${res.recipientsNotified} coordinator${res.recipientsNotified === 1 ? '' : 's'} notified).`);
            }}
          >
            <label>
              Topic
              <select name="category" defaultValue="Account & Login Help">
                <option value="Account & Login Help">Account &amp; Login Help</option>
                <option value="Course & Video Playback">Course &amp; Video Playback</option>
                <option value="Physical Notebook Verification">Physical Notebook Verification</option>
                <option value="Mobile App & Notifications">Mobile App &amp; Notifications</option>
                <option value="General Inquiry">General Inquiry</option>
              </select>
            </label>
            <Field name="subject" title="Subject" placeholder="Briefly describe your request" />
            <Field name="mobile" title="Callback mobile number (optional)" type="tel" placeholder="+919876543210" required={false} />
            <Area name="message" title="Message" />
          </Form>
          {sentInfo && <small className="success">{sentInfo}</small>}
        </section>
      </div>
    </div>
  );
}

function SignIn({ onLogin }: { onLogin: (user: Viewer) => void }) {
  usePageSeo({
    title: 'Sign In — NEXUS LMS | GIET Polytechnic College',
    description:
      'Sign in to GIET Polytechnic College NEXUS LMS using your Student PIN (24295-AI-001), Employee ID, or institutional email.',
    path: '/login'
  });
  const [twoFactorChallenge, setTwoFactorChallenge] = useState<{
    challengeToken: string;
    user: { id: string; name: string; email: string };
  } | null>(null);
  const [forgotStep, setForgotStep] = useState<'none' | 'request' | 'verify' | 'reset'>('none');
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotResetToken, setForgotResetToken] = useState('');
  const [forgotMsg, setForgotMsg] = useState('');
  useEffect(() => { syncNativeStatusBar('DARK'); }, []);
  return (
    <main className="signin">
      <div className="signin-brand">
        <Brand />
        <div className="signin-message">
          <span className="eyebrow">Institutional learning</span>
          <h1>Your campus.<br />Your classroom.</h1>
          <p>Access courses, complete daily learning and keep academic work in one place.</p>
        </div>
        <div className="signin-art"><i /><i /><i /><BookOpen size={86} strokeWidth={1} /></div>
      </div>
      <div className="signin-form">
        <div className="signin-card">
          {twoFactorChallenge ? (
            <>
              <PageTitle
                title="Two-Factor Verification"
                description={`Enter the 6-digit Google Authenticator code for ${twoFactorChallenge.user.email}.`}
              />
              <Form
                key="2fa-verify"
                reset={false}
                text="Verify & Sign in"
                submit={async data => {
                  const user = await verifyTwoFactorLogin(
                    twoFactorChallenge.challengeToken,
                    String(data.get('code') ?? '')
                  );
                  onLogin(user);
                }}
              >
                <Field name="code" title="Google Authenticator 6-digit code" placeholder="123456" />
              </Form>
              <div style={{ marginTop: 10 }}>
                <button type="button" className="ghost" onClick={() => setTwoFactorChallenge(null)}>
                  Use a different account
                </button>
              </div>
            </>
          ) : forgotStep === 'request' ? (
            <>
              <PageTitle
                title="Forgot Password"
                description="Enter your Email, Student PIN, or Employee ID to receive a 4-digit OTP."
              />
              {forgotMsg && <small className="success">{forgotMsg}</small>}
              <Form
                key="forgot-request"
                reset={false}
                text="Send 4-digit OTP"
                submit={async data => {
                  const idVal = String(data.get('identifier') ?? '').trim();
                  const res = await api<{ ok: boolean; message?: string }>('/auth/forgot-password', 'POST', { identifier: idVal });
                  setForgotIdentifier(idVal);
                  setForgotMsg(res.message || 'If an account matches, a 4-digit OTP has been sent to the registered email.');
                  setForgotStep('verify');
                }}
              >
                <Field name="identifier" title="Email, student PIN or employee ID" placeholder="24295-AI-001, GIET-LEC-001, or email" />
              </Form>
              <div style={{ marginTop: 10 }}>
                <button type="button" className="ghost" onClick={() => { setForgotStep('none'); setForgotMsg(''); }}>
                  Back to Sign in
                </button>
              </div>
            </>
          ) : forgotStep === 'verify' ? (
            <>
              <PageTitle
                title="Enter 4-Digit OTP"
                description={forgotMsg || `Check your email for the 4-digit verification code for ${forgotIdentifier}.`}
              />
              <Form
                key="forgot-verify"
                reset={false}
                text="Verify OTP"
                submit={async data => {
                  const otp = String(data.get('otp') ?? '').replace(/\D/g, '').slice(0, 4);
                  if (otp.length !== 4) throw new Error('Enter the 4-digit OTP sent to your email.');
                  const res = await api<{ ok: boolean; resetToken: string }>('/auth/forgot-password/verify', 'POST', {
                    identifier: forgotIdentifier,
                    otp
                  });
                  setForgotResetToken(res.resetToken);
                  setForgotMsg('OTP verified. Set your new password below.');
                  setForgotStep('reset');
                }}
              >
                <Field name="otp" title="4-digit OTP" placeholder="1234" />
              </Form>
              <div className="inline" style={{ marginTop: 10, justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="ghost" onClick={() => setForgotStep('request')}>
                  Resend / Change ID
                </button>
                <button type="button" className="ghost" onClick={() => { setForgotStep('none'); setForgotMsg(''); }}>
                  Back to Sign in
                </button>
              </div>
            </>
          ) : forgotStep === 'reset' ? (
            <>
              <PageTitle title="Set New Password" description={forgotMsg || 'Choose a strong password (minimum 8 characters).'} />
              <Form
                key="forgot-reset"
                reset={false}
                text="Reset password"
                submit={async data => {
                  const newPassword = String(data.get('newPassword') ?? '');
                  const confirmPassword = String(data.get('confirmPassword') ?? '');
                  if (newPassword !== confirmPassword) throw new Error('Passwords do not match.');
                  const res = await api<{ ok: boolean; message?: string }>('/auth/forgot-password/reset', 'POST', {
                    resetToken: forgotResetToken,
                    newPassword
                  });
                  setForgotResetToken('');
                  setForgotIdentifier('');
                  setForgotStep('none');
                  setForgotMsg(res.message || 'Password reset successfully. You can now sign in.');
                }}
              >
                <Field name="newPassword" title="New password (min 8 chars)" type="password" />
                <Field name="confirmPassword" title="Confirm new password" type="password" />
              </Form>
              <div style={{ marginTop: 10 }}>
                <button type="button" className="ghost" onClick={() => { setForgotStep('none'); setForgotResetToken(''); }}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <PageTitle title="Sign in to NEXUS" description="Use your institutional account to open your portal." />
              {forgotMsg && <small className="success" style={{ display: 'block', marginBottom: 8 }}>{forgotMsg}</small>}
              <Form
                key="password-login"
                reset={false}
                text="Sign in"
                submit={async data => {
                  setForgotMsg('');
                  const result = await login(String(data.get('identifier')), String(data.get('password')));
                  if (result.requiresTwoFactor) {
                    setTwoFactorChallenge({ challengeToken: result.challengeToken, user: result.user });
                    return;
                  }
                  onLogin(result.user);
                }}
              >
                <Field name="identifier" title="Email, student PIN or employee ID" placeholder="24295-AI-001, GIET-LEC-001, or email" />
                <Field name="password" title="Password" type="password" />
              </Form>
              <div style={{ marginTop: 10, textAlign: 'right' }}>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setForgotMsg('');
                    setForgotStep('request');
                  }}
                >
                  Forgot password?
                </button>
              </div>
            </>
          )}
          {!isNativeApp() && (
            <div className="signin-apk-link" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, justifyContent: 'space-between' }}>
              <Link className="text-link" to="/download-apk"><Smartphone size={15} /> Download Android App (.apk)</Link>
              <Link className="text-link" to="/contact"><Phone size={14} /> Contact Support</Link>
              <Link className="text-link" to="/">Home</Link>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function Dashboard({ user, role }: { user: Viewer; role: string }) {
  const student = role === 'STUDENT';
  const date = academicDate();
  const courses = useQuery({ queryKey: ['courses'], queryFn: () => api<Course[]>('/courses') });
  const notices = useQuery({ queryKey: ['notices'], queryFn: () => api<Notice[]>('/academic-notices') });
  const daily = useQuery({ queryKey: ['daily', date], queryFn: () => api<Daily[]>('/daily-learning/today'), enabled: student });
  const monitorSummary = useQuery({ queryKey: ['monitor-summary', role, date], queryFn: () => api<MonitoringSummary>('/monitoring/summary?date=' + date), enabled: !student });
  const visibleCourses = courses.data?.filter(course => !student || course.enrollments.length);
  const counts = [
    { name: student ? 'Enrolled courses' : 'Accessible courses', icon: BookOpen, count: visibleCourses?.length },
    { name: student ? 'Mandatory courses' : 'Published courses', icon: GraduationCap, count: visibleCourses?.filter(course => student ? course.category === 'MANDATORY' : ['PUBLISHED', 'ACTIVE'].includes(course.status)).length },
    { name: student ? 'Daily requirements' : 'Daily learning records', icon: CalendarDays, count: student ? daily.data?.length : monitorSummary.data?.totalRecords },
    { name: 'Faculty verified', icon: ClipboardCheck, count: student ? daily.data?.filter(row => row.status === 'Faculty Verified').length : monitorSummary.data?.verifiedCount }
  ];
  return <><div className="dash-date"><CalendarDays size={16}/>{new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full' }).format(new Date())}</div>
    <PageTitle tag={portal[role] + ' portal'} title={'Welcome, ' + user.name.replace(/^Demo /, '')} description={student ? 'Pick up where you left off and see what’s due today.' : 'Manage courses and stay on top of today’s academic activity.'}/>
    <section className="hero"><div><span className="eyebrow">{student ? 'Today’s learning' : 'Academic workspace'}</span><h2>{student ? 'Your learning plan' : role === 'LAB_TECHNICIAN' ? 'Practical course workspace' : 'Course and learning oversight'}</h2>
      <p>{student ? 'Complete assigned videos, daily learning activities, and submit your physical notebook to faculty.' : 'Open courses to manage content, assignments, practical records and physical notebook verification.'}</p>
      <Link className="hero-button" to={student ? '/daily' : '/courses'}>{student ? 'View daily learning' : 'Open courses'} <ArrowRight size={17}/></Link></div><div className="hero-art"><i/><i/><i/><BookOpen size={86} strokeWidth={1}/></div></section>
    <ErrorMessage error={courses.error || daily.error || monitorSummary.error || notices.error}/>
    <div className="stats">{counts.map(({ icon: Icon, name, count }) => <article key={name} className="stat"><span><Icon size={19}/></span><strong>{count ?? '—'}</strong><small>{name}</small></article>)}</div>
    <div className="section-head dashboard-head"><h2>{student ? 'Continue learning' : 'Courses'}</h2><Link className="text-link" to={student ? '/my-courses' : '/courses'}>View all <ArrowRight size={15}/></Link></div>
    {courses.isPending ? <Loading/> : visibleCourses?.length ? <div className="course-grid">{visibleCourses.slice(0, 3).map(course => <CourseCard key={course.id} course={course} student={student}/>)}</div>
    : courses.isSuccess && <Empty title={student ? 'No enrolled courses yet' : 'No courses yet'}><Link className="text-link" to={student ? '/courses' : '/courses/new'}>{student ? 'Browse catalog' : 'Create course'} <ArrowRight size={15}/></Link></Empty>}
    <div className="section-head dashboard-head"><h2>Announcements</h2><Link className="text-link" to="/notices">View notices <ArrowRight size={15}/></Link></div>
    {notices.data?.filter(notice => notice.published).slice(0, 3).map(notice => <div className="panel announcement" key={notice.id}><Bell size={19}/><div><div className="inline" style={{ flexWrap: 'wrap', marginBottom: 4 }}><span className="pill">{label(notice.noticeType || 'ACADEMIC_NOTICE')}</span><strong>{notice.title}</strong></div><p>{notice.body}</p></div></div>)}
    {notices.isSuccess && !notices.data.some(notice => notice.published) && <Empty title="No announcements yet"/>}
  </>;
}

function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : name.slice(0, 2)).toUpperCase();
}

function ProfilePage({
  user,
  role,
  dark,
  onToggleDark,
  onProfile,
  onLogout
}: {
  user: Viewer;
  role: string;
  dark: boolean;
  onToggleDark: () => void;
  onProfile: (user: Viewer) => void;
  onLogout: () => void;
}) {
  const queryClient = useQueryClient();
  const isStudent = user.roles.includes('STUDENT');
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUri: string; qrDataUrl: string } | null>(null);
  const [totpVerifyMsg, setTotpVerifyMsg] = useState('');

  const securityQ = useQuery({
    queryKey: ['auth-2fa-status'],
    queryFn: () =>
      api<{ enabled: boolean; verifiedAt: string | null; mobile: string | null; employeeId: string | null; pin: string | null }>(
        '/auth/2fa/status'
      ),
    enabled: !isStudent
  });

  const studentProfile = useQuery({
    queryKey: ['student-profile'],
    queryFn: () =>
      api<{
        pin: string | null;
        pinDetails?: { joinedYear: string | null; collegeCode: string | null; branchCode: string | null; pinNumber: string | null; structured: boolean } | null;
        mobile: string | null;
        department: { name: string } | null;
        section: { name: string; semester: string; branch: { name: string } } | null;
      }>('/auth/student-profile'),
    enabled: isStudent
  });

  const sp = studentProfile.data;
  const cohortText = sp
    ? [sp.department?.name, sp.section?.branch.name, sp.section?.semester, sp.section?.name].filter(Boolean).join(' · ')
    : '';
  const twoFactorEnabled = Boolean(securityQ.data?.enabled);

  return (
    <div className="stack profile-page">
      <section className="profile-hero">
        <div className="profile-hero-main">
          <div className="profile-avatar" aria-hidden="true">
            {initialsOf(user.name)}
          </div>
          <div className="profile-hero-info">
            <span className="section-workspace-year">Account &amp; Security</span>
            <h1>{user.name}</h1>
            <p>{user.email}</p>
            <div className="section-workspace-facts">
              {user.roles.map(value => (
                <span key={value}>
                  <ShieldCheck size={14} /> {portal[value] ?? label(value)}
                </span>
              ))}
              {securityQ.data?.employeeId && (
                <span>
                  <ShieldCheck size={14} /> ID {securityQ.data.employeeId}
                </span>
              )}
              {isStudent && sp?.pin && (
                <span>
                  <GraduationCap size={14} /> PIN {sp.pin}
                </span>
              )}
              {isStudent && cohortText && (
                <span>
                  <Building2 size={14} /> {cohortText}
                </span>
              )}
              {!isStudent && (
                <span>
                  <Lock size={14} /> {twoFactorEnabled ? '2FA Protected' : '2FA Optional'}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="profile-hero-actions">
          <button type="button" className="section-workspace-switch" onClick={onToggleDark}>
            {dark ? <Sun size={15} /> : <Moon size={15} />}
            {dark ? 'Light theme' : 'Dark theme'}
          </button>
          <Action className="section-workspace-switch" run={async () => { await logout(); onLogout(); }}>
            <LogOut size={15} /> Sign out
          </Action>
        </div>
      </section>

      <div className="profile-grid">
        <section className="panel stack profile-card">
          <div className="profile-card-head">
            <span className="profile-card-icon">
              <UserCircle size={20} />
            </span>
            <div>
              <h3>{isStudent ? 'Institutional record & contact' : 'Account details'}</h3>
              <small className="muted">
                {isStudent
                  ? 'Official name, PIN structure, and section placement are regulated by your institution.'
                  : 'Update your alphabetic full name, email, and mobile number with password confirmation.'}
              </small>
            </div>
          </div>

          {isStudent ? (
            <div className="stack">
              {studentProfile.isPending && <Loading />}
              <ErrorMessage error={studentProfile.error} />
              <dl className="kv profile-kv">
                <div>
                  <dt>Official student name</dt>
                  <dd>{user.name}</dd>
                </div>
                <div>
                  <dt>Registered email</dt>
                  <dd>{user.email}</dd>
                </div>
                <div>
                  <dt>College PIN</dt>
                  <dd>{sp?.pin ? <span className="pin-badge">{sp.pin}</span> : 'Unassigned'}</dd>
                </div>
                <div>
                  <dt>Mobile number</dt>
                  <dd>{sp?.mobile || 'Not assigned'}</dd>
                </div>
                <div>
                  <dt>Department &amp; section</dt>
                  <dd>{cohortText || 'Not assigned to a section yet'}</dd>
                </div>
              </dl>
              <div className="inset profile-security-note">
                <Lock size={16} />
                <small className="muted">
                  Your name, PIN, email, mobile number, and section placement are locked and managed by Administration.
                  Use <Link className="text-link" to="/contact">Contact</Link> if any record needs correction.
                </small>
              </div>
            </div>
          ) : (
            <Form
              key={`${user.name}-${securityQ.data?.mobile ?? ''}`}
              reset={false}
              text="Save details"
              submit={async data => {
                const updated = await api<Viewer>('/auth/profile', 'POST', Object.fromEntries(data));
                onProfile(updated);
                await Promise.all([queryClient.invalidateQueries(), securityQ.refetch()]);
              }}
            >
              <Field name="name" title="Full name (letters only)" defaultValue={user.name} />
              <Field name="email" title="Sign-in email" type="email" defaultValue={user.email} />
              <Field name="mobile" title="Mobile number" type="tel" placeholder="+919876543210" defaultValue={securityQ.data?.mobile ?? ''} required={false} />
              <Field name="currentPassword" title="Confirm current password" type="password" />
            </Form>
          )}
        </section>

        <section className="panel stack profile-card">
          <div className="profile-card-head">
            <span className="profile-card-icon">
              <Lock size={20} />
            </span>
            <div>
              <h3>Password &amp; session security</h3>
              <small className="muted">Choose at least 8 characters. Changing your password signs you out on all devices.</small>
            </div>
          </div>

          <div className="inset profile-security-note">
            <ShieldCheck size={16} />
            <div>
              <strong>Active portal: {portal[role] ?? label(role)}</strong>
              <small className="muted" style={{ display: 'block' }}>
                For security, updating your password revokes all existing browser and mobile refresh tokens.
              </small>
            </div>
          </div>

          <Form
            text="Change password"
            submit={async data => {
              if (data.get('newPassword') !== data.get('confirmation')) throw new Error('The new passwords must match');
              await api('/auth/password', 'POST', {
                currentPassword: data.get('currentPassword'),
                newPassword: data.get('newPassword')
              });
              onLogout();
            }}
          >
            <Field name="currentPassword" title="Current password" type="password" />
            <Field name="newPassword" title="New password (8 characters minimum)" type="password" />
            <Field name="confirmation" title="Confirm new password" type="password" />
          </Form>
        </section>
      </div>

      {!isStudent && (
        <section className="panel stack profile-card">
          <div className="panel-head" style={{ marginBottom: 0 }}>
            <div className="profile-card-head" style={{ marginBottom: 0 }}>
              <span className="profile-card-icon">
                <ShieldCheck size={20} />
              </span>
              <div>
                <h3>Google Authenticator (TOTP 2FA)</h3>
                <small className="muted">Generate a QR code for Google Authenticator and require a 6-digit verification code on sign-in.</small>
              </div>
            </div>
            <span className={twoFactorEnabled ? 'status-pill status-published' : 'status-pill status-draft'}>
              {twoFactorEnabled ? 'Enabled' : 'Not configured'}
            </span>
          </div>

          <ErrorMessage error={securityQ.error} />
          {securityQ.isPending && <Loading />}

          {!securityQ.isPending && !twoFactorEnabled && (
            <div className="stack">
              <div className="inline" style={{ flexWrap: 'wrap' }}>
                <Action
                  run={async () => {
                    const res = await api<{ secret: string; otpauthUri: string; qrDataUrl: string }>('/auth/2fa/setup', 'POST', {});
                    setTotpSetup(res);
                    setTotpVerifyMsg('');
                  }}
                >
                  {totpSetup ? 'Regenerate QR Code' : 'Generate Google Authenticator QR'}
                </Action>
              </div>

              {totpSetup && (
                <div className="profile-2fa-grid">
                  <div className="profile-qr-box">
                    <img src={totpSetup.qrDataUrl} alt="Google Authenticator QR code" width={196} height={196} />
                  </div>
                  <div className="stack">
                    <div>
                      <strong>1. Scan with Google Authenticator</strong>
                      <small className="muted" style={{ display: 'block', marginTop: 2 }}>
                        Or enter setup key manually: <code className="pin-badge">{totpSetup.secret}</code>
                      </small>
                    </div>
                    <Form
                      text="Verify & Enable 2FA"
                      submit={async data => {
                        await api('/auth/2fa/verify', 'POST', { code: String(data.get('code') ?? '') });
                        setTotpSetup(null);
                        setTotpVerifyMsg('Google Authenticator two-factor verification enabled.');
                        await securityQ.refetch();
                      }}
                    >
                      <Field name="code" title="2. Enter 6-digit code to verify" placeholder="123456" />
                    </Form>
                  </div>
                </div>
              )}
            </div>
          )}

          {!securityQ.isPending && twoFactorEnabled && (
            <div className="profile-grid">
              <div className="inset stack">
                <strong>Verify current Authenticator code</strong>
                <Form
                  text="Verify 6-digit code"
                  submit={async data => {
                    const res = await api<{ valid: boolean }>('/auth/2fa/verify-code', 'POST', {
                      code: String(data.get('code') ?? '')
                    });
                    setTotpVerifyMsg(res.valid ? 'Code verified successfully.' : 'Invalid or expired 6-digit code.');
                  }}
                >
                  <Field name="code" title="6-digit Authenticator code" placeholder="123456" />
                </Form>
              </div>
              <div className="inset stack">
                <strong>Disable Google Authenticator</strong>
                <Form
                  text="Disable 2FA"
                  submit={async data => {
                    await api('/auth/2fa/disable', 'POST', { currentPassword: String(data.get('currentPassword') ?? '') });
                    setTotpVerifyMsg('Two-factor authentication disabled.');
                    await securityQ.refetch();
                  }}
                >
                  <Field name="currentPassword" title="Confirm current password" type="password" />
                </Form>
              </div>
            </div>
          )}

          {totpVerifyMsg && <small className="success">{totpVerifyMsg}</small>}
        </section>
      )}
    </div>
  );
}

function Workspace({ user, onLogout, onProfile }: { user: Viewer; onProfile: (user: Viewer) => void; onLogout: () => void }) {
  const [role] = useState(() => { setActiveRole(user.roles[0]); return user.roles[0]; });
  const [drawer, setDrawer] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('nexus-theme') === 'dark');
  const ctx = useAcademicContext();
  const navigate = useNavigate();
  const location = useLocation();
  usePageSeo({
    title: `${portal[role] ?? 'Workspace'} — NEXUS LMS`,
    description: 'NEXUS LMS authenticated institutional workspace for GIET Polytechnic College.',
    path: location.pathname,
    noIndex: true
  });
  const drawerRef = useRef(drawer);
  const pathRef = useRef(location.pathname);
  drawerRef.current = drawer;
  pathRef.current = location.pathname;
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('nexus-theme', dark ? 'dark' : 'light'); syncNativeStatusBar(dark ? 'DARK' : 'LIGHT'); }, [dark]);
  useEffect(() => {
    syncDrawerState(drawer);
    (window as { __nexusCloseDrawer?: () => void }).__nexusCloseDrawer = () => setDrawer(false);
    return () => { syncDrawerState(false); };
  }, [drawer]);
  useEffect(() => {
    (window as { __nexusHandleBack?: () => 'handled' | 'root' }).__nexusHandleBack = () => {
      if (drawerRef.current) {
        setDrawer(false);
        return 'handled';
      }
      const openDialog = document.querySelector('dialog[open]') as HTMLDialogElement | null;
      if (openDialog) {
        openDialog.close();
        return 'handled';
      }
      const historyIdx = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;
      if (historyIdx > 0) {
        navigate(-1);
        return 'handled';
      }
      if (pathRef.current !== '/') {
        navigate('/', { replace: true });
        return 'handled';
      }
      return 'root';
    };
    (window as { __nexusNavigate?: (to: string) => void }).__nexusNavigate = (to: string) => {
      if (to && to.startsWith('/')) navigate(to);
    };
    return () => {
      delete (window as { __nexusHandleBack?: () => 'handled' | 'root' }).__nexusHandleBack;
      delete (window as { __nexusNavigate?: (to: string) => void }).__nexusNavigate;
    };
  }, [navigate]);

  const notificationsQuery = useQuery({
    queryKey: ['my-notifications', user.id],
    queryFn: () => api<{ id: string; kind: string; title: string; message: string; readAt: string | null }[]>('/notifications'),
    refetchInterval: () => (typeof document !== 'undefined' && document.visibilityState === 'visible' ? 30_000 : 120_000),
    refetchIntervalInBackground: false
  });
  const unreadNotifCount = (notificationsQuery.data ?? []).filter(item => !item.readAt).length;
  const [notifPermTick, setNotifPermTick] = useState(0);

  useEffect(() => {
    if (!isNativeApp()) return;
    requestMobileNotificationPermission();
    void syncNativeNotificationSession(user.id);
    (window as { __nexusOnPermissionResult?: (granted: boolean) => void }).__nexusOnPermissionResult = () => {
      setNotifPermTick(t => t + 1);
      void syncNativeNotificationSession(user.id);
    };
    return () => {
      delete (window as { __nexusOnPermissionResult?: (granted: boolean) => void }).__nexusOnPermissionResult;
    };
  }, [user.id]);

  const refetchNotificationsRef = useRef(notificationsQuery.refetch);
  refetchNotificationsRef.current = notificationsQuery.refetch;
  const lastVisibleSyncRef = useRef(0);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - lastVisibleSyncRef.current < 10_000) return;
        lastVisibleSyncRef.current = now;
        void refetchNotificationsRef.current();
      }
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!isNativeApp() || !notificationsQuery.data?.length) return;
    const storageKey = `nexus_seen_notifs_${user.id}`;
    const seen = new Set<string>(JSON.parse(localStorage.getItem(storageKey) || '[]'));
    const nextSeen = [...seen];
    for (const item of notificationsQuery.data) {
      if (!item.readAt && !seen.has(item.id)) {
        const posted = sendMobileNotification(`${label(item.kind)}: ${item.title}`, item.message);
        if (posted) {
          nextSeen.push(item.id);
        }
      }
    }
    if (nextSeen.length !== seen.size) {
      const sliced = nextSeen.slice(-150);
      localStorage.setItem(storageKey, JSON.stringify(sliced));
      syncNativeSeenNotifications(sliced);
    }
  }, [user.id, notificationsQuery.data, notifPermTick]);
  const student = role === 'STUDENT';
  const execRole = ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD'].includes(role);
  const facultyRole = ['ADMIN', 'LECTURER', 'HOD', 'PRINCIPAL', 'VICE_PRINCIPAL'].includes(role);
  const links = [
    { to: '/', name: 'Dashboard', icon: LayoutDashboard },
    ...(student
      ? [
          { to: '/my-results', name: 'My results & ranks', icon: Award },
          { to: '/rankings', name: 'Leaderboard', icon: Trophy },
          { to: '/courses', name: 'Course catalog', icon: BookOpen },
          { to: '/my-courses', name: 'My courses', icon: GraduationCap },
          { to: '/daily', name: 'Daily learning', icon: CalendarDays }
        ]
      : [
          ...(facultyRole ? [{ to: '/academics', name: 'Academic Explorer', icon: Building2 }] : []),
          ...(role === 'LECTURER' || role === 'LAB_TECHNICIAN'
            ? [
                { to: '/my-classes', name: role === 'LAB_TECHNICIAN' ? 'My Labs' : 'My Classes', icon: Users },
                ...(role === 'LECTURER' ? [{ to: '/my-subjects', name: 'My Subjects', icon: Layers }] : [])
              ]
            : []),
          ...(execRole ? [{ to: '/executive', name: 'Executive Monitoring', icon: BarChart3 }] : []),
          { to: '/courses', name: 'Course management', icon: BookOpen },
          { to: '/monitoring', name: 'Physical notes verification', icon: Activity },
          ...(facultyRole ? [{ to: '/schemes', name: 'Schemes & Corrections', icon: Scale }, { to: '/rankings-register', name: 'Rankings Register', icon: Trophy }] : [])
        ]),
    { to: '/notices', name: student ? 'Notifications' : 'Academic notices', icon: Bell },
    ...(execRole ? [{ to: '/admin', name: role === 'ADMIN' ? 'Administration' : 'Users & Controls', icon: Settings }] : []),
    ...(facultyRole ? [{ to: '/students', name: 'Students', icon: UserCircle }, { to: '/students/analytics', name: 'Student analytics', icon: Activity }] : []),
    ...(isNativeApp() ? [{ to: '/updates', name: 'App Updates', icon: Download }] : []),
    { to: '/contact', name: 'Contact', icon: Phone },
    ...(!isNativeApp() ? [{ to: '/download-apk', name: 'Download Android APK', icon: Smartphone }] : []),
    { to: '/profile', name: 'Profile', icon: UserCircle }
  ];
  const mobileTabs = student
    ? [
        { to: '/', name: 'Home', icon: LayoutDashboard },
        { to: '/my-courses', name: 'Courses', icon: GraduationCap },
        { to: '/daily', name: 'Daily', icon: CalendarDays },
        { to: '/my-results', name: 'Results', icon: Award },
        { to: '/profile', name: 'Profile', icon: UserCircle }
      ]
    : [
        { to: '/', name: 'Home', icon: LayoutDashboard },
        { to: '/courses', name: 'Courses', icon: BookOpen },
        { to: '/monitoring', name: 'Verify', icon: ClipboardCheck },
        execRole
          ? { to: '/executive', name: 'Monitor', icon: BarChart3 }
          : role === 'LAB_TECHNICIAN'
            ? { to: '/my-classes', name: 'Labs', icon: Users }
            : { to: '/academics', name: 'Academics', icon: Building2 },
        { to: '/profile', name: 'Profile', icon: UserCircle }
      ];
  return <div className="workspace"><aside className={'sidebar' + (drawer ? ' open' : '')}><div className="side-brand"><Brand/><button aria-label="Close navigation" className="icon mobile" onClick={() => setDrawer(false)}><X size={20}/></button></div>
    <nav aria-label="Main navigation"><span className="nav-caption">Workspace</span>{links.map(({ to, name, icon: Icon }) => <NavLink to={to} end={to === '/' || to === '/students'} className={to === '/students/analytics' ? 'nav-subsection' : undefined} onClick={() => setDrawer(false)} key={to}><Icon size={18}/>{name}</NavLink>)}</nav>
    <div className="user-footer"><span className="avatar">{user.name.split(' ').map(name => name[0]).slice(-2).join('')}</span><div><strong>{user.name}</strong><small>{portal[role]}</small></div><Action className="icon" run={async () => { await logout(); onLogout(); }}><LogOut size={17}/><span className="sr-only">Sign out</span></Action></div></aside>
    {drawer && <button className="scrim" aria-label="Close navigation" onClick={() => setDrawer(false)}/>}
    <div className="main"><header className="topbar"><button className="icon mobile" aria-label="Open navigation" onClick={() => setDrawer(true)}><Menu size={22}/></button>
      <div className="breadcrumb">
        <span>NEXUS</span><ChevronRight size={14}/><strong>{portal[role]}</strong>
        {!student && ctx.sectionId && (
          <>
            <ChevronRight size={14}/>
            <Link to={`/sections/${ctx.sectionId}/overview`} className="pill" title="Active academic section">
              Active Section Workspace
            </Link>
          </>
        )}
      </div>
      <div className="top-actions">{!student && role !== 'LAB_TECHNICIAN' && <Link className="secondary quick-create" to="/courses/new"><Plus size={16}/> New course</Link>}<Link className="icon" aria-label="Search courses" to="/courses"><Search size={19}/></Link><Link className="icon notif-bell" aria-label="Notifications" to="/notices"><Bell size={19}/>{unreadNotifCount > 0 && <span className="notif-badge">{unreadNotifCount > 9 ? '9+' : unreadNotifCount}</span>}</Link>
        <button className="icon" aria-label={dark ? 'Use light theme' : 'Use dark theme'} onClick={() => setDark(!dark)}>{dark ? <Sun size={19}/> : <Moon size={19}/>}</button></div></header>
    <main className="content" key={role}><Suspense fallback={<Loading/>}><Routes>
      <Route path="/" element={<Dashboard user={user} role={role}/>}/>
      <Route path="/academics" element={facultyRole ? <AcademicExplorer role={role}/> : <Navigate to="/" replace/>}/>
      <Route path="/sections/:id/:tab?" element={!student ? <SectionWorkspace role={role} userId={user.id}/> : <Navigate to="/" replace/>}/>
      <Route path="/my-classes" element={!student ? <FacultyWorkspacePage mode="classes" role={role}/> : <Navigate to="/" replace/>}/>
      <Route path="/my-subjects" element={!student ? <FacultyWorkspacePage mode="subjects" role={role}/> : <Navigate to="/" replace/>}/>
      <Route path="/executive" element={execRole ? <ExecutiveDashboardPage role={role}/> : <Navigate to="/" replace/>}/>
      <Route path="/schemes" element={facultyRole ? <EvaluationSchemesAdmin role={role}/> : <Navigate to="/" replace/>}/>
      <Route path="/rankings-register" element={facultyRole ? <AdminRankingsPage/> : <Navigate to="/" replace/>}/>
      <Route path="/courses" element={<Catalog student={student}/>}/>
      <Route path="/my-courses" element={student ? <Catalog student mine/> : <Navigate to="/courses" replace/>}/>
      <Route path="/courses/new" element={student ? <Navigate to="/courses" replace/> : <NewCourse/>}/>
      <Route path="/courses/:id" element={<CoursePage student={student} role={role}/>}/>
      <Route path="/daily" element={student ? <DailyLearning/> : <Navigate to="/monitoring" replace/>}/>
      <Route path="/monitoring" element={!student ? <Monitoring role={role}/> : <Navigate to="/daily" replace/>}/>
      <Route path="/notices" element={<Notices student={student} userId={user.id}/>}/>
      <Route path="/admin/:view?" element={execRole ? <Administration userId={user.id} role={role}/> : <Navigate to="/" replace/>}/>
      <Route path="/my-results" element={student ? <StudentResultsPortal/> : <Navigate to="/" replace/>}/>
      <Route path="/rankings" element={student ? <Rankings/> : <Navigate to="/" replace/>}/>
      <Route path="/students/:id/profile" element={<StudentAcademicProfilePage/>}/>
      <Route path="/students/analytics" element={facultyRole ? <StudentAnalyticsPage/> : <Navigate to="/" replace/>}/>
      <Route path="/students" element={facultyRole ? <Students administrator={execRole}/> : <Navigate to="/" replace/>}/>
      {isNativeApp() && <Route path="/updates" element={<AppUpdatesPage/>}/>}
      <Route path="/contact" element={<ContactPage user={user}/>}/>
      <Route path="/verify-email" element={<VerifyEmailPage/>}/>
      <Route
        path="/profile"
        element={
          <ProfilePage
            user={user}
            role={role}
            dark={dark}
            onToggleDark={() => setDark(!dark)}
            onProfile={onProfile}
            onLogout={onLogout}
          />
        }
      />
      {!isNativeApp() && <Route path="/download-apk" element={<DownloadApkPage/>}/>}
      <Route path="*" element={<Navigate to="/" replace/>}/>
    </Routes></Suspense></main></div>
    <nav className="mobile-tabbar" aria-label="Bottom navigation">{mobileTabs.map(({ to, name, icon: Icon }) => <NavLink to={to} end={to === '/'} key={to} onClick={() => setDrawer(false)}><Icon size={20}/><span>{name}</span></NavLink>)}</nav></div>;
}

function VerifyEmailPage() {
  const location = useLocation();
  const token = new URLSearchParams(location.search).get('token')?.trim() || '';
  const [state, setState] = useState<{ status: 'loading' | 'ok' | 'error'; message: string; email?: string; pin?: string | null; websiteUrl?: string }>({
    status: token ? 'loading' : 'error',
    message: token ? 'Verifying your email address…' : 'Verification token is missing from the link.'
  });

  useEffect(() => {
    if (!token) return;
    let active = true;
    api<{ verified: boolean; name: string; email: string; pin?: string | null; websiteUrl?: string }>('/auth/verify-email', 'POST', { token })
      .then(res => {
        if (!active) return;
        setState({
          status: 'ok',
          message: `Your email (${res.email}) has been verified successfully.`,
          email: res.email,
          pin: res.pin,
          websiteUrl: res.websiteUrl || 'https://nexusgpoly.in'
        });
      })
      .catch(err => {
        if (!active) return;
        setState({
          status: 'error',
          message: err instanceof Error ? err.message : 'This verification link is invalid or expired.'
        });
      });
    return () => { active = false; };
  }, [token]);

  return (
    <main className="content" style={{ maxWidth: 520, margin: '4rem auto', padding: '0 16px' }}>
      <section className="panel stack" style={{ textAlign: 'center', padding: '2rem 1.5rem' }}>
        <div className="inline" style={{ justifyContent: 'center', marginBottom: 8 }}>
          <span className="profile-card-icon"><Mail size={22} /></span>
        </div>
        <h2>{state.status === 'ok' ? 'Email Verified' : state.status === 'error' ? 'Verification Failed' : 'Verifying Email'}</h2>
        <p className={state.status === 'ok' ? 'success' : state.status === 'error' ? 'error' : 'muted'}>{state.message}</p>
        {state.pin && (
          <small className="muted">Student PIN: <strong>{state.pin}</strong></small>
        )}
        <small className="muted">
          Website: <a href={state.websiteUrl || 'https://nexusgpoly.in'} className="text-link">{state.websiteUrl || 'https://nexusgpoly.in'}</a>
        </small>
        <div className="inline" style={{ justifyContent: 'center', gap: 10, marginTop: 8 }}>
          <Link className="primary" to="/login">Sign in to NEXUS LMS</Link>
        </div>
      </section>
    </main>
  );
}

function normalizeRoles(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') return raw.replace(/^\{|\}$/g, '').split(',').map(s => s.trim()).filter(Boolean);
  return ['STUDENT'];
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <main className="content" style={{ maxWidth: 640, margin: '4rem auto' }}>
          <div className="panel form-panel">
            <h2>Something went wrong</h2>
            <p className="error">{this.state.error.message}</p>
            <div style={{ display: 'flex', gap: '.75rem', marginTop: '1rem' }}>
              <button type="button" className="primary" onClick={() => window.location.reload()}>Reload page</button>
              <button type="button" className="secondary" onClick={() => { void logout().catch(() => {}).finally(() => window.location.assign('/')); }}>Sign out</button>
            </div>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const [user, setUser] = useState<Viewer | null>();
  useEffect(() => {
    document.documentElement.classList.toggle('native-app', isNativeApp());
  }, []);
  const setNormalizedUser = (next: Viewer | null) => {
    setUser(next ? { ...next, roles: normalizeRoles(next.roles) } : null);
  };
  useEffect(() => {
    if (user) return;
    (window as { __nexusHandleBack?: () => 'handled' | 'root' }).__nexusHandleBack = () => {
      if (location.pathname !== '/') {
        navigate('/', { replace: true });
        return 'handled';
      }
      return 'root';
    };
  }, [user, location.pathname, navigate]);
  useEffect(() => {
    let mounted = true;
    restore().then(session => { if (mounted) setNormalizedUser(session.user); }).catch(() => { if (mounted) setUser(null); });
    return () => { mounted = false; };
  }, []);
  if (user === undefined) return <div className="boot-loading"><Loading/></div>;
  if (!user && location.pathname === '/download-apk' && !isNativeApp()) return <DownloadApkPage/>;
  if (!user && location.pathname === '/contact' && !isNativeApp()) return <PublicContactPage/>;
  if (location.pathname === '/verify-email') return <VerifyEmailPage/>;
  return user ? <Workspace user={user} onProfile={setNormalizedUser} onLogout={() => { client.clear(); setUser(null); }}/> : (location.pathname === '/' && !isNativeApp()) ? <Landing/> : <SignIn onLogin={setNormalizedUser}/>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><QueryClientProvider client={client}><BrowserRouter><App/></BrowserRouter></QueryClientProvider></ErrorBoundary></StrictMode>);
