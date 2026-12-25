import { renderScanPageAsBlob } from './filters.ts';
import type { ScanPageItem } from './types.ts';

export type OcrLanguageCode = 'ind+eng' | 'ind' | 'eng';

export interface OcrLanguageOption {
  code: OcrLanguageCode;
  label: string;
  shortLabel: string;
  description: string;
  modelCodes: ('ind' | 'eng')[];
}

export const OCR_LANGUAGE_OPTIONS: readonly OcrLanguageOption[] = [
  {
    code: 'ind+eng',
    label: 'Indonesia + Inggris',
    shortLabel: 'IND + ENG',
    description: 'Disarankan untuk dokumen Indonesia yang memuat istilah Inggris.',
    modelCodes: ['ind', 'eng'],
  },
  {
    code: 'ind',
    label: 'Bahasa Indonesia',
    shortLabel: 'IND',
    description: 'Model pre-trained Bahasa Indonesia (unduhan lebih ringan).',
    modelCodes: ['ind'],
  },
  {
    code: 'eng',
    label: 'English',
    shortLabel: 'ENG',
    description: 'Model pre-trained Bahasa Inggris.',
    modelCodes: ['eng'],
  },
];

export interface OcrProgressUpdate {
  stage: 'loading-engine' | 'loading-model' | 'recognizing' | 'done';
  currentPage: number;
  totalPages: number;
  percent: number;
  label: string;
}

export interface PageOcrResult {
  pageId: string;
  pageName: string;
  language: OcrLanguageCode;
  text: string;
  confidence: number;
  wordCount: number;
  elapsedMs: number;
  extractedAt: number;
}

const OCR_CACHE_STORAGE_KEY = 'leafpdf:ocr-cached-models:v1';

export function getCachedOcrModelCodes(): ('ind' | 'eng')[] {
  try {
    const raw = window.localStorage.getItem(OCR_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c): c is 'ind' | 'eng' => c === 'ind' || c === 'eng');
  } catch {
    return [];
  }
}

function recordCachedOcrModelCodes(codes: ('ind' | 'eng')[]): void {
  try {
    const existing = new Set(getCachedOcrModelCodes());
    for (const code of codes) {
      existing.add(code);
    }
    window.localStorage.setItem(OCR_CACHE_STORAGE_KEY, JSON.stringify(Array.from(existing)));
  } catch {
    // Storage quota or private browsing should never block OCR
  }
}

