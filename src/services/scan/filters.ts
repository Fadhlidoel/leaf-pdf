import {
  convertImagesToPdf,
  getImageMimeType,
  normalizePdfFileName,
  type ImageToPdfMargin,
  type ImageToPdfOrientation,
  type ImageToPdfPageSize,
  type ImageToPdfSource,
  type SupportedImageFormat,
} from '../pdf';
import type {
  ScanFilterPresetId,
  ScanPageItem,
  ScanRotation,
} from './types.ts';

export interface ScanFilterPreviewResult {
  blobUrl: string;
  width: number;
  height: number;
}

export interface ScanExportPdfOptions {
  pageSize: ImageToPdfPageSize;
  orientation: ImageToPdfOrientation;
  margin: ImageToPdfMargin;
}

export interface ScanExportProgress {
  completedPages: number;
  totalPages: number;
  currentPage: number;
  percent: number;
  label: string;
}

export interface ScanExportPdfResult {
  data: Uint8Array;
  pageCount: number;
  byteLength: number;
  suggestedFileName: string;
}

const PREVIEW_MAX_EDGE_PX = 1280;
const EXPORT_MAX_EDGE_PX = 2200;

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return (v + 0.5) | 0;
}

/**
 * Builds a 2D Summed-Area Table (Integral Image) over a float luminance buffer in O(W*H).
 */
function buildIntegralImage(lum: Float32Array, width: number, height: number): Float64Array {
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    const srcRow = y * width;
    const prevIntRow = y * stride;
    const currIntRow = (y + 1) * stride;
    for (let x = 0; x < width; x += 1) {
      rowSum += lum[srcRow + x];
      integral[currIntRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
    }
  }

  return integral;
}

function sampleLocalMean(
  integral: Float64Array,
  width: number,
  height: number,
  x: number,
  y: number,
  radius: number,
): number {
  const stride = width + 1;
  const x0 = x - radius < 0 ? 0 : x - radius;
  const y0 = y - radius < 0 ? 0 : y - radius;
  const x1 = x + radius + 1 > width ? width : x + radius + 1;
  const y1 = y + radius + 1 > height ? height : y + radius + 1;

  const area = (x1 - x0) * (y1 - y0);
  const sum =
    integral[y1 * stride + x1] -
    integral[y0 * stride + x1] -
    integral[y1 * stride + x0] +
    integral[y0 * stride + x0];
  return sum / area;
}

/**
 * Computes low and high luminance percentiles (e.g. 2% and 98%) for gentle auto-levels.
 */
function computeLuminancePercentiles(
  lum: Float32Array,
  lowRatio: number,
  highRatio: number,
): { low: number; high: number } {
  const hist = new Uint32Array(256);
  const n = lum.length;
  for (let i = 0; i < n; i += 1) {
    hist[clampByte(lum[i])] += 1;
  }

  const lowTarget = Math.floor(n * lowRatio);
  const highTarget = Math.floor(n * highRatio);

  let acc = 0;
  let low = 0;
  let high = 255;

  for (let i = 0; i < 256; i += 1) {
    acc += hist[i];
    if (acc >= lowTarget) {
      low = i;
      break;
    }
  }

  acc = 0;
  for (let i = 0; i < 256; i += 1) {
    acc += hist[i];
    if (acc >= highTarget) {
      high = i;
      break;
    }
  }

  if (high - low < 16) {
    return { low: 0, high: 255 };
  }
  return { low, high };
}

/**
 * Applies a document filter preset directly to an RGBA pixel buffer in-place.
 */
