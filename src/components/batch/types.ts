export type BatchItemStatus =
  | 'queued'
  | 'processing'
  | 'done'
  | 'failed'
  | 'locked'
  | 'canceled';

export interface BatchOutputFile {
  fileName: string;
  mimeType: string;
  data: Uint8Array;
  /** True when the output file is a PDF and can be opened directly in Leaf PDF Viewer */
  isPdf?: boolean;
  pageCount?: number;
}

export interface BatchQueueItem<TMeta = unknown> {
  id: string;
  name: string;
  size: number;
  data: Uint8Array;
  path?: string;
  location?: string;
  status: BatchItemStatus;
  progressPercent: number;
  progressLabel?: string;
  errorMessage?: string;
  /** Secondary result display in the Size/Output column, e.g. "620 KB" or "12 pp · PNG" */
  resultSummary?: string;
  /** Optional accent highlight appended to resultSummary, e.g. "(-74%)" */
  resultHighlight?: string;
  output?: BatchOutputFile;
  meta?: TMeta;
}

export const LARGE_FILE_WARNING_BYTES = 100 * 1024 * 1024; // 100 MB per UX_RULES.md Section 4

export function createBatchItemId(prefix = 'batch'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Applies an automatic filename suffix (e.g. "_compressed") to prevent overwriting originals.
 */
export function applyOutputFileSuffix(
  sourceName: string,
  suffix: string,
  targetExtension: string,
): string {
  const cleanBase = sourceName.replace(/\.[^.]+$/, '').trim() || 'dokumen';
  const cleanSuffix = suffix.trim().replace(/[<>:"/\\|?*]+/g, '');
  const cleanExt = targetExtension.replace(/^\./, '').toLowerCase();
  return `${cleanBase}${cleanSuffix}.${cleanExt}`;
}
