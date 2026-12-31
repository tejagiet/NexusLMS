import { Link, useParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Building2, CheckCircle2, Download, Edit3, FileSpreadsheet, FolderTree, HardDrive, Layers, Mail, Phone, Search, ShieldCheck, Trash2, UserCheck, UserPlus, Users, X } from 'lucide-react';
import { academicDate, academicDeadline, api, label } from './api';
import { GoogleDriveStorageDashboard } from './google-drive';
import type { CourseDetail, StudentAlert } from './types';
import { Action, Area, Empty, ErrorMessage, Field, Form, Loading, PageTitle } from './ui';

function formatPerfBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${Math.round(value)} B`;
}

type Submission = { id: string; body: string; score: number | null; feedback: string | null; user: { name: string } };
type Assignment = { id: string; title: string; instructions: string; deadline: string; submissions: Submission[] };
type Practical = { id: string; topic: string; date: string; observations: string; notebookReceived?: boolean; marks?: number | null; maxMarks?: number; verifiedAt: string | null; student: { name: string; pin?: string | null } };

export function CourseOperations({ course, student, kind, role = '' }: { course: CourseDetail; student: boolean; kind: 'Assignments' | 'Practicals'; role?: string }) {
  const path = '/courses/' + course.id + '/' + kind.toLowerCase();
  const query = useQuery({ queryKey: [path], queryFn: () => api<(Assignment | Practical)[]>(path) });
  const refresh = () => query.refetch();
  const canGradePractical = ['LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL'].includes(role);
  return <div className="stack"><ErrorMessage error={query.error}/>{query.isPending && <Loading/>}
    {!student && <section className="panel"><h3>{kind === 'Assignments' ? 'Create assignment' : 'Record a practical'}</h3>
      {kind === 'Assignments' ? <Form text="Create assignment" submit={async form => {
        await api(path, 'POST', { ...Object.fromEntries(form), deadline: academicDeadline(form.get('deadline')) }); await refresh();
      }}><Field name="title" title="Title"/><Area name="instructions" title="Instructions"/><Field name="deadline" title="Deadline (India time)" type="datetime-local"/></Form>
      : <Form text="Record practical" submit={async form => {
        await api(path, 'POST', {
          ...Object.fromEntries(form),
          notebookReceived: form.get('notebookReceived') === 'on',
          maxMarks: Number(form.get('maxMarks') || 20)
        });
        await refresh();
      }}>
        <label>Student<select required name="studentId"><option value="">Select an enrolled student</option>{course.enrollments.map(({ user }) => <option key={user.id} value={user.id}>{user.pin ? `${user.pin} — ` : ''}{user.name}</option>)}</select></label>
        <div className="form-row"><Field name="topic" title="Experiment"/><Field name="date" title="Academic date" type="date" defaultValue={academicDate()}/><Field name="maxMarks" title="Max Marks" type="number" min={1} defaultValue={20}/></div>
        <label className="check"><input type="checkbox" name="notebookReceived"/> Physical practical notebook received</label>
        <Area name="observations" title="Observations"/>
      </Form>}</section>}
    {query.isSuccess && !query.data.length && <Empty title={'No ' + kind.toLowerCase() + ' yet'}/>}
    {query.data?.map(row => 'instructions' in row ? <article className="panel" key={row.id}><h3>{row.title}</h3><p>{row.instructions}</p><p className="muted">Due {new Date(row.deadline).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</p>
      {student && !row.submissions.length && Date.parse(row.deadline) > Date.now() && <Form text="Submit assignment" submit={async form => { await api('/assignments/' + row.id + '/submit', 'POST', { body: form.get('body') }); await refresh(); }}><Area name="body" title="Your response"/></Form>}
      {row.submissions.map(submission => <div className="inset" key={submission.id}><strong>{submission.user.name}</strong><p className="preserve">{submission.body}</p>
        {student ? <p>{submission.score === null ? 'Awaiting grading' : submission.score + ' / 100 · ' + (submission.feedback ?? '')}</p> :
          <Form reset={false} text="Save grade" submit={async form => { await api('/submissions/' + submission.id + '/grade', 'PATCH', { score: Number(form.get('score')), feedback: form.get('feedback') }); await refresh(); }}>
            <label>Score out of 100<input required name="score" type="number" min={0} max={100} defaultValue={submission.score ?? undefined}/></label><label>Feedback<textarea name="feedback" defaultValue={submission.feedback ?? ''}/></label>
          </Form>}</div>)}</article>
    : <article className="panel" key={row.id}><h3>{row.topic}</h3><span className="muted">{row.student.pin ? `${row.student.pin} — ` : ''}{row.student.name} · {row.date} · Notebook {row.notebookReceived ? 'Received' : 'Pending'}</span><p className="preserve">{row.observations}</p>
      <div className="row wrap">
        {row.verifiedAt ? <span className="pill">Verified</span> : student ? <span className="pill">Awaiting verification</span> : <Action run={async () => { await api('/practicals/' + row.id + '/verify', 'POST'); await refresh(); }}>Verify practical</Action>}
        {row.marks !== null && row.marks !== undefined && <span className="pill">Marks: {row.marks} / {row.maxMarks ?? 20}</span>}
      </div>
      {!student && canGradePractical && (
        <Form reset={false} text="Award practical marks (Faculty)" submit={async form => {
          await api('/practicals/' + row.id + '/grade', 'PATCH', { marks: Number(form.get('marks')) });
          await refresh();
        }}>
          <Field name="marks" title={`Faculty Practical Marks (Max ${row.maxMarks ?? 20})`} type="number" min={0} defaultValue={row.marks ?? undefined}/>
        </Form>
      )}
    </article>)}</div>;
}

export type Notice = {
  id: string;
  authorId: string;
  title: string;
  body: string;
  published: boolean;
  createdAt: string;
  noticeType?: string;
  targetAudience?: string;
  dispatchedAt?: string | null;
  authorName?: string | null;
  authorRole?: string | null;
  dispatchedCount?: number;
};

type DispatchedNotification = {
  id: string;
  userId: string;
  kind: string;
  title: string;
  message: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
  senderName?: string | null;
  senderRole?: string | null;
};

const NOTICE_TYPE_OPTIONS = [
  ['ACADEMIC_NOTICE', 'Academic Notice'],
  ['URGENT_ALERT', 'Urgent Alert'],
  ['PHYSICAL_NOTES', 'Physical Notes Alert'],
  ['EXAM_SCHEDULE', 'Exam Schedule'],
  ['RESULT_ALERT', 'Result Alert'],
  ['ASSIGNMENT_ALERT', 'Assignment Alert'],
  ['PRACTICAL_ALERT', 'Practical Alert'],
  ['EVENT_CIRCULAR', 'Event Circular']
] as const;

const AUDIENCE_OPTIONS = [
  ['ALL', 'Everyone (Students + All Staff Logins)'],
  ['STUDENTS', 'Students Only'],
  ['STAFF', 'Faculty & Staff Logins Only']
] as const;

function audienceLabel(value?: string) {
  if (value === 'STUDENTS') return 'Students Only';
  if (value === 'STAFF') return 'Faculty & Staff Logins';
  return 'All Logins';
}

export function Notices({ student, userId }: { student: boolean; userId: string }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['notices'], queryFn: () => api<Notice[]>('/academic-notices') });
  const inbox = useQuery({
    queryKey: ['my-notifications', userId],
    queryFn: () => api<DispatchedNotification[]>('/notifications'),
    refetchInterval: () => (typeof document !== 'undefined' && document.visibilityState === 'visible' ? 30_000 : false),
    refetchIntervalInBackground: false
  });
  const alerts = useQuery({ queryKey: ['daily-alerts'], queryFn: () => api<StudentAlert[]>('/daily-learning/notifications'), enabled: student });
  const sectionsQ = useQuery({ queryKey: ['dispatch-sections'], queryFn: () => api<{ id: string; name: string; semester: string; branchName?: string; branch?: { name: string } }[]>('/academics/sections'), enabled: !student });

  const [noticeType, setNoticeType] = useState<string>('ACADEMIC_NOTICE');
  const [targetAudience, setTargetAudience] = useState<string>('ALL');
  const [sectionId, setSectionId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [dispatchStatus, setDispatchStatus] = useState('');
  const [dispatchError, setDispatchError] = useState<unknown>(null);

  const unreadCount = (inbox.data ?? []).filter(item => !item.readAt).length;

  const refreshAll = async () => {
    await Promise.all([
      query.refetch(),
      inbox.refetch(),
      client.invalidateQueries({ queryKey: ['my-notifications'] })
    ]);
  };

  const sendNotice = async (publishNow: boolean) => {
    if (!title.trim() || !message.trim()) return;
    setDispatchBusy(true);
    setDispatchStatus('');
    setDispatchError(null);
    try {
      const res = await api<Notice & { dispatchedCount?: number }>('/academic-notices', 'POST', {
        title: title.trim(),
        body: message.trim(),
        published: publishNow,
        noticeType,
        targetAudience,
        sectionId: sectionId || null
      });
      setTitle('');
      setMessage('');
      setDispatchStatus(
        publishNow
          ? `Dispatched as "${label(noticeType)}" notification to ${res.dispatchedCount ?? 0} recipient login(s) and published to academic notices.`
          : 'Saved notice as draft. Click "Publish & Dispatch" below when ready to send notifications.'
      );
      await refreshAll();
    } catch (error) {
      setDispatchError(error);
    } finally {
      setDispatchBusy(false);
    }
  };

  return (
    <>
      <PageTitle
        tag="Communication & Dispatch"
        title={student ? 'Notifications & Academic Notices' : 'Notification Dispatch & Academic Notices'}
        description="Send, receive, and review typed academic notices, verification alerts, and circulars across all portal logins."
      />
      <div className="stack">
        {!student && (
          <section className="panel form-panel stack">
            <div className="panel-head" style={{ marginBottom: 0 }}>
              <div>
                <h3>Dispatch Notice &amp; Notification</h3>
                <small className="muted">Choose a notification category and target logins to send real-time web and mobile notifications.</small>
              </div>
              <span className="pill">{audienceLabel(targetAudience)}</span>
            </div>
            <ErrorMessage error={dispatchError} />
            {dispatchStatus && <p className="success">{dispatchStatus}</p>}
            <div className="form-row">
              <label>
                Notification type
                <select value={noticeType} onChange={e => setNoticeType(e.target.value)}>
                  {NOTICE_TYPE_OPTIONS.map(([val, text]) => <option key={val} value={val}>{text}</option>)}
                </select>
              </label>
              <label>
                Target logins / audience
                <select value={targetAudience} onChange={e => setTargetAudience(e.target.value)}>
                  {AUDIENCE_OPTIONS.map(([val, text]) => <option key={val} value={val}>{text}</option>)}
                </select>
              </label>
            </div>
            {Boolean(sectionsQ.data?.length) && (
              <label>
                Class section scope (optional)
                <select value={sectionId} onChange={e => setSectionId(e.target.value)}>
                  <option value="">All accessible sections / department-wide</option>
                  {sectionsQ.data?.map(sec => (
                    <option key={sec.id} value={sec.id}>
                      {(sec.branch?.name || sec.branchName || '') ? `${sec.branch?.name || sec.branchName} · ` : ''}{sec.semester} · {sec.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Title
              <input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Lab Submission Deadline Extended" maxLength={160} />
            </label>
            <label>
              Message
              <textarea value={message} onChange={e => setMessage(e.target.value)} rows={3} placeholder="Write the academic notice or alert details..." />
            </label>
            <div className="row wrap">
              <button
                type="button"
                className="primary"
                disabled={dispatchBusy || !title.trim() || !message.trim()}
                onClick={() => void sendNotice(true)}
              >
                {dispatchBusy ? 'Dispatching...' : 'Send & Dispatch Notification'}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={dispatchBusy || !title.trim() || !message.trim()}
                onClick={() => void sendNotice(false)}
              >
                Save as Draft
              </button>
            </div>
          </section>
        )}

        <section className="panel alert-stack stack">
          <div className="panel-head" style={{ marginBottom: 0 }}>
            <div>
              <h3>Received Notifications Inbox ({inbox.data?.length ?? 0})</h3>
              <small className="muted">Notifications dispatched to your login from faculty, administration, verification, and results.</small>
            </div>
            <div className="row wrap">
              {unreadCount > 0 && <span className="pill">{unreadCount} unread</span>}
              {unreadCount > 0 && (
                <Action className="secondary" run={async () => { await api('/notifications/read-all', 'POST'); await refreshAll(); }}>
                  Mark all read
                </Action>
              )}
            </div>
          </div>
          {inbox.isPending && <Loading />}
          {inbox.isSuccess && !inbox.data.length && <Empty title="No dispatched notifications yet" />}
          {inbox.data?.map(item => (
            <div className={'inset stack' + (!item.readAt ? ' notif-unread' : '')} key={item.id} style={{ gap: 6 }}>
              <div className="panel-head" style={{ marginBottom: 0 }}>
                <div className="inline" style={{ flexWrap: 'wrap' }}>
                  <span className="pill">{label(item.kind)}</span>
                  {!item.readAt && <span className="status-pill status-pending_review">Unread</span>}
                  <strong>{item.title}</strong>
                </div>
                <small className="muted">{new Date(item.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</small>
              </div>
              <p className="preserve" style={{ margin: 0 }}>{item.message}</p>
              <div className="panel-head" style={{ marginBottom: 0 }}>
                <small className="muted">
                  {item.senderName ? `Dispatched by ${item.senderName}${item.senderRole ? ` (${label(item.senderRole)})` : ''}` : 'System notification'}
                </small>
                <div className="inline">
                  {item.link && item.link !== '/notices' && <Link className="text-link" to={item.link}>Open</Link>}
                  {!item.readAt && (
                    <Action className="ghost" run={async () => { await api(`/notifications/${item.id}/read`, 'POST'); await refreshAll(); }}>
                      Mark read
                    </Action>
                  )}
                </div>
              </div>
            </div>
          ))}
        </section>

        {student && alerts.data && alerts.data.length > 0 && (
          <section className="panel alert-stack">
            <h3>Physical notebook &amp; verification notifications</h3>
            {alerts.data.map(alert => (
              <div className="inset" key={alert.id}>
                <span className="pill">{label(alert.kind)}</span> <strong>{alert.title}</strong>
                <p className="preserve">{alert.message}</p>
                <small className="muted">{alert.date}</small>
              </div>
            ))}
          </section>
        )}

        {!student && (
          <section className="panel form-panel">
            <h3>Generate daily physical notes summary notice</h3>
            <Form reset={false} text="Generate & Dispatch Daily Notice" submit={async form => {
              await api('/academic-notices/generate-daily', 'POST', {
                date: form.get('date'),
                published: form.get('published') === 'on',
                noticeType: 'PHYSICAL_NOTES',
                targetAudience: 'ALL'
              });
              await refreshAll();
            }}>
              <Field title="Academic date" name="date" type="date" defaultValue={academicDate()} />
              <label className="check"><input type="checkbox" name="published" defaultChecked /> Publish &amp; dispatch notifications immediately</label>
            </Form>
          </section>
        )}

        <section className="stack">
          <div className="section-head" style={{ margin: 0 }}>
            <h2>Academic Notices &amp; Circulars ({query.data?.length ?? 0})</h2>
          </div>
          <ErrorMessage error={query.error || inbox.error || alerts.error} />
          {query.isPending && <Loading />}
          {query.isSuccess && !query.data.length && <Empty title="No academic notices yet" />}
          {query.data?.map(item => (
            <article className="panel stack" key={item.id} style={{ gap: 8 }}>
              <div className="panel-head" style={{ marginBottom: 0 }}>
                <div className="inline" style={{ flexWrap: 'wrap' }}>
                  <span className="pill">{item.published ? 'Published' : 'Draft'}</span>
                  <span className="pill">{label(item.noticeType || 'ACADEMIC_NOTICE')}</span>
                  <span className="badge-muted">{audienceLabel(item.targetAudience)}</span>
                </div>
                <small className="muted">{new Date(item.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</small>
              </div>
              <h3 style={{ margin: 0 }}>{item.title}</h3>
              <p className="preserve" style={{ margin: 0 }}>{item.body}</p>
              <div className="panel-head" style={{ marginBottom: 0 }}>
                <small className="muted">
                  {item.authorName ? `By ${item.authorName}${item.authorRole ? ` (${label(item.authorRole)})` : ''}` : ''}
                  {typeof item.dispatchedCount === 'number' && item.published ? ` · Sent to ${item.dispatchedCount} login(s)` : ''}
                </small>
                {!item.published && (item.authorId === userId || !student) && (
                  <Action run={async () => { await api('/academic-notices/' + item.id + '/publish', 'POST'); await refreshAll(); }}>
                    Publish &amp; Dispatch
                  </Action>
                )}
              </div>
            </article>
          ))}
        </section>
      </div>
    </>
  );
}

type AcademicDepartment = { id: string; name: string; code: string; branches: { id: string; parentId: string | null; name: string; sections: { id: string; name: string; semester: string }[] }[] };
type AdminUser = {
  id: string; name: string; email: string; employeeId: string | null; pin?: string | null; mobile?: string | null;
  departmentId: string | null; sectionId?: string | null; sectionName?: string | null; sectionSemester?: string | null; branchName?: string | null;
  active: boolean; roles: string[];
};
type StorageUsage = { maxBytes: number; states: { state: string; bytes: number }[] };
const semesters = ['First year (Semesters 1 and 2)', 'Semester 3', 'Semester 4', 'Semester 5', 'Semester 6'];
const ALL_USER_ROLES = ['STUDENT', 'LECTURER', 'LAB_TECHNICIAN', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN'] as const;
const HOD_ALLOWED_ROLES = ['STUDENT', 'LECTURER', 'LAB_TECHNICIAN'] as const;

function adminInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : name.slice(0, 2)).toUpperCase();
}

type ParsedFacultySheetRow = {
  name: string;
  email: string;
  password: string;
  employeeId?: string;
  role?: string;
  department?: string;
  mobile?: string;
};

const FACULTY_CSV_HEADER_ALIASES: Record<string, keyof ParsedFacultySheetRow> = {
  name: 'name',
  fullname: 'name',
  facultyname: 'name',
  staffname: 'name',
  email: 'email',
  emailid: 'email',
  mail: 'email',
  password: 'password',
  pass: 'password',
  initialpassword: 'password',
  employeeid: 'employeeId',
  empid: 'employeeId',
  staffid: 'employeeId',
  role: 'role',
  designation: 'role',
  department: 'department',
  dept: 'department',
  departmentcode: 'department',
  departmentname: 'department',
  mobile: 'mobile',
  mobilenumber: 'mobile',
  phone: 'mobile',
  phonenumber: 'mobile',
  contact: 'mobile'
};

function parseCsvLine(line: string): string[] {
  if (!/^(?:"(?:[^"]|"")*"|[^",]*)(?:,(?:"(?:[^"]|"")*"|[^",]*))*$/.test(line)) {
    throw new Error('Check the CSV quotes and commas');
  }
  return (line.match(/(?:^|,)(?:"(?:[^"]|"")*"|[^",]*)/g) ?? []).map((cell, i) => {
    const value = i ? cell.slice(1) : cell;
    return value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"').trim() : value.trim();
  });
}

function parseFacultyCsv(text: string): ParsedFacultySheetRow[] {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 2) {
    throw new Error('Include the header row and at least one staff row');
  }
  if (lines.length - 1 > 500) {
    throw new Error('Upload up to 500 staff accounts per CSV sheet');
  }

  const rawHeaders = parseCsvLine(lines.shift() ?? '');
  const mappedHeaders = rawHeaders.map(col => FACULTY_CSV_HEADER_ALIASES[col.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? null);
  const required: (keyof ParsedFacultySheetRow)[] = ['name', 'email', 'password'];
  const missing = required.filter(key => !mappedHeaders.includes(key));
  if (missing.length) {
    throw new Error(`Missing required CSV columns: ${missing.join(', ')}. Use the downloadable CSV template.`);
  }

  return lines.map((line, index) => {
    const rowNumber = index + 2;
    const fields = parseCsvLine(line);
    if (fields.length !== rawHeaders.length) {
      throw new Error(`Column count mismatch on row ${rowNumber}`);
    }
    const row: Partial<ParsedFacultySheetRow> = {};
    mappedHeaders.forEach((key, idx) => {
      if (!key) return;
      const value = fields[idx]?.trim();
      if (value) row[key] = value;
    });
    if (!row.name || !row.email || !row.password) {
      throw new Error(`Fill name, email, and password on row ${rowNumber}`);
    }
    if (row.password.length < 8) {
      throw new Error(`Password must be at least 8 characters on row ${rowNumber}`);
    }
    return row as ParsedFacultySheetRow;
  });
}

function downloadFacultyCsvTemplate() {
  const headers = ['name', 'email', 'employeeId', 'role', 'department', 'mobile', 'password'];
  const csv = headers.map(cell => `"${cell.replaceAll('"', '""')}"`).join(',') + '\n';
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = 'faculty-registration-template.csv';
  link.click();
  URL.revokeObjectURL(href);
}

