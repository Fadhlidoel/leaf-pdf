import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  buildSuggestedMergeFileName,
  mergePdfDocuments,
  mergePdfPageSpecs,
  normalizePdfFileName,
} from '../pdf/merge.ts';
import {
  applyPageOrganization,
  createInitialPageOrder,
  hasPageOrganizationChanges,
  normalizeRotation,
} from '../pdf/organize.ts';
import { createSamplePdf } from '../pdf/sample.ts';
import {
  extractPdfPages,
  formatPageNumbersAsRange,
  parsePageRangeInput,
  parseSplitRangeGroups,
  splitPdfByGroups,
  splitPdfToSinglePages,
} from '../pdf/split.ts';
import { hasPdfSignature, validatePdfFile } from '../pdf/validate.ts';
import { createStoreZip } from '../pdf/zip.ts';

async function makeMultiPagePdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Page ${i + 1}`, { x: 40, y: 780, size: 14 });
  }
  return doc.save();
}

describe('PDF validation & sample creation', () => {
  it('validates real PDF bytes and rejects non-PDF inputs', async () => {
    const sample = await createSamplePdf('Test Doc');
    expect(hasPdfSignature(sample)).toBe(true);

    const ok = validatePdfFile({
      name: 'report.pdf',
      size: sample.byteLength,
      type: 'application/pdf',
      data: sample,
    });
    expect(ok.ok).toBe(true);

    const invalid = validatePdfFile({
      name: 'fake.pdf',
      size: 16,
      type: 'application/pdf',
      data: new Uint8Array([1, 2, 3, 4, 5]),
    });
    expect(invalid.ok).toBe(false);
  });
});

describe('PDF merge & filename normalization', () => {
  it('normalizes filenames and builds merge suggestions', () => {
    expect(normalizePdfFileName('  laporan  ')).toBe('laporan.pdf');
    expect(normalizePdfFileName('contract.PDF')).toBe('contract.PDF');
    expect(buildSuggestedMergeFileName([{ name: 'a.pdf' }, { name: 'b.pdf' }])).toBe(
      'a-gabungan.pdf',
    );
  });

  it('merges full documents and selective page specs', async () => {
    const pdfA = await makeMultiPagePdf(2);
    const pdfB = await makeMultiPagePdf(3);

    const merged = await mergePdfDocuments([
      { name: 'a.pdf', data: pdfA },
      { name: 'b.pdf', data: pdfB },
    ]);
    expect(merged.totalPages).toBe(5);
    expect(hasPdfSignature(merged.data)).toBe(true);

    const sourcesById = new Map([
      ['src-a', { name: 'a.pdf', data: pdfA }],
      ['src-b', { name: 'b.pdf', data: pdfB }],
    ]);
    const selective = await mergePdfPageSpecs(sourcesById, [
      { sourceId: 'src-b', pageNumber: 3, rotationDelta: 0 },
      { sourceId: 'src-a', pageNumber: 1, rotationDelta: 90 },
    ]);
    expect(selective.totalPages).toBe(2);
  });
});

describe('PDF split & page range parsing', () => {
  it('parses single and grouped page ranges accurately', () => {
    const parsed = parsePageRangeInput('1, 3-5, 2', 6);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.pages).toEqual([1, 3, 4, 5, 2]);
      expect(formatPageNumbersAsRange(parsed.pages)).toBe('1, 3-5, 2');
    }

    const groups = parseSplitRangeGroups('1-2, 3-5', 5);
    expect(groups.ok).toBe(true);
    if (groups.ok) {
      expect(groups.groups).toEqual([
        [1, 2],
        [3, 4, 5],
      ]);
    }
  });

  it('extracts pages, splits to single pages, and splits by groups', async () => {
    const pdf = await makeMultiPagePdf(4);
    const source = { name: 'manual.pdf', data: pdf };

    const extracted = await extractPdfPages(source, [2, 4]);
    expect(extracted.pageCount).toBe(2);
    expect(hasPdfSignature(extracted.data)).toBe(true);

    const singles = await splitPdfToSinglePages(source, [1, 2, 3, 4]);
    expect(singles).toHaveLength(4);
    expect(singles[0].pageNumber).toBe(1);

    const byGroups = await splitPdfByGroups(source, [
      { fileName: 'bagian-1.pdf', pages: [1, 2] },
      { fileName: 'bagian-2.pdf', pages: [3, 4] },
    ]);
    expect(byGroups).toHaveLength(2);
    expect(byGroups[0].pages).toEqual([1, 2]);
    expect(byGroups[1].pages).toEqual([3, 4]);
  });
});

describe('PDF page organization & ZIP store', () => {
  it('reorders, deletes, and rotates pages cleanly', async () => {
    const initial = createInitialPageOrder(3);
    expect(hasPageOrganizationChanges(initial, 3)).toBe(false);
    expect(normalizeRotation(450)).toBe(90);

    const modified = [
      { ...initial[2], rotationDelta: 90 as const },
      initial[0],
    ];
    expect(hasPageOrganizationChanges(modified, 3)).toBe(true);

    const pdf = await makeMultiPagePdf(3);
    const result = await applyPageOrganization({ name: 'slides.pdf', data: pdf }, modified);
    expect(result.pageCount).toBe(2);

    const loaded = await PDFDocument.load(result.data);
    expect(loaded.getPage(0).getRotation().angle).toBe(90);
  });

  it('creates a valid ZIP archive with PK signature', () => {
    const zip = createStoreZip([
      { name: 'hello.txt', data: new TextEncoder().encode('Leaf PDF') },
    ]);
    expect(zip[0]).toBe(0x50); // 'P'
    expect(zip[1]).toBe(0x4b); // 'K'
    expect(zip.byteLength).toBeGreaterThan(30);
  });
});
