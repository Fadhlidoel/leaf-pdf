import type { DesktopToolBridgeAdapter, DesktopToolId, DesktopToolStatus } from './types.ts';
import { webFallbackBridge } from './webFallbackBridge.ts';

let activeBridge: DesktopToolBridgeAdapter = webFallbackBridge;

export function getDesktopBridge(): DesktopToolBridgeAdapter {
  return activeBridge;
}

/**
 * Registers a native desktop adapter (e.g. Tauri v2 `invoke()` bridge in Fase 6).
 */
export function setDesktopBridgeAdapter(adapter: DesktopToolBridgeAdapter): void {
  activeBridge = adapter;
}

export async function getDesktopToolStatus(tool: DesktopToolId): Promise<DesktopToolStatus> {
  return activeBridge.getToolStatus(tool);
}

export { DESKTOP_TOOL_METADATA, webFallbackBridge } from './webFallbackBridge.ts';
export type { DesktopToolMetadata } from './webFallbackBridge.ts';
export { DesktopBridgeUnavailableError } from './types.ts';
export type {
  DesktopBridgeErrorCode,
  DesktopRuntimeMode,
  DesktopToolBridgeAdapter,
  DesktopToolId,
  DesktopToolStatus,
  GhostscriptCompressRequest,
  GhostscriptCompressResult,
  GhostscriptPreset,
  OfficeConvertResult,
  OfficeDocumentFormat,
  OfficeEngineDownloadProgress,
  OfficeEngineDownloadStage,
  OfficeEngineKind,
  OfficeToPdfRequest,
  PdfToOfficeRequest,
  PdfToOfficeTargetFormat,
} from './types.ts';
