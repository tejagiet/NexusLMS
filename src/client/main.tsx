import { Component, lazy, type ReactNode, StrictMode, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { Activity, ArrowRight, Award, BarChart3, Bell, BookOpen, Building2, CalendarDays, CheckCircle2, ChevronRight, ClipboardCheck, Download, GraduationCap, Layers, LayoutDashboard, Lock, LogOut, Menu, Moon, Plus, Scale, Search, Settings, ShieldCheck, Smartphone, Sun, Trophy, UserCircle, Users, X } from 'lucide-react';
import { useAcademicContext } from './academic-context';
import {
  academicDate,
  api,
  exitMobileApp,
  getMobileSettings,
  getServerBaseUrl,
  isNativeApp,
  label,
  login,
  logout,
  minimizeMobileApp,
  type MobileBackAction,
  type MobileExitMode,
  type MobileSensitivity,
  requestMobileNotificationPermission,
  restore,
  sendMobileNotification,
  setActiveRole,
  setServerBaseUrl,
  syncDrawerState,
  syncNativeStatusBar,
  updateMobileSettings
} from './api';
import type { Viewer } from './api';
import { CourseCard } from './courses';
import type { Notice } from './operations';
import type { Course, Daily, MonitoringSummary } from './types';
import { Landing } from './landing';
import { Action, Empty, ErrorMessage, Field, Form, Loading, PageTitle } from './ui';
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
      retry: false,
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false
    }
  }
});
const portal: Record<string, string> = { STUDENT: 'Student', LECTURER: 'Lecturer', LAB_TECHNICIAN: 'Lab Technician', HOD: 'Head of Department', VICE_PRINCIPAL: 'Vice Principal', PRINCIPAL: 'Principal', ADMIN: 'System Administration' };

function Brand() { return <div className="brand"><span className="brand-mark"><GraduationCap size={24}/></span><div><strong>NEXUS<span> LMS</span></strong><small>Academic workspace</small></div></div>; }

function DownloadApkPage() {
  useEffect(() => { syncNativeStatusBar('LIGHT'); }, []);
  return (
    <main className="content" style={{ maxWidth: 880, margin: '0 auto' }}>
      <div className="section-head" style={{ marginBottom: 16 }}>
        <PageTitle
          tag="Mobile Application"
          title="Download NEXUS LMS for Android (.apk)"
          description="Install the official Android app configured for https://lms.gietpoly.in with real-time notifications, gesture controls, and Google Drive video streaming."
        />
        <Link className="secondary" to="/login">
          Open Portal <ArrowRight size={16} />
        </Link>
      </div>

      <section className="hero" style={{ marginBottom: 18 }}>
        <div>
          <span className="eyebrow">Android 8.0 – 17 · edu.giet.nexuslms</span>
          <h2>NEXUS LMS Mobile App</h2>
          <p>
            Direct mobile portal connecting to <strong>https://lms.gietpoly.in</strong> right after sign-in—with push academic alerts,
            physical notebook verification tracking, and customizable swipe sensitivity.
          </p>
          <a className="hero-button" href="/downloads/NEXUS-LMS.apk" download="NEXUS-LMS.apk">
            <Download size={18} /> Download NEXUS-LMS.apk
          </a>
        </div>
        <div className="hero-art"><i /><i /><i /><Smartphone size={82} strokeWidth={1.1} /></div>
      </section>

      <div className="split">
        <section className="panel stack">
          <h3><CheckCircle2 size={17} /> Included mobile features</h3>
          <ul className="list">
            <li><ShieldCheck size={16} /> Direct sign-in to <strong>https://lms.gietpoly.in</strong> portal &amp; video servers</li>
            <li><Bell size={16} /> High-priority heads-up push alerts for academic notices &amp; verification</li>
            <li><Settings size={16} /> Swipe double-to-exit / minimize guard, edge sensitivity, haptics &amp; text scale</li>
            <li><Lock size={16} /> Fixed locked bottom navigation bar &amp; persistent keep-screen-awake option</li>
          </ul>
        </section>
        <section className="panel stack">
          <h3>How to install on Android</h3>
          <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8, color: 'var(--muted)' }}>
            <li>Tap <strong>Download NEXUS-LMS.apk</strong> above to save the installer to your phone.</li>
            <li>Open the downloaded <code>NEXUS-LMS.apk</code> and allow installs from your browser if prompted.</li>
            <li>Sign in with your PIN, Employee ID, or Email and tap <strong>Allow</strong> on Notifications.</li>
          </ol>
        </section>
      </div>
    </main>
  );
}

