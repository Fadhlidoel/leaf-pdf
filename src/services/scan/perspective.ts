import { getImageMimeType, type SupportedImageFormat } from '../pdf';
import { createScanPreviewUrl } from './imageQuality.ts';
import type {
  NormalizedCornerPoint,
  ScanQuadPoints,
  ScanRotation,
} from './types.ts';

export type QuadCornerKey = keyof ScanQuadPoints;

export interface PixelPoint {
  x: number;
  y: number;
}

export interface PerspectiveWarpResult {
  data: Uint8Array;
  format: 'jpeg';
  width: number;
  height: number;
  size: number;
  previewUrl: string;
}

const MAX_WARP_EDGE_PX = 2400;
const MIN_WARP_EDGE_PX = 64;
const MIN_QUAD_AREA_RATIO = 0.01;
const DETECT_MAX_EDGE_PX = 320;

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

export function clampNormalizedPoint(point: NormalizedCornerPoint): NormalizedCornerPoint {
  return {
    x: Math.min(1, Math.max(0, point.x)),
    y: Math.min(1, Math.max(0, point.y)),
  };
}

export function createInsetScanQuad(margin = 0.06): ScanQuadPoints {
  const m = Math.min(0.3, Math.max(0, margin));
  return {
    topLeft: { x: m, y: m },
    topRight: { x: 1 - m, y: m },
    bottomRight: { x: 1 - m, y: 1 - m },
    bottomLeft: { x: m, y: 1 - m },
  };
}

export function isFullFrameQuad(quad: ScanQuadPoints, epsilon = 0.002): boolean {
  return (
    Math.abs(quad.topLeft.x) <= epsilon &&
    Math.abs(quad.topLeft.y) <= epsilon &&
    Math.abs(quad.topRight.x - 1) <= epsilon &&
    Math.abs(quad.topRight.y) <= epsilon &&
    Math.abs(quad.bottomRight.x - 1) <= epsilon &&
    Math.abs(quad.bottomRight.y - 1) <= epsilon &&
    Math.abs(quad.bottomLeft.x) <= epsilon &&
    Math.abs(quad.bottomLeft.y - 1) <= epsilon
  );
}

/**
 * Validates that the 4 corners form a clockwise, strictly convex quadrilateral
 * with sufficient area (prevents self-intersecting bowties that break homography).
 */
export function isQuadConvexAndValid(quad: ScanQuadPoints): boolean {
  const pts = [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft];

  for (let i = 0; i < 4; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross <= 1e-6) {
      return false;
    }
  }

  // Shoelace area in normalized [0..1]^2 space
  let area2 = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    area2 += a.x * b.y - b.x * a.y;
  }
  const area = Math.abs(area2) * 0.5;
  return area >= MIN_QUAD_AREA_RATIO;
}

/**
 * Computes proportional output pixel dimensions from the 4 pixel corners.
 */
export function computeWarpedOutputDimensions(
  corners: [PixelPoint, PixelPoint, PixelPoint, PixelPoint],
  maxEdgePx = MAX_WARP_EDGE_PX,
): { width: number; height: number } {
  const [tl, tr, br, bl] = corners;
  const topWidth = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottomWidth = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftHeight = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightHeight = Math.hypot(br.x - tr.x, br.y - tr.y);

  let width = Math.max(MIN_WARP_EDGE_PX, Math.round(Math.max(topWidth, bottomWidth)));
  let height = Math.max(MIN_WARP_EDGE_PX, Math.round(Math.max(leftHeight, rightHeight)));

  const maxSide = Math.max(width, height);
  if (maxSide > maxEdgePx) {
    const scale = maxEdgePx / maxSide;
    width = Math.max(MIN_WARP_EDGE_PX, Math.round(width * scale));
    height = Math.max(MIN_WARP_EDGE_PX, Math.round(height * scale));
  }

  return { width, height };
}

