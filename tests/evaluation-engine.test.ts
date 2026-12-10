import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparePin } from '../src/server/academic-scope.service';
import {
  buildSimplePdf,
  calculateCohortRankings,
  calculateSubjectEvaluation,
  computeWeightedComponent,
  validateMarkRange,
  validateSchemeWeights
} from '../src/server/evaluation-engine';

test('evaluation engine validates marks and scheme weights accurately', () => {
  assert.doesNotThrow(() => validateMarkRange(0, 20));
  assert.doesNotThrow(() => validateMarkRange(18.5, 20));
  assert.throws(() => validateMarkRange(-1, 20), /between 0 and 20/);
  assert.throws(() => validateMarkRange(21, 20), /between 0 and 20/);
  assert.throws(() => validateMarkRange(5, 0), /positive number/);

  assert.equal(validateSchemeWeights([{ weight: 20 }, { weight: 20 }, { weight: 20 }, { weight: 40 }]), 100);
  assert.equal(validateSchemeWeights([{ weight: 50 }, { weight: 50 }]), 100);
  assert.throws(() => validateSchemeWeights([{ weight: 60 }, { weight: 50 }]), /between 0 and 100/);
  assert.throws(() => validateSchemeWeights([{ weight: 0 }]), /between 0 and 100/);

  assert.equal(computeWeightedComponent(15, 20, 20), 15);
  assert.equal(computeWeightedComponent(30, 50, 20), 12);
  assert.equal(computeWeightedComponent(33.33, 100, 40), 13.33);
});

test('subject evaluation marks missing required components as INCOMPLETE rather than zero', () => {
  const specs = [
    { categoryId: 'notes', categoryCode: 'PHYSICAL_NOTES', categoryName: 'Physical Notes', weight: 20, maxMarks: 20, required: true },
    { categoryId: 'assign', categoryCode: 'ASSIGNMENTS', categoryName: 'Assignments', weight: 20, maxMarks: 20, required: true },
    { categoryId: 'pract', categoryCode: 'PRACTICALS', categoryName: 'Practicals', weight: 20, maxMarks: 20, required: true },
    { categoryId: 'exam', categoryCode: 'INTERNAL_EXAM', categoryName: 'Internal Exam', weight: 40, maxMarks: 40, required: true }
  ];

  // Missing internal exam -> INCOMPLETE, never treated as 0/40 silently
  const partial = calculateSubjectEvaluation(specs, [
    { categoryId: 'notes', maxMarks: 20, obtainedMarks: 18, exempted: false, published: true },
    { categoryId: 'assign', maxMarks: 20, obtainedMarks: 16, exempted: false, published: true },
    { categoryId: 'pract', maxMarks: 20, obtainedMarks: 19, exempted: false, published: true }
  ]);
  assert.equal(partial.status, 'INCOMPLETE');
  assert.equal(partial.breakdown.find(b => b.categoryId === 'exam')?.status, 'PENDING');

  // Exempted component is excluded cleanly without failing completeness
  const withExemption = calculateSubjectEvaluation(specs, [
    { categoryId: 'notes', maxMarks: 20, obtainedMarks: 18, exempted: true, published: true },
    { categoryId: 'assign', maxMarks: 20, obtainedMarks: 16, exempted: false, published: true },
    { categoryId: 'pract', maxMarks: 20, obtainedMarks: 18, exempted: false, published: true },
    { categoryId: 'exam', maxMarks: 40, obtainedMarks: 32, exempted: false, published: true }
  ]);
  assert.equal(withExemption.status, 'FINALIZED');
  assert.equal(withExemption.maxMarks, 80);
  assert.equal(withExemption.obtainedMarks, 66);
  assert.equal(withExemption.percentage, 82.5);

  // Full scheme 20/20/20/40
  const complete = calculateSubjectEvaluation(specs, [
    { categoryId: 'notes', maxMarks: 20, obtainedMarks: 18, exempted: false, published: true },
    { categoryId: 'assign', maxMarks: 20, obtainedMarks: 17, exempted: false, published: true },
    { categoryId: 'pract', maxMarks: 20, obtainedMarks: 19, exempted: false, published: true },
    { categoryId: 'exam', maxMarks: 40, obtainedMarks: 36, exempted: false, published: true }
  ]);
  assert.equal(complete.status, 'FINALIZED');
  assert.equal(complete.maxMarks, 100);
  assert.equal(complete.obtainedMarks, 90);
  assert.equal(complete.percentage, 90);
});

test('cohort ranking uses competition RANK() rules, PENDING_RESULT for incomplete, and checks scheme comparability', () => {
  const result = calculateCohortRankings([
    { studentId: 's1', obtainedMarks: 95, maxMarks: 100, percentage: 95, schemeId: 'std', status: 'PUBLISHED' },
    { studentId: 's2', obtainedMarks: 90, maxMarks: 100, percentage: 90, schemeId: 'std', status: 'PUBLISHED' },
    { studentId: 's3', obtainedMarks: 90, maxMarks: 100, percentage: 90, schemeId: 'std', status: 'FINALIZED' },
    { studentId: 's4', obtainedMarks: 85, maxMarks: 100, percentage: 85, schemeId: 'std', status: 'PUBLISHED' },
    { studentId: 's5', obtainedMarks: 40, maxMarks: 60, percentage: 66.67, schemeId: 'std', status: 'INCOMPLETE' }
  ]);

  assert.equal(result.comparable, true);
  assert.equal(result.entries.find(e => e.studentId === 's1')?.rank, 1);
  assert.equal(result.entries.find(e => e.studentId === 's2')?.rank, 2);
  assert.equal(result.entries.find(e => e.studentId === 's3')?.rank, 2);
  assert.equal(result.entries.find(e => e.studentId === 's4')?.rank, 4);
  const pending = result.entries.find(e => e.studentId === 's5');
  assert.equal(pending?.rank, null);
  assert.equal(pending?.resultStatus, 'PENDING_RESULT');

  // Non-comparable evaluation schemes across sections in a broader cohort
  const mismatch = calculateCohortRankings([
    { studentId: 'a', obtainedMarks: 90, maxMarks: 100, percentage: 90, schemeId: 'scheme-A', status: 'PUBLISHED' },
    { studentId: 'b', obtainedMarks: 45, maxMarks: 50, percentage: 90, schemeId: 'scheme-B', status: 'PUBLISHED' }
  ]);
  assert.equal(mismatch.comparable, false);
  assert.ok(mismatch.entries.every(e => e.rank === null && e.comparable === false));
});

test('natural alphanumeric PIN sorting preserves leading zeros and numeric order', () => {
  const pins = ['0024-CS-010', '0024-CS-002', '0024-CS-001', '24-CS-100', '0024-CS-020'];
  const sorted = [...pins].sort(comparePin);
  assert.deepEqual(sorted, ['0024-CS-001', '0024-CS-002', '0024-CS-010', '0024-CS-020', '24-CS-100']);

  const pdf = buildSimplePdf('GIET Report', ['Section: AI-1'], ['PIN', 'Name', 'Score'], [['0024-CS-001', 'Asha', '95%']]);
  assert.equal(pdf.subarray(0, 5).toString('utf8'), '%PDF-');
});