function MobileBehaviourSettings() {
  const [settings, setSettings] = useState(() => getMobileSettings());
  const [saved, setSaved] = useState(false);
  if (!isNativeApp()) return null;

  const save = (patch: Partial<{
    backAction: MobileBackAction;
    exitMode: MobileExitMode;
    sensitivity: MobileSensitivity;
    keepScreenAwake: boolean;
    hapticFeedback: boolean;
    textScale: number;
  }>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    updateMobileSettings({
      backAction: next.backAction,
      exitMode: next.exitMode,
      sensitivity: next.sensitivity,
      keepScreenAwake: next.keepScreenAwake,
      hapticFeedback: next.hapticFeedback,
      textScale: next.textScale
    });
    setSaved(true);
  };

  return (
    <section className="panel form-panel stack">
      <div className="panel-head" style={{ marginBottom: 0 }}>
        <div>
          <h3>App Controls, Sensitivity &amp; Notifications</h3>
          <small className="muted">Configure double-swipe to exit/minimize, gesture sensitivity, text zoom, haptics, screen wake, and alerts.</small>
        </div>
        <span className="pill">{settings.notificationsGranted ? 'Notifications Allowed' : 'Notifications Off'}</span>
      </div>
      <div className="form-row">
        <label>
          Back gesture at home screen
          <select value={settings.backAction} onChange={e => save({ backAction: e.target.value as MobileBackAction })}>
            <option value="double_back">Double-swipe back to exit / minimize (Recommended)</option>
            <option value="confirm">Ask before exiting or minimizing</option>
            <option value="minimize">Single-swipe action on Home screen</option>
          </select>
        </label>
        <label>
          Exit behavior when triggered
          <select value={settings.exitMode} onChange={e => save({ exitMode: e.target.value as MobileExitMode })}>
            <option value="close">Exit / close app</option>
            <option value="minimize">Minimize to background</option>
          </select>
        </label>
      </div>
      <div className="form-row">
        <label>
          Back swipe sensitivity &amp; double-tap speed
          <select value={settings.sensitivity} onChange={e => save({ sensitivity: e.target.value as MobileSensitivity })}>
            <option value="relaxed">Relaxed (450ms edge guard · 2.6s double-swipe window)</option>
            <option value="standard">Standard (Balanced · 1.8s window)</option>
            <option value="responsive">Responsive (Immediate · 1.2s window)</option>
          </select>
        </label>
        <label>
          Display text size (%)
          <select value={String(settings.textScale)} onChange={e => save({ textScale: Number(e.target.value) })}>
            <option value="90">Compact (90%)</option>
            <option value="100">Standard (100%)</option>
            <option value="110">Large (110%)</option>
            <option value="120">Extra Large (120%)</option>
          </select>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={settings.keepScreenAwake} onChange={e => save({ keepScreenAwake: e.target.checked })} />
        Keep screen awake during courses &amp; lectures
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.hapticFeedback} onChange={e => save({ hapticFeedback: e.target.checked })} />
        Haptic vibration feedback on back gesture &amp; drawer navigation
      </label>
      <div className="inline" style={{ flexWrap: 'wrap' }}>
        {!settings.notificationsGranted ? (
          <button
            type="button"
            className="primary"
            onClick={() => {
              requestMobileNotificationPermission();
              setTimeout(() => setSettings(getMobileSettings()), 1200);
            }}
          >
            Allow Notifications
          </button>
        ) : (
          <button
            type="button"
            className="secondary"
            onClick={() => sendMobileNotification('NEXUS LMS', 'Device notifications are active for updates, academic notices, and verification alerts.')}
          >
            Test Notification
          </button>
        )}
        <button type="button" className="secondary" onClick={() => minimizeMobileApp()}>
          Minimize App
        </button>
        <button type="button" className="secondary" onClick={() => exitMobileApp()}>
          Exit App
        </button>
      </div>
      {saved && <small className="success">Mobile control settings updated.</small>}
    </section>
  );
}