/**
 * Solves an 8x8 linear system A * x = b using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row += 1) {
      const val = Math.abs(M[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }

    if (maxAbs < 1e-12) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j += 1) {
      M[col][j] /= pivot;
    }

    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = M[row][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let j = col; j <= n; j += 1) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes the 3x3 projective homography matrix H (9 elements, h8 = 1)
 * that maps destination rectangle (0..dstW-1, 0..dstH-1) -> source pixel corners [tl, tr, br, bl].
 */
export function computeInverseHomography(
  dstWidth: number,
  dstHeight: number,
  srcCorners: [PixelPoint, PixelPoint, PixelPoint, PixelPoint],
): Float64Array | null {
  const w = Math.max(1, dstWidth - 1);
  const h = Math.max(1, dstHeight - 1);
  const dstCorners: [PixelPoint, PixelPoint, PixelPoint, PixelPoint] = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i += 1) {
    const u = dstCorners[i].x;
    const v = dstCorners[i].y;
    const x = srcCorners[i].x;
    const y = srcCorners[i].y;

    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }

  const sol = solveLinearSystem8(A, b);
  if (!sol) return null;

  return new Float64Array([sol[0], sol[1], sol[2], sol[3], sol[4], sol[5], sol[6], sol[7], 1]);
}

/**
 * Decodes an image and renders it onto a canvas with the specified 90-degree rotation applied.
 */
async function renderOrientedSourceCanvas(
  data: Uint8Array,
  format: SupportedImageFormat,
  rotation: ScanRotation,
  maxEdgePx?: number,
): Promise<HTMLCanvasElement> {
  const blob = new Blob([toArrayBuffer(data)], { type: getImageMimeType(format) });
  const canvas = document.createElement('canvas');

  const drawOriented = (source: CanvasImageSource, natW: number, natH: number) => {
    const isQuarter = rotation === 90 || rotation === 270;
    const orientedW = isQuarter ? natH : natW;
    const orientedH = isQuarter ? natW : natH;
    const scale =
      maxEdgePx && Math.max(orientedW, orientedH) > maxEdgePx
        ? maxEdgePx / Math.max(orientedW, orientedH)
        : 1;

    const outW = Math.max(1, Math.round(orientedW * scale));
    const outH = Math.max(1, Math.round(orientedH * scale));
    const drawW = Math.max(1, Math.round(natW * scale));
    const drawH = Math.max(1, Math.round(natH * scale));

    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Konteks kanvas 2D tidak tersedia untuk transformasi perspektif.');
    }

    ctx.save();
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
  };

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      drawOriented(bitmap, bitmap.width, bitmap.height);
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
        drawOriented(img, img.naturalWidth, img.naturalHeight);
        resolve();
      };
      img.onerror = () => reject(new Error('Gagal memuat gambar sumber untuk koreksi perspektif.'));
      img.src = url;
    });
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Estimates a document quadrilateral by scanning strong edge pixels on a downscaled copy.
 * Falls back gracefully to a neat 6% inset quad when background contrast is subtle.
 */
