import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import {
  buildSuggestedCompressedFileName,
  computeCompressionSavings,
  pickSamplePageNumbers,
} from '../pdf/compress.ts';
import {
  computeImagePdfPageLayout,
  convertImagesToPdf,
  detectImageFormat,
  validateImageFile,
} from '../pdf/convert.ts';
import { createSamplePdf } from '../pdf/sample.ts';
import {
  buildProtectedPdfFileName,
  buildUnlockedPdfFileName,
  PdfPasswordError,
  protectPdfDocument,
  setPdfSecurityBackend,
  unlockPdfDocument,
  type PdfSecurityBackend,
} from '../pdf/security.ts';
import { hasPdfSignature } from '../pdf/validate.ts';
import { dataUrlToUint8Array } from '../signature/signatureService.ts';

// Minimal valid 1x1 red PNG
const TINY_PNG_BYTES = dataUrlToUint8Array(
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
);

describe('PDF compress helpers', () => {
  it('picks representative sample pages and computes savings', () => {
    expect(pickSamplePageNumbers(2, 3)).toEqual([1, 2]);
    expect(pickSamplePageNumbers(10, 3)).toEqual([1, 6, 10]);

    const savings = computeCompressionSavings(1000, 400);
    expect(savings.savedBytes).toBe(600);
    expect(savings.savedPercent).toBe(60);

    expect(buildSuggestedCompressedFileName('proposal.pdf', 'balanced')).toBe(
      'proposal-kompres-seimbang.pdf',
    );
  });
});

describe('Image <-> PDF conversion helpers', () => {
  it('detects PNG format, validates image bytes, and converts images to PDF', async () => {
    expect(detectImageFormat(TINY_PNG_BYTES)).toBe('png');
    const validation = validateImageFile({
      name: 'pixel.png',
      size: TINY_PNG_BYTES.byteLength,
      data: TINY_PNG_BYTES,
    });
    expect(validation.ok).toBe(true);

    const layout = computeImagePdfPageLayout(800, 600, {
      pageSize: 'a4',
      orientation: 'auto',
      margin: 'normal',
    });
    expect(layout.pageWidth).toBeGreaterThan(layout.pageHeight); // auto landscape

    const pdfResult = await convertImagesToPdf(
      [
        {
          name: 'pixel.png',
          data: TINY_PNG_BYTES,
          format: 'png',
          width: 1,
          height: 1,
        },
      ],
      { pageSize: 'a4', orientation: 'portrait', margin: 'small' },
    );

    expect(pdfResult.pageCount).toBe(1);
    expect(hasPdfSignature(pdfResult.data)).toBe(true);
    const loaded = await PDFDocument.load(pdfResult.data);
    expect(loaded.getPageCount()).toBe(1);
  });
});

describe('PDF security service (encrypt / decrypt contract)', () => {
  it('builds protected & unlocked filenames and delegates to active security backend', async () => {
    expect(buildProtectedPdfFileName('slip.pdf')).toBe('slip-terkunci.pdf');
    expect(buildUnlockedPdfFileName('slip-terkunci.pdf')).toBe('slip-terbuka.pdf');

    const samplePdf = await createSamplePdf('Secret');
    const mockBackend: PdfSecurityBackend = {
      encrypt: vi.fn(async (input) => input),
      decrypt: vi.fn(async (input, password) => {
        if (password !== 'rahasia123') {
          throw new PdfPasswordError('INVALID_PASSWORD', 'Kata sandi salah.');
        }
        return input;
      }),
    };
    setPdfSecurityBackend(mockBackend);

    const protectedRes = await protectPdfDocument(
      { name: 'slip.pdf', data: samplePdf },
      { userPassword: 'rahasia123' },
    );
    expect(protectedRes.suggestedFileName).toBe('slip-terkunci.pdf');
    expect(mockBackend.encrypt).toHaveBeenCalledTimes(1);

    await expect(
      unlockPdfDocument({ name: 'slip-terkunci.pdf', data: samplePdf }, 'salah'),
    ).rejects.toBeInstanceOf(PdfPasswordError);

    const unlockedRes = await unlockPdfDocument(
      { name: 'slip-terkunci.pdf', data: samplePdf },
      'rahasia123',
    );
    expect(unlockedRes.suggestedFileName).toBe('slip-terbuka.pdf');
  });
});