function ManagedUserEditor({
  target,
  departments,
  availableRoles,
  isSelf,
  onClose,
  onSaved
}: {
  target: AdminUser;
  departments: AcademicDepartment[];
  availableRoles: readonly string[];
  isSelf: boolean;
  onClose: () => void;
  onSaved: (msg?: { ok: boolean; text: string }) => Promise<unknown>;
}) {
  const [selectedRoles, setSelectedRoles] = useState<string[]>(target.roles);
  const [deptId, setDeptId] = useState<string>(target.departmentId ?? '');
  const [sendUpdateEmail, setSendUpdateEmail] = useState(true);
  const sections = useMemo(
    () =>
      departments
        .filter(d => !deptId || d.id === deptId)
        .flatMap(d => d.branches.flatMap(b => b.sections.map(s => ({ id: s.id, label: `${d.code} · ${b.name} · ${s.semester} · ${s.name}` })))),
    [departments, deptId]
  );

  const toggleRole = (r: string) => {
    setSelectedRoles(prev => {
      if (prev.includes(r)) return prev.length > 1 ? prev.filter(x => x !== r) : prev;
      return [...prev, r];
    });
  };

  return (
    <div className="admin-editor-card stack">
      <div className="panel-head" style={{ marginBottom: 0 }}>
        <div className="inline" style={{ gap: 10 }}>
          <span className="admin-user-avatar">{adminInitials(target.name)}</span>
          <div>
            <strong>Edit account: {target.name}</strong>
            <small className="muted" style={{ display: 'block' }}>{target.email}</small>
          </div>
        </div>
        <button type="button" className="ghost" onClick={onClose}><X size={16} /> Close</button>
      </div>
      <Form
        key={target.id}
        reset={false}
        text="Save user changes"
        submit={async form => {
          const password = String(form.get('password') ?? '').trim();
          const nextEmail = String(form.get('email') ?? '').trim();
          const res = await api<{ emailSent?: boolean; emailError?: string }>('/admin/users/' + target.id, 'PATCH', {
            name: String(form.get('name') ?? '').trim(),
            email: nextEmail,
            pin: String(form.get('pin') ?? '').trim() || null,
            employeeId: String(form.get('employeeId') ?? '').trim() || null,
            mobile: String(form.get('mobile') ?? '').trim() || null,
            departmentId: String(form.get('departmentId') ?? '').trim() || null,
            sectionId: String(form.get('sectionId') ?? '').trim() || null,
            roles: selectedRoles,
            sendUpdateEmail,
            ...(isSelf ? {} : { active: form.get('active') === 'true' }),
            ...(password ? { password } : {})
          });
          const msg = sendUpdateEmail
            ? res.emailSent
              ? { ok: true, text: `Account updated and notification email sent to ${nextEmail}.` }
              : { ok: false, text: res.emailError ? `Account updated, but email failed: ${res.emailError}` : 'Account updated (no changed fields required an email).' }
            : { ok: true, text: `Account updated for ${nextEmail}.` };
          await onSaved(msg);
          onClose();
        }}
      >
        <div className="academic-create-grid">
          <Field name="name" title="Full name" defaultValue={target.name} />
          <Field name="email" title="Email" type="email" defaultValue={target.email} />
          <Field name="pin" title="Student PIN (optional)" defaultValue={target.pin ?? ''} required={false} />
          <Field name="employeeId" title="Employee ID (optional)" defaultValue={target.employeeId ?? ''} required={false} />
        </div>
        <div className="academic-create-grid">
          <Field name="mobile" title="Mobile (optional)" defaultValue={target.mobile ?? ''} required={false} />
          <label>Department
            <select name="departmentId" value={deptId} onChange={e => setDeptId(e.target.value)}>
              <option value="">Institution-wide (No single department)</option>
              {departments.map(d => <option key={d.id} value={d.id}>{d.name} ({d.code})</option>)}
            </select>
          </label>
          <label>Section (for students)
            <select key={deptId} name="sectionId" defaultValue={target.sectionId ?? ''}>
              <option value="">No section</option>
              {sections.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          {!isSelf && (
            <label>Account status
              <select name="active" defaultValue={target.active ? 'true' : 'false'}>
                <option value="true">Active</option>
                <option value="false">Inactive</option>
              </select>
            </label>
          )}
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <small className="muted" style={{ fontWeight: 600 }}>Assigned roles</small>
          <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
            {availableRoles.map(r => (
              <label key={r} className={'admin-role-chip' + (selectedRoles.includes(r) ? ' selected' : '')}>
                <input type="checkbox" checked={selectedRoles.includes(r)} onChange={() => toggleRole(r)} />
                <span>{label(r)}</span>
              </label>
            ))}
          </div>
        </div>
        <Field name="password" title="Reset password (min 8 chars, leave blank to keep)" type="password" required={false} />
        <label className="inline" style={{ gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={sendUpdateEmail} onChange={e => setSendUpdateEmail(e.target.checked)} />
          <span>Send updated account details email to user</span>
        </label>
      </Form>
    </div>
  );
}

function formatBytes(bytes: number) {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function AcademicStructure({ data, isPending, error, isTopExec, onRefresh }: {
  data?: AcademicDepartment[];
  isPending: boolean;
  error: unknown;
  isTopExec: boolean;
  onRefresh: () => Promise<unknown>;
}) {
  const [branchDepartment, setBranchDepartment] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [search, setSearch] = useState('');
  const branches = data?.find(department => department.id === departmentId)?.branches ?? [];
  const create = (kind: string) => async (form: FormData) => {
    await api('/admin/academic-structure', 'POST', { kind, ...Object.fromEntries(form) });
    await onRefresh();
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!data) return [];
    if (!q) return data;
    return data.filter(d =>
      [
        d.name,
        d.code,
        ...d.branches.map(b => b.name),
        ...d.branches.flatMap(b => b.sections.map(s => `${s.name} ${s.semester}`))
      ].join(' ').toLowerCase().includes(q)
    );
  }, [data, search]);

  return (
    <section className="stack">
      <ErrorMessage error={error} />
      <div className="academic-create-grid">
        {isTopExec && (
          <article className="panel admin-create-card">
            <div className="profile-card-head">
              <span className="profile-card-icon"><Building2 size={18} /></span>
              <div>
                <h3>Add department</h3>
                <small className="muted">Create top-level academic departments</small>
              </div>
            </div>
            <Form text="Add department" submit={create('department')}>
              <Field name="name" title="Department name" />
              <Field name="code" title="Department code" />
            </Form>
          </article>
        )}

        <article className="panel admin-create-card">
          <div className="profile-card-head">
            <span className="profile-card-icon"><FolderTree size={18} /></span>
            <div>
              <h3>Add branch / sub-branch</h3>
              <small className="muted">Link programs under a department</small>
            </div>
          </div>
          <Form text="Add branch" submit={create('branch')}>
            <label>Department
              <select name="departmentId" value={branchDepartment} onChange={event => setBranchDepartment(event.target.value)} required>
                <option value="">Select department</option>
                {data?.map(d => <option key={d.id} value={d.id}>{d.name} ({d.code})</option>)}
              </select>
            </label>
            <label>Parent branch
              <select key={branchDepartment} name="parentId">
                <option value="">Create a main branch</option>
                {data?.find(d => d.id === branchDepartment)?.branches.filter(b => !b.parentId).map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
            <Field name="name" title="Branch or sub-branch name" />
          </Form>
        </article>

        <article className="panel admin-create-card">
          <div className="profile-card-head">
            <span className="profile-card-icon"><Layers size={18} /></span>
            <div>
              <h3>Add section</h3>
              <small className="muted">Register semester-wise class sections</small>
            </div>
          </div>
          <Form text="Add section" submit={create('section')}>
            <label>Department
              <select required value={departmentId} onChange={event => setDepartmentId(event.target.value)}>
                <option value="">Select department</option>
                {data?.map(d => <option key={d.id} value={d.id}>{d.name} ({d.code})</option>)}
              </select>
            </label>
            <label>Branch
              <select key={departmentId} name="branchId" required>
                <option value="">Select branch</option>
                {branches.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.parentId ? branches.find(parent => parent.id === b.parentId)?.name + ' / ' + b.name : b.name}
                  </option>
                ))}
              </select>
            </label>
            <label>Semester
              <select name="semester" required>
                {semesters.map(semester => <option key={semester}>{semester}</option>)}
              </select>
            </label>
            <Field name="name" title="Section name" />
          </Form>
        </article>
      </div>

      <article className="panel stack">
        <div className="panel-head" style={{ flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h3>Institutional hierarchy ({filtered.length})</h3>
            <small className="muted">Inspect, manage, or delete departments, branches, and class sections.</small>
          </div>
          <div className="toolbar" style={{ margin: 0, minWidth: 260 }}>
            <input
              aria-label="Filter academic structure"
              placeholder="Search department, branch, or section..."
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>
        </div>
        {isPending && <Loading />}
        {!isPending && !filtered.length && <Empty title="No matching academic units" />}
        <div className="stack">
          {filtered.map(d => {
            const totalSec = d.branches.reduce((sum, b) => sum + b.sections.length, 0);
            return (
              <div className="admin-dept-card stack" key={d.id}>
                <div className="admin-dept-head">
                  <div className="inline" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <span className="pin-badge">{d.code}</span>
                    <strong>{d.name}</strong>
                  </div>
                  <div className="inline" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span className="pill">{d.branches.length} {d.branches.length === 1 ? 'branch' : 'branches'}</span>
                    <span className="pill">{totalSec} {totalSec === 1 ? 'section' : 'sections'}</span>
                    {isTopExec && (
                      <Action
                        className="ghost"
                        run={async () => {
                          if (!window.confirm(`Delete department ${d.name} (${d.code}) and its branches/sections? Users and courses will be detached cleanly.`)) return;
                          await api(`/admin/academic-structure/department/${d.id}`, 'DELETE');
                          await onRefresh();
                        }}
                      >
                        <Trash2 size={14} /> Delete dept
                      </Action>
                    )}
                  </div>
                </div>
                {d.branches.length ? (
                  <div className="admin-branch-list">
                    {d.branches.map(b => {
                      const parentName = b.parentId ? d.branches.find(parent => parent.id === b.parentId)?.name : null;
                      return (
                        <div key={b.id} className={'admin-branch-row' + (b.parentId ? ' is-subbranch' : '')}>
                          <div className="admin-branch-head">
                            <span style={{ fontWeight: 650 }}>{parentName ? `${parentName} / ${b.name}` : b.name}</span>
                            <div className="inline" style={{ gap: 6 }}>
                              <small className="muted">{b.sections.length} {b.sections.length === 1 ? 'section' : 'sections'}</small>
                              <Action
                                className="ghost"
                                run={async () => {
                                  if (!window.confirm(`Delete branch "${b.name}" and its sections?`)) return;
                                  await api(`/admin/academic-structure/branch/${b.id}`, 'DELETE');
                                  await onRefresh();
                                }}
                              >
                                <Trash2 size={13} /> Delete
                              </Action>
                            </div>
                          </div>
                          {b.sections.length > 0 ? (
                            <div className="admin-section-chips">
                              {b.sections.map(s => (
                                <div key={s.id} className="admin-section-chip">
                                  <Link to={`/sections/${s.id}/overview`}>
                                    <span>{s.semester}</span> · <strong>{s.name}</strong>
                                  </Link>
                                  <Action
                                    className="ghost"
                                    run={async () => {
                                      if (!window.confirm(`Delete section "${s.name}" (${s.semester})?`)) return;
                                      await api(`/admin/academic-structure/section/${s.id}`, 'DELETE');
                                      await onRefresh();
                                    }}
                                  >
                                    <Trash2 size={12} />
                                  </Action>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <small className="muted">No sections assigned yet.</small>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <small className="muted">No branches registered in this department yet.</small>
                )}
              </div>
            );
          })}
        </div>
      </article>
    </section>
  );
}

type AdminContactMessage = {
  id: string;
  category: string;
  subject: string;
  message: string;
  callbackMobile: string | null;
  status: 'OPEN' | 'REVIEWED' | 'RESOLVED';
  adminReply: string | null;
  reviewedAt: string | null;
  createdAt: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  senderPin: string | null;
  senderEmployeeId: string | null;
  senderMobile: string | null;
  senderRole: string;
  departmentName: string | null;
  reviewedByName: string | null;
};

export function Administration({ userId, role = 'ADMIN' }: { userId: string; role?: string }) {
  const { view } = useParams();
  const isTopExec = ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL'].includes(role);
  const creatableRoles = isTopExec ? ALL_USER_ROLES : HOD_ALLOWED_ROLES;
  const pages = {
    'academic-structure': { title: 'Academic structure', icon: Building2, desc: 'Configure and manage departments, branches, and class sections across the institution.' },
    faculty: { title: 'Faculty & Management', icon: UserPlus, desc: 'Onboard, edit, and manage lecturers, lab technicians, HODs, and management officers.' },
    accounts: { title: 'All User Accounts', icon: Users, desc: 'Create, edit, activate/deactivate, reset passwords, or delete any user account.' },
    contact: { title: 'Contact Mails', icon: Mail, desc: 'Receive, track, and respond to student and faculty support mails sent from Contact.' },
    storage: { title: 'Storage', icon: HardDrive, desc: 'Monitor Google Drive, Backblaze, or local media capacity and clean up expired reservations.' }
  } as const;
  const activeKey = (view && view in pages ? view : 'academic-structure') as keyof typeof pages;
  const tabMeta = pages[activeKey];
  const tab = tabMeta.title;

  const client = useQueryClient();
  const structure = useQuery({ queryKey: ['academic-structure'], queryFn: () => api<AcademicDepartment[]>('/admin/academic-structure') });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<AdminUser[]>('/admin/users') });
  const smtpStatus = useQuery({
    queryKey: ['admin-smtp-status'],
    queryFn: () => api<{
      configured: boolean;
      enabled: boolean;
      host: string | null;
      port: number | null;
      secure: boolean;
      from: string | null;
      replyTo: string | null;
      user: string | null;
    }>('/admin/smtp/status'),
    enabled: isTopExec
  });
  const contactMessagesQ = useQuery({ queryKey: ['admin-contact-messages'], queryFn: () => api<AdminContactMessage[]>('/admin/contact-messages') });
  const storage = useQuery({ queryKey: ['storage'], queryFn: () => api<StorageUsage>('/storage/usage') });
  const perfQ = useQuery({
    queryKey: ['system-performance'],
    queryFn: () => api<{
      status: string;
      uptimeSeconds: number;
      nodeVersion: string;
      cpuCount: number;
      loadAvg: number[];
      memory: {
        processRssBytes: number;
        heapUsedBytes: number;
        heapTotalBytes: number;
        systemTotalBytes: number;
        systemFreeBytes: number;
        systemUsedPercent: number;
      };
      database: { ok: boolean; latencyMs: number; activeSessions: number };
      streaming: {
        activePlaybackSessions: number;
        peakPlaybackSessions: number;
        maxConcurrentStreams: number;
        totalStreamedBytes: number;
        totalStreamRequests: number;
        failedStreamRequests: number;
        googleApiErrors: number;
        metadataCacheSize: number;
        avgStreamStartupMs: number | null;
      };
      warnings: { highMemory: boolean; highStreams: boolean; driveErrors: boolean; highDbLatency: boolean };
      sampledAt: string;
    }>('/storage/performance'),
    enabled: isTopExec && activeKey === 'storage',
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const [smtpTestTo, setSmtpTestTo] = useState('');
  const [smtpTestMsg, setSmtpTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [smtpTestBusy, setSmtpTestBusy] = useState(false);
  const [credShareMsg, setCredShareMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [facultySendCreds, setFacultySendCreds] = useState(true);
  const [accountSendCreds, setAccountSendCreds] = useState(true);

  const [contactQuery, setContactQuery] = useState('');
  const [contactStatusFilter, setContactStatusFilter] = useState('');
  const [contactReplyDrafts, setContactReplyDrafts] = useState<Record<string, string>>({});
  const [contactBusyId, setContactBusyId] = useState<string | null>(null);

  const [facultyQuery, setFacultyQuery] = useState('');
  const [facultyRole, setFacultyRole] = useState('');
  const [facultyFormRole, setFacultyFormRole] = useState('LECTURER');
  const [facultyDept, setFacultyDept] = useState('');
  const [facultyBulk, setFacultyBulk] = useState(false);
  const [facultySheetPreview, setFacultySheetPreview] = useState<{ fileName: string; rows: ParsedFacultySheetRow[] } | null>(null);
  const [facultySheetError, setFacultySheetError] = useState<string | null>(null);
  const [facultyBulkMsg, setFacultyBulkMsg] = useState('');
  const [accountQuery, setAccountQuery] = useState('');
  const [accountRole, setAccountRole] = useState('');
  const [accountStatus, setAccountStatus] = useState('');
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [newUserDept, setNewUserDept] = useState('');
  const [newUserRole, setNewUserRole] = useState<string>('STUDENT');

  const allUsers = users.data ?? [];

  const nextEmpIdQ = useQuery({
    queryKey: ['next-emp-id', activeKey === 'accounts' ? newUserRole : facultyFormRole, allUsers.length],
    queryFn: () =>
      api<{ role: string; prefix: string; employeeId: string | null }>(
        `/admin/next-employee-id?role=${encodeURIComponent(activeKey === 'accounts' ? newUserRole : facultyFormRole)}`
      ),
    enabled: activeKey === 'faculty' || (activeKey === 'accounts' && newUserRole !== 'STUDENT')
  });

  const deptCount = structure.data?.length ?? 0;
  const branchCount = structure.data?.reduce((sum, d) => sum + d.branches.length, 0) ?? 0;
  const sectionCount = structure.data?.reduce((sum, d) => sum + d.branches.reduce((bSum, b) => bSum + b.sections.length, 0), 0) ?? 0;

  const facultyUsers = useMemo(
    () => allUsers.filter(u => u.roles.some(r => r !== 'STUDENT')),
    [allUsers]
  );
  const openContactCount = (contactMessagesQ.data ?? []).filter(m => m.status === 'OPEN').length;
  const filteredContactMessages = useMemo(() => {
    const q = contactQuery.trim().toLowerCase();
    return (contactMessagesQ.data ?? []).filter(m => {
      if (contactStatusFilter && m.status !== contactStatusFilter) return false;
      if (!q) return true;
      return [
        m.subject,
        m.category,
        m.message,
        m.senderName,
        m.senderEmail,
        m.senderPin ?? '',
        m.senderEmployeeId ?? '',
        m.departmentName ?? ''
      ].join(' ').toLowerCase().includes(q);
    });
  }, [contactMessagesQ.data, contactQuery, contactStatusFilter]);

  const badgeForAdminTab = (path: string) => {
    if (path === 'academic-structure') return `${deptCount} depts`;
    if (path === 'faculty') return `${facultyUsers.length} staff`;
    if (path === 'accounts') return `${allUsers.length} users`;
    if (path === 'contact') return openContactCount > 0 ? `${openContactCount} open` : `${(contactMessagesQ.data ?? []).length} mails`;
    return storage.data ? `${storagePct}% used` : 'Quota';
  };

  const filteredFaculty = useMemo(() => {
    const q = facultyQuery.trim().toLowerCase();
    return facultyUsers.filter(u => {
      if (facultyRole && !u.roles.includes(facultyRole)) return false;
      if (facultyDept && u.departmentId !== facultyDept) return false;
      if (!q) return true;
      return [u.name, u.email, u.employeeId ?? ''].join(' ').toLowerCase().includes(q);
    });
  }, [facultyUsers, facultyQuery, facultyRole, facultyDept]);

  const filteredAccounts = useMemo(() => {
    const q = accountQuery.trim().toLowerCase();
    return allUsers.filter(u => {
      if (accountRole && !u.roles.includes(accountRole)) return false;
      if (accountStatus === 'active' && !u.active) return false;
      if (accountStatus === 'inactive' && u.active) return false;
      if (!q) return true;
      return [u.name, u.email, u.employeeId ?? '', u.pin ?? '', ...u.roles].join(' ').toLowerCase().includes(q);
    });
  }, [allUsers, accountQuery, accountRole, accountStatus]);

  const newUserSections = useMemo(
    () =>
      (structure.data ?? [])
        .filter(d => !newUserDept || d.id === newUserDept)
        .flatMap(d => d.branches.flatMap(b => b.sections.map(s => ({ id: s.id, label: `${d.code} · ${b.name} · ${s.semester} · ${s.name}` })))),
    [structure.data, newUserDept]
  );

  const usedBytes = storage.data?.states.reduce((total, row) => total + row.bytes, 0) ?? 0;
  const maxBytes = storage.data?.maxBytes ?? 0;
  const storagePct = maxBytes > 0 ? Math.min(100, Math.round((usedBytes / maxBytes) * 100)) : 0;

  const refreshUsers = async () => {
    await Promise.all([users.refetch(), client.invalidateQueries({ queryKey: ['students'] })]);
  };

  return (
    <div className="stack admin-page">
      <section className="admin-hero">
        <div className="section-workspace-hero-main">
          <span className="section-workspace-year">
            {isTopExec ? 'Institution-Wide Governance' : 'Department Scoped Controls'}
          </span>
          <h1>{tab}</h1>
          <p>{tabMeta.desc}</p>
          <div className="section-workspace-facts">
            <span><Building2 size={14} /> {deptCount} departments · {branchCount} branches</span>
            <span><Layers size={14} /> {sectionCount} class sections</span>
            <span><UserCheck size={14} /> {facultyUsers.length} staff &amp; management</span>
            <span><Users size={14} /> {allUsers.filter(u => u.active).length}/{allUsers.length} active accounts</span>
            <span><Mail size={14} /> {openContactCount} open contact mails</span>
            <span><HardDrive size={14} /> {storage.data ? `${formatBytes(usedBytes)} (${storagePct}%)` : 'Storage loading'}</span>
          </div>
        </div>
      </section>

      <nav className="admin-nav-grid" aria-label="Administration sections">
        {Object.entries(pages).map(([path, meta]) => {
          const Icon = meta.icon;
          const badge = badgeForAdminTab(path);
          return (
            <Link
              key={path}
              className={'admin-nav-card' + (activeKey === path ? ' active' : '')}
              to={'/admin/' + path}
              aria-current={activeKey === path ? 'page' : undefined}
            >
              <div className="admin-nav-card-top">
                <span className="profile-card-icon"><Icon size={17} /></span>
                <span className="pill">{badge}</span>
              </div>
              <strong>{meta.title}</strong>
              <small className="muted">{meta.desc}</small>
            </Link>
          );
        })}
      </nav>

      <div className="stack">
        {activeKey === 'academic-structure' && (
          <AcademicStructure
            data={structure.data}
            isPending={structure.isPending}
            error={structure.error}
            isTopExec={isTopExec}
            onRefresh={() => structure.refetch()}
          />
        )}

        {activeKey === 'faculty' && (
          <div className="admin-faculty-layout">
            <section className="panel stack">
              <div className="panel-head" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 10 }}>
                <div className="profile-card-head" style={{ marginBottom: 0 }}>
                  <span className="profile-card-icon"><UserPlus size={18} /></span>
                  <div>
                    <h3>{facultyBulk ? 'Bulk faculty & staff CSV import' : 'Create staff or management account'}</h3>
                    <small className="muted">
                      {facultyBulk
                        ? 'Upload up to 500 staff accounts; roles, departments, employee IDs, and mobile numbers are read per row from the sheet.'
                        : 'Onboard lecturers, lab technicians, HODs, or institutional management officers.'}
                    </small>
                  </div>
                </div>
                <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setFacultyBulk(v => !v);
                      setFacultySheetPreview(null);
                      setFacultySheetError(null);
                      setFacultyBulkMsg('');
                    }}
                  >
                    <FileSpreadsheet size={15} /> {facultyBulk ? 'Single account' : 'Bulk CSV upload'}
                  </button>
                  {facultyBulk && (
                    <button type="button" className="secondary" onClick={downloadFacultyCsvTemplate}>
                      <Download size={15} /> CSV template
                    </button>
                  )}
                </div>
              </div>
              <ErrorMessage error={structure.error} />
              {facultyBulkMsg && <small className="success">{facultyBulkMsg}</small>}
              <Form
                key={facultyBulk ? 'faculty-bulk' : 'faculty-single'}
                text={facultyBulk ? 'Create staff from sheet' : 'Create account'}
                submit={async form => {
                  if (facultyBulk) {
                    const file = form.get('csv');
                    if (!(file instanceof File) || !file.size || file.size > 1024 * 1024) {
                      throw new Error('Choose a CSV sheet file up to 1 MB');
                    }
                    const rows = parseFacultyCsv(await file.text());
                    const res = await api<{ createdCount: number; skippedCount?: number; emailSentCount?: number; emailFailedCount?: number }>('/admin/users/bulk', 'POST', {
                      users: rows,
                      sendCredentials: Boolean(facultySendCreds && smtpStatus.data?.configured)
                    });
                    setFacultySheetPreview(null);
                    setFacultySheetError(null);
                    const skipped = res.skippedCount ?? 0;
                    const emailed = res.emailSentCount ?? 0;
                    const emailFailed = res.emailFailedCount ?? 0;
                    const emailPart = facultySendCreds && smtpStatus.data?.configured && res.createdCount > 0
                      ? ` · Credentials emailed: ${emailed}${emailFailed ? `, failed: ${emailFailed}` : ''}`
                      : '';
                    setFacultyBulkMsg(
                      `Created ${res.createdCount} staff account${res.createdCount === 1 ? '' : 's'}${skipped ? ` (skipped ${skipped} duplicate${skipped === 1 ? '' : 's'})` : ''}${emailPart}.`
                    );
                    await Promise.all([refreshUsers(), structure.refetch()]);
                    return;
                  }
                  const created = await api<{ emailSent?: boolean; emailError?: string }>('/admin/users', 'POST', {
                    name: String(form.get('name') ?? '').trim(),
                    email: String(form.get('email') ?? '').trim(),
                    employeeId: String(form.get('employeeId') ?? '').trim() || null,
                    mobile: String(form.get('mobile') ?? '').trim() || null,
                    role: String(form.get('role') ?? 'LECTURER'),
                    departmentId: String(form.get('departmentId') ?? '').trim() || null,
                    password: String(form.get('password') ?? ''),
                    sendCredentials: Boolean(facultySendCreds && smtpStatus.data?.configured)
                  });
                  if (facultySendCreds && smtpStatus.data?.configured) {
                    setFacultyBulkMsg(created.emailSent ? 'Account created and credentials emailed via SMTP.' : `Account created, but email failed: ${created.emailError || 'SMTP error'}`);
                  }
                  await Promise.all([refreshUsers(), nextEmpIdQ.refetch()]);
                }}
              >
                {facultyBulk ? (
                  <div className="stack">
                    <label>
                      Staff / Faculty CSV sheet (up to 500 accounts)
                      <input
                        name="csv"
                        type="file"
                        accept=".csv,text/csv"
                        required
                        onChange={async event => {
                          setFacultyBulkMsg('');
                          const file = event.target.files?.[0];
                          if (!file) {
                            setFacultySheetPreview(null);
                            setFacultySheetError(null);
                            return;
                          }
                          try {
                            if (file.size > 1024 * 1024) throw new Error('Choose a CSV sheet file up to 1 MB');
                            const parsed = parseFacultyCsv(await file.text());
                            setFacultySheetPreview({ fileName: file.name, rows: parsed });
                            setFacultySheetError(null);
                          } catch (err) {
                            setFacultySheetPreview(null);
                            setFacultySheetError(err instanceof Error ? err.message : 'Unable to read CSV sheet');
                          }
                        }}
                      />
                    </label>
                    <small className="muted">
                      Columns: <code>name</code>, <code>email</code>, <code>employeeId</code>, <code>role</code> (LECTURER, LAB_TECHNICIAN, HOD, VICE_PRINCIPAL, PRINCIPAL, ADMIN), <code>department</code>, <code>mobile</code>, <code>password</code>.
                    </small>
                    {facultySheetError && <ErrorMessage error={facultySheetError} />}
                    {facultySheetPreview && (
                      <div className="inset stack" style={{ gap: 6 }}>
                        <strong>
                          {facultySheetPreview.rows.length} staff member{facultySheetPreview.rows.length === 1 ? '' : 's'} ready from {facultySheetPreview.fileName}
                        </strong>
                        <small className="muted">
                          {[
                            `Roles: ${[...new Set(facultySheetPreview.rows.map(r => r.role || 'LECTURER'))].join(', ')}`,
                            facultySheetPreview.rows.some(r => r.department)
                              ? `Departments: ${[...new Set(facultySheetPreview.rows.map(r => r.department).filter(Boolean))].join(', ')}`
                              : null
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="form-row">
                      <Field name="name" title="Full name (letters only)" />
                      <Field name="email" title="Institutional email" type="email" />
                    </div>
                    <div className="form-row">
                      <label>Role
                        <select name="role" required value={facultyFormRole} onChange={e => setFacultyFormRole(e.target.value)}>
                          {creatableRoles.filter(r => r !== 'STUDENT').map(r => (
                            <option key={r} value={r}>{label(r)}</option>
                          ))}
                        </select>
                      </label>
                      <Field
                        name="employeeId"
                        title={`Employee ID (auto: ${nextEmpIdQ.data?.employeeId ?? 'by role'})`}
                        placeholder={nextEmpIdQ.data?.employeeId ? `Leave blank for ${nextEmpIdQ.data.employeeId}` : 'Auto-generated per role'}
                        required={false}
                      />
                    </div>
                    <div className="form-row">
                      <Field name="mobile" title="Mobile number (optional)" type="tel" placeholder="+919876543210" required={false} />
                      <label>Department
                        <select name="departmentId" required={!isTopExec} defaultValue="">
                          {isTopExec ? <option value="">Institution-wide (All departments)</option> : <option value="" disabled>Select department</option>}
                          {structure.data?.map(d => <option key={d.id} value={d.id}>{d.name} ({d.code})</option>)}
                        </select>
                      </label>
                    </div>
                    <Field name="password" title="Initial password (min 8 chars)" type="password" />
                  </>
                )}
                {smtpStatus.data?.configured && (
                  <label className="inline" style={{ gap: 8, marginTop: 8, fontWeight: 500, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={facultySendCreds}
                      onChange={e => setFacultySendCreds(e.target.checked)}
                    />
                    <span>Email login credentials via SMTP</span>
                  </label>
                )}
              </Form>
            </section>

            <section className="panel stack">
              <div className="panel-head" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3>Staff &amp; management directory ({filteredFaculty.length})</h3>
                  <small className="muted">Edit details, reset passwords, deactivate, or delete accounts</small>
                </div>
              </div>
              {editingUser && (
                <ManagedUserEditor
                  target={editingUser}
                  departments={structure.data ?? []}
                  availableRoles={creatableRoles}
                  isSelf={editingUser.id === userId}
                  onClose={() => setEditingUser(null)}
                  onSaved={async msg => {
                    if (msg) setCredShareMsg(msg);
                    await refreshUsers();
                  }}
                />
              )}
              {credShareMsg && (
                <small className={credShareMsg.ok ? 'success' : 'error'}>{credShareMsg.text}</small>
              )}
              <div className="toolbar" style={{ margin: 0, flexWrap: 'wrap' }}>
                <input
                  aria-label="Search faculty"
                  placeholder="Search name, email, or employee ID..."
                  value={facultyQuery}
                  onChange={e => setFacultyQuery(e.target.value)}
                />
                <select aria-label="Filter faculty role" value={facultyRole} onChange={e => setFacultyRole(e.target.value)}>
                  <option value="">All staff roles</option>
                  {ALL_USER_ROLES.filter(r => r !== 'STUDENT').map(r => (
                    <option key={r} value={r}>{label(r)}</option>
                  ))}
                </select>
                <select aria-label="Filter faculty department" value={facultyDept} onChange={e => setFacultyDept(e.target.value)}>
                  <option value="">All departments</option>
                  {structure.data?.map(d => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}
                </select>
              </div>
              <ErrorMessage error={users.error} />
              {users.isPending && <Loading />}
              {!users.isPending && !filteredFaculty.length && <Empty title="No matching staff accounts" />}
              {filteredFaculty.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Employee ID</th>
                        <th>Role</th>
                        <th>Department</th>
                        <th>Status</th>
                        <th>Controls</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredFaculty.map(u => {
                        const dept = structure.data?.find(d => d.id === u.departmentId);
                        return (
                          <tr key={u.id}>
                            <td>
                              <div className="inline" style={{ gap: 10 }}>
                                <span className="admin-user-avatar">{adminInitials(u.name)}</span>
                                <div>
                                  <strong>{u.name}</strong>
                                  <small style={{ display: 'block' }}>{u.email}</small>
                                </div>
                              </div>
                            </td>
                            <td>{u.employeeId ? <span className="pin-badge">{u.employeeId}</span> : '—'}</td>
                            <td>
                              <div className="inline" style={{ flexWrap: 'wrap', gap: 4 }}>
                                {u.roles.map(r => <span key={r} className="pill">{label(r)}</span>)}
                              </div>
                            </td>
                            <td>{dept ? `${dept.code} · ${dept.name}` : 'Institution'}</td>
                            <td>
                              <span className={u.active ? 'status-pill status-published' : 'status-pill status-deleted'}>
                                {u.active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td>
                              <div className="inline" style={{ flexWrap: 'wrap', gap: 6 }}>
                                <button type="button" className="ghost" onClick={() => setEditingUser(u)}>
                                  <Edit3 size={14} /> Edit
                                </button>
                                {u.id !== userId && (
                                  <Action
                                    className="ghost"
                                    run={async () => {
                                      if (!window.confirm(`Permanently delete ${u.name} (${u.email})? Existing courses/notices will transfer to you.`)) return;
                                      await api('/admin/users/' + u.id, 'DELETE');
                                      if (editingUser?.id === u.id) setEditingUser(null);
                                      await refreshUsers();
                                    }}
                                  >
                                    <Trash2 size={14} /> Delete
                                  </Action>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {activeKey === 'accounts' && (
          <div className="stack">
            <section className="panel stack">
              <div className="profile-card-head">
                <span className="profile-card-icon"><UserPlus size={18} /></span>
                <div>
                  <h3>Create user account</h3>
                  <small className="muted">Create any institutional user (student, faculty, lab technician, HOD, principal, vice principal, or admin).</small>
                </div>
              </div>
              <Form
                text="Create user"
                submit={async form => {
                  const created = await api<{ emailSent?: boolean; emailError?: string }>('/admin/users', 'POST', {
                    name: String(form.get('name') ?? '').trim(),
                    email: String(form.get('email') ?? '').trim(),
                    role: newUserRole,
                    pin: String(form.get('pin') ?? '').trim() || null,
                    employeeId: String(form.get('employeeId') ?? '').trim() || null,
                    mobile: String(form.get('mobile') ?? '').trim() || null,
                    departmentId: String(form.get('departmentId') ?? '').trim() || null,
                    sectionId: String(form.get('sectionId') ?? '').trim() || null,
                    password: String(form.get('password') ?? ''),
                    sendCredentials: Boolean(accountSendCreds && smtpStatus.data?.configured)
                  });
                  if (accountSendCreds && smtpStatus.data?.configured) {
                    setCredShareMsg(
                      created.emailSent
                        ? { ok: true, text: 'User created and login credentials emailed via SMTP.' }
                        : { ok: false, text: `User created, but email failed: ${created.emailError || 'SMTP error'}` }
                    );
                  }
                  await refreshUsers();
                }}
              >
                <div className="academic-create-grid">
                  <Field name="name" title="Full name (letters only)" />
                  <Field name="email" title="Institutional email" type="email" />
                  <label>Role
                    <select name="role" value={newUserRole} onChange={e => setNewUserRole(e.target.value)} required>
                      {creatableRoles.map(r => (
                        <option key={r} value={r}>{label(r)}</option>
                      ))}
                    </select>
                  </label>
                  <Field name="password" title="Initial password (min 8 chars)" type="password" />
                </div>
                <div className="academic-create-grid">
                  {newUserRole === 'STUDENT' ? (
                    <Field name="pin" title="Student PIN (24295-AI-001)" placeholder="24295-AI-001" required={false} />
                  ) : (
                    <Field
                      name="employeeId"
                      title={`Employee ID (auto: ${nextEmpIdQ.data?.employeeId ?? 'by role'})`}
                      placeholder={nextEmpIdQ.data?.employeeId ? `Auto: ${nextEmpIdQ.data.employeeId}` : 'Auto-generated per role'}
                      required={false}
                    />
                  )}
                  <Field name="mobile" title="Mobile (optional)" required={false} />
                  <label>Department
                    <select name="departmentId" value={newUserDept} onChange={e => setNewUserDept(e.target.value)}>
                      <option value="">Institution-wide / Unassigned</option>
                      {structure.data?.map(d => <option key={d.id} value={d.id}>{d.name} ({d.code})</option>)}
                    </select>
                  </label>
                  <label>Section (for students)
                    <select key={newUserDept} name="sectionId" defaultValue="">
                      <option value="">No section</option>
                      {newUserSections.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  </label>
                </div>
                {smtpStatus.data?.configured && (
                  <label className="inline" style={{ gap: 8, marginTop: 8, fontWeight: 500, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={accountSendCreds}
                      onChange={e => setAccountSendCreds(e.target.checked)}
                    />
                    <span>Email login credentials via SMTP</span>
                  </label>
                )}
                {credShareMsg && (
                  <small className={credShareMsg.ok ? 'success' : 'error'}>{credShareMsg.text}</small>
                )}
              </Form>
            </section>

            <section className="panel stack">
              <div className="panel-head" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3>Institutional accounts ({filteredAccounts.length})</h3>
                  <small className="muted">Edit profiles, change roles, reset passwords, deactivate, or permanently delete users.</small>
                </div>
              </div>
              {editingUser && (
                <ManagedUserEditor
                  target={editingUser}
                  departments={structure.data ?? []}
                  availableRoles={creatableRoles}
                  isSelf={editingUser.id === userId}
                  onClose={() => setEditingUser(null)}
                  onSaved={async msg => {
                    if (msg) setCredShareMsg(msg);
                    await refreshUsers();
                  }}
                />
              )}
              {credShareMsg && (
                <small className={credShareMsg.ok ? 'success' : 'error'}>{credShareMsg.text}</small>
              )}
              <div className="toolbar" style={{ margin: 0, flexWrap: 'wrap' }}>
                <input
                  aria-label="Search accounts"
                  placeholder="Search name, email, PIN, or employee ID..."
                  value={accountQuery}
                  onChange={e => setAccountQuery(e.target.value)}
                />
                <select aria-label="Filter account role" value={accountRole} onChange={e => setAccountRole(e.target.value)}>
                  <option value="">All roles</option>
                  {ALL_USER_ROLES.map(r => (
                    <option key={r} value={r}>{label(r)}</option>
                  ))}
                </select>
                <select aria-label="Filter account status" value={accountStatus} onChange={e => setAccountStatus(e.target.value)}>
                  <option value="">All statuses</option>
                  <option value="active">Active only</option>
                  <option value="inactive">Inactive only</option>
                </select>
              </div>
              <ErrorMessage error={users.error} />
              {users.isPending && <Loading />}
              {!users.isPending && !filteredAccounts.length && <Empty title="No matching accounts" />}
              {filteredAccounts.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>ID / PIN</th>
                        <th>Department / Section</th>
                        <th>Roles</th>
                        <th>Status</th>
                        <th>Controls</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAccounts.map(user => {
                        const dept = structure.data?.find(d => d.id === user.departmentId);
                        const identityCode = user.pin || user.employeeId;
                        return (
                          <tr key={user.id}>
                            <td>
                              <div className="inline" style={{ gap: 10 }}>
                                <span className="admin-user-avatar">{adminInitials(user.name)}</span>
                                <div>
                                  <strong>{user.name}</strong>
                                  <small style={{ display: 'block' }}>{user.email}</small>
                                </div>
                              </div>
                            </td>
                            <td>{identityCode ? <span className="pin-badge">{identityCode}</span> : '—'}</td>
                            <td>
                              {dept ? dept.code : 'Institution'}
                              {user.sectionName ? <small style={{ display: 'block' }}>{user.sectionName}</small> : null}
                            </td>
                            <td>
                              <div className="inline" style={{ flexWrap: 'wrap', gap: 4 }}>
                                {user.roles.map(r => <span key={r} className="pill">{label(r)}</span>)}
                              </div>
                            </td>
                            <td>
                              <span className={user.active ? 'status-pill status-published' : 'status-pill status-deleted'}>
                                {user.active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td>
                              <div className="inline" style={{ flexWrap: 'wrap', gap: 6 }}>
                                <button type="button" className="ghost" onClick={() => setEditingUser(user)}>
                                  <Edit3 size={14} /> Edit
                                </button>
                                {smtpStatus.data?.configured && (
                                  <Action
                                    className="ghost"
                                    run={async () => {
                                      if (!window.confirm(`Reset password and email new login credentials to ${user.email}?`)) return;
                                      const res = await api<{ sent: boolean; to: string }>(`/admin/users/${user.id}/send-credentials`, 'POST', {});
                                      setCredShareMsg({ ok: res.sent, text: `Credentials emailed to ${res.to}.` });
                                    }}
                                  >
                                    <Mail size={14} /> Email creds
                                  </Action>
                                )}
                                {user.id !== userId ? (
                                  <>
                                    <Action
                                      className="secondary"
                                      run={async () => {
                                        if (!user.active || window.confirm('Deactivate this account and revoke its sessions?')) {
                                          await api('/admin/users/' + user.id, 'PATCH', { active: !user.active });
                                          await refreshUsers();
                                        }
                                      }}
                                    >
                                      {user.active ? 'Deactivate' : 'Activate'}
                                    </Action>
                                    <Action
                                      className="ghost"
                                      run={async () => {
                                        if (!window.confirm(`Permanently delete user "${user.name}" (${user.email})?`)) return;
                                        await api('/admin/users/' + user.id, 'DELETE');
                                        if (editingUser?.id === user.id) setEditingUser(null);
                                        await refreshUsers();
                                      }}
                                    >
                                      <Trash2 size={14} /> Delete
                                    </Action>
                                  </>
                                ) : (
                                  <span className="pill"><ShieldCheck size={13} /> Current session</span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {activeKey === 'contact' && (
          <div className="stack">
            {isTopExec && (
              <section className="panel stack">
                <div className="panel-head" style={{ flexWrap: 'wrap', gap: 12 }}>
                  <div className="profile-card-head" style={{ marginBottom: 0 }}>
                    <span className="profile-card-icon"><Mail size={18} /></span>
                    <div>
                      <h3>SMTP Mail Server (Credential Sharing)</h3>
                      <small className="muted">Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` in your environment to email account credentials.</small>
                    </div>
                  </div>
                  <span className={`pill ${smtpStatus.data?.configured ? 'done' : 'pending'}`}>
                    {smtpStatus.data?.configured ? 'Connected' : 'Not configured'}
                  </span>
                </div>
                {smtpStatus.data?.configured ? (
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="inline" style={{ flexWrap: 'wrap', gap: 16 }}>
                      <small className="muted"><strong>Host:</strong> {smtpStatus.data.host}:{smtpStatus.data.port} ({smtpStatus.data.secure ? 'SSL/TLS' : 'STARTTLS'})</small>
                      <small className="muted"><strong>From:</strong> {smtpStatus.data.from}</small>
                      <small className="muted"><strong>User:</strong> {smtpStatus.data.user}</small>
                    </div>
                    <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <input
                        type="email"
                        placeholder="Recipient email for test (defaults to your email)"
                        value={smtpTestTo}
                        onChange={e => setSmtpTestTo(e.target.value)}
                        style={{ minWidth: 260, flex: '1 1 260px' }}
                      />
                      <button
                        type="button"
                        className="primary"
                        disabled={smtpTestBusy}
                        onClick={async () => {
                          setSmtpTestBusy(true);
                          setSmtpTestMsg(null);
                          try {
                            const res = await api<{ ok: boolean; sent: boolean; to?: string; error?: string }>('/admin/smtp/test', 'POST', { to: smtpTestTo.trim() });
                            setSmtpTestMsg(
                              res.ok && res.sent
                                ? { ok: true, text: `Test email sent successfully to ${res.to}.` }
                                : { ok: false, text: res.error || 'SMTP test failed' }
                            );
                          } catch (err) {
                            setSmtpTestMsg({ ok: false, text: err instanceof Error ? err.message : 'SMTP test failed' });
                          } finally {
                            setSmtpTestBusy(false);
                          }
                        }}
                      >
                        {smtpTestBusy ? 'Testing…' : 'Send Test Email'}
                      </button>
                    </div>
                    {smtpTestMsg && (
                      <small className={smtpTestMsg.ok ? 'success' : 'error'}>{smtpTestMsg.text}</small>
                    )}
                  </div>
                ) : (
                  <small className="muted">
                    Add <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, <code>SMTP_PASS</code>, and <code>SMTP_FROM</code> to <code>.env</code> (and your production server environment variables), then restart the server.
                  </small>
                )}
              </section>
            )}
            <section className="panel stack">
            <div className="panel-head" style={{ flexWrap: 'wrap', gap: 12 }}>
              <div className="profile-card-head" style={{ marginBottom: 0 }}>
                <span className="profile-card-icon"><Mail size={18} /></span>
                <div>
                  <h3>Received Contact Mails ({filteredContactMessages.length})</h3>
                  <small className="muted">Support &amp; inquiry mails submitted from the Contact page.</small>
                </div>
              </div>
              <button type="button" className="secondary" onClick={() => void contactMessagesQ.refetch()}>
                Refresh Inbox
              </button>
            </div>

            <div className="toolbar" style={{ flexWrap: 'wrap' }}>
              <input
                type="search"
                value={contactQuery}
                onChange={e => setContactQuery(e.target.value)}
                placeholder="Search subject, sender, PIN, or message…"
              />
              <select value={contactStatusFilter} onChange={e => setContactStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="OPEN">Open</option>
                <option value="REVIEWED">Reviewed</option>
                <option value="RESOLVED">Resolved</option>
              </select>
            </div>

            <ErrorMessage error={contactMessagesQ.error} />
            {contactMessagesQ.isPending ? <Loading /> : filteredContactMessages.length ? (
              <div className="stack">
                {filteredContactMessages.map(m => {
                  const replyValue = contactReplyDrafts[m.id] ?? m.adminReply ?? '';
                  const mobileContact = m.callbackMobile || m.senderMobile;
                  const updateStatus = async (nextStatus: 'OPEN' | 'REVIEWED' | 'RESOLVED') => {
                    setContactBusyId(m.id);
                    try {
                      await api(`/admin/contact-messages/${m.id}`, 'PATCH', {
                        status: nextStatus,
                        adminReply: replyValue.trim() ? replyValue.trim() : null
                      });
                      await contactMessagesQ.refetch();
                    } finally {
                      setContactBusyId(null);
                    }
                  };
                  return (
                    <article key={m.id} className="inset stack" style={{ gap: 10 }}>
                      <div className="panel-head" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 8 }}>
                        <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
                          <strong>{m.subject}</strong>
                          <span className="pill">{m.category}</span>
                          <span className={m.status === 'RESOLVED' ? 'status-pill status-published' : m.status === 'REVIEWED' ? 'status-pill status-approved' : 'status-pill status-pending_review'}>
                            {label(m.status)}
                          </span>
                        </div>
                        <small className="muted">{new Date(m.createdAt).toLocaleString()}</small>
                      </div>

                      <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{m.message}</p>

                      <div className="inline" style={{ flexWrap: 'wrap', gap: 12 }}>
                        <small className="muted">
                          From <strong>{m.senderName}</strong> ({label(m.senderRole)}
                          {m.senderPin ? ` · PIN ${m.senderPin}` : m.senderEmployeeId ? ` · ID ${m.senderEmployeeId}` : ''}
                          {m.departmentName ? ` · ${m.departmentName}` : ''})
                        </small>
                        <a className="text-link" href={`mailto:${m.senderEmail}?subject=${encodeURIComponent(`Re: ${m.subject}`)}`}>
                          <Mail size={14} /> {m.senderEmail}
                        </a>
                        {mobileContact && (
                          <a className="text-link" href={`tel:${mobileContact}`}>
                            <Phone size={14} /> {mobileContact}
                          </a>
                        )}
                      </div>

                      <div className="form-row" style={{ alignItems: 'end' }}>
                        <label style={{ flex: 1 }}>
                          Admin response / note (sent to user notifications)
                          <input
                            type="text"
                            placeholder="Write a brief reply or resolution note…"
                            value={replyValue}
                            onChange={e => setContactReplyDrafts(prev => ({ ...prev, [m.id]: e.target.value }))}
                          />
                        </label>
                        <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
                          {m.status !== 'REVIEWED' && (
                            <button type="button" className="secondary" disabled={contactBusyId === m.id} onClick={() => void updateStatus('REVIEWED')}>
                              Mark Reviewed
                            </button>
                          )}
                          {m.status !== 'RESOLVED' ? (
                            <button type="button" className="primary" disabled={contactBusyId === m.id} onClick={() => void updateStatus('RESOLVED')}>
                              Mark Resolved
                            </button>
                          ) : (
                            <button type="button" className="secondary" disabled={contactBusyId === m.id} onClick={() => void updateStatus('OPEN')}>
                              Reopen
                            </button>
                          )}
                        </div>
                      </div>

                      {m.reviewedByName && m.reviewedAt && (
                        <small className="muted">Last updated by {m.reviewedByName} on {new Date(m.reviewedAt).toLocaleString()}</small>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <Empty title="No contact mails received yet" />
            )}
          </section>
          </div>
        )}

        {activeKey === 'storage' && (
          <div className="stack">
            {isTopExec && (
              <section className="panel stack">
                <div className="panel-head" style={{ flexWrap: 'wrap', gap: 12 }}>
                  <div className="profile-card-head" style={{ marginBottom: 0 }}>
                    <span className="profile-card-icon"><Activity size={18} /></span>
                    <div>
                      <h3>System Performance</h3>
                      <small className="muted">Live measured backend, database, and streaming metrics (Oracle VPS + Neon + Google Drive).</small>
                    </div>
                  </div>
                  <button type="button" className="secondary" onClick={() => void perfQ.refetch()}>
                    Refresh metrics
                  </button>
                </div>
                {perfQ.data ? (
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <span className={`pill ${perfQ.data.status === 'ok' ? 'done' : 'pending'}`}>
                        API: {perfQ.data.status.toUpperCase()}
                      </span>
                      <span className={`pill ${perfQ.data.warnings.highMemory ? 'pending' : 'done'}`}>
                        System RAM: {perfQ.data.memory.systemUsedPercent}% ({formatPerfBytes(perfQ.data.memory.systemTotalBytes - perfQ.data.memory.systemFreeBytes)} / {formatPerfBytes(perfQ.data.memory.systemTotalBytes)})
                      </span>
                      <span className="pill">
                        Node RSS: {formatPerfBytes(perfQ.data.memory.processRssBytes)} (Heap {formatPerfBytes(perfQ.data.memory.heapUsedBytes)})
                      </span>
                      <span className="pill">
                        Streams: {perfQ.data.streaming.activePlaybackSessions} active / {perfQ.data.streaming.maxConcurrentStreams} max (peak {perfQ.data.streaming.peakPlaybackSessions})
                      </span>
                      <span className={`pill ${perfQ.data.warnings.highDbLatency ? 'pending' : 'done'}`}>
                        DB Latency: {perfQ.data.database.latencyMs} ms ({perfQ.data.database.activeSessions} sessions)
                      </span>
                      <span className="pill">
                        CPU Load: {perfQ.data.loadAvg.join(' / ')} ({perfQ.data.cpuCount} cores)
                      </span>
                      <span className="pill">
                        Streamed: {formatPerfBytes(perfQ.data.streaming.totalStreamedBytes)} ({perfQ.data.streaming.totalStreamRequests} reqs)
                      </span>
                      {perfQ.data.streaming.avgStreamStartupMs !== null && (
                        <span className="pill">Avg Startup: {perfQ.data.streaming.avgStreamStartupMs} ms</span>
                      )}
                      <span className={`pill ${perfQ.data.warnings.driveErrors ? 'pending' : 'done'}`}>
                        Drive/Stream Errors: {perfQ.data.streaming.googleApiErrors} / {perfQ.data.streaming.failedStreamRequests}
                      </span>
                      <span className="pill">
                        Uptime: {Math.floor(perfQ.data.uptimeSeconds / 60)}m · {perfQ.data.nodeVersion}
                      </span>
                    </div>
                    <small className="muted">
                      Metadata cache entries: {perfQ.data.streaming.metadataCacheSize} · Sampled: {new Date(perfQ.data.sampledAt).toLocaleString()}
                    </small>
                  </div>
                ) : perfQ.isPending ? (
                  <Loading />
                ) : (
                  <ErrorMessage error={perfQ.error} />
                )}
              </section>
            )}
            <GoogleDriveStorageDashboard />
            <section className="panel stack">
            <div className="panel-head" style={{ flexWrap: 'wrap', gap: 12 }}>
              <div className="profile-card-head" style={{ marginBottom: 0 }}>
                <span className="profile-card-icon"><HardDrive size={18} /></span>
                <div>
                  <h3>Media capacity &amp; quota</h3>
                  <small className="muted">Track reserved and ready storage bytes across Backblaze B2 and local media.</small>
                </div>
              </div>
              <Action
                className="secondary"
                run={async () => {
                  await api('/storage/cleanup', 'POST');
                  await client.invalidateQueries({ queryKey: ['storage'] });
                }}
              >
                <Trash2 size={15} /> Clean up expired uploads
              </Action>
            </div>
            <ErrorMessage error={storage.error} />
            {storage.isPending && <Loading />}
            {storage.data && (
              <>
                <div className="inset stack" style={{ gap: 8 }}>
                  <div className="panel-head" style={{ marginBottom: 0 }}>
                    <strong>{formatBytes(usedBytes)} used of {formatBytes(maxBytes)}</strong>
                    <span className="pill">{storagePct}% allocated</span>
                  </div>
                  <div className="meter" aria-label={`Storage used ${storagePct}%`}>
                    <div style={{ width: `${storagePct}%` }} />
                  </div>
                  <small className="muted">
                    Exact usage: {usedBytes.toLocaleString()} / {maxBytes.toLocaleString()} bytes
                  </small>
                </div>

                <div className="stats monitor-stats">
                  {storage.data.states.length ? (
                    storage.data.states.map(row => (
                      <article className="stat" key={row.state}>
                        <span>{row.state === 'READY' ? <CheckCircle2 size={18} /> : <Search size={18} />}</span>
                        <strong>{formatBytes(row.bytes)}</strong>
                        <small>{label(row.state)} ({row.bytes.toLocaleString()} bytes)</small>
                      </article>
                    ))
                  ) : (
                    <Empty title="No media objects stored yet" />
                  )}
                </div>
              </>
            )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

export function Rankings() {
  const query = useQuery({ queryKey: ['rankings'], queryFn: () => api<{
    rankingOptIn: boolean; name?: string; section: { name: string; semester: string; branch: { name: string } } | null;
    rankings: { name: string; points: number; rank: number }[];
  }>('/rankings') });
  const section = query.data?.section;
  return <><PageTitle title="Section achievement leaderboard" description={section ? [section.branch.name, section.semester, section.name].join(' / ') : undefined}/>
    <section className="panel stack"><ErrorMessage error={query.error}/>{query.isPending && <Loading/>}
      {query.isSuccess && !section && <p>Your section has not been assigned.</p>}
      {section && <><p>Each verified notebook, practical, or course certificate earns achievement points. Leaderboard participation is optional and uses your official institutional student name{query.data?.name ? ` (${query.data.name})` : ''}.</p>
        <div className="row wrap">
          <Action run={async () => { await api('/rankings/preference', 'POST', { enabled: !query.data?.rankingOptIn }); await query.refetch(); }}>{query.data?.rankingOptIn ? 'Leave leaderboard' : 'Join leaderboard'}</Action>
        </div>
        {query.data?.rankings.length ? <div className="table-wrap"><table><thead><tr><th>Rank</th><th>Participant</th><th>Points</th></tr></thead><tbody>{query.data.rankings.map((entry, i) => <tr key={i}><td>#{entry.rank}</td><td>{entry.name}</td><td>{entry.points}</td></tr>)}</tbody></table></div> : <p>No opted-in achievement entries yet.</p>}
      </>}
    </section></>;
}