export async function detectDocumentQuad(
  data: Uint8Array,
  format: SupportedImageFormat,
  rotation: ScanRotation,
): Promise<ScanQuadPoints> {
  const canvas = await renderOrientedSourceCanvas(data, format, rotation, DETECT_MAX_EDGE_PX);
  try {
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || w < 16 || h < 16) {
      return createInsetScanQuad(0.06);
    }

    const rgba = ctx.getImageData(0, 0, w, h).data;
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i += 1) {
      const o = i * 4;
      lum[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    }

    // Compute gradient magnitude and keep top strong edge pixels
    const grad = new Float32Array(w * h);
    let maxGrad = 0;
    for (let y = 1; y < h - 1; y += 1) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 1) {
        const idx = row + x;
        const gx = lum[idx + 1] - lum[idx - 1];
        const gy = lum[idx + w] - lum[idx - w];
        const mag = Math.hypot(gx, gy);
        grad[idx] = mag;
        if (mag > maxGrad) maxGrad = mag;
      }
    }

    if (maxGrad < 18) {
      return createInsetScanQuad(0.06);
    }

    const threshold = maxGrad * 0.28;
    // Track extreme diagonal projections: TL (min x+y), TR (max x-y), BR (max x+y), BL (min x-y)
    let tl: PixelPoint | null = null;
    let tr: PixelPoint | null = null;
    let br: PixelPoint | null = null;
    let bl: PixelPoint | null = null;
    let minSum = Infinity;
    let maxSum = -Infinity;
    let maxDiff = -Infinity;
    let minDiff = Infinity;

    const borderPad = Math.max(2, Math.round(Math.min(w, h) * 0.015));
    for (let y = borderPad; y < h - borderPad; y += 1) {
      const row = y * w;
      for (let x = borderPad; x < w - borderPad; x += 1) {
        if (grad[row + x] < threshold) continue;
        const sum = x + y;
        const diff = x - y;
        if (sum < minSum) {
          minSum = sum;
          tl = { x, y };
        }
        if (sum > maxSum) {
          maxSum = sum;
          br = { x, y };
        }
        if (diff > maxDiff) {
          maxDiff = diff;
          tr = { x, y };
        }
        if (diff < minDiff) {
          minDiff = diff;
          bl = { x, y };
        }
      }
    }

    if (!tl || !tr || !br || !bl) {
      return createInsetScanQuad(0.06);
    }

    const candidate: ScanQuadPoints = {
      topLeft: clampNormalizedPoint({ x: tl.x / (w - 1), y: tl.y / (h - 1) }),
      topRight: clampNormalizedPoint({ x: tr.x / (w - 1), y: tr.y / (h - 1) }),
      bottomRight: clampNormalizedPoint({ x: br.x / (w - 1), y: br.y / (h - 1) }),
      bottomLeft: clampNormalizedPoint({ x: bl.x / (w - 1), y: bl.y / (h - 1) }),
    };

    if (!isQuadConvexAndValid(candidate)) {
      return createInsetScanQuad(0.06);
    }

    return candidate;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Applies exact 4-point projective perspective correction (homography + bilinear sampling)
 * to rectify a tilted document photo into a proportional straight rectangle.
 */
