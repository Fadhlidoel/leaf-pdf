import type { LoggerMessage, Worker as TesseractWorker, WorkerOptions } from 'tesseract.js';
import type { OcrLanguageCode } from '../scan/ocr.ts';

export type OcrModelCode = 'ind' | 'eng';

export interface OcrAssetConfig {
  /** Base path for local tesseract.js worker script (e.g. '/ocr/worker.min.js') */
  workerPath: string;
  /** Directory path containing local tesseract-core*.wasm/.js files */
  corePath: string;
  /** Directory path containing local <lang>.traineddata.gz files */
  langPath: string;
  /** Whether traineddata files under langPath are gzipped (.traineddata.gz) */
  gzip: boolean;
  /** Cache strategy for tesseract.js ('write' persists to IndexedDB, 'none' skips duplicate cache) */
  cacheMethod: 'write' | 'readOnly' | 'refresh' | 'none';
  /**
   * When true (recommended for Tauri v2 strict CSP), never fall back to remote CDNs.
   * Missing local assets will throw an actionable offline error instead.
   */
  offlineOnly: boolean;
}

export interface LocalOcrAssetStatus {
  workerAvailable: boolean;
  availableModels: Record<OcrModelCode, boolean>;
  allModelsReady: boolean;
}

const DEFAULT_OCR_ASSET_CONFIG: OcrAssetConfig = {
  workerPath: '/ocr/worker.min.js',
  corePath: '/ocr/core',
  langPath: '/ocr/tessdata',
  gzip: true,
  cacheMethod: 'write',
  offlineOnly: false,
};

let activeOcrAssetConfig: OcrAssetConfig = { ...DEFAULT_OCR_ASSET_CONFIG };
let cachedProbeResult: LocalOcrAssetStatus | null = null;

export function getOcrAssetConfig(): OcrAssetConfig {
  return { ...activeOcrAssetConfig };
}

/**
 * Allows desktop wrappers (e.g. Tauri v2) or tests to override local OCR asset paths
 * and enforce strict offline-only mode without remote CDN fallback.
 */
export function setOcrAssetConfig(patch: Partial<OcrAssetConfig>): void {
  activeOcrAssetConfig = {
    ...activeOcrAssetConfig,
    ...patch,
  };
  cachedProbeResult = null;
}

export function resetOcrAssetConfig(): void {
  activeOcrAssetConfig = { ...DEFAULT_OCR_ASSET_CONFIG };
  cachedProbeResult = null;
}

export function resolveOcrModelCodes(language: OcrLanguageCode): OcrModelCode[] {
  if (language === 'ind') return ['ind'];
  if (language === 'eng') return ['eng'];
  return ['ind', 'eng'];
}

export function buildTrainedDataUrl(
  modelCode: OcrModelCode,
  config: OcrAssetConfig = activeOcrAssetConfig,
): string {
  const base = config.langPath.replace(/\/+$/, '');
  const ext = config.gzip ? 'traineddata.gz' : 'traineddata';
  return `${base}/${modelCode}.${ext}`;
}

async function probeLocalAssetUrl(url: string): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  try {
    const res = await fetch(url, { method: 'HEAD' });
    if (!res.ok) return false;
    // Vite dev server returns text/html (index.html SPA fallback) for missing files
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/html')) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Probes whether bundled local OCR runtime and traineddata assets are served from the app bundle.
 */
export async function probeLocalOcrAssets(forceRefresh = false): Promise<LocalOcrAssetStatus> {
  if (cachedProbeResult && !forceRefresh) {
    return cachedProbeResult;
  }

  const config = activeOcrAssetConfig;
  const [workerAvailable, engAvailable, indAvailable] = await Promise.all([
    probeLocalAssetUrl(config.workerPath),
    probeLocalAssetUrl(buildTrainedDataUrl('eng', config)),
    probeLocalAssetUrl(buildTrainedDataUrl('ind', config)),
  ]);

  const status: LocalOcrAssetStatus = {
    workerAvailable,
    availableModels: {
      eng: engAvailable,
      ind: indAvailable,
    },
    allModelsReady: workerAvailable && engAvailable && indAvailable,
  };
  cachedProbeResult = status;
  return status;
}

/**
 * Resolves tesseract.js WorkerOptions preferring local bundled offline assets
 * so OCR runs 100% offline under strict Tauri v2 CSP without external CDN requests.
 */
export async function resolveTesseractWorkerOptions(
  language: OcrLanguageCode,
  logger?: (message: LoggerMessage) => void,
): Promise<{
  modelCodes: OcrModelCode[];
  workerOptions: Partial<WorkerOptions>;
  usingLocalAssets: boolean;
}> {
  const config = activeOcrAssetConfig;
  const modelCodes = resolveOcrModelCodes(language);
  const status = await probeLocalOcrAssets();
  const modelsLocallyAvailable =
    status.workerAvailable && modelCodes.every((code) => status.availableModels[code]);

  if (modelsLocallyAvailable) {
    return {
      modelCodes,
      usingLocalAssets: true,
      workerOptions: {
        workerPath: config.workerPath,
        corePath: config.corePath,
        langPath: config.langPath,
        gzip: config.gzip,
        workerBlobURL: false,
        cacheMethod: config.cacheMethod,
        ...(logger ? { logger } : {}),
      },
    };
  }

  if (config.offlineOnly) {
    const missing = modelCodes.filter((code) => !status.availableModels[code]);
    throw new Error(
      `Aset OCR offline lokal belum lengkap (${missing.length > 0 ? missing.join(', ') : 'modul pemroses'}). Jalankan "pnpm ocr:sync-assets" atau pasang paket bahasa lokal.`,
    );
  }

  return {
    modelCodes,
    usingLocalAssets: false,
    workerOptions: {
      cacheMethod: config.cacheMethod,
      ...(logger ? { logger } : {}),
    },
  };
}

/**
 * Centralized offline-first Tesseract worker factory shared by PDF OCR and Scan OCR.
 */
export async function createOfflineTesseractWorker(
  language: OcrLanguageCode,
  options?: {
    logger?: (message: LoggerMessage) => void;
  },
): Promise<{ worker: TesseractWorker; usingLocalAssets: boolean; modelCodes: OcrModelCode[] }> {
  const { modelCodes, workerOptions, usingLocalAssets } = await resolveTesseractWorkerOptions(
    language,
    options?.logger,
  );
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(modelCodes, 1, workerOptions);
  return { worker, usingLocalAssets, modelCodes };
}
