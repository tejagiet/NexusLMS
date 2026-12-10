import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BellRing, BookCheck, BookOpen, CalendarDays, CheckCircle2, ClipboardCheck, Download, FileCheck2, Layers, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { academicDate, api, downloadReport, label } from './api';
import type { Daily, Monitor, MonitoringSummary, PhysicalHistory, StudentAlert } from './types';
import { Action, Empty, ErrorMessage, Form, Loading, PageTitle } from './ui';

const ALL_STATUSES = [
  'Learning Pending',
  'Learning Completed',
  'Physical Notes Pending',
  'Physical Notes Received',
  'Under Verification',
  'Corrections Required',
  'Resubmission Required',
  'Faculty Verified',
  'Overdue',
  'Exempted'
] as const;

const FACULTY_ACTIONS = [
  { value: 'RECEIVED', label: 'Mark Physical Notes Received' },
  { value: 'UNDER_VERIFICATION', label: 'Move to Under Verification' },
  { value: 'CORRECTIONS_REQUIRED', label: 'Request Corrections' },
  { value: 'RESUBMISSION_REQUIRED', label: 'Reject for Rewrite (Resubmission Required)' },
  { value: 'VERIFIED', label: 'Approve & Verify Physical Notes' },
  { value: 'EXEMPTED', label: 'Exempt Submission' }
] as const;

function formatIST(value?: string | null) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST';
}

function ReviewHistory({ history }: { history?: PhysicalHistory[] }) {
  if (!history?.length) return null;
  return (
    <details>
      <summary>Physical review history ({history.length})</summary>
      {history.map(item => (
        <div className="inset" key={item.id}>
          <strong>{label(item.newStatus)}</strong>{' '}
          <span className="muted">
            {formatIST(item.createdAt)}
            {item.faculty ? ` · ${item.faculty.name}` : ''}
          </span>
          {item.remarks && <p className="preserve">Remarks: {item.remarks}</p>}
          {item.correctionsRequired && <p className="preserve">Corrections required: {item.correctionsRequired}</p>}
        </div>
      ))}
    </details>
  );
}

