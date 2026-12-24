import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Generates a small in-memory PDF as Uint8Array for offline verification.
 */
export async function createSamplePdf(title = 'Leaf PDF Sample'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);

  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  page.drawText(title, {
    x: 48,
    y: 780,
    size: 20,
    font,
    color: rgb(0.07, 0.08, 0.09),
  });

  page.drawText('Generated and parsed locally with zero network requests.', {
    x: 48,
    y: 748,
    size: 12,
    font,
    color: rgb(0.35, 0.38, 0.42),
  });

  return doc.save();
}
