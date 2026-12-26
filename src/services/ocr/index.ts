export {
  buildTrainedDataUrl,
  createOfflineTesseractWorker,
  getOcrAssetConfig,
  probeLocalOcrAssets,
  resetOcrAssetConfig,
  resolveOcrModelCodes,
  resolveTesseractWorkerOptions,
  setOcrAssetConfig,
  type LocalOcrAssetStatus,
  type OcrAssetConfig,
  type OcrModelCode,
} from './ocrAssets.ts';
export {
  runPdfOcr,
  type PdfOcrOptions,
  type PdfOcrOutputMode,
  type PdfOcrProgress,
  type PdfOcrResult,
} from './pdfOcr.ts';
