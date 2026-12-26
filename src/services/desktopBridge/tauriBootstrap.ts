import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { setFileAdapter } from '../file/index.ts';
import { tauriFileAdapter } from '../file/tauriFileAdapter.ts';
import { setOcrAssetConfig } from '../ocr/ocrAssets.ts';
import { setDesktopBridgeAdapter } from './index.ts';
import {
  DesktopBridgeUnavailableError,
  type DesktopToolBridgeAdapter,
  type DesktopToolId,
  type DesktopToolStatus,
} from './types.ts';
import { DESKTOP_TOOL_METADATA } from './webFallbackBridge.ts';

function buildPendingCliError(tool: DesktopToolId): DesktopBridgeUnavailableError {
  const meta = DESKTOP_TOOL_METADATA[tool];
  return new DesktopBridgeUnavailableError(
    'TOOL_NOT_INSTALLED',
    tool,
    `${meta.name} lokal belum terdeteksi atau integrasi CLI belum diaktifkan.`,
    meta.desktopInstallHint,
  );
}

function buildPendingDesktopToolStatus(tool: DesktopToolId): DesktopToolStatus {
  const meta = DESKTOP_TOOL_METADATA[tool];
  return {
    tool,
    available: false,
    runtime: 'tauri',
    reason: `Integrasi CLI ${meta.name} lokal tersedia pada pembaruan berikutnya. Gunakan engine offline bawaan untuk saat ini.`,
  };
}

/**
 * Initial Tauri v2 desktop bridge adapter.
 * Signals native desktop runtime (`runtime: 'tauri'`) so the UI enables native window controls
 * and desktop terminology; optional local CLI tools (Ghostscript/LibreOffice/qpdf) will be wired
 * in leafpdf-da0.2.
 */
export const tauriRuntimeBridge: DesktopToolBridgeAdapter = {
  runtime: 'tauri',

  async getToolStatus(tool: DesktopToolId): Promise<DesktopToolStatus> {
    return buildPendingDesktopToolStatus(tool);
  },

  async getAllToolStatuses(): Promise<Record<DesktopToolId, DesktopToolStatus>> {
    return {
      ghostscript: buildPendingDesktopToolStatus('ghostscript'),
      libreoffice: buildPendingDesktopToolStatus('libreoffice'),
      qpdf: buildPendingDesktopToolStatus('qpdf'),
    };
  },

  async compressWithGhostscript() {
    throw buildPendingCliError('ghostscript');
  },

  async convertOfficeToPdf() {
    throw buildPendingCliError('libreoffice');
  },

  async convertPdfToOffice() {
    throw buildPendingCliError('libreoffice');
  },
};

/**
 * Detects Tauri v2 at application startup and wires native FileAdapter,
 * DesktopToolBridgeAdapter, and strict offline OCR assets.
 * Safe no-op in browser and Node/Vitest environments.
 */
export function initDesktopRuntime(): boolean {
  if (!isTauri()) {
    return false;
  }

  setFileAdapter(tauriFileAdapter);
  setDesktopBridgeAdapter(tauriRuntimeBridge);
  setOcrAssetConfig({ offlineOnly: true });
  return true;
}

export async function minimizeDesktopWindow(): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeDesktopWindow(): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().toggleMaximize();
}

export async function closeDesktopWindow(): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().close();
}
