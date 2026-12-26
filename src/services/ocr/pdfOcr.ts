import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { Worker as TesseractWorker } from 'tesseract.js';
import { openPdfDocument } from '../pdf';
import type { OcrLanguageCode } from '../scan';
import { createOfflineTesseractWorker } from './ocrAssets.ts';

export type PdfOcrOutputMode = 'searchable-pdf' | 'text';

export interface PdfOcrOptions {
  language: OcrLanguageCode;
  outputMode: PdfOcrOutputMode;
  /** Optional reusable worker so batch queues avoid re-initializing Tesseract per file */
  sharedWorker?: TesseractWorker;
}

export interface PdfOcrProgress {
  currentPage: number;
  totalPages: number;
  percent: number;
  label: string;
}

export interface PdfOcrResult {
  outputMode: PdfOcrOutputMode;
  data: Uint8Array;
  mimeType: string;
  extension: 'pdf' | 'txt';
  pageCount: number;
  wordCount: number;
  text: string;
}

interface OcrWordPlacement {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const OCR_RENDER_SCALE = 1.75;
const MAX_OCR_CANVAS_EDGE = 3200;

/**
 * Strips characters outside WinAnsi so pdf-lib's StandardFonts.Helvetica never throws
 * when embedding transparent OCR text layers.
 */
function sanitizeWinAnsiText(raw: string): string {
  return raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractWordsFromBlocks(
  blocks: Array<{
    paragraphs: Array<{
      lines: Array<{
        words: Array<{
          text: string;
          bbox: { x0: number; y0: number; x1: number; y1: number };
        }>;
      }>;
    }>;
  }> | null,
): OcrWordPlacement[] {
  if (!blocks) return [];
  const placements: OcrWordPlacement[] = [];
  for (const block of blocks) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words) {
          const clean = sanitizeWinAnsiText(word.text);
          if (!clean) continue;
          placements.push({
            text: clean,
            x0: word.bbox.x0,
            y0: word.bbox.y0,
            x1: word.bbox.x1,
            y1: word.bbox.y1,
          });
        }
      }
    }
  }
  return placements;
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.85): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Gagal mengonversi halaman OCR ke JPEG.'));
      },
      'image/jpeg',
      quality,
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Runs offline OCR on a PDF document and returns either:
 * - A Searchable PDF with an invisible (opacity: 0) selectable text layer aligned to OCR bounding boxes
 * - Or a UTF-8 Plain Text (.txt) file
 */
