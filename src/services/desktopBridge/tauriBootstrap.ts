import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { setFileAdapter } from '../file/index.ts';
import { tauriFileAdapter } from '../file/tauriFileAdapter.ts';
import { setOcrAssetConfig } from '../ocr/ocrAssets.ts';
import {
  getWasmSecurityBackend,
  PdfPasswordError,
  setPdfSecurityBackend,
  type PdfSecurityBackend,
  type ProtectPdfOptions,
} from '../pdf/security.ts';
import { setDesktopBridgeAdapter } from './index.ts';
import {
  DesktopBridgeUnavailableError,
  type DesktopToolBridgeAdapter,
  type DesktopToolId,
  type DesktopToolStatus,
  type GhostscriptCompressRequest,
  type GhostscriptCompressResult,
  type OfficeConvertResult,
  type OfficeEngineDownloadProgress,
  type OfficeToPdfRequest,
  type PdfToOfficeRequest,
  type PdfToOfficeTargetFormat,
} from './types.ts';
import { DESKTOP_TOOL_METADATA } from './webFallbackBridge.ts';

interface NativeCommandBytesResult {
  data: number[];
  toolVersion?: string;
}

const TARGET_MIME_MAP: Record<PdfToOfficeTargetFormat | 'pdf', string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
};

function stripExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx > 0 ? fileName.slice(0, idx) : fileName;
}

function classifyNativeInvokeError(tool: DesktopToolId, error: unknown): DesktopBridgeUnavailableError {
  const raw = error instanceof Error ? error.message : String(error);
  const meta = DESKTOP_TOOL_METADATA[tool];
  if (raw.includes('TOOL_NOT_INSTALLED')) {
    return new DesktopBridgeUnavailableError(
      'TOOL_NOT_INSTALLED',
      tool,
      `${meta.name} lokal belum terpasang di perangkat.`,
      meta.desktopInstallHint,
    );
  }
  return new DesktopBridgeUnavailableError(
    'EXECUTION_FAILED',
    tool,
    raw.replace(/^EXECUTION_FAILED:\s*/i, '') || `Gagal menjalankan ${meta.name} lokal.`,
    meta.desktopInstallHint,
  );
}

/**
 * Composes a native CLI security backend with an automatic fallback (qpdf-wasm).
 * - Uses native qpdf when available for high-speed processing on large files.
 * - Preserves PdfPasswordError (wrong password) without silently retrying.
 * - Automatically falls back to WASM if native qpdf is missing or fails to execute.
 */
export function createHybridSecurityBackend(
  nativeBackend: PdfSecurityBackend,
  fallbackBackend: PdfSecurityBackend,
): PdfSecurityBackend {
  return {
    async encrypt(input: Uint8Array, options: ProtectPdfOptions): Promise<Uint8Array> {
      try {
        return await nativeBackend.encrypt(input, options);
      } catch (error) {
        if (error instanceof PdfPasswordError) {
          throw error;
        }
        return fallbackBackend.encrypt(input, options);
      }
    },

    async decrypt(input: Uint8Array, password: string): Promise<Uint8Array> {
      try {
        return await nativeBackend.decrypt(input, password);
      } catch (error) {
        if (error instanceof PdfPasswordError) {
          throw error;
        }
        return fallbackBackend.decrypt(input, password);
      }
    },
  };
}

const tauriNativeQpdfBackend: PdfSecurityBackend = {
  async encrypt(input: Uint8Array, options: ProtectPdfOptions): Promise<Uint8Array> {
    const ownerPassword =
      options.ownerPassword && options.ownerPassword.length > 0
        ? options.ownerPassword
        : options.userPassword;

    try {
      const bytes = await invoke<number[]>('run_qpdf_encrypt', {
        inputBytes: Array.from(input),
        userPassword: options.userPassword,
        ownerPassword,
        allowPrinting: options.permissions?.allowPrinting ?? true,
        allowCopying: options.permissions?.allowCopying ?? true,
        allowModifying: options.permissions?.allowModifying ?? false,
      });
      return new Uint8Array(bytes);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('PASSWORD_REQUIRED')) {
        throw new PdfPasswordError(
          'PASSWORD_REQUIRED',
          'Dokumen sumber sudah terenkripsi. Buka kunci dokumen terlebih dahulu sebelum mengatur kata sandi baru.',
        );
      }
      throw error;
    }
  },

  async decrypt(input: Uint8Array, password: string): Promise<Uint8Array> {
    try {
      const bytes = await invoke<number[]>('run_qpdf_decrypt', {
        inputBytes: Array.from(input),
        password,
      });
      return new Uint8Array(bytes);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('INVALID_PASSWORD')) {
        throw new PdfPasswordError(
          'INVALID_PASSWORD',
          'Kata sandi salah. Periksa kembali huruf besar/kecil dan coba lagi.',
        );
      }
      throw error;
    }
  },
};

/**
 * Tauri v2 desktop bridge adapter backed by optional local CLI binaries
 * (Ghostscript, LibreOffice, qpdf) with graceful fallback when not installed.
 */
