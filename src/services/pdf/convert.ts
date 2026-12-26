import { PDFDocument, type PDFImage } from 'pdf-lib';
import type { PDFDocumentProxy } from './document.ts';
import { normalizePdfFileName } from './merge.ts';
import { createStoreZip } from './zip.ts';

export type SupportedImageFormat = 'png' | 'jpeg' | 'webp';
export type PdfImageOutputFormat = 'png' | 'jpeg';
export type ImageToPdfPageSize = 'a4' | 'letter' | 'fit';
export type ImageToPdfOrientation = 'auto' | 'portrait' | 'landscape';
export type ImageToPdfMargin = 'none' | 'small' | 'normal' | 'large';

export interface ImageValidationSuccess {
  ok: true;
  format: SupportedImageFormat;
}

export interface ImageValidationError {
  ok: false;
  message: string;
}

export type ImageValidationOutcome = ImageValidationSuccess | ImageValidationError;

export interface ImageToPdfSource {
  name: string;
  data: Uint8Array;
  format: SupportedImageFormat;
  width?: number;
  height?: number;
}

export interface ImageToPdfOptions {
  pageSize: ImageToPdfPageSize;
  orientation: ImageToPdfOrientation;
  margin: ImageToPdfMargin;
}

export interface ImageToPdfResult {
  data: Uint8Array;
  pageCount: number;
  imageCount: number;
  suggestedFileName: string;
}

export interface PdfToImageOptions {
  format: PdfImageOutputFormat;
  /** Render scale factor (1 = 72 DPI, 2 = 144 DPI, 3 = 216 DPI). */
  scale: number;
  /** JPEG quality between 0.1 and 1.0 (ignored for PNG). */
  quality: number;
}

export interface RenderedPdfPageImage {
  pageNumber: number;
  fileName: string;
  mimeType: string;
  data: Uint8Array;
  width: number;
  height: number;
  byteLength: number;
}

export interface PdfToImageProgress {
  completed: number;
  total: number;
  currentPage: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const PAGE_SIZES_PT: Record<Exclude<ImageToPdfPageSize, 'fit'>, { width: number; height: number }> = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
};

export const MARGIN_PT_MAP: Record<ImageToPdfMargin, number> = {
  none: 0,
  small: 18,
  normal: 36,
  large: 54,
};

const MAX_CANVAS_EDGE_PX = 8192;
const PX_TO_PT = 72 / 96; // 0.75 pt per CSS px
const MIN_FIT_PAGE_PT = 72;
const MAX_FIT_PAGE_PT = 14400;

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim() || 'dokumen';
}

function sanitizeBaseName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ');
  return cleaned || 'dokumen';
}

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

/**
 * Detects PNG, JPEG, or WebP format from binary magic bytes.
 */
export function detectImageFormat(data: Uint8Array): SupportedImageFormat | null {
  if (data.byteLength >= PNG_SIGNATURE.length) {
    let isPng = true;
    for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
      if (data[i] !== PNG_SIGNATURE[i]) {
        isPng = false;
        break;
      }
    }
    if (isPng) return 'png';
  }

  if (data.byteLength >= JPEG_SIGNATURE.length) {
    if (
      data[0] === JPEG_SIGNATURE[0] &&
      data[1] === JPEG_SIGNATURE[1] &&
      data[2] === JPEG_SIGNATURE[2]
    ) {
      return 'jpeg';
    }
  }

  if (data.byteLength >= 12) {
    const isRiff =
      data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46;
    const isWebp =
      data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50;
    if (isRiff && isWebp) {
      return 'webp';
    }
  }

  return null;
}

export function getImageMimeType(format: SupportedImageFormat): string {
  switch (format) {
    case 'png':
      return 'image/png';
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
  }
}

/**
 * Validates that an opened file is a non-empty, supported PNG, JPG/JPEG, or WebP image.
 */
export function validateImageFile(file: {
  name: string;
  type?: string;
  size: number;
  data: Uint8Array;
}): ImageValidationOutcome {
  if (file.size === 0 || file.data.byteLength === 0) {
    return {
      ok: false,
      message: `File gambar "${file.name}" kosong dan tidak dapat diproses.`,
    };
  }

  const detected = detectImageFormat(file.data);
  if (!detected) {
    return {
      ok: false,
      message: `Format "${file.name}" tidak didukung. Gunakan gambar PNG, JPG/JPEG, atau WebP yang valid.`,
    };
  }

  return { ok: true, format: detected };
}

