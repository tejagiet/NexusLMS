import { test } from 'node:test';
import assert from 'node:assert/strict';
import { academicDate, allowedOrigins, dateInput, isPermittedOrigin, scope } from '../src/server/core';
import { csvCell, dailyStatus, isDailyAcademicCompleted, learningStatusLabel, mergeCoverage, physicalStatusLabel, videoCompletionPercent } from '../src/server/rules';

test('academic date rolls over at midnight in Kolkata', () => {
  assert.equal(academicDate(new Date('2026-11-30T18:31:00Z')), '2026-12-01');
  assert.equal(dateInput.safeParse('2026-02-31').success, false);
});

test('video coverage merges overlaps, ignores large seek jumps, and computes percentage', () => {
  assert.deepEqual(mergeCoverage([[0, 6], [14, 20]], 5, 15, 20), [[0, 20]]);
  assert.deepEqual(mergeCoverage([[0, 2]], 2, 45, 60), [[0, 2]]);
  assert.deepEqual(mergeCoverage([], 55, 70, 60), [[55, 60]]);
  assert.equal(videoCompletionPercent([{ duration: 100, progress: [{ coverage: [[0, 50]], completed: false }] }]), 50);
  assert.equal(videoCompletionPercent([{ duration: 100, progress: [{ coverage: [[0, 90]], completed: true }] }]), 100);
});

test('physical notes workflow enforces all statuses and independent completion rules', () => {
  const deadline = new Date('2026-12-01T18:00:00Z');
  const now = new Date('2026-12-01T17:00:00Z');
  assert.equal(learningStatusLabel(false, false), 'Learning Pending');
  assert.equal(learningStatusLabel(true, true), 'Learning Completed');
  assert.equal(dailyStatus(false, false, undefined, deadline, now), 'Learning Pending');
  assert.equal(dailyStatus(true, true, undefined, deadline, now), 'Physical Notes Pending');
  assert.equal(dailyStatus(true, true, 'RECEIVED', deadline, now), 'Physical Notes Received');
  assert.equal(dailyStatus(true, true, 'UNDER_VERIFICATION', deadline, now), 'Under Verification');
  assert.equal(dailyStatus(true, true, 'CORRECTIONS_REQUIRED', deadline, now), 'Corrections Required');
  assert.equal(dailyStatus(true, true, 'RESUBMISSION_REQUIRED', deadline, now), 'Resubmission Required');
  assert.equal(dailyStatus(true, true, 'VERIFIED', deadline, now), 'Faculty Verified');
  assert.equal(dailyStatus(false, false, 'EXEMPTED', deadline, now), 'Exempted');
  assert.equal(dailyStatus(false, true, undefined, deadline, new Date('2026-12-01T19:00:00Z')), 'Overdue');
  assert.equal(physicalStatusLabel(undefined), 'Physical Notes Pending');
  assert.equal(isDailyAcademicCompleted(true, true, 'VERIFIED', now), true);
  assert.equal(isDailyAcademicCompleted(true, true, 'VERIFIED', null), false);
  assert.equal(isDailyAcademicCompleted(true, false, 'VERIFIED', now), false);
  assert.equal(isDailyAcademicCompleted(false, true, 'VERIFIED', now), false);
});

test('staff visibility is ownership-, department-, or institution-scoped', () => {
  const base = { id: 'staff-id', departmentId: 'dept-id', email: 'staff@example.invalid', name: 'Staff' };
  assert.deepEqual(scope({ ...base, roles: ['LECTURER'] }), { ownerId: 'staff-id' });
  assert.deepEqual(scope({ ...base, roles: ['HOD'] }), { departmentId: 'dept-id' });
  assert.deepEqual(scope({ ...base, roles: ['PRINCIPAL'] }), {});
  assert.throws(() => scope({ ...base, roles: ['STUDENT'] }));
});

test('CSV encodes quotes and neutralizes spreadsheet formulas', () => {
  assert.equal(csvCell('A "quoted" name'), '"A ""quoted"" name"');
  assert.equal(csvCell(' =SUM(1)'), '"\' =SUM(1)"');
});

test('allowedOrigins permits loopback sibling only outside production', () => {
  const prevUrl = process.env.FRONTEND_URL;
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
    process.env.NODE_ENV = 'development';
    assert.deepEqual(allowedOrigins(), ['http://127.0.0.1:5173', 'http://localhost:5173']);
    process.env.NODE_ENV = 'production';
    assert.deepEqual(allowedOrigins(), ['http://127.0.0.1:5173']);
    assert.equal(isPermittedOrigin('http://192.168.1.35:5173'), false);
    assert.equal(isPermittedOrigin('https://nexusgpoly.in'), true);
    assert.equal(isPermittedOrigin('https://www.nexusgpoly.in'), true);
    assert.equal(isPermittedOrigin('https://custom.nexus.example', { host: 'custom.nexus.example' }), true);
    assert.equal(isPermittedOrigin('https://evil.example', { host: 'nexusgpoly.in' }), false);
    process.env.NODE_ENV = 'development';
    assert.equal(isPermittedOrigin('http://192.168.1.35:5173'), true);
  } finally {
    process.env.FRONTEND_URL = prevUrl;
    process.env.NODE_ENV = prevEnv;
  }
});
