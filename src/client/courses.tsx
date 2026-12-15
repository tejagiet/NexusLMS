import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  Code2,
  FileText,
  Film,
  Globe,
  Layers3,
  LayoutGrid,
  List,
  Lock,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
  Users
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { academicDate, academicDeadline, api, label, probeVideoDurationSeconds, resolveMediaUrl } from './api';
import { GoogleDriveDocumentUploader, GoogleDriveVideoPlayer, GoogleDriveVideoUploader, type CourseDocumentAsset, type DriveVideoAsset } from './google-drive';
import { CourseOperations } from './operations';
import type { Course, CourseDetail, Lesson, Media, Student } from './types';
import { Action, Area, Empty, ErrorMessage, Field, Form, Loading, PageTitle } from './ui';

const InAppPdfViewer = lazy(() => import('./pdf-viewer').then(m => ({ default: m.InAppPdfViewer })));

const SEMESTERS = [
  'All Semesters',
  'First Year (Semesters 1 and 2)',
  'Semester 3',
  'Semester 4',
  'Semester 5',
  'Semester 6',
  'Industrial training'
] as const;

const STATUS_TABS = [
  '',
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'PUBLISHED',
  'ACTIVE',
  'HIDDEN',
  'COMPLETED',
  'ARCHIVED',
  'DELETED'
] as const;

function statusClass(status: string) {
  return 'status-pill status-' + status.toLowerCase();
}

function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return secs ? `${mins}m ${secs}s` : `${mins} min`;
}

function scopeSummary(course: Pick<Course, 'collegeWide' | 'targets' | 'audienceSectionId'>) {
  if (course.collegeWide) return 'College-wide';
  const sectionCount = new Set([
    ...(course.audienceSectionId ? [course.audienceSectionId] : []),
    ...(course.targets?.flatMap(t => (t.sectionId ? [t.sectionId] : [])) ?? [])
  ]).size;
  if (sectionCount > 0) return `${sectionCount} section${sectionCount === 1 ? '' : 's'}`;
  return 'Department scope';
}