/**
 * Decodes an image in the browser to read its natural pixel dimensions.
 */
export async function readImageDimensions(
  data: Uint8Array,
  format: SupportedImageFormat,
): Promise<{ width: number; height: number }> {
  const blob = new Blob([toArrayBuffer(data)], { type: getImageMimeType(format) });

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      return { width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close();
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('Gagal membaca dimensi gambar.'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Transcodes any browser-decodable image (such as WebP) into PNG bytes offline via Canvas.
 */
async function transcodeImageToPng(
  data: Uint8Array,
  format: SupportedImageFormat,
): Promise<Uint8Array> {
  const blob = new Blob([toArrayBuffer(data)], { type: getImageMimeType(format) });
  const canvas = document.createElement('canvas');

  try {
    let width = 0;
    let height = 0;

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      try {
        width = bitmap.width;
        height = bitmap.height;
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Konteks kanvas 2D tidak tersedia untuk memproses gambar.');
        }
        ctx.drawImage(bitmap, 0, 0);
      } finally {
        bitmap.close();
      }
    } else {
      const url = URL.createObjectURL(blob);
      try {
        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            canvas.width = Math.max(1, img.naturalWidth);
            canvas.height = Math.max(1, img.naturalHeight);
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Konteks kanvas 2D tidak tersedia untuk memproses gambar.'));
              return;
            }
            ctx.drawImage(img, 0, 0);
            resolve();
          };
          img.onerror = () => reject(new Error('Gagal membaca gambar WebP.'));
          img.src = url;
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) {
            resolve(result);
          } else {
            reject(new Error('Gagal mengonversi gambar ke PNG.'));
          }
        },
        'image/png',
      );
    });

    return new Uint8Array(await pngBlob.arrayBuffer());
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Computes PDF page dimensions (in points) for a single image according to size, orientation, and margin.
 */
export function computeImagePdfPageLayout(
  imageWidth: number,
  imageHeight: number,
  options: ImageToPdfOptions,
): {
  pageWidth: number;
  pageHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
} {
  const safeImgW = Math.max(1, imageWidth);
  const safeImgH = Math.max(1, imageHeight);
  const marginPt = MARGIN_PT_MAP[options.margin];

  let pageWidth: number;
  let pageHeight: number;

  if (options.pageSize === 'fit') {
    const baseW = Math.min(MAX_FIT_PAGE_PT, Math.max(MIN_FIT_PAGE_PT, safeImgW * PX_TO_PT));
    const baseH = Math.min(MAX_FIT_PAGE_PT, Math.max(MIN_FIT_PAGE_PT, safeImgH * PX_TO_PT));
    pageWidth = baseW + marginPt * 2;
    pageHeight = baseH + marginPt * 2;

    if (options.orientation === 'portrait' && pageWidth > pageHeight) {
      const swapped = pageWidth;
      pageWidth = pageHeight;
      pageHeight = swapped;
    } else if (options.orientation === 'landscape' && pageHeight > pageWidth) {
      const swapped = pageWidth;
      pageWidth = pageHeight;
      pageHeight = swapped;
    }
  } else {
    const preset = PAGE_SIZES_PT[options.pageSize];
    const isLandscape =
      options.orientation === 'landscape' ||
      (options.orientation === 'auto' && safeImgW > safeImgH);

    pageWidth = isLandscape ? preset.height : preset.width;
    pageHeight = isLandscape ? preset.width : preset.height;
  }

  const effectiveMargin = Math.min(marginPt, Math.min(pageWidth, pageHeight) * 0.4);
  const availW = Math.max(1, pageWidth - effectiveMargin * 2);
  const availH = Math.max(1, pageHeight - effectiveMargin * 2);

  const fitScale = Math.min(availW / safeImgW, availH / safeImgH);
  const drawWidth = safeImgW * fitScale;
  const drawHeight = safeImgH * fitScale;
  const drawX = (pageWidth - drawWidth) / 2;
  const drawY = (pageHeight - drawHeight) / 2;

  return {
    pageWidth,
    pageHeight,
    drawX,
    drawY,
    drawWidth,
    drawHeight,
  };
}

export function buildSuggestedImagePdfFileName(sources: Pick<ImageToPdfSource, 'name'>[]): string {
  if (sources.length === 0) {
    return 'gambar-ke-pdf.pdf';
  }
  const baseName = sanitizeBaseName(stripExtension(sources[0].name));
  if (sources.length === 1) {
    return normalizePdfFileName(`${baseName}.pdf`);
  }
  return normalizePdfFileName(`${baseName}-dan-${sources.length - 1}-gambar.pdf`);
}

