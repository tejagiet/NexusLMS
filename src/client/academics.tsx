import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Award, BookOpen, Building2, CalendarDays, CheckCircle2, ClipboardList, Download, FileText, GraduationCap, Layers, RefreshCw, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAcademicContext } from './academic-context';
import { academicDate, api, downloadFile, label } from './api';
import { Action, Area, Empty, ErrorMessage, Field, Form, Loading, PageTitle } from './ui';

export type HierarchyTree = {
  institutions: { id: string; code: string; name: string; shortName: string }[];
  departments: {
    id: string; code: string; name: string;
    branches: {
      id: string; name: string; parentId: string | null;
      sections: {
        id: string; name: string; semester: string; active?: boolean;
        academicYear: { id: string; label: string } | null;
        yearOfStudy: { id: string; number: number; name: string } | null;
        semesterRef: { id: string; number: number; name: string } | null;
        classTeacherAssignments: { lecturer: { id: string; name: string; employeeId: string | null } }[];
        _count: { studentAssignments: number; sectionSubjects: number; subjectFacultyAssignments: number };
      }[];
    }[];
    subjects: { id: string; code: string; name: string; subjectType: string; maxMarks: number }[];
  }[];
  academicYears: {
    id: string; label: string; active: boolean;
    yearsOfStudy: { id: string; number: number; name: string; semesters: { id: string; number: number; name: string }[] }[];
  }[];
  evaluationPeriods: { id: string; name: string; scheduleType: string; startDate: string; endDate: string }[];
  categories: { id: string; code: string; name: string }[];
  schemes: { id: string; name: string; version: number; isDefault: boolean; components: { id: string; weight: number; maxMarks: number; category: { id: string; code: string; name: string } }[] }[];
  rankingConfigs: { id: string; name: string; method: string }[];
};

const SECTION_GROUPS = [
  { title: 'Section', tabs: [['overview', 'Overview'], ['students', 'Students'], ['class-teacher', 'Class Teacher'], ['subject-faculty', 'Subject Faculty']] },
  { title: 'Teaching', tabs: [['subjects', 'Subjects'], ['courses', 'Courses'], ['study-materials', 'Study Materials'], ['assignments', 'Assignments'], ['practicals', 'Practicals']] },
  { title: 'Assessment', tabs: [['physical-notes', 'Physical Notes'], ['evaluation-register', 'Evaluation Register'], ['marks-register', 'Marks Register'], ['academic-results', 'Academic Results']] },
  { title: 'Insights', tabs: [['rankings', 'Rankings'], ['leaderboard', 'Leaderboard'], ['announcements', 'Announcements'], ['reports', 'Reports']] }
] as const;

const NOTEBOOK_STATUSES = [
  'NOT_SUBMITTED',
  'RECEIVED',
  'UNDER_EVALUATION',
  'CORRECTIONS_REQUIRED',
  'RESUBMISSION_PENDING',
  'RESUBMITTED',
  'VERIFIED',
  'OVERDUE',
  'EXEMPTED'
] as const;

const NOTEBOOK_STATUS_LABELS: Record<string, string> = {
  NOT_SUBMITTED: 'Not Submitted',
  RECEIVED: 'Received',
  UNDER_EVALUATION: 'Under Verification',
  CORRECTIONS_REQUIRED: 'Corrections Required',
  RESUBMISSION_PENDING: 'Rejected · Rewrite Required',
  RESUBMITTED: 'Rewritten / Resubmitted',
  VERIFIED: 'Approved & Verified',
  OVERDUE: 'Overdue',
  EXEMPTED: 'Exempted'
};

function notebookStatusText(status?: string | null) {
  if (!status) return '—';
  return NOTEBOOK_STATUS_LABELS[status] ?? label(status);
}

