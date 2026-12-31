import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  GraduationCap,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, label, parseClientStudentPin } from './api';
import { Action, Empty, ErrorMessage, Field, Form, Loading, PageTitle } from './ui';

type AcademicDepartment = {
  id: string;
  name: string;
  branches: {
    id: string;
    parentId: string | null;
    name: string;
    sections: { id: string; name: string; semester: string }[];
  }[];
};

type StudentRow = {
  id: string;
  name: string;
  pin: string | null;
  email: string;
  mobile?: string;
  active: boolean;
  sectionId: string | null;
  department: { id?: string; code?: string; name: string } | null;
  section?: {
    id: string;
    name: string;
    semester: string;
    branch: { id?: string; name: string };
  } | null;
  _count?: { enrollments: number; physicalSubmissions: number };
};

type StudentAnalyticsSummaryRow = {
  id: string;
  name: string;
  pin: string | null;
  active?: boolean;
  department?: { id: string; code: string; name: string } | null;
  section: { id?: string; name: string; semester: string; branch: { name: string } } | null;
  courses: number;
  lessons: number;
  totalLessons?: number;
  assignments: number;
  average: number | null;
  notebooks: number;
  practicals: number;
};

type StudentAnalyticsDetail = {
  id?: string;
  name: string;
  pin?: string | null;
  email?: string;
  department?: { code: string; name: string } | null;
  section?: { id: string; name: string; semester: string; branch: { name: string } } | null;
  courses: {
    id: string;
    title: string;
    status: string;
    lessons: number;
    completedLessons: number;
    assignments: number;
    grades: number[];
    notebooks: number;
    practicals: number;
  }[];
};

function downloadStudentCsv(name: string, rows: string[][]) {
  const content = rows
    .map(row =>
      row
        .map(value => {
          const safe = /^[=+@\-\t\r]/.test(value) ? "'" + value : value;
          return '"' + safe.replaceAll('"', '""') + '"';
        })
        .join(',')
    )
    .join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ParsedStudentSheetRow = {
  name: string;
  pin: string;
  email: string;
  password: string;
  department?: string;
  branch?: string;
  semester?: string;
  section?: string;
  mobile?: string;
  academicYear?: string;
};

const STUDENT_CSV_HEADER_ALIASES: Record<string, keyof ParsedStudentSheetRow> = {
  name: 'name',
  studentname: 'name',
  fullname: 'name',
  pin: 'pin',
  studentpin: 'pin',
  rollno: 'pin',
  rollnumber: 'pin',
  regno: 'pin',
  email: 'email',
  emailid: 'email',
  mail: 'email',
  password: 'password',
  pass: 'password',
  initialpassword: 'password',
  department: 'department',
  dept: 'department',
  departmentcode: 'department',
  departmentname: 'department',
  branch: 'branch',
  branchname: 'branch',
  branchcode: 'branch',
  program: 'branch',
  coursebranch: 'branch',
  semester: 'semester',
  sem: 'semester',
  section: 'section',
  sec: 'section',
  mobile: 'mobile',
  mobilenumber: 'mobile',
  phone: 'mobile',
  phonenumber: 'mobile',
  contact: 'mobile',
  academicyear: 'academicYear',
  year: 'academicYear',
  batch: 'academicYear'
};

function parseCsvRow(line: string): string[] {
  if (!/^(?:"(?:[^"]|"")*"|[^",]*)(?:,(?:"(?:[^"]|"")*"|[^",]*))*$/.test(line)) {
    throw new Error('Check the CSV quotes and commas');
  }
  return (line.match(/(?:^|,)(?:"(?:[^"]|"")*"|[^",]*)/g) ?? []).map((cell, i) => {
    const value = i ? cell.slice(1) : cell;
    return value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"').trim() : value.trim();
  });
}

