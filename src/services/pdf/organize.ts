import { PDFDocument, degrees } from 'pdf-lib';
import { normalizePdfFileName } from './merge.ts';

export type PageRotationDelta = 0 | 90 | 180 | 270;

export interface OrganizedPageSpec {
  id: string;
  sourcePageNumber: number;
  rotationDelta: PageRotationDelta;
}

export interface OrganizePdfSource {
  name: string;
  data: Uint8Array;
}

export interface OrganizePdfResult {
  data: Uint8Array;
  pageCount: number;
  suggestedFileName: string;
}

function stripPdfExtension(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '').trim() || 'dokumen';
}

export function normalizeRotation(angle: number): PageRotationDelta {
  const normalized = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized;
  }
  return 0;
}

export function createInitialPageOrder(numPages: number): OrganizedPageSpec[] {
  return Array.from({ length: Math.max(0, numPages) }, (_, index) => ({
    id: `page-${index + 1}`,
    sourcePageNumber: index + 1,
    rotationDelta: 0,
  }));
}

export function hasPageOrganizationChanges(
  pages: OrganizedPageSpec[],
  originalCount: number,
): boolean {
  if (pages.length !== originalCount) {
    return true;
  }
  for (let i = 0; i < pages.length; i += 1) {
    if (pages[i].sourcePageNumber !== i + 1 || pages[i].rotationDelta !== 0) {
      return true;
    }
  }
  return false;
}

export function buildOrganizedPdfFileName(sourceName: string): string {
  const baseName = stripPdfExtension(sourceName);
  return normalizePdfFileName(`${baseName}-diedit.pdf`);
}

/**
 * Applies page reordering, deletions, and clockwise rotations (90/180/270 deg)
 * permanently into a new PDF byte stream using pdf-lib.
 */
export async function applyPageOrganization(
  source: OrganizePdfSource,
  pages: OrganizedPageSpec[],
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
  const copiedPages = await outputDoc.copyPages(sourceDoc, sourceIndices);

  for (let i = 0; i < copiedPages.length; i += 1) {
    const copiedPage = copiedPages[i];
    const delta = pages[i].rotationDelta;

    if (delta !== 0) {
      const existingAngle = copiedPage.getRotation().angle;
      const nextAngle = normalizeRotation(existingAngle + delta);
      copiedPage.setRotation(degrees(nextAngle));
    }

    outputDoc.addPage(copiedPage);
  }

  const data = await outputDoc.save();

  return {
    data,
    pageCount: outputDoc.getPageCount(),
    suggestedFileName: buildOrganizedPdfFileName(source.name),
  };
}
