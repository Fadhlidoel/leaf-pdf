import { PDFDocument } from 'pdf-lib';

export interface CompressWorkerPageInput {
  jpegBuffer: ArrayBuffer;
  pageWidthPt: number;
  pageHeightPt: number;
}

export interface CompressWorkerRequest {
  pages: CompressWorkerPageInput[];
}

export interface CompressWorkerResponse {
  ok: true;
  pdfBuffer: ArrayBuffer;
}

export interface CompressWorkerErrorResponse {
  ok: false;
  error: string;
}

self.onmessage = async (event: MessageEvent<CompressWorkerRequest>) => {
  try {
    const { pages } = event.data;
    const outputPdf = await PDFDocument.create();

    for (const item of pages) {
      const embeddedJpeg = await outputPdf.embedJpg(new Uint8Array(item.jpegBuffer));
      const page = outputPdf.addPage([item.pageWidthPt, item.pageHeightPt]);
      page.drawImage(embeddedJpeg, {
        x: 0,
        y: 0,
        width: item.pageWidthPt,
        height: item.pageHeightPt,
      });
    }

    const saved = await outputPdf.save({ useObjectStreams: true });
    const copy = new Uint8Array(saved.byteLength);
    copy.set(saved);

    const response: CompressWorkerResponse = {
      ok: true,
      pdfBuffer: copy.buffer,
    };
    self.postMessage(response, { transfer: [copy.buffer] });
  } catch (error) {
    const response: CompressWorkerErrorResponse = {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(response);
  }
};
