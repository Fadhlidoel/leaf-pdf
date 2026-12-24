import { PDFDocument } from 'pdf-lib';
import { normalizePdfFileName } from './merge.ts';

export interface SplitPdfSource {
  name: string;
  data: Uint8Array;
}

export type PageRangeParseResult =
  | { ok: true; pages: number[] }
  | { ok: false; message: string };

export interface ExtractPdfResult {
  data: Uint8Array;
  pageCount: number;
  pages: number[];
  suggestedFileName: string;
}

export interface SinglePageSplitFile {
  pageNumber: number;
  fileName: string;
  data: Uint8Array;
}

function stripPdfExtension(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '').trim() || 'dokumen';
}

/**
 * Parses a custom page range expression (e.g. "1-3, 5, 8-10") into 1-based page numbers,
 * preserving first-seen order and deduplicating repeated pages.
 */
export function parsePageRangeInput(input: string, totalPages: number): PageRangeParseResult {
  if (!Number.isInteger(totalPages) || totalPages <= 0) {
    return { ok: false, message: 'Dokumen tidak memiliki halaman yang valid.' };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Masukkan minimal satu nomor atau rentang halaman (contoh: 1-3, 5).',
    };
  }

  const tokens = trimmed.split(',');
  const result: number[] = [];
  const seen = new Set<number>();

  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) {
      return {
        ok: false,
        message: 'Terdapat koma kosong pada rentang halaman. Contoh format valid: 1-3, 5, 8-10.',
      };
    }

    if (token.includes('-')) {
      const parts = token.split('-').map((p) => p.trim());
      if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) {
        return {
          ok: false,
          message: `Rentang "${token}" tidak valid. Gunakan format angka-angka seperti 1-3.`,
        };
      }

      const start = Number.parseInt(parts[0], 10);
      const end = Number.parseInt(parts[1], 10);

      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        return {
          ok: false,
          message: `Rentang "${token}" berada di luar batas dokumen (1 sampai ${totalPages}).`,
        };
      }

      if (start > end) {
        return {
          ok: false,
          message: `Rentang "${token}" tidak valid. Halaman awal harus lebih kecil atau sama dengan halaman akhir.`,
        };
      }

      for (let page = start; page <= end; page += 1) {
        if (!seen.has(page)) {
          seen.add(page);
          result.push(page);
        }
      }
      continue;
    }

    if (!/^\d+$/.test(token)) {
      return {
        ok: false,
        message: `Nilai "${token}" bukan nomor halaman yang valid. Gunakan angka, tanda hubung (-), dan koma (,).`,
      };
    }

    const page = Number.parseInt(token, 10);
    if (page < 1 || page > totalPages) {
      return {
        ok: false,
        message: `Halaman ${page} berada di luar batas dokumen (1 sampai ${totalPages}).`,
      };
    }

    if (!seen.has(page)) {
      seen.add(page);
      result.push(page);
    }
  }

  if (result.length === 0) {
    return {
      ok: false,
      message: 'Pilih minimal satu halaman untuk diekstrak.',
    };
  }

  return { ok: true, pages: result };
}

/**
 * Formats an ordered list of 1-based page numbers into compact range notation (e.g. "1-3, 5, 8-10").
 */
export function formatPageNumbersAsRange(pages: number[]): string {
  if (pages.length === 0) return '';

  const segments: string[] = [];
  let rangeStart = pages[0];
  let rangeEnd = pages[0];

  for (let i = 1; i < pages.length; i += 1) {
    const current = pages[i];
    if (current === rangeEnd + 1) {
      rangeEnd = current;
    } else {
      segments.push(rangeStart === rangeEnd ? String(rangeStart) : `${rangeStart}-${rangeEnd}`);
      rangeStart = current;
      rangeEnd = current;
    }
  }

  segments.push(rangeStart === rangeEnd ? String(rangeStart) : `${rangeStart}-${rangeEnd}`);
  return segments.join(', ');
}