export function applyDocumentFilterToRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  presetId: ScanFilterPresetId,
): void {
  if (presetId === 'original') return;

  const pixelCount = width * height;
  const lum = new Float32Array(pixelCount);

  if (presetId === 'thermal-receipt') {
    // Thermal ink often fades to faint gray/blue-purple on warm yellowish paper;
    // slightly higher red/green weighting improves ink-vs-paper separation.
    for (let i = 0; i < pixelCount; i += 1) {
      const o = i * 4;
      lum[i] = 0.34 * rgba[o] + 0.52 * rgba[o + 1] + 0.14 * rgba[o + 2];
    }
  } else {
    for (let i = 0; i < pixelCount; i += 1) {
      const o = i * 4;
      lum[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    }
  }

  if (presetId === 'grayscale') {
    const { low, high } = computeLuminancePercentiles(lum, 0.015, 0.985);
    const scale = 255 / (high - low);

    for (let i = 0; i < pixelCount; i += 1) {
      const stretched = clampByte((lum[i] - low) * scale);
      const o = i * 4;
      rgba[o] = stretched;
      rgba[o + 1] = stretched;
      rgba[o + 2] = stretched;
      rgba[o + 3] = 255;
    }
    return;
  }

  if (presetId === 'bw-high-contrast') {
    // Adaptive local thresholding via Integral Image removes uneven page shadows
    const radius = Math.max(10, Math.min(36, Math.round(Math.min(width, height) * 0.025)));
    const integral = buildIntegralImage(lum, width, height);
    const offset = 13;
    const softBand = 6;

    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const localMean = sampleLocalMean(integral, width, height, x, y, radius);
        const threshold = localMean - offset;
        const diff = lum[idx] - threshold;

        let val: number;
        if (diff <= -softBand) {
          val = 0;
        } else if (diff >= softBand) {
          val = 255;
        } else {
          // Smooth anti-aliased edge transition to keep text strokes crisp for OCR
          val = clampByte(((diff + softBand) / (2 * softBand)) * 255);
        }

        const o = idx * 4;
        rgba[o] = val;
        rgba[o + 1] = val;
        rgba[o + 2] = val;
        rgba[o + 3] = 255;
      }
    }
    return;
  }

  if (presetId === 'thermal-receipt') {
    // Tighter local background removal to cancel receipt folds, creases, and warm tint
    const radius = Math.max(8, Math.min(28, Math.round(Math.min(width, height) * 0.018)));
    const integral = buildIntegralImage(lum, width, height);

    // Step 1: Normalize against local paper background and aggressively boost faint ink strokes
    const normalized = new Float32Array(pixelCount);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const localBg = Math.max(24, sampleLocalMean(integral, width, height, x, y, radius));
        // Ratio < 1 means pixel is darker than surrounding paper
        const ratio = lum[idx] / localBg;
        // Sensitive ink cutoff (0.955 catches faded thermal digits; <=0.84 becomes solid black)
        let out: number;
        if (ratio >= 0.96) {
          out = 255;
        } else if (ratio <= 0.84) {
          out = 0;
        } else {
          // Steep gamma curve to darken faded strokes cleanly
          const t = (ratio - 0.84) / (0.96 - 0.84);
          out = Math.pow(t, 1.45) * 255;
        }
        normalized[idx] = out;
      }
    }

    // Step 2: Light dark-preserving pass (3x3 cross blend toward darkest stroke neighbor)
    // to reconnect broken/thin thermal dot-matrix characters without bloating noise
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        let val = normalized[idx];

        if (val < 240 && val > 20 && x > 0 && x < width - 1 && y > 0 && y < height - 1) {
          const minNeighbor = Math.min(
            normalized[idx - 1],
            normalized[idx + 1],
            normalized[idx - width],
            normalized[idx + width],
          );
          // Only reinforce if an adjacent pixel is also ink (suppresses isolated speckles)
          if (minNeighbor < 180) {
            val = val * 0.72 + minNeighbor * 0.28;
          } else {
            // Suppress isolated faint speckles on paper background
            val = Math.min(255, val + 35);
          }
        }

        const byteVal = clampByte(val);
        const o = idx * 4;
        rgba[o] = byteVal;
        rgba[o + 1] = byteVal;
        rgba[o + 2] = byteVal;
        rgba[o + 3] = 255;
      }
    }
    return;
  }

  if (presetId === 'enhanced') {
    // Illumination normalization + gentle color-preserving white-paper lift + unsharp clarity
    const radius = Math.max(14, Math.min(48, Math.round(Math.min(width, height) * 0.035)));
    const integral = buildIntegralImage(lum, width, height);

    const enhancedRgb = new Float32Array(pixelCount * 3);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const localMean = Math.max(32, sampleLocalMean(integral, width, height, x, y, radius));
        // Target clean paper white (~248) while capping boost to avoid amplifying dark noise
        const gain = Math.min(1.65, 246 / localMean);
        const o = idx * 4;
        const e = idx * 3;

        // Apply slight S-curve contrast around midtones while preserving chroma (stamps/ink)
        let r = rgba[o] * gain;
        let g = rgba[o + 1] * gain;
        let b = rgba[o + 2] * gain;

        r = (r - 128) * 1.14 + 132;
        g = (g - 128) * 1.14 + 132;
        b = (b - 128) * 1.14 + 132;

        enhancedRgb[e] = r;
        enhancedRgb[e + 1] = g;
        enhancedRgb[e + 2] = b;
      }
    }

    // Subtle 3x3 unsharp mask to crisp up document text
    const sharpAmount = 0.28;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const e = idx * 3;
        const o = idx * 4;

        if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
          const left = (idx - 1) * 3;
          const right = (idx + 1) * 3;
          const up = (idx - width) * 3;
          const down = (idx + width) * 3;

          for (let c = 0; c < 3; c += 1) {
            const center = enhancedRgb[e + c];
            const blur =
              (enhancedRgb[left + c] +
                enhancedRgb[right + c] +
                enhancedRgb[up + c] +
                enhancedRgb[down + c]) *
              0.25;
            rgba[o + c] = clampByte(center + (center - blur) * sharpAmount);
          }
        } else {
          rgba[o] = clampByte(enhancedRgb[e]);
          rgba[o + 1] = clampByte(enhancedRgb[e + 1]);
          rgba[o + 2] = clampByte(enhancedRgb[e + 2]);
        }
        rgba[o + 3] = 255;
      }
    }
  }
}

