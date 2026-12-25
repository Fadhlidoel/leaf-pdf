import { PDFDocument } from 'pdf-lib';
import type { PDFDocumentProxy } from './document.ts';
import { openPdfDocument } from './document.ts';
import { normalizePdfFileName } from './merge.ts';

export type CompressionPresetId = 'light' | 'balanced' | 'strong';

export interface CompressionPreset {
  id: CompressionPresetId;
  label: string;
  tagline: string;
  description: string;
  /** Target render DPI (PDF points are 72 DPI). */
  dpi: number;
  /** Render scale factor derived from dpi / 72. */
  renderScale: number;
  /** JPEG encoder quality in [0.1, 1.0]. */
  jpegQuality: number;
  recommended?: boolean;
}

export interface CompressionProgress {
  completedPages: number;
  totalPages: number;
  currentPage: number;
  percent: number;
  label: string;
}

export interface CompressionEstimate {
  presetId: CompressionPresetId;
  originalBytes: number;
  estimatedBytes: number;
  savedBytes: number;
  savedPercent: number;
  sampledPages: number[];
  totalPages: number;
  isExactSample: boolean;
  /** True when rasterization is predicted to be larger than or equal to the original PDF. */
  wouldIncreaseSize: boolean;
}

export interface CompressPdfResult {
  presetId: CompressionPresetId;
  data: Uint8Array;
  pageCount: number;
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  savedPercent: number;
  suggestedFileName: string;
  /** True when compressed output is not smaller than original bytes. */
  didNotShrink: boolean;
}

export const COMPRESSION_PRESETS: Record<CompressionPresetId, CompressionPreset> = {
  light: {
    id: 'light',
    label: 'Ringan',
    tagline: 'Kualitas tinggi',
    description: 'Resolusi 144 DPI dengan kualitas JPEG 82%. Teks kecil dan grafik tetap tajam.',
    dpi: 144,
    renderScale: 144 / 72,
    jpegQuality: 0.82,
  },
  balanced: {
    id: 'balanced',
    label: 'Seimbang',
    tagline: 'Rekomendasi',
    description: 'Resolusi 120 DPI dengan kualitas JPEG 68%. Rasio ukuran dan keterbacaan paling optimal.',
    dpi: 120,
    renderScale: 120 / 72,
    jpegQuality: 0.68,
    recommended: true,
  },
  strong: {
    id: 'strong',
    label: 'Kuat',
    tagline: 'Ukuran terkecil',
    description: 'Resolusi 96 DPI dengan kualitas JPEG 50%. Ideal untuk lampiran email atau berbagi cepat.',
    dpi: 96,
    renderScale: 96 / 72,
    jpegQuality: 0.5,
  },
};

export const COMPRESSION_PRESET_LIST: CompressionPreset[] = [
  COMPRESSION_PRESETS.light,
  COMPRESSION_PRESETS.balanced,
  COMPRESSION_PRESETS.strong,
];

const MAX_CANVAS_EDGE_PX = 4096;
const ESTIMATED_BASE_PDF_OVERHEAD_BYTES = 1800;
const ESTIMATED_PER_PAGE_OVERHEAD_BYTES = 520;

interface RenderedCompressedPage {
  pageNumber: number;
  jpegBytes: Uint8Array;
  pageWidthPt: number;
  pageHeightPt: number;
}

function stripPdfExtension(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '').trim() || 'dokumen';
}

export function buildSuggestedCompressedFileName(
  sourceFileName: string,
  presetId: CompressionPresetId,
): string {
  const baseName = stripPdfExtension(sourceFileName);
  const suffixMap: Record<CompressionPresetId, string> = {
    light: 'kompres-ringan',
    balanced: 'kompres-seimbang',
    strong: 'kompres-kuat',
  };
  return normalizePdfFileName(`${baseName}-${suffixMap[presetId]}.pdf`, 'dokumen-terkompres.pdf');
}

/**
 * Picks up to `maxSamples` evenly spread 1-based page numbers for honest size estimation.
 */
export function pickSamplePageNumbers(totalPages: number, maxSamples = 3): number[] {
  if (totalPages <= 0) return [];
  if (totalPages <= maxSamples) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  if (maxSamples === 1) return [1];

  const chosen = new Set<number>([1, totalPages]);
  const middle = Math.round((totalPages + 1) / 2);
  chosen.add(middle);

  for (let i = 2; chosen.size < maxSamples && i < totalPages; i += 1) {
    chosen.add(i);
  }

  return Array.from(chosen).sort((a, b) => a - b);
}

export function computeCompressionSavings(
  originalBytes: number,
  resultingBytes: number,
): { savedBytes: number; savedPercent: number } {
  if (originalBytes <= 0) {
    return { savedBytes: 0, savedPercent: 0 };
  }
  const savedBytes = originalBytes - resultingBytes;
  const savedPercent = Math.round((savedBytes / originalBytes) * 1000) / 10;
  return { savedBytes, savedPercent };
}

/**
 * Renders a single PDF page onto an offscreen canvas and encodes it as JPEG.
 */