export function buildSuggestedExtractFileName(sourceName: string, pages: number[]): string {
  const baseName = stripPdfExtension(sourceName);
  if (pages.length === 0) {
    return normalizePdfFileName(`${baseName}-ekstrak.pdf`);
  }
  if (pages.length === 1) {
    return normalizePdfFileName(`${baseName}-hal-${pages[0]}.pdf`);
  }
  const rangeLabel = formatPageNumbersAsRange(pages).replace(/,\s*/g, '_');
  const compactLabel = rangeLabel.length <= 24 ? `hal-${rangeLabel}` : `${pages.length}-halaman`;
  return normalizePdfFileName(`${baseName}-${compactLabel}.pdf`);
}

async function loadSourcePdf(source: SplitPdfSource): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(source.data, { ignoreEncryption: false });
  } catch (error) {
    const detail = error instanceof Error ? error.message.toLowerCase() : '';
    if (detail.includes('encrypt')) {
      throw new Error(
        `Dokumen "${source.name}" dilindungi kata sandi dan tidak dapat dipisahkan.`,
        { cause: error },
      );
    }
    throw new Error(
      `Dokumen "${source.name}" tidak dapat dibaca. File mungkin rusak atau bukan PDF yang valid.`,
      { cause: error },
    );
  }
}

/**
 * Extracts selected 1-based pages from a PDF into a new PDF document in the exact requested order.
 */
export async function extractPdfPages(
  source: SplitPdfSource,
  pageNumbers: number[],
): Promise<ExtractPdfResult> {
  if (pageNumbers.length === 0) {
    throw new Error('Pilih minimal 1 halaman untuk diekstrak.');
  }

  const sourceDoc = await loadSourcePdf(source);
  const totalPages = sourceDoc.getPageCount();

  for (const pageNum of pageNumbers) {
    if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > totalPages) {
      throw new Error(`Halaman ${pageNum} berada di luar batas dokumen (1 sampai ${totalPages}).`);
    }
  }

  const outputDoc = await PDFDocument.create();
  outputDoc.setProducer('Leaf PDF');
  outputDoc.setCreator('Leaf PDF');
  outputDoc.setCreationDate(new Date());

  const zeroBasedIndices = pageNumbers.map((n) => n - 1);
  const copiedPages = await outputDoc.copyPages(sourceDoc, zeroBasedIndices);
  for (const page of copiedPages) {
    outputDoc.addPage(page);
  }

  const data = await outputDoc.save();

  return {
    data,
    pageCount: outputDoc.getPageCount(),
    pages: pageNumbers.slice(),
    suggestedFileName: buildSuggestedExtractFileName(source.name, pageNumbers),
  };
}

/**
 * Splits each selected 1-based page into its own standalone 1-page PDF document.
 */
export async function splitPdfToSinglePages(
  source: SplitPdfSource,
  pageNumbers: number[],
): Promise<SinglePageSplitFile[]> {
  if (pageNumbers.length === 0) {
    throw new Error('Pilih minimal 1 halaman untuk dipisahkan.');
  }

  const sourceDoc = await loadSourcePdf(source);
  const totalPages = sourceDoc.getPageCount();
  const baseName = stripPdfExtension(source.name);
  const outputs: SinglePageSplitFile[] = [];

  for (const pageNum of pageNumbers) {
    if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > totalPages) {
      throw new Error(`Halaman ${pageNum} berada di luar batas dokumen (1 sampai ${totalPages}).`);
    }

    const singleDoc = await PDFDocument.create();
    singleDoc.setProducer('Leaf PDF');
    singleDoc.setCreator('Leaf PDF');
    singleDoc.setCreationDate(new Date());

    const [copiedPage] = await singleDoc.copyPages(sourceDoc, [pageNum - 1]);
    singleDoc.addPage(copiedPage);

    const data = await singleDoc.save();
    outputs.push({
      pageNumber: pageNum,
      fileName: normalizePdfFileName(`${baseName}-hal-${pageNum}.pdf`),
      data,
    });
  }

  return outputs;
}
