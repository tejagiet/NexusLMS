export type Role =
  | 'STUDENT'
  | 'LECTURER'
  | 'LAB_TECHNICIAN'
  | 'HOD'
  | 'VICE_PRINCIPAL'
  | 'PRINCIPAL'
  | 'ADMIN';

export type Category = 'MANDATORY' | 'ELECTIVE' | 'ADDITIONAL';

export type CourseStatus =
  | 'DELETED'
  | 'HIDDEN'
  | 'DRAFT'
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'PUBLISHED'
  | 'ACTIVE'
  | 'COMPLETED'
  | 'ARCHIVED';

export type PhysicalNoteStatus =
  | 'PENDING'
  | 'RECEIVED'
  | 'UNDER_VERIFICATION'
  | 'CORRECTIONS_REQUIRED'
  | 'RESUBMISSION_REQUIRED'
  | 'VERIFIED'
  | 'EXEMPTED';

export const NOTEBOOK_SUBMISSION_STATUSES = [
  'NOT_SUBMITTED',
  'RECEIVED',
  'UNDER_EVALUATION',
  'EVALUATED',
  'CORRECTIONS_REQUIRED',
  'RESUBMISSION_PENDING',
  'RESUBMITTED',
  'VERIFIED',
  'OVERDUE',
  'EXEMPTED'
] as const;

export type NotebookSubmissionStatus = (typeof NOTEBOOK_SUBMISSION_STATUSES)[number];

export const PHYSICAL_NOTE_SCHEDULES = ['DAILY', 'WEEKLY', 'MONTHLY', 'UNIT_WISE', 'CUSTOM'] as const;
export type PhysicalNoteSchedule = (typeof PHYSICAL_NOTE_SCHEDULES)[number];

export const SUBJECT_TYPES = ['THEORY', 'PRACTICAL', 'BOTH'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export const FACULTY_RESPONSIBILITIES = ['THEORY', 'PRACTICAL'] as const;
export type FacultyResponsibility = (typeof FACULTY_RESPONSIBILITIES)[number];

export type MediaState = 'PENDING' | 'READY' | 'REJECTED';

export const RANKING_METHODS = ['COMPETITION', 'DENSE'] as const;
export type RankingMethod = (typeof RANKING_METHODS)[number];

export const RANK_SCOPE_TYPES = [
  'SUBJECT',
  'COURSE',
  'SECTION',
  'CLASS',
  'SEMESTER',
  'BRANCH',
  'DEPARTMENT',
  'ACADEMIC_YEAR',
  'COLLEGE'
] as const;
export type RankScopeType = (typeof RANK_SCOPE_TYPES)[number];

export type ResultStatus =
  | 'PENDING_RESULT'
  | 'INCOMPLETE'
  | 'FINALIZED'
  | 'PUBLISHED'
  | 'WITHHELD'
  | 'CORRECTED';

export type ResultCorrectionStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