async function renderPageAsCompressedJpeg(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  preset: CompressionPreset,
): Promise<RenderedCompressedPage> {
  const page = await pdfDoc.getPage(pageNumber);
  const canvas = document.createElement('canvas');

  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const maxEdge = Math.max(baseViewport.width, baseViewport.height, 1);
    const safeScale =
      maxEdge * preset.renderScale > MAX_CANVAS_EDGE_PX
        ? MAX_CANVAS_EDGE_PX / maxEdge
        : preset.renderScale;

    const viewport = page.getViewport({ scale: safeScale });
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context tidak tersedia untuk kompresi halaman PDF.');
    }

    // Fill solid white background so transparent PDFs do not turn black in JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({
      canvas,
      viewport,
    });
    await renderTask.promise;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) {
            resolve(result);
          } else {
            reject(new Error(`Gagal mengompresi halaman ${pageNumber} ke JPEG.`));
          }
        },
        'image/jpeg',
        preset.jpegQuality,
      );
    });

    const jpegBytes = new Uint8Array(await blob.arrayBuffer());
    return {
      pageNumber,
      jpegBytes,
      pageWidthPt: baseViewport.width,
      pageHeightPt: baseViewport.height,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }
}

/**
 * Estimates compressed PDF size by encoding up to 3 representative pages with the chosen preset.
 */
export async function estimatePdfCompression(
  pdfDoc: PDFDocumentProxy,
  originalBytes: number,
  presetId: CompressionPresetId,
  signal?: AbortSignal,
): Promise<CompressionEstimate> {
  const preset = COMPRESSION_PRESETS[presetId];
  const totalPages = pdfDoc.numPages;
  const sampledPages = pickSamplePageNumbers(totalPages, 3);

  let sampleBytesTotal = 0;
  for (const pageNumber of sampledPages) {
    if (signal?.aborted) {
      throw new DOMException('Estimasi dibatalkan.', 'AbortError');
    }
    const rendered = await renderPageAsCompressedJpeg(pdfDoc, pageNumber, preset);
    sampleBytesTotal += rendered.jpegBytes.byteLength;
  }

  const avgPageJpegBytes =
    sampledPages.length > 0 ? sampleBytesTotal / sampledPages.length : 0;
  const estimatedBytes = Math.round(
    ESTIMATED_BASE_PDF_OVERHEAD_BYTES +
      totalPages * (avgPageJpegBytes + ESTIMATED_PER_PAGE_OVERHEAD_BYTES),
  );
  const { savedBytes, savedPercent } = computeCompressionSavings(
    originalBytes,
    estimatedBytes,
  );

  return {
    presetId,
    originalBytes,
    estimatedBytes,
    savedBytes,
    savedPercent,
    sampledPages,
    totalPages,
    isExactSample: sampledPages.length === totalPages,
    wouldIncreaseSize: estimatedBytes >= originalBytes,
  };
}

/**
 * Compresses an entire PDF offline by rasterizing pages at the preset's DPI and JPEG quality,
 * then rebuilding a compact PDF with preserved original page dimensions.
 */
export async function compressPdfDocument(
  source: {
    name: string;
    data: Uint8Array;
    pdfDoc?: PDFDocumentProxy;
  },
  presetId: CompressionPresetId,
  onProgress?: (progress: CompressionProgress) => void,
  signal?: AbortSignal,
): Promise<CompressPdfResult> {
  const preset = COMPRESSION_PRESETS[presetId];
  const originalBytes = source.data.byteLength;

  const ownedSession = source.pdfDoc ? null : await openPdfDocument(source.data);
  const pdfDoc = source.pdfDoc ?? ownedSession!.doc;

  try {
    const totalPages = pdfDoc.numPages;
    const outputPdf = await PDFDocument.create();

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      if (signal?.aborted) {
        throw new DOMException('Kompresi dibatalkan.', 'AbortError');
      }

      const percentBefore = Math.round(((pageNumber - 1) / totalPages) * 85);
      onProgress?.({
        completedPages: pageNumber - 1,
        totalPages,
        currentPage: pageNumber,
        percent: Math.max(5, percentBefore),
        label: `Mengompresi halaman ${pageNumber} dari ${totalPages}...`,
      });

      const rendered = await renderPageAsCompressedJpeg(pdfDoc, pageNumber, preset);
      const embeddedJpeg = await outputPdf.embedJpg(rendered.jpegBytes);
      const page = outputPdf.addPage([rendered.pageWidthPt, rendered.pageHeightPt]);
      page.drawImage(embeddedJpeg, {
        x: 0,
        y: 0,
        width: rendered.pageWidthPt,
        height: rendered.pageHeightPt,
      });
    }

    if (signal?.aborted) {
      throw new DOMException('Kompresi dibatalkan.', 'AbortError');
    }

    onProgress?.({
      completedPages: totalPages,
      totalPages,
      currentPage: totalPages,
      percent: 92,
      label: 'Menyusun file PDF hasil kompresi...',
    });

    const data = await outputPdf.save({ useObjectStreams: true });
    const compressedBytes = data.byteLength;
    const { savedBytes, savedPercent } = computeCompressionSavings(
      originalBytes,
      compressedBytes,
    );

    onProgress?.({
      completedPages: totalPages,
      totalPages,
      currentPage: totalPages,
      percent: 100,
      label: 'Kompresi selesai.',
    });

    return {
      presetId,
      data,
      pageCount: totalPages,
      originalBytes,
      compressedBytes,
      savedBytes,
      savedPercent,
      suggestedFileName: buildSuggestedCompressedFileName(source.name, presetId),
      didNotShrink: compressedBytes >= originalBytes,
    };
  } finally {
    if (ownedSession) {
      await ownedSession.destroy();
    }
  }
}