/**
 * Renders a ScanPageItem (preferring its rectified crop if applied, otherwise oriented original)
 * onto an offscreen canvas with the requested filter preset applied.
 */
async function renderFilteredPageCanvas(
  page: ScanPageItem,
  presetId: ScanFilterPresetId,
  maxEdgePx: number,
): Promise<HTMLCanvasElement> {
  const useCropped = Boolean(page.isCropped && page.croppedData);
  const sourceData = useCropped ? page.croppedData! : page.data;
  const sourceFormat: SupportedImageFormat = useCropped ? 'jpeg' : page.format;
  const rotation: ScanRotation = useCropped ? 0 : page.rotation;

  const blob = new Blob([toArrayBuffer(sourceData)], { type: getImageMimeType(sourceFormat) });
  const canvas = document.createElement('canvas');

  const drawSource = (source: CanvasImageSource, natW: number, natH: number) => {
    const isQuarter = rotation === 90 || rotation === 270;
    const orientedW = isQuarter ? natH : natW;
    const orientedH = isQuarter ? natW : natH;
    const scale = Math.min(1, maxEdgePx / Math.max(orientedW, orientedH, 1));

    const outW = Math.max(1, Math.round(orientedW * scale));
    const outH = Math.max(1, Math.round(orientedH * scale));
    const drawW = Math.max(1, Math.round(natW * scale));
    const drawH = Math.max(1, Math.round(natH * scale));

    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Konteks kanvas 2D tidak tersedia untuk menerapkan filter dokumen.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.save();
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (presetId !== 'original') {
      const imageData = ctx.getImageData(0, 0, outW, outH);
      applyDocumentFilterToRgba(imageData.data, outW, outH, presetId);
      ctx.putImageData(imageData, 0, 0);
    }
  };

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      drawSource(bitmap, bitmap.width, bitmap.height);
      return canvas;
    } finally {
      bitmap.close();
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        drawSource(img, img.naturalWidth, img.naturalHeight);
        resolve();
      };
      img.onerror = () => reject(new Error('Gagal memuat gambar halaman untuk filter dokumen.'));
      img.src = url;
    });
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Renders a scan page (with its active perspective crop & document filter applied)
 * into an image Blob suitable for downstream OCR recognition.
 */
export async function renderScanPageAsBlob(
  page: ScanPageItem,
  maxEdgePx = EXPORT_MAX_EDGE_PX,
): Promise<Blob> {
  const presetId = page.filterPresetId;
  const canvas = await renderFilteredPageCanvas(page, presetId, maxEdgePx);
  try {
    const isBinaryLike = presetId === 'bw-high-contrast' || presetId === 'thermal-receipt';
    const mimeType = isBinaryLike ? 'image/png' : 'image/jpeg';
    const quality = isBinaryLike ? undefined : 0.92;

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Gagal menyiapkan gambar halaman untuk OCR.'));
        },
        mimeType,
        quality,
      );
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Generates an interactive preview ObjectURL for a single scan page under a chosen filter preset.
 */
