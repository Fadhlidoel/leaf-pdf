import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileSearch,
  HardDrive,
  Info,
  Loader2,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '../../components';
import { fileService } from '../../services/file';
import {
  BUILT_IN_SCAN_FILTER_PRESETS,
  countWords,
  formatCombinedOcrText,
  isOcrLanguageCachedLocally,
  OCR_LANGUAGE_OPTIONS,
  runOcrOnScanPages,
  type OcrLanguageCode,
  type OcrProgressUpdate,
  type PageOcrResult,
  type ScanPageItem,
} from '../../services/scan';

interface OcrPanelProps {
  pages: ScanPageItem[];
  activePageId: string;
  onSelectPage: (id: string) => void;
  onBackToFilter: () => void;
}

type OcrScope = 'current' | 'all';
type TextViewMode = 'page' | 'combined';

export function OcrPanel({
  pages,
  activePageId,
  onSelectPage,
  onBackToFilter,
}: OcrPanelProps) {
  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [language, setLanguage] = useState<OcrLanguageCode>('ind+eng');
  const [scope, setScope] = useState<OcrScope>('current');
  const [textViewMode, setTextViewMode] = useState<TextViewMode>('page');
  const [resultsByPageId, setResultsByPageId] = useState<Record<string, PageOcrResult>>({});
  const [cacheVersion, setCacheVersion] = useState(0);

  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<OcrProgressUpdate | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedState, setCopiedState] = useState(false);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const activeIndex = Math.max(
    0,
    pages.findIndex((p) => p.id === activePageId),
  );
  const activePage = pages[activeIndex] ?? pages[0];
  const activeResult = resultsByPageId[activePage.id] ?? null;

  const isSelectedLangCached = useMemo(() => {
    void cacheVersion;
    return isOcrLanguageCachedLocally(language);
  }, [cacheVersion, language]);

  const completedOcrCount = useMemo(
    () => pages.filter((p) => Boolean(resultsByPageId[p.id])).length,
    [pages, resultsByPageId],
  );

  const combinedText = useMemo(
    () => formatCombinedOcrText(pages, resultsByPageId),
    [pages, resultsByPageId],
  );

  const displayedText =
    textViewMode === 'combined' && pages.length > 1
      ? combinedText
      : (activeResult?.text ?? '');

  const activeFilterLabel =
    BUILT_IN_SCAN_FILTER_PRESETS.find((p) => p.id === activePage.filterPresetId)?.label ?? 'Asli';

  const handleRunOcr = useCallback(async () => {
    if (isRunning || pages.length === 0) return;

    const targets = scope === 'all' ? pages : [activePage];
    setErrorMessage(null);
    setCopiedState(false);
    setIsRunning(true);
    setProgress({
      stage: 'loading-engine',
      currentPage: 1,
      totalPages: targets.length,
      percent: 4,
      label: 'Memuat modul OCR (lazy-load)...',
    });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const results = await runOcrOnScanPages(
        targets,
        language,
        (update) => setProgress(update),
        controller.signal,
      );

      setResultsByPageId((prev) => {
        const next = { ...prev };
        for (const res of results) {
          next[res.pageId] = res;
        }
        return next;
      });
      setCacheVersion((v) => v + 1);

      if (scope === 'all' && targets.length > 1) {
        setTextViewMode('combined');
      } else {
        setTextViewMode('page');
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setErrorMessage('Proses OCR dibatalkan.');
      } else {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Gagal menjalankan OCR pada halaman scan. Silakan coba lagi.',
        );
      }
    } finally {
      abortRef.current = null;
      setIsRunning(false);
    }
  }, [activePage, isRunning, language, pages, scope]);

  const handleCancelOcr = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleEditPageText = useCallback(
    (nextText: string) => {
      if (textViewMode !== 'page') return;
      setResultsByPageId((prev) => {
        const existing = prev[activePage.id];
        if (!existing) return prev;
        return {
          ...prev,
          [activePage.id]: {
            ...existing,
            text: nextText,
            wordCount: countWords(nextText),
          },
        };
      });
    },
    [activePage.id, textViewMode],
  );

  const handleCopyText = useCallback(async () => {
    if (!displayedText.trim()) return;
    try {
      await navigator.clipboard.writeText(displayedText);
      setCopiedState(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedState(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      setErrorMessage('Gagal menyalin teks ke clipboard. Kamu bisa menyalin langsung dari kotak teks.');
    }
  }, [displayedText]);

  const handleDownloadTxt = useCallback(async () => {
    if (!displayedText.trim()) return;
    const baseName =
      textViewMode === 'combined' && pages.length > 1
        ? 'hasil-ocr-semua-halaman.txt'
        : `${activePage.name.replace(/\.[^.]+$/, '') || 'halaman'}-ocr.txt`;

    try {
      const encoded = new TextEncoder().encode(displayedText);
      await fileService.saveFile(encoded, {
        defaultName: baseName,
        mimeType: 'text/plain;charset=utf-8',
      });
    } catch {
      setErrorMessage('Gagal menyimpan file teks hasil OCR.');
    }
  }, [activePage.name, displayedText, pages.length, textViewMode]);

  const previewImageUrl =
    activePage.isCropped && activePage.croppedPreviewUrl
      ? activePage.croppedPreviewUrl
      : activePage.previewUrl;
  const needsCssRotation = !(activePage.isCropped && activePage.croppedPreviewUrl);
  const isQuarterTurn =
    needsCssRotation && (activePage.rotation === 90 || activePage.rotation === 270);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.2fr_0.8fr]">
      {/* Left Column: OCR Controls & Extracted Text Output */}
      <div className="flex flex-col gap-4">
        {/* OCR Configuration & Run Card */}
        <section
          aria-labelledby="ocr-settings-heading"
          className="space-y-4 rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSearch className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 id="ocr-settings-heading" className="text-sm font-semibold text-text">
                Ekstraksi Teks OCR (Opsional)
              </h2>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-base px-2 py-0.5 text-xs text-text-secondary">
              <HardDrive className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>
                {isSelectedLangCached ? 'Model tersimpan lokal (offline)' : 'Lazy-load + cache lokal'}
              </span>
            </span>
          </div>

          {/* Language Selector */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-text-secondary">
              Bahasa dokumen (model pre-trained)
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {OCR_LANGUAGE_OPTIONS.map((opt) => {
                const isSelected = opt.code === language;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    disabled={isRunning}
                    aria-pressed={isSelected}
                    onClick={() => setLanguage(opt.code)}
                    className={`flex flex-col gap-0.5 rounded-md border p-2.5 text-left transition-colors ${
                      isSelected
                        ? 'border-accent bg-surface-elevated text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    <span className="text-xs font-semibold text-text">{opt.label}</span>
                    <span className="font-mono-tabular text-[11px] text-text-secondary">
                      {opt.shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scope Selector */}
          {pages.length > 1 && (
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-text-secondary">Cakupan OCR</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  aria-pressed={scope === 'current'}
                  onClick={() => setScope('current')}
                  className={`min-h-[36px] rounded-md border px-3 text-xs font-medium transition-colors ${
                    scope === 'current'
                      ? 'border-accent bg-surface-elevated text-accent'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  Halaman aktif (Hal {activeIndex + 1})
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  aria-pressed={scope === 'all'}
                  onClick={() => setScope('all')}
                  className={`min-h-[36px] rounded-md border px-3 text-xs font-medium transition-colors ${
                    scope === 'all'
                      ? 'border-accent bg-surface-elevated text-accent'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  Semua halaman ({pages.length} hal)
                </button>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-error/40 bg-error/10 p-3 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Progress Bar */}
          {isRunning && progress && (
            <div className="space-y-1.5" role="status" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-text-secondary">{progress.label}</span>
                <span className="shrink-0 font-mono-tabular text-text">{progress.percent}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={progress.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 w-full overflow-hidden rounded-md bg-base"
              >
                <div
                  style={{ width: `${progress.percent}%` }}
                  className="h-full rounded-md bg-accent transition-[width] duration-150"
                />
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant="primary"
              disabled={isRunning}
              onClick={() => void handleRunOcr()}
              className="flex-1"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Menjalankan OCR...</span>
                </>
              ) : (
                <>
                  <FileSearch className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {scope === 'all' && pages.length > 1
                      ? `Ekstrak Teks Semua (${pages.length} hal)`
                      : activeResult
                        ? `Jalankan Ulang OCR (Hal ${activeIndex + 1})`
                        : `Ekstrak Teks (Hal ${activeIndex + 1})`}
                  </span>
                </>
              )}
            </Button>

            {isRunning && (
              <Button variant="secondary" onClick={handleCancelOcr}>
                Batal
              </Button>
            )}
          </div>
        </section>

        {/* Extracted Text Result Box */}
        <section
          aria-labelledby="ocr-output-heading"
          className="flex flex-1 flex-col gap-3 rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="ocr-output-heading" className="text-sm font-semibold text-text">
                Hasil Teks OCR
              </h2>
              {textViewMode === 'page' && activeResult ? (
                <p className="font-mono-tabular text-xs text-text-secondary">
                  Akurasi estimasi {activeResult.confidence}% · {activeResult.wordCount} kata ·{' '}
                  {(activeResult.elapsedMs / 1000).toFixed(1)} dtk
                </p>
              ) : completedOcrCount > 0 ? (
                <p className="font-mono-tabular text-xs text-text-secondary">
                  {completedOcrCount} dari {pages.length} halaman selesai di-OCR ·{' '}
                  {countWords(combinedText)} total kata
                </p>
              ) : (
                <p className="text-xs text-text-secondary">
                  Jalankan OCR untuk mengekstrak teks yang dapat disalin dari hasil scan.
                </p>
              )}
            </div>

            {pages.length > 1 && completedOcrCount > 0 && (
              <div
                role="tablist"
                aria-label="Mode tampilan teks OCR"
                className="grid grid-cols-2 rounded-md border border-border bg-base p-0.5 text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={textViewMode === 'page'}
                  onClick={() => setTextViewMode('page')}
                  className={`rounded-sm px-2.5 py-1 font-medium transition-colors ${
                    textViewMode === 'page'
                      ? 'bg-surface-elevated text-accent'
                      : 'text-text-secondary hover:text-text'
                  }`}
                >
                  Hal {activeIndex + 1}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={textViewMode === 'combined'}
                  onClick={() => setTextViewMode('combined')}
                  className={`rounded-sm px-2.5 py-1 font-medium transition-colors ${
                    textViewMode === 'combined'
                      ? 'bg-surface-elevated text-accent'
                      : 'text-text-secondary hover:text-text'
                  }`}
                >
                  Gabungan
                </button>
              </div>
            )}
          </div>

          <label htmlFor="ocr-result-textarea" className="sr-only">
            Teks hasil ekstraksi OCR
          </label>
          <textarea
            id="ocr-result-textarea"
            value={displayedText}
            readOnly={textViewMode === 'combined' && pages.length > 1}
            onChange={(event) => handleEditPageText(event.target.value)}
            placeholder="Belum ada teks hasil OCR. Klik tombol Ekstrak Teks di atas untuk mulai mengenali teks pada halaman scan."
            rows={10}
            className="min-h-[220px] w-full flex-1 resize-y rounded-md border border-border bg-base p-3 text-sm leading-relaxed text-text placeholder:text-text-secondary focus:border-accent"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-tabular text-xs text-text-secondary">
              {displayedText.length} karakter
            </span>

            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                disabled={!displayedText.trim()}
                onClick={() => void handleCopyText()}
                className="text-xs"
              >
                {copiedState ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    <span className="text-accent">Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Salin Teks</span>
                  </>
                )}
              </Button>

              <Button
                variant="secondary"
                disabled={!displayedText.trim()}
                onClick={() => void handleDownloadTxt()}
                className="text-xs"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Unduh .TXT</span>
              </Button>
            </div>
          </div>
        </section>
      </div>

      {/* Right Column: Reference Page Preview + Page Switcher + Offline Info */}
      <aside className="flex flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-text" title={activePage.name}>
              Hal {activeIndex + 1} · {activePage.name}
            </p>
            <p className="text-xs text-text-secondary">
              Input OCR memakai filter <strong className="text-text">{activeFilterLabel}</strong>
              {activePage.isCropped ? ' (sudah diluruskan)' : ''}
            </p>
          </div>

          <div className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md border border-border bg-base p-3">
            <img
              src={previewImageUrl}
              alt={`Referensi halaman ${activeIndex + 1} untuk OCR`}
              style={
                needsCssRotation
                  ? {
                      transform: `rotate(${activePage.rotation}deg)${isQuarterTurn ? ' scale(0.75)' : ''}`,
                    }
                  : undefined
              }
              className="max-h-full max-w-full rounded-sm object-contain"
            />
          </div>

          {pages.length > 1 && (
            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <button
                type="button"
                disabled={isRunning || activeIndex === 0}
                onClick={() => onSelectPage(pages[activeIndex - 1].id)}
                aria-label="Halaman sebelumnya"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>

              <div className="flex items-center gap-1 overflow-x-auto py-0.5">
                {pages.map((page, index) => {
                  const isActive = page.id === activePage.id;
                  const hasOcr = Boolean(resultsByPageId[page.id]);
                  return (
                    <button
                      key={page.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() => onSelectPage(page.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`inline-flex h-8 min-w-[34px] items-center justify-center gap-1 rounded-md border px-2 font-mono-tabular text-xs font-medium transition-colors ${
                        isActive
                          ? 'border-accent bg-surface-elevated text-accent'
                          : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                      }`}
                    >
                      <span>{index + 1}</span>
                      {hasOcr && <CheckCircle2 className="h-3 w-3 text-accent" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                disabled={isRunning || activeIndex === pages.length - 1}
                onClick={() => onSelectPage(pages[activeIndex + 1].id)}
                aria-label="Halaman berikutnya"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </section>

        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface p-3.5 text-xs text-text-secondary">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
          <p className="leading-relaxed">
            Modul <span className="font-mono-tabular text-text">tesseract.js</span> dan model bahasa
            (<span className="font-mono-tabular text-text">ind</span>/
            <span className="font-mono-tabular text-text">eng</span>) dimuat secara lazy hanya saat
            OCR dijalankan dan disimpan otomatis di cache browser agar dapat dipakai offline.
          </p>
        </div>

        <Button
          variant="secondary"
          disabled={isRunning}
          onClick={onBackToFilter}
          className="w-full text-xs"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Kembali ke Filter &amp; Ekspor PDF</span>
        </Button>
      </aside>
    </div>
  );
}
