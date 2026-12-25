import { degrees, PDFDocument } from 'pdf-lib';

export interface MergePdfSource {
  name: string;
  data: Uint8Array;
}

export interface MergePdfResult {
  data: Uint8Array;
  totalPages: number;
  fileCount: number;
  suggestedFileName: string;
}

function stripPdfExtension(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '').trim() || 'dokumen';
}

export function normalizePdfFileName(rawName: string, fallback = 'gabungan-dokumen.pdf'): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ');

  if (!cleaned) {
    return fallback;
  }

  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function buildSuggestedMergeFileName(sources: Pick<MergePdfSource, 'name'>[]): string {
  if (sources.length === 0) {
    return 'gabungan-dokumen.pdf';
  }
  const baseName = stripPdfExtension(sources[0].name);
  return normalizePdfFileName(`${baseName}-gabungan.pdf`);
}

/**
 * Merges multiple PDF byte streams in order using pdf-lib.
 * Preserves each source page's content, rotation, and dimensions without mutating input buffers.
 */
export async function mergePdfDocuments(sources: MergePdfSource[]): Promise<MergePdfResult> {
  if (sources.length < 2) {
    throw new Error('Pilih minimal 2 file PDF untuk digabungkan.');
  }

  const mergedDoc = await PDFDocument.create();
  mergedDoc.setProducer('Leaf PDF');
  mergedDoc.setCreator('Leaf PDF');
  mergedDoc.setCreationDate(new Date());

  for (const source of sources) {
    let sourceDoc: PDFDocument;
    try {
      sourceDoc = await PDFDocument.load(source.data, { ignoreEncryption: false });
    } catch (error) {
      const detail = error instanceof Error ? error.message.toLowerCase() : '';
      if (detail.includes('encrypt')) {
        throw new Error(
          `Dokumen "${source.name}" dilindungi kata sandi dan tidak dapat digabungkan.`,
          { cause: error },
        );
      }
      throw new Error(
        `Dokumen "${source.name}" tidak dapat dibaca. File mungkin rusak atau bukan PDF yang valid.`,
        { cause: error },
      );
    }

    const pageIndices = sourceDoc.getPageIndices();
    const copiedPages = await mergedDoc.copyPages(sourceDoc, pageIndices);
    for (const page of copiedPages) {
      mergedDoc.addPage(page);
    }
  }

  const data = await mergedDoc.save();

  return {
    data,
    totalPages: mergedDoc.getPageCount(),
    fileCount: sources.length,
    suggestedFileName: buildSuggestedMergeFileName(sources),
  };
}

export interface MergePageSpec {
  sourceId: string;
  /** 1-based page number inside the source PDF */
  pageNumber: number;
  /** Clockwise rotation delta in degrees */
  rotationDelta: 0 | 90 | 180 | 270;
}

/**
 * Builds a single PDF from an arbitrary cross-file sequence of pages with per-page rotation.
 * Loads each referenced source PDF once and preserves original page content and dimensions.
 */
export async function mergePdfPageSpecs(
  sourcesById: Map<string, MergePdfSource>,
  pages: MergePageSpec[],
  outputFileName?: string,
): Promise<MergePdfResult> {
  if (pages.length === 0) {
    throw new Error('Tambahkan minimal 1 halaman PDF untuk digabungkan.');
  }

  const mergedDoc = await PDFDocument.create();
  mergedDoc.setProducer('Leaf PDF');
  mergedDoc.setCreator('Leaf PDF');
  mergedDoc.setCreationDate(new Date());

  const loadedDocs = new Map<string, PDFDocument>();
  const usedSourceIds = new Set<string>();

  for (const spec of pages) {
    const source = sourcesById.get(spec.sourceId);
    if (!source) {
      throw new Error('File sumber PDF tidak ditemukan.');
    }
    usedSourceIds.add(spec.sourceId);

    let srcDoc = loadedDocs.get(spec.sourceId);
    if (!srcDoc) {
      try {
        srcDoc = await PDFDocument.load(source.data, { ignoreEncryption: false });
      } catch (error) {
        const detail = error instanceof Error ? error.message.toLowerCase() : '';
        if (detail.includes('encrypt')) {
          throw new Error(
            `Dokumen "${source.name}" dilindungi kata sandi dan tidak dapat digabungkan.`,
            { cause: error },
          );
        }
        throw new Error(
          `Dokumen "${source.name}" tidak dapat dibaca. File mungkin rusak atau bukan PDF yang valid.`,
          { cause: error },
        );
      }
      loadedDocs.set(spec.sourceId, srcDoc);
    }

    const pageIndex = spec.pageNumber - 1;
    if (pageIndex < 0 || pageIndex >= srcDoc.getPageCount()) {
      throw new Error(`Halaman ${spec.pageNumber} tidak valid pada "${source.name}".`);
    }

    const [copied] = await mergedDoc.copyPages(srcDoc, [pageIndex]);
    if (spec.rotationDelta !== 0) {
      const currentAngle = copied.getRotation().angle;
      copied.setRotation(degrees((currentAngle + spec.rotationDelta) % 360));
    }
    mergedDoc.addPage(copied);
  }

  const data = await mergedDoc.save();
  const firstSource = sourcesById.get(pages[0].sourceId);
  const fallbackName = firstSource
    ? buildSuggestedMergeFileName([firstSource])
    : 'gabungan-dokumen.pdf';

  return {
    data,
    totalPages: mergedDoc.getPageCount(),
    fileCount: usedSourceIds.size,
    suggestedFileName: normalizePdfFileName(outputFileName || fallbackName, fallbackName),
  };
}