export function CourseCard({
  course,
  student,
  onMove
}: {
  course: Course;
  student: boolean;
  onMove?: { canUp: boolean; canDown: boolean; move: (dir: 'up' | 'down') => Promise<void> };
}) {
  const client = useQueryClient();
  const enrolled = course.enrollments.length > 0;
  const scopeLabel = scopeSummary(course);
  return (
    <article className="course-card">
      <div className="course-cover">
        <div className="course-cover-top">
          <span className="pill">{label(course.category)}</span>
          {!student ? (
            <span className={statusClass(course.status)}>{label(course.status)}</span>
          ) : enrolled ? (
            <span className="status-pill status-published">Enrolled</span>
          ) : null}
        </div>
        <Code2 size={32} />
        <span>{course.subjectCode}</span>
        <i />
        <b />
      </div>
      <div className="course-body">
        <h3>{course.title}</h3>
        <p>{course.description}</p>
        <div className="course-tags">
          <span className="course-tag">{course.branch}</span>
          <span className="course-tag">{course.semester}</span>
          <span className="course-tag">
            {course.collegeWide ? <Globe size={11} /> : <Users size={11} />}
            {scopeLabel}
          </span>
          {course.sequentialUnlock && (
            <span className="course-tag">
              <Lock size={11} /> Sequential
            </span>
          )}
        </div>
        <div className="course-meta">
          <span>{course.owner.name}</span>
          <span>
            <Layers3 size={14} /> {course._count.lessons} {course._count.lessons === 1 ? 'lesson' : 'lessons'}
          </span>
        </div>
        <div className="course-foot" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          {!student && course.status === 'DELETED' ? (
            <div className="inline" style={{ width: '100%', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <Action
                run={async () => {
                  await api('/courses/' + course.id + '/lifecycle', 'POST', { action: 'restore' });
                  await client.invalidateQueries({ queryKey: ['courses'] });
                }}
              >
                <RotateCcw size={14} /> Restore
              </Action>
              <Action
                className="secondary"
                run={async () => {
                  if (!window.confirm(`Permanently delete "${course.title}"? This removes all lessons, media records, enrollments, and submissions forever.`)) {
                    return;
                  }
                  await api('/courses/' + course.id + '/lifecycle', 'POST', { action: 'permanent_delete' });
                  await client.invalidateQueries({ queryKey: ['courses'] });
                }}
              >
                <Trash2 size={14} /> Delete permanently
              </Action>
            </div>
          ) : (
            <>
              {student && !enrolled ? (
                course.category === 'MANDATORY' && !course.collegeWide ? (
                  <span className="muted" style={{ fontSize: '.82rem' }}>Enrollment assigned by faculty</span>
                ) : (
                  <Action
                    run={async () => {
                      await api('/courses/' + course.id + '/enroll', 'POST', {});
                      await client.invalidateQueries({ queryKey: ['courses'] });
                    }}
                  >
                    Enroll
                  </Action>
                )
              ) : (
                <Link className="text-link" to={'/courses/' + course.id}>
                  {student ? 'Open course' : 'Manage course'} <ArrowRight size={15} />
                </Link>
              )}
              {!student && onMove && (
                <div className="inline" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!onMove.canUp}
                    title="Move course up"
                    onClick={() => void onMove.move('up')}
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!onMove.canDown}
                    title="Move course down"
                    onClick={() => void onMove.move('down')}
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
}

export function Catalog({ student, mine = false }: { student: boolean; mine?: boolean }) {
  const client = useQueryClient();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [semester, setSemester] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  const counts = useQuery({
    queryKey: ['courses', 'counts'],
    queryFn: () => api<Record<string, number>>('/courses/counts'),
    enabled: !student
  });
  const query = useQuery({
    queryKey: ['courses', status],
    queryFn: () => api<Course[]>('/courses' + (status ? '?status=' + status : ''))
  });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return query.data?.filter(course => {
      if (mine && !course.enrollments.length) return false;
      if (category && course.category !== category) return false;
      if (semester && course.semester !== semester) return false;
      if (!q) return true;
      return [
        course.title,
        course.description,
        course.subjectCode,
        course.branch,
        course.semester,
        course.owner.name,
        ...(course.subjectMappings?.map(m => `${m.subject.code} ${m.subject.name}`) ?? [])
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [query.data, mine, category, semester, search]);

  const semesterOptions = useMemo(() => {
    const set = new Set<string>(query.data?.map(c => c.semester) ?? []);
    return [...set].sort();
  }, [query.data]);

  const activeTotal = counts.data
    ? Object.entries(counts.data)
        .filter(([key]) => !['ARCHIVED', 'DELETED'].includes(key))
        .reduce((sum, [, n]) => sum + n, 0)
    : 0;
  const publishedTotal = (counts.data?.PUBLISHED ?? 0) + (counts.data?.ACTIVE ?? 0) + (counts.data?.COMPLETED ?? 0);
  const pendingTotal = counts.data?.PENDING_REVIEW ?? 0;
  const draftTotal = counts.data?.DRAFT ?? 0;
  const lessonsInView = rows?.reduce((sum, c) => sum + c._count.lessons, 0) ?? 0;
  const hasFilters = Boolean(search || category || semester || status);
  const canReorderCatalog = !student && !mine && !search && !category && !semester;

  async function moveCourse(courseId: string, direction: 'up' | 'down') {
    await api('/courses/reorder', 'POST', {
      courseId,
      direction,
      ...(status ? { statusFilter: status } : {})
    });
    await client.invalidateQueries({ queryKey: ['courses'] });
  }

  return (
    <>
      <div className="section-head">
        <PageTitle
          tag={student ? 'Learning workspace' : 'Curriculum studio'}
          title={mine ? 'My courses' : student ? 'Course catalog' : 'Course management'}
          description={
            mine
              ? 'Return to your enrolled courses, video lessons, and assignments.'
              : student
                ? 'Explore your assigned mandatory, elective, and additional courses.'
                : 'Design curriculum, attach videos and materials, target sections, and publish courses.'
          }
        />
        {!student && (
          <Link className="primary" to="/courses/new">
            <Plus size={18} /> Create course
          </Link>
        )}
      </div>

      {!student && counts.data && (
        <div className="stats monitor-stats">
          <article className="stat">
            <span><BookOpen size={18} /></span>
            <strong>{activeTotal}</strong>
            <small>Active catalog ({publishedTotal} live)</small>
          </article>
          <article className="stat">
            <span><CheckCircle2 size={18} /></span>
            <strong>{publishedTotal}</strong>
            <small>Published &amp; active courses</small>
          </article>
          <article className="stat" style={{ cursor: 'pointer' }} onClick={() => setStatus('PENDING_REVIEW')}>
            <span><ShieldCheck size={18} /></span>
            <strong>{pendingTotal}</strong>
            <small>Pending review (click to filter)</small>
          </article>
          <article className="stat" style={{ cursor: 'pointer' }} onClick={() => setStatus('DRAFT')}>
            <span><Layers3 size={18} /></span>
            <strong>{draftTotal}</strong>
            <small>Draft courses · {lessonsInView} lessons in view</small>
          </article>
        </div>
      )}

      {!student && (
        <div className="tabs" role="tablist" aria-label="Course status filters">
          {STATUS_TABS.map(item => {
            const count = counts.data ? (item ? (counts.data[item] ?? 0) : activeTotal) : undefined;
            return (
              <button
                type="button"
                className={status === item ? 'selected' : ''}
                key={item}
                onClick={() => setStatus(item)}
              >
                {item ? label(item) : 'All courses'}
                {count !== undefined ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>
      )}

      <div className="toolbar" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          aria-label="Search courses"
          placeholder="Search title, subject code, branch, or faculty"
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
        <select aria-label="Course category" value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">All categories</option>
          <option value="MANDATORY">Mandatory</option>
          <option value="ELECTIVE">Elective</option>
          <option value="ADDITIONAL">Additional</option>
        </select>
        {semesterOptions.length > 0 && (
          <select aria-label="Course semester" value={semester} onChange={event => setSemester(event.target.value)}>
            <option value="">All semesters</option>
            {semesterOptions.map(sem => (
              <option key={sem} value={sem}>{sem}</option>
            ))}
          </select>
        )}
        {hasFilters && (
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setSearch('');
              setCategory('');
              setSemester('');
              setStatus('');
            }}
          >
            Reset
          </button>
        )}
        {!student && (
          <div className="view-toggle" style={{ marginLeft: 'auto' }} aria-label="Layout toggle">
            <button
              type="button"
              className={viewMode === 'grid' ? 'active' : ''}
              onClick={() => setViewMode('grid')}
            >
              <LayoutGrid size={15} /> Cards
            </button>
            <button
              type="button"
              className={viewMode === 'table' ? 'active' : ''}
              onClick={() => setViewMode('table')}
            >
              <List size={15} /> Table
            </button>
          </div>
        )}
      </div>

      <ErrorMessage error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : rows?.length ? (
        !student && viewMode === 'table' ? (
          <section className="panel">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Course</th>
                    <th>Category</th>
                    <th>Branch &amp; Semester</th>
                    <th>Scope</th>
                    <th>Lessons</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((course, idx) => (
                    <tr key={course.id}>
                      <td><span className="pin-badge">{course.subjectCode}</span></td>
                      <td>
                        <Link className="text-link" to={'/courses/' + course.id}>{course.title}</Link>
                        <small style={{ display: 'block' }}>{course.owner.name}</small>
                      </td>
                      <td>{label(course.category)}</td>
                      <td>{course.branch} · {course.semester}</td>
                      <td>
                        {scopeSummary(course)}
                        {course.sequentialUnlock ? ' · Sequential' : ''}
                      </td>
                      <td>{course._count.lessons}</td>
                      <td><span className={statusClass(course.status)}>{label(course.status)}</span></td>
                      <td>
                        <div className="inline" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {course.status === 'DELETED' ? (
                            <>
                              <Action
                                run={async () => {
                                  await api('/courses/' + course.id + '/lifecycle', 'POST', { action: 'restore' });
                                  await client.invalidateQueries({ queryKey: ['courses'] });
                                }}
                              >
                                <RotateCcw size={14} /> Restore
                              </Action>
                              <Action
                                className="secondary"
                                run={async () => {
                                  if (!window.confirm(`Permanently delete "${course.title}"? This removes all lessons, media records, enrollments, and submissions forever.`)) {
                                    return;
                                  }
                                  await api('/courses/' + course.id + '/lifecycle', 'POST', { action: 'permanent_delete' });
                                  await client.invalidateQueries({ queryKey: ['courses'] });
                                }}
                              >
                                <Trash2 size={14} /> Delete permanently
                              </Action>
                            </>
                          ) : (
                            <>
                              {canReorderCatalog && (
                                <>
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={idx === 0}
                                    title="Move course up"
                                    onClick={() => void moveCourse(course.id, 'up')}
                                  >
                                    <ArrowUp size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={idx === rows.length - 1}
                                    title="Move course down"
                                    onClick={() => void moveCourse(course.id, 'down')}
                                  >
                                    <ArrowDown size={13} />
                                  </button>
                                </>
                              )}
                              <Link className="secondary" to={'/courses/' + course.id}>
                                Manage <ArrowRight size={14} />
                              </Link>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <div className="course-grid">
            {rows.map((course, idx) => (
              <CourseCard
                key={course.id}
                course={course}
                student={student}
                onMove={canReorderCatalog ? {
                  canUp: idx > 0,
                  canDown: idx < rows.length - 1,
                  move: dir => moveCourse(course.id, dir)
                } : undefined}
              />
            ))}
          </div>
        )
      ) : (
        query.isSuccess && (
          <Empty title="No courses found">
            {!student && (
              <Link className="text-link" to="/courses/new">
                Create your first course <ArrowRight size={15} />
              </Link>
            )}
          </Empty>
        )
      )}
    </>
  );
}

export function NewCourse() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const subjectsQ = useQuery({
    queryKey: ['academics-subjects-list'],
    queryFn: () => api<{ id: string; code: string; name: string; branch?: { name: string } | null; semesterLabel?: string }[]>('/academics/subjects')
  });
  const sectionsQ = useQuery({
    queryKey: ['academics-sections-list'],
    queryFn: () => api<{ id: string; name: string; semester: string; branch: { name: string; department: { name: string } } }[]>('/academics/sections')
  });

  const [subjectId, setSubjectId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [title, setTitle] = useState('');
  const [subjectCode, setSubjectCode] = useState('');
  const [branch, setBranch] = useState('All Branches');
  const [semester, setSemester] = useState<string>('All Semesters');
  const [category, setCategory] = useState('MANDATORY');
  const [description, setDescription] = useState('');
  const [collegeWide, setCollegeWide] = useState(true);
  const [sequentialUnlock, setSequentialUnlock] = useState(false);

  function pickSubject(id: string) {
    setSubjectId(id);
    const sub = subjectsQ.data?.find(s => s.id === id);
    if (!sub) return;
    if (!subjectCode) setSubjectCode(sub.code);
    if (!title) setTitle(sub.name);
    if (!branch && sub.branch?.name) setBranch(sub.branch.name);
  }

  return (
    <>
      <div className="section-head">
        <PageTitle
          tag="Course management"
          title="Create a course"
          description="Set up the course metadata, link an institutional subject, and configure initial visibility."
        />
        <Link className="secondary" to="/courses">
          <ArrowLeft size={16} /> Back to courses
        </Link>
      </div>

      <div className="course-studio-grid">
        <section className="panel">
          <h3>Course details</h3>
          <Form
            text="Create draft"
            submit={async () => {
              const row = await api<Course>('/courses', 'POST', {
                title,
                description,
                subjectCode,
                branch,
                semester,
                category,
                ...(subjectId ? { subjectId } : {}),
                ...(sectionId && !collegeWide ? { sectionId } : {}),
                collegeWide,
                sequentialUnlock
              });
              await client.invalidateQueries({ queryKey: ['courses'] });
              navigate('/courses/' + row.id);
            }}
          >
            {subjectsQ.data && subjectsQ.data.length > 0 && (
              <label>
                Link academic subject (optional)
                <select value={subjectId} onChange={e => pickSubject(e.target.value)}>
                  <option value="">Custom / Select later</option>
                  {subjectsQ.data.map(sub => (
                    <option key={sub.id} value={sub.id}>
                      {sub.code} — {sub.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Course title
              <input
                required
                name="title"
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="e.g. Data Structures & Algorithms"
              />
            </label>
            <label>
              Description
              <textarea
                required
                name="description"
                rows={4}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Summarize learning outcomes, syllabus scope, and practical expectations."
              />
            </label>
            <div className="form-row">
              <label>
                Subject code
                <input
                  required
                  name="subjectCode"
                  value={subjectCode}
                  onChange={e => setSubjectCode(e.target.value)}
                  placeholder="e.g. CM-301"
                />
              </label>
              <label>
                Branch
                <input
                  required
                  name="branch"
                  value={branch}
                  onChange={e => setBranch(e.target.value)}
                  placeholder="e.g. Computer Engineering"
                />
              </label>
            </div>
            <div className="form-row">
              <label>
                Semester
                <select name="semester" value={semester} onChange={e => setSemester(e.target.value)}>
                  {SEMESTERS.map(item => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select name="category" value={category} onChange={e => setCategory(e.target.value)}>
                  <option value="MANDATORY">Mandatory</option>
                  <option value="ELECTIVE">Elective</option>
                  <option value="ADDITIONAL">Additional</option>
                </select>
              </label>
            </div>

            <fieldset className="stack">
              <legend>Delivery &amp; audience scope</legend>
              <label className="check">
                <input
                  type="checkbox"
                  checked={collegeWide}
                  onChange={e => setCollegeWide(e.target.checked)}
                />
                Allocate for all &amp; every semester (College-wide: all departments, branches, semesters, sections &amp; auto-enroll on publish)
              </label>
              {!collegeWide && sectionsQ.data && sectionsQ.data.length > 0 && (
                <label>
                  Primary target section (optional)
                  <select value={sectionId} onChange={e => setSectionId(e.target.value)}>
                    <option value="">All eligible students in department</option>
                    {sectionsQ.data.map(sec => (
                      <option key={sec.id} value={sec.id}>
                        {[sec.branch.department.name, sec.branch.name, sec.semester, sec.name].join(' / ')}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={sequentialUnlock}
                  onChange={e => setSequentialUnlock(e.target.checked)}
                />
                Enforce sequential video lesson unlocking
              </label>
            </fieldset>
          </Form>
        </section>

        <aside className="stack">
          <section className="panel stack">
            <span className="eyebrow">Live catalog preview</span>
            <article className="course-card">
              <div className="course-cover">
                <div className="course-cover-top">
                  <span className="pill">{label(category)}</span>
                  <span className="status-pill status-draft">Draft</span>
                </div>
                <Code2 size={32} />
                <span>{subjectCode || 'CODE'}</span>
                <i />
                <b />
              </div>
              <div className="course-body">
                <h3>{title || 'Untitled course'}</h3>
                <p>{description || 'Your course description will appear here in the catalog.'}</p>
                <div className="course-tags">
                  <span className="course-tag">{branch || 'Branch'}</span>
                  <span className="course-tag">{semester}</span>
                  <span className="course-tag">{collegeWide ? 'College-wide' : sectionId ? '1 section' : 'Department scope'}</span>
                </div>
              </div>
            </article>
          </section>

          <section className="panel stack">
            <h3>Publishing workflow</h3>
            <div className="checklist">
              <div className="checklist-item ready"><span>1. Create draft course</span><span className="pill">Current step</span></div>
              <div className="checklist-item"><span>2. Add topics &amp; upload MP4 / PDFs</span><span className="muted">Next</span></div>
              <div className="checklist-item"><span>3. Submit for HOD / Principal review</span><span className="muted">Approval</span></div>
              <div className="checklist-item"><span>4. Publish &amp; assign daily learning</span><span className="muted">Live</span></div>
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}

function CourseAudience({ course, refresh }: { course: CourseDetail; refresh: () => Promise<unknown> }) {
  const query = useQuery({
    queryKey: ['course', course.id, 'audience'],
    queryFn: () =>
      api<{
        sectionId: string | null;
        sections: {
          id: string;
          name: string;
          semester: string;
          branch: { id: string; name: string; department: { id: string; name: string } };
        }[];
      }>('/courses/' + course.id + '/audience')
  });
  const subjects = useQuery({
    queryKey: ['academics-subjects-list'],
    queryFn: () => api<{ id: string; code: string; name: string }[]>('/academics/subjects')
  });

  const [selectedSections, setSelectedSections] = useState<string[]>(() =>
    course.targets?.flatMap(t => (t.sectionId ? [t.sectionId] : [])) ?? []
  );
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>(() =>
    course.subjectMappings?.map(m => m.subject.id) ?? (course.subject ? [course.subject.id] : [])
  );
  const [collegeWide, setCollegeWide] = useState(() => Boolean(course.collegeWide));
  const [sequentialUnlock, setSequentialUnlock] = useState(() => Boolean(course.sequentialUnlock));
  const [sectionSearch, setSectionSearch] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    setSelectedSections(course.targets?.flatMap(t => (t.sectionId ? [t.sectionId] : [])) ?? []);
    setSelectedSubjects(course.subjectMappings?.map(m => m.subject.id) ?? (course.subject ? [course.subject.id] : []));
    setCollegeWide(Boolean(course.collegeWide));
    setSequentialUnlock(Boolean(course.sequentialUnlock));
  }, [course.id, course.collegeWide, course.sequentialUnlock, course.targets, course.subjectMappings, course.subject]);

  const filteredSections = (query.data?.sections ?? []).filter(sec =>
    [sec.branch.department.name, sec.branch.name, sec.semester, sec.name]
      .join(' ')
      .toLowerCase()
      .includes(sectionSearch.toLowerCase())
  );

  return (
    <section className="panel stack">
      <div className="panel-head">
        <div>
          <h3>Visibility &amp; multi-target academic mapping</h3>
          <small className="muted">Control which sections, branches, and subjects link to this course.</small>
        </div>
        <span className="pill">{scopeSummary(course)}</span>
      </div>
      <ErrorMessage error={query.error || subjects.error} />
      {query.isPending && <Loading />}
      {query.data && (
        <>
          <Form
            text="Save primary section"
            reset={false}
            submit={async form => {
              await api('/courses/' + course.id + '/audience', 'PATCH', { sectionId: form.get('sectionId') || null });
              await refresh();
            }}
          >
            <label>
              Primary eligible section
              <select name="sectionId" defaultValue={query.data.sectionId ?? ''}>
                <option value="">All eligible students</option>
                {query.data.sections.map(section => (
                  <option key={section.id} value={section.id}>
                    {[section.branch.department.name, section.branch.name, section.semester, section.name].join(' / ')}
                  </option>
                ))}
              </select>
            </label>
          </Form>

          <hr />

          <div className="stack">
            <div className="form-row">
              <label className="check">
                <input type="checkbox" checked={collegeWide} onChange={e => setCollegeWide(e.target.checked)} />
                Allocate for all &amp; every semester (All departments, branches, semesters &amp; sections)
              </label>
              <label className="check">
                <input type="checkbox" checked={sequentialUnlock} onChange={e => setSequentialUnlock(e.target.checked)} />
                Enforce sequential video lesson unlocking
              </label>
            </div>

            <fieldset className="stack">
              <legend>Target multiple sections ({selectedSections.length} selected)</legend>
              <div className="row wrap">
                <input
                  style={{ flex: '1 1 220px' }}
                  placeholder="Filter sections by department, branch, or name"
                  value={sectionSearch}
                  onChange={e => setSectionSearch(e.target.value)}
                />
                {filteredSections.length > 0 && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      const allIds = filteredSections.map(s => s.id);
                      const allSelected = allIds.every(sid => selectedSections.includes(sid));
                      setSelectedSections(allSelected ? [] : [...new Set([...selectedSections, ...allIds])]);
                    }}
                  >
                    {filteredSections.every(s => selectedSections.includes(s.id)) ? 'Clear sections' : 'Select all sections'}
                  </button>
                )}
              </div>
              <div className="check-scroll">
                {filteredSections.map(sec => (
                  <label key={sec.id} className="check">
                    <input
                      type="checkbox"
                      checked={selectedSections.includes(sec.id)}
                      onChange={e =>
                        setSelectedSections(prev => (e.target.checked ? [...prev, sec.id] : prev.filter(x => x !== sec.id)))
                      }
                    />
                    {[sec.branch.department.name, sec.branch.name, sec.semester, sec.name].join(' / ')}
                  </label>
                ))}
              </div>
            </fieldset>

            {subjects.data && subjects.data.length > 0 && (
              <fieldset className="stack">
                <legend>Map academic subjects ({selectedSubjects.length} selected)</legend>
                <div className="check-scroll">
                  {subjects.data.map(sub => (
                    <label key={sub.id} className="check">
                      <input
                        type="checkbox"
                        checked={selectedSubjects.includes(sub.id)}
                        onChange={e =>
                          setSelectedSubjects(prev => (e.target.checked ? [...prev, sub.id] : prev.filter(x => x !== sub.id)))
                        }
                      />
                      {sub.code} — {sub.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <div className="row wrap">
              <Action
                run={async () => {
                  setSavedMsg('');
                  await api('/courses/' + course.id + '/targets', 'PATCH', {
                    collegeWide,
                    sequentialUnlock,
                    subjectIds: selectedSubjects,
                    targets: selectedSections.map(sectionId => ({ sectionId }))
                  });
                  await refresh();
                  setSavedMsg('Targeting and subject mappings saved.');
                }}
              >
                Save multi-target mapping
              </Action>
              {['PUBLISHED', 'ACTIVE'].includes(course.status) && (
                <Action
                  className="secondary"
                  run={async () => {
                    setSavedMsg('');
                    const res = await api<{ allocatedCount?: number; totalEnrolled?: number }>('/courses/' + course.id + '/targets', 'PATCH', {
                      collegeWide,
                      sequentialUnlock,
                      allocateAll: true,
                      subjectIds: selectedSubjects,
                      targets: selectedSections.map(sectionId => ({ sectionId }))
                    });
                    await refresh();
                    setSavedMsg(`Mapping saved & allocated (${res.allocatedCount ?? 0} newly enrolled, ${res.totalEnrolled ?? 0} total).`);
                  }}
                >
                  Save &amp; Allocate to All Matching Students
                </Action>
              )}
              {savedMsg && <span className="success">{savedMsg}</span>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function UploadMedia({ courseId, lessonId, videoOnly, done }: { courseId: string; lessonId: string; videoOnly: boolean; done: () => Promise<unknown> }) {
  const [percentage, setPercentage] = useState<number | null>(null);
  const [error, setError] = useState<unknown>();
  const [drag, setDrag] = useState(false);
  const [complete, setComplete] = useState(false);
  const active = useRef<XMLHttpRequest | null>(null);
  const busy = useRef(false);
  useEffect(() => () => active.current?.abort(), []);

  async function upload(file?: File) {
    if (!file || busy.current) return;
    busy.current = true;
    setError(undefined);
    setPercentage(0);
    setComplete(false);
    try {
      const mime = file.type || (file.name.endsWith('.vtt') ? 'text/vtt' : '');
      if (videoOnly && mime !== 'video/mp4') throw new Error('Choose an MP4 video for this lesson');
      const detectedDuration = mime.startsWith('video/') ? await probeVideoDurationSeconds(file) : undefined;
      const reservation = await api<{ id: string; url: string }>('/media/upload-url', 'POST', {
        courseId,
        lessonId,
        name: file.name,
        mime,
        bytes: file.size
      });
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        active.current = xhr;
        xhr.open('PUT', reservation.url);
        xhr.setRequestHeader('Content-Type', mime);
        xhr.upload.onprogress = event => event.lengthComputable && setPercentage(Math.round((event.loaded / event.total) * 100));
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('Storage returned HTTP ' + xhr.status)));
        xhr.onerror = () => reject(new Error('Storage could not be reached. Check storage CORS and retry.'));
        xhr.onabort = () => reject(new Error('Upload canceled'));
        xhr.send(file);
      });
      await api('/media/complete-upload', 'POST', { id: reservation.id, ...(detectedDuration ? { duration: detectedDuration } : {}) });
      await done();
      setComplete(true);
    } catch (failure) {
      setError(failure);
    } finally {
      active.current = null;
      busy.current = false;
      setPercentage(null);
    }
  }

  return (
    <div
      className={'upload-zone' + (drag ? ' dragging' : '')}
      onDragOver={event => {
        event.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={event => {
        event.preventDefault();
        setDrag(false);
        void upload(event.dataTransfer.files[0]);
      }}
    >
      <Upload size={19} />
      <label>
        {videoOnly ? 'Choose or drop an MP4 video' : 'Choose or drop MP4, PDF or WebVTT'}
        <input
          type="file"
          accept={videoOnly ? 'video/mp4' : 'video/mp4,application/pdf,.vtt'}
          disabled={percentage !== null}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            void upload(file);
          }}
        />
      </label>
      {percentage !== null && (
        <>
          <progress value={percentage} max={100} />
          <span>{percentage}%</span>
          <button className="secondary" type="button" onClick={() => active.current?.abort()}>
            Cancel upload
          </button>
        </>
      )}
      {complete && <span className="success">Media attached</span>}
      <ErrorMessage error={error} />
    </div>
  );
}

function Video({ media, captions, lesson, student, courseId }: { media: Media; captions?: Media; lesson: Lesson; student: boolean; courseId: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['playback', media.id],
    queryFn: () => api<{ url: string; expiresIn: number }>('/media/' + media.id + '/playback-url'),
    refetchOnWindowFocus: false,
    refetchInterval: q => (q.state.data ? Math.max(500, (q.state.data.expiresIn - 20) * 1000) : false)
  });
  const tracks = useQuery({
    queryKey: ['playback', captions?.id],
    queryFn: () => api<{ url: string }>('/media/' + captions?.id + '/playback-url'),
    enabled: Boolean(captions),
    refetchOnWindowFocus: false
  });
  const position = useRef(lesson.progress[0]?.position ?? 0);
  const from = useRef<number | undefined>(undefined);
  const lastTick = useRef<number | undefined>(undefined);
  const pending = useRef(Promise.resolve());
  const [progressError, setProgressError] = useState<unknown>();
  const [streamError, setStreamError] = useState('');

  function save(value: number, flush: boolean) {
    position.current = Math.floor(value);
    if (!student) return;
    if (from.current === undefined) from.current = position.current;
    if (!flush && position.current - from.current < 8) return;
    const start = from.current;
    const end = position.current;
    from.current = end;
    pending.current = pending.current.then(async () => {
      try {
        const progress = await api<{ position: number; completed: boolean }>('/learning/progress', 'POST', {
          lessonId: lesson.id,
          position: end,
          from: start,
          to: end
        });
        client.setQueryData<CourseDetail>(['course', courseId], course =>
          course && {
            ...course,
            lessons: course.lessons.map(item => (item.id === lesson.id ? { ...item, progress: [progress] } : item))
          }
        );
        setProgressError(undefined);
      } catch (error) {
        setProgressError(error);
      }
    });
  }

  return (
    <>
      <ErrorMessage error={query.error || progressError || streamError} />
      {query.isPending && <Loading />}
      {query.data && (
        <video
          aria-label={lesson.title}
          controls
          playsInline
          controlsList="nodownload noplaybackrate"
          disablePictureInPicture
          preload="metadata"
          crossOrigin={captions ? 'anonymous' : undefined}
          src={resolveMediaUrl(query.data.url)}
          onLoadedMetadata={event => {
            const video = event.currentTarget;
            if (position.current > 0) video.currentTime = Math.min(position.current, video.duration);
            setStreamError('');
          }}
          onTimeUpdate={event => {
            const video = event.currentTarget;
            const previous = lastTick.current;
            lastTick.current = video.currentTime;
            if (video.seeking || (previous !== undefined && Math.abs(video.currentTime - previous) > 2)) {
              from.current = undefined;
              return;
            }
            save(video.currentTime, false);
          }}
          onSeeking={() => {
            from.current = undefined;
            lastTick.current = undefined;
          }}
          onSeeked={event => {
            from.current = undefined;
            save(event.currentTarget.currentTime, true);
          }}
          onPause={event => save(event.currentTarget.currentTime, true)}
          onEnded={event => save(event.currentTarget.currentTime, true)}
          onError={() => setStreamError('Video could not be played. Check the file format and storage connection.')}
        >
          {tracks.data && <track kind="captions" src={resolveMediaUrl(tracks.data.url)} srcLang="en" label="English" />}
        </video>
      )}
      {(streamError || query.error) && (
        <Action className="secondary" run={async () => { await query.refetch(); }}>
          Renew video link
        </Action>
      )}
    </>
  );
}

const WORKFLOW_STEPS = [
  { key: 'DRAFT', label: 'Draft' },
  { key: 'PENDING_REVIEW', label: 'Pending review' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'PUBLISHED', label: 'Published' }
] as const;

export function CoursePage({ student, role }: { student: boolean; role: string }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['courses'] }), client.invalidateQueries({ queryKey: ['course', id] })]);
  const query = useQuery({ queryKey: ['course', id], queryFn: () => api<CourseDetail>('/courses/' + id) });
  const driveVideosQ = useQuery({
    queryKey: ['course-drive-videos', id],
    queryFn: () => api<DriveVideoAsset[]>('/videos/course/' + id),
    enabled: Boolean(query.data)
  });
  const documentsQ = useQuery({
    queryKey: ['course-documents', id],
    queryFn: () => api<CourseDocumentAsset[]>('/documents/course/' + id),
    enabled: Boolean(query.data)
  });
  const eligible = useQuery({
    queryKey: ['eligible', id],
    queryFn: () => api<Student[]>('/courses/' + id + '/eligible-students'),
    enabled: !student && Boolean(query.data)
  });

  const [selection, choose] = useState('');
  const [tab, setTab] = useState('Overview');
  const [manageTab, setManageTab] = useState<'curriculum' | 'visibility' | 'daily' | 'lifecycle'>('curriculum');
  const [dailyLessonIds, setDailyLessonIds] = useState<string[]>([]);
  const [allocMsg, setAllocMsg] = useState('');
  const [pdfPreview, setPdfPreview] = useState<{ title: string; url: string } | null>(null);
  const [editingUnit, setEditingUnit] = useState<string | null>(null);
  const [unitDraft, setUnitDraft] = useState('');
  const [editNotice, setEditNotice] = useState('');

  const course = query.data;
  if (!course) return query.isPending ? <Loading /> : <ErrorMessage error={query.error} />;

  const lesson = course.lessons.find(item => item.id === selection) ?? course.lessons[0];
  const index = course.lessons.findIndex(item => item.id === lesson?.id);
  const driveVideos = driveVideosQ.data ?? [];
  const driveVideo = driveVideos.find(v => v.lessonId === lesson?.id && v.uploadStatus === 'COMPLETED' && (!student || v.publicationStatus === 'PUBLISHED'));
  const courseDocs = documentsQ.data ?? [];
  const lessonDocs = courseDocs.filter(d => !d.lessonId || d.lessonId === lesson?.id);
  const otherDocs = courseDocs.filter(d => d.lessonId && d.lessonId !== lesson?.id);
  const video = lesson?.media.find(item => item.mime === 'video/mp4');
  const lessonPdfs = lesson?.media.filter(item => item.mime === 'application/pdf') ?? [];
  const otherPdfs = course.lessons
    .filter(item => item.id !== lesson?.id)
    .flatMap(item => item.media.filter(m => m.mime === 'application/pdf').map(m => ({ ...m, lessonTitle: item.title, lessonId: item.id })));
  const root = '/courses/' + id;

  const isReviewer = ['HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN'].includes(role);
  const completedCount = course.lessons.filter(l => l.progress[0]?.completed).length;
  const completionPct = course.lessons.length ? Math.round((completedCount / course.lessons.length) * 100) : 0;
  const hasReadyVideo = course.lessons.some(l => l.media.some(m => m.mime === 'video/mp4') || driveVideos.some(v => v.lessonId === l.id && v.uploadStatus === 'COMPLETED'));
  const hasTargets = Boolean(course.collegeWide || course.audienceSectionId || course.targets?.length);
  const videoLessons = course.lessons.filter(item => item.media.some(media => media.mime === 'video/mp4'));

  // Group playlist lessons by unit while preserving original position order
  const unitGroups: { unit: string; items: { lesson: Lesson; number: number }[] }[] = [];
  course.lessons.forEach((item, idx) => {
    const unitName = item.unit || 'General';
    const last = unitGroups.at(-1);
    if (last && last.unit === unitName) last.items.push({ lesson: item, number: idx + 1 });
    else unitGroups.push({ unit: unitName, items: [{ lesson: item, number: idx + 1 }] });
  });

  const toggleTopicCompletion = async (lessonId: string, completed: boolean) => {
    const updated = await api<{ position: number; completed: boolean }>('/learning/lessons/' + lessonId + '/complete', 'POST', { completed });
    client.setQueryData<CourseDetail>(['course', course.id], prev =>
      prev && {
        ...prev,
        lessons: prev.lessons.map(item => (item.id === lessonId ? { ...item, progress: [updated] } : item))
      }
    );
    await Promise.all([
      client.invalidateQueries({ queryKey: ['courses'] }),
      client.invalidateQueries({ queryKey: ['daily'] }),
      client.invalidateQueries({ queryKey: ['student-analytics'] })
    ]);
  };

  const stepIndex =
    course.status === 'DRAFT' ? 0
      : course.status === 'PENDING_REVIEW' ? 1
        : course.status === 'APPROVED' ? 2
          : ['PUBLISHED', 'ACTIVE', 'COMPLETED'].includes(course.status) ? 3
            : -1;

  return (
    <>
      <Link className="text-link" to="/courses" style={{ marginBottom: '10px' }}>
        <ArrowLeft size={16} /> Back to courses
      </Link>

      <section className="course-header-card">
        <div className="section-head" style={{ alignItems: 'flex-start' }}>
          <div>
            <div className="inline" style={{ flexWrap: 'wrap', marginBottom: '6px' }}>
              <span className="pin-badge">{course.subjectCode}</span>
              <span className="pill">{label(course.category)}</span>
              {!student && <span className={statusClass(course.status)}>{label(course.status)}</span>}
              <span className="course-tag">{course.branch}</span>
              <span className="course-tag">{course.semester}</span>
              <span className="course-tag">{scopeSummary(course)}</span>
              {course.sequentialUnlock && <span className="course-tag"><Lock size={11} /> Sequential</span>}
            </div>
            <h1 style={{ fontSize: 'clamp(1.5rem, 2.6vw, 2.2rem)' }}>{course.title}</h1>
            <small className="muted">
              Faculty: {course.owner.name} · {course.lessons.length} {course.lessons.length === 1 ? 'lesson' : 'lessons'}
              {!student ? ` · ${course.enrollments.length} enrolled` : ''}
            </small>
          </div>
          {!student && (
            <div className="inline" style={{ flexWrap: 'wrap' }}>
              {course.status === 'DRAFT' && course.lessons.length > 0 && (
                <Action run={async () => { await api(root + '/submit-review', 'POST'); await refresh(); }}>
                  Submit for review
                </Action>
              )}
              {isReviewer && course.status === 'PENDING_REVIEW' && (
                <Action run={async () => { await api(root + '/approve', 'POST'); await refresh(); }}>
                  Approve course
                </Action>
              )}
              {isReviewer && course.status === 'APPROVED' && (
                <Action run={async () => { await api(root + '/publish', 'POST'); await refresh(); }}>
                  Publish course
                </Action>
              )}
            </div>
          )}
        </div>

        {!student && stepIndex >= 0 && (
          <div className="workflow-stepper" aria-label="Course workflow progress">
            {WORKFLOW_STEPS.map((st, idx) => (
              <div
                key={st.key}
                className={
                  'workflow-step' +
                  (idx < stepIndex ? ' done' : idx === stepIndex ? ' current' : '')
                }
              >
                <span className="workflow-dot">{idx < stepIndex ? '✓' : idx + 1}</span>
                <span>{st.label}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {!student && course.status === 'DELETED' ? (
        <section className="panel stack" style={{ borderColor: 'rgba(180, 35, 24, 0.35)' }}>
          <div className="panel-head" style={{ marginBottom: 0 }}>
            <div>
              <h3>Course deleted</h3>
              <small className="muted">
                &ldquo;{course.title}&rdquo; has been moved to Deleted. Choose whether to restore it or permanently delete it.
              </small>
            </div>
            <span className="status-pill status-deleted">Deleted</span>
          </div>
          {isReviewer ? (
            <div className="inline" style={{ flexWrap: 'wrap', gap: 10 }}>
              <Action
                run={async () => {
                  await api(root + '/lifecycle', 'POST', { action: 'restore' });
                  await refresh();
                }}
              >
                <RotateCcw size={15} /> Restore course
              </Action>
              <Action
                className="secondary"
                run={async () => {
                  if (
                    !window.confirm(
                      `Permanently delete "${course.title}"? This will remove all lessons, media records, enrollments, assignments, and student progress forever.`
                    )
                  ) {
                    return;
                  }
                  await api(root + '/lifecycle', 'POST', { action: 'permanent_delete' });
                  await client.invalidateQueries({ queryKey: ['courses'] });
                  navigate('/courses');
                }}
              >
                <Trash2 size={15} /> Delete permanently
              </Action>
            </div>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              Only an HOD, Vice Principal, Principal, or Administrator can restore or permanently delete this course.
            </p>
          )}
        </section>
      ) : (
        <div className="player-layout">
        <div className="player-main">
          {driveVideo ? (
            <GoogleDriveVideoPlayer key={driveVideo.id} video={driveVideo} lessonTitle={lesson?.title} onProgressSaved={() => { void refresh(); void driveVideosQ.refetch(); }} />
          ) : video ? (
            <Video
              key={video.id}
              media={video}
              captions={lesson.media.find(item => item.mime === 'text/vtt')}
              lesson={lesson}
              student={student}
              courseId={course.id}
            />
          ) : (
            <div className="player-empty">
              <Play size={32} />
              <span>{lesson ? 'No video attached to this lesson yet' : 'No lessons added yet'}</span>
              {!student && lesson && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setTab('Manage course');
                    setManageTab('curriculum');
                  }}
                >
                  <Upload size={15} /> Upload lesson video
                </button>
              )}
            </div>
          )}

          {lesson && (
            <div className="section-head lesson-heading">
              <div>
                <h2>{lesson.title}</h2>
                <span className="muted">
                  {lesson.unit} · {lesson.chapter} · {formatDuration(lesson.duration)}
                </span>
              </div>
              <div className="inline">
                {lessonDocs.map(doc => (
                  doc.viewUrl ? (
                    <button
                      type="button"
                      key={doc.id}
                      className="secondary"
                      onClick={() => setPdfPreview({ title: doc.title, url: doc.viewUrl! })}
                    >
                      <FileText size={15} /> {doc.title}
                    </button>
                  ) : null
                ))}
                {student && (
                  lesson.progress[0]?.completed ? (
                    <>
                      <span className="status-pill status-published"><CheckCircle2 size={14} /> Completed</span>
                      <Action className="ghost" run={() => toggleTopicCompletion(lesson.id, false)}>
                        Reopen
                      </Action>
                    </>
                  ) : (
                    <Action run={() => toggleTopicCompletion(lesson.id, true)}>
                      <CheckCircle2 size={15} /> Mark completed
                    </Action>
                  )
                )}
                <button className="secondary" disabled={index <= 0} onClick={() => choose(course.lessons[index - 1].id)}>
                  Previous
                </button>
                <button
                  className="secondary"
                  disabled={index >= course.lessons.length - 1}
                  onClick={() => choose(course.lessons[index + 1].id)}
                >
                  Next
                </button>
              </div>
            </div>
          )}

          <div className="tabs">
            {['Overview', 'Study materials', 'Assignments', 'Practicals', ...(!student ? ['Manage course'] : [])].map(item => (
              <button key={item} className={tab === item ? 'selected' : ''} onClick={() => setTab(item)}>
                {item}
              </button>
            ))}
          </div>

          {tab === 'Overview' && (
            <div className="stack">
              <section className="panel stack">
                <h3>About the course</h3>
                <p className="preserve" style={{ margin: 0 }}>{course.description}</p>
                {student && (
                  <div className="inset stack" style={{ gap: 6 }}>
                    <div className="panel-head" style={{ marginBottom: 0 }}>
                      <strong>Your learning progress</strong>
                      <span className="pill">{completedCount} / {course.lessons.length} topics ({completionPct}%)</span>
                    </div>
                    <div className="meter"><div style={{ width: `${completionPct}%` }} /></div>
                    <Link className="text-link" to="/daily">
                      View daily learning <ArrowRight size={15} />
                    </Link>
                  </div>
                )}
              </section>

              <div className="split">
                <section className="panel">
                  <h3>Academic metadata</h3>
                  <dl className="kv">
                    <div><dt>Subject code</dt><dd>{course.subjectCode}</dd></div>
                    <div>
                      <dt>Mapped subjects</dt>
                      <dd>
                        {course.subjectMappings?.length
                          ? course.subjectMappings.map(m => `${m.subject.code} (${m.subject.name})`).join(', ')
                          : course.subject
                            ? `${course.subject.code} (${course.subject.name})`
                            : 'Not linked'}
                      </dd>
                    </div>
                    <div><dt>Branch &amp; semester</dt><dd>{course.branch} · {course.semester}</dd></div>
                    <div><dt>Access scope</dt><dd>{scopeSummary(course)}</dd></div>
                    <div><dt>Lesson progression</dt><dd>{course.sequentialUnlock ? 'Sequential unlock' : 'Free navigation'}</dd></div>
                  </dl>
                </section>

                {!student && (
                  <section className="panel">
                    <h3>Course readiness</h3>
                    <div className="checklist">
                      <div className={'checklist-item' + (course.lessons.length > 0 ? ' ready' : '')}>
                        <span>Lessons added ({course.lessons.length})</span>
                        <span className="pill">{course.lessons.length > 0 ? 'Ready' : 'Pending'}</span>
                      </div>
                      <div className={'checklist-item' + (hasReadyVideo ? ' ready' : '')}>
                        <span>MP4 video uploaded</span>
                        <span className="pill">{hasReadyVideo ? 'Ready' : 'Pending'}</span>
                      </div>
                      <div className={'checklist-item' + (hasTargets ? ' ready' : '')}>
                        <span>Audience / section mapped</span>
                        <span className="pill">{hasTargets ? 'Configured' : 'Department default'}</span>
                      </div>
                      <div className={'checklist-item' + (['PUBLISHED', 'ACTIVE', 'COMPLETED'].includes(course.status) ? ' ready' : '')}>
                        <span>Publication status</span>
                        <span className={statusClass(course.status)}>{label(course.status)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setTab('Manage course');
                        setManageTab('curriculum');
                      }}
                    >
                      Open curriculum studio <ArrowRight size={14} />
                    </button>
                  </section>
                )}
              </div>
            </div>
          )}

          {tab === 'Study materials' && (
            <section className="panel stack">
              <div className="panel-head">
                <div>
                  <h3>Study materials {lesson ? `— ${lesson.title}` : ''}</h3>
                  <small className="muted">PDF notes and study documents open directly inside the app.</small>
                </div>
              </div>
              {lessonDocs.length > 0 || lessonPdfs.length > 0 ? (
                <div className="material-grid">
                  {lessonDocs.map(doc => (
                    <div className="material-card" key={doc.id}>
                      <div className="inline">
                        <FileText size={18} style={{ color: 'var(--accent)' }} />
                        <strong>{doc.title}</strong>
                      </div>
                      {doc.viewUrl && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => setPdfPreview({ title: doc.title, url: doc.viewUrl! })}
                        >
                          <FileText size={14} /> Open PDF Notes
                        </button>
                      )}
                    </div>
                  ))}
                  {lessonPdfs.map(item => (
                    <div className="material-card" key={item.id}>
                      <div className="inline">
                        <FileText size={18} style={{ color: 'var(--accent)' }} />
                        <strong>{lesson?.title ? `${lesson.title} Notes` : 'Course Notes'}</strong>
                      </div>
                      <Action
                        className="primary"
                        run={async () => {
                          const { url } = await api<{ url: string }>('/media/' + item.id + '/playback-url');
                          setPdfPreview({ title: lesson?.title ? `${lesson.title} Notes` : 'Course Notes', url });
                        }}
                      >
                        Open PDF Notes
                      </Action>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty title="No PDF notes for this lesson yet" />
              )}

              {(otherDocs.length > 0 || otherPdfs.length > 0) && (
                <>
                  <hr />
                  <h4>Notes in other lessons ({otherDocs.length + otherPdfs.length})</h4>
                  <div className="material-grid">
                    {otherDocs.map(doc => (
                      <div className="material-card" key={doc.id}>
                        <div>
                          <small className="muted">{course.lessons.find(l => l.id === doc.lessonId)?.title ?? 'Course'}</small>
                          <strong style={{ display: 'block', marginTop: 2 }}>{doc.title}</strong>
                        </div>
                        <div className="inline">
                          {doc.lessonId && (
                            <button type="button" className="ghost" onClick={() => choose(doc.lessonId!)}>
                              Go to lesson
                            </button>
                          )}
                          {doc.viewUrl && (
                            <button
                              type="button"
                              className="secondary"
                              onClick={() => setPdfPreview({ title: doc.title, url: doc.viewUrl! })}
                            >
                              Open PDF Notes
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                    {otherPdfs.map(item => (
                      <div className="material-card" key={item.id}>
                        <div>
                          <small className="muted">{item.lessonTitle}</small>
                          <strong style={{ display: 'block', marginTop: 2 }}>{item.lessonTitle} Notes</strong>
                        </div>
                        <div className="inline">
                          <button type="button" className="ghost" onClick={() => choose(item.lessonId)}>
                            Go to lesson
                          </button>
                          <Action
                            className="secondary"
                            run={async () => {
                              const { url } = await api<{ url: string }>('/media/' + item.id + '/playback-url');
                              setPdfPreview({ title: `${item.lessonTitle} Notes`, url });
                            }}
                          >
                            Open PDF Notes
                          </Action>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}

          {(tab === 'Assignments' || tab === 'Practicals') && (
            <CourseOperations key={tab} course={course} kind={tab} student={student} role={role} />
          )}

          {tab === 'Manage course' && !student && (
            <div className="stack">
              <div className="manage-subnav" role="tablist" aria-label="Course management sections">
                <button
                  type="button"
                  className={manageTab === 'curriculum' ? 'selected' : ''}
                  onClick={() => setManageTab('curriculum')}
                >
                  <Film size={15} /> Curriculum &amp; Media
                </button>
                <button
                  type="button"
                  className={manageTab === 'visibility' ? 'selected' : ''}
                  onClick={() => setManageTab('visibility')}
                >
                  <Users size={15} /> Visibility &amp; Audience
                </button>
                <button
                  type="button"
                  className={manageTab === 'daily' ? 'selected' : ''}
                  onClick={() => setManageTab('daily')}
                >
                  <CalendarDays size={15} /> Daily Learning
                </button>
                <button
                  type="button"
                  className={manageTab === 'lifecycle' ? 'selected' : ''}
                  onClick={() => setManageTab('lifecycle')}
                >
                  <Settings size={15} /> Settings &amp; Lifecycle
                </button>
              </div>

              {manageTab === 'curriculum' && (
                <div className="course-studio-grid">
                  <div className="stack">
                    {!['DELETED', 'ARCHIVED'].includes(course.status) && (
                      <section className="panel stack">
                        <div className="panel-head" style={{ marginBottom: 0 }}>
                          <div>
                            <h3>Customize Course Structure</h3>
                            <small className="muted">Reorder units or lessons up and down, rename modules, edit fields, or remove topics.</small>
                          </div>
                          <span className="pill">{unitGroups.length} units · {course.lessons.length} lessons</span>
                        </div>

                        {unitGroups.length === 0 ? (
                          <p className="muted" style={{ margin: 0 }}>Add a topic below to start structuring this course.</p>
                        ) : (
                          <div className="stack" style={{ gap: 10 }}>
                            {unitGroups.map((group, uIdx) => (
                              <div key={`${group.unit}-${uIdx}`} className="inset stack" style={{ gap: 8 }}>
                                <div className="inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                                  {editingUnit === group.unit ? (
                                    <div className="inline" style={{ gap: 6, flex: 1, flexWrap: 'wrap' }}>
                                      <input
                                        value={unitDraft}
                                        onChange={e => setUnitDraft(e.target.value)}
                                        placeholder="Unit / Module name"
                                        style={{ flex: 1, minWidth: 160 }}
                                      />
                                      <Action run={async () => {
                                        const next = unitDraft.trim();
                                        if (!next || next === group.unit) { setEditingUnit(null); return; }
                                        await api(root + '/structure', 'PATCH', { oldUnit: group.unit, newUnit: next });
                                        setEditingUnit(null);
                                        await refresh();
                                      }}>
                                        <Check size={14} /> Rename
                                      </Action>
                                      <button type="button" className="secondary" onClick={() => setEditingUnit(null)}>Cancel</button>
                                    </div>
                                  ) : (
                                    <>
                                      <strong>{group.unit}</strong>
                                      <div className="inline" style={{ gap: 4 }}>
                                        <button
                                          type="button"
                                          className="secondary"
                                          title="Rename unit"
                                          onClick={() => { setEditingUnit(group.unit); setUnitDraft(group.unit); }}
                                        >
                                          <Pencil size={13} /> Rename Unit
                                        </button>
                                        <button
                                          type="button"
                                          className="secondary"
                                          disabled={uIdx === 0}
                                          title="Move unit up"
                                          onClick={async () => {
                                            await api(root + '/lessons/reorder', 'POST', { unit: group.unit, direction: 'up' });
                                            await refresh();
                                          }}
                                        >
                                          <ArrowUp size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          className="secondary"
                                          disabled={uIdx === unitGroups.length - 1}
                                          title="Move unit down"
                                          onClick={async () => {
                                            await api(root + '/lessons/reorder', 'POST', { unit: group.unit, direction: 'down' });
                                            await refresh();
                                          }}
                                        >
                                          <ArrowDown size={13} />
                                        </button>
                                      </div>
                                    </>
                                  )}
                                </div>

                                {group.items.map(({ lesson: item, number }) => {
                                  const lIdx = course.lessons.findIndex(l => l.id === item.id);
                                  const hasDriveVid = driveVideos.some(v => v.lessonId === item.id && v.uploadStatus === 'COMPLETED');
                                  const pdfCount = courseDocs.filter(d => d.lessonId === item.id).length + item.media.filter(m => m.mime === 'application/pdf').length;
                                  return (
                                    <div
                                      key={item.id}
                                      className="panel inline"
                                      style={{
                                        padding: '8px 10px',
                                        justifyContent: 'space-between',
                                        flexWrap: 'wrap',
                                        gap: 8,
                                        borderColor: item.id === lesson?.id ? 'var(--accent)' : undefined
                                      }}
                                    >
                                      <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                                        <strong>{number}. {item.title}</strong>
                                        <small className="muted" style={{ display: 'block' }}>
                                          {item.chapter} · {formatDuration(item.duration)}
                                          {hasDriveVid || item.media.some(m => m.mime === 'video/mp4') ? ' · Video' : ''}
                                          {pdfCount > 0 ? ` · ${pdfCount} PDF` : ''}
                                        </small>
                                      </div>
                                      <div className="inline" style={{ gap: 4, flexWrap: 'wrap' }}>
                                        <button
                                          type="button"
                                          className="secondary"
                                          disabled={lIdx <= 0}
                                          title="Move topic up"
                                          onClick={async () => {
                                            await api(root + '/lessons/reorder', 'POST', { lessonId: item.id, direction: 'up' });
                                            await refresh();
                                          }}
                                        >
                                          <ArrowUp size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          className="secondary"
                                          disabled={lIdx >= course.lessons.length - 1}
                                          title="Move topic down"
                                          onClick={async () => {
                                            await api(root + '/lessons/reorder', 'POST', { lessonId: item.id, direction: 'down' });
                                            await refresh();
                                          }}
                                        >
                                          <ArrowDown size={13} />
                                        </button>
                                        <button type="button" className="secondary" onClick={() => choose(item.id)}>
                                          Select
                                        </button>
                                        <Action
                                          className="secondary"
                                          run={async () => {
                                            if (!window.confirm(`Delete topic "${item.title}"? Progress entries for this topic will be removed.`)) return;
                                            await api(root + '/lessons/' + item.id, 'DELETE');
                                            await Promise.all([refresh(), driveVideosQ.refetch(), documentsQ.refetch()]);
                                          }}
                                        >
                                          <Trash2 size={13} />
                                        </Action>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ))}
                          </div>
                        )}
                      </section>
                    )}

                    {['DRAFT', 'PUBLISHED', 'ACTIVE'].includes(course.status) && (
                      <section className="panel">
                        <h3>Add a course topic</h3>
                        <Form
                          text="Add topic"
                          submit={async form => {
                            const topic = await api<{ id: string }>(root + '/lessons', 'POST', {
                              ...Object.fromEntries(form),
                              position: Math.max(0, ...course.lessons.map(item => item.position)) + 1
                            });
                            await refresh();
                            choose(topic.id);
                          }}
                        >
                          <Field name="title" title="Topic title" />
                          <div className="form-row">
                            <Field name="unit" title="Unit" />
                            <Field name="chapter" title="Chapter" />
                          </div>
                          <small className="muted">Duration updates automatically from uploaded/linked videos, or edit manually below.</small>
                        </Form>
                      </section>
                    )}

                    {lesson && !['DELETED', 'ARCHIVED'].includes(course.status) && (
                      <section className="panel">
                        <h3>Edit selected topic</h3>
                        <Form
                          key={`${lesson.id}-${lesson.title}-${lesson.unit}-${lesson.chapter}-${lesson.duration}`}
                          text="Save topic changes"
                          reset={false}
                          submit={async form => {
                            const durVal = Number(form.get('duration'));
                            await api(root + '/lessons/' + lesson.id, 'PATCH', {
                              title: String(form.get('title')),
                              unit: String(form.get('unit')),
                              chapter: String(form.get('chapter')),
                              ...(Number.isFinite(durVal) && durVal >= 1 ? { duration: Math.round(durVal) } : {})
                            });
                            await refresh();
                          }}
                        >
                          <Field name="title" title="Topic title" defaultValue={lesson.title} />
                          <div className="form-row">
                            <Field name="unit" title="Unit" defaultValue={lesson.unit} />
                            <Field name="chapter" title="Chapter" defaultValue={lesson.chapter} />
                            <Field name="duration" title="Duration (seconds)" type="number" defaultValue={String(lesson.duration)} />
                          </div>
                          <small className="muted">Current formatted length: <strong>{formatDuration(lesson.duration)}</strong></small>
                        </Form>
                      </section>
                    )}
                  </div>

                  <div className="stack">
                    {lesson && !['DELETED', 'ARCHIVED'].includes(course.status) ? (
                      <section className="panel stack">
                        <h3>{video ? 'Lesson media & video replacement' : 'Upload lesson media'}</h3>
                        <label>
                          Active lesson
                          <select value={lesson.id} onChange={event => choose(event.target.value)}>
                            {course.lessons.map(item => (
                              <option key={item.id} value={item.id}>
                                #{item.position} · {item.title}
                              </option>
                            ))}
                          </select>
                        </label>
                        {lesson.media.length > 0 && (
                          <div className="inset stack" style={{ gap: 6 }}>
                            <strong style={{ fontSize: '.82rem' }}>Attached ready media</strong>
                            {lesson.media.map(m => (
                              <div className="inline" key={m.id} style={{ justifyContent: 'space-between' }}>
                                <span className="inline" style={{ fontSize: '.84rem' }}>
                                  {m.mime === 'video/mp4' ? <Film size={14} /> : m.mime === 'text/vtt' ? <Subtitles size={14} /> : <FileText size={14} />}
                                  {m.mime === 'video/mp4' ? 'Lesson video' : m.name}
                                </span>
                                <span className="media-chip">{m.mime === 'video/mp4' ? 'MP4' : m.mime === 'text/vtt' ? 'VTT' : 'PDF'}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <UploadMedia
                          key={lesson.id}
                          courseId={course.id}
                          lessonId={lesson.id}
                          videoOnly={course.status !== 'DRAFT'}
                          done={refresh}
                        />
                        <GoogleDriveVideoUploader
                          courseId={course.id}
                          lessons={course.lessons}
                          selectedLessonId={lesson.id}
                          onDone={refresh}
                        />
                        <GoogleDriveDocumentUploader
                          courseId={course.id}
                          lessons={course.lessons}
                          selectedLessonId={lesson.id}
                          onOpenDocument={doc => doc.viewUrl && setPdfPreview({ title: doc.title, url: doc.viewUrl })}
                          onDone={() => Promise.all([refresh(), documentsQ.refetch()])}
                        />
                        <small className="muted">
                          Upload lecture MP4 videos and PDF notes for any active or draft course.
                        </small>
                      </section>
                    ) : (
                      <section className="panel">
                        <Empty title="Add a topic first to upload videos and PDFs" />
                      </section>
                    )}
                  </div>
                </div>
              )}

              {manageTab === 'visibility' && (
                <div className="stack">
                  {!['DELETED', 'ARCHIVED'].includes(course.status) && (
                    <CourseAudience course={course} refresh={refresh} />
                  )}

                  {['PUBLISHED', 'ACTIVE'].includes(course.status) && (
                    <section className="panel stack">
                      <div className="panel-head">
                        <div>
                          <h3>Enrolled students ({course.enrollments.length})</h3>
                          <small className="muted">Allocate this course to everyone across all departments, enroll all matching students in scope, or unlock for a single student.</small>
                        </div>
                      </div>
                      <div className="row wrap">
                        <Action
                          run={async () => {
                            setAllocMsg('');
                            const res = await api<{ allocatedCount: number; totalEnrolled: number }>(root + '/allocate-all', 'POST', { collegeWide: true });
                            await Promise.all([refresh(), eligible.refetch()]);
                            setAllocMsg(`Allocated for all students & every semester (${res.allocatedCount} newly enrolled, ${res.totalEnrolled} total enrolled).`);
                          }}
                        >
                          Allocate for All Students &amp; Every Semester
                        </Action>
                        <Action
                          className="secondary"
                          run={async () => {
                            setAllocMsg('');
                            const res = await api<{ allocatedCount: number; totalEnrolled: number }>(root + '/allocate-all', 'POST', { collegeWide: false });
                            await Promise.all([refresh(), eligible.refetch()]);
                            setAllocMsg(`Enrolled all eligible students in scope (${res.allocatedCount} newly enrolled, ${res.totalEnrolled} total enrolled).`);
                          }}
                        >
                          Enroll All in Current Scope
                        </Action>
                      </div>
                      {allocMsg && <p className="success" style={{ margin: 0 }}>{allocMsg}</p>}
                      <Form
                        text="Unlock and enroll"
                        submit={async form => {
                          await api(root + '/enroll', 'POST', { studentId: form.get('studentId') });
                          await refresh();
                        }}
                      >
                        <label>
                          Eligible students
                          <select name="studentId" required>
                            <option value="">Select student</option>
                            {eligible.data?.map(item => (
                              <option value={item.id} key={item.id}>
                                {item.pin ? `${item.pin} — ` : ''}{item.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <ErrorMessage error={eligible.error} />
                      </Form>

                      {course.enrollments.length > 0 && (
                        <div className="chip-row" style={{ marginTop: 4 }}>
                          {course.enrollments.slice(0, 30).map(({ user }) => (
                            <Link key={user.id} className="pin-badge" to={`/students/${user.id}/profile`}>
                              {user.pin ? `${user.pin} · ` : ''}{user.name}
                            </Link>
                          ))}
                          {course.enrollments.length > 30 && (
                            <span className="badge-muted">+{course.enrollments.length - 30} more</span>
                          )}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}

              {manageTab === 'daily' && (
                <section className="panel stack">
                  <div className="panel-head">
                    <div>
                      <h3>Assign daily learning</h3>
                      <small className="muted">Schedule today’s required videos, activities, and physical notebook expectation.</small>
                    </div>
                    {videoLessons.length > 0 && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          setDailyLessonIds(
                            dailyLessonIds.length === videoLessons.length ? [] : videoLessons.map(l => l.id)
                          )
                        }
                      >
                        <Sparkles size={14} /> {dailyLessonIds.length === videoLessons.length ? 'Clear lessons' : 'Select all video lessons'}
                      </button>
                    )}
                  </div>
                  {['PUBLISHED', 'ACTIVE'].includes(course.status) ? (
                    <Form
                      text="Assign learning"
                      submit={async form => {
                        await api('/daily-learning/requirements', 'POST', {
                          courseId: course.id,
                          unit: form.get('unit') ?? '',
                          topic: form.get('topic'),
                          objectives: form.get('objectives'),
                          requiredActivities: form.get('requiredActivities') ?? '',
                          date: form.get('date'),
                          deadline: academicDeadline(form.get('deadline')),
                          lessonIds: form.getAll('lessons')
                        });
                      }}
                    >
                      <div className="form-row">
                        <Field name="unit" title="Unit" />
                        <Field name="topic" title="Topic" />
                      </div>
                      <Area name="objectives" title="Learning objectives & physical notebook instructions" />
                      <Area name="requiredActivities" title="Required daily learning activities" />
                      <div className="form-row">
                        <Field name="date" title="Academic date" type="date" defaultValue={academicDate()} />
                        <Field name="deadline" title="Deadline (India time)" type="datetime-local" />
                      </div>
                      <fieldset className="stack">
                        <legend>Required video lessons ({videoLessons.length} ready)</legend>
                        {videoLessons.length ? (
                          videoLessons.map(item => (
                            <label className="check" key={item.id}>
                              <input
                                type="checkbox"
                                name="lessons"
                                value={item.id}
                                checked={dailyLessonIds.includes(item.id)}
                                onChange={e =>
                                  setDailyLessonIds(prev =>
                                    e.target.checked ? [...prev, item.id] : prev.filter(idVal => idVal !== item.id)
                                  )
                                }
                              />
                              #{item.position} · {item.title} ({item.unit})
                            </label>
                          ))
                        ) : (
                          <span className="muted">Upload a ready MP4 video to at least one lesson first.</span>
                        )}
                      </fieldset>
                    </Form>
                  ) : (
                    <Empty title="Publish the course before assigning daily learning" />
                  )}
                </section>
              )}

              {manageTab === 'lifecycle' && (
                <div className="stack">
                  {!['DELETED', 'ARCHIVED'].includes(course.status) && (
                    <section className="panel stack">
                      <h3>Customize course details &amp; structure rules</h3>
                      {editNotice && <div className="notice">{editNotice}</div>}
                      <Form
                        key={`${course.id}-${course.title}-${course.semester}-${course.category}-${course.branch}`}
                        text="Save course details"
                        reset={false}
                        submit={async form => {
                          setEditNotice('');
                          await api(root, 'PATCH', {
                            title: String(form.get('title') ?? ''),
                            description: String(form.get('description') ?? ''),
                            subjectCode: String(form.get('subjectCode') ?? ''),
                            branch: String(form.get('branch') ?? ''),
                            semester: String(form.get('semester') ?? ''),
                            category: String(form.get('category') ?? 'MANDATORY'),
                            sequentialUnlock: form.get('sequentialUnlock') === 'on',
                            collegeWide: form.get('collegeWide') === 'on'
                          });
                          await refresh();
                          setEditNotice('Saved customized course structure and settings.');
                        }}
                      >
                        <Field name="title" title="Course title" defaultValue={course.title} />
                        <Area name="description" title="Description" defaultValue={course.description} />
                        <div className="form-row">
                          <Field name="subjectCode" title="Subject code" defaultValue={course.subjectCode} />
                          <Field name="branch" title="Branch" defaultValue={course.branch} />
                        </div>
                        <div className="form-row">
                          <label>
                            Semester
                            <input name="semester" list="nexus-semester-presets" defaultValue={course.semester} required />
                            <datalist id="nexus-semester-presets">
                              {SEMESTERS.map(sem => <option key={sem} value={sem} />)}
                            </datalist>
                          </label>
                          <label>
                            Category
                            <select name="category" defaultValue={course.category}>
                              <option value="MANDATORY">Mandatory</option>
                              <option value="ELECTIVE">Elective</option>
                              <option value="ADDITIONAL">Additional</option>
                            </select>
                          </label>
                        </div>
                        <div className="form-row">
                          <label className="check">
                            <input type="checkbox" name="sequentialUnlock" defaultChecked={Boolean(course.sequentialUnlock)} />
                            Sequential lesson unlock
                          </label>
                          <label className="check">
                            <input type="checkbox" name="collegeWide" defaultChecked={Boolean(course.collegeWide)} />
                            College-wide visibility
                          </label>
                        </div>
                      </Form>
                    </section>
                  )}

                  <section className="panel stack">
                    <h3>Course lifecycle &amp; status actions</h3>
                    <p className="muted" style={{ margin: 0 }}>
                      Current status: <strong>{label(course.status)}</strong>. Transitions are audit-logged.
                    </p>
                    <div className="inline" style={{ flexWrap: 'wrap' }}>
                      {course.status === 'DRAFT' && (
                        <Action run={async () => { await api(root + '/submit-review', 'POST'); await refresh(); }}>
                          Submit for review
                        </Action>
                      )}
                      {isReviewer && ['PENDING_REVIEW', 'APPROVED'].includes(course.status) && (
                        <Action
                          run={async () => {
                            await api(root + (course.status === 'APPROVED' ? '/publish' : '/approve'), 'POST');
                            await refresh();
                          }}
                        >
                          {course.status === 'APPROVED' ? 'Publish course' : 'Approve course'}
                        </Action>
                      )}
                      {Object.entries({
                        publish: ['DRAFT'],
                        hide: ['PUBLISHED', 'ACTIVE'],
                        unpublish: ['PUBLISHED', 'ACTIVE'],
                        restore: ['ARCHIVED', 'DELETED', 'HIDDEN'],
                        archive: ['DRAFT', 'PUBLISHED', 'ACTIVE', 'HIDDEN', 'COMPLETED'],
                        delete: ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'PUBLISHED', 'ACTIVE', 'HIDDEN', 'COMPLETED', 'ARCHIVED']
                      })
                        .filter(
                          ([action, states]) =>
                            states.includes(course.status) &&
                            (isReviewer || (action === 'delete' && course.status === 'DRAFT'))
                        )
                        .map(([action]) => (
                          <Action
                            key={action}
                            className="secondary"
                            run={async () => {
                              if (
                                action === 'delete' &&
                                !window.confirm(
                                  'Delete "' +
                                    course.title +
                                    '"? The course will leave active lists and student access will end. Academic records and media are retained. An authorized reviewer can restore it from Deleted.'
                                )
                              ) {
                                return;
                              }
                              await api(root + '/lifecycle', 'POST', { action });
                              await refresh();
                            }}
                          >
                            {label(action)} course
                          </Action>
                        ))}
                    </div>
                  </section>
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="panel playlist">
          <div className="panel-head" style={{ marginBottom: 4 }}>
            <h3><BookOpen size={18} /> Course content</h3>
            <span className="pill">{course.lessons.length}</span>
          </div>
          {student && course.lessons.length > 0 && (
            <small className="muted" style={{ display: 'block', marginBottom: 6 }}>
              {completedCount} of {course.lessons.length} completed
            </small>
          )}
          {unitGroups.map(group => (
            <div className="playlist-unit" key={group.unit}>
              <div className="playlist-unit-title">{group.unit}</div>
              {group.items.map(({ lesson: item, number }) => {
                const hasVideo = item.media.some(m => m.mime === 'video/mp4') || driveVideos.some(v => v.lessonId === item.id && v.uploadStatus === 'COMPLETED');
                const hasPdf = item.media.some(m => m.mime === 'application/pdf') || courseDocs.some(d => d.lessonId === item.id);
                const hasCaptions = item.media.some(m => m.mime === 'text/vtt');
                return (
                  <button
                    key={item.id}
                    className={item.id === lesson?.id ? 'active-lesson' : ''}
                    onClick={() => choose(item.id)}
                  >
                    {item.progress[0]?.completed ? <CheckCircle2 size={17} /> : <Play size={17} />}
                    <span style={{ minWidth: 0, flex: 1 }}>
                      {number}. {item.title}
                      <span className="playlist-item-meta">
                        <span>{item.chapter} · {formatDuration(item.duration)}</span>
                        {hasVideo && <span className="media-chip">MP4</span>}
                        {hasPdf && <span className="media-chip">PDF</span>}
                        {hasCaptions && <span className="media-chip">CC</span>}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {!course.lessons.length && <p className="muted">Lessons will appear here.</p>}
        </aside>
        </div>
      )}
      {pdfPreview && (
        <Suspense fallback={<Loading />}>
          <InAppPdfViewer title={pdfPreview.title} url={pdfPreview.url} onClose={() => setPdfPreview(null)} />
        </Suspense>
      )}
    </>
  );
}
