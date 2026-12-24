import { PDFDocument, StandardFonts, degrees, rgb, type RGB } from 'pdf-lib';
import {
  buildOrganizedPdfFileName,
  normalizeRotation,
  type OrganizedPageSpec,
  type OrganizePdfResult,
  type OrganizePdfSource,
} from './organize.ts';

export interface NormalizedPoint {
  /** Horizontal fraction from visual left edge (0..1) */
  x: number;
  /** Vertical fraction from visual top edge (0..1) */
  y: number;
}

interface BaseAnnotation {
  id: string;
  /** References OrganizedPageSpec.id so annotations follow page reorders */
  pageId: string;
  color: string;
}

export interface TextAnnotation extends BaseAnnotation {
  type: 'text';
  /** Visual top-left X fraction (0..1) */
  x: number;
  /** Visual top-left Y fraction (0..1) */
  y: number;
  text: string;
  /** Font size in PDF points (at scale = 1) */
  fontSize: number;
}

export interface ImageAnnotation extends BaseAnnotation {
  type: 'image';
  /** Visual top-left X fraction (0..1) */
  x: number;
  /** Visual top-left Y fraction (0..1) */
  y: number;
  /** Visual width fraction (0..1) */
  width: number;
  /** Visual height fraction (0..1) */
  height: number;
  mimeType: 'image/png' | 'image/jpeg';
  fileName: string;
  data: Uint8Array;
  previewUrl: string;
}

export interface HighlightAnnotation extends BaseAnnotation {
  type: 'highlight';
  x: number;
  y: number;
  width: number;
  height: number;
  /** Opacity in 0.1..0.8 */
  opacity: number;
}

export interface DrawAnnotation extends BaseAnnotation {
  type: 'draw';
  points: NormalizedPoint[];
  /** Stroke thickness in PDF points (at scale = 1) */
  strokeWidth: number;
}

export type PdfAnnotation =
  | TextAnnotation
  | ImageAnnotation
  | HighlightAnnotation
  | DrawAnnotation;

export interface PdfPoint {
  x: number;
  y: number;
}

export interface PdfMappedRect {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
}

