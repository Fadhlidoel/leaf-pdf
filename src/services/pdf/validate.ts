export interface PdfValidationResult {
  ok: true;
}

export interface PdfValidationError {
  ok: false;
  message: string;
}

export type PdfValidationOutcome = PdfValidationResult | PdfValidationError;

const PDF_HEADER_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/**
 * Checks whether the byte stream contains a valid PDF header within the first 1024 bytes.
 */
export function hasPdfSignature(data: Uint8Array): boolean {
  const limit = Math.min(data.byteLength - PDF_HEADER_SIGNATURE.length, 1024);
  if (limit < 0) {
    return false;
  }

  for (let offset = 0; offset <= limit; offset += 1) {
    let matches = true;
    for (let i = 0; i < PDF_HEADER_SIGNATURE.length; i += 1) {
      if (data[offset + i] !== PDF_HEADER_SIGNATURE[i]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return true;
    }
  }

  return false;
}

/**
 * Validates file extension, MIME type (when provided), size, and PDF magic header.
 */
export function validatePdfFile(file: {
  name: string;
  type?: string;
  size: number;
  data: Uint8Array;
}): PdfValidationOutcome {
  const hasPdfExtension = file.name.toLowerCase().endsWith('.pdf');
  const mime = (file.type ?? '').toLowerCase();
  const hasPdfMime = mime === '' || mime === 'application/pdf' || mime === 'application/octet-stream';

  if (!hasPdfExtension && mime !== 'application/pdf') {
    return {
      ok: false,
      message: `Format file "${file.name}" bukan PDF. Pilih file dengan ekstensi .pdf.`,
    };
  }

  if (!hasPdfMime) {
    return {
      ok: false,
      message: `Tipe file "${file.name}" (${file.type}) tidak didukung. Pilih dokumen PDF yang valid.`,
    };
  }

  if (file.size === 0 || file.data.byteLength === 0) {
    return {
      ok: false,
      message: `File "${file.name}" kosong dan tidak dapat dibuka.`,
    };
  }

  if (!hasPdfSignature(file.data)) {
    return {
      ok: false,
      message: `File "${file.name}" tidak memiliki struktur PDF yang valid. Pastikan file tidak rusak.`,
    };
  }

  return { ok: true };
}
