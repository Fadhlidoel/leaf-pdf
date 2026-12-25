import {
  DesktopBridgeUnavailableError,
  type DesktopToolBridgeAdapter,
  type DesktopToolId,
  type DesktopToolStatus,
  type GhostscriptCompressResult,
  type OfficeConvertResult,
} from './types.ts';

export interface DesktopToolMetadata {
  id: DesktopToolId;
  name: string;
  purpose: string;
  webFallbackSummary: string;
  desktopInstallHint: string;
}

export const DESKTOP_TOOL_METADATA: Record<DesktopToolId, DesktopToolMetadata> = {
  ghostscript: {
    id: 'ghostscript',
    name: 'Ghostscript',
    purpose: 'Kompresi PDF lanjutan dengan teks vektor tetap dapat diseleksi.',
    webFallbackSummary:
      'Mode web tidak dapat menjalankan binary Ghostscript secara langsung. Gunakan preset kompresi web (Ringan, Seimbang, Kuat) atau gunakan Leaf PDF Desktop (Tauri v2).',
    desktopInstallHint:
      'Pasang Ghostscript (gs / gswin64c) di perangkat desktop agar terdeteksi otomatis oleh Leaf PDF Desktop.',
  },
  libreoffice: {
    id: 'libreoffice',
    name: 'LibreOffice',
    purpose: 'Konversi dua arah dokumen Office (DOCX, XLSX, PPTX, ODT) ↔ PDF secara offline.',
    webFallbackSummary:
      'Konversi PDF ↔ Office membutuhkan mesin LibreOffice lokal dan belum tersedia di mode web. Fitur ini siap diaktifkan otomatis pada Leaf PDF Desktop (Tauri v2).',
    desktopInstallHint:
      'Pasang LibreOffice (soffice) di perangkat desktop untuk mengaktifkan konversi PDF ↔ Office secara lokal.',
  },
  qpdf: {
    id: 'qpdf',
    name: 'qpdf',
    purpose: 'Enkripsi AES-256, dekripsi, dan optimasi struktur PDF berkecepatan native.',
    webFallbackSummary:
      'Di mode web, Leaf PDF sudah menggunakan qpdf versi WebAssembly (WASM) secara offline. Versi desktop dapat memakai binary qpdf lokal untuk file sangat besar.',
    desktopInstallHint:
      'Opsional di desktop: pasang qpdf lokal untuk mempercepat pemrosesan file PDF berukuran besar.',
  },
};

function buildWebToolStatus(tool: DesktopToolId): DesktopToolStatus {
  const meta = DESKTOP_TOOL_METADATA[tool];
  return {
    tool,
    available: false,
    runtime: 'web',
    reason: meta.webFallbackSummary,
  };
}

export const webFallbackBridge: DesktopToolBridgeAdapter = {
  runtime: 'web',

  async getToolStatus(tool: DesktopToolId): Promise<DesktopToolStatus> {
    return buildWebToolStatus(tool);
  },

  async getAllToolStatuses(): Promise<Record<DesktopToolId, DesktopToolStatus>> {
    return {
      ghostscript: buildWebToolStatus('ghostscript'),
      libreoffice: buildWebToolStatus('libreoffice'),
      qpdf: buildWebToolStatus('qpdf'),
    };
  },

  async compressWithGhostscript(): Promise<GhostscriptCompressResult> {
    const meta = DESKTOP_TOOL_METADATA.ghostscript;
    throw new DesktopBridgeUnavailableError(
      'WEB_MODE_UNSUPPORTED',
      'ghostscript',
      meta.webFallbackSummary,
      meta.desktopInstallHint,
    );
  },

  async convertOfficeToPdf(): Promise<OfficeConvertResult> {
    const meta = DESKTOP_TOOL_METADATA.libreoffice;
    throw new DesktopBridgeUnavailableError(
      'WEB_MODE_UNSUPPORTED',
      'libreoffice',
      meta.webFallbackSummary,
      meta.desktopInstallHint,
    );
  },

  async convertPdfToOffice(): Promise<OfficeConvertResult> {
    const meta = DESKTOP_TOOL_METADATA.libreoffice;
    throw new DesktopBridgeUnavailableError(
      'WEB_MODE_UNSUPPORTED',
      'libreoffice',
      meta.webFallbackSummary,
      meta.desktopInstallHint,
    );
  },
};
