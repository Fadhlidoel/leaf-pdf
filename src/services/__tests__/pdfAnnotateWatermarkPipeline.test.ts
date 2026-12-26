import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetFileAdapter, setFileAdapter } from '../file/index.ts';
import {
  exportAnnotatedPdf,
  hexToPdfRgb,
  mapVisualPointToPdf,
  mapVisualRectToPdf,
  type PdfAnnotation,
} from '../pdf/annotate.ts';
import { runPdfExportPipeline } from '../pdf/exportPipeline.ts';
import { createInitialPageOrder } from '../pdf/organize.ts';
import { createSamplePdf } from '../pdf/sample.ts';
import { hasPdfSignature } from '../pdf/validate.ts';
import {
  computeWatermarkPlacements,
  createDefaultTextWatermark,
  isWatermarkRenderable,
  resolveWatermarkTargetPages,
} from '../pdf/watermark.ts';

describe('PDF annotations, watermark & export pipeline', () => {
  afterEach(() => {
    resetFileAdapter();
  });

  it('maps normalized visual coordinates and hex colors to PDF space', () => {
    const color = hexToPdfRgb('#CBF23D') as { red: number; green: number; blue: number };
    expect(color.red).toBeCloseTo(203 / 255, 3);
    expect(color.green).toBeCloseTo(242 / 255, 3);
    expect(color.blue).toBeCloseTo(61 / 255, 3);

    const pt = mapVisualPointToPdf(0.5, 0.25, 600, 800, 0);
    expect(pt.x).toBeCloseTo(300, 2);
    expect(pt.y).toBeCloseTo(600, 2);

    const rect = mapVisualRectToPdf(0.1, 0.2, 0.5, 0.25, 600, 800, 0);
    expect(rect.width).toBeCloseTo(300, 2);
    expect(rect.height).toBeCloseTo(200, 2);
  });

  it('resolves watermark target pages and tiled/center placements', () => {
    const wm = createDefaultTextWatermark();
    expect(isWatermarkRenderable(wm)).toBe(true);

    const all = resolveWatermarkTargetPages('all', '', 5);
    expect(all.ok).toBe(true);
    if (all.ok) {
      expect(all.pages).toEqual([1, 2, 3, 4, 5]);
    }

    const custom = resolveWatermarkTargetPages('range', '1, 3-4', 5);
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.pages).toEqual([1, 3, 4]);
    }

    const centerPlacements = computeWatermarkPlacements('center');
    expect(centerPlacements).toHaveLength(1);

    const tiledPlacements = computeWatermarkPlacements('tile');
    expect(tiledPlacements.length).toBeGreaterThan(1);
  });

  it('exports annotations + text watermark into a valid PDF via exportPipeline', async () => {
    const sourceBytes = await createSamplePdf('Annotation Source');
    const pages = createInitialPageOrder(1);
    const pageId = pages[0].id;

    const annotations: PdfAnnotation[] = [
      {
        id: 't1',
        type: 'text',
        pageId,
        x: 0.1,
        y: 0.15,
        text: 'Catatan revisi',
        fontSize: 14,
        color: '#111315',
        fontFamily: 'sans',
        fontWeight: 'bold',
        fontStyle: 'normal',
        textAlign: 'left',
      },
      {
        id: 'h1',
        type: 'highlight',
        pageId,
        x: 0.1,
        y: 0.3,
        width: 0.5,
        height: 0.04,
        color: '#FBBF24',
        opacity: 0.35,
      },
      {
        id: 'd1',
        type: 'draw',
        pageId,
        points: [
          { x: 0.1, y: 0.5 },
          { x: 0.3, y: 0.55 },
        ],
        color: '#CBF23D',
        strokeWidth: 2,
      },
    ];

    const watermark = {
      ...createDefaultTextWatermark(),
      text: 'DRAFT',
      position: 'center' as const,
    };

    const saveSpy = vi.fn(async () => {});
    setFileAdapter({
      openFiles: async () => [],
      saveFile: saveSpy,
    });

    const result = await runPdfExportPipeline({
      fileName: 'hasil-anotasi',
      build: async () => {
        const exported = await exportAnnotatedPdf(
          { name: 'source.pdf', data: sourceBytes },
          pages,
          annotations,
          undefined,
          watermark,
        );
        return exported.data;
      },
    });

    expect(result.fileName).toBe('hasil-anotasi.pdf');
    expect(hasPdfSignature(result.data)).toBe(true);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    const loaded = await PDFDocument.load(result.data);
    expect(loaded.getPageCount()).toBe(1);
  });
});
