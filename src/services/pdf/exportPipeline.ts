import { fileService } from '../file';
import { normalizePdfFileName } from './merge.ts';
import { hasPdfSignature } from './validate.ts';

export type ExportStage = 'preparing' | 'building' | 'saving' | 'done';

export interface ExportProgress {
  stage: ExportStage;
  percent: number;
  label: string;
}

export interface RunPdfExportOptions {
  fileName: string;
  fallbackFileName?: string;
  build: (reportProgress: (percent: number, label: string) => void) => Promise<Uint8Array>;
  onProgress?: (progress: ExportProgress) => void;
}

export interface RunPdfExportResult {
  fileName: string;
  data: Uint8Array;
  byteLength: number;
}

/**
 * Unified non-destructive PDF export pipeline.
 * Builds a fresh PDF byte stream, validates its PDF signature, and saves it via FileAdapter.
 */
export async function runPdfExportPipeline({
  fileName,
  fallbackFileName = 'dokumen-baru.pdf',
  build,
  onProgress,
}: RunPdfExportOptions): Promise<RunPdfExportResult> {
  const safeName = normalizePdfFileName(fileName, fallbackFileName);

  onProgress?.({
    stage: 'preparing',
    percent: 10,
    label: 'Menyiapkan dokumen PDF...',
  });

  const data = await build((rawPercent, label) => {
    const clamped = Math.min(85, Math.max(15, Math.round(rawPercent)));
    onProgress?.({
      stage: 'building',
      percent: clamped,
      label,
    });
  });

  if (data.byteLength === 0 || !hasPdfSignature(data)) {
    throw new Error('Hasil ekspor tidak memiliki struktur PDF yang valid.');
  }

  onProgress?.({
    stage: 'saving',
    percent: 92,
    label: `Menyimpan "${safeName}"...`,
  });

  await fileService.saveFile(data, {
    defaultName: safeName,
    mimeType: 'application/pdf',
  });

  onProgress?.({
    stage: 'done',
    percent: 100,
    label: 'File PDF berhasil disimpan.',
  });

  return {
    fileName: safeName,
    data,
    byteLength: data.byteLength,
  };
}
