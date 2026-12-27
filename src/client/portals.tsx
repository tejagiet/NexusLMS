import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, BarChart3, BookOpen, CheckCircle2, ClipboardCheck, Download, GraduationCap, Medal, Scale, ShieldCheck, Trophy, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAcademicContext } from './academic-context';
import type { HierarchyTree } from './academics';
import { api, downloadFile, label } from './api';
import { Action, Area, Empty, ErrorMessage, Field, Form, Loading, PageTitle } from './ui';

type AcademicProfile = {
  personal: { id: string; name: string; email: string; mobile: string; pin: string | null; alias: string | null; active: boolean };
  institutional: {
    department: { id: string; code: string; name: string } | null;
    branch: { id: string; name: string } | null;
    academicYear: { id: string; label: string } | null;
    semester: string | null;
    section: { id: string; name: string } | null;
    classTeacher: { id: string; name: string; employeeId: string | null } | null;
    subjectFaculty: { id: string; responsibility: string; faculty: { id: string; name: string; employeeId: string | null }; subject: { id: string; code: string; name: string } }[];
    subjects: { id: string; code: string; name: string; subjectType: string }[];
  };
  courses: { id: string; title: string; subjectCode: string; category: string; status: string; totalLessons: number; completedLessons: number; completed: boolean; videoPct: number }[];
  physicalSubmissions: { id: string; academicDate: string; submissionStatus: string; remarks: string | null; correctionsRequired: string | null; isDraft: boolean; subject: { code: string; name: string } | null; course: { title: string } | null; faculty: { name: string } | null; requirement: { unit: string; topic: string } | null }[];
  assignments: { id: string; score?: number | null; marks?: number | null; maxMarks?: number; feedback: string | null; submittedAt: string; assignment: { id: string; title: string; maxMarks: number; course: { title: string } } }[];
  practicals: { id: string; title?: string; topic?: string; date: string; status?: string; verifiedAt?: string | null; marks: number | null; maxMarks: number; notebookReceived?: boolean; observation?: string; subject: { code: string; name: string } | null; course: { title: string } }[];
  evaluationRecords: { id: string; obtainedMarks: number | null; maxMarks: number; weightedMarks?: number | null; isDraft: boolean; publishedAt: string | null; category: { code: string; name: string }; subject: { code: string; name: string } | null; evaluationPeriod: { name: string } | null }[];
  academicResults: { id: string; totalObtainedMarks: number; totalMaxMarks: number; percentage: number; resultStatus: string; evaluationPeriod: { id: string; name: string } | null; section: { name: string; semester?: string } }[];
  rankings: { id: string; scopeType: string; rank: number | null; totalCandidates?: number; percentage: number | null; obtainedMarks?: number | null; maxMarks?: number | null; resultStatus: string; evaluationPeriod: { name: string } | null }[];
  certificates: { id: string; certificateNumber: string; issuedAt: string; status: string; course: { title: string; subjectCode: string } }[];
  sectionHistory: { id: string; startDate: string; endDate: string | null; active: boolean; section: { name: string; semester: string } | null; academicYear: { label: string } | null }[];
  assignmentTimeline: { id: string; action: string; details: string | null; createdAt: string }[];
};