/**
 * Converts one or more PNG/JPEG/WebP images into a single offline PDF document via pdf-lib.
 */
export async function convertImagesToPdf(
  sources: ImageToPdfSource[],
  options: ImageToPdfOptions,
  onProgress?: (completed: number, total: number, currentName: string) => void,
): Promise<ImageToPdfResult> {
  if (sources.length === 0) {
    throw new Error('Pilih minimal 1 file gambar untuk dikonversi ke PDF.');
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setProducer('Leaf PDF');
  pdfDoc.setCreator('Leaf PDF');
  pdfDoc.setCreationDate(new Date());

  for (let i = 0; i < sources.length; i += 1) {
    const source = sources[i];
    onProgress?.(i, sources.length, source.name);

    let embeddedImage: PDFImage;
    try {
      if (source.format === 'png') {
        embeddedImage = await pdfDoc.embedPng(source.data);
      } else if (source.format === 'jpeg') {
        embeddedImage = await pdfDoc.embedJpg(source.data);
      } else {
        const pngBytes = await transcodeImageToPng(source.data, source.format);
        embeddedImage = await pdfDoc.embedPng(pngBytes);
      }
    } catch (error) {
      // Fallback: if native PNG/JPEG embedding fails due to non-standard encoding, normalize via canvas
      try {
        const pngBytes = await transcodeImageToPng(source.data, source.format);
        embeddedImage = await pdfDoc.embedPng(pngBytes);
      } catch {
        throw new Error(
          `Gambar "${source.name}" tidak dapat diproses ke PDF. Pastikan file gambar tidak rusak.`,
          { cause: error },
        );
      }
    }

    const layout = computeImagePdfPageLayout(embeddedImage.width, embeddedImage.height, options);
    const page = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);
    page.drawImage(embeddedImage, {
      x: layout.drawX,
      y: layout.drawY,
      width: layout.drawWidth,
      height: layout.drawHeight,
    });
  }

  onProgress?.(sources.length, sources.length, sources[sources.length - 1].name);
  const data = await pdfDoc.save();

  return {
    data,
    pageCount: pdfDoc.getPageCount(),
    imageCount: sources.length,
    suggestedFileName: buildSuggestedImagePdfFileName(sources),
  };
}

export function buildPdfPageImageFileName(
  sourcePdfName: string,
  pageNumber: number,
  totalPages: number,
  format: PdfImageOutputFormat,
): string {
  const baseName = sanitizeBaseName(stripExtension(sourcePdfName));
  const padWidth = Math.max(2, String(totalPages).length);
  const paddedPage = String(pageNumber).padStart(padWidth, '0');
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  return `${baseName}-hal-${paddedPage}.${ext}`;
}

export function buildPdfImagesZipFileName(
  sourcePdfName: string,
  format: PdfImageOutputFormat,
): string {
  const baseName = sanitizeBaseName(stripExtension(sourcePdfName));
  const suffix = format === 'jpeg' ? 'jpg' : 'png';
  return `${baseName}-gambar-${suffix}.zip`;
}

/**
 * Renders a single PDF page to a PNG or JPEG byte array via pdfjs-dist canvas.
 */
export async function renderPdfPageToImage(
  pdfDoc: PDFDocumentProxy,
  sourcePdfName: string,
  pageNumber: number,
  options: PdfToImageOptions,
): Promise<RenderedPdfPageImage> {
  const page = await pdfDoc.getPage(pageNumber);
  const canvas = document.createElement('canvas');

  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const requestedScale = Math.max(0.5, Math.min(4, options.scale));
    const maxEdge = Math.max(baseViewport.width, baseViewport.height, 1);
    const safeScale =
      maxEdge * requestedScale > MAX_CANVAS_EDGE_PX
        ? MAX_CANVAS_EDGE_PX / maxEdge
        : requestedScale;

    const viewport = page.getViewport({ scale: safeScale });
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Konteks kanvas 2D tidak tersedia untuk merender halaman PDF.');
    }

    // Paint white background so transparent PDFs render cleanly in both JPEG and PNG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({
      canvas,
      viewport,
    });
    await renderTask.promise;

    const mimeType = options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const quality = options.format === 'jpeg' ? Math.min(1, Math.max(0.1, options.quality)) : undefined;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) {
            resolve(result);
          } else {
            reject(new Error(`Gagal mengekspor halaman ${pageNumber} ke ${options.format.toUpperCase()}.`));
          }
        },
        mimeType,
        quality,
      );
    });

    const data = new Uint8Array(await blob.arrayBuffer());
    const fileName = buildPdfPageImageFileName(
      sourcePdfName,
      pageNumber,
      pdfDoc.numPages,
      options.format,
    );

    return {
      pageNumber,
      fileName,
      mimeType,
      data,
      width: canvas.width,
      height: canvas.height,
      byteLength: data.byteLength,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }
}