export function DailyLearning() {
  const [date, setDate] = useState(academicDate);
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['daily', date], queryFn: () => api<Daily[]>('/daily-learning/progress?date=' + date) });
  const alerts = useQuery({ queryKey: ['daily-alerts', date], queryFn: () => api<StudentAlert[]>('/daily-learning/notifications?date=' + date) });
  const refresh = () => Promise.all([query.refetch(), alerts.refetch(), client.invalidateQueries({ queryKey: ['daily'] })]);

  return (
    <>
      <div className="section-head">
        <PageTitle
          tag="Academic requirements"
          title="Daily learning & physical notes"
          description="Watch assigned lectures, complete learning activities, and submit your handwritten physical notebook to faculty for verification."
        />
        <label className="date-label">
          <CalendarDays size={17} /> Academic date
          <input aria-label="Academic date" type="date" value={date} onChange={event => setDate(event.target.value || academicDate())} />
        </label>
      </div>

      <ErrorMessage error={query.error || alerts.error} />
      {alerts.data && alerts.data.length > 0 && (
        <section className="panel alert-stack" aria-label="Daily notifications">
          <h3><BellRing size={17} /> Submission & verification updates</h3>
          {alerts.data.map(alert => (
            <div className="inset" key={alert.id}>
              <strong>{alert.title}</strong>
              <p className="preserve">{alert.message}</p>
            </div>
          ))}
        </section>
      )}

      {query.isPending && <Loading />}
      {query.isSuccess && !query.data.length && <Empty title="No daily learning assigned for this date" />}

      <div className="stack">
        {query.data?.map(task => {
          const sub = task.physicalSubmission;
          return (
            <article className="panel" key={task.id}>
              <div className="section-head">
                <div>
                  <span className="eyebrow">{task.course.subjectCode} · {task.course.title} · {task.unit || 'Unit 1'}</span>
                  <h3>{task.topic}</h3>
                </div>
                <div className="inline badge-row">
                  <span className="pill">{task.learningStatus}</span>
                  <span className="pill">{task.status}</span>
                  {task.dailyCompleted && <span className="pill verified-pill">Daily Academic Completed</span>}
                </div>
              </div>

              <p className="preserve">{task.objectives}</p>
              <p className="muted">Due {formatIST(task.deadline)}</p>

              <div className="inset">
                <strong>Required video lectures ({task.videoCompletionPercent}% complete)</strong>
                <div className="meter" aria-label={`Video completion ${task.videoCompletionPercent}%`}>
                  <div style={{ width: `${task.videoCompletionPercent}%` }} />
                </div>
                <ul>
                  {task.lessons.map(lesson => (
                    <li key={lesson.id} className="inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                      <span>{lesson.title} ({lesson.unit}) · {lesson.progress[0]?.completed ? 'Completed' : 'Pending'}</span>
                      {!lesson.progress[0]?.completed && (
                        <Action
                          className="secondary"
                          run={async () => {
                            await api('/learning/lessons/' + lesson.id + '/complete', 'POST', { completed: true });
                            await refresh();
                          }}
                        >
                          <CheckCircle2 size={14} /> Mark completed
                        </Action>
                      )}
                    </li>
                  ))}
                </ul>
                <Link className="text-link" to={'/courses/' + task.courseId}>
                  Open course videos <ArrowRight size={15} />
                </Link>
              </div>

              <div className="inset">
                <strong>Required learning activities</strong>
                <p className="preserve">{task.requiredActivities}</p>
                {task.activitiesCompleted ? (
                  <p className="success"><CheckCircle2 size={15} /> Learning activity completed ({formatIST(task.activityCompletedAt)})</p>
                ) : (
                  <Action
                    className="secondary"
                    run={async () => {
                      await api('/daily-learning/requirements/' + task.id + '/complete-activity', 'POST');
                      await refresh();
                    }}
                  >
                    Mark learning activity completed
                  </Action>
                )}
              </div>

              <div className="inset">
                <strong>Physical notebook submission & faculty verification</strong>
                <p className="muted">
                  Prepare handwritten notes in your physical notebook and submit it to your assigned faculty. Only authorized faculty can record receipt and verify physical submissions.
                </p>
                <div className="meta-grid">
                  <div><small>Physical submission status</small><strong>{task.physicalStatus}</strong></div>
                  <div><small>Faculty verification status</small><strong>{task.verificationStatus}</strong></div>
                  <div><small>Received timestamp</small><strong>{formatIST(sub?.receivedAt)}</strong></div>
                  <div><small>Verified timestamp</small><strong>{formatIST(sub?.verifiedAt)}</strong></div>
                </div>
                {sub?.faculty && <p className="muted">Reviewed by: {sub.faculty.name}</p>}
                {sub?.remarks && <p className="preserve">Faculty remarks: {sub.remarks}</p>}
                {sub?.correctionsRequired && <p className="error preserve">Corrections required: {sub.correctionsRequired}</p>}
                <ReviewHistory history={sub?.history} />
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

type MonitoringCourseSummary = {
  id: string;
  title: string;
  subjectCode: string;
  category: string;
  status: string;
  owner: { id: string; name: string };
  department: { id: string; code: string; name: string } | null;
  sectionsCount: number;
  registeredCount: number;
  requirementsCount: number;
};

type MonitoringSectionStudent = {
  id: string;
  name: string;
  pin: string | null;
  email: string;
  active: boolean;
  lessonsCompleted: number;
  totalLessons: number;
  videoPct: number;
  physicalSubmission: {
    id: string;
    status: string;
    submissionStatus: string;
    academicDate: string;
    receivedAt: string | null;
    verifiedAt: string | null;
    remarks: string | null;
    correctionsRequired: string | null;
  } | null;
};

type MonitoringCoursesPayload = {
  courses: MonitoringCourseSummary[];
  selectedCourse: {
    id: string;
    title: string;
    subjectCode: string;
    status: string;
    sections: {
      id: string;
      name: string;
      semester: string;
      branchName: string;
      registeredCount: number;
      students: MonitoringSectionStudent[];
    }[];
  } | null;
};

export const monitoringEndpoint = (role: string) =>
  role === 'HOD' ? 'department' : ['VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN'].includes(role) ? 'institution' : 'faculty';

export function Monitoring({ role }: { role: string }) {
  const [date, setDate] = useState(academicDate);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<string>('RECEIVED');
  const [bulkRemarks, setBulkRemarks] = useState('');
  const [bulkCorrections, setBulkCorrections] = useState('');
  const [bulkMessage, setBulkMessage] = useState('');
  const [bulkError, setBulkError] = useState<unknown>();

  const endpoint = monitoringEndpoint(role);
  const canVerify = ['LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL'].includes(role);
  const isAuthority = ['HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN'].includes(role);

  const coursesQuery = useQuery({
    queryKey: ['monitor-courses', role, date, courseFilter],
    queryFn: () =>
      api<MonitoringCoursesPayload>(
        '/monitoring/courses?date=' + date + (courseFilter ? '&courseId=' + encodeURIComponent(courseFilter) : '')
      )
  });
  const query = useQuery({
    queryKey: ['monitor', endpoint, date, courseFilter],
    queryFn: () =>
      api<Monitor[]>(
        '/monitoring/' + endpoint + '?date=' + date + (courseFilter ? '&courseId=' + encodeURIComponent(courseFilter) : '')
      )
  });
  const summaryQuery = useQuery({ queryKey: ['monitor-summary', role, date], queryFn: () => api<MonitoringSummary>('/monitoring/summary?date=' + date) });

  const refreshAll = () => Promise.all([coursesQuery.refetch(), query.refetch(), summaryQuery.refetch()]);

  const availableCourses = coursesQuery.data?.courses ?? [];
  const activeCourseDetail = coursesQuery.data?.selectedCourse ?? null;
  const courseSections = activeCourseDetail?.sections ?? [];
  const activeSectionDetail = sectionFilter
    ? courseSections.filter(sec => sec.id === sectionFilter)
    : courseSections;

  const registeredStudentsInView = activeSectionDetail.flatMap(sec =>
    sec.students
      .filter(s =>
        !search.trim() ||
        [s.name, s.pin ?? '', s.email, sec.name, sec.branchName].join(' ').toLowerCase().includes(search.trim().toLowerCase())
      )
      .map(s => ({ ...s, section: sec }))
  );

  const rows = query.data?.filter(row => {
    const matchesSearch = [row.student.name, row.student.pin ?? '', row.course, row.unit, row.topic, row.status, row.physicalStatus, row.section?.name ?? '']
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase());
    const matchesCourse = !courseFilter || row.courseId === courseFilter;
    const matchesSection = !sectionFilter || (sectionFilter === 'unassigned' ? !row.section : row.section?.id === sectionFilter);
    const matchesStatus = !statusFilter
      || row.status === statusFilter
      || row.learningStatus === statusFilter
      || row.physicalStatus === statusFilter;
    return matchesSearch && matchesCourse && matchesSection && matchesStatus;
  });

  const rowKey = (row: Monitor) => `${row.requirementId}::${row.student.id}`;
  const allVisibleKeys = rows?.map(rowKey) ?? [];
  const allSelected = allVisibleKeys.length > 0 && allVisibleKeys.every(key => selected.includes(key));

  async function runBulkVerify() {
    setBulkError(undefined);
    setBulkMessage('');
    const items = selected
      .map(key => {
        const [requirementId, studentId] = key.split('::');
        return { requirementId, studentId };
      })
      .filter(item => item.requirementId && item.studentId);
    if (!items.length) return;
    try {
      const result = await api<{ updatedCount: number; skipped: { reason: string }[] }>('/physical-notes/bulk-verify', 'POST', {
        items,
        status: bulkStatus,
        remarks: bulkRemarks,
        correctionsRequired: bulkCorrections
      });
      setBulkMessage(
        `Updated ${result.updatedCount} physical submission(s).` +
          (result.skipped.length ? ` Skipped ${result.skipped.length}: ${result.skipped[0].reason}` : '')
      );
      setSelected([]);
      await refreshAll();
    } catch (error) {
      setBulkError(error);
    }
  }

  const summary = summaryQuery.data;

  return (
    <>
      <div className="section-head">
        <PageTitle
          tag="Academic oversight"
          title="Physical notes verification & monitoring"
          description="Verify physical student notebooks individually or in bulk, track video and activity completion, and monitor institutional progress."
        />
        <Action className="secondary" run={() => downloadReport(date)}>
          <Download size={17} /> Export CSV
        </Action>
      </div>

      {summary && (
        <section className="stack" aria-label="Monitoring summary">
          <div className="stats monitor-stats">
            <article className="stat"><span><BookCheck size={18} /></span><strong>{summary.learningCompletionRate}%</strong><small>Daily learning completed ({summary.learningCompletedCount}/{summary.totalRecords})</small></article>
            <article className="stat"><span><ClipboardCheck size={18} /></span><strong>{summary.physicalSubmissionRate}%</strong><small>Physical submission rate ({summary.physicalSubmittedCount}/{summary.totalRecords})</small></article>
            <article className="stat"><span><FileCheck2 size={18} /></span><strong>{summary.pendingVerificationCount}</strong><small>Pending verification · {summary.pendingSubmissionsCount} pending submit</small></article>
            <article className="stat"><span><CheckCircle2 size={18} /></span><strong>{summary.verifiedCount}</strong><small>Faculty verified · {summary.correctionsAndResubmissionsCount} corrections</small></article>
          </div>

          {isAuthority && summary.departments.length > 0 && (
            <section className="panel">
              <h3>Department-wise academic progress</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Department</th>
                      <th>Records</th>
                      <th>Learning completion</th>
                      <th>Submission rate</th>
                      <th>Pending submissions</th>
                      <th>Pending verification</th>
                      <th>Verified</th>
                      <th>Corrections / resubmissions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.departments.map(dept => (
                      <tr key={dept.departmentId}>
                        <td>{dept.name} ({dept.code})</td>
                        <td>{dept.total}</td>
                        <td>{dept.learningCompletionRate}% ({dept.learningCompleted})</td>
                        <td>{dept.submissionRate}% ({dept.submitted})</td>
                        <td>{dept.pendingSubmissions}</td>
                        <td>{dept.pendingVerification}</td>
                        <td>{dept.verified}</td>
                        <td>{dept.correctionsAndResubmissions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </section>
      )}

      <section className="panel stack" aria-label="Courses and sections explorer">
        <div className="panel-head">
          <div>
            <h3><BookOpen size={18} /> Faculty Courses & Assigned Sections ({availableCourses.length})</h3>
            <small className="muted">Select a course to view its assigned sections and every student registered for it.</small>
          </div>
          {courseFilter && (
            <button className="secondary" onClick={() => { setCourseFilter(''); setSectionFilter(''); }}>
              Show all courses
            </button>
          )}
        </div>

        <ErrorMessage error={coursesQuery.error} />
        {coursesQuery.isPending && <Loading />}
        {coursesQuery.isSuccess && !availableCourses.length && (
          <Empty title="No courses in your faculty scope">Create or get mapped to a course to verify physical notebooks.</Empty>
        )}

        {availableCourses.length > 0 && (
          <div className="cards">
            {availableCourses.map(c => {
              const isSelected = (courseFilter || activeCourseDetail?.id) === c.id;
              return (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => {
                    setCourseFilter(c.id);
                    setSectionFilter('');
                  }}
                  className="card"
                  style={{
                    textAlign: 'left',
                    borderColor: isSelected ? 'var(--accent)' : undefined,
                    background: isSelected ? 'var(--pale)' : undefined
                  }}
                >
                  <div className="panel-head" style={{ marginBottom: 0 }}>
                    <span className="eyebrow">{c.subjectCode}</span>
                    <span className="pill">{label(c.status)}</span>
                  </div>
                  <strong>{c.title}</strong>
                  <small className="muted">
                    {c.registeredCount} registered · {c.sectionsCount} section(s) · {c.owner.name}
                  </small>
                </button>
              );
            })}
          </div>
        )}

        {activeCourseDetail && (
          <div className="inset stack">
            <div className="panel-head" style={{ marginBottom: 0 }}>
              <div>
                <strong>
                  <Layers size={15} /> {activeCourseDetail.subjectCode} — {activeCourseDetail.title}: Sections & Registered Students
                </strong>
                <small className="muted" style={{ display: 'block' }}>
                  {courseSections.length} section(s) · {registeredStudentsInView.length} student(s) matching filters
                </small>
              </div>
              <Link className="secondary" to={`/courses/${activeCourseDetail.id}`}>
                Open Course <ArrowRight size={14} />
              </Link>
            </div>

            <div className="row wrap">
              <button
                type="button"
                className={sectionFilter === '' ? 'primary' : 'ghost'}
                onClick={() => setSectionFilter('')}
              >
                All sections ({courseSections.reduce((sum, sec) => sum + sec.registeredCount, 0)})
              </button>
              {courseSections.map(sec => (
                <button
                  type="button"
                  key={sec.id}
                  className={sectionFilter === sec.id ? 'primary' : 'ghost'}
                  onClick={() => setSectionFilter(sec.id)}
                >
                  {sec.branchName} · {sec.name} ({sec.registeredCount})
                </button>
              ))}
            </div>

            {registeredStudentsInView.length > 0 ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>PIN</th>
                      <th>Registered Student</th>
                      <th>Section</th>
                      <th>Lessons / Video %</th>
                      <th>Physical Note Status ({date})</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {registeredStudentsInView.map(st => (
                      <tr key={`${st.section.id}-${st.id}`}>
                        <td>
                          <Link className="pin-badge" to={`/students/${encodeURIComponent(st.id)}/profile`}>
                            {st.pin || 'NO-PIN'}
                          </Link>
                        </td>
                        <td>
                          <strong>{st.name}</strong>
                          <small style={{ display: 'block' }}>{st.email}</small>
                        </td>
                        <td>
                          {st.section.id !== 'unassigned' ? (
                            <Link className="pill" to={`/sections/${st.section.id}/physical-notes`}>
                              {st.section.branchName} · {st.section.name}
                            </Link>
                          ) : (
                            <span className="badge-muted">Unassigned</span>
                          )}
                        </td>
                        <td>
                          {st.lessonsCompleted} / {st.totalLessons} ({st.videoPct}%)
                        </td>
                        <td>
                          {st.physicalSubmission ? (
                            <span className="pill">{label(st.physicalSubmission.submissionStatus || st.physicalSubmission.status)}</span>
                          ) : (
                            <span className="badge-muted">Not submitted on {date}</span>
                          )}
                        </td>
                        <td>
                          <div className="row wrap">
                            <Link className="ghost" to={`/students/${encodeURIComponent(st.id)}/profile`}>
                              <Users size={13} /> Profile
                            </Link>
                            {st.section.id !== 'unassigned' && (
                              <Link className="ghost" to={`/sections/${st.section.id}/evaluation-register`}>
                                Eval Register
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">No students registered in the selected section yet. Enroll students from Manage course or the Section Workspace.</p>
            )}
          </div>
        )}
      </section>

      <div className="toolbar">
        <input
          value={search}
          onChange={event => setSearch(event.target.value)}
          aria-label="Filter activity"
          placeholder="Search student, PIN, section, course, unit or topic"
        />
        <select
          aria-label="Filter by course"
          value={courseFilter}
          onChange={event => {
            setCourseFilter(event.target.value);
            setSectionFilter('');
          }}
        >
          <option value="">All courses</option>
          {availableCourses.map(c => (
            <option key={c.id} value={c.id}>
              {c.subjectCode} — {c.title}
            </option>
          ))}
        </select>
        <select aria-label="Filter by section" value={sectionFilter} onChange={event => setSectionFilter(event.target.value)}>
          <option value="">All sections</option>
          {courseSections.map(sec => (
            <option key={sec.id} value={sec.id}>
              {sec.branchName} · {sec.name} ({sec.semester})
            </option>
          ))}
        </select>
        <select aria-label="Filter by status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
          <option value="">All statuses</option>
          {ALL_STATUSES.map(status => <option key={status} value={status}>{status}</option>)}
        </select>
        <input
          type="date"
          aria-label="Academic date"
          value={date}
          onChange={event => setDate(event.target.value || academicDate())}
        />
      </div>

      {canVerify && rows && rows.length > 0 && (
        <section className="panel bulk-panel" aria-label="Bulk physical notes verification">
          <div className="section-head">
            <label className="check">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={event => setSelected(event.target.checked ? allVisibleKeys : [])}
              />
              Select all visible ({selected.length} selected)
            </label>
          </div>
          <div className="form-row">
            <label>
              Bulk verification action
              <select value={bulkStatus} onChange={event => setBulkStatus(event.target.value)}>
                {FACULTY_ACTIONS.map(action => <option key={action.value} value={action.value}>{action.label}</option>)}
              </select>
            </label>
            <label>
              Bulk faculty remarks
              <input value={bulkRemarks} onChange={event => setBulkRemarks(event.target.value)} placeholder="Optional remarks for selected notebooks" />
            </label>
          </div>
          {(bulkStatus === 'CORRECTIONS_REQUIRED' || bulkStatus === 'RESUBMISSION_REQUIRED') && (
            <label>
              Corrections required
              <input value={bulkCorrections} onChange={event => setBulkCorrections(event.target.value)} placeholder="Specify corrections needed in physical notebooks" />
            </label>
          )}
          <div className="inline">
            <Action run={runBulkVerify}>Apply to selected ({selected.length})</Action>
          </div>
          <ErrorMessage error={bulkError} />
          {bulkMessage && <p className="success" role="status">{bulkMessage}</p>}
        </section>
      )}

      <ErrorMessage error={query.error || summaryQuery.error} />
      {query.isPending && <Loading />}
      {query.isSuccess && !rows?.length && <Empty title="No matching learning or physical submission records" />}

      <div className="stack">
        {rows?.map(row => {
          const key = rowKey(row);
          const sub = row.physicalSubmission;
          return (
            <article className="panel" key={key}>
              <div className="section-head">
                <div className="inline">
                  {canVerify && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.student.name}`}
                      checked={selected.includes(key)}
                      onChange={event => setSelected(prev => event.target.checked ? [...prev, key] : prev.filter(item => item !== key))}
                    />
                  )}
                  <div>
                    <h3>{row.student.name} {row.student.pin ? `(${row.student.pin})` : ''}</h3>
                    <span className="muted">
                      {row.subjectCode} · {row.course}
                      {row.section ? ` · ${row.section.branch.name} ${row.section.name}` : ''}
                      {' · '}{row.unit || 'Unit 1'} · {row.topic} · {row.date}
                    </span>
                  </div>
                </div>
                <div className="inline badge-row">
                  <span className="pill">{row.learningStatus}</span>
                  <span className="pill">{row.status}</span>
                  {row.dailyCompleted && <span className="pill verified-pill">Daily Completed</span>}
                </div>
              </div>

              <div className="meta-grid">
                <div>
                  <small>Video completion</small>
                  <strong>{row.videoCompletionPercent}% ({row.videoComplete ? 'Completed' : 'Incomplete'})</strong>
                  <div className="meter"><div style={{ width: `${row.videoCompletionPercent}%` }} /></div>
                </div>
                <div>
                  <small>Required learning activities</small>
                  <strong>{row.activitiesCompleted ? 'Completed' : 'Pending'}</strong>
                  <small className="preserve">{row.requiredActivities}</small>
                </div>
                <div>
                  <small>Physical submission status</small>
                  <strong>{row.physicalStatus}</strong>
                  <small>Received: {formatIST(sub?.receivedAt)}</small>
                </div>
                <div>
                  <small>Faculty verification status</small>
                  <strong>{row.verificationStatus}</strong>
                  <small>Verified: {formatIST(sub?.verifiedAt)}</small>
                </div>
              </div>

              {sub?.remarks && <p className="preserve">Faculty remarks: {sub.remarks}</p>}
              {sub?.correctionsRequired && <p className="error preserve">Corrections required: {sub.correctionsRequired}</p>}
              <ReviewHistory history={sub?.history} />

              {canVerify && (
                <Form
                  text="Save verification"
                  reset={false}
                  submit={async form => {
                    await api('/physical-notes/verify', 'POST', {
                      requirementId: row.requirementId,
                      studentId: row.student.id,
                      status: form.get('status'),
                      remarks: form.get('remarks') ?? '',
                      correctionsRequired: form.get('correctionsRequired') ?? ''
                    });
                    await refreshAll();
                  }}
                >
                  <div className="form-row">
                    <label>
                      Update physical verification status
                      <select name="status" defaultValue={sub?.status && sub.status !== 'PENDING' ? sub.status : 'RECEIVED'}>
                        {FACULTY_ACTIONS.map(action => (
                          <option
                            key={action.value}
                            value={action.value}
                            disabled={action.value === 'VERIFIED' && (!row.learningComplete || !sub?.receivedAt)}
                          >
                            {action.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Faculty remarks
                      <input name="remarks" defaultValue={sub?.remarks ?? ''} placeholder="Add faculty verification remarks" />
                    </label>
                  </div>
                    <label>
                      Rewrite / corrections required (for rejection / correction statuses)
                      <textarea name="correctionsRequired" rows={2} defaultValue={sub?.correctionsRequired ?? ''} placeholder="Describe what must be rewritten or corrected in the notebook" />
                    </label>
                </Form>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