export function StudentAcademicProfilePage() {
  const { id } = useParams();
  const profile = useQuery({
    queryKey: ['student-academic-profile', id],
    queryFn: () => api<AcademicProfile>(`/students/${id}/academic-profile`),
    enabled: Boolean(id)
  });

  if (profile.isLoading) return <Loading />;
  if (profile.error) return <ErrorMessage error={profile.error} />;
  if (!profile.data) return <Empty title="Student profile unavailable" />;

  const d = profile.data;
  return (
    <>
      <PageTitle
        tag="Student Academic Profile"
        title={`${d.personal.pin || 'NO-PIN'} — ${d.personal.name}`}
        description={`${d.institutional.department?.name || 'GIET'} · ${d.institutional.branch?.name || 'Unassigned Branch'} · ${d.institutional.section?.name || 'Unassigned Section'} (${d.institutional.semester || '—'})`}
      />
      <div className="split">
        <section className="panel">
          <h3>Personal & Institutional Details</h3>
          <dl className="kv">
            <div><dt>PIN Number</dt><dd><strong>{d.personal.pin || '—'}</strong></dd></div>
            <div><dt>Email</dt><dd>{d.personal.email}</dd></div>
            <div><dt>Mobile</dt><dd>{d.personal.mobile || '—'}</dd></div>
            <div><dt>Department / Branch</dt><dd>{d.institutional.department?.code} — {d.institutional.branch?.name || '—'}</dd></div>
            <div><dt>Academic Year / Sem</dt><dd>{d.institutional.academicYear?.label || '—'} / {d.institutional.semester || '—'}</dd></div>
            <div><dt>Section</dt><dd>{d.institutional.section ? <Link to={`/sections/${d.institutional.section.id}/overview`}>{d.institutional.section.name}</Link> : 'Unassigned'}</dd></div>
            <div><dt>Class Teacher</dt><dd>{d.institutional.classTeacher ? `${d.institutional.classTeacher.name} (${d.institutional.classTeacher.employeeId || 'ID'})` : 'Not assigned'}</dd></div>
          </dl>
        </section>

        <section className="panel">
          <h3>Rankings & Results Summary</h3>
          {d.academicResults.length ? (
            <table className="table">
              <thead><tr><th>Period</th><th>Section</th><th>Marks</th><th>%</th><th>Status</th></tr></thead>
              <tbody>
                {d.academicResults.map(r => (
                  <tr key={r.id}>
                    <td>{r.evaluationPeriod?.name ?? '—'}</td>
                    <td>{r.section?.name ?? '—'}</td>
                    <td>{r.totalObtainedMarks} / {r.totalMaxMarks}</td>
                    <td>{r.percentage}%</td>
                    <td><span className="pill">{label(r.resultStatus)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No academic results calculated yet" />}
          {d.rankings.length > 0 && (
            <div style={{ marginTop: '1rem' }}>
              <h4>Cohort Rank Snapshots</h4>
              <div className="chip-row">
                {d.rankings.map(rk => (
                  <span key={rk.id} className="pill">
                    {label(rk.scopeType)}: {rk.rank ? `#${rk.rank}${rk.totalCandidates ? ` / ${rk.totalCandidates}` : ''}` : 'Pending'} ({rk.evaluationPeriod?.name ?? '—'})
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="panel">
        <h3>Assigned Subjects & Faculty ({d.institutional.subjects.length})</h3>
        {d.institutional.subjectFaculty.length ? (
          <table className="table">
            <thead><tr><th>Subject</th><th>Responsibility</th><th>Faculty</th><th>Employee ID</th></tr></thead>
            <tbody>
              {d.institutional.subjectFaculty.map(sf => (
                <tr key={sf.id}>
                  <td>{sf.subject.code} — {sf.subject.name}</td>
                  <td>{label(sf.responsibility)}</td>
                  <td>{sf.faculty.name}</td>
                  <td>{sf.faculty.employeeId || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No subject faculty mapped to section yet" />}
      </section>

      <div className="split">
        <section className="panel">
          <h3>Enrolled Courses & Video Progress ({d.courses.length})</h3>
          {d.courses.length ? (
            <table className="table">
              <thead><tr><th>Course</th><th>Lessons</th><th>Video %</th><th>Status</th></tr></thead>
              <tbody>
                {d.courses.map(c => (
                  <tr key={c.id}>
                    <td><Link to={`/courses/${c.id}`}>{c.subjectCode} — {c.title}</Link></td>
                    <td>{c.completedLessons} / {c.totalLessons}</td>
                    <td>{c.videoPct}%</td>
                    <td>{c.completed ? 'Completed' : 'In progress'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No enrolled courses" />}
        </section>

        <section className="panel">
          <h3>Physical Notebook Verification ({d.physicalSubmissions.length})</h3>
          {d.physicalSubmissions.length ? (
            <table className="table">
              <thead><tr><th>Date</th><th>Subject</th><th>Verification Status</th><th>Remarks / Rewrite Notes</th></tr></thead>
              <tbody>
                {d.physicalSubmissions.map(p => (
                  <tr key={p.id}>
                    <td>{p.academicDate}</td>
                    <td>{p.subject?.code || p.course?.title || '—'}</td>
                    <td><span className="pill">{label(p.submissionStatus)}</span></td>
                    <td>{p.correctionsRequired ? `Rewrite: ${p.correctionsRequired}` : p.remarks || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No physical notebook submissions recorded" />}
        </section>
      </div>

      <div className="split">
        <section className="panel">
          <h3>Assignments & Practicals</h3>
          <table className="table">
            <thead><tr><th>Type</th><th>Title</th><th>Status / Submitted</th><th>Marks</th></tr></thead>
            <tbody>
              {d.assignments.map(a => {
                const earned = a.marks ?? a.score ?? null;
                return (
                  <tr key={a.id}>
                    <td>Assignment</td>
                    <td>{a.assignment.course.title}: {a.assignment.title}</td>
                    <td>{new Date(a.submittedAt).toLocaleDateString()}</td>
                    <td>{earned !== null ? `${earned}/${a.assignment.maxMarks}` : 'Pending'}</td>
                  </tr>
                );
              })}
              {d.practicals.map(pr => (
                <tr key={pr.id}>
                  <td>Practical</td>
                  <td>{pr.subject?.code || pr.course.title}: {pr.title ?? pr.topic ?? 'Practical'}</td>
                  <td>{pr.status ? label(pr.status) : (pr.verifiedAt ? 'Verified' : 'Recorded')} · Notebook {pr.notebookReceived ? 'Received' : 'Pending'}</td>
                  <td>{pr.marks !== null ? `${pr.marks}/${pr.maxMarks}` : 'Pending'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="panel">
          <h3>Certificates & Placement History</h3>
          {d.certificates.length > 0 && (
            <ul className="list" style={{ marginBottom: '1rem' }}>
              {d.certificates.map(cert => (
                <li key={cert.id}>
                  <Award size={16} /> <strong>{cert.certificateNumber}</strong> — {cert.course.subjectCode} {cert.course.title} ({new Date(cert.issuedAt).toLocaleDateString()})
                </li>
              ))}
            </ul>
          )}
          {d.sectionHistory.length ? (
            <table className="table">
              <thead><tr><th>Academic Year</th><th>Section</th><th>Semester</th><th>Status</th></tr></thead>
              <tbody>
                {d.sectionHistory.map(sh => (
                  <tr key={sh.id}>
                    <td>{sh.academicYear?.label ?? '—'}</td>
                    <td>{sh.section?.name ?? '—'}</td>
                    <td>{sh.section?.semester ?? '—'}</td>
                    <td>{sh.active ? 'Active' : 'Archived'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No section placement history" />}
        </section>
      </div>
    </>
  );
}

type FacultyAssignmentsPayload = {
  classTeacher: { id: string; assignedAt: string; section: { id: string; name: string; semester: string; branch: { name: string; department: { code: string; name: string } } } }[];
  subjectAllocations: { id: string; responsibility: string; section: { id: string; name: string; semester: string; branch: { name: string; department: { code: string; name: string } } }; subject: { id: string; code: string; name: string } }[];
  labAllocations: { id: string; section: { id: string; name: string; semester: string; branch: { name: string; department: { code: string; name: string } } }; subject: { id: string; code: string; name: string } | null }[];
};

export function FacultyWorkspacePage({ mode, role }: { mode: 'classes' | 'subjects'; role: string }) {
  const ctx = useAcademicContext();
  const navigate = useNavigate();
  const assignments = useQuery({
    queryKey: ['faculty-my-assignments'],
    queryFn: () => api<FacultyAssignmentsPayload>('/faculty/my-assignments')
  });

  if (assignments.isLoading) return <Loading />;
  if (assignments.error) return <ErrorMessage error={assignments.error} />;
  const data = assignments.data!;

  function openSection(sectionId: string, tab: string, subjectId?: string) {
    ctx.setField('sectionId', sectionId);
    if (subjectId) ctx.setField('subjectId', subjectId);
    navigate(`/sections/${sectionId}/${tab}`);
  }

  return (
    <>
      <PageTitle
        tag={role === 'LAB_TECHNICIAN' ? 'Laboratory Technician Portal' : 'Faculty Academic Portal'}
        title={mode === 'classes' ? 'My Assigned Classes & Class Teacher Desk' : 'My Assigned Subjects'}
        description={
          role === 'LAB_TECHNICIAN'
            ? 'Laboratory sections mapped to your workstation. Note: Practical marks remain restricted to subject faculty.'
            : 'Sections and subjects actively allocated to you under GIET Polytechnic College.'
        }
      />

      {data.classTeacher.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3><Users size={18} /> Class Teacher Responsibilities</h3>
            <span className="pill">Active Class Teacher</span>
          </div>
          <p className="muted">You have Class Teacher oversight for these sections (register students, monitor all subjects, generate reports). You may only modify marks for subjects directly mapped to you.</p>
          <div className="cards">
            {data.classTeacher.map(ct => (
              <article key={ct.id} className="card">
                <span className="eyebrow">{ct.section.branch.department.code} · {ct.section.branch.name}</span>
                <h4>{ct.section.name} — {ct.section.semester}</h4>
                <div className="row wrap" style={{ marginTop: '.75rem' }}>
                  <button className="primary" onClick={() => openSection(ct.section.id, 'students')}>Students Register</button>
                  <button className="ghost" onClick={() => openSection(ct.section.id, 'class-teacher')}>Class Teacher Desk</button>
                  <button className="ghost" onClick={() => openSection(ct.section.id, 'reports')}>Reports</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {data.subjectAllocations.length > 0 && (
        <section className="panel">
          <h3><BookOpen size={18} /> Subject Faculty Allocations ({data.subjectAllocations.length})</h3>
          <table className="table">
            <thead><tr><th>Department / Branch</th><th>Section</th><th>Subject</th><th>Responsibility</th><th>Actions</th></tr></thead>
            <tbody>
              {data.subjectAllocations.map(sa => (
                <tr key={sa.id}>
                  <td>{sa.section.branch.department.code} · {sa.section.branch.name}</td>
                  <td>{sa.section.name} ({sa.section.semester})</td>
                  <td><strong>{sa.subject.code}</strong> — {sa.subject.name}</td>
                  <td><span className="pill">{label(sa.responsibility)}</span></td>
                  <td className="row wrap">
                    <button className="primary" onClick={() => openSection(sa.section.id, 'evaluation-register', sa.subject.id)}>Physical Notes Register</button>
                    <button className="ghost" onClick={() => openSection(sa.section.id, 'marks-register', sa.subject.id)}>Marks Register</button>
                    <button className="ghost" onClick={() => openSection(sa.section.id, 'practicals', sa.subject.id)}>Practicals</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data.labAllocations.length > 0 && (
        <section className="panel">
          <h3><ClipboardCheck size={18} /> Laboratory Allocations ({data.labAllocations.length})</h3>
          <table className="table">
            <thead><tr><th>Branch</th><th>Section</th><th>Subject</th><th>Actions</th></tr></thead>
            <tbody>
              {data.labAllocations.map(la => (
                <tr key={la.id}>
                  <td>{la.section.branch.department.code} · {la.section.branch.name}</td>
                  <td>{la.section.name} ({la.section.semester})</td>
                  <td>{la.subject ? `${la.subject.code} — ${la.subject.name}` : 'All Section Labs'}</td>
                  <td>
                    <button className="primary" onClick={() => openSection(la.section.id, 'practicals', la.subject?.id)}>Open Practicals Desk</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data.classTeacher.length === 0 && data.subjectAllocations.length === 0 && data.labAllocations.length === 0 && (
        <Empty title="No sections or subjects assigned yet">Ask your HOD or Academic Administrator to map your section or subject allocations in the Academic Explorer.</Empty>
      )}
    </>
  );
}

type ExecutiveSummary = {
  totals: {
    departments: number;
    branches: number;
    sections: number;
    registeredStudents: number;
    assignedClassTeachers: number;
    assignedSubjectFaculty: number;
    activeCourses: number;
    physicalNotesTotal: number;
    physicalNotesVerified: number;
    physicalNotesCompletionPct: number;
    publishedResults: number;
    pendingEvaluations: number;
    certificatesIssued: number;
  };
  departments: {
    departmentId: string;
    code: string;
    name: string;
    branches: number;
    sections: number;
    students: number;
    publishedResults: number;
    averagePercentage: number | null;
    verifiedNotebooks: number;
  }[];
};

type ViewingAnalyticsResponse = {
  courses: { id: string; title: string; videoCount: number; enrolledCount: number }[];
  summary: {
    totalRows: number;
    enrolledStudents: number;
    completedCount: number;
    inProgressCount: number;
    notStartedCount: number;
    avgCompletionPct: number;
  };
  rows: {
    studentId: string;
    studentName: string;
    pin: string | null;
    email: string;
    departmentName: string | null;
    branchName: string | null;
    sectionName: string | null;
    courseId: string;
    courseTitle: string;
    enrolled: boolean;
    totalVideos: number;
    completedVideos: number;
    inProgressVideos: number;
    maxVideoPct?: number;
    watchedSeconds?: number;
    remainingVideos: number;
    completionPct: number;
    status: 'COMPLETED' | 'IN_PROGRESS' | 'NOT_STARTED';
    lastWatchedAt: string | null;
  }[];
};

function exportViewingCsv(rows: ViewingAnalyticsResponse['rows']) {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['PIN', 'Student Name', 'Email', 'Department', 'Branch', 'Section', 'Course', 'Enrolled', 'Completed Videos', 'Total Videos', 'Remaining Videos', 'Completion %', 'Status', 'Last Watched'];
  const lines = [
    header.join(','),
    ...rows.map(r => [
      r.pin ?? '',
      r.studentName,
      r.email,
      r.departmentName ?? '',
      r.branchName ?? '',
      r.sectionName ?? '',
      r.courseTitle,
      r.enrolled ? 'Yes' : 'No',
      r.completedVideos,
      r.totalVideos,
      r.remainingVideos,
      r.completionPct,
      r.status,
      r.lastWatchedAt ? new Date(r.lastWatchedAt).toLocaleString() : ''
    ].map(esc).join(','))
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'student-viewing-analytics.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExecutiveDashboardPage({ role }: { role: string }) {
  const isAdmin = role === 'ADMIN';
  const [tab, setTab] = useState<'overview' | 'viewing'>('overview');
  const [courseId, setCourseId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [enrollMsg, setEnrollMsg] = useState('');
  const [enrollBusy, setEnrollBusy] = useState(false);

  const exec = useQuery({ queryKey: ['monitoring-executive'], queryFn: () => api<ExecutiveSummary>('/monitoring/executive') });
  const viewing = useQuery({
    queryKey: ['monitoring-viewing-analytics', courseId, statusFilter, search],
    queryFn: () => {
      const params = new URLSearchParams();
      if (courseId) params.set('courseId', courseId);
      if (statusFilter) params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const qs = params.toString();
      return api<ViewingAnalyticsResponse>(`/monitoring/viewing-analytics${qs ? `?${qs}` : ''}`);
    },
    enabled: tab === 'viewing'
  });
  const [reportBusy, setReportBusy] = useState(false);

  if (exec.isLoading) return <Loading />;
  if (exec.error) return <ErrorMessage error={exec.error} />;
  if (!exec.data) return <Empty title="Monitoring summary unavailable" />;
  const { totals, departments } = exec.data;

  async function downloadExec(type: string, format: 'CSV' | 'PDF') {
    setReportBusy(true);
    try {
      await downloadFile(`/reports/academic?type=${type}&format=${format}`, `giet-${type.toLowerCase()}.${format.toLowerCase()}`);
    } finally {
      setReportBusy(false);
    }
  }

  async function handleEnrollAll() {
    if (!courseId) return;
    setEnrollBusy(true);
    setEnrollMsg('');
    try {
      const res = await api<{ newlyEnrolled: number; courseTitle: string }>(`/monitoring/courses/${courseId}/enroll-all`, 'POST');
      setEnrollMsg(
        res.newlyEnrolled > 0
          ? `Enrolled ${res.newlyEnrolled} additional student(s) in ${res.courseTitle}.`
          : `All active students are already enrolled in ${res.courseTitle}.`
      );
      await viewing.refetch();
    } catch (err) {
      setEnrollMsg(err instanceof Error ? err.message : 'Unable to enroll students');
    } finally {
      setEnrollBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        tag={label(role)}
        title="GIET Polytechnic Institutional Monitoring"
        description="Live department, section, physical notebook verification, student video viewing analytics, and academic result telemetry."
      />

      <div className="tabs" style={{ marginBottom: 16 }}>
        <button type="button" className={tab === 'overview' ? 'active' : ''} onClick={() => setTab('overview')}>
          Institutional Overview
        </button>
        <button type="button" className={tab === 'viewing' ? 'active' : ''} onClick={() => setTab('viewing')}>
          Student Viewing Analytics
        </button>
      </div>

      {tab === 'viewing' ? (
        <div className="stack">
          {viewing.data && (
            <div className="cards">
              <article className="card stat-card"><span className="eyebrow">Enrolled Students</span><strong>{viewing.data.summary.enrolledStudents}</strong><span className="muted">{viewing.data.summary.totalRows} enrollments shown</span></article>
              <article className="card stat-card"><span className="eyebrow">Completed</span><strong>{viewing.data.summary.completedCount}</strong><span className="muted">All videos completed</span></article>
              <article className="card stat-card"><span className="eyebrow">In Progress</span><strong>{viewing.data.summary.inProgressCount}</strong><span className="muted">Started (1+ videos)</span></article>
              <article className="card stat-card"><span className="eyebrow">Not Started (0)</span><strong>{viewing.data.summary.notStartedCount}</strong><span className="muted">Avg progress: {viewing.data.summary.avgCompletionPct}%</span></article>
            </div>
          )}

          <section className="panel stack">
            <div className="panel-head" style={{ flexWrap: 'wrap', gap: 10 }}>
              <h3>Student Video Viewing &amp; Completion</h3>
              <div className="row wrap" style={{ gap: 8 }}>
                {courseId && (
                  <button type="button" className="secondary" disabled={enrollBusy} onClick={() => void handleEnrollAll()}>
                    {enrollBusy ? 'Enrolling…' : 'Ensure All Enrolled'}
                  </button>
                )}
                <button
                  type="button"
                  className="ghost"
                  disabled={!viewing.data?.rows.length}
                  onClick={() => viewing.data && exportViewingCsv(viewing.data.rows)}
                >
                  <Download size={14} /> Export CSV
                </button>
              </div>
            </div>

            {enrollMsg && <small className="success">{enrollMsg}</small>}

            <div className="form-row" style={{ flexWrap: 'wrap', gap: 10 }}>
              <label style={{ flex: '1 1 220px' }}>
                Course
                <select value={courseId} onChange={e => { setCourseId(e.target.value); setEnrollMsg(''); }}>
                  <option value="">All courses</option>
                  {viewing.data?.courses.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.videoCount} videos · {c.enrolledCount} enrolled)
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ flex: '1 1 180px' }}>
                Status
                <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  <option value="completed">Completed (All videos)</option>
                  <option value="3_4">3–4+ Videos Completed</option>
                  <option value="1_2">1–2 Videos Watched</option>
                  <option value="1_plus">1+ Videos (Any Activity)</option>
                  <option value="in_progress">In Progress</option>
                  <option value="not_started">Not Started (0)</option>
                </select>
              </label>
              <label style={{ flex: '2 1 240px' }}>
                Search
                <input
                  type="search"
                  placeholder="Search name, PIN, email, section…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
            </div>

            {viewing.isLoading ? (
              <Loading />
            ) : viewing.error ? (
              <ErrorMessage error={viewing.error} />
            ) : viewing.data && viewing.data.rows.length > 0 ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>PIN</th>
                      <th>Student</th>
                      <th>Dept / Section</th>
                      <th>Course</th>
                      <th>Enrolled</th>
                      <th>Completed</th>
                      <th>Remaining</th>
                      <th>Progress</th>
                      <th>Status</th>
                      <th>Last Watched</th>
                      {isAdmin && <th>Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {viewing.data.rows.map(r => (
                      <tr key={`${r.studentId}-${r.courseId}`}>
                        <td><strong>{r.pin || '—'}</strong></td>
                        <td>
                          <div><strong>{r.studentName}</strong></div>
                          <small className="muted">{r.email}</small>
                        </td>
                        <td>
                          {r.departmentName || '—'}
                          {r.sectionName ? ` · ${r.sectionName}` : ''}
                        </td>
                        <td>{r.courseTitle}</td>
                        <td><span className="pill done">{r.enrolled ? 'Enrolled' : 'No'}</span></td>
                        <td>
                          <strong>{r.completedVideos} / {r.totalVideos}</strong>
                          {(r.inProgressVideos > 0 || (r.watchedSeconds ?? 0) > 0) && (
                            <small className="muted" style={{ display: 'block' }}>
                              {r.inProgressVideos > 0 ? `${r.inProgressVideos} started` : ''}
                              {(r.watchedSeconds ?? 0) > 0 ? `${r.inProgressVideos > 0 ? ' · ' : ''}${Math.round((r.watchedSeconds ?? 0) / 60)}m watched` : ''}
                            </small>
                          )}
                        </td>
                        <td>{r.remainingVideos}</td>
                        <td style={{ minWidth: 120 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <progress value={r.completionPct} max={100} style={{ width: 64 }} />
                            <small>{r.completionPct}%</small>
                          </div>
                          {(r.maxVideoPct ?? 0) > 0 && r.completedVideos === 0 && (
                            <small className="muted" style={{ display: 'block' }}>Best video: {r.maxVideoPct}%</small>
                          )}
                        </td>
                        <td>
                          <span className={`pill ${r.status === 'COMPLETED' ? 'done' : 'pending'}`}>
                            {r.status === 'COMPLETED' ? 'Completed' : r.status === 'IN_PROGRESS' ? 'In Progress' : 'Not Started'}
                          </span>
                        </td>
                        <td><small className="muted">{r.lastWatchedAt ? new Date(r.lastWatchedAt).toLocaleDateString() : '—'}</small></td>
                        {isAdmin && (
                        <td>
                          <button
                            type="button"
                            className="ghost"
                            disabled={r.totalVideos === 0}
                            onClick={async () => {
                              const inputVal = window.prompt(
                                `Set completed videos for ${r.studentName} (${r.pin || r.email}) in ${r.courseTitle} (0–${r.totalVideos}):`,
                                String(r.completedVideos)
                              );
                              if (inputVal === null) return;
                              const nextCount = Number(inputVal.trim());
                              if (!Number.isInteger(nextCount) || nextCount < 0 || nextCount > r.totalVideos) {
                                setEnrollMsg(`Enter a whole number between 0 and ${r.totalVideos}.`);
                                return;
                              }
                              try {
                                await api('/monitoring/viewing-analytics/override', 'POST', {
                                  studentId: r.studentId,
                                  courseId: r.courseId,
                                  completedCount: nextCount
                                });
                                setEnrollMsg(`Updated ${r.studentName} to ${nextCount}/${r.totalVideos} completed videos (audit-logged).`);
                                await viewing.refetch();
                              } catch (err) {
                                setEnrollMsg(err instanceof Error ? err.message : 'Unable to update video completion');
                              }
                            }}
                          >
                            Update
                          </button>
                        </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No student viewing records found" />
            )}
          </section>
        </div>
      ) : (
      <>

      <div className="cards">
        <article className="card stat-card"><span className="eyebrow">Hierarchy</span><strong>{totals.departments} Depts / {totals.branches} Branches</strong><span className="muted">{totals.sections} active sections</span></article>
        <article className="card stat-card"><span className="eyebrow">Students & Faculty</span><strong>{totals.registeredStudents} Students</strong><span className="muted">{totals.assignedClassTeachers} class teachers · {totals.assignedSubjectFaculty} subject mappings</span></article>
        <article className="card stat-card"><span className="eyebrow">Physical Notes Verified</span><strong>{totals.physicalNotesCompletionPct}%</strong><span className="muted">{totals.physicalNotesVerified} verified / {totals.physicalNotesTotal} recorded</span></article>
        <article className="card stat-card"><span className="eyebrow">Results & Certificates</span><strong>{totals.publishedResults} Published</strong><span className="muted">{totals.pendingEvaluations} draft evaluations · {totals.certificatesIssued} certificates</span></article>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h3><BarChart3 size={18} /> Department Performance & Notebook Verification</h3>
          <div className="row wrap">
            <button className="ghost" disabled={reportBusy} onClick={() => downloadExec('RESULTS', 'CSV')}><Download size={14} /> Results CSV</button>
            <button className="ghost" disabled={reportBusy} onClick={() => downloadExec('PHYSICAL_NOTES', 'PDF')}><Download size={14} /> Physical Notes PDF</button>
            <button className="ghost" disabled={reportBusy} onClick={() => downloadExec('FACULTY_ALLOCATION', 'CSV')}><Download size={14} /> Faculty Allocations CSV</button>
          </div>
        </div>
        {departments.length > 0 && (
          <div style={{ width: '100%', height: 290, marginBottom: '1rem' }}>
            <ResponsiveContainer>
              <BarChart data={departments.map(d => ({ name: d.code, Students: d.students, VerifiedNotebooks: d.verifiedNotebooks, AvgPct: d.averagePercentage ?? 0 }))}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Legend />
                <Bar dataKey="Students" fill="#15803d" />
                <Bar dataKey="VerifiedNotebooks" fill="#0f766e" />
                <Bar dataKey="AvgPct" fill="#ca8a04" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        <table className="table">
          <thead><tr><th>Code</th><th>Department</th><th>Branches</th><th>Sections</th><th>Students</th><th>Verified Notebooks</th><th>Published Results</th><th>Avg %</th></tr></thead>
          <tbody>
            {departments.map(d => (
              <tr key={d.departmentId}>
                <td><strong>{d.code}</strong></td>
                <td>{d.name}</td>
                <td>{d.branches}</td>
                <td>{d.sections}</td>
                <td>{d.students}</td>
                <td>{d.verifiedNotebooks}</td>
                <td>{d.publishedResults}</td>
                <td>{d.averagePercentage !== null ? `${d.averagePercentage}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      </>
      )}
    </>
  );
}

type RankRegisterRow = {
  id: string;
  scopeType: string;
  rank: number | null;
  totalCandidates?: number;
  percentage: number | null;
  obtainedMarks?: number | null;
  totalMarks?: number | null;
  maxMarks: number | null;
  resultStatus: string;
  student: { id: string; name: string; pin: string | null };
  section: { id: string; name: string; semester: string } | null;
  branch: { id: string; name: string } | null;
  department: { id: string; code: string; name: string } | null;
  evaluationPeriod: { id: string; name: string } | null;
};

export function AdminRankingsPage() {
  const qc = useQueryClient();
  const tree = useQuery({ queryKey: ['academics-tree'], queryFn: () => api<HierarchyTree>('/academics/tree') });
  const certs = useQuery({
    queryKey: ['certificates-list'],
    queryFn: () => api<{ id: string; certificateNumber: string; issuedAt: string; course: { title: string; subjectCode: string }; student: { id: string; name: string; pin: string | null } }[]>('/certificates')
  });
  const [scopeType, setScopeType] = useState<'SECTION' | 'CLASS' | 'BRANCH' | 'DEPARTMENT'>('SECTION');
  const [departmentId, setDepartmentId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [periodId, setPeriodId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<unknown>();

  const query = new URLSearchParams({ scopeType });
  if (periodId) query.set('evaluationPeriodId', periodId);
  if (departmentId) query.set('departmentId', departmentId);
  if (branchId) query.set('branchId', branchId);
  if (sectionId) query.set('sectionId', sectionId);

  const register = useQuery({
    queryKey: ['rankings-register', scopeType, periodId, departmentId, branchId, sectionId],
    queryFn: () => api<RankRegisterRow[]>(`/rankings/register?${query.toString()}`)
  });

  if (tree.isLoading) return <Loading />;
  const depts = tree.data?.departments ?? [];
  const branches = depts.flatMap(d => (departmentId && d.id !== departmentId ? [] : d.branches.map(b => ({ ...b, deptCode: d.code }))));
  const sections = branches.flatMap(b => (branchId && b.id !== branchId ? [] : b.sections.map(s => ({ ...s, branchName: b.name }))));
  const periods = tree.data?.evaluationPeriods ?? [];

  async function calculateCohort() {
    setError(undefined);
    setNotice('');
    try {
      const targetScopeId = scopeType === 'SECTION' || scopeType === 'CLASS' ? sectionId : scopeType === 'BRANCH' ? branchId : departmentId;
      const selectedPeriod = periodId || periods[0]?.id;
      if (!targetScopeId || !selectedPeriod) {
        throw new Error('Select a target Department/Branch/Section and Evaluation Period before recalculating.');
      }
      const res = await api<{ comparable: boolean; reason?: string; snapshots: unknown[] }>('/rankings/calculate', 'POST', {
        scopeType, scopeId: targetScopeId, evaluationPeriodId: selectedPeriod
      });
      setNotice(res.comparable ? `Calculated ${res.snapshots.length} rank snapshots.` : res.reason || 'Cohort schemes are not comparable.');
      await qc.invalidateQueries({ queryKey: ['rankings-register'] });
    } catch (e) {
      setError(e);
    }
  }

  return (
    <>
      <PageTitle tag="GIET Rank Engine" title="Competition Rankings & Certificate Register" description="Verify tie-aware rankings across Section, Class, Branch, and Department scopes." />
      <section className="panel">
        <div className="academic-create-grid">
          <label>Scope
            <select value={scopeType} onChange={e => setScopeType(e.target.value as typeof scopeType)}>
              <option value="SECTION">Section Rank</option>
              <option value="CLASS">Class Rank</option>
              <option value="BRANCH">Branch Rank</option>
              <option value="DEPARTMENT">Department Rank</option>
            </select>
          </label>
          <label>Evaluation Period
            <select value={periodId} onChange={e => setPeriodId(e.target.value)}>
              <option value="">All / Latest</option>
              {periods.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>Department
            <select value={departmentId} onChange={e => { setDepartmentId(e.target.value); setBranchId(''); setSectionId(''); }}>
              <option value="">All Departments</option>
              {depts.map(d => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}
            </select>
          </label>
          <label>Branch
            <select value={branchId} onChange={e => { setBranchId(e.target.value); setSectionId(''); }}>
              <option value="">All Branches</option>
              {branches.map(b => <option key={b.id} value={b.id}>{b.deptCode} · {b.name}</option>)}
            </select>
          </label>
          <label>Section
            <select value={sectionId} onChange={e => setSectionId(e.target.value)}>
              <option value="">All Sections</option>
              {sections.map(s => <option key={s.id} value={s.id}>{s.branchName} · {s.name} ({s.semester})</option>)}
            </select>
          </label>
          <div className="row wrap" style={{ alignItems: 'end' }}>
            <button className="primary" onClick={calculateCohort}><Trophy size={15} /> Recalculate Ranks</button>
            <button className="ghost" onClick={() => downloadFile(`/reports/academic?type=RANKINGS&format=CSV${sectionId ? `&sectionId=${sectionId}` : ''}${periodId ? `&evaluationPeriodId=${periodId}` : ''}`, 'giet-rankings.csv')}><Download size={14} /> CSV</button>
            <button className="ghost" onClick={() => downloadFile(`/reports/academic?type=RANKINGS&format=PDF${sectionId ? `&sectionId=${sectionId}` : ''}${periodId ? `&evaluationPeriodId=${periodId}` : ''}`, 'giet-rankings.pdf')}><Download size={14} /> PDF</button>
          </div>
        </div>
        <ErrorMessage error={error} />
        {notice && <p className="success">{notice}</p>}

        {register.isLoading ? <Loading /> : register.data?.length ? (
          <table className="table" style={{ marginTop: '1rem' }}>
            <thead><tr><th>Rank</th><th>PIN</th><th>Student</th><th>Department / Branch</th><th>Section</th><th>Period</th><th>Marks</th><th>%</th><th>Status</th></tr></thead>
            <tbody>
              {register.data.map(r => {
                const earned = r.obtainedMarks ?? r.totalMarks ?? null;
                return (
                  <tr key={r.id}>
                    <td><strong>{r.rank ? `#${r.rank}${r.totalCandidates ? ` / ${r.totalCandidates}` : ''}` : 'Pending'}</strong></td>
                    <td><Link to={`/students/${r.student.id}/profile`}>{r.student.pin || '—'}</Link></td>
                    <td>{r.student.name}</td>
                    <td>{r.department?.code || '—'} · {r.branch?.name || '—'}</td>
                    <td>{r.section ? `${r.section.name} (${r.section.semester})` : '—'}</td>
                    <td>{r.evaluationPeriod?.name ?? '—'}</td>
                    <td>{earned !== null ? `${earned} / ${r.maxMarks}` : '—'}</td>
                    <td>{r.percentage !== null ? `${r.percentage}%` : '—'}</td>
                    <td><span className="pill">{label(r.resultStatus)}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <Empty title="No rankings recorded for these filters" />}
      </section>

      <section className="panel">
        <h3><Medal size={18} /> Issued Course Certificates ({certs.data?.length ?? 0})</h3>
        {certs.data?.length ? (
          <table className="table">
            <thead><tr><th>Certificate #</th><th>PIN</th><th>Student</th><th>Course</th><th>Issued Date</th></tr></thead>
            <tbody>
              {certs.data.map(c => (
                <tr key={c.id}>
                  <td><strong>{c.certificateNumber}</strong></td>
                  <td>{c.student.pin || '—'}</td>
                  <td>{c.student.name}</td>
                  <td>{c.course.subjectCode} — {c.course.title}</td>
                  <td>{new Date(c.issuedAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No certificates issued yet" />}
      </section>
    </>
  );
}

type MyResultsPayload = {
  subjectMarks: { id: string; obtainedMarks?: number; totalMarks?: number; maxMarks: number; percentage: number; status?: string; completeness?: string; publishedAt: string | null; subject: { id: string; code: string; name: string }; evaluationPeriod: { id: string; name: string } }[];
  academicResults: { id: string; totalObtainedMarks?: number; totalMarks?: number; totalMaxMarks?: number; maxMarks?: number; percentage: number; resultStatus: string; evaluationPeriod: { id: string; name: string }; section: { name: string; semester: string } }[];
  physicalSubmissions: { id: string; academicDate: string; submissionStatus: string; remarks: string | null; correctionsRequired?: string | null; subject: { code: string; name: string } | null; course: { title: string } | null }[];
  assignments: { id: string; score?: number | null; marks?: number | null; feedback: string | null; assignment: { title: string; maxMarks: number; course: { title: string } } }[];
  practicals: { id: string; topic?: string; title?: string; date: string; status?: string; verifiedAt?: string | null; marks: number | null; maxMarks: number; notebookReceived?: boolean; subject: { code: string; name: string } | null; course: { title: string } }[];
  certificates: { id: string; certificateNumber: string; issuedAt: string; course: { title: string; subjectCode: string } }[];
};

type MyRankingsPayload = {
  preferences: { name?: string; rankingOptIn: boolean } | null;
  rankings: { id: string; scopeType: string; rank: number | null; totalCandidates?: number; percentage: number | null; evaluationPeriod: { name: string }; section: { name: string } | null; branch: { name: string } | null; department: { name: string } | null }[];
  achievements: { id: string; title: string; category: string; points: number; verifiedAt: string; course: { title: string } | null }[];
};

export function StudentResultsPortal() {
  const qc = useQueryClient();
  const res = useQuery({ queryKey: ['student-me-results'], queryFn: () => api<MyResultsPayload>('/students/me/results') });
  const rnk = useQuery({ queryKey: ['student-me-rankings'], queryFn: () => api<MyRankingsPayload>('/students/me/rankings') });

  if (res.isLoading || rnk.isLoading) return <Loading />;
  if (res.error) return <ErrorMessage error={res.error} />;
  if (rnk.error) return <ErrorMessage error={rnk.error} />;

  const results = res.data!;
  const ranks = rnk.data!;
  const rankingOptIn = Boolean(ranks.preferences?.rankingOptIn);

  return (
    <>
      <PageTitle tag="Student Academic Record" title="My Marks, Physical Notebook Verification & Rankings" description="Published subject evaluations, physical notebook verification status (approved or rewrite requested), and cohort ranks." />

      <div className="split">
        <section className="panel">
          <h3>Overall Academic Results</h3>
          {results.academicResults.length ? (
            <table className="table">
              <thead><tr><th>Period</th><th>Section</th><th>Marks</th><th>%</th><th>Status</th></tr></thead>
              <tbody>
                {results.academicResults.map(r => (
                  <tr key={r.id}>
                    <td>{r.evaluationPeriod?.name ?? '—'}</td>
                    <td>{r.section.name} ({r.section.semester})</td>
                    <td>{r.totalObtainedMarks ?? r.totalMarks ?? 0} / {r.totalMaxMarks ?? r.maxMarks ?? 0}</td>
                    <td><strong>{r.percentage}%</strong></td>
                    <td><span className="pill">{label(r.resultStatus)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No consolidated results published yet" />}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3>My Official Ranks &amp; Leaderboard</h3>
            <span className="pill">{rankingOptIn ? 'Peer Opt-In Active' : 'Private (Self Only)'}</span>
          </div>
          {ranks.rankings.length ? (
            <table className="table" style={{ marginBottom: '1rem' }}>
              <thead><tr><th>Scope</th><th>Cohort</th><th>Period</th><th>Rank</th><th>%</th></tr></thead>
              <tbody>
                {ranks.rankings.map(s => (
                  <tr key={s.id}>
                    <td>{label(s.scopeType)}</td>
                    <td>{s.section?.name || s.branch?.name || s.department?.name || 'GIET'}</td>
                    <td>{s.evaluationPeriod?.name ?? '—'}</td>
                    <td><strong>{s.rank ? `#${s.rank}${s.totalCandidates ? ` of ${s.totalCandidates}` : ''}` : 'Pending'}</strong></td>
                    <td>{s.percentage !== null ? `${s.percentage}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="Rank snapshots appear once results are published" />}
          <div className="stack">
            <p className="muted" style={{ margin: 0 }}>
              Leaderboard display name is regulated to your official institutional name{ranks.preferences?.name ? ` (${ranks.preferences.name})` : ''} and cannot be changed.
            </p>
            <div className="row wrap">
              <Action run={async () => {
                await api('/rankings/preference', 'POST', { enabled: !rankingOptIn });
                await qc.invalidateQueries({ queryKey: ['student-me-rankings'] });
              }} className="ghost">
                {rankingOptIn ? 'Switch to Private Mode' : 'Opt In to Peer Leaderboard'}
              </Action>
            </div>
          </div>
        </section>
      </div>

      <section className="panel">
        <h3>Published Subject Marks ({results.subjectMarks.length})</h3>
        {results.subjectMarks.length ? (
          <table className="table">
            <thead><tr><th>Subject</th><th>Period</th><th>Marks</th><th>%</th><th>Status</th></tr></thead>
            <tbody>
              {results.subjectMarks.map(m => (
                <tr key={m.id}>
                  <td><strong>{m.subject.code}</strong> — {m.subject.name}</td>
                  <td>{m.evaluationPeriod?.name ?? '—'}</td>
                  <td>{m.obtainedMarks ?? m.totalMarks ?? 0} / {m.maxMarks}</td>
                  <td>{m.percentage}%</td>
                  <td><span className="pill">{label(m.status ?? m.completeness)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No published subject marks yet" />}
      </section>

      <div className="split">
        <section className="panel">
          <h3>Physical Notebook Verification ({results.physicalSubmissions.length})</h3>
          {results.physicalSubmissions.length ? (
            <table className="table">
              <thead><tr><th>Date</th><th>Subject</th><th>Verification Status</th><th>Faculty Remarks / Rewrite Notes</th></tr></thead>
              <tbody>
                {results.physicalSubmissions.map(p => (
                  <tr key={p.id}>
                    <td>{p.academicDate}</td>
                    <td>{p.subject?.code || p.course?.title || '—'}</td>
                    <td><span className="pill">{label(p.submissionStatus)}</span></td>
                    <td>{p.correctionsRequired ? `Rewrite: ${p.correctionsRequired}` : p.remarks || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No physical notebook submissions recorded yet" />}
        </section>

        <section className="panel">
          <h3>Earned Certificates & Achievements</h3>
          {results.certificates.length > 0 && (
            <ul className="list" style={{ marginBottom: '1rem' }}>
              {results.certificates.map(c => (
                <li key={c.id}><GraduationCap size={16} /> <strong>{c.certificateNumber}</strong> — {c.course.subjectCode} {c.course.title}</li>
              ))}
            </ul>
          )}
          {ranks.achievements.length ? (
            <ul className="list">
              {ranks.achievements.map(a => (
                <li key={a.id}><CheckCircle2 size={16} /> {a.title} ({a.points} pts)</li>
              ))}
            </ul>
          ) : !results.certificates.length && <Empty title="Complete courses and verified notebooks to earn achievements" />}
        </section>
      </div>
    </>
  );
}

type SchemeItem = {
  id: string;
  name: string;
  version: number;
  isDefault: boolean;
  subject: { id: string; code: string; name: string } | null;
  components: { id: string; weight: number; maxMarks: number; required: boolean; category: { id: string; code: string; name: string } }[];
};

type CorrectionItem = {
  id: string;
  previousMarks: number;
  revisedMarks: number;
  reason: string;
  status: string;
  createdAt: string;
  student: { id: string; name: string; pin: string | null };
  requestedBy: { id: string; name: string };
  approvedBy: { id: string; name: string } | null;
};

export function EvaluationSchemesAdmin({ role }: { role: string }) {
  const qc = useQueryClient();
  const tree = useQuery({ queryKey: ['academics-tree'], queryFn: () => api<HierarchyTree>('/academics/tree') });
  const schemes = useQuery({ queryKey: ['evaluation-schemes'], queryFn: () => api<SchemeItem[]>('/evaluation/schemes') });
  const corrections = useQuery({ queryKey: ['result-corrections'], queryFn: () => api<CorrectionItem[]>('/results/corrections') });
  const [formError, setFormError] = useState<unknown>();

  if (tree.isLoading || schemes.isLoading) return <Loading />;
  const categories = tree.data?.categories ?? [];
  const canConfigure = ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD'].includes(role);
  const canApprove = ['HOD', 'VICE_PRINCIPAL', 'PRINCIPAL'].includes(role);

  return (
    <>
      <PageTitle tag="Assessment Governance" title="Evaluation Schemes & Result Corrections" description="Configure weighted academic schemes (totaling 100%) and audit-logged result corrections. Physical notebooks are verification-only (no marks)." />

      <section className="panel">
        <h3><Scale size={18} /> Weighted Evaluation Schemes</h3>
        <div className="cards">
          {(schemes.data ?? []).map(s => (
            <article key={s.id} className="card">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>{s.name} (v{s.version})</strong>
                {s.isDefault && <span className="pill">Default</span>}
              </div>
              <span className="muted">{s.subject ? `${s.subject.code} — ${s.subject.name}` : 'Institutional Standard'}</span>
              <ul className="list" style={{ marginTop: '.5rem' }}>
                {s.components.map(c => (
                  <li key={c.id}>{c.category.name}: <strong>{c.weight}%</strong> (Max {c.maxMarks}{c.required ? ', Required' : ''})</li>
                ))}
              </ul>
            </article>
          ))}
        </div>

        {canConfigure && categories.length >= 4 && (
          <div style={{ marginTop: '1.25rem' }}>
            <h4>Create Custom Weighted Scheme (4 Components = 100%)</h4>
            <Form
              text="Create Evaluation Scheme"
              submit={async fd => {
                setFormError(undefined);
                const w1 = Number(fd.get('w1'));
                const w2 = Number(fd.get('w2'));
                const w3 = Number(fd.get('w3'));
                const w4 = Number(fd.get('w4'));
                await api('/evaluation/schemes', 'POST', {
                  name: String(fd.get('name')),
                  isDefault: fd.get('isDefault') === 'on',
                  components: [
                    { categoryId: String(fd.get('c1')), weight: w1, maxMarks: Number(fd.get('m1')), required: true },
                    { categoryId: String(fd.get('c2')), weight: w2, maxMarks: Number(fd.get('m2')), required: true },
                    { categoryId: String(fd.get('c3')), weight: w3, maxMarks: Number(fd.get('m3')), required: true },
                    { categoryId: String(fd.get('c4')), weight: w4, maxMarks: Number(fd.get('m4')), required: true }
                  ]
                });
                await qc.invalidateQueries({ queryKey: ['evaluation-schemes'] });
              }}
            >
              <Field name="name" title="Scheme Name (e.g. Polytechnic R23 Scheme)" />
              <div className="academic-create-grid">
                <label>Component 1<select name="c1" defaultValue={categories[0]?.id}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                <Field name="w1" title="Weight %" type="number" defaultValue={20} min={1} />
                <Field name="m1" title="Max Marks" type="number" defaultValue={20} min={1} />
                <label>Component 2<select name="c2" defaultValue={categories[1]?.id}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                <Field name="w2" title="Weight %" type="number" defaultValue={20} min={1} />
                <Field name="m2" title="Max Marks" type="number" defaultValue={20} min={1} />
                <label>Component 3<select name="c3" defaultValue={categories[2]?.id}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                <Field name="w3" title="Weight %" type="number" defaultValue={20} min={1} />
                <Field name="m3" title="Max Marks" type="number" defaultValue={20} min={1} />
                <label>Component 4<select name="c4" defaultValue={categories[3]?.id}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                <Field name="w4" title="Weight %" type="number" defaultValue={40} min={1} />
                <Field name="m4" title="Max Marks" type="number" defaultValue={40} min={1} />
              </div>
              <label className="row"><input type="checkbox" name="isDefault" /> Set as default institutional scheme</label>
            </Form>
            <ErrorMessage error={formError} />
          </div>
        )}
      </section>

      <section className="panel">
        <h3><ShieldCheck size={18} /> Published Result Correction Workflow</h3>
          {(corrections.data ?? []).length ? (
            <table className="table">
              <thead><tr><th>Student</th><th>Marks</th><th>Reason</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {(corrections.data ?? []).map(c => (
                  <tr key={c.id}>
                    <td>{c.student.pin || '—'} · {c.student.name}</td>
                    <td>{c.previousMarks} → <strong>{c.revisedMarks}</strong></td>
                    <td>{c.reason}</td>
                    <td><span className="pill">{label(c.status)}</span></td>
                    <td>
                      {c.status === 'PENDING_APPROVAL' && canApprove && (
                        <div className="row wrap">
                          <Action run={async () => {
                            await api(`/results/corrections/${c.id}/approve`, 'POST', { approve: true });
                            await qc.invalidateQueries({ queryKey: ['result-corrections'] });
                          }}>Approve</Action>
                          <Action className="ghost" run={async () => {
                            await api(`/results/corrections/${c.id}/approve`, 'POST', { approve: false });
                            await qc.invalidateQueries({ queryKey: ['result-corrections'] });
                          }}>Reject</Action>
                        </div>
                      )}
                      {c.approvedBy && <span className="muted">By {c.approvedBy.name}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No result correction requests" />}
          <div style={{ marginTop: '1rem' }}>
            <h4>Request Correction for Evaluation Record</h4>
            <Form
              text="Submit Correction Request"
              submit={async fd => {
                await api('/results/corrections', 'POST', {
                  evaluationRecordId: String(fd.get('evaluationRecordId')),
                  revisedMarks: Number(fd.get('revisedMarks')),
                  reason: String(fd.get('reason'))
                });
                await qc.invalidateQueries({ queryKey: ['result-corrections'] });
              }}
            >
              <Field name="evaluationRecordId" title="Evaluation Record ID" />
              <Field name="revisedMarks" title="Revised Marks" type="number" min={0} />
              <Area name="reason" title="Official Justification" />
            </Form>
          </div>
        </section>
    </>
  );
}