export function AcademicExplorer({ role }: { role: string }) {
  const ctx = useAcademicContext();
  const navigate = useNavigate();
  const tree = useQuery({ queryKey: ['academics-tree'], queryFn: () => api<HierarchyTree>('/academics/tree') });
  const incomplete = useQuery({
    queryKey: ['academics-incomplete'],
    queryFn: () => api<{
      studentsWithoutSection: { id: string; name: string; pin: string | null }[];
      sectionsWithoutClassTeacher: { id: string; name: string; semester: string }[];
      coursesWithoutSubject: { id: string; title: string; subjectCode: string }[];
    }>('/academics/incomplete-mappings'),
    enabled: ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD'].includes(role)
  });

  const canManage = ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD'].includes(role);
  const departments = tree.data?.departments ?? [];
  const activeDept = departments.find(d => d.id === ctx.departmentId) ?? departments[0];
  const branches = activeDept?.branches ?? [];
  const activeBranch = branches.find(b => b.id === ctx.branchId) ?? branches[0];
  const sections = activeBranch?.sections ?? [];
  const years = tree.data?.academicYears ?? [];
  const activeYear = years.find(y => y.id === ctx.academicYearId) ?? years[0];
  const semesters = activeYear?.yearsOfStudy.flatMap(y => y.semesters.map(s => ({ ...s, yearName: y.name }))) ?? [];
  const allYearSemesters = years.flatMap(y =>
    y.yearsOfStudy.flatMap(yos => yos.semesters.map(s => ({ ...s, yearLabel: y.label, yearName: yos.name })))
  );

  const [promotingSectionId, setPromotingSectionId] = useState<string | null>(null);
  const [secPromoType, setSecPromoType] = useState<'NEXT_SEMESTER' | 'NEXT_YEAR' | 'CUSTOM'>('NEXT_SEMESTER');
  const [secTargetYearId, setSecTargetYearId] = useState('');
  const [secTargetSemId, setSecTargetSemId] = useState('');
  const [secPromoMode, setSecPromoMode] = useState<'rollover' | 'in_place'>('rollover');
  const [secKeepTeacher, setSecKeepTeacher] = useState(true);
  const [secArchiveOld, setSecArchiveOld] = useState(false);
  const [promoNotice, setPromoNotice] = useState('');
  const [promoError, setPromoError] = useState('');

  const [branchPromoId, setBranchPromoId] = useState('');
  const [branchPromoType, setBranchPromoType] = useState<'NEXT_SEMESTER' | 'NEXT_YEAR' | 'CUSTOM'>('NEXT_SEMESTER');
  const [branchSourceSemId, setBranchSourceSemId] = useState('');
  const [branchTargetYearId, setBranchTargetYearId] = useState('');
  const [branchTargetSemId, setBranchTargetSemId] = useState('');
  const [branchIncludeSubs, setBranchIncludeSubs] = useState(true);
  const [branchPromoMode, setBranchPromoMode] = useState<'rollover' | 'in_place'>('rollover');
  const [branchKeepTeacher, setBranchKeepTeacher] = useState(true);
  const [branchArchiveOld, setBranchArchiveOld] = useState(false);
  const [branchPromoResult, setBranchPromoResult] = useState<{
    branchName: string;
    promotedCount: number;
    totalStudentsMoved: number;
    promoted: { sectionName: string; fromSemester: string; toSemester: string; toAcademicYear: string; promotedStudentsCount: number }[];
    skipped: { sectionName: string; sourceSemester: string; reason: string }[];
  } | null>(null);

  return (
    <>
      <PageTitle
        tag="GIET Polytechnic College"
        title="Academic Management Explorer"
        description="Navigate Institutions, Departments, Branches, Academic Years, Semesters and Section Workspaces."
      />
      <ErrorMessage error={tree.error} />
      {tree.isPending && <Loading />}

      {tree.data && (
        <div className="stack">
          <section className="panel">
            <div className="section-head">
              <div>
                <span className="eyebrow">Hierarchy Context</span>
                <h3>{tree.data.institutions[0]?.name ?? 'GIET Polytechnic College'}</h3>
              </div>
              {ctx.sectionId && (
                <button className="primary" onClick={() => navigate(`/sections/${ctx.sectionId}/overview`)}>
                  Open Active Section Workspace <ArrowRight size={16} />
                </button>
              )}
            </div>
            <div className="form-row">
              <label>
                Department
                <select value={activeDept?.id ?? ''} onChange={e => ctx.setField('departmentId', e.target.value)}>
                  {departments.map(d => <option key={d.id} value={d.id}>{d.name} ({d.code})</option>)}
                </select>
              </label>
              <label>
                Branch
                <select value={activeBranch?.id ?? ''} onChange={e => ctx.setField('branchId', e.target.value)}>
                  <option value="">All branches in department</option>
                  {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
              <label>
                Academic Year
                <select value={activeYear?.id ?? ''} onChange={e => ctx.setField('academicYearId', e.target.value)}>
                  {years.map(y => <option key={y.id} value={y.id}>{y.label}</option>)}
                </select>
              </label>
              <label>
                Evaluation Period
                <select value={ctx.evaluationPeriodId || tree.data.evaluationPeriods[0]?.id || ''} onChange={e => ctx.setField('evaluationPeriodId', e.target.value)}>
                  {tree.data.evaluationPeriods.map(p => <option key={p.id} value={p.id}>{p.name} ({label(p.scheduleType)})</option>)}
                </select>
              </label>
            </div>
          </section>

          <section className="panel stack">
            <div className="panel-head" style={{ marginBottom: 0 }}>
              <h3>Sections in {activeBranch?.name ?? activeDept?.name ?? 'Department'}</h3>
              <span className="pill">{sections.length} sections</span>
            </div>
            {promoNotice && <div className="notice">{promoNotice}</div>}
            {promoError && <ErrorMessage error={promoError} />}
            {!sections.length ? (
              <Empty title="No sections configured in this branch yet" />
            ) : (
              <div className="course-grid">
                {sections.map(sec => {
                  const isPromoting = promotingSectionId === sec.id;
                  return (
                    <article className="panel stack" key={sec.id} style={{ gap: 10 }}>
                      <div className="inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                        <span className="pill">{sec.academicYear?.label ?? '2026-2027'}</span>
                        {sec.active === false && <span className="badge-muted">Archived</span>}
                      </div>
                      <div>
                        <h4>{sec.name}</h4>
                        <p className="muted" style={{ margin: '4px 0' }}>{sec.yearOfStudy?.name ? `${sec.yearOfStudy.name} · ` : ''}{sec.semesterRef?.name ?? sec.semester}</p>
                        <p className="muted" style={{ margin: 0 }}>Class Teacher: {sec.classTeacherAssignments[0]?.lecturer.name ?? 'Unassigned'}</p>
                      </div>
                      <div className="course-meta">
                        <span><Users size={14} /> {sec._count.studentAssignments} students</span>
                        <span><BookOpen size={14} /> {sec._count.sectionSubjects} subjects</span>
                      </div>
                      <div className="inline" style={{ flexWrap: 'wrap', gap: 6 }}>
                        <button
                          type="button"
                          className="primary"
                          onClick={() => {
                            if (activeDept) ctx.setField('departmentId', activeDept.id);
                            if (activeBranch) ctx.setField('branchId', activeBranch.id);
                            ctx.setField('sectionId', sec.id);
                            navigate(`/sections/${sec.id}/overview`);
                          }}
                        >
                          Open Section Workspace <ArrowRight size={15} />
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => {
                              setPromoNotice('');
                              setPromoError('');
                              if (isPromoting) {
                                setPromotingSectionId(null);
                              } else {
                                setPromotingSectionId(sec.id);
                                setSecPromoType('NEXT_SEMESTER');
                                setSecTargetYearId(sec.academicYear?.id ?? activeYear?.id ?? '');
                                setSecTargetSemId(semesters[0]?.id ?? '');
                              }
                            }}
                          >
                            <ArrowUpRight size={14} /> {isPromoting ? 'Close' : 'Promote'}
                          </button>
                        )}
                      </div>

                      {canManage && isPromoting && (
                        <div className="inset stack" style={{ gap: 8 }}>
                          <strong style={{ fontSize: '.88rem' }}>Promote {sec.name}</strong>
                          <label>
                            Promotion Target
                            <select value={secPromoType} onChange={e => setSecPromoType(e.target.value as 'NEXT_SEMESTER' | 'NEXT_YEAR' | 'CUSTOM')}>
                              <option value="NEXT_SEMESTER">Next Semester</option>
                              <option value="NEXT_YEAR">Next Year (First sem of next year)</option>
                              <option value="CUSTOM">Custom Target Semester</option>
                            </select>
                          </label>
                          <label>
                            Target Academic Year
                            <select value={secTargetYearId} onChange={e => setSecTargetYearId(e.target.value)}>
                              {years.map(y => <option key={y.id} value={y.id}>{y.label}</option>)}
                            </select>
                          </label>
                          {secPromoType === 'CUSTOM' && (
                            <label>
                              Destination Semester
                              <select value={secTargetSemId} onChange={e => setSecTargetSemId(e.target.value)}>
                                {allYearSemesters.map(s => (
                                  <option key={s.id} value={s.id}>{s.yearLabel} · {s.yearName} · {s.name}</option>
                                ))}
                              </select>
                            </label>
                          )}
                          <label>
                            Promotion Mode
                            <select value={secPromoMode} onChange={e => setSecPromoMode(e.target.value as 'rollover' | 'in_place')}>
                              <option value="rollover">Rollover (create/use next section & keep history)</option>
                              <option value="in_place">In-Place (update existing section semester)</option>
                            </select>
                          </label>
                          <label className="check">
                            <input type="checkbox" checked={secKeepTeacher} onChange={e => setSecKeepTeacher(e.target.checked)} />
                            Keep class teacher assignment
                          </label>
                          <label className="check">
                            <input type="checkbox" checked={secArchiveOld} onChange={e => setSecArchiveOld(e.target.checked)} />
                            Archive previous semester section after moving students
                          </label>
                          <Action run={async () => {
                            setPromoNotice('');
                            setPromoError('');
                            try {
                              const res = await api<{
                                sectionName: string; fromSemester: string; toSemester: string; toAcademicYear: string; promotedStudentsCount: number;
                              }>(`/academics/sections/${sec.id}/promote`, 'POST', {
                                promotionType: secPromoType,
                                ...(secTargetYearId ? { targetAcademicYearId: secTargetYearId } : {}),
                                ...(secPromoType === 'CUSTOM' && secTargetSemId ? { targetSemesterId: secTargetSemId } : {}),
                                mode: secPromoMode,
                                copyClassTeacher: secKeepTeacher,
                                deactivateSourceSection: secArchiveOld
                              });
                              setPromotingSectionId(null);
                              await tree.refetch();
                              setPromoNotice(`Promoted ${res.sectionName} (${res.fromSemester} -> ${res.toSemester}, ${res.toAcademicYear}) · ${res.promotedStudentsCount} students moved.`);
                            } catch (err) {
                              setPromoError(err instanceof Error ? err.message : 'Section promotion failed');
                            }
                          }}>
                            <ArrowUpRight size={14} /> Confirm Section Promotion
                          </Action>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {canManage && branches.length > 0 && (
            <section className="panel stack">
              <div className="panel-head" style={{ marginBottom: 0 }}>
                <div>
                  <h3>Promote Entire Branch to Next Semester / Year</h3>
                  <small className="muted">Advance all active sections and their students inside a branch cleanly to the next semester, next year, or a custom academic year/semester.</small>
                </div>
              </div>
              <div className="form-row">
                <label>
                  Branch
                  <select value={branchPromoId || activeBranch?.id || branches[0]?.id || ''} onChange={e => setBranchPromoId(e.target.value)}>
                    {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                <label>
                  Promote Target
                  <select value={branchPromoType} onChange={e => setBranchPromoType(e.target.value as 'NEXT_SEMESTER' | 'NEXT_YEAR' | 'CUSTOM')}>
                    <option value="NEXT_SEMESTER">Next Semester (each section +1 sem)</option>
                    <option value="NEXT_YEAR">Next Year (each section +1 year)</option>
                    <option value="CUSTOM">Custom Target Semester</option>
                  </select>
                </label>
                <label>
                  Filter Source Semester (optional)
                  <select value={branchSourceSemId} onChange={e => setBranchSourceSemId(e.target.value)}>
                    <option value="">All active semesters in branch</option>
                    {allYearSemesters.map(s => (
                      <option key={s.id} value={s.id}>{s.yearLabel} · {s.yearName} · {s.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Target Academic Year
                  <select value={branchTargetYearId || activeYear?.id || ''} onChange={e => setBranchTargetYearId(e.target.value)}>
                    {years.map(y => <option key={y.id} value={y.id}>{y.label}</option>)}
                  </select>
                </label>
              </div>
              <div className="form-row">
                {branchPromoType === 'CUSTOM' && (
                  <label>
                    Destination Semester
                    <select value={branchTargetSemId || semesters[0]?.id || ''} onChange={e => setBranchTargetSemId(e.target.value)}>
                      {allYearSemesters.map(s => (
                        <option key={s.id} value={s.id}>{s.yearLabel} · {s.yearName} · {s.name}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Promotion Mode
                  <select value={branchPromoMode} onChange={e => setBranchPromoMode(e.target.value as 'rollover' | 'in_place')}>
                    <option value="rollover">Rollover (create/use next section & preserve history)</option>
                    <option value="in_place">In-Place (update existing section rows directly)</option>
                  </select>
                </label>
              </div>
              <div className="inline" style={{ flexWrap: 'wrap', gap: 16 }}>
                <label className="check">
                  <input type="checkbox" checked={branchIncludeSubs} onChange={e => setBranchIncludeSubs(e.target.checked)} />
                  Include sub-branches
                </label>
                <label className="check">
                  <input type="checkbox" checked={branchKeepTeacher} onChange={e => setBranchKeepTeacher(e.target.checked)} />
                  Keep class teachers
                </label>
                <label className="check">
                  <input type="checkbox" checked={branchArchiveOld} onChange={e => setBranchArchiveOld(e.target.checked)} />
                  Archive previous semester sections
                </label>
              </div>
              <div className="inline">
                <Action run={async () => {
                  const targetBranchId = branchPromoId || activeBranch?.id || branches[0]?.id;
                  if (!targetBranchId) return;
                  if (!window.confirm('Promote matching active sections and move enrolled students in this branch?')) return;
                  setBranchPromoResult(null);
                  const res = await api<typeof branchPromoResult>(`/academics/branches/${targetBranchId}/promote`, 'POST', {
                    promotionType: branchPromoType,
                    ...(branchTargetYearId || activeYear?.id ? { targetAcademicYearId: branchTargetYearId || activeYear?.id } : {}),
                    ...(branchPromoType === 'CUSTOM' && (branchTargetSemId || semesters[0]?.id) ? { targetSemesterId: branchTargetSemId || semesters[0]?.id } : {}),
                    ...(branchSourceSemId ? { sourceSemesterId: branchSourceSemId } : {}),
                    includeSubBranches: branchIncludeSubs,
                    mode: branchPromoMode,
                    copyClassTeacher: branchKeepTeacher,
                    deactivateSourceSection: branchArchiveOld
                  });
                  setBranchPromoResult(res);
                  await tree.refetch();
                }}>
                  <ArrowUpRight size={15} /> Promote Branch Sections
                </Action>
              </div>
              {branchPromoResult && (
                <div className="inset stack" style={{ gap: 6 }}>
                  <strong>
                    {branchPromoResult.branchName}: Promoted {branchPromoResult.promotedCount} section(s) · Moved {branchPromoResult.totalStudentsMoved} student(s)
                  </strong>
                  {branchPromoResult.promoted.map((p, idx) => (
                    <small key={idx} className="muted">
                      {p.sectionName}: {p.fromSemester} -&gt; {p.toSemester} ({p.toAcademicYear}) · {p.promotedStudentsCount} students
                    </small>
                  ))}
                  {branchPromoResult.skipped.map((s, idx) => (
                    <small key={`skip-${idx}`} className="muted">
                      Skipped {s.sectionName} ({s.sourceSemester}): {s.reason}
                    </small>
                  ))}
                </div>
              )}
            </section>
          )}

          {incomplete.data && (incomplete.data.studentsWithoutSection.length > 0 || incomplete.data.sectionsWithoutClassTeacher.length > 0 || incomplete.data.coursesWithoutSubject.length > 0) && (
            <section className="panel alert-stack">
              <h3>Incomplete Academic Mappings Flagged for Correction</h3>
              {incomplete.data.studentsWithoutSection.length > 0 && (
                <p className="error">Students without an active section placement ({incomplete.data.studentsWithoutSection.length}): {incomplete.data.studentsWithoutSection.map(s => `${s.name} (${s.pin ?? 'No PIN'})`).join(', ')}</p>
              )}
              {incomplete.data.sectionsWithoutClassTeacher.length > 0 && (
                <p className="error">Sections without an assigned primary class teacher ({incomplete.data.sectionsWithoutClassTeacher.length}): {incomplete.data.sectionsWithoutClassTeacher.map(s => `${s.name} (${s.semester})`).join(', ')}</p>
              )}
              {incomplete.data.coursesWithoutSubject.length > 0 && (
                <p className="muted">Courses missing subject mapping ({incomplete.data.coursesWithoutSubject.length}): {incomplete.data.coursesWithoutSubject.map(c => c.title).join(', ')}</p>
              )}
            </section>
          )}

          {canManage && (
            <div className="academic-create-grid">
              {['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL'].includes(role) && (
                <article className="panel">
                  <h3>Create Academic Year</h3>
                  <Form text="Add academic year" submit={async f => {
                    const obj = Object.fromEntries(f);
                    const startIso = new Date(`${obj.startDate}T00:00:00+05:30`).toISOString();
                    const endIso = new Date(`${obj.endDate}T23:59:59+05:30`).toISOString();
                    await api('/academics/years', 'POST', { label: String(obj.label), startDate: startIso, endDate: endIso });
                    await tree.refetch();
                  }}>
                    <Field name="label" title="Year label (e.g. 2027-2028)" />
                    <Field name="startDate" title="Start date" type="date" defaultValue="2027-06-01" />
                    <Field name="endDate" title="End date" type="date" defaultValue="2028-04-30" />
                  </Form>
                </article>
              )}
              {['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL'].includes(role) && (
                <article className="panel">
                  <h3>Create Department</h3>
                  <Form text="Add department" submit={async f => { await api('/academics/departments', 'POST', Object.fromEntries(f)); await tree.refetch(); }}>
                    <Field name="name" title="Department name" />
                    <Field name="code" title="Department code" />
                  </Form>
                </article>
              )}
              <article className="panel">
                <h3>Create Branch</h3>
                <Form text="Add branch" submit={async f => { await api('/academics/branches', 'POST', Object.fromEntries(f)); await tree.refetch(); }}>
                  <label>Department<select name="departmentId" required defaultValue={activeDept?.id}>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
                  <Field name="name" title="Branch name" />
                  <Field name="code" title="Branch code" />
                </Form>
              </article>
              <article className="panel">
                <h3>Create Section</h3>
                <Form text="Add section" submit={async f => { await api('/academics/sections', 'POST', Object.fromEntries(f)); await tree.refetch(); }}>
                  <label>Branch<select name="branchId" required defaultValue={activeBranch?.id}>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
                  <label>Semester<select name="semesterId" required>{semesters.map(s => <option key={s.id} value={s.id}>{s.yearName} · {s.name}</option>)}</select></label>
                  <Field name="name" title="Section name (e.g. AI-1, CSE-A)" />
                </Form>
              </article>
              <article className="panel">
                <h3>Create Subject</h3>
                <Form text="Add subject" submit={async f => {
                  const obj = Object.fromEntries(f);
                  await api('/academics/subjects', 'POST', { ...obj, maxMarks: Number(obj.maxMarks || 100) });
                  await tree.refetch();
                }}>
                  <label>Department<select name="departmentId" required defaultValue={activeDept?.id}>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
                  <Field name="code" title="Subject code" />
                  <Field name="name" title="Subject name" />
                  <label>Subject type<select name="subjectType"><option value="THEORY">Theory</option><option value="PRACTICAL">Practical</option><option value="BOTH">Theory & Practical</option></select></label>
                  <Field name="maxMarks" title="Maximum marks" type="number" min={1} defaultValue={100} />
                </Form>
              </article>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function SectionWorkspace({ role, userId }: { role: string; userId: string }) {
  const { id, tab = 'overview' } = useParams();
  const navigate = useNavigate();
  const ctx = useAcademicContext();
  const client = useQueryClient();

  const overview = useQuery({ queryKey: ['section-overview', id], queryFn: () => api<any>(`/sections/${id}/overview`), enabled: Boolean(id) });
  const studentsQ = useQuery({ queryKey: ['section-students', id], queryFn: () => api<any>(`/sections/${id}/students?pageSize=200`), enabled: Boolean(id) && ['students', 'practicals'].includes(tab) });
  const facultyQ = useQuery({ queryKey: ['section-faculty', id], queryFn: () => api<any>(`/sections/${id}/faculty`), enabled: Boolean(id) && ['class-teacher', 'subject-faculty'].includes(tab) });
  const subjectsQ = useQuery({ queryKey: ['section-subjects', id], queryFn: () => api<any[]>(`/sections/${id}/subjects`), enabled: Boolean(id) && tab === 'subjects' });
  const allSubjectsQ = useQuery({ queryKey: ['all-subjects'], queryFn: () => api<any[]>('/academics/subjects'), enabled: tab === 'subjects' });
  const coursesQ = useQuery({ queryKey: ['section-courses', id], queryFn: () => api<any[]>(`/courses?sectionId=${id}`), enabled: Boolean(id) && ['courses', 'study-materials', 'assignments', 'practicals'].includes(tab) });
  const leaderboardQ = useQuery({ queryKey: ['rankings'], queryFn: () => api<any>('/rankings'), enabled: tab === 'leaderboard' && role === 'STUDENT' });
  const noticesQ = useQuery({ queryKey: ['notices'], queryFn: () => api<any[]>('/academic-notices'), enabled: tab === 'announcements' });

  const [selectedSubject, setSelectedSubject] = useState(ctx.subjectId);
  const [selectedPeriod, setSelectedPeriod] = useState(ctx.evaluationPeriodId);
  const [evalDrafts, setEvalDrafts] = useState<Record<string, { status: string; remarks: string; corrections: string }>>({});
  const [evalRowBusy, setEvalRowBusy] = useState<string | null>(null);
  const [evalRowErrors, setEvalRowErrors] = useState<Record<string, string>>({});
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState('RECEIVED');
  const [bulkRemarks, setBulkRemarks] = useState('');
  const [bulkCorrections, setBulkCorrections] = useState('');
  const [bulkMsg, setBulkMsg] = useState('');
  const [resultsMsg, setResultsMsg] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [rankScope, setRankScope] = useState<'SECTION' | 'CLASS' | 'BRANCH' | 'DEPARTMENT'>('SECTION');

  const evalRegQ = useQuery({
    queryKey: ['eval-reg', id, selectedSubject, selectedPeriod],
    queryFn: () => api<any>(`/sections/${id}/physical-notes?subjectId=${selectedSubject || ''}&evaluationPeriodId=${selectedPeriod || ''}`),
    enabled: Boolean(id) && ['evaluation-register', 'physical-notes'].includes(tab)
  });

  const marksRegQ = useQuery({
    queryKey: ['marks-reg', id, selectedSubject, selectedPeriod],
    queryFn: () => api<any>(`/sections/${id}/marks-register?subjectId=${selectedSubject || ''}&evaluationPeriodId=${selectedPeriod || ''}`),
    enabled: Boolean(id) && ['marks-register', 'academic-results'].includes(tab)
  });

  const sec = overview.data?.section;
  const metrics = overview.data?.metrics;
  const evalSubjectOptions: any[] = evalRegQ.data?.subjects ?? subjectsQ.data?.map((s: any) => s.subject) ?? [];
  const validSelectedSubject = !selectedSubject || !evalSubjectOptions.length || evalSubjectOptions.some((s: any) => s.id === selectedSubject)
    ? selectedSubject
    : '';
  const activePeriodId = selectedPeriod || evalRegQ.data?.evaluationPeriod?.id || marksRegQ.data?.evaluationPeriodId || overview.data?.defaultEvaluationPeriodId || '';
  const activeSubjectId = validSelectedSubject || evalRegQ.data?.subject?.id || evalSubjectOptions[0]?.id || marksRegQ.data?.subjects?.[0]?.id || sec?.subjects?.[0]?.id || '';
  const classScopeId = sec ? `${sec.branch.id}:${sec.semester}` : '';
  const rankTargetId = rankScope === 'SECTION' ? id : rankScope === 'CLASS' ? classScopeId : rankScope === 'BRANCH' ? sec?.branch.id : sec?.department.id;

  const rankingsQ = useQuery({
    queryKey: ['section-rankings', rankScope, rankTargetId, activePeriodId],
    queryFn: () => api<any[]>(`/rankings/${rankScope.toLowerCase()}/${encodeURIComponent(rankTargetId)}?evaluationPeriodId=${activePeriodId}`),
    enabled: Boolean(rankTargetId) && tab === 'rankings' && role !== 'STUDENT'
  });

  const isStaff = ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER', 'LAB_TECHNICIAN'].includes(role);
  const canAssignFaculty = ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD'].includes(role);
  const canGradeSubject = ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER'].includes(role);
  const canRegisterStudent = ['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER'].includes(role);

  if (overview.isPending) return <Loading />;
  if (overview.error) return <ErrorMessage error={overview.error} />;

  const filteredStudents = (studentsQ.data?.items ?? []).filter((s: any) =>
    [s.pin, s.name, s.email].join(' ').toLowerCase().includes(studentSearch.toLowerCase())
  );

  return (
    <div className="stack">
      <header className="section-workspace-hero">
        <div className="section-workspace-hero-main">
          <div className="breadcrumb section-workspace-path">
            <Link to="/academics">GIET Polytechnic</Link>
            <span>/</span><span>{sec.department.name}</span>
            <span>/</span><span>{sec.branch.name}</span>
            <span>/</span><span>{sec.semester}</span>
            <span>/</span><strong>{sec.name}</strong>
          </div>
          <span className="section-workspace-year">{sec.academicYear?.label ?? '2026-2027'}</span>
          <h1>Section {sec.name}</h1>
          <p>Manage your section’s people, teaching, assessments and reports in one place.</p>
          <div className="section-workspace-facts">
            <span><Users size={16} /> {metrics.totalStudents} registered students</span>
            <span><BookOpen size={16} /> {metrics.assignedSubjects} subjects</span>
            <span><GraduationCap size={16} /> Class teacher: {sec.classTeacher?.name ?? 'Unassigned'}</span>
          </div>
        </div>
        <Link className="section-workspace-switch" to="/academics"><Layers size={16} /> Switch section</Link>
      </header>

      <nav className="section-workspace-nav" aria-label="Section workspace pages">
        {SECTION_GROUPS.map(group => (
          <div className="section-workspace-nav-group" key={group.title}>
            <span className="section-workspace-nav-label">{group.title}</span>
            <div className="section-workspace-nav-links">
              {group.tabs.map(([slug, title]) => (
                <button key={slug} type="button" className={tab === slug ? 'selected' : ''}
                  aria-current={tab === slug ? 'page' : undefined}
                  onClick={() => navigate(`/sections/${id}/${slug}`)}>{title}</button>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {tab === 'overview' && (
        <div className="stack">
          <div className="stats monitor-stats">
            <article className="stat"><span><Users size={18} /></span><strong>{metrics.activeStudents} / {metrics.totalStudents}</strong><small>Active / Registered students</small></article>
            <article className="stat"><span><BookOpen size={18} /></span><strong>{metrics.assignedSubjects} / {metrics.publishedCourses}</strong><small>Subjects / Published courses</small></article>
            <article className="stat"><span><CheckCircle2 size={18} /></span><strong>{metrics.learningCompletionPct}%</strong><small>Video completion · {metrics.physicalNotesVerified}/{metrics.physicalNotesTotal} notebooks verified</small></article>
            <article className="stat"><span><Award size={18} /></span><strong>{metrics.averageAcademicPercentage !== null ? `${metrics.averageAcademicPercentage}%` : '—'}</strong><small>Avg published score ({metrics.publishedResultsCount} results) · {metrics.pendingActivities} pending</small></article>
          </div>
          <div className="form-row">
            <section className="panel">
              <h3>Academic Context</h3>
              <p>Department: <strong>{sec.department.name} ({sec.department.code})</strong></p>
              <p>Branch: <strong>{sec.branch.name}</strong></p>
              <p>Year / Semester: <strong>{sec.yearOfStudy?.name ?? '—'} · {sec.semester}</strong></p>
              <p>Class Teacher: <strong>{sec.classTeacher?.name ?? 'Unassigned'}</strong></p>
            </section>
            <section className="panel">
              <h3>Assigned Subject Faculty</h3>
              {sec.subjectFaculty.length ? (
                <ul>
                  {sec.subjectFaculty.map((sf: any) => (
                    <li key={sf.id}>{sf.subject.code} {sf.subject.name} — <strong>{sf.faculty.name}</strong> ({label(sf.responsibility)})</li>
                  ))}
                </ul>
              ) : <p className="muted">No subject faculty allocated yet.</p>}
            </section>
          </div>

          {canAssignFaculty && (
            <section className="panel stack">
              <div className="panel-head" style={{ marginBottom: 0 }}>
                <div>
                  <h3>Promote Section {sec.name}</h3>
                  <small className="muted">Advance all active students in this section to the next semester or next year while preserving current records.</small>
                </div>
              </div>
              <div className="inline" style={{ flexWrap: 'wrap', gap: 10 }}>
                <Action run={async () => {
                  if (!window.confirm(`Promote Section ${sec.name} and its ${metrics.activeStudents} active students to the next semester?`)) return;
                  const res = await api<{ destinationSectionId: string }>(`/academics/sections/${sec.id}/promote`, 'POST', {
                    promotionType: 'NEXT_SEMESTER',
                    mode: 'rollover',
                    copyClassTeacher: true
                  });
                  await client.invalidateQueries({ queryKey: ['academics-tree'] });
                  await overview.refetch();
                  if (res.destinationSectionId !== sec.id) {
                    ctx.setField('sectionId', res.destinationSectionId);
                    navigate(`/sections/${res.destinationSectionId}/overview`);
                  }
                }}>
                  <ArrowUpRight size={15} /> Promote to Next Semester
                </Action>
                <Action className="secondary" run={async () => {
                  if (!window.confirm(`Promote Section ${sec.name} and its ${metrics.activeStudents} active students to the next year?`)) return;
                  const res = await api<{ destinationSectionId: string }>(`/academics/sections/${sec.id}/promote`, 'POST', {
                    promotionType: 'NEXT_YEAR',
                    mode: 'rollover',
                    copyClassTeacher: true
                  });
                  await client.invalidateQueries({ queryKey: ['academics-tree'] });
                  await overview.refetch();
                  if (res.destinationSectionId !== sec.id) {
                    ctx.setField('sectionId', res.destinationSectionId);
                    navigate(`/sections/${res.destinationSectionId}/overview`);
                  }
                }}>
                  <ArrowUpRight size={15} /> Promote to Next Year
                </Action>
              </div>
            </section>
          )}
        </div>
      )}

      {tab === 'students' && (
        <div className="stack">
          {canRegisterStudent && (
            <section className="panel">
              <h3>Register Student in Section {sec.name}</h3>
              <Form text="Register student" submit={async form => {
                await api(`/sections/${id}/students`, 'POST', Object.fromEntries(form));
                await studentsQ.refetch();
                await overview.refetch();
              }}>
                <div className="form-row">
                  <Field name="pin" title="Student PIN (preserved verbatim)" />
                  <Field name="name" title="Full name" />
                </div>
                <div className="form-row">
                  <Field name="email" title="Registered email" type="email" />
                  <Field name="password" title="Initial password (min 8 chars)" type="password" />
                </div>
              </Form>
            </section>
          )}
          <section className="panel stack">
            <div className="section-head">
              <h3>Section Student Directory ({filteredStudents.length})</h3>
              <button className="secondary" onClick={() => downloadFile(`/reports/academic?type=RESULTS&format=CSV&sectionId=${id}`, `section-${sec.name}-students.csv`)}>
                <Download size={15} /> Export CSV
              </button>
            </div>
            <input placeholder="Search by PIN, student name, or email" value={studentSearch} onChange={e => setStudentSearch(e.target.value)} />
            {studentsQ.isPending ? <Loading /> : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>#</th><th>PIN</th><th>Student Name</th><th>Email</th><th>Class Teacher</th>
                      <th>Courses</th><th>Learning %</th><th>Physical Notes</th><th>Published Marks</th><th>Rank</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStudents.map((s: any) => (
                      <tr key={s.id}>
                        <td>{s.serialNumber}</td>
                        <td><Link className="text-link" to={`/students/${encodeURIComponent(s.pin || s.id)}/profile`}>{s.pin || '—'}</Link></td>
                        <td><Link className="text-link" to={`/students/${s.id}/profile`}>{s.name}</Link></td>
                        <td>{s.email}</td>
                        <td>{s.classTeacher}</td>
                        <td>{s.completedCourses}/{s.enrolledCourses}</td>
                        <td>{s.learningProgressPct}%</td>
                        <td><span className="pill">{label(s.physicalNotesStatus)}</span></td>
                        <td>{s.totalPublishedMarks !== null ? `${s.totalPublishedMarks}/${s.totalMaxMarks} (${s.academicPercentage}%)` : s.evaluationStatus}</td>
                        <td>{s.sectionRank ? `#${s.sectionRank}` : '—'}</td>
                        <td>{s.accountStatus}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'class-teacher' && (
        <div className="section-class-teacher-layout">
          <section className="panel section-class-teacher-card">
            <span className="eyebrow">Section leadership</span>
            <h2>Primary class teacher</h2>
            {facultyQ.isPending ? <Loading /> : (
              <div className="section-teacher-current">
                <span className="section-teacher-avatar"><GraduationCap size={24} /></span>
                <div>
                  <span className="section-teacher-caption">Currently assigned</span>
                  <strong>{facultyQ.data?.activeClassTeacher?.lecturer.name ?? 'No class teacher assigned'}</strong>
                  <small>{facultyQ.data?.activeClassTeacher?.lecturer.employeeId || (facultyQ.data?.activeClassTeacher ? 'Active lecturer' : 'Choose a lecturer below to lead this section.')}</small>
                </div>
              </div>
            )}
            {canAssignFaculty && (
              <div className="section-teacher-form">
                <h3>{facultyQ.data?.activeClassTeacher ? 'Change class teacher' : 'Assign a class teacher'}</h3>
                <p>Select an eligible lecturer. The current assignment will remain in the history below.</p>
                <Form text={facultyQ.data?.activeClassTeacher ? 'Update class teacher' : 'Assign class teacher'} submit={async form => {
                  await api(`/sections/${id}/class-teacher`, 'POST', { lecturerId: form.get('lecturerId') });
                  await facultyQ.refetch();
                  await overview.refetch();
                }}>
                  <label>Lecturer<select name="lecturerId" required><option value="">Select a lecturer</option>
                    {(facultyQ.data?.eligibleStaff ?? []).filter((u: any) => u.roles.includes('LECTURER')).map((u: any) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.employeeId ?? 'No employee ID'}{u.departmentCode ? ` · ${u.departmentCode}` : ''})
                      </option>
                    ))}
                  </select></label>
                </Form>
              </div>
            )}
          </section>
          <section className="panel section-teacher-history">
            <span className="eyebrow">Record of changes</span>
            <h2>Assignment history</h2>
            <p>See who has led this section and when each assignment was active.</p>
            {facultyQ.isPending ? <Loading /> : (facultyQ.data?.classTeacherHistory ?? []).length ? (
              <div className="table-wrap"><table><thead><tr><th>Lecturer</th><th>Start date</th><th>End date</th><th>Status</th></tr></thead><tbody>
                {(facultyQ.data?.classTeacherHistory ?? []).map((h: any) => (
                  <tr key={h.id}><td><strong>{h.lecturer.name}</strong></td><td>{new Date(h.startDate).toLocaleDateString()}</td><td>{h.endDate ? new Date(h.endDate).toLocaleDateString() : 'Current'}</td><td><span className={h.active ? 'section-history-active' : 'section-history-past'}>{h.active ? 'Active' : 'Past'}</span></td></tr>
                ))}
              </tbody></table></div>
            ) : <div className="section-teacher-empty"><CalendarDays size={25} /><strong>No assignments yet</strong><span>The first class teacher assignment will appear here.</span></div>}
          </section>
        </div>
      )}

      {tab === 'subject-faculty' && (
        <div className="stack">
          {canAssignFaculty && (
            <section className="panel">
              <h3>Allocate Subject Faculty</h3>
              <Form text="Allocate faculty" submit={async form => {
                await api(`/sections/${id}/subject-faculty`, 'POST', Object.fromEntries(form));
                await facultyQ.refetch();
                await overview.refetch();
              }}>
                <div className="form-row">
                  <label>Faculty<select name="facultyId" required><option value="">Select lecturer</option>
                    {(facultyQ.data?.eligibleStaff ?? []).filter((u: any) => u.roles.includes('LECTURER') || u.roles.includes('HOD')).map((u: any) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.employeeId ?? 'No ID'}{u.departmentCode ? ` · ${u.departmentCode}` : ''})
                      </option>
                    ))}
                  </select></label>
                  <label>Subject<select name="subjectId" required><option value="">Select subject</option>
                    {(sec.subjects ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
                  </select></label>
                  <label>Responsibility<select name="responsibility"><option value="THEORY">Theory</option><option value="PRACTICAL">Practical</option></select></label>
                </div>
              </Form>
            </section>
          )}
          <section className="panel">
            <h3>Subject Faculty Allocations</h3>
            <div className="table-wrap"><table><thead><tr><th>Subject</th><th>Faculty</th><th>Employee ID</th><th>Responsibility</th><th>Status</th><th>Action</th></tr></thead><tbody>
              {(facultyQ.data?.subjectAllocations ?? []).map((a: any) => (
                <tr key={a.id}>
                  <td>{a.subject.code} · {a.subject.name}</td>
                  <td>{a.faculty.name}</td>
                  <td>{a.faculty.employeeId ?? '—'}</td>
                  <td>{label(a.responsibility)}</td>
                  <td>{a.active ? 'Active' : 'Inactive'}</td>
                  <td>{canAssignFaculty && <Action className="secondary" run={async () => { await api(`/subject-faculty/${a.id}`, 'PATCH', { active: !a.active }); await facultyQ.refetch(); }}>{a.active ? 'Deactivate' : 'Reactivate'}</Action>}</td>
                </tr>
              ))}
            </tbody></table></div>
          </section>
        </div>
      )}

      {tab === 'subjects' && (
        <div className="stack">
          {canAssignFaculty && (
            <section className="panel">
              <h3>Assign Subject to Section</h3>
              <Form text="Attach subject" submit={async form => {
                await api(`/sections/${id}/subjects`, 'POST', { subjectId: form.get('subjectId'), maxMarks: Number(form.get('maxMarks') || 100) });
                await subjectsQ.refetch();
                await overview.refetch();
              }}>
                <div className="form-row">
                  <label>Subject<select name="subjectId" required><option value="">Select subject</option>
                    {(allSubjectsQ.data ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
                  </select></label>
                  <Field name="maxMarks" title="Maximum marks" type="number" min={1} defaultValue={100} />
                </div>
              </Form>
            </section>
          )}
          <section className="panel">
            <h3>Section Subjects</h3>
            <div className="table-wrap"><table><thead><tr><th>Code</th><th>Subject Name</th><th>Type</th><th>Curriculum</th><th>Max Marks</th><th>Assigned Faculty</th><th>Courses</th></tr></thead><tbody>
              {(subjectsQ.data ?? []).map((ss: any) => (
                <tr key={ss.id}>
                  <td>{ss.subject.code}</td><td>{ss.subject.name}</td><td>{label(ss.subject.subjectType)}</td><td>{ss.subject.curriculumVersion}</td><td>{ss.maxMarks}</td>
                  <td>{ss.subject.subjectFaculty.map((sf: any) => sf.faculty.name).join(', ') || 'Unassigned'}</td>
                  <td>{ss.subject.courseMappings.map((cm: any) => cm.course.title).join(', ') || 'None'}</td>
                </tr>
              ))}
            </tbody></table></div>
          </section>
        </div>
      )}

      {(tab === 'courses' || tab === 'study-materials' || tab === 'assignments' || tab === 'practicals') && (
        <section className="panel stack">
          <div className="section-head">
            <h3>Section {label(tab)}</h3>
            {isStaff && <Link className="primary" to="/courses/new">Create Course</Link>}
          </div>
          {coursesQ.isPending ? <Loading /> : (coursesQ.data ?? []).length === 0 ? <Empty title="No courses linked to this section yet" /> : (
            <div className="course-grid">
              {(coursesQ.data ?? []).map((c: any) => (
                <article className="panel" key={c.id}>
                  <span className="pill">{c.subjectCode} · {label(c.status)}</span>
                  <h4>{c.title}</h4>
                  <p className="muted">{c.owner.name} · {c._count.lessons} lessons</p>
                  <Link className="text-link" to={`/courses/${c.id}`}>Open course ({tab}) <ArrowRight size={15} /></Link>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {(tab === 'physical-notes' || tab === 'evaluation-register') && (
        <div className="stack">
          <section className="panel">
            <div className="form-row">
              <label>
                Subject
                <select value={activeSubjectId} onChange={e => { setSelectedSubject(e.target.value); ctx.setField('subjectId', e.target.value); }}>
                  {evalSubjectOptions.length === 0 && (
                    <option value="">
                      {canAssignFaculty ? 'General Physical Notebook Verification (Auto-assigned)' : 'No subject assigned'}
                    </option>
                  )}
                  {evalSubjectOptions.map((s: any) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
                </select>
              </label>
              <label>
                Evaluation Period
                <select value={activePeriodId} onChange={e => { setSelectedPeriod(e.target.value); ctx.setField('evaluationPeriodId', e.target.value); }}>
                  {(evalRegQ.data?.periods ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({label(p.scheduleType)})</option>)}
                </select>
              </label>
            </div>
          </section>

          {evalRegQ.isPending ? <Loading /> : (
            <section className="panel stack">
              <div className="section-head">
                <div>
                  <h3>Physical Notebook Verification Register</h3>
                  <p className="muted">
                    {evalRegQ.data?.subject ? `${evalRegQ.data.subject.code} · ${evalRegQ.data.subject.name}` : 'Select a subject'} · Schedule: {label(evalRegQ.data?.evaluationPeriod?.scheduleType ?? 'DAILY')} · Verification only (approve verified notes or reject for rewrite; no marks)
                  </p>
                </div>
                <button className="secondary" onClick={() => downloadFile(`/reports/academic?type=PHYSICAL_NOTES&format=CSV&sectionId=${id}`, `section-${sec.name}-physical-notes.csv`)}>
                  <Download size={15} /> Export Register
                </button>
              </div>

              {canGradeSubject && (evalRegQ.data?.rows ?? []).length > 0 && (
                <div className="inset stack">
                  <strong>Bulk Notebook Verification ({selectedStudents.length} selected)</strong>
                  <div className="form-row">
                    <label>Bulk action<select value={bulkStatus} onChange={e => setBulkStatus(e.target.value)}>
                      {['RECEIVED', 'UNDER_EVALUATION', 'NOT_SUBMITTED', 'CORRECTIONS_REQUIRED', 'RESUBMISSION_PENDING', 'RESUBMITTED', 'VERIFIED', 'EXEMPTED'].map(s => (
                        <option key={s} value={s}>{notebookStatusText(s)}</option>
                      ))}
                    </select></label>
                    <label>Bulk remarks<input value={bulkRemarks} onChange={e => setBulkRemarks(e.target.value)} placeholder="Optional remarks" /></label>
                    {(bulkStatus === 'CORRECTIONS_REQUIRED' || bulkStatus === 'RESUBMISSION_PENDING') && (
                      <label>Rewrite / corrections reason<input value={bulkCorrections} onChange={e => setBulkCorrections(e.target.value)} placeholder="Specify what needs to be rewritten" /></label>
                    )}
                  </div>
                  <div className="inline">
                    <Action className="secondary" run={async () => {
                      if (!selectedStudents.length) throw new Error('Select at least one student');
                      const isRejection = bulkStatus === 'CORRECTIONS_REQUIRED' || bulkStatus === 'RESUBMISSION_PENDING';
                      if (isRejection && !bulkCorrections.trim() && !bulkRemarks.trim()) {
                        throw new Error('Provide rewrite or correction instructions when rejecting notebooks.');
                      }
                      if (!window.confirm(`Apply "${notebookStatusText(bulkStatus)}" to ${selectedStudents.length} selected student(s)?`)) return;
                      const isFinal = bulkStatus === 'VERIFIED' || bulkStatus === 'EXEMPTED';
                      const res = await api<any>('/physical-notes/evaluations/bulk', 'POST', {
                        sectionId: id,
                        subjectId: activeSubjectId || undefined,
                        evaluationPeriodId: activePeriodId || undefined,
                        confirm: true,
                        items: selectedStudents.map(studentId => ({
                          studentId,
                          submissionStatus: bulkStatus,
                          remarks: bulkRemarks,
                          correctionsRequired: isRejection ? bulkCorrections : ''
                        })),
                        isDraft: !isFinal,
                        publish: isFinal
                      });
                      setBulkMsg(`Updated ${res.updatedCount} physical notebook verification record(s).`);
                      setSelectedStudents([]);
                      setBulkCorrections('');
                      await evalRegQ.refetch();
                    }}>Apply Bulk Action</Action>
                    {bulkMsg && <span className="success">{bulkMsg}</span>}
                  </div>
                </div>
              )}

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      {canGradeSubject && <th><input type="checkbox" aria-label="Select all students" onChange={e => setSelectedStudents(e.target.checked ? (evalRegQ.data?.rows ?? []).filter((r: any) => r.isDraft || !r.publishedAt).map((r: any) => r.studentId) : [])} /></th>}
                      <th>#</th><th>PIN</th><th>Student</th><th>Topic</th><th>Learning %</th><th>Verification Status</th><th>Remarks &amp; Rewrite Instructions</th><th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(evalRegQ.data?.rows ?? []).map((r: any) => {
                      const isRowLocked = Boolean(!r.isDraft && r.publishedAt);
                      const canEditRow = canGradeSubject && !isRowLocked;
                      const draft = evalDrafts[r.studentId] ?? {
                        status: r.submissionStatus,
                        remarks: r.remarks ?? '',
                        corrections: r.correctionsRequired ?? ''
                      };
                      const verifyStudent = async (submissionStatus: string, finalize: boolean) => {
                        setEvalRowErrors(prev => {
                          if (!prev[r.studentId]) return prev;
                          const next = { ...prev };
                          delete next[r.studentId];
                          return next;
                        });
                        const isRejection = submissionStatus === 'CORRECTIONS_REQUIRED' || submissionStatus === 'RESUBMISSION_PENDING';
                        if (isRejection && !draft.corrections.trim() && !draft.remarks.trim()) {
                          setEvalRowErrors(prev => ({
                            ...prev,
                            [r.studentId]: 'Enter rewrite or correction instructions before rejecting physical notes.'
                          }));
                          return;
                        }
                        setEvalRowBusy(r.studentId);
                        try {
                          await api('/physical-notes/evaluations', 'POST', {
                            sectionId: id,
                            subjectId: activeSubjectId || undefined,
                            studentId: r.studentId,
                            evaluationPeriodId: activePeriodId || undefined,
                            academicDate: r.academicDate,
                            submissionStatus,
                            remarks: draft.remarks,
                            correctionsRequired: isRejection ? draft.corrections : '',
                            isDraft: !finalize,
                            publish: finalize
                          });
                          setEvalDrafts(prev => {
                            const next = { ...prev };
                            delete next[r.studentId];
                            return next;
                          });
                          await evalRegQ.refetch();
                        } catch (err) {
                          setEvalRowErrors(prev => ({
                            ...prev,
                            [r.studentId]: err instanceof Error ? err.message : 'Unable to save verification status'
                          }));
                        } finally {
                          setEvalRowBusy(curr => (curr === r.studentId ? null : curr));
                        }
                      };
                      const rowError = evalRowErrors[r.studentId];
                      const rowBusy = evalRowBusy === r.studentId;
                      return (
                        <tr key={r.studentId}>
                          {canGradeSubject && (
                            <td><input type="checkbox" disabled={isRowLocked} checked={!isRowLocked && selectedStudents.includes(r.studentId)} onChange={e => setSelectedStudents(prev => e.target.checked ? [...prev, r.studentId] : prev.filter(x => x !== r.studentId))} /></td>
                          )}
                          <td>{r.serialNumber}</td>
                          <td>{r.pin}</td>
                          <td><Link className="text-link" to={`/students/${r.studentId}/profile`}>{r.studentName}</Link></td>
                          <td>{r.topic}</td>
                          <td>{r.learningProgressPct}%</td>
                          <td>
                            {canEditRow ? (
                              <select value={draft.status} onChange={e => setEvalDrafts(d => ({ ...d, [r.studentId]: { ...draft, status: e.target.value } }))}>
                                {NOTEBOOK_STATUSES.map(st => <option key={st} value={st}>{notebookStatusText(st)}</option>)}
                              </select>
                            ) : <span className={`pill${r.submissionStatus === 'VERIFIED' ? ' verified-pill' : ''}`}>{notebookStatusText(r.submissionStatus)}</span>}
                          </td>
                          <td>
                            {canEditRow ? (
                              <div className="stack">
                                <input placeholder="Remarks (optional)" value={draft.remarks} onChange={e => setEvalDrafts(d => ({ ...d, [r.studentId]: { ...draft, remarks: e.target.value } }))} />
                                <input placeholder="Rewrite / corrections required" value={draft.corrections} onChange={e => setEvalDrafts(d => ({ ...d, [r.studentId]: { ...draft, corrections: e.target.value } }))} />
                              </div>
                            ) : <>{r.remarks || '—'}{r.correctionsRequired ? ` · Rewrite: ${r.correctionsRequired}` : ''}</>}
                          </td>
                          <td>
                            {isRowLocked ? (
                              <span className="pill verified-pill">{r.submissionStatus === 'EXEMPTED' ? 'Exempted' : 'Approved · Verified'}</span>
                            ) : canGradeSubject ? (
                              <div className="stack" style={{ gap: 6 }}>
                                <div className="inline" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                                  <button type="button" className="primary" disabled={rowBusy} onClick={() => void verifyStudent('VERIFIED', true)}>
                                    {rowBusy ? 'Working…' : 'Approve'}
                                  </button>
                                  <button type="button" className="secondary" disabled={rowBusy} onClick={() => void verifyStudent('RESUBMISSION_PENDING', false)}>
                                    Reject (Rewrite)
                                  </button>
                                  <button type="button" className="ghost" disabled={rowBusy} onClick={() => void verifyStudent(draft.status, draft.status === 'VERIFIED' || draft.status === 'EXEMPTED')}>
                                    Save Status
                                  </button>
                                </div>
                                {rowError && <ErrorMessage error={rowError} />}
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {(tab === 'marks-register' || tab === 'academic-results') && (() => {
        const marksRows = marksRegQ.data?.rows ?? [];
        const allPublished = marksRows.length > 0 && marksRows.every((r: any) => r.resultStatus === 'PUBLISHED');
        return (
        <div className="stack">
          <section className="panel stack">
            <div className="section-head">
              <h3>{tab === 'marks-register' ? 'Section Marks Register' : 'Academic Results Calculation & Publication'}</h3>
              <div className="inline">
                {allPublished ? (
                  <span className="pill">Published · Locked</span>
                ) : (
                  <>
                    {canGradeSubject && (
                      <>
                        <Action className="secondary" run={async () => {
                          await api('/evaluations/publish', 'POST', { sectionId: id, subjectId: activeSubjectId, evaluationPeriodId: activePeriodId });
                          setResultsMsg('Published draft evaluation marks for the selected subject.');
                          await marksRegQ.refetch();
                        }}>Publish Subject Drafts</Action>
                        <Action className="secondary" run={async () => {
                          const calc = await api<{ academicResults: { resultStatus: string }[] }>('/results/calculate', 'POST', { sectionId: id, evaluationPeriodId: activePeriodId });
                          const fin = calc.academicResults.filter(r => r.resultStatus === 'FINALIZED' || r.resultStatus === 'PUBLISHED').length;
                          const inc = calc.academicResults.filter(r => r.resultStatus === 'INCOMPLETE').length;
                          setResultsMsg(`Calculated results for ${calc.academicResults.length} student(s): ${fin} finalized/published, ${inc} incomplete.`);
                          await marksRegQ.refetch();
                        }}>Calculate Results</Action>
                      </>
                    )}
                    {canAssignFaculty && (
                      <Action run={async () => {
                        await api('/results/calculate', 'POST', { sectionId: id, evaluationPeriodId: activePeriodId });
                        let pub = await api<{ publishedStudents: number; incompleteStudents?: number }>('/results/publish', 'POST', {
                          sectionId: id,
                          evaluationPeriodId: activePeriodId,
                          title: `${sec.name} Results`
                        });
                        if (pub.publishedStudents === 0 && (pub.incompleteStudents ?? 0) > 0) {
                          if (!window.confirm(`${pub.incompleteStudents} student(s) are marked Incomplete because some required scheme components have no marks yet. Publish their current marks anyway?`)) {
                            setResultsMsg(`0 published (${pub.incompleteStudents} student(s) incomplete).`);
                            await marksRegQ.refetch();
                            return;
                          }
                          pub = await api<{ publishedStudents: number; incompleteStudents?: number }>('/results/publish', 'POST', {
                            sectionId: id,
                            evaluationPeriodId: activePeriodId,
                            title: `${sec.name} Results`,
                            includeIncomplete: true
                          });
                        }
                        setResultsMsg(pub.publishedStudents > 0 ? `Published results for ${pub.publishedStudents} student(s).` : 'No student results available to publish yet.');
                        await Promise.all([marksRegQ.refetch(), overview.refetch()]);
                      }}>Publish Results</Action>
                    )}
                  </>
                )}
              </div>
            </div>
            {resultsMsg && <p className="success" role="status" style={{ margin: 0 }}>{resultsMsg}</p>}
            <div className="form-row">
              <label>Subject<select value={activeSubjectId} onChange={e => setSelectedSubject(e.target.value)}>
                {(marksRegQ.data?.subjects ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
              </select></label>
              <label>Evaluation Period<select value={activePeriodId} onChange={e => setSelectedPeriod(e.target.value)}>
                {(marksRegQ.data?.periods ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
            </div>
            {canGradeSubject && (
              <div className="inset stack" style={{ borderLeft: '3px solid var(--accent)' }}>
                <div className="panel-head" style={{ marginBottom: 0 }}>
                  <div>
                    <strong>Enter Marks</strong>
                    <small className="muted" style={{ display: 'block' }}>
                      Record Quiz, Internal Exam, Course Assessment, Assignment, Practical, or Project marks for a student.
                    </small>
                  </div>
                </div>
                {allPublished ? (
                  <p className="muted" style={{ margin: 0 }}>
                    Results for this section and evaluation period are published and locked. Direct edits are disabled — use <Link className="text-link" to="/schemes">Schemes & Corrections</Link> to request an official result correction.
                  </p>
                ) : activeSubjectId && activePeriodId ? (
                  <Form text="Save marks" submit={async form => {
                    await api('/evaluation/records', 'POST', {
                      studentId: form.get('studentId'),
                      sectionId: id,
                      subjectId: activeSubjectId,
                      categoryId: form.get('categoryId'),
                      evaluationPeriodId: activePeriodId,
                      title: form.get('title'),
                      maxMarks: Number(form.get('maxMarks')),
                      obtainedMarks: form.get('obtainedMarks') === '' ? null : Number(form.get('obtainedMarks')),
                      isDraft: form.get('publishNow') !== 'on',
                      remarks: String(form.get('remarks') ?? '')
                    });
                    await Promise.all([marksRegQ.refetch(), overview.refetch()]);
                  }}>
                    <div className="form-row">
                      <label>Student<select name="studentId" required><option value="">Select student</option>
                        {(marksRegQ.data?.rows ?? []).map((r: any) => <option key={r.studentId} value={r.studentId}>{r.pin ? `${r.pin} · ` : ''}{r.name}</option>)}
                      </select></label>
                      <label>Category<select name="categoryId" required>
                        {(marksRegQ.data?.categories ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select></label>
                      <Field name="title" title="Assessment title" defaultValue="Assessment 1" />
                    </div>
                    <div className="form-row">
                      <Field name="maxMarks" title="Max marks" type="number" min={1} defaultValue={100} />
                      <Field name="obtainedMarks" title="Obtained marks" type="number" min={0} />
                      <label>Remarks (optional)<input name="remarks" placeholder="Optional evaluator remarks" /></label>
                    </div>
                    <label className="check"><input type="checkbox" name="publishNow" defaultChecked /> Publish immediately</label>
                  </Form>
                ) : (
                  <p className="muted" style={{ margin: 0 }}>
                    Assign at least one subject to this section in the <Link className="text-link" to={`/sections/${id}/subjects`}>Subjects tab</Link> and select an evaluation period to enter marks.
                  </p>
                )}
              </div>
            )}
            <div className="table-wrap">
              <table>
                <thead><tr><th>PIN</th><th>Student</th><th>Evaluated Components</th><th>Subject Totals</th><th>Overall Marks</th><th>Percentage</th><th>Result Status</th><th>Rank</th></tr></thead>
                <tbody>
                  {(marksRegQ.data?.rows ?? []).map((r: any) => (
                    <tr key={r.studentId}>
                      <td>{r.pin}</td>
                      <td><Link className="text-link" to={`/students/${r.studentId}/profile`}>{r.name}</Link></td>
                      <td>{r.records.map((rec: any) => `${rec.category.name}: ${rec.exempted ? 'Exempted' : `${rec.obtainedMarks ?? '—'}/${rec.maxMarks}`}`).join(' · ') || 'No records'}</td>
                      <td>{r.subjectMarks.map((sm: any) => `${sm.obtainedMarks}/${sm.maxMarks} (${sm.status})`).join(', ') || '—'}</td>
                      <td>{r.totalObtainedMarks !== null ? `${r.totalObtainedMarks} / ${r.totalMaxMarks}` : 'Pending'}</td>
                      <td>{r.academicPercentage !== null ? `${r.academicPercentage}%` : '—'}</td>
                      <td><span className="pill">{label(r.resultStatus)}</span></td>
                      <td>{r.sectionRank ? `#${r.sectionRank}` : 'Pending'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        );
      })()}

      {tab === 'rankings' && (
        <section className="panel stack">
          <div className="section-head">
            <h3>Academic Rankings ({label(rankScope)})</h3>
            <div className="inline">
              {canGradeSubject && (
                <Action run={async () => {
                  await api('/rankings/calculate', 'POST', { evaluationPeriodId: activePeriodId, sectionId: id });
                  await rankingsQ.refetch();
                }}><RefreshCw size={15} /> Recalculate Rankings</Action>
              )}
              <button className="secondary" onClick={() => downloadFile(`/reports/academic?type=RANKINGS&format=CSV&sectionId=${id}&evaluationPeriodId=${activePeriodId}`, `rankings-${sec.name}.csv`)}>CSV</button>
              <button className="secondary" onClick={() => downloadFile(`/reports/academic?type=RANKINGS&format=PDF&sectionId=${id}&evaluationPeriodId=${activePeriodId}`, `rankings-${sec.name}.pdf`)}>PDF</button>
            </div>
          </div>
          <div className="inline">
            {(['SECTION', 'CLASS', 'BRANCH', 'DEPARTMENT'] as const).map(sc => (
              <button key={sc} className={rankScope === sc ? 'primary' : 'secondary'} onClick={() => setRankScope(sc)}>{label(sc)} Rank</button>
            ))}
          </div>
          {role === 'STUDENT' ? (
            <p className="muted">Detailed ranking registers are available to faculty. Open <Link className="text-link" to="/my-results">My Results & Ranks</Link> or the Leaderboard tab.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Rank</th><th>PIN</th><th>Student</th><th>Section</th><th>Obtained</th><th>Max</th><th>Percentage</th><th>Status</th></tr></thead>
                <tbody>
                  {(rankingsQ.data ?? []).map((r: any) => (
                    <tr key={r.id}>
                      <td><strong>{r.rank ? `#${r.rank}` : 'Pending Result'}</strong></td>
                      <td>{r.student.pin}</td>
                      <td>{r.student.name}</td>
                      <td>{r.section?.name ?? '—'}</td>
                      <td>{r.obtainedMarks}</td>
                      <td>{r.maxMarks}</td>
                      <td>{r.percentage}%</td>
                      <td>{label(r.resultStatus)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'leaderboard' && (
        <section className="panel stack">
          <h3>Achievement Leaderboard (Privacy-Protected)</h3>
          <p className="muted">Only students who opt in appear on the peer-facing leaderboard. Detailed marks, PIN numbers, and emails are never exposed.</p>
          {role === 'STUDENT' && leaderboardQ.data && (
            <>
              <div className="inline">
                <Action run={async () => { await api('/rankings/preference', 'POST', { enabled: !leaderboardQ.data.rankingOptIn }); await leaderboardQ.refetch(); }}>
                  {leaderboardQ.data.rankingOptIn ? 'Opt out of leaderboard' : 'Join leaderboard'}
                </Action>
              </div>
              <div className="table-wrap"><table><thead><tr><th>Rank</th><th>Display Name</th><th>Verified Points</th></tr></thead><tbody>
                {leaderboardQ.data.rankings.map((r: any, idx: number) => <tr key={idx}><td>#{r.rank}</td><td>{r.name}</td><td>{r.points}</td></tr>)}
              </tbody></table></div>
            </>
          )}
        </section>
      )}

      {tab === 'announcements' && (
        <section className="panel stack">
          <h3>Section & Department Announcements</h3>
          {(noticesQ.data ?? []).map((n: any) => (
            <article className="inset" key={n.id}>
              <strong>{n.title}</strong>
              <p className="preserve">{n.body}</p>
            </article>
          ))}
        </section>
      )}

      {tab === 'reports' && (
        <section className="panel stack">
          <h3>Authorized Section Reports (CSV & PDF)</h3>
          <div className="form-row">
            {[
              ['RESULTS', 'PIN-wise Academic Results'],
              ['RANKINGS', 'Section & Cohort Rankings'],
              ['PHYSICAL_NOTES', 'Physical Notebook Verification Register'],
              ['FACULTY_ALLOCATION', 'Faculty Allocation Roster']
            ].map(([type, title]) => (
              <article className="inset" key={type}>
                <strong>{title}</strong>
                <div className="inline" style={{ marginTop: '8px' }}>
                  <button className="secondary" onClick={() => downloadFile(`/reports/academic?type=${type}&format=CSV&sectionId=${id}&evaluationPeriodId=${activePeriodId}`, `${type.toLowerCase()}-${sec.name}.csv`)}><Download size={14} /> CSV</button>
                  <button className="secondary" onClick={() => downloadFile(`/reports/academic?type=${type}&format=PDF&sectionId=${id}&evaluationPeriodId=${activePeriodId}`, `${type.toLowerCase()}-${sec.name}.pdf`)}><FileText size={14} /> PDF</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