function parseStudentCsv(text: string): ParsedStudentSheetRow[] {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 2) {
    throw new Error('Include the header row and at least one student row');
  }
  if (lines.length - 1 > 500) {
    throw new Error('Upload up to 500 students per CSV sheet');
  }

  const rawHeaders = parseCsvRow(lines.shift() ?? '');
  const mappedHeaders = rawHeaders.map(col => STUDENT_CSV_HEADER_ALIASES[col.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? null);
  const required: (keyof ParsedStudentSheetRow)[] = ['name', 'pin', 'email', 'password'];
  const missing = required.filter(key => !mappedHeaders.includes(key));
  if (missing.length) {
    throw new Error(`Missing required CSV columns: ${missing.join(', ')}. Use the downloadable CSV template.`);
  }
  if (!mappedHeaders.includes('branch') && !mappedHeaders.includes('department')) {
    throw new Error('Include a branch or department column in the CSV sheet');
  }

  return lines.map((line, index) => {
    const rowNumber = index + 2;
    const fields = parseCsvRow(line);
    if (fields.length !== rawHeaders.length) {
      throw new Error(`Column count mismatch on row ${rowNumber}`);
    }
    const row: Partial<ParsedStudentSheetRow> = {};
    mappedHeaders.forEach((key, idx) => {
      if (!key) return;
      const value = fields[idx]?.trim();
      if (value) row[key] = value;
    });
    if (!row.name || !row.pin || !row.email || !row.password) {
      throw new Error(`Fill name, pin, email, and password on row ${rowNumber}`);
    }
    if (row.password.length < 8) {
      throw new Error(`Password must be at least 8 characters on row ${rowNumber}`);
    }
    if (!row.department && !row.branch) {
      throw new Error(`Fill department or branch on row ${rowNumber}`);
    }
    return row as ParsedStudentSheetRow;
  });
}