export const tauriRuntimeBridge: DesktopToolBridgeAdapter = {
  runtime: 'tauri',

  async getToolStatus(tool: DesktopToolId): Promise<DesktopToolStatus> {
    try {
      return await invoke<DesktopToolStatus>('detect_native_tool', { tool });
    } catch {
      const meta = DESKTOP_TOOL_METADATA[tool];
      return {
        tool,
        available: false,
        runtime: 'tauri',
        reason: meta.desktopInstallHint,
      };
    }
  },

  async getAllToolStatuses(): Promise<Record<DesktopToolId, DesktopToolStatus>> {
    try {
      const list = await invoke<DesktopToolStatus[]>('detect_all_native_tools');
      const map = new Map(list.map((item) => [item.tool, item]));
      return {
        ghostscript:
          map.get('ghostscript') ?? (await tauriRuntimeBridge.getToolStatus('ghostscript')),
        libreoffice:
          map.get('libreoffice') ?? (await tauriRuntimeBridge.getToolStatus('libreoffice')),
        qpdf: map.get('qpdf') ?? (await tauriRuntimeBridge.getToolStatus('qpdf')),
      };
    } catch {
      return {
        ghostscript: await tauriRuntimeBridge.getToolStatus('ghostscript'),
        libreoffice: await tauriRuntimeBridge.getToolStatus('libreoffice'),
        qpdf: await tauriRuntimeBridge.getToolStatus('qpdf'),
      };
    }
  },

  async compressWithGhostscript(
    request: GhostscriptCompressRequest,
  ): Promise<GhostscriptCompressResult> {
    try {
      const result = await invoke<NativeCommandBytesResult>('run_ghostscript_compress', {
        inputBytes: Array.from(request.data),
        preset: request.preset,
      });
      const data = new Uint8Array(result.data);
      const base = stripExtension(request.fileName) || 'dokumen';
      return {
        data,
        suggestedFileName: `${base}-gs-${request.preset}.pdf`,
        originalBytes: request.data.byteLength,
        compressedBytes: data.byteLength,
        toolVersion: result.toolVersion,
      };
    } catch (error) {
      throw classifyNativeInvokeError('ghostscript', error);
    }
  },

  async convertOfficeToPdf(request: OfficeToPdfRequest): Promise<OfficeConvertResult> {
    try {
      const result = await invoke<NativeCommandBytesResult>('run_libreoffice_convert', {
        inputBytes: Array.from(request.data),
        fileName: request.fileName,
        targetExt: 'pdf',
      });
      const data = new Uint8Array(result.data);
      const base = stripExtension(request.fileName) || 'dokumen';
      return {
        data,
        suggestedFileName: `${base}.pdf`,
        mimeType: TARGET_MIME_MAP.pdf,
        toolVersion: result.toolVersion,
      };
    } catch (error) {
      throw classifyNativeInvokeError('libreoffice', error);
    }
  },

  async convertPdfToOffice(request: PdfToOfficeRequest): Promise<OfficeConvertResult> {
    try {
      const result = await invoke<NativeCommandBytesResult>('run_libreoffice_convert', {
        inputBytes: Array.from(request.data),
        fileName: request.fileName,
        targetExt: request.targetFormat,
      });
      const data = new Uint8Array(result.data);
      const base = stripExtension(request.fileName) || 'dokumen';
      return {
        data,
        suggestedFileName: `${base}.${request.targetFormat}`,
        mimeType: TARGET_MIME_MAP[request.targetFormat],
        toolVersion: result.toolVersion,
      };
    } catch (error) {
      throw classifyNativeInvokeError('libreoffice', error);
    }
  },

  async downloadOfficeEngine(
    onProgress?: (progress: OfficeEngineDownloadProgress) => void,
  ): Promise<DesktopToolStatus> {
    let unlisten: (() => void) | null = null;
    if (onProgress) {
      unlisten = await listen<OfficeEngineDownloadProgress>(
        'office-engine-download-progress',
        (event) => {
          onProgress(event.payload);
        },
      );
    }
    try {
      return await invoke<DesktopToolStatus>('download_office_engine');
    } finally {
      unlisten?.();
    }
  },

  async cancelOfficeEngineDownload(): Promise<void> {
    await invoke('cancel_office_engine_download');
  },
};

/**
 * Detects Tauri v2 at application startup and wires native FileAdapter,
 * DesktopToolBridgeAdapter, hybrid native->WASM qpdf security backend, and offline OCR assets.
 * Safe no-op in browser and Node/Vitest environments.
 */
export function initDesktopRuntime(): boolean {
  if (!isTauri()) {
    return false;
  }

  setFileAdapter(tauriFileAdapter);
  setDesktopBridgeAdapter(tauriRuntimeBridge);
  setPdfSecurityBackend(
    createHybridSecurityBackend(tauriNativeQpdfBackend, getWasmSecurityBackend()),
  );
  setOcrAssetConfig({ offlineOnly: true });
  return true;
}

export async function minimizeDesktopWindow(): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().minimize();
}

export async function isDesktopWindowMaximized(): Promise<boolean> {
  if (!isTauri()) return false;
  return getCurrentWindow().isMaximized();
}

export async function toggleMaximizeDesktopWindow(): Promise<boolean> {
  if (!isTauri()) return false;
  const win = getCurrentWindow();
  await win.toggleMaximize();
  return win.isMaximized();
}

export async function subscribeDesktopWindowMaximized(
  onChange: (isMaximized: boolean) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const win = getCurrentWindow();
  onChange(await win.isMaximized());
  const unlisten = await win.onResized(async () => {
    try {
      onChange(await win.isMaximized());
    } catch {
      // Ignore resize race while window is closing.
    }
  });
  return unlisten;
}

export async function closeDesktopWindow(): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().close();
}

export async function getStartupFilePaths(): Promise<string[]> {
  if (!isTauri()) return [];
  try {
    return await invoke<string[]>('get_startup_file_paths');
  } catch {
    return [];
  }
}
