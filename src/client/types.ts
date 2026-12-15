export type CourseTargetRef = {
  departmentId: string | null;
  branchId: string | null;
  yearOfStudyId: string | null;
  semesterId: string | null;
  sectionId: string | null;
};
export type CourseSubjectRef = { id: string; code: string; name: string };
export type Course = {
  id: string;
  title: string;
  description: string;
  subjectCode: string;
  semester: string;
  branch: string;
  category: string;
  status: string;
  collegeWide?: boolean;
  sequentialUnlock?: boolean;
  audienceSectionId?: string | null;
  subject?: CourseSubjectRef | null;
  subjectMappings?: { subject: CourseSubjectRef }[];
  targets?: CourseTargetRef[];
  owner: { name: string };
  sortOrder?: number | null;
  _count: { lessons: number };
  enrollments: { id: string }[];
};
export type Media = { id: string; name: string; mime: string };
export type Lesson = { id: string; title: string; unit: string; chapter: string; duration: number; position: number; media: Media[]; progress: { position: number; completed: boolean }[] };
export type Student = { id: string; name: string; pin?: string | null };
export type CourseDetail = Omit<Course, 'enrollments' | '_count'> & { lessons: Lesson[]; enrollments: { user: Student }[] };

export type PhysicalHistory = {
  id: string;
  previousStatus: string | null;
  newStatus: string;
  academicDate: string;
  remarks: string | null;
  correctionsRequired: string | null;
  createdAt: string;
  faculty: { id: string; name: string } | null;
};

export type PhysicalSubmission = {
  id: string;
  status: string;
  academicDate: string;
  receivedAt: string | null;
  verifiedAt: string | null;
  remarks: string | null;
  correctionsRequired: string | null;
  faculty: { id: string; name: string } | null;
  receivedBy: { id: string; name: string } | null;
  history: PhysicalHistory[];
};

export type Daily = {
  id: string;
  courseId: string;
  course: { title: string; subjectCode: string };
  date: string;
  unit: string;
  topic: string;
  objectives: string;
  requiredActivities: string;
  deadline: string;
  lessons: Omit<Lesson, 'media'>[];
  videoCompletionPercent: number;
  videoComplete: boolean;
  activitiesCompleted: boolean;
  activityCompletedAt: string | null;
  learningComplete: boolean;
  learningStatus: string;
  physicalSubmission: PhysicalSubmission | null;
  physicalStatus: string;
  verificationStatus: string;
  dailyCompleted: boolean;
  status: string;
};

export type Monitor = {
  requirementId: string;
  courseId: string;
  student: Student;
  section?: { id: string; name: string; semester: string; branch: { name: string } } | null;
  course: string;
  subjectCode: string;
  department: { id: string; code: string; name: string } | null;
  unit: string;
  topic: string;
  date: string;
  deadline: string;
  requiredActivities: string;
  videoCompletionPercent: number;
  videoComplete: boolean;
  activitiesCompleted: boolean;
  learningComplete: boolean;
  learningStatus: string;
  physicalSubmission: PhysicalSubmission | null;
  physicalStatus: string;
  verificationStatus: string;
  dailyCompleted: boolean;
  status: string;
};

export type DepartmentProgress = {
  departmentId: string;
  code: string;
  name: string;
  total: number;
  learningCompleted: number;
  submitted: number;
  pendingSubmissions: number;
  pendingVerification: number;
  verified: number;
  correctionsAndResubmissions: number;
  learningCompletionRate: number;
  submissionRate: number;
  verificationRate: number;
};

export type MonitoringSummary = {
  date: string;
  totalRecords: number;
  learningCompletedCount: number;
  learningCompletionRate: number;
  physicalSubmittedCount: number;
  physicalSubmissionRate: number;
  pendingSubmissionsCount: number;
  pendingVerificationCount: number;
  verifiedCount: number;
  correctionsAndResubmissionsCount: number;
  exemptedCount: number;
  overdueCount: number;
  dailyCompletedCount: number;
  departments: DepartmentProgress[];
};

export type StudentAlert = {
  id: string;
  kind: string;
  title: string;
  message: string;
  course: string;
  topic: string;
  date: string;
  timestamp: string;
};
