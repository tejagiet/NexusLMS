import type { PhysicalNoteStatus } from './types';

export type Interval = [number, number];

export const PHYSICAL_STATUS_LABELS: Record<PhysicalNoteStatus, string> = {
  PENDING: 'Physical Notes Pending',
  RECEIVED: 'Physical Notes Received',
  UNDER_VERIFICATION: 'Under Verification',
  CORRECTIONS_REQUIRED: 'Corrections Required',
  RESUBMISSION_REQUIRED: 'Resubmission Required',
  VERIFIED: 'Faculty Verified',
  EXEMPTED: 'Exempted'
};

export function physicalStatusLabel(status?: PhysicalNoteStatus | null): string {
  return status ? PHYSICAL_STATUS_LABELS[status] : PHYSICAL_STATUS_LABELS.PENDING;
}

export function learningStatusLabel(videoComplete: boolean, activitiesCompleted: boolean): 'Learning Completed' | 'Learning Pending' {
  return videoComplete && activitiesCompleted ? 'Learning Completed' : 'Learning Pending';
}

export function verificationStatusLabel(status?: PhysicalNoteStatus | null): string {
  if (!status || status === 'PENDING' || status === 'RECEIVED') return 'Pending Verification';
  return PHYSICAL_STATUS_LABELS[status];
}

export function mergeCoverage(existing: unknown, from: number | undefined, to: number | undefined, duration: number): Interval[] {
  const intervals: Interval[] = Array.isArray(existing) ? existing.map(([start, end]) => [start, end]) : [];
  if (from !== undefined && to !== undefined && to > from && to - from <= 20 && from < duration) intervals.push([from, Math.min(to, duration)]);
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const [start, end] of intervals) {
    const tail = merged.at(-1);
    if (tail && start <= tail[1]) tail[1] = Math.max(tail[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export function coveredSeconds(coverage: unknown, duration: number): number {
  const merged = mergeCoverage(coverage, undefined, undefined, duration);
  return Math.min(duration, merged.reduce((total, [start, end]) => total + Math.max(0, Math.min(end, duration) - Math.max(0, start)), 0));
}

export function videoCompletionPercent(
  lessons: { duration: number; progress: { coverage?: unknown; completed: boolean; position?: number }[] }[]
): number {
  if (!lessons.length) return 0;
  let totalDuration = 0;
  let totalWatched = 0;
  for (const lesson of lessons) {
    const duration = Math.max(1, lesson.duration);
    totalDuration += duration;
    const progress = lesson.progress[0];
    if (!progress) continue;
    if (progress.completed) totalWatched += duration;
    else totalWatched += coveredSeconds(progress.coverage, duration);
  }
  return Math.min(100, Math.round((totalWatched / totalDuration) * 100));
}

export function dailyStatus(
  videoComplete: boolean,
  activitiesCompleted: boolean,
  physicalStatus: PhysicalNoteStatus | undefined | null,
  deadline: Date,
  now = new Date()
): string {
  if (physicalStatus === 'EXEMPTED') return 'Exempted';
  if (physicalStatus === 'VERIFIED') return 'Faculty Verified';
  if (physicalStatus === 'RESUBMISSION_REQUIRED') return 'Resubmission Required';
  if (physicalStatus === 'CORRECTIONS_REQUIRED') return 'Corrections Required';
  if (physicalStatus === 'UNDER_VERIFICATION') return 'Under Verification';
  if (physicalStatus === 'RECEIVED') return 'Physical Notes Received';
  if (now > deadline) return 'Overdue';
  if (videoComplete && activitiesCompleted) return 'Physical Notes Pending';
  return 'Learning Pending';
}

export function isDailyAcademicCompleted(
  videoComplete: boolean,
  activitiesCompleted: boolean,
  physicalStatus: PhysicalNoteStatus | undefined | null,
  receivedAt: Date | null | undefined
): boolean {
  return videoComplete && activitiesCompleted && Boolean(receivedAt) && physicalStatus === 'VERIFIED';
}

export function csvCell(value: unknown) {
  const text = String(value ?? '');
  const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
