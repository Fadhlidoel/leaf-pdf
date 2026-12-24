import { PDFDocument } from 'pdf-lib';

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