export function isOcrLanguageCachedLocally(language: OcrLanguageCode): boolean {
  const cached = new Set(getCachedOcrModelCodes());
  const option = OCR_LANGUAGE_OPTIONS.find((opt) => opt.code === language);
  if (!option) return false;
  return option.modelCodes.every((code) => cached.has(code));
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function formatCombinedOcrText(
  pages: ScanPageItem[],
  resultsByPageId: Record<string, PageOcrResult>,
): string {
  const sections: string[] = [];
  pages.forEach((page, index) => {
    const res = resultsByPageId[page.id];
    if (!res) return;
    if (pages.length > 1) {
      sections.push(`--- Halaman ${index + 1}: ${page.name} ---\n${res.text.trim()}`);
    } else {
      sections.push(res.text.trim());
    }
  });
  return sections.join('\n\n').trim();
}

function translateTesseractStatus(
  status: string,
  pageIndex: number,
  totalPages: number,
): { stage: OcrProgressUpdate['stage']; label: string } {
  const lower = status.toLowerCase();
  if (lower.includes('loading tesseract') || lower.includes('initializing tesseract')) {
    return { stage: 'loading-engine', label: 'Memuat engine OCR (WebAssembly)...' };
  }
  if (lower.includes('loading language') || lower.includes('initializing api')) {
    return { stage: 'loading-model', label: 'Memuat / menyimpan cache model bahasa...' };
  }
  if (lower.includes('recognizing text')) {
    return {
      stage: 'recognizing',
      label: `Mengenali teks halaman ${pageIndex + 1} dari ${totalPages}...`,
    };
  }
  return { stage: 'loading-engine', label: 'Menyiapkan OCR...' };
}

/**
 * Lazy-loads tesseract.js ONLY when invoked, runs pre-trained OCR (ind/eng)
 * on one or more scan pages (using their cropped + filtered output),
 * and caches traineddata locally in browser storage for offline reuse.
 */
export async function runOcrOnScanPages(
  pages: ScanPageItem[],
  language: OcrLanguageCode,
  onProgress?: (update: OcrProgressUpdate) => void,
  signal?: AbortSignal,
): Promise<PageOcrResult[]> {
  if (pages.length === 0) {
    throw new Error('Tidak ada halaman scan untuk diproses OCR.');
  }

  const totalPages = pages.length;
  let activePageIndex = 0;

  onProgress?.({
    stage: 'loading-engine',
    currentPage: 1,
    totalPages,
    percent: 4,
    label: 'Memuat modul OCR (lazy-load)...',
  });

  // Dynamic import keeps tesseract.js completely out of the initial app bundle
  const { createWorker } = await import('tesseract.js');

  if (signal?.aborted) {
    throw new DOMException('OCR dibatalkan.', 'AbortError');
  }

  const langOption =
    OCR_LANGUAGE_OPTIONS.find((opt) => opt.code === language) ?? OCR_LANGUAGE_OPTIONS[0];

  const worker = await createWorker(langOption.modelCodes, 1, {
    // Persist .traineddata locally in IndexedDB so subsequent runs work offline
    cacheMethod: 'write',
    logger: (msg) => {
      if (signal?.aborted) return;
      const mapped = translateTesseractStatus(msg.status || '', activePageIndex, totalPages);
      const rawProgress = typeof msg.progress === 'number' ? msg.progress : 0;

      let percent = 10;
      if (mapped.stage === 'loading-engine') {
        percent = Math.round(5 + rawProgress * 15);
      } else if (mapped.stage === 'loading-model') {
        percent = Math.round(20 + rawProgress * 20);
      } else if (mapped.stage === 'recognizing') {
        const pageSlice = 58 / totalPages;
        percent = Math.round(40 + activePageIndex * pageSlice + rawProgress * pageSlice);
      }

      onProgress?.({
        stage: mapped.stage,
        currentPage: activePageIndex + 1,
        totalPages,
        percent: Math.min(98, Math.max(4, percent)),
        label: mapped.label,
      });
    },
  });

  const handleAbort = () => {
    void worker.terminate();
  };
  signal?.addEventListener('abort', handleAbort, { once: true });

  try {
    // Model initialized cleanly -> record offline availability for this browser
    recordCachedOcrModelCodes(langOption.modelCodes);

    const results: PageOcrResult[] = [];
    for (let i = 0; i < totalPages; i += 1) {
      if (signal?.aborted) {
        throw new DOMException('OCR dibatalkan.', 'AbortError');
      }

      activePageIndex = i;
      const page = pages[i];
      const startedAt = performance.now();

      onProgress?.({
        stage: 'recognizing',
        currentPage: i + 1,
        totalPages,
        percent: Math.round(40 + (i / totalPages) * 58),
        label: `Mengenali teks halaman ${i + 1} dari ${totalPages}...`,
      });

      const imageBlob = await renderScanPageAsBlob(page, 2000);
      if (signal?.aborted) {
        throw new DOMException('OCR dibatalkan.', 'AbortError');
      }

      const recognized = await worker.recognize(imageBlob);
      const text = (recognized.data.text || '').trim();
      const confidence = Math.round(recognized.data.confidence || 0);

      results.push({
        pageId: page.id,
        pageName: page.name,
        language,
        text,
        confidence,
        wordCount: countWords(text),
        elapsedMs: Math.round(performance.now() - startedAt),
        extractedAt: Date.now(),
      });
    }

    onProgress?.({
      stage: 'done',
      currentPage: totalPages,
      totalPages,
      percent: 100,
      label: 'Ekstraksi teks OCR selesai.',
    });

    return results;
  } catch (error) {
    if (signal?.aborted) {
      throw new DOMException('OCR dibatalkan.', 'AbortError');
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error(
        'Model bahasa OCR belum tersimpan lokal dan perangkat sedang offline. Sambungkan internet sekali untuk mengunduh model bahasa, setelah itu OCR dapat digunakan offline.',
        { cause: error },
      );
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', handleAbort);
    await worker.terminate();
  }
}
