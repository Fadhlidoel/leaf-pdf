import { inspectPdfBytes } from './inspect.ts';
import { createSamplePdf } from './sample.ts';
import { PDF_WORKER_SRC } from './worker.ts';
import type { PdfSmokeResult } from './types.ts';

export { createSamplePdf } from './sample.ts';
export {
  getPdfPageDimensions,
  isRenderCancelledError,
  openPdfDocument,
} from './document.ts';
export { inspectPdfBytes } from './inspect.ts';
export { searchPdfDocument } from './search.ts';
export { hasPdfSignature, validatePdfFile } from './validate.ts';
export { PDF_WORKER_SRC } from './worker.ts';
export type {
  PDFDocumentProxy,
  PDFPageProxy,
  PdfDocumentSession,
  PdfPageDimensions,
  RenderTask,
} from './document.ts';
export type {
  PdfMatchRect,
  PdfPageTextCache,
  PdfSearchMatch,
} from './search.ts';
export type { PdfDocumentInfo, PdfSmokeResult } from './types.ts';
export type { PdfValidationOutcome } from './validate.ts';

/**
 * End-to-end smoke loader: creates a sample PDF via pdf-lib and parses it via pdfjs-dist.
 */
export async function runPdfSmokeTest(): Promise<PdfSmokeResult> {
  const bytes = await createSamplePdf('Leaf PDF Smoke Test');
  const info = await inspectPdfBytes(bytes);

  return {
    ...info,
    byteLength: bytes.byteLength,
    workerSrc: PDF_WORKER_SRC,
  };
}
