import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { pdfjsLib } from './worker.ts';

export interface PdfPageDimensions {
  width: number;
  height: number;
}

export interface PdfDocumentSession {
  doc: PDFDocumentProxy;
  destroy: () => Promise<void>;
}

export type { PDFDocumentProxy, PDFPageProxy, RenderTask };

/**
 * Opens a PDF document using the local pdf.js worker.
 * Returns a session handle whose destroy() terminates the underlying loading task and worker resources.
 */
export async function openPdfDocument(
  data: ArrayBuffer | Uint8Array,
): Promise<PdfDocumentSession> {
  const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
  });

  const doc = await loadingTask.promise;
  return {
    doc,
    destroy: () => loadingTask.destroy(),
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
  const viewport = page.getViewport({ scale: 1 });
  return {
    width: viewport.width,
    height: viewport.height,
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