export async function renderScanFilterPreview(
  page: ScanPageItem,
  presetId: ScanFilterPresetId,
): Promise<ScanFilterPreviewResult> {
  const canvas = await renderFilteredPageCanvas(page, presetId, PREVIEW_MAX_EDGE_PX);
  try {
    const isBinaryLike = presetId === 'bw-high-contrast' || presetId === 'thermal-receipt';
    const mimeType = isBinaryLike ? 'image/png' : 'image/jpeg';
    const quality = isBinaryLike ? undefined : 0.9;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Gagal membuat pratinjau filter dokumen.'));
        },
        mimeType,
        quality,
      );
    });

    return {
      blobUrl: URL.createObjectURL(blob),
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function buildSuggestedScanPdfFileName(pages: ScanPageItem[]): string {
  if (pages.length === 1) {
    const base = pages[0].name.replace(/\.[^.]+$/, '').trim() || 'dokumen-pindai';
    return normalizePdfFileName(`${base}-pindai.pdf`, 'hasil-pindai.pdf');
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return normalizePdfFileName(`pindai-dokumen-${y}${m}${d}.pdf`, 'hasil-pindai.pdf');
}

/**
 * Renders every scan page with its active perspective crop and document filter preset,
 * then packs all pages into a valid PDF using pdf-lib.
 */
export async function exportScanPagesToPdf(
  pages: ScanPageItem[],
  options: ScanExportPdfOptions,
  onProgress?: (progress: ScanExportProgress) => void,
): Promise<ScanExportPdfResult> {
  if (pages.length === 0) {
    throw new Error('Tambahkan minimal 1 halaman foto sebelum mengekspor ke PDF.');
  }

  const imageSources: ImageToPdfSource[] = [];
  const totalPages = pages.length;

  for (let i = 0; i < totalPages; i += 1) {
    const page = pages[i];
    const presetId = page.filterPresetId;

    onProgress?.({
      completedPages: i,
      totalPages,
      currentPage: i + 1,
      percent: Math.max(10, Math.round((i / totalPages) * 75) + 10),
      label: `Memproses filter halaman ${i + 1} dari ${totalPages}...`,
    });

    const canvas = await renderFilteredPageCanvas(page, presetId, EXPORT_MAX_EDGE_PX);
    try {
      // Use PNG for high-contrast B&W and Thermal Receipt so crisp text has zero JPEG ringing;
      // use high-quality JPEG for color/grayscale scans for compact file size.
      const isBinaryLike = presetId === 'bw-high-contrast' || presetId === 'thermal-receipt';
      const format: SupportedImageFormat = isBinaryLike ? 'png' : 'jpeg';
      const mimeType = isBinaryLike ? 'image/png' : 'image/jpeg';
      const quality = isBinaryLike ? undefined : 0.9;

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (result) resolve(result);
            else reject(new Error(`Gagal memproses halaman ${i + 1} untuk ekspor PDF.`));
          },
          mimeType,
          quality,
        );
      });

      const bytes = new Uint8Array(await blob.arrayBuffer());
      imageSources.push({
        name: page.name,
        data: bytes,
        format,
        width: canvas.width,
        height: canvas.height,
      });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  onProgress?.({
    completedPages: totalPages,
    totalPages,
    currentPage: totalPages,
    percent: 88,
    label: 'Menyusun dokumen PDF hasil pindai...',
  });

  const pdfResult = await convertImagesToPdf(imageSources, {
    pageSize: options.pageSize,
    orientation: options.orientation,
    margin: options.margin,
  });

  onProgress?.({
    completedPages: totalPages,
    totalPages,
    currentPage: totalPages,
    percent: 100,
    label: 'Dokumen PDF hasil pindai siap disimpan.',
  });

  return {
    data: pdfResult.data,
    pageCount: pdfResult.pageCount,
    byteLength: pdfResult.data.byteLength,
    suggestedFileName: buildSuggestedScanPdfFileName(pages),
  };
}
