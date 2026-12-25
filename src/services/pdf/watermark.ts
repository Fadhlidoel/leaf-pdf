import {
  PDFDocument,
  StandardFonts,
  degrees,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import {
  hexToPdfRgb,
  mapVisualPointToPdf,
  type TextFontFamily,
} from './annotate.ts';
import { parsePageRangeInput } from './split.ts';

export type WatermarkKind = 'text' | 'image';
export type WatermarkPosition = 'center' | 'tile';
export type WatermarkPageMode = 'all' | 'odd' | 'even' | 'range';

export interface WatermarkImageAsset {
  fileName: string;
  mimeType: 'image/png' | 'image/jpeg';
  data: Uint8Array;
  previewUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

export interface PdfWatermarkConfig {
  kind: WatermarkKind;
  text: string;
  fontFamily: TextFontFamily;
  color: string;
  /** Text font size in PDF points (at scale = 1) */
  fontSize: number;
  /** Image asset used when kind === 'image' */
  image: WatermarkImageAsset | null;
  /** Image width fraction of page visual width (0.1..0.9) */
  imageScale: number;
  /** Opacity in 0.05..1 */
  opacity: number;
  /** Visual clockwise rotation in degrees (-180..180); -45 = bottom-left to top-right diagonal */
  rotation: number;
  position: WatermarkPosition;
  pageMode: WatermarkPageMode;
  /** Custom 1-based page range string (e.g. "1-3, 5") when pageMode === 'range' */
  pageRange: string;
}

export interface WatermarkPlacement {
  /** Normalized visual X center (0..1, left to right) */
  u: number;
  /** Normalized visual Y center (0..1, top to bottom) */
  v: number;
}

export type WatermarkTargetPagesResult =
  | { ok: true; pages: number[]; notice?: string }
  | { ok: false; pages: number[]; message: string };

const TILE_U_STOPS = [0.18, 0.5, 0.82] as const;
const TILE_V_STOPS = [0.16, 0.5, 0.84] as const;

export function createDefaultTextWatermark(): PdfWatermarkConfig {
  return {
    kind: 'text',
    text: 'RAHASIA',
    fontFamily: 'sans',
    color: '#6B7280',
    fontSize: 48,
    image: null,
    imageScale: 0.35,
    opacity: 0.25,
    rotation: -45,
    position: 'center',
    pageMode: 'all',
    pageRange: '',
  };
}

export function createDefaultImageWatermark(image: WatermarkImageAsset): PdfWatermarkConfig {
  return {
    kind: 'image',
    text: 'RAHASIA',
    fontFamily: 'sans',
    color: '#6B7280',
    fontSize: 48,
    image,
    imageScale: 0.35,
    opacity: 0.25,
    rotation: -45,
    position: 'center',
    pageMode: 'all',
    pageRange: '',
  };
}

export function isWatermarkRenderable(
  watermark: PdfWatermarkConfig | null | undefined,
): watermark is PdfWatermarkConfig {
  if (!watermark) return false;
  if (watermark.kind === 'text') {
    return watermark.text.trim().length > 0;
  }
  return watermark.image !== null;
}

export function computeWatermarkPlacements(position: WatermarkPosition): WatermarkPlacement[] {
  if (position === 'tile') {
    const placements: WatermarkPlacement[] = [];
    for (const v of TILE_V_STOPS) {
      for (const u of TILE_U_STOPS) {
        placements.push({ u, v });
      }
    }
    return placements;
  }
  return [{ u: 0.5, v: 0.5 }];
}

export function resolveWatermarkTargetPages(
  pageMode: WatermarkPageMode,
  pageRange: string,
  totalPages: number,
): WatermarkTargetPagesResult {
  if (!Number.isInteger(totalPages) || totalPages <= 0) {
    return { ok: false, pages: [], message: 'Dokumen tidak memiliki halaman.' };
  }

  if (pageMode === 'all') {
    const pages = Array.from({ length: totalPages }, (_, idx) => idx + 1);
    return { ok: true, pages };
  }

  if (pageMode === 'odd') {
    const pages: number[] = [];
    for (let p = 1; p <= totalPages; p += 2) {
      pages.push(p);
    }
    return { ok: true, pages };
  }

  if (pageMode === 'even') {
    const pages: number[] = [];
    for (let p = 2; p <= totalPages; p += 2) {
      pages.push(p);
    }
    if (pages.length === 0) {
      return {
        ok: true,
        pages: [],
        notice: 'Dokumen hanya memiliki 1 halaman, sehingga tidak ada halaman genap.',
      };
    }
    return { ok: true, pages };
  }

  const parsed = parsePageRangeInput(pageRange, totalPages);
  if (!parsed.ok) {
    return { ok: false, pages: [], message: parsed.message };
  }
  return { ok: true, pages: parsed.pages };
}

function resolveWatermarkStandardFont(family: TextFontFamily): StandardFonts {
  if (family === 'serif') return StandardFonts.TimesRomanBold;
  if (family === 'mono') return StandardFonts.CourierBold;
  return StandardFonts.HelveticaBold;
}

export interface WatermarkEmbedCache {
  font?: PDFFont;
  image?: PDFImage;
}

export async function prepareWatermarkEmbedCache(
  outputDoc: PDFDocument,
  watermark: PdfWatermarkConfig,
): Promise<WatermarkEmbedCache> {
  if (watermark.kind === 'text') {
    const font = await outputDoc.embedFont(resolveWatermarkStandardFont(watermark.fontFamily));
    return { font };
  }
  if (!watermark.image) {
    return {};
  }
  const image =
    watermark.image.mimeType === 'image/png'
      ? await outputDoc.embedPng(watermark.image.data)
      : await outputDoc.embedJpg(watermark.image.data);
  return { image };
}

/**
 * Draws a configured text or image watermark onto a single pdf-lib page,
 * matching visual center, rotation, opacity, size, and page /Rotate angle.
 */
export function drawWatermarkOnPdfPage(
  page: PDFPage,
  watermark: PdfWatermarkConfig,
  embedCache: WatermarkEmbedCache,
  totalRotation: 0 | 90 | 180 | 270,
): void {
  if (!isWatermarkRenderable(watermark)) return;

  const { width: mediaW, height: mediaH } = page.getSize();
  const visualW = totalRotation === 90 || totalRotation === 270 ? mediaH : mediaW;
  const visualH = totalRotation === 90 || totalRotation === 270 ? mediaW : mediaH;

  const placements = computeWatermarkPlacements(watermark.position);
  const clampedOpacity = Math.min(1, Math.max(0.05, watermark.opacity));
  // CSS positive rotation is clockwise; pdf-lib positive rotation is counter-clockwise.
  const alphaDeg = -watermark.rotation;
  const alphaRad = (alphaDeg * Math.PI) / 180;
  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const pdfAngle = totalRotation + alphaDeg;

  if (watermark.kind === 'text') {
    const pdfFont = embedCache.font;
    if (!pdfFont) return;

    const lines = watermark.text
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0);
    if (lines.length === 0) return;

    const fontSize = Math.min(140, Math.max(12, watermark.fontSize));
    const lineHeight = fontSize * 1.2;
    const capHeight = fontSize * 0.72;
    const totalBlockHeight = (lines.length - 1) * lineHeight + capHeight;
    const color = hexToPdfRgb(watermark.color);

    for (const placement of placements) {
      const centerVx = placement.u * visualW;
      const centerVy = (1 - placement.v) * visualH;

      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx];
        const lineWidth = pdfFont.widthOfTextAtSize(line, fontSize);

        // Local coordinates relative to block center before rotation (X right, Y up).
        const localStartX = -lineWidth / 2;
        const localBaselineY = totalBlockHeight / 2 - capHeight - idx * lineHeight;

        const rotX = localStartX * cosA - localBaselineY * sinA;
        const rotY = localStartX * sinA + localBaselineY * cosA;

        const anchorVx = centerVx + rotX;
        const anchorVy = centerVy + rotY;

        const pos = mapVisualPointToPdf(
          anchorVx / Math.max(1, visualW),
          1 - anchorVy / Math.max(1, visualH),
          mediaW,
          mediaH,
          totalRotation,
        );

        page.drawText(line, {
          x: pos.x,
          y: pos.y,
          size: fontSize,
          font: pdfFont,
          color,
          opacity: clampedOpacity,
          rotate: pdfAngle !== 0 ? degrees(pdfAngle) : undefined,
        });
      }
    }
    return;
  }

  const embeddedImage = embedCache.image;
  const imgAsset = watermark.image;
  if (!embeddedImage || !imgAsset) return;

  const clampedScale = Math.min(0.9, Math.max(0.1, watermark.imageScale));
  const aspect =
    imgAsset.naturalHeight > 0 ? imgAsset.naturalWidth / imgAsset.naturalHeight : 1;
  const drawW = clampedScale * visualW;
  const drawH = drawW / Math.max(0.1, aspect);

  // Local bottom-left offset from center is (-drawW/2, -drawH/2).
  const halfW = drawW / 2;
  const halfH = drawH / 2;
  const rotOffsetX = -halfW * cosA + halfH * sinA;
  const rotOffsetY = -halfW * sinA - halfH * cosA;

  for (const placement of placements) {
    const centerVx = placement.u * visualW;
    const centerVy = (1 - placement.v) * visualH;

    const anchorVx = centerVx + rotOffsetX;
    const anchorVy = centerVy + rotOffsetY;

    const pos = mapVisualPointToPdf(
      anchorVx / Math.max(1, visualW),
      1 - anchorVy / Math.max(1, visualH),
      mediaW,
      mediaH,
      totalRotation,
    );

    page.drawImage(embeddedImage, {
      x: pos.x,
      y: pos.y,
      width: drawW,
      height: drawH,
      opacity: clampedOpacity,
      rotate: pdfAngle !== 0 ? degrees(pdfAngle) : undefined,
    });
  }
}