function MobileServerConfig({ onSaved }: { onSaved?: () => void }) {
  const [url, setUrl] = useState(() => getServerBaseUrl());
  const [saved, setSaved] = useState(false);
  if (!isNativeApp()) return null;
  return (
    <details className="mobile-server-box">
      <summary>Connected Portal &amp; API Server ({url})</summary>
      <div className="stack" style={{ marginTop: 10 }}>
        <label>
          Server URL (API, Database &amp; Video Host)
          <input value={url} onChange={e => { setUrl(e.target.value); setSaved(false); }} placeholder="https://lms.gietpoly.in" />
        </label>
        <div className="inline" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="primary" onClick={() => { setServerBaseUrl(url); setSaved(true); onSaved?.(); }}>Save server</button>
          <button type="button" className="secondary" onClick={() => { const next = 'https://lms.gietpoly.in'; setUrl(next); setServerBaseUrl(next); setSaved(true); onSaved?.(); }}>Cloud (lms.gietpoly.in)</button>
          <button type="button" className="secondary" onClick={() => { const next = 'http://192.168.1.33:3001'; setUrl(next); setServerBaseUrl(next); setSaved(true); onSaved?.(); }}>Home Wi-Fi (192.168.1.33)</button>
          <button type="button" className="secondary" onClick={() => { const next = 'http://192.168.137.1:3001'; setUrl(next); setServerBaseUrl(next); setSaved(true); onSaved?.(); }}>Hotspot (192.168.137.1)</button>
          <button type="button" className="secondary" onClick={() => { const next = 'http://127.0.0.1:3001'; setUrl(next); setServerBaseUrl(next); setSaved(true); onSaved?.(); }}>ADB Reverse (127.0.0.1)</button>
        </div>
        {saved && <small className="success">Server endpoint saved. Sign in or reload to connect.</small>}
      </div>
    </details>
  );
}

