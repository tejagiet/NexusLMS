import type { RankingMethod, ResultStatus } from './types';

export type ComponentSpec = {
  categoryId: string;
  categoryCode: string;
  categoryName: string;
  weight: number;
  maxMarks: number;
  required: boolean;
};

export type ComponentScoreInput = {
  categoryId: string;
  maxMarks: number;
  obtainedMarks: number | null;
  exempted: boolean;
  published: boolean;
};

export type ComponentBreakdownItem = {
  categoryId: string;
  categoryCode: string;
  categoryName: string;
  weight: number;
  maxMarks: number;
  obtainedMarks: number | null;
  weightedScore: number | null;
  exempted: boolean;
  status: 'EVALUATED' | 'EXEMPTED' | 'PENDING';
};

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function validateMarkRange(obtained: number, maxMarks: number) {
  if (!Number.isFinite(obtained) || !Number.isFinite(maxMarks) || maxMarks <= 0) {
    throw new Error('Maximum marks must be a positive number');
  }
  if (obtained < 0 || obtained > maxMarks) {
    throw new Error(`Awarded marks must be between 0 and ${maxMarks}`);
  }
}

export function validateSchemeWeights(components: { weight: number }[]) {
  const total = round2(components.reduce((sum, item) => sum + item.weight, 0));
  if (total <= 0 || total > 100) {
    throw new Error(`Total evaluation weights must be between 0 and 100 (currently ${total}%)`);
  }
  return total;
}

export function computeWeightedComponent(obtainedMarks: number, maxMarks: number, weight: number): number {
  validateMarkRange(obtainedMarks, maxMarks);
  return round2((obtainedMarks / maxMarks) * weight);
}

export function calculateSubjectEvaluation(
  specs: ComponentSpec[],
  scores: ComponentScoreInput[],
  requirePublished = true
): {
  maxMarks: number;
  obtainedMarks: number;
  percentage: number;
  status: ResultStatus;
  breakdown: ComponentBreakdownItem[];
} {
  let effectiveWeightTotal = 0;
  let weightedSum = 0;
  let incomplete = false;
  const breakdown: ComponentBreakdownItem[] = [];

  for (const spec of specs) {
    const matching = scores.filter(item => item.categoryId === spec.categoryId && (!requirePublished || item.published));
    if (!matching.length) {
      if (spec.required) incomplete = true;
      breakdown.push({
        categoryId: spec.categoryId,
        categoryCode: spec.categoryCode,
        categoryName: spec.categoryName,
        weight: spec.weight,
        maxMarks: spec.maxMarks,
        obtainedMarks: null,
        weightedScore: null,
        exempted: false,
        status: 'PENDING'
      });
      continue;
    }

    const activeItems = matching.filter(item => !item.exempted);
    if (!activeItems.length) {
      breakdown.push({
        categoryId: spec.categoryId,
        categoryCode: spec.categoryCode,
        categoryName: spec.categoryName,
        weight: spec.weight,
        maxMarks: spec.maxMarks,
        obtainedMarks: null,
        weightedScore: null,
        exempted: true,
        status: 'EXEMPTED'
      });
      continue;
    }

    const hasPendingMark = activeItems.some(item => item.obtainedMarks === null || item.obtainedMarks === undefined);
    if (hasPendingMark) {
      if (spec.required) incomplete = true;
      breakdown.push({
        categoryId: spec.categoryId,
        categoryCode: spec.categoryCode,
        categoryName: spec.categoryName,
        weight: spec.weight,
        maxMarks: spec.maxMarks,
        obtainedMarks: null,
        weightedScore: null,
        exempted: false,
        status: 'PENDING'
      });
      continue;
    }

    const sumObtained = activeItems.reduce((sum, item) => sum + (item.obtainedMarks ?? 0), 0);
    const sumMax = activeItems.reduce((sum, item) => sum + item.maxMarks, 0);
    const weighted = computeWeightedComponent(sumObtained, sumMax, spec.weight);
    effectiveWeightTotal = round2(effectiveWeightTotal + spec.weight);
    weightedSum = round2(weightedSum + weighted);
    breakdown.push({
      categoryId: spec.categoryId,
      categoryCode: spec.categoryCode,
      categoryName: spec.categoryName,
      weight: spec.weight,
      maxMarks: round2(sumMax),
      obtainedMarks: round2(sumObtained),
      weightedScore: weighted,
      exempted: false,
      status: 'EVALUATED'
    });
  }

  const percentage = effectiveWeightTotal > 0 ? round2((weightedSum / effectiveWeightTotal) * 100) : 0;
  const status: ResultStatus = incomplete || effectiveWeightTotal === 0 ? 'INCOMPLETE' : 'FINALIZED';
  return {
    maxMarks: effectiveWeightTotal,
    obtainedMarks: weightedSum,
    percentage,
    status,
    breakdown
  };
}

