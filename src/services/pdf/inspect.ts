import { pdfjsLib } from './worker.ts';
import type { PdfDocumentInfo } from './types.ts';

function toUint8Array(data: ArrayBuffer | Uint8Array): Uint8Array {
  return data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
}

/**
 * Parses PDF bytes through pdfjs-dist using the locally bundled worker.
 */
export async function inspectPdfBytes(
  data: ArrayBuffer | Uint8Array,
): Promise<PdfDocumentInfo> {
  const loadingTask = pdfjsLib.getDocument({
    data: toUint8Array(data),
    useSystemFonts: true,
  });

  try {
    const doc = await loadingTask.promise;
    const metadata = await doc.getMetadata().catch(() => null);
    const info = metadata?.info as Record<string, unknown> | undefined;
    const title = typeof info?.Title === 'string' ? info.Title : undefined;
    return { numPages: doc.numPages, title };
  } finally {
    await loadingTask.destroy();
  }
}
