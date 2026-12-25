import { getImageMimeType, type SupportedImageFormat } from '../pdf';
import type {
  ScanImageQualityReport,
  ScanQualityWarning,
  ScanRotation,
} from './types.ts';

const ANALYSIS_MAX_EDGE_PX = 360;
const MIN_RECOMMENDED_SHORT_EDGE_PX = 600;
const MIN_RECOMMENDED_LONG_EDGE_PX = 900;
const DARK_BRIGHTNESS_THRESHOLD = 55;
const OVEREXPOSED_BRIGHTNESS_THRESHOLD = 238;
const LOW_CONTRAST_STDDEV_THRESHOLD = 22;
const BLUR_SHARPNESS_THRESHOLD = 8.5;
const MAX_CAPTURE_EDGE_PX = 4096;

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

export function normalizeScanRotation(degrees: number): ScanRotation {
  const normalized = ((Math.round(degrees / 90) * 90) % 360 + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized;
  }
  return 0;
}

export function rotateScanAngle(current: ScanRotation, delta: 90 | -90): ScanRotation {
  return normalizeScanRotation(current + delta);
}

export function reorderScanPages<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return items;
  }
  const next = items.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function createScanPreviewUrl(data: Uint8Array, format: SupportedImageFormat): string {
  return URL.createObjectURL(new Blob([toArrayBuffer(data)], { type: getImageMimeType(format) }));
}

export function buildCameraCaptureFileName(sequenceNumber: number): string {
  const padded = String(Math.max(1, sequenceNumber)).padStart(2, '0');
  return `scan-kamera-${padded}.jpg`;
}

/**
 * Evaluates resolution, brightness, contrast, and edge sharpness from luminance pixels
 * so users immediately know if a photo is crisp enough for perspective crop and OCR.
 */
export function evaluateScanMetrics(
  naturalWidth: number,
  naturalHeight: number,
  sampleWidth: number,
  sampleHeight: number,
  rgba: Uint8ClampedArray,
): ScanImageQualityReport {
  const pixelCount = sampleWidth * sampleHeight;
  const luminance = new Float32Array(pixelCount);

  let sum = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4;
    const y = 0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2];
    luminance[i] = y;
    sum += y;
  }

  const meanBrightness = pixelCount > 0 ? sum / pixelCount : 0;

  let varianceSum = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const diff = luminance[i] - meanBrightness;
    varianceSum += diff * diff;
  }
  const contrastStdDev = pixelCount > 0 ? Math.sqrt(varianceSum / pixelCount) : 0;

  // Mean absolute 4-neighbor Laplacian response as a fast, scale-stable sharpness indicator
  let edgeEnergySum = 0;
  let edgeSamples = 0;
  for (let y = 1; y < sampleHeight - 1; y += 1) {
    const row = y * sampleWidth;
    for (let x = 1; x < sampleWidth - 1; x += 1) {
      const idx = row + x;
      const laplacian =
        4 * luminance[idx] -
        luminance[idx - 1] -
        luminance[idx + 1] -
        luminance[idx - sampleWidth] -
        luminance[idx + sampleWidth];
      edgeEnergySum += Math.abs(laplacian);
      edgeSamples += 1;
    }
  }
  const sharpnessScore = edgeSamples > 0 ? edgeEnergySum / edgeSamples : 0;

  const warnings: ScanQualityWarning[] = [];
  const shortEdge = Math.min(naturalWidth, naturalHeight);
  const longEdge = Math.max(naturalWidth, naturalHeight);

  if (shortEdge < MIN_RECOMMENDED_SHORT_EDGE_PX || longEdge < MIN_RECOMMENDED_LONG_EDGE_PX) {
    warnings.push({
      code: 'low-resolution',
      label: 'Resolusi rendah',
      detail: `Ukuran ${naturalWidth}×${naturalHeight} px. Disarankan minimal 900×600 px agar teks terbaca tajam saat OCR.`,
    });
  }

  if (meanBrightness < DARK_BRIGHTNESS_THRESHOLD) {
    warnings.push({
      code: 'too-dark',
      label: 'Cahaya terlalu gelap',
      detail: 'Foto terlihat kurang cahaya. Pencahayaan merata membantu deteksi tepi dan akurasi OCR.',
    });
  } else if (meanBrightness > OVEREXPOSED_BRIGHTNESS_THRESHOLD) {
    warnings.push({
      code: 'overexposed',
      label: 'Terlalu terang',
      detail: 'Foto terlalu terang (overexposed) sehingga huruf tipis berisiko memudar.',
    });
  }

  if (contrastStdDev < LOW_CONTRAST_STDDEV_THRESHOLD) {
    warnings.push({
      code: 'low-contrast',
      label: 'Kontras rendah',
      detail: 'Perbedaan teks dan latar kertas lemah. Preset filter kontras tinggi atau foto ulang disarankan.',
    });
  }

  if (sharpnessScore < BLUR_SHARPNESS_THRESHOLD && contrastStdDev >= 10) {
    warnings.push({
      code: 'possibly-blurry',
      label: 'Berpotensi buram',
      detail: 'Ketajaman tepi rendah. Pastikan fokus kamera terkunci dan tangan stabil saat memotret.',
    });
  }

  return {
    status: warnings.length === 0 ? 'ready' : 'caution',
    width: naturalWidth,
    height: naturalHeight,
    megapixels: Math.round(((naturalWidth * naturalHeight) / 1_000_000) * 100) / 100,
    meanBrightness: Math.round(meanBrightness),
    contrastStdDev: Math.round(contrastStdDev * 10) / 10,
    sharpnessScore: Math.round(sharpnessScore * 10) / 10,
    warnings,
  };
}

