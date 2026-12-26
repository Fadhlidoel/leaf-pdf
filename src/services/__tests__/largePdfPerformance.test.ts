import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { applyPageOrganization, createInitialPageOrder } from '../pdf/organize.ts';
import { MAX_SEARCH_MATCHES, searchPdfDocument, type PdfPageTextCache } from '../pdf/search.ts';
import { extractPdfPages } from '../pdf/split.ts';
import { hasPdfSignature } from '../pdf/validate.ts';
import type { PDFDocumentProxy } from '../pdf/document.ts';

async function makeLargeSyntheticPdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Leaf PDF Large Document Benchmark - Page ${i + 1}`, {
      x: 40,
      y: 780,
      size: 12,
    });
  }
  return doc.save();
}

describe('Large PDF (120+ pages) performance & memory safety', () => {
  it('handles 120-page extract and page reorganization cleanly within latency bounds', async () => {
    const largeBytes = await makeLargeSyntheticPdf(120);
    expect(hasPdfSignature(largeBytes)).toBe(true);

    const startExtract = performance.now();
    const extracted = await extractPdfPages(
      { name: 'large-120.pdf', data: largeBytes },
      [1, 30, 60, 90, 120],
    );
    const extractMs = performance.now() - startExtract;
    expect(extracted.pageCount).toBe(5);
    expect(extractMs).toBeLessThan(3000);

    const pages = createInitialPageOrder(120);
    const rotated = pages.map((p, idx) =>
      idx === 0 ? { ...p, rotationDelta: 90 as const } : p,
    );
    const reorganized = await applyPageOrganization(
      { name: 'large-120.pdf', data: largeBytes },
      rotated.slice(0, 50),
    );
    expect(reorganized.pageCount).toBe(50);
  });

  it('caps broad full-text search matches at MAX_SEARCH_MATCHES and honors AbortSignal', async () => {
    const cache: PdfPageTextCache = new Map();
    const repeatedLine = 'eeeeeeeeee '.repeat(25); // 250 'e's per page
    const mockDoc = {
      numPages: 120,
      getPage: async () => ({
        getViewport: () => ({ transform: [1, 0, 0, -1, 0, 842] }),
        getTextContent: async () => ({
          items: [{ str: repeatedLine, transform: [12, 0, 0, 12, 40, 700], width: 400, height: 12 }],
        }),
        cleanup: () => {},
      }),
    } as unknown as PDFDocumentProxy;

    const matches = await searchPdfDocument(mockDoc, 'e', cache);
    expect(matches.length).toBe(MAX_SEARCH_MATCHES);

    const controller = new AbortController();
    controller.abort();
    const aborted = await searchPdfDocument(mockDoc, 'e', cache, controller.signal);
    expect(aborted).toEqual([]);
  });
});