function StudentAnalytics({ id, close }: { id: string; close: () => void }) {
  const query = useQuery({
    queryKey: ['students', id, 'analytics'],
    queryFn: () => api<StudentAnalyticsDetail>('/students/' + id + '/analytics')
  });
  const courses = query.data?.courses ?? [];
  const lessonTotal = courses.reduce((sum, course) => sum + course.lessons, 0);
  const completedTotal = courses.reduce((sum, course) => sum + course.completedLessons, 0);
  const completionPct = lessonTotal > 0 ? Math.round((completedTotal / lessonTotal) * 100) : 0;
  const totalNotebooks = courses.reduce((sum, c) => sum + c.notebooks, 0);
  const totalPracticals = courses.reduce((sum, c) => sum + c.practicals, 0);
  const allGrades = courses.flatMap(c => c.grades);
  const overallAvg = allGrades.length ? Math.round(allGrades.reduce((a, b) => a + b, 0) / allGrades.length) : null;

  return (
    <section className="panel analytics-detail-card stack" aria-label="Student analytics">
      <div className="panel-head">
        <div>
          <div className="row wrap">
            {query.data?.pin && <span className="pin-badge">{query.data.pin}</span>}
            <h3>{query.data ? query.data.name : 'Student analytics'}</h3>
          </div>
          {query.data?.section && (
            <small className="muted">
              {[query.data.department?.name, query.data.section.branch.name, query.data.section.semester, query.data.section.name]
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
        </div>
        <div className="row wrap">
          <Link className="secondary" to={`/students/${encodeURIComponent(id)}/profile`}>
            Full academic profile <ExternalLink size={14} />
          </Link>
          <button className="secondary" onClick={close}>
            <X size={15} /> Close analytics
          </button>
        </div>
      </div>

      <ErrorMessage error={query.error} />
      {query.isPending && <Loading />}

      {query.isSuccess && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <small>Enrolled courses</small>
              <strong>{courses.length}</strong>
            </div>
            <div className="kpi-card">
              <small>Lessons completed</small>
              <strong>
                {completedTotal} / {lessonTotal} ({completionPct}%)
              </strong>
            </div>
            <div className="kpi-card">
              <small>Average grade</small>
              <strong>{overallAvg !== null ? `${overallAvg} / 100` : 'No grades'}</strong>
            </div>
            <div className="kpi-card">
              <small>Verified notes & labs</small>
              <strong>
                {totalNotebooks} notes · {totalPracticals} labs
              </strong>
            </div>
          </div>

          <div className="stack" style={{ gap: 6 }}>
            <div className="panel-head" style={{ marginBottom: 0 }}>
              <small className="muted">Overall lesson progression</small>
              <small className="muted">{completionPct}% complete</small>
            </div>
            <progress aria-label="Lesson completion" max={lessonTotal || 1} value={completedTotal} />
          </div>

          {courses.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Course</th>
                    <th>Lesson progress</th>
                    <th>Assignments</th>
                    <th>Average grade</th>
                    <th>Verified notebooks</th>
                    <th>Verified practicals</th>
                  </tr>
                </thead>
                <tbody>
                  {courses.map(c => {
                    const pct = c.lessons > 0 ? Math.round((c.completedLessons / c.lessons) * 100) : 0;
                    const avg = c.grades.length ? Math.round(c.grades.reduce((total, grade) => total + grade, 0) / c.grades.length) : null;
                    return (
                      <tr key={c.id}>
                        <td>
                          <Link className="text-link" to={`/courses/${c.id}`}>
                            {c.title}
                          </Link>
                          <small>{label(c.status)}</small>
                        </td>
                        <td>
                          <div className="progress-inline">
                            <span>
                              {c.completedLessons} / {c.lessons} ({pct}%)
                            </span>
                            <div className="meter" style={{ margin: '4px 0 0', width: 120 }}>
                              <div style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        </td>
                        <td>{c.assignments}</td>
                        <td>
                          {avg !== null ? <span className="pill">{avg} / 100</span> : <span className="muted">No grades</span>}
                        </td>
                        <td>{c.notebooks}</td>
                        <td>{c.practicals}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No course enrollments in your scope" />
          )}
        </>
      )}
    </section>
  );
}

export function StudentAnalyticsPage() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('student');
  const [search, setSearch] = useState('');
  const [placementFilter, setPlacementFilter] = useState<'all' | 'placed' | 'unassigned'>('all');
  const [gradeFilter, setGradeFilter] = useState<'all' | 'graded' | 'ungraded'>('all');
  const [chartMetric, setChartMetric] = useState<'activity' | 'grades'>('activity');

  const summary = useQuery({
    queryKey: ['students', 'analytics'],
    queryFn: () => api<StudentAnalyticsSummaryRow[]>('/students/analytics')
  });

  const rows =
    summary.data?.filter(student => {
      if (placementFilter === 'placed' && !student.section) return false;
      if (placementFilter === 'unassigned' && student.section) return false;
      if (gradeFilter === 'graded' && student.average === null) return false;
      if (gradeFilter === 'ungraded' && student.average !== null) return false;
      const needle = search.trim().toLowerCase();
      if (!needle) return true;
      return [student.name, student.pin, student.department?.name, student.section?.name, student.section?.semester, student.section?.branch.name].some(
        value => value?.toLowerCase().includes(needle)
      );
    }) ?? [];

  const totalVerifiedNotebooks = rows.reduce((sum, r) => sum + r.notebooks, 0);
  const totalVerifiedPracticals = rows.reduce((sum, r) => sum + r.practicals, 0);
  const gradedRows = rows.filter(r => r.average !== null);
  const cohortAverage = gradedRows.length
    ? Math.round(gradedRows.reduce((sum, r) => sum + (r.average ?? 0), 0) / gradedRows.length)
    : null;
  const avgLessons = rows.length ? (rows.reduce((sum, r) => sum + r.lessons, 0) / rows.length).toFixed(1) : '0';

  const chartData = rows.slice(0, 10).map(r => ({
    label: r.pin || r.name.split(' ')[0],
    Lessons: r.lessons,
    Notebooks: r.notebooks,
    Practicals: r.practicals,
    Grade: r.average ?? 0
  }));

  return (
    <>
      <PageTitle
        tag="Learning Telemetry"
        title="Student analytics"
        description="Track course engagement, lesson completion, assignment averages, and verified physical notebooks across your academic scope."
      />

      <div className="stack">
        <div className="stats monitor-stats">
          <article className="stat">
            <span>
              <Users size={18} />
            </span>
            <strong>{rows.length}</strong>
            <small>Students in view</small>
          </article>
          <article className="stat">
            <span>
              <BookOpen size={18} />
            </span>
            <strong>{avgLessons}</strong>
            <small>Avg lessons completed</small>
          </article>
          <article className="stat">
            <span>
              <CheckCircle2 size={18} />
            </span>
            <strong>{totalVerifiedNotebooks}</strong>
            <small>Verified notebooks ({totalVerifiedPracticals} labs)</small>
          </article>
          <article className="stat">
            <span>
              <Award size={18} />
            </span>
            <strong>{cohortAverage !== null ? `${cohortAverage}%` : '—'}</strong>
            <small>Cohort average grade</small>
          </article>
        </div>

        {selected && <StudentAnalytics id={selected} close={() => setParams({})} />}

        {rows.length > 0 && (
          <section className="panel">
            <div className="panel-head">
              <h3>
                <BarChart3 size={18} /> Cohort Comparison
              </h3>
              <div className="row wrap">
                <button
                  className={chartMetric === 'activity' ? 'primary' : 'secondary'}
                  onClick={() => setChartMetric('activity')}
                >
                  Lessons & Physical Notes
                </button>
                <button
                  className={chartMetric === 'grades' ? 'primary' : 'secondary'}
                  onClick={() => setChartMetric('grades')}
                >
                  Assignment Averages
                </button>
              </div>
            </div>
            <div style={{ width: '100%', height: 250 }}>
              <ResponsiveContainer>
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  {chartMetric === 'activity' ? (
                    <>
                      <Bar dataKey="Lessons" fill="#08745e" />
                      <Bar dataKey="Notebooks" fill="#0d9488" />
                      <Bar dataKey="Practicals" fill="#ca8a04" />
                    </>
                  ) : (
                    <Bar dataKey="Grade" fill="#08745e" />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        <section className="panel stack">
          <div className="panel-head">
            <h3>Cohort Analytics Directory</h3>
            <button
              className="secondary"
              disabled={!rows.length}
              onClick={() =>
                downloadStudentCsv('student-analytics.csv', [
                  ['PIN', 'Name', 'Placement', 'Courses', 'Lessons Completed', 'Assignments', 'Average Grade', 'Verified Notebooks', 'Verified Practicals'],
                  ...rows.map(s => [
                    s.pin ?? '',
                    s.name,
                    s.section ? [s.section.branch.name, s.section.semester, s.section.name].join(' / ') : 'Unassigned',
                    String(s.courses),
                    String(s.lessons),
                    String(s.assignments),
                    s.average === null ? 'No grades' : `${s.average} / 100`,
                    String(s.notebooks),
                    String(s.practicals)
                  ])
                ])
              }
            >
              <Download size={15} /> Export CSV
            </button>
          </div>

          <div className="filter-bar">
            <label style={{ flex: '1 1 260px' }}>
              <span className="row">
                <Search size={14} /> Search student, PIN, branch or section
              </span>
              <input value={search} placeholder="e.g. 0024-CS-001 or Asha" onChange={event => setSearch(event.target.value)} />
            </label>
            <label>
              <span className="row">
                <Filter size={14} /> Placement
              </span>
              <select value={placementFilter} onChange={event => setPlacementFilter(event.target.value as typeof placementFilter)}>
                <option value="all">All students</option>
                <option value="placed">Placed in section</option>
                <option value="unassigned">Unassigned section</option>
              </select>
            </label>
            <label>
              <span>Grades</span>
              <select value={gradeFilter} onChange={event => setGradeFilter(event.target.value as typeof gradeFilter)}>
                <option value="all">All records</option>
                <option value="graded">With grades</option>
                <option value="ungraded">No grades yet</option>
              </select>
            </label>
          </div>

          <ErrorMessage error={summary.error} />
          {summary.isPending && <Loading />}

          {summary.isSuccess &&
            (rows.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>PIN</th>
                      <th>Student</th>
                      <th>Placement</th>
                      <th>Courses</th>
                      <th>Lessons</th>
                      <th>Assignments</th>
                      <th>Average grade</th>
                      <th>Verified notes</th>
                      <th>Verified labs</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(student => {
                      const pct =
                        student.totalLessons && student.totalLessons > 0
                          ? Math.min(100, Math.round((student.lessons / student.totalLessons) * 100))
                          : null;
                      return (
                        <tr key={student.id}>
                          <td>
                            <Link className="pin-badge" to={`/students/${encodeURIComponent(student.id)}/profile`}>
                              {student.pin || 'NO-PIN'}
                            </Link>
                          </td>
                          <td>
                            <button
                              className="text-link"
                              aria-pressed={selected === student.id}
                              onClick={() => setParams({ student: student.id })}
                            >
                              {student.name}
                            </button>
                          </td>
                          <td>
                            {student.section ? (
                              <span className="pill">
                                {[student.section.branch.name, student.section.semester, student.section.name].join(' / ')}
                              </span>
                            ) : (
                              <span className="badge-muted">Unassigned</span>
                            )}
                          </td>
                          <td>{student.courses}</td>
                          <td>
                            {student.lessons}
                            {student.totalLessons ? ` / ${student.totalLessons}` : ''}
                            {pct !== null && (
                              <div className="meter" style={{ margin: '4px 0 0', width: 90 }}>
                                <div style={{ width: `${pct}%` }} />
                              </div>
                            )}
                          </td>
                          <td>{student.assignments}</td>
                          <td>
                            {student.average === null ? (
                              <span className="muted">No grades</span>
                            ) : (
                              <span className="pill">{student.average} / 100</span>
                            )}
                          </td>
                          <td>{student.notebooks}</td>
                          <td>{student.practicals}</td>
                          <td>
                            <div className="row wrap">
                              <button className="ghost" onClick={() => setParams({ student: student.id })}>
                                <Activity size={13} /> Inspect
                              </button>
                              <Link className="ghost" to={`/students/${encodeURIComponent(student.id)}/profile`}>
                                <GraduationCap size={13} /> Profile
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No students match this view" />
            ))}
        </section>
      </div>
    </>
  );
}

export function Students({ administrator }: { administrator: boolean }) {
  const [departmentId, setDepartmentId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [singlePin, setSinglePin] = useState('');
  const [bulk, setBulk] = useState(false);
  const [bulkResultMsg, setBulkResultMsg] = useState('');
  const [sheetPreview, setSheetPreview] = useState<{ fileName: string; rows: ParsedStudentSheetRow[] } | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [filterSection, setFilterSection] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'unassigned'>('all');
  const [search, setSearch] = useState('');
  const [editingStudent, setEditingStudent] = useState<StudentRow | null>(null);
  const [editDeptId, setEditDeptId] = useState('');
  const [editSendEmail, setEditSendEmail] = useState(true);
  const [editStatusMsg, setEditStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const students = useQuery({
    queryKey: ['students'],
    queryFn: () => api<StudentRow[]>('/students')
  });
  const departments = useQuery({
    queryKey: ['student-departments'],
    queryFn: () => api<AcademicDepartment[]>('/students/departments')
  });

  const branches = departments.data?.find(item => item.id === departmentId)?.branches ?? [];
  const sections = branches.find(item => item.id === branchId)?.sections ?? [];
  const allSections =
    departments.data?.flatMap(d =>
      d.branches.flatMap(b =>
        b.sections.map(section => ({
          ...section,
          label: [d.name, b.name, section.semester, section.name].join(' / ')
        }))
      )
    ) ?? [];

  const totalCount = students.data?.length ?? 0;
  const activeCount = students.data?.filter(s => s.active).length ?? 0;
  const placedCount = students.data?.filter(s => Boolean(s.sectionId)).length ?? 0;
  const verifiedNotesTotal = students.data?.reduce((sum, s) => sum + (s._count?.physicalSubmissions ?? 0), 0) ?? 0;

  const shown =
    students.data?.filter(student => {
      if (filterSection && student.sectionId !== filterSection) return false;
      if (statusFilter === 'active' && !student.active) return false;
      if (statusFilter === 'inactive' && student.active) return false;
      if (statusFilter === 'unassigned' && student.sectionId) return false;
      const needle = search.trim().toLowerCase();
      if (!needle) return true;
      return [student.name, student.pin, student.email, student.department?.name, student.section?.name, student.section?.branch.name].some(
        value => value?.toLowerCase().includes(needle)
      );
    }) ?? [];

  return (
    <>
      <PageTitle
        tag="Institutional Roster"
        title="Student management"
        description="Register individual or bulk cohorts into GIET academic sections, preserve immutable student PINs, and audit section placement."
      />

      <div className="stack">
        <div className="stats monitor-stats">
          <article className="stat">
            <span>
              <Users size={18} />
            </span>
            <strong>{totalCount}</strong>
            <small>Total registered</small>
          </article>
          <article className="stat">
            <span>
              <UserCheck size={18} />
            </span>
            <strong>{activeCount}</strong>
            <small>Active accounts ({totalCount - activeCount} inactive)</small>
          </article>
          <article className="stat">
            <span>
              <GraduationCap size={18} />
            </span>
            <strong>{placedCount}</strong>
            <small>Placed in sections ({totalCount - placedCount} unassigned)</small>
          </article>
          <article className="stat">
            <span>
              <CheckCircle2 size={18} />
            </span>
            <strong>{verifiedNotesTotal}</strong>
            <small>Verified physical notebooks</small>
          </article>
        </div>

        <section className="panel stack">
          <div className="panel-head">
            <div>
              <h3>
                <UserPlus size={18} /> Register students
              </h3>
              <small className="muted">
                {bulk
                  ? 'Department, branch, semester, section, mobile, and academic year are read directly per row from your student sheet.'
                  : 'New registrations bind directly to their Department and Section placement.'}
              </small>
            </div>
            <div className="row wrap">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setBulk(!bulk);
                  setSheetPreview(null);
                  setSheetError(null);
                }}
              >
                <FileSpreadsheet size={15} /> {bulk ? 'Single student' : 'Bulk CSV registration'}
              </button>
              {bulk && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    downloadStudentCsv('student-registration-template.csv', [
                      ['name', 'pin', 'email', 'password', 'department', 'branch', 'semester', 'section', 'mobile', 'academicYear']
                    ])
                  }
                >
                  <Download size={15} /> Download CSV template
                </button>
              )}
            </div>
          </div>

          <Form
            key={String(bulk)}
            text={bulk ? 'Register students from sheet' : 'Register student'}
            submit={async form => {
              if (bulk) {
                const file = form.get('csv');
                if (!(file instanceof File) || !file.size || file.size > 1024 * 1024) {
                  throw new Error('Choose a CSV sheet file up to 1 MB');
                }
                const rows = parseStudentCsv(await file.text());
                const created = await api<{ id: string }[]>('/students/bulk', 'POST', {
                  students: rows,
                  sendCredentials: true
                });
                const skipped = Math.max(0, rows.length - created.length);
                setBulkResultMsg(
                  `Registered ${created.length} student${created.length === 1 ? '' : 's'}${skipped ? ` (skipped ${skipped} duplicate${skipped === 1 ? '' : 's'})` : ''}. Welcome & verification emails sent via SMTP when configured.`
                );
                setSheetPreview(null);
                setSheetError(null);
                await Promise.all([students.refetch(), departments.refetch()]);
                return;
              }
              const singleRes = await api<{ emailSent?: boolean; emailError?: string }>('/students', 'POST', {
                ...Object.fromEntries(form),
                sendCredentials: true
              });
              setBulkResultMsg(
                singleRes.emailSent
                  ? 'Student registered and credentials + verification email sent.'
                  : singleRes.emailError
                    ? `Student registered, but email could not be sent: ${singleRes.emailError}`
                    : 'Student registered.'
              );
              setSinglePin('');
              await students.refetch();
            }}
          >
            {!bulk && bulkResultMsg && <small className="success">{bulkResultMsg}</small>}
            {bulk ? (
              <div className="stack">
                {bulkResultMsg && <small className="success">{bulkResultMsg}</small>}
                <label>
                  Student CSV sheet (up to 500 students — department, branch, semester & section taken from sheet)
                  <input
                    name="csv"
                    type="file"
                    accept=".csv,text/csv"
                    required
                    onChange={async event => {
                      const file = event.target.files?.[0];
                      if (!file) {
                        setSheetPreview(null);
                        setSheetError(null);
                        return;
                      }
                      try {
                        if (file.size > 1024 * 1024) {
                          throw new Error('Choose a CSV sheet file up to 1 MB');
                        }
                        const parsed = parseStudentCsv(await file.text());
                        setSheetPreview({ fileName: file.name, rows: parsed });
                        setSheetError(null);
                      } catch (err) {
                        setSheetPreview(null);
                        setSheetError(err instanceof Error ? err.message : 'Unable to read CSV sheet');
                      }
                    }}
                  />
                </label>
                <small className="muted">
                  Columns: <code>name</code>, <code>pin</code>, <code>email</code>, <code>password</code>, <code>department</code>, <code>branch</code>, <code>semester</code>, <code>section</code>, <code>mobile</code>, <code>academicYear</code>. Missing branches or sections inside an authorized department are created automatically.
                </small>
                {sheetError && <small style={{ color: 'var(--danger, #c62828)' }}>{sheetError}</small>}
                {sheetPreview && (
                  <div className="inset stack" style={{ gap: 6 }}>
                    <strong>
                      {sheetPreview.rows.length} student{sheetPreview.rows.length === 1 ? '' : 's'} ready from {sheetPreview.fileName}
                    </strong>
                    <small className="muted">
                      {[
                        sheetPreview.rows.some(r => r.department)
                          ? `Departments: ${[...new Set(sheetPreview.rows.map(r => r.department).filter(Boolean))].join(', ')}`
                          : null,
                        sheetPreview.rows.some(r => r.branch)
                          ? `Branches: ${[...new Set(sheetPreview.rows.map(r => r.branch).filter(Boolean))].join(', ')}`
                          : null,
                        sheetPreview.rows.some(r => r.semester)
                          ? `Semesters: ${[...new Set(sheetPreview.rows.map(r => r.semester).filter(Boolean))].join(', ')}`
                          : null,
                        sheetPreview.rows.some(r => r.section)
                          ? `Sections: ${[...new Set(sheetPreview.rows.map(r => r.section).filter(Boolean))].join(', ')}`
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
                <div className="academic-create-grid">
                  <Field name="name" title="Student name (letters only)" />
                  <label>
                    College PIN (e.g. 24295-AI-001)
                    <input
                      name="pin"
                      required
                      placeholder="24295-AI-001"
                      value={singlePin}
                      onChange={e => setSinglePin(e.target.value)}
                    />
                  </label>
                  <Field name="email" title="Registered email" type="email" />
                  <Field name="password" title="Initial password (8 characters minimum)" type="password" />
                  <Field name="mobile" title="Mobile number (optional)" type="tel" placeholder="+919876543210" required={false} />
                </div>
                <div className="academic-create-grid">
                  <label>
                    Department
                    <select
                      required
                      name="departmentId"
                      value={departmentId}
                      onChange={event => {
                        setDepartmentId(event.target.value);
                        setBranchId('');
                      }}
                    >
                      <option value="">Select department</option>
                      {departments.data?.map(d => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Branch
                    <select value={branchId} onChange={event => setBranchId(event.target.value)}>
                      <option value="">Select branch</option>
                      {branches.map(branch => (
                        <option key={branch.id} value={branch.id}>
                          {branch.parentId ? branches.find(parent => parent.id === branch.parentId)?.name + ' / ' + branch.name : branch.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Section
                    <select key={branchId} name="sectionId" required={Boolean(branchId)}>
                      <option value="">Select section</option>
                      {sections.map(section => (
                        <option key={section.id} value={section.id}>
                          {section.semester} / {section.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}
          </Form>
          <ErrorMessage error={departments.error} />
        </section>

        <section className="panel stack">
          <div className="panel-head">
            <div>
              <h3>Student directory ({shown.length})</h3>
              <small className="muted">Sorted naturally by student PIN. Click a PIN to open full academic record or inspect analytics.</small>
            </div>
            <div className="row wrap">
              <Link className="secondary" to="/students/analytics">
                <BarChart3 size={15} /> Open Analytics
              </Link>
              <button
                className="secondary"
                disabled={!shown.length}
                onClick={() =>
                  downloadStudentCsv('students.csv', [
                    ['Name', 'PIN', 'Email', 'Mobile', 'Department', 'Branch', 'Semester', 'Section', 'Status'],
                    ...shown.map(student => [
                      student.name,
                      student.pin ?? '',
                      student.email,
                      student.mobile ?? '',
                      student.department?.name ?? '',
                      student.section?.branch.name ?? '',
                      student.section?.semester ?? '',
                      student.section?.name ?? '',
                      student.active ? 'Active' : 'Inactive'
                    ])
                  ])
                }
              >
                <Download size={15} /> Export displayed students
              </button>
            </div>
          </div>

          <div className="filter-bar">
            <label style={{ flex: '1 1 250px' }}>
              <span className="row">
                <Search size={14} /> Search by name, PIN or email
              </span>
              <input value={search} placeholder="Search name, PIN, email or branch..." onChange={e => setSearch(e.target.value)} />
            </label>
            <label>
              <span className="row">
                <Filter size={14} /> Section
              </span>
              <select value={filterSection} onChange={event => setFilterSection(event.target.value)}>
                <option value="">All sections</option>
                {allSections.map(section => (
                  <option key={section.id} value={section.id}>
                    {section.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Status / placement</span>
              <select value={statusFilter} onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}>
                <option value="all">All students</option>
                <option value="active">Active accounts</option>
                <option value="inactive">Inactive accounts</option>
                <option value="unassigned">Unassigned section</option>
              </select>
            </label>
          </div>

          <ErrorMessage error={students.error} />
          {editStatusMsg && (
            <div className={editStatusMsg.ok ? 'banner success' : 'banner warning'} role="status">
              <small>{editStatusMsg.text}</small>
            </div>
          )}
          {students.isPending && <Loading />}

          {administrator && editingStudent && (
            <div className="inset stack" style={{ border: '1px solid var(--accent)' }}>
              <div className="panel-head" style={{ marginBottom: 0 }}>
                <div>
                  <strong>Edit student: {editingStudent.name}</strong>
                  <small className="muted" style={{ display: 'block' }}>{editingStudent.email}</small>
                </div>
                <button type="button" className="ghost" onClick={() => setEditingStudent(null)}>
                  <X size={16} /> Close
                </button>
              </div>
              <Form
                key={editingStudent.id}
                reset={false}
                text="Save student changes"
                submit={async form => {
                  const pw = String(form.get('password') ?? '').trim();
                  const nextEmail = String(form.get('email') ?? '').trim();
                  const res = await api<{ emailSent?: boolean; emailError?: string }>('/admin/users/' + editingStudent.id, 'PATCH', {
                    name: String(form.get('name') ?? '').trim(),
                    email: nextEmail,
                    pin: String(form.get('pin') ?? '').trim() || null,
                    mobile: String(form.get('mobile') ?? '').trim() || null,
                    departmentId: String(form.get('departmentId') ?? '').trim() || null,
                    sectionId: String(form.get('sectionId') ?? '').trim() || null,
                    sendUpdateEmail: editSendEmail,
                    ...(pw ? { password: pw } : {})
                  });
                  setEditStatusMsg(
                    editSendEmail
                      ? res.emailSent
                        ? { ok: true, text: `Student updated and notification email sent to ${nextEmail}.` }
                        : { ok: false, text: res.emailError ? `Student updated, but email failed: ${res.emailError}` : 'Student updated (no changed fields required an email).' }
                      : { ok: true, text: `Student updated for ${nextEmail}.` }
                  );
                  setEditingStudent(null);
                  await students.refetch();
                }}
              >
                <div className="academic-create-grid">
                  <Field name="name" title="Full name" defaultValue={editingStudent.name} />
                  <Field name="pin" title="Student PIN" defaultValue={editingStudent.pin ?? ''} required={false} />
                  <Field name="email" title="Email" type="email" defaultValue={editingStudent.email} />
                  <Field name="mobile" title="Mobile (optional)" defaultValue={editingStudent.mobile ?? ''} required={false} />
                </div>
                <div className="academic-create-grid">
                  <label>
                    Department
                    <select
                      name="departmentId"
                      value={editDeptId}
                      onChange={e => setEditDeptId(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {departments.data?.map(d => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Section
                    <select key={editDeptId} name="sectionId" defaultValue={editingStudent.sectionId ?? ''}>
                      <option value="">Unassigned</option>
                      {departments.data
                        ?.filter(d => !editDeptId || d.id === editDeptId)
                        .flatMap(d =>
                          d.branches.flatMap(b =>
                            b.sections.map(s => (
                              <option key={s.id} value={s.id}>
                                {d.name} / {b.name} / {s.semester} / {s.name}
                              </option>
                            ))
                          )
                        )}
                    </select>
                  </label>
                  <Field name="password" title="Reset password (leave blank to keep)" type="password" required={false} />
                </div>
                <label className="inline" style={{ gap: 8, fontSize: 13 }}>
                  <input type="checkbox" checked={editSendEmail} onChange={e => setEditSendEmail(e.target.checked)} />
                  <span>Send updated account details email to student</span>
                </label>
              </Form>
            </div>
          )}

          {students.isSuccess &&
            (shown.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>PIN</th>
                      <th>Student</th>
                      <th>Department</th>
                      <th>Section placement</th>
                      <th>Courses & notes</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(u => (
                      <tr key={u.id}>
                        <td>
                          <Link className="pin-badge" to={`/students/${encodeURIComponent(u.id)}/profile`}>
                            {u.pin || 'NO-PIN'}
                          </Link>
                        </td>
                        <td>
                          <Link className="text-link" to={'/students/analytics?student=' + encodeURIComponent(u.id)}>
                            {u.name}
                          </Link>
                          <small>{u.email}</small>
                        </td>
                        <td>{u.department?.name || '—'}</td>
                        <td>
                          {u.section ? (
                            <Link className="pill" to={`/sections/${u.section.id}/students`}>
                              {u.section.branch.name} · {u.section.name}
                            </Link>
                          ) : (
                            <span className="badge-muted">Unassigned</span>
                          )}
                        </td>
                        <td>
                          {u._count ? `${u._count.enrollments} courses · ${u._count.physicalSubmissions} verified` : '—'}
                        </td>
                        <td>
                          <span className={u.active ? 'pill verified-pill' : 'badge-muted'}>
                            {u.active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td>
                          <div className="row wrap">
                            <Link className="ghost" to={`/students/${encodeURIComponent(u.id)}/profile`}>
                              Profile
                            </Link>
                            <Link className="ghost" to={`/students/analytics?student=${encodeURIComponent(u.id)}`}>
                              Analytics
                            </Link>
                            {administrator && (
                              <>
                                <button
                                  type="button"
                                  className="ghost"
                                  onClick={() => {
                                    setEditingStudent(u);
                                    setEditDeptId(u.department?.id ?? '');
                                  }}
                                >
                                  <Edit3 size={14} /> Edit
                                </button>
                                <Action
                                  className="secondary"
                                  run={async () => {
                                    if (u.active && !window.confirm('Deactivate this student and end their sessions?')) return;
                                    await api('/admin/users/' + u.id, 'PATCH', { active: !u.active });
                                    await students.refetch();
                                  }}
                                >
                                  {u.active ? 'Deactivate' : 'Activate'}
                                </Action>
                                <Action
                                  className="ghost"
                                  run={async () => {
                                    if (!window.confirm(`Permanently delete student ${u.name} (${u.pin || u.email})? This removes their enrollments, submissions, and records.`)) return;
                                    await api('/admin/users/' + u.id, 'DELETE');
                                    if (editingStudent?.id === u.id) setEditingStudent(null);
                                    await students.refetch();
                                  }}
                                >
                                  <Trash2 size={14} /> Delete
                                </Action>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No students match your filters" />
            ))}
        </section>
      </div>
    </>
  );
}
