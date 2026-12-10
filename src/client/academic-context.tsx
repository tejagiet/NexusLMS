import { create } from 'zustand';

export type AcademicContextState = {
  departmentId: string;
  branchId: string;
  academicYearId: string;
  semesterId: string;
  sectionId: string;
  subjectId: string;
  evaluationPeriodId: string;
  setField: (key: keyof Omit<AcademicContextState, 'setField' | 'reset'>, value: string) => void;
  reset: () => void;
};

const STORAGE_KEY = 'nexus-academic-context';
function loadInitial() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const initial = loadInitial();

export const useAcademicContext = create<AcademicContextState>((set, get) => ({
  departmentId: initial.departmentId ?? '',
  branchId: initial.branchId ?? '',
  academicYearId: initial.academicYearId ?? '',
  semesterId: initial.semesterId ?? '',
  sectionId: initial.sectionId ?? '',
  subjectId: initial.subjectId ?? '',
  evaluationPeriodId: initial.evaluationPeriodId ?? '',
  setField(key, value) {
    const next = { ...get(), [key]: value };
    if (key === 'departmentId') {
      next.branchId = '';
      next.sectionId = '';
      next.subjectId = '';
    } else if (key === 'branchId') {
      next.sectionId = '';
    } else if (key === 'sectionId') {
      next.subjectId = '';
    }
    set(next);
    try {
      const { departmentId, branchId, academicYearId, semesterId, sectionId, subjectId, evaluationPeriodId } = next;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ departmentId, branchId, academicYearId, semesterId, sectionId, subjectId, evaluationPeriodId }));
    } catch {}
  },
  reset() {
    set({ departmentId: '', branchId: '', academicYearId: '', semesterId: '', sectionId: '', subjectId: '', evaluationPeriodId: '' });
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
  }
}));
