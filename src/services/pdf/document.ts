import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { PdfDocumentInfo } from './types.ts';
import { pdfjsLib } from './worker.ts';

export interface PdfPageDimensions {
  width: number;
  height: number;
}

export interface PdfDocumentPageMetrics {
  pageDimensions: Record<number, PdfPageDimensions>;
  defaultPageSize: PdfPageDimensions;
  referencePageSize: PdfPageDimensions;
}

export interface PdfDocumentSession {
  doc: PDFDocumentProxy;
  destroy: () => Promise<void>;
}

export type { PDFDocumentProxy, PDFPageProxy, RenderTask };

interface PreopenedSessionEntry {
  session: PdfDocumentSession;
  cleanupTimer: ReturnType<typeof setTimeout>;
}

const preopenedSessions = new WeakMap<Uint8Array, PreopenedSessionEntry>();

/**
 * Inspects a PDF once and caches the live pdf.js session for immediate handoff
 * to PdfViewer, eliminating duplicate parsing and buffer cloning on document open.
 */
export async function inspectPdfForViewer(
  data: Uint8Array,
  password?: string,
): Promise<PdfDocumentInfo> {
  const bytes = data.slice();
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    password,
    useSystemFonts: true,
  });

  try {
    const doc = await loadingTask.promise;
    const metadata = await doc.getMetadata().catch(() => null);
    const info = metadata?.info as Record<string, unknown> | undefined;
    const title = typeof info?.Title === 'string' ? info.Title : undefined;

    const session: PdfDocumentSession = {
      doc,
      destroy: async () => {
        try {
          await doc.cleanup();
        } catch {
          // Ignore cleanup errors if already destroyed.
        }
        await loadingTask.destroy();
      },
    };

    const existing = preopenedSessions.get(data);
    if (existing) {
      clearTimeout(existing.cleanupTimer);
      void existing.session.destroy();
    }

    const cleanupTimer = setTimeout(() => {
      const entry = preopenedSessions.get(data);
      if (entry && entry.session === session) {
        preopenedSessions.delete(data);
        void session.destroy();
      }
    }, 15000);

    preopenedSessions.set(data, { session, cleanupTimer });
    return { numPages: doc.numPages, title };
  } catch (error) {
    await loadingTask.destroy().catch(() => {});
    throw error;
  }
}

/**
 * Opens a PDF document using the local pdf.js worker.
 * Reuses a pre-opened session from inspectPdfForViewer when available.
 * Returns a session handle whose destroy() cleans up caches and terminates worker resources.
 */
export async function openPdfDocument(
  data: ArrayBuffer | Uint8Array,
): Promise<PdfDocumentSession> {
  if (data instanceof Uint8Array) {
    const preopened = preopenedSessions.get(data);
    if (preopened) {
      clearTimeout(preopened.cleanupTimer);
      preopenedSessions.delete(data);
      return preopened.session;
    }
  }

  const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
  });

  const doc = await loadingTask.promise;
  return {
    doc,
    destroy: async () => {
      try {
        await doc.cleanup();
      } catch {
        // Ignore cleanup errors if already destroyed.
      }
      await loadingTask.destroy();
    },
  };
}

/**
 * Returns the natural (scale = 1) dimensions of a PDF page.
 */
export async function getPdfPageDimensions(
  doc: PDFDocumentProxy,
  pageNumber: number,
): Promise<PdfPageDimensions> {
  const page = await doc.getPage(pageNumber);
  try {
    const viewport = page.getViewport({ scale: 1 });
    return {
      width: viewport.width,
      height: viewport.height,
    };
  } finally {
    page.cleanup();
  }
}

const DEFAULT_FALLBACK_PAGE_SIZE: PdfPageDimensions = { width: 595, height: 842 };

/**
 * Prefetches natural (scale = 1) dimensions for pages in a document so mixed-size
 * or merged PDFs render with accurate heights upfront and a stable fit scale.
 */
export async function getPdfDocumentPageMetrics(
  doc: PDFDocumentProxy,
  maxPrefetchPages = 24,
): Promise<PdfDocumentPageMetrics> {
  const pageDimensions: Record<number, PdfPageDimensions> = {};
  const count = Math.min(doc.numPages, Math.max(0, maxPrefetchPages));
  const batchSize = 16;

  let maxWidth = 0;
  let maxHeight = 0;

  for (let start = 1; start <= count; start += batchSize) {
    const end = Math.min(count, start + batchSize - 1);
    const batchNumbers = Array.from({ length: end - start + 1 }, (_, i) => start + i);
    const results = await Promise.all(
      batchNumbers.map(async (pageNumber) => {
        try {
          const dims = await getPdfPageDimensions(doc, pageNumber);
          return { pageNumber, dims };
        } catch {
          return null;
        }
      }),
    );

    for (const item of results) {
      if (!item) continue;
      pageDimensions[item.pageNumber] = item.dims;
      if (item.dims.width > maxWidth) maxWidth = item.dims.width;
      if (item.dims.height > maxHeight) maxHeight = item.dims.height;
    }
  }

  const defaultPageSize = pageDimensions[1] ?? DEFAULT_FALLBACK_PAGE_SIZE;
  const referencePageSize: PdfPageDimensions =
    maxWidth > 0 && maxHeight > 0
      ? { width: maxWidth, height: maxHeight }
      : defaultPageSize;

  return {
    pageDimensions,
    defaultPageSize,
    referencePageSize,
  };
}

/**
 * Detects expected pdf.js render cancellation errors so callers can ignore them cleanly.
 */
export function isRenderCancelledError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'RenderingCancelledException'
  );
}