export type RankableCandidate = {
  studentId: string;
  obtainedMarks: number;
  maxMarks: number;
  percentage: number;
  schemeId?: string | null;
  status: ResultStatus;
};

export type RankedEntry = RankableCandidate & {
  rank: number | null;
  resultStatus: ResultStatus;
  comparable: boolean;
};

export function calculateCohortRankings(
  candidates: RankableCandidate[],
  method: RankingMethod = 'COMPETITION',
  requireComparableScheme = true
): { comparable: boolean; entries: RankedEntry[] } {
  const finalized = candidates.filter(c => c.status === 'PUBLISHED' || c.status === 'FINALIZED');
  const pending = candidates.filter(c => c.status !== 'PUBLISHED' && c.status !== 'FINALIZED');

  if (requireComparableScheme && finalized.length > 1) {
    const schemes = new Set(finalized.map(c => c.schemeId ?? 'default'));
    const maxSet = new Set(finalized.map(c => round2(c.maxMarks)));
    if (schemes.size > 1 || maxSet.size > 1) {
      return {
        comparable: false,
        entries: candidates.map(c => ({
          ...c,
          rank: null,
          resultStatus: c.status,
          comparable: false
        }))
      };
    }
  }

  const sorted = [...finalized].sort((a, b) => b.percentage - a.percentage || b.obtainedMarks - a.obtainedMarks);
  const ranked: RankedEntry[] = [];
  let currentRank = 0;
  let denseRank = 0;
  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i];
    const prev = sorted[i - 1];
    const tied = prev && prev.percentage === entry.percentage && prev.obtainedMarks === entry.obtainedMarks;
    if (!tied) {
      currentRank = i + 1;
      denseRank += 1;
    }
    ranked.push({
      ...entry,
      rank: method === 'DENSE' ? denseRank : currentRank,
      resultStatus: entry.status,
      comparable: true
    });
  }

  for (const item of pending) {
    ranked.push({
      ...item,
      rank: null,
      resultStatus: 'PENDING_RESULT',
      comparable: true
    });
  }

  return { comparable: true, entries: ranked };
}

export function buildSimplePdf(title: string, metadataLines: string[], headers: string[], rows: string[][]): Buffer {
  const pageWidth = 842; // A4 landscape
  const pageHeight = 595;
  const margin = 36;
  const lineHeight = 14;
  const safeText = (text: string) =>
    text.replace(/[^\x20-\x7E]/g, ' ').replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');

  const allLines: { text: string; bold?: boolean; size?: number }[] = [
    { text: title, bold: true, size: 14 },
    ...metadataLines.map(line => ({ text: line, size: 9 })),
    { text: '-'.repeat(120), size: 8 },
    { text: headers.join(' | '), bold: true, size: 8 },
    { text: '-'.repeat(120), size: 8 },
    ...rows.map(row => ({ text: row.map(cell => cell.slice(0, 32)).join(' | '), size: 8 }))
  ];

  const linesPerPage = Math.floor((pageHeight - margin * 2) / lineHeight);
  const pages: typeof allLines[] = [];
  for (let i = 0; i < allLines.length; i += linesPerPage) {
    pages.push(allLines.slice(i, i + linesPerPage));
  }
  if (!pages.length) pages.push([{ text: title, bold: true, size: 14 }]);

  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };

  const fontRegular = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');
  const fontBold = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>');
  const pageIds: number[] = [];
  const pagesObjIndex = objects.length + 1;
  objects.push(''); // placeholder for Pages

  for (const pageLines of pages) {
    const streamCommands: string[] = ['BT'];
    let y = pageHeight - margin;
    for (const line of pageLines) {
      const font = line.bold ? '/F2' : '/F1';
      const size = line.size ?? 9;
      streamCommands.push(`${font} ${size} Tf`);
      streamCommands.push(`1 0 0 1 ${margin} ${y} Tm`);
      streamCommands.push(`(${safeText(line.text)}) Tj`);
      y -= lineHeight;
    }
    streamCommands.push('ET');
    const stream = streamCommands.join('\n');
    const contentId = addObj(`<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjIndex} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[pagesObjIndex - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjIndex} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}
