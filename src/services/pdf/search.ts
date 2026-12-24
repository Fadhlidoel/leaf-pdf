import { pdfjsLib } from './worker.ts';
import type { PDFDocumentProxy } from './document.ts';

export interface PdfMatchRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PdfSearchMatch {
  id: string;
  pageNumber: number;
  matchIndexOnPage: number;
  rect: PdfMatchRect;
}

interface IndexedTextItem {
  str: string;
  lowerStr: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export type PdfPageTextCache = Map<number, IndexedTextItem[]>;

async function getIndexedPageItems(
  doc: PDFDocumentProxy,
  pageNumber: number,
  cache: PdfPageTextCache,
): Promise<IndexedTextItem[]> {
  const cached = cache.get(pageNumber);
  if (cached) {
    return cached;
  }

  const page = await doc.getPage(pageNumber);
  try {
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const items: IndexedTextItem[] = [];

    for (const rawItem of textContent.items) {
      if (!('str' in rawItem) || !rawItem.str) continue;

      const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
      const height = Math.max(8, Math.hypot(tx[2], tx[3]) || Math.abs(rawItem.height) || 12);
      const width = Math.max(4, rawItem.width || height * 0.5 * rawItem.str.length);
      const left = tx[4];
      const top = tx[5] - height * 0.85;

      items.push({
        str: rawItem.str,
        lowerStr: rawItem.str.toLowerCase(),
        left,
        top,
        width,
        height,
      });
    }

    cache.set(pageNumber, items);
    return items;
  } finally {
    page.cleanup();
  }
}

/**
 * Searches all pages of a PDF document case-insensitively and returns highlight coordinates
 * in normalized (scale = 1) viewport space. Supports AbortSignal and reuses a per-document text cache.
 */
export async function searchPdfDocument(
  doc: PDFDocumentProxy,
  rawQuery: string,
  cache: PdfPageTextCache,
  signal?: AbortSignal,
): Promise<PdfSearchMatch[]> {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return [];
  }

  const matches: PdfSearchMatch[] = [];

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    if (signal?.aborted) {
      return [];
    }

    const items = await getIndexedPageItems(doc, pageNumber, cache);
    if (signal?.aborted) {
      return [];
    }

    let matchIndexOnPage = 0;

    for (const item of items) {
      const len = item.lowerStr.length;
      if (len === 0) continue;

      let searchFrom = 0;
      while (searchFrom <= len - query.length) {
        const foundAt = item.lowerStr.indexOf(query, searchFrom);
        if (foundAt === -1) break;

        const subLeft = item.left + (foundAt / len) * item.width;
        const subWidth = Math.max(6, (query.length / len) * item.width);

        matches.push({
          id: `${pageNumber}-${matchIndexOnPage}`,
          pageNumber,
          matchIndexOnPage,
          rect: {
            left: subLeft,
            top: item.top,
            width: subWidth,
            height: item.height,
          },
        });

        matchIndexOnPage += 1;
        searchFrom = foundAt + Math.max(1, query.length);
      }
    }
  }

  return matches;
}