/**
 * Renders multiple selected PDF pages sequentially into PNG or JPEG images.
 */
export async function convertPdfPagesToImages(
  pdfDoc: PDFDocumentProxy,
  sourcePdfName: string,
  pageNumbers: number[],
  options: PdfToImageOptions,
  onProgress?: (progress: PdfToImageProgress) => void,
): Promise<RenderedPdfPageImage[]> {
  if (pageNumbers.length === 0) {
    throw new Error('Pilih minimal 1 halaman PDF untuk dikonversi ke gambar.');
  }

  const results: RenderedPdfPageImage[] = [];
  for (let i = 0; i < pageNumbers.length; i += 1) {
    const pageNumber = pageNumbers[i];
    onProgress?.({
      completed: i,
      total: pageNumbers.length,
      currentPage: pageNumber,
    });

    const rendered = await renderPdfPageToImage(pdfDoc, sourcePdfName, pageNumber, options);
    results.push(rendered);
  }

  onProgress?.({
    completed: pageNumbers.length,
    total: pageNumbers.length,
    currentPage: pageNumbers[pageNumbers.length - 1],
  });

  return results;
}

/**
 * Packages multiple rendered PDF page images into a single uncompressed ZIP archive.
 */
export function packageImagesAsZip(images: RenderedPdfPageImage[]): Uint8Array {
  return createStoreZip(
    images.map((image) => ({
      name: image.fileName,
      data: image.data,
    })),
  );
}

export interface PdfToTextResult {
  text: string;
  data: Uint8Array;
  pageCount: number;
  wordCount: number;
  suggestedFileName: string;
}

/**
 * Extracts readable plain text from selected PDF pages offline via pdfjs-dist.
 */
export async function extractPdfTextDocument(
  pdfDoc: PDFDocumentProxy,
  sourcePdfName: string,
  pageNumbers: number[],
  onProgress?: (progress: PdfToImageProgress) => void,
  signal?: AbortSignal,
): Promise<PdfToTextResult> {
  if (pageNumbers.length === 0) {
    throw new Error('Pilih minimal 1 halaman PDF untuk dikonversi ke teks.');
  }

  const sections: string[] = [];

  for (let i = 0; i < pageNumbers.length; i += 1) {
    if (signal?.aborted) {
      throw new DOMException('Konversi dibatalkan.', 'AbortError');
    }

    const pageNumber = pageNumbers[i];
    onProgress?.({
      completed: i,
      total: pageNumbers.length,
      currentPage: pageNumber,
    });

    const page = await pdfDoc.getPage(pageNumber);
    try {
      const content = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';

      for (const rawItem of content.items) {
        if (!('str' in rawItem)) continue;
        const textChunk = rawItem.str;
        const hasEol = 'hasEOL' in rawItem && Boolean(rawItem.hasEOL);
        if (textChunk) {
          currentLine += currentLine && !currentLine.endsWith(' ') ? ` ${textChunk}` : textChunk;
        }
        if (hasEol) {
          if (currentLine.trim()) {
            lines.push(currentLine.trim());
          }
          currentLine = '';
        }
      }
      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }

      const pageText = lines.join('\n').trim();
      sections.push(
        pageNumbers.length > 1
          ? `--- Halaman ${pageNumber} ---\n${pageText}`
          : pageText,
      );
    } finally {
      page.cleanup();
    }
  }

  onProgress?.({
    completed: pageNumbers.length,
    total: pageNumbers.length,
    currentPage: pageNumbers[pageNumbers.length - 1],
  });

  const text = sections.join('\n\n').trim();
  const data = new TextEncoder().encode(text);
  const wordCount = text ? text.split(/\s+/).length : 0;
  const baseName = sanitizeBaseName(stripExtension(sourcePdfName));

  return {
    text,
    data,
    pageCount: pageNumbers.length,
    wordCount,
    suggestedFileName: `${baseName}.txt`,
  };
}