export function hexToPdfRgb(hex: string): RGB {
  const cleaned = hex.replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned;

  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return rgb(0.07, 0.08, 0.09);
  }

  const r = Number.parseInt(full.slice(0, 2), 16) / 255;
  const g = Number.parseInt(full.slice(2, 4), 16) / 255;
  const b = Number.parseInt(full.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

/**
 * Maps a visual top-left normalized point (u, v in 0..1) to raw PDF bottom-left
 * MediaBox coordinates, accounting for the page's final /Rotate angle (0/90/180/270).
 */
export function mapVisualPointToPdf(
  u: number,
  v: number,
  mediaWidth: number,
  mediaHeight: number,
  totalRotation: 0 | 90 | 180 | 270,
): PdfPoint {
  switch (totalRotation) {
    case 90:
      return { x: v * mediaWidth, y: u * mediaHeight };
    case 180:
      return { x: (1 - u) * mediaWidth, y: v * mediaHeight };
    case 270:
      return { x: (1 - v) * mediaWidth, y: (1 - u) * mediaHeight };
    default:
      return { x: u * mediaWidth, y: (1 - v) * mediaHeight };
  }
}

/**
 * Maps a visual top-left normalized rectangle into pdf-lib drawRectangle / drawImage
 * anchor coordinates and dimensions for any /Rotate angle (0/90/180/270).
 */
export function mapVisualRectToPdf(
  u: number,
  v: number,
  wNorm: number,
  hNorm: number,
  mediaWidth: number,
  mediaHeight: number,
  totalRotation: 0 | 90 | 180 | 270,
): PdfMappedRect {
  const visualW = totalRotation === 90 || totalRotation === 270 ? mediaHeight : mediaWidth;
  const visualH = totalRotation === 90 || totalRotation === 270 ? mediaWidth : mediaHeight;
  const width = wNorm * visualW;
  const height = hNorm * visualH;

  // pdf-lib rotates drawRectangle/drawImage around (x, y) which is the visual bottom-left corner.
  const bottomLeft = mapVisualPointToPdf(u, v + hNorm, mediaWidth, mediaHeight, totalRotation);

  return {
    x: bottomLeft.x,
    y: bottomLeft.y,
    width,
    height,
    rotation: totalRotation,
  };
}

/**
 * Exports a PDF with both page organization (reorder, delete, rotate) and
 * embedded text, PNG/JPG images, highlights, and freehand annotations.
 */
export async function exportAnnotatedPdf(
  source: OrganizePdfSource,
  pages: OrganizedPageSpec[],
  annotations: PdfAnnotation[],
  onProgress?: (percent: number, label: string) => void,
): Promise<OrganizePdfResult> {
  if (pages.length === 0) {
    throw new Error('Dokumen harus memiliki minimal 1 halaman untuk disimpan.');
  }

  let sourceDoc: PDFDocument;
  try {
    sourceDoc = await PDFDocument.load(source.data, { ignoreEncryption: false });
  } catch (error) {
    const detail = error instanceof Error ? error.message.toLowerCase() : '';
    if (detail.includes('encrypt')) {
      throw new Error(
        `Dokumen "${source.name}" dilindungi kata sandi dan tidak dapat dimodifikasi.`,
        { cause: error },
      );
    }
    throw new Error(
      `Dokumen "${source.name}" tidak dapat dibaca. File mungkin rusak atau bukan PDF yang valid.`,
      { cause: error },
    );
  }

  const totalSourcePages = sourceDoc.getPageCount();
  for (const spec of pages) {
    if (
      !Number.isInteger(spec.sourcePageNumber) ||
      spec.sourcePageNumber < 1 ||
      spec.sourcePageNumber > totalSourcePages
    ) {
      throw new Error(
        `Halaman sumber ${spec.sourcePageNumber} berada di luar batas dokumen (1 sampai ${totalSourcePages}).`,
      );
    }
  }

  const outputDoc = await PDFDocument.create();
  outputDoc.setProducer('Leaf PDF');
  outputDoc.setCreator('Leaf PDF');
  outputDoc.setCreationDate(new Date());

  const sourceIndices = pages.map((spec) => spec.sourcePageNumber - 1);
  onProgress?.(25, `Menyalin ${pages.length} halaman...`);
  const copiedPages = await outputDoc.copyPages(sourceDoc, sourceIndices);

  const annotationsByPage = new Map<string, PdfAnnotation[]>();
  for (const ann of annotations) {
    const list = annotationsByPage.get(ann.pageId);
    if (list) {
      list.push(ann);
    } else {
      annotationsByPage.set(ann.pageId, [ann]);
    }
  }

  const needsFont = annotations.some((ann) => ann.type === 'text');
  const helvetica = needsFont ? await outputDoc.embedFont(StandardFonts.Helvetica) : null;

  for (let i = 0; i < copiedPages.length; i += 1) {
    const copiedPage = copiedPages[i];
    const spec = pages[i];
    const existingAngle = copiedPage.getRotation().angle;
    const totalRotation = normalizeRotation(existingAngle + spec.rotationDelta);

    if (spec.rotationDelta !== 0) {
      copiedPage.setRotation(degrees(totalRotation));
    }

    outputDoc.addPage(copiedPage);

    const pageProgress = 30 + Math.round(((i + 1) / copiedPages.length) * 45);
    onProgress?.(pageProgress, `Memproses halaman ${i + 1} dari ${copiedPages.length}...`);

    const pageAnns = annotationsByPage.get(spec.id);
    if (!pageAnns || pageAnns.length === 0) continue;

    const { width: mediaW, height: mediaH } = copiedPage.getSize();
    const visualH = totalRotation === 90 || totalRotation === 270 ? mediaW : mediaH;

    for (const ann of pageAnns) {
      if (ann.type === 'highlight') {
        const mapped = mapVisualRectToPdf(
          ann.x,
          ann.y,
          ann.width,
          ann.height,
          mediaW,
          mediaH,
          totalRotation,
        );
        copiedPage.drawRectangle({
          x: mapped.x,
          y: mapped.y,
          width: mapped.width,
          height: mapped.height,
          color: hexToPdfRgb(ann.color),
          opacity: ann.opacity,
          rotate: mapped.rotation !== 0 ? degrees(mapped.rotation) : undefined,
        });
        continue;
      }

      if (ann.type === 'draw') {
        if (ann.points.length < 2) continue;
        const color = hexToPdfRgb(ann.color);
        for (let p = 1; p < ann.points.length; p += 1) {
          const prev = ann.points[p - 1];
          const curr = ann.points[p];
          const start = mapVisualPointToPdf(prev.x, prev.y, mediaW, mediaH, totalRotation);
          const end = mapVisualPointToPdf(curr.x, curr.y, mediaW, mediaH, totalRotation);
          copiedPage.drawLine({
            start,
            end,
            thickness: ann.strokeWidth,
            color,
            opacity: 1,
          });
        }
        continue;
      }

      if (ann.type === 'image') {
        const embedded =
          ann.mimeType === 'image/png'
            ? await outputDoc.embedPng(ann.data)
            : await outputDoc.embedJpg(ann.data);

        const mapped = mapVisualRectToPdf(
          ann.x,
          ann.y,
          ann.width,
          ann.height,
          mediaW,
          mediaH,
          totalRotation,
        );
        copiedPage.drawImage(embedded, {
          x: mapped.x,
          y: mapped.y,
          width: mapped.width,
          height: mapped.height,
          rotate: mapped.rotation !== 0 ? degrees(mapped.rotation) : undefined,
        });
        continue;
      }

      if (ann.type === 'text' && helvetica) {
        const lines = ann.text.split(/\r?\n/);
        const lineHeight = ann.fontSize * 1.25;
        const color = hexToPdfRgb(ann.color);

        for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
          const line = lines[lineIdx];
          if (!line) continue;

          // Offset downward in visual space by ascent (~0.85em) + line index
          const baselineOffsetNorm = (ann.fontSize * 0.85 + lineIdx * lineHeight) / Math.max(1, visualH);
          const pos = mapVisualPointToPdf(
            ann.x,
            ann.y + baselineOffsetNorm,
            mediaW,
            mediaH,
            totalRotation,
          );
          copiedPage.drawText(line, {
            x: pos.x,
            y: pos.y,
            size: ann.fontSize,
            font: helvetica,
            color,
            rotate: totalRotation !== 0 ? degrees(totalRotation) : undefined,
          });
        }
      }
    }
  }

  onProgress?.(82, 'Menyusun file PDF baru...');
  const data = await outputDoc.save();

  return {
    data,
    pageCount: outputDoc.getPageCount(),
    suggestedFileName: buildOrganizedPdfFileName(source.name),
  };
}