/**
 * Decodes an imported or captured image in the browser (honoring EXIF orientation)
 * and analyzes its readiness for document scanning and OCR.
 */
export async function analyzeScanImageQuality(
  data: Uint8Array,
  format: SupportedImageFormat,
): Promise<ScanImageQualityReport> {
  const blob = new Blob([toArrayBuffer(data)], { type: getImageMimeType(format) });
  const canvas = document.createElement('canvas');

  try {
    let naturalWidth = 0;
    let naturalHeight = 0;

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      try {
        naturalWidth = bitmap.width;
        naturalHeight = bitmap.height;
        const scale = Math.min(1, ANALYSIS_MAX_EDGE_PX / Math.max(naturalWidth, naturalHeight, 1));
        canvas.width = Math.max(4, Math.round(naturalWidth * scale));
        canvas.height = Math.max(4, Math.round(naturalHeight * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          throw new Error('Canvas 2D context tidak tersedia untuk analisis kualitas foto.');
        }
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return evaluateScanMetrics(
          naturalWidth,
          naturalHeight,
          canvas.width,
          canvas.height,
          imageData.data,
        );
      } finally {
        bitmap.close();
      }
    }

    const url = URL.createObjectURL(blob);
    try {
      return await new Promise<ScanImageQualityReport>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          naturalWidth = img.naturalWidth;
          naturalHeight = img.naturalHeight;
          const scale = Math.min(1, ANALYSIS_MAX_EDGE_PX / Math.max(naturalWidth, naturalHeight, 1));
          canvas.width = Math.max(4, Math.round(naturalWidth * scale));
          canvas.height = Math.max(4, Math.round(naturalHeight * scale));
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            reject(new Error('Canvas 2D context tidak tersedia untuk analisis kualitas foto.'));
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          resolve(
            evaluateScanMetrics(
              naturalWidth,
              naturalHeight,
              canvas.width,
              canvas.height,
              imageData.data,
            ),
          );
        };
        img.onerror = () => reject(new Error('Gagal membaca gambar untuk analisis scan.'));
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Captures the current frame from a live HTMLVideoElement at full sensor resolution
 * as a high-quality JPEG suitable for perspective correction and OCR.
 */
export async function captureVideoFrameAsJpeg(
  video: HTMLVideoElement,
  quality = 0.92,
): Promise<{ data: Uint8Array; width: number; height: number }> {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;

  if (sourceWidth <= 0 || sourceHeight <= 0) {
    throw new Error('Aliran kamera belum siap untuk mengambil foto.');
  }

  const maxEdge = Math.max(sourceWidth, sourceHeight);
  const scale = maxEdge > MAX_CAPTURE_EDGE_PX ? MAX_CAPTURE_EDGE_PX / maxEdge : 1;
  const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
  const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement('canvas');
  try {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context tidak tersedia untuk menangkap foto kamera.');
    }

    ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Gagal menyimpan bingkai kamera sebagai JPEG.'));
        },
        'image/jpeg',
        Math.min(1, Math.max(0.7, quality)),
      );
    });

    const data = new Uint8Array(await blob.arrayBuffer());
    return { data, width: targetWidth, height: targetHeight };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