export async function runPdfOcr(
  source: { name: string; data: Uint8Array },
  options: PdfOcrOptions,
  onProgress?: (progress: PdfOcrProgress) => void,
  signal?: AbortSignal,
): Promise<PdfOcrResult> {
  if (signal?.aborted) {
    throw new DOMException('OCR dibatalkan.', 'AbortError');
  }

  const session = await openPdfDocument(source.data);
  let ownedWorker: TesseractWorker | null = null;

  try {
    const totalPages = session.doc.numPages;

    onProgress?.({
      currentPage: 1,
      totalPages,
      percent: 5,
      label: 'Memuat mesin OCR...',
    });

    let worker = options.sharedWorker;
    if (!worker) {
      const created = await createOfflineTesseractWorker(options.language);
      worker = created.worker;
      ownedWorker = worker;
    }

    // Prepare target PDF when Searchable PDF mode is selected
    let targetPdf: PDFDocument | null = null;
    let fallbackRebuildPdf = false;
    if (options.outputMode === 'searchable-pdf') {
      try {
        targetPdf = await PDFDocument.load(source.data, { ignoreEncryption: true });
        if (targetPdf.getPageCount() !== totalPages) {
          targetPdf = await PDFDocument.create();
          fallbackRebuildPdf = true;
        }
      } catch {
        targetPdf = await PDFDocument.create();
        fallbackRebuildPdf = true;
      }
    }

    const embeddedFont = targetPdf ? await targetPdf.embedFont(StandardFonts.Helvetica) : null;
    const pageTexts: string[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      if (signal?.aborted) {
        throw new DOMException('OCR dibatalkan.', 'AbortError');
      }

      const startPct = Math.round(8 + ((pageNum - 1) / totalPages) * 84);
      onProgress?.({
        currentPage: pageNum,
        totalPages,
        percent: startPct,
        label: `Mengenali teks halaman ${pageNum} dari ${totalPages}...`,
      });

      const page = await session.doc.getPage(pageNum);
      const canvas = document.createElement('canvas');

      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const maxEdge = Math.max(baseViewport.width, baseViewport.height, 1);
        const safeScale =
          maxEdge * OCR_RENDER_SCALE > MAX_OCR_CANVAS_EDGE
            ? MAX_OCR_CANVAS_EDGE / maxEdge
            : OCR_RENDER_SCALE;
        const viewport = page.getViewport({ scale: safeScale });

        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Konteks kanvas 2D tidak tersedia untuk OCR.');
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvas, viewport }).promise;

        if (signal?.aborted) {
          throw new DOMException('OCR dibatalkan.', 'AbortError');
        }

        const recognizeRes = await worker.recognize(
          canvas,
          {},
          { text: true, blocks: options.outputMode === 'searchable-pdf' },
        );

        const rawPageText = (recognizeRes.data.text ?? '').trim();
        pageTexts.push(
          totalPages > 1 ? `--- Halaman ${pageNum} ---\n${rawPageText}` : rawPageText,
        );

        if (targetPdf && embeddedFont) {
          let pdfPage;
          if (fallbackRebuildPdf) {
            const jpegBytes = await canvasToJpegBytes(canvas, 0.85);
            const embeddedImg = await targetPdf.embedJpg(jpegBytes);
            pdfPage = targetPdf.addPage([baseViewport.width, baseViewport.height]);
            pdfPage.drawImage(embeddedImg, {
              x: 0,
              y: 0,
              width: baseViewport.width,
              height: baseViewport.height,
            });
          } else {
            pdfPage = targetPdf.getPage(pageNum - 1);
          }

          const { width: pageWidth, height: pageHeight } = pdfPage.getSize();
          const scaleX = pageWidth / canvas.width;
          const scaleY = pageHeight / canvas.height;
          const words = extractWordsFromBlocks(recognizeRes.data.blocks);

          for (const word of words) {
            const pdfX = Math.max(0, Math.min(pageWidth - 2, word.x0 * scaleX));
            const boxHeightPt = Math.max(4, (word.y1 - word.y0) * scaleY);
            const pdfY = Math.max(0, Math.min(pageHeight - 2, pageHeight - word.y1 * scaleY));
            const fontSize = Math.min(72, Math.max(4, boxHeightPt * 0.85));

            try {
              pdfPage.drawText(word.text, {
                x: pdfX,
                y: pdfY,
                size: fontSize,
                font: embeddedFont,
                opacity: 0,
              });
            } catch {
              // Skip individual unencodable glyphs rather than failing the whole page
            }
          }
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }

    if (signal?.aborted) {
      throw new DOMException('OCR dibatalkan.', 'AbortError');
    }

    const fullText = pageTexts.join('\n\n').trim();
    const wordCount = fullText ? fullText.split(/\s+/).length : 0;

    onProgress?.({
      currentPage: totalPages,
      totalPages,
      percent: 96,
      label:
        options.outputMode === 'searchable-pdf'
          ? 'Menyusun PDF Dapat Dicari...'
          : 'Menyusun teks hasil OCR...',
    });

    if (targetPdf) {
      const pdfBytes = await targetPdf.save({ useObjectStreams: true });
      onProgress?.({
        currentPage: totalPages,
        totalPages,
        percent: 100,
        label: 'OCR selesai.',
      });
      return {
        outputMode: 'searchable-pdf',
        data: pdfBytes,
        mimeType: 'application/pdf',
        extension: 'pdf',
        pageCount: totalPages,
        wordCount,
        text: fullText,
      };
    }

    const textBytes = new TextEncoder().encode(fullText);
    onProgress?.({
      currentPage: totalPages,
      totalPages,
      percent: 100,
      label: 'OCR selesai.',
    });
    return {
      outputMode: 'text',
      data: textBytes,
      mimeType: 'text/plain;charset=utf-8',
      extension: 'txt',
      pageCount: totalPages,
      wordCount,
      text: fullText,
    };
  } finally {
    await session.destroy();
    if (ownedWorker) {
      await ownedWorker.terminate();
    }
  }
}
