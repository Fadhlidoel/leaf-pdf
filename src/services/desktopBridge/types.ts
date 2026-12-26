export type DesktopToolId = 'ghostscript' | 'libreoffice' | 'qpdf';

export type DesktopRuntimeMode = 'web' | 'tauri';

export type OfficeEngineKind = 'ms-office' | 'libreoffice-portable' | 'libreoffice-system';

export type OfficeEngineDownloadStage =
  | 'downloading'
  | 'extracting'
  | 'verifying'
  | 'done'
  | 'canceled'
  | 'error';

export interface OfficeEngineDownloadProgress {
  stage: OfficeEngineDownloadStage;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface DesktopToolStatus {
  tool: DesktopToolId;
  available: boolean;
  runtime: DesktopRuntimeMode;
  version?: string;
  binaryPath?: string;
  /** Human-readable status or fallback explanation when unavailable */
  reason?: string;
  engineKind?: OfficeEngineKind | string;
  engineLabel?: string;
  downloadable?: boolean;
  downloadSizeMb?: number;
  extractedSizeMb?: number;
}

export type GhostscriptPreset = 'screen' | 'ebook' | 'printer' | 'prepress';

export interface GhostscriptCompressRequest {
  fileName: string;
  data: Uint8Array;
  preset: GhostscriptPreset;
  /** Preserve selectable vector text and optimize embedded images/fonts */
  preserveVectorText?: boolean;
}

export interface GhostscriptCompressResult {
  data: Uint8Array;
  suggestedFileName: string;
  originalBytes: number;
  compressedBytes: number;
  toolVersion?: string;
}

export type OfficeDocumentFormat = 'docx' | 'xlsx' | 'pptx' | 'odt' | 'ods' | 'odp';

export interface OfficeToPdfRequest {
  fileName: string;
  sourceFormat: OfficeDocumentFormat;
  data: Uint8Array;
}

export type PdfToOfficeTargetFormat = 'docx' | 'pptx' | 'odt';

export interface PdfToOfficeRequest {
  fileName: string;
  targetFormat: PdfToOfficeTargetFormat;
  data: Uint8Array;
}

export interface OfficeConvertResult {
  data: Uint8Array;
  suggestedFileName: string;
  mimeType: string;
  toolVersion?: string;
}

export type DesktopBridgeErrorCode =
  | 'WEB_MODE_UNSUPPORTED'
  | 'TOOL_NOT_INSTALLED'
  | 'EXECUTION_FAILED';

export class DesktopBridgeUnavailableError extends Error {
  readonly code: DesktopBridgeErrorCode;
  readonly tool: DesktopToolId;
  readonly installHint: string;

  constructor(
    code: DesktopBridgeErrorCode,
    tool: DesktopToolId,
    message: string,
    installHint: string,
  ) {
    super(message);
    this.name = 'DesktopBridgeUnavailableError';
    this.code = code;
    this.tool = tool;
    this.installHint = installHint;
  }
}

/**
 * Decoupled bridge contract for optional native CLI tools (Ghostscript, LibreOffice, qpdf).
 *
 * - In Web mode: backed by `webFallbackBridge`, which reports `available: false` with clear
 *   explanations and never fails silently.
 * - In Fase 6 (Tauri v2): register a Tauri `invoke()` implementation via `setDesktopBridgeAdapter()`
 *   without changing UI components.
 */
export interface DesktopToolBridgeAdapter {
  readonly runtime: DesktopRuntimeMode;
  getToolStatus(tool: DesktopToolId): Promise<DesktopToolStatus>;
  getAllToolStatuses(): Promise<Record<DesktopToolId, DesktopToolStatus>>;
  compressWithGhostscript(request: GhostscriptCompressRequest): Promise<GhostscriptCompressResult>;
  convertOfficeToPdf(request: OfficeToPdfRequest): Promise<OfficeConvertResult>;
  convertPdfToOffice(request: PdfToOfficeRequest): Promise<OfficeConvertResult>;
  downloadOfficeEngine?(
    onProgress?: (progress: OfficeEngineDownloadProgress) => void,
  ): Promise<DesktopToolStatus>;
  cancelOfficeEngineDownload?(): Promise<void>;
}
