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
      'Mode web tidak dapat menjalankan program Ghostscript secara langsung. Gunakan preset kompresi web (Ringan, Seimbang, Kuat) atau gunakan Leaf PDF Desktop.',
    desktopInstallHint:
      'Pasang Ghostscript (gs / gswin64c) di perangkat desktop agar terdeteksi otomatis oleh Leaf PDF Desktop.',
  },
  libreoffice: {
    id: 'libreoffice',
    name: 'Mesin Office',
    purpose: 'Konversi dua arah dokumen Office (DOCX, XLSX, PPTX, ODT) ↔ PDF secara offline.',
    webFallbackSummary:
      'Konversi PDF ↔ Office membutuhkan aplikasi Leaf PDF Desktop (Windows/macOS/Linux) dengan Microsoft Office atau Mesin Office Offline.',
    desktopInstallHint:
      'Deteksi otomatis Microsoft Office atau unduh Mesin Office Offline (~347 MB, satu kali saja) untuk berjalan 100% offline.',
  },
  qpdf: {
    id: 'qpdf',
    name: 'qpdf',
    purpose: 'Enkripsi AES-256, dekripsi, dan optimasi struktur PDF berkecepatan tinggi.',
    webFallbackSummary:
      'Di mode web, Leaf PDF sudah menggunakan qpdf versi WebAssembly secara offline. Versi desktop dapat memakai program qpdf lokal untuk file sangat besar.',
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