function SignIn({ onLogin }: { onLogin: (user: Viewer) => void }) {
  useEffect(() => { syncNativeStatusBar('DARK'); }, []);
  return <main className="signin"><div className="signin-brand"><Brand/><div className="signin-message"><span className="eyebrow">Institutional learning</span><h1>Your campus.<br/>Your classroom.</h1><p>Access courses, complete daily learning and keep academic work in one place.</p></div><div className="signin-art"><i/><i/><i/><BookOpen size={86} strokeWidth={1}/></div></div>
    <div className="signin-form"><PageTitle title="Sign in to NEXUS" description="Use your institutional account to open your portal."/>
      <Form reset={false} text="Sign in" submit={async data => { onLogin(await login(String(data.get('identifier')), String(data.get('password')))); }}>
        <Field name="identifier" title="Email, student PIN or employee ID"/><Field name="password" title="Password" type="password"/>
      </Form>
      {!isNativeApp() && (
        <div style={{ marginTop: 14 }}>
          <Link className="text-link" to="/download-apk"><Smartphone size={15}/> Download NEXUS Android App (.apk)</Link>
        </div>
      )}
      <MobileServerConfig />
    </div></main>;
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

function StudentContact() {
  const query = useQuery({ queryKey: ['student-profile'], queryFn: () => api<{
    pin: string | null; mobile: string | null; department: { name: string } | null;
    section: { name: string; semester: string; branch: { name: string } } | null;
  }>('/auth/student-profile') });
  if (query.isPending) return <Loading/>;
  if (!query.data) return <ErrorMessage error={query.error}/>;
  const { pin, mobile, department, section } = query.data;
  return <><p>College PIN {pin ?? 'Unassigned'}</p>
    <p>{[department?.name, section?.branch.name, section?.semester, section?.name].filter(Boolean).join(' / ')}</p>
    <Form text="Save contact details" reset={false} submit={async data => {
      await api('/auth/student-contact', 'POST', { mobile: data.get('mobile') }); await query.refetch();
    }}><label>Mobile number<input type="tel" name="mobile" autoComplete="tel" defaultValue={mobile ?? ''}/></label></Form></>;
}

function Workspace({ user, onLogout, onProfile }: { user: Viewer; onProfile: (user: Viewer) => void; onLogout: () => void }) {
  const [role, setRole] = useState(() => { setActiveRole(user.roles[0]); return user.roles[0]; });
  const [drawer, setDrawer] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('nexus-theme') === 'dark');
  const ctx = useAcademicContext();
  const navigate = useNavigate();
  const location = useLocation();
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
    refetchInterval: 8_000
  });
  const unreadNotifCount = (notificationsQuery.data ?? []).filter(item => !item.readAt).length;
  const [notifPermTick, setNotifPermTick] = useState(0);

  useEffect(() => {
    if (!isNativeApp()) return;
    requestMobileNotificationPermission();
    (window as { __nexusOnPermissionResult?: (granted: boolean) => void }).__nexusOnPermissionResult = () => {
      setNotifPermTick(t => t + 1);
    };
    return () => {
      delete (window as { __nexusOnPermissionResult?: (granted: boolean) => void }).__nexusOnPermissionResult;
    };
  }, [user.id]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void notificationsQuery.refetch();
      }
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [notificationsQuery]);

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
      localStorage.setItem(storageKey, JSON.stringify(nextSeen.slice(-150)));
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
    ...(role === 'ADMIN' ? [{ to: '/admin', name: 'Administration', icon: Settings }] : []),
    ...(facultyRole ? [{ to: '/students', name: 'Students', icon: UserCircle }, { to: '/students/analytics', name: 'Student analytics', icon: Activity }] : []),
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
    <div className="role-box"><span className="role-icon"><GraduationCap size={18}/></span><div><small>Active portal</small>{user.roles.length > 1 ? <select aria-label="Active portal" value={role} onChange={event => { setActiveRole(event.target.value); client.clear(); setRole(event.target.value); }}>{user.roles.map(value => <option key={value} value={value}>{portal[value]}</option>)}</select> : <strong>{portal[role]}</strong>}</div></div>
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
      <Route path="/admin/:view?" element={role === 'ADMIN' ? <Administration userId={user.id}/> : <Navigate to="/" replace/>}/>
      <Route path="/my-results" element={student ? <StudentResultsPortal/> : <Navigate to="/" replace/>}/>
      <Route path="/rankings" element={student ? <Rankings/> : <Navigate to="/" replace/>}/>
      <Route path="/students/:id/profile" element={<StudentAcademicProfilePage/>}/>
      <Route path="/students/analytics" element={facultyRole ? <StudentAnalyticsPage/> : <Navigate to="/" replace/>}/>
      <Route path="/students" element={facultyRole ? <Students administrator={role === 'ADMIN'}/> : <Navigate to="/" replace/>}/>
      <Route path="/profile" element={<><PageTitle title="Profile" description={user.roles.map(value => portal[value] ?? label(value)).join(', ')}/><div className="stack"><section className="panel form-panel"><h3>Account details</h3>{user.roles.includes('STUDENT') ? <><p>{user.name}</p><p>{user.email}</p><StudentContact/></> : <Form reset={false} text="Save details" submit={async data => {
        const updated = await api<Viewer>('/auth/profile', 'POST', Object.fromEntries(data)); onProfile(updated); await client.invalidateQueries();
      }}><Field name="name" title="Full name" defaultValue={user.name}/><Field name="email" title="Sign-in email" type="email" defaultValue={user.email}/><Field name="currentPassword" title="Confirm current password" type="password"/></Form>}</section>
      <section className="panel form-panel"><h3>Change password</h3><p>Choose at least 8 characters. You’ll sign in again on all devices.</p><Form text="Change password" submit={async data => {
        if (data.get('newPassword') !== data.get('confirmation')) throw new Error('The new passwords must match');
        await api('/auth/password', 'POST', { currentPassword: data.get('currentPassword'), newPassword: data.get('newPassword') }); onLogout();
      }}><Field name="currentPassword" title="Current password" type="password"/><Field name="newPassword" title="New password" type="password"/><Field name="confirmation" title="Confirm new password" type="password"/></Form></section>
      <MobileBehaviourSettings />
      <MobileServerConfig onSaved={() => { void client.invalidateQueries(); }} /></div></>}/>
      {!isNativeApp() && <Route path="/download-apk" element={<DownloadApkPage/>}/>}
      <Route path="*" element={<Navigate to="/" replace/>}/>
    </Routes></Suspense></main></div>
    <nav className="mobile-tabbar" aria-label="Bottom navigation">{mobileTabs.map(({ to, name, icon: Icon }) => <NavLink to={to} end={to === '/'} key={to} onClick={() => setDrawer(false)}><Icon size={20}/><span>{name}</span></NavLink>)}</nav></div>;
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
  return user ? <Workspace user={user} onProfile={setNormalizedUser} onLogout={() => { client.clear(); setUser(null); }}/> : (location.pathname === '/' && !isNativeApp()) ? <Landing/> : <SignIn onLogin={setNormalizedUser}/>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><QueryClientProvider client={client}><BrowserRouter><App/></BrowserRouter></QueryClientProvider></ErrorBoundary></StrictMode>);
