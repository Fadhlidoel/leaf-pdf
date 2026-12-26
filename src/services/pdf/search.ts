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
  lowerStr: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export type PdfPageTextCache = Map<number, IndexedTextItem[]>;

/**
 * Safety cap so broad single-letter queries on 500+ page documents
 * never flood the DOM with tens of thousands of highlight spans.
 */
export const MAX_SEARCH_MATCHES = 2000;

const YIELD_EVERY_N_PAGES = 24;

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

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
 * Searches pages of a PDF document case-insensitively and returns highlight coordinates
 * in normalized (scale = 1) viewport space. Supports AbortSignal, event-loop yielding,
 * a match cap for 100-500+ page documents, and a per-document text cache.
 */
export async function searchPdfDocument(
  doc: PDFDocumentProxy,
  rawQuery: string,
  cache: PdfPageTextCache,
  signal?: AbortSignal,
  maxMatches = MAX_SEARCH_MATCHES,
): Promise<PdfSearchMatch[]> {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return [];
  }

  const matches: PdfSearchMatch[] = [];

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    if (signal?.aborted || matches.length >= maxMatches) {
      break;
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
        if (matches.length >= maxMatches) {
          break;
        }
        searchFrom = foundAt + Math.max(1, query.length);
      }

      if (matches.length >= maxMatches) {
        break;
      }
    }

    if (pageNumber % YIELD_EVERY_N_PAGES === 0) {
      await yieldToEventLoop();
    }
  }

  return signal?.aborted ? [] : matches;
}