export async function warpScanImagePerspective(
  data: Uint8Array,
  format: SupportedImageFormat,
  rotation: ScanRotation,
  quad: ScanQuadPoints,
  jpegQuality = 0.92,
): Promise<PerspectiveWarpResult> {
  if (!isQuadConvexAndValid(quad)) {
    throw new Error(
      'Posisi 4 sudut dokumen tidak valid atau saling bersilangan. Pastikan membentuk segi empat cembung.',
    );
  }

  const srcCanvas = await renderOrientedSourceCanvas(data, format, rotation);
  const dstCanvas = document.createElement('canvas');

  try {
    const srcW = srcCanvas.width;
    const srcH = srcCanvas.height;
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (!srcCtx) {
      throw new Error('Konteks kanvas 2D tidak tersedia untuk membaca piksel sumber.');
    }

    const srcCorners: [PixelPoint, PixelPoint, PixelPoint, PixelPoint] = [
      { x: quad.topLeft.x * (srcW - 1), y: quad.topLeft.y * (srcH - 1) },
      { x: quad.topRight.x * (srcW - 1), y: quad.topRight.y * (srcH - 1) },
      { x: quad.bottomRight.x * (srcW - 1), y: quad.bottomRight.y * (srcH - 1) },
      { x: quad.bottomLeft.x * (srcW - 1), y: quad.bottomLeft.y * (srcH - 1) },
    ];

    const { width: dstW, height: dstH } = computeWarpedOutputDimensions(srcCorners);
    const H = computeInverseHomography(dstW, dstH, srcCorners);
    if (!H) {
      throw new Error('Gagal menghitung matriks perspektif. Coba geser sedikit titik sudut.');
    }

    const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;
    dstCanvas.width = dstW;
    dstCanvas.height = dstH;
    const dstCtx = dstCanvas.getContext('2d');
    if (!dstCtx) {
      throw new Error('Konteks kanvas 2D tidak tersedia untuk menulis hasil koreksi perspektif.');
    }

    const dstImageData = dstCtx.createImageData(dstW, dstH);
    const dstData = dstImageData.data;

    const h0 = H[0];
    const h1 = H[1];
    const h2 = H[2];
    const h3 = H[3];
    const h4 = H[4];
    const h5 = H[5];
    const h6 = H[6];
    const h7 = H[7];
    const maxSrcX = srcW - 1;
    const maxSrcY = srcH - 1;

    // Exact inverse projective mapping with bilinear interpolation
    for (let v = 0; v < dstH; v += 1) {
      const rowOffset = v * dstW * 4;
      const baseX = h1 * v + h2;
      const baseY = h4 * v + h5;
      const baseD = h7 * v + 1;

      for (let u = 0; u < dstW; u += 1) {
        const denom = h6 * u + baseD;
        const sx = (h0 * u + baseX) / denom;
        const sy = (h3 * u + baseY) / denom;

        const outIdx = rowOffset + u * 4;

        if (sx < 0 || sy < 0 || sx > maxSrcX || sy > maxSrcY) {
          dstData[outIdx] = 255;
          dstData[outIdx + 1] = 255;
          dstData[outIdx + 2] = 255;
          dstData[outIdx + 3] = 255;
          continue;
        }

        const x0 = sx | 0;
        const y0 = sy | 0;
        const x1 = x0 < maxSrcX ? x0 + 1 : maxSrcX;
        const y1 = y0 < maxSrcY ? y0 + 1 : maxSrcY;
        const fx = sx - x0;
        const fy = sy - y0;
        const ifx = 1 - fx;
        const ify = 1 - fy;

        const w00 = ifx * ify;
        const w10 = fx * ify;
        const w01 = ifx * fy;
        const w11 = fx * fy;

        const i00 = (y0 * srcW + x0) * 4;
        const i10 = (y0 * srcW + x1) * 4;
        const i01 = (y1 * srcW + x0) * 4;
        const i11 = (y1 * srcW + x1) * 4;

        dstData[outIdx] =
          srcData[i00] * w00 +
          srcData[i10] * w10 +
          srcData[i01] * w01 +
          srcData[i11] * w11 +
          0.5;
        dstData[outIdx + 1] =
          srcData[i00 + 1] * w00 +
          srcData[i10 + 1] * w10 +
          srcData[i01 + 1] * w01 +
          srcData[i11 + 1] * w11 +
          0.5;
        dstData[outIdx + 2] =
          srcData[i00 + 2] * w00 +
          srcData[i10 + 2] * w10 +
          srcData[i01 + 2] * w01 +
          srcData[i11 + 2] * w11 +
          0.5;
        dstData[outIdx + 3] = 255;
      }
    }

    dstCtx.putImageData(dstImageData, 0, 0);

    const blob = await new Promise<Blob>((resolve, reject) => {
      dstCanvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Gagal menyimpan hasil koreksi perspektif ke JPEG.'));
        },
        'image/jpeg',
        Math.min(1, Math.max(0.75, jpegQuality)),
      );
    });

    const outBytes = new Uint8Array(await blob.arrayBuffer());
    const previewUrl = createScanPreviewUrl(outBytes, 'jpeg');

    return {
      data: outBytes,
      format: 'jpeg',
      width: dstW,
      height: dstH,
      size: outBytes.byteLength,
      previewUrl,
    };
  } finally {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    dstCanvas.width = 0;
    dstCanvas.height = 0;
  }
}
