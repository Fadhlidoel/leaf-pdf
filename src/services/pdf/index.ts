import { inspectPdfBytes } from './inspect.ts';
import { createSamplePdf } from './sample.ts';
import { PDF_WORKER_SRC } from './worker.ts';
import type { PdfSmokeResult } from './types.ts';

export {
  exportAnnotatedPdf,
  hexToPdfRgb,
  mapVisualPointToPdf,
  mapVisualRectToPdf,
} from './annotate.ts';
export {
  buildSuggestedCompressedFileName,
  COMPRESSION_PRESET_LIST,
  COMPRESSION_PRESETS,
  compressPdfDocument,
  computeCompressionSavings,
  estimatePdfCompression,
  pickSamplePageNumbers,
} from './compress.ts';
export {
  buildPdfImagesZipFileName,
  buildPdfPageImageFileName,
  buildSuggestedImagePdfFileName,
  computeImagePdfPageLayout,
  convertImagesToPdf,
  convertPdfPagesToImages,
  detectImageFormat,
  extractPdfTextDocument,
  getImageMimeType,
  MARGIN_PT_MAP,
  packageImagesAsZip,
  readImageDimensions,
  renderPdfPageToImage,
  validateImageFile,
} from './convert.ts';
export { createSamplePdf } from './sample.ts';
export {
  getPdfDocumentPageMetrics,
  getPdfPageDimensions,
  isRenderCancelledError,
  openPdfDocument,
} from './document.ts';
export { runPdfExportPipeline } from './exportPipeline.ts';
export { inspectPdfBytes, isPdfPasswordError } from './inspect.ts';
export {
  buildSuggestedMergeFileName,
  mergePdfDocuments,
  mergePdfPageSpecs,
  normalizePdfFileName,
} from './merge.ts';
export {
  applyPageOrganization,
  buildOrganizedPdfFileName,
  createInitialPageOrder,
  hasPageOrganizationChanges,
  normalizeRotation,
} from './organize.ts';
export {
  buildProtectedPdfFileName,
  buildUnlockedPdfFileName,
  PdfPasswordError,
  protectPdfDocument,
  setPdfSecurityBackend,
  unlockPdfDocument,
} from './security.ts';
export { searchPdfDocument } from './search.ts';
export {
  buildSuggestedExtractFileName,
  extractPdfPages,
  formatPageNumbersAsRange,
  parsePageRangeInput,
  parseSplitRangeGroups,
  splitPdfByGroups,
  splitPdfToSinglePages,
} from './split.ts';
export { hasPdfSignature, validatePdfFile } from './validate.ts';
export {
  computeWatermarkPlacements,
  createDefaultImageWatermark,
  createDefaultTextWatermark,
  drawWatermarkOnPdfPage,
  isWatermarkRenderable,
  prepareWatermarkEmbedCache,
  resolveWatermarkTargetPages,
} from './watermark.ts';
export { createStoreZip } from './zip.ts';
export { PDF_WORKER_SRC } from './worker.ts';
export type {
  PDFDocumentProxy,
  PDFPageProxy,
  PdfDocumentPageMetrics,
  PdfDocumentSession,
  PdfPageDimensions,
  RenderTask,
} from './document.ts';
export type {
  PdfEncryptionPermissions,
  PdfSecurityBackend,
  ProtectPdfOptions,
  ProtectPdfResult,
  UnlockPdfResult,
} from './security.ts';
export type {
  PdfMatchRect,
  PdfPageTextCache,
  PdfSearchMatch,
} from './search.ts';
export type {
  DrawAnnotation,
  HighlightAnnotation,
  ImageAnnotation,
  NormalizedPoint,
  PdfAnnotation,
  PdfMappedRect,
  PdfPoint,
  SignatureAnnotation,
  TextAlign,
  TextAnnotation,
  TextFontFamily,
} from './annotate.ts';
export type {
  ExportProgress,
  ExportStage,
  RunPdfExportOptions,
  RunPdfExportResult,
} from './exportPipeline.ts';
export type { PdfDocumentInfo, PdfSmokeResult } from './types.ts';
export type { MergePageSpec, MergePdfResult, MergePdfSource } from './merge.ts';
export type {
  OrganizedPageSpec,
  OrganizePdfResult,
  OrganizePdfSource,
  PageRotationDelta,
} from './organize.ts';
export type {
  ExtractPdfResult,
  PageRangeParseResult,
  SinglePageSplitFile,
  SplitGroupResult,
  SplitGroupSpec,
  SplitPdfSource,
  SplitRangeGroupsResult,
} from './split.ts';
export type {
  CompressionEstimate,
  CompressionPreset,
  CompressionPresetId,
  CompressionProgress,
  CompressPdfResult,
} from './compress.ts';
export type {
  ImageToPdfMargin,
  ImageToPdfOptions,
  ImageToPdfOrientation,
  ImageToPdfPageSize,
  ImageToPdfResult,
  ImageToPdfSource,
  ImageValidationOutcome,
  PdfImageOutputFormat,
  PdfToImageOptions,
  PdfToImageProgress,
  PdfToTextResult,
  RenderedPdfPageImage,
  SupportedImageFormat,
} from './convert.ts';
export type { PdfValidationOutcome } from './validate.ts';
export type {
  PdfWatermarkConfig,
  WatermarkEmbedCache,
  WatermarkImageAsset,
  WatermarkKind,
  WatermarkPageMode,
  WatermarkPlacement,
  WatermarkPosition,
  WatermarkTargetPagesResult,
} from './watermark.ts';
export type { ZipEntryInput } from './zip.ts';

/**
 * End-to-end smoke loader: creates a sample PDF via pdf-lib and parses it via pdfjs-dist.
 */
export async function runPdfSmokeTest(): Promise<PdfSmokeResult> {
  const bytes = await createSamplePdf('Leaf PDF Smoke Test');
  const info = await inspectPdfBytes(bytes);

  return {
    ...info,
    byteLength: bytes.byteLength,
    workerSrc: PDF_WORKER_SRC,
  };
}
