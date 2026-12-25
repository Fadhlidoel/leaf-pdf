import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CopyCheck,
  Crop,
  Download,
  Eye,
  FileSearch,
  Loader2,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '../../components';
import { fileService } from '../../services/file';
import {
  runPdfExportPipeline,
  type ImageToPdfMargin,
  type ImageToPdfPageSize,
} from '../../services/pdf';
import {
  BUILT_IN_SCAN_FILTER_PRESETS,
  buildSuggestedScanPdfFileName,
  exportScanPagesToPdf,
  renderScanFilterPreview,
  type ScanExportProgress,
  type ScanFilterPresetId,
  type ScanPageItem,
} from '../../services/scan';
import { formatFileSize, type OpenedPdfDocument } from '../home';

interface FilterExportPanelProps {
  pages: ScanPageItem[];
  activePageId: string;
  onSelectPage: (id: string) => void;
  onChangePageFilter: (id: string, presetId: ScanFilterPresetId) => void;
  onApplyFilterToAll: (presetId: ScanFilterPresetId) => void;
  onBackToCrop: () => void;
  onProceedToOcr: () => void;
  onExportSaved?: (doc: OpenedPdfDocument) => void;
  onOpenExportedDocument?: (doc: OpenedPdfDocument) => void;
}

interface PreviewCacheEntry {
  blobUrl: string | null;
  width: number;
  height: number;
  error: string | null;
}

interface ExportSuccessState {
  fileName: string;
  pageCount: number;
  byteLength: number;
  data: Uint8Array;
}

const PAGE_SIZE_OPTIONS: { value: ImageToPdfPageSize; label: string }[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'fit', label: 'Sesuai Foto' },
];

const MARGIN_OPTIONS: { value: ImageToPdfMargin; label: string }[] = [
  { value: 'none', label: 'Tanpa Margin' },
  { value: 'small', label: 'Kecil' },
  { value: 'normal', label: 'Normal' },
];

function makePreviewKey(page: ScanPageItem, presetId: ScanFilterPresetId): string {
  const cropTag = page.isCropped ? `crop-${page.croppedSize ?? 0}` : `rot-${page.rotation}`;
  return `${page.id}:${cropTag}:${presetId}`;
}

export function FilterExportPanel({
  pages,
  activePageId,
  onSelectPage,
  onChangePageFilter,
  onApplyFilterToAll,
  onBackToCrop,
  onProceedToOcr,
  onExportSaved,
  onOpenExportedDocument,
}: FilterExportPanelProps) {
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [previewCache, setPreviewCache] = useState<Record<string, PreviewCacheEntry>>({});
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const [pageSize, setPageSize] = useState<ImageToPdfPageSize>('a4');
  const [margin, setMargin] = useState<ImageToPdfMargin>('small');
  const [customFileName, setCustomFileName] = useState<string | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ScanExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<ExportSuccessState | null>(null);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const activeIndex = Math.max(
    0,
    pages.findIndex((p) => p.id === activePageId),
  );
  const activePage = pages[activeIndex] ?? pages[0];
  const activePresetId = activePage.filterPresetId;
  const effectivePreviewPreset: ScanFilterPresetId = compareOriginal ? 'original' : activePresetId;

  const previewKey = makePreviewKey(activePage, effectivePreviewPreset);
  const cachedPreview = previewCache[previewKey];
  const isRenderingPreview = !cachedPreview;

  useEffect(() => {
    if (cachedPreview) return;

    let isCancelled = false;
    void renderScanFilterPreview(activePage, effectivePreviewPreset)
      .then((res) => {
        if (isCancelled) {
          URL.revokeObjectURL(res.blobUrl);
          return;
        }
        previewUrlsRef.current.add(res.blobUrl);
        setPreviewCache((prev) => ({
          ...prev,
          [previewKey]: {
            blobUrl: res.blobUrl,
            width: res.width,
            height: res.height,
            error: null,
          },
        }));
      })
      .catch((error: unknown) => {
        if (isCancelled) return;
        setPreviewCache((prev) => ({
          ...prev,
          [previewKey]: {
            blobUrl: null,
            width: 0,
            height: 0,
            error:
              error instanceof Error
                ? error.message
                : 'Gagal merender pratinjau filter dokumen.',
          },
        }));
      });

    return () => {
      isCancelled = true;
    };
  }, [activePage, cachedPreview, effectivePreviewPreset, previewKey]);

  const suggestedName = useMemo(() => buildSuggestedScanPdfFileName(pages), [pages]);
  const outputName = customFileName ?? suggestedName;

  const activePresetMeta =
    BUILT_IN_SCAN_FILTER_PRESETS.find((p) => p.id === activePresetId) ??
    BUILT_IN_SCAN_FILTER_PRESETS[0];

  const handleExportPdf = useCallback(async () => {
    if (isExporting || pages.length === 0) return;

    setExportError(null);
    setExportSuccess(null);
    setIsExporting(true);
    setExportProgress({
      completedPages: 0,
      totalPages: pages.length,
      currentPage: 1,
      percent: 8,
      label: 'Menyiapkan halaman scan...',
    });

    try {
      const exported = await runPdfExportPipeline({
        fileName: outputName.trim() || suggestedName,
        fallbackFileName: suggestedName,
        build: async (reportProgress) => {
          const res = await exportScanPagesToPdf(
            pages,
            {
              pageSize,
              orientation: 'auto',
              margin,
            },
            (step) => {
              setExportProgress(step);
              reportProgress(step.percent, step.label);
            },
          );
          return res.data;
        },
        onProgress: (stage) => {
          if (stage.stage === 'saving' || stage.stage === 'done') {
            setExportProgress({
              completedPages: pages.length,
              totalPages: pages.length,
              currentPage: pages.length,
              percent: stage.percent,
              label: stage.label,
            });
          }
        },
      });

      const savedInfo: ExportSuccessState = {
        fileName: exported.fileName,
        pageCount: pages.length,
        byteLength: exported.byteLength,
        data: exported.data,
      };
      setExportSuccess(savedInfo);

      onExportSaved?.({
        name: exported.fileName,
        size: exported.byteLength,
        numPages: pages.length,
        data: exported.data,
      });
    } catch (error: unknown) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Gagal mengekspor hasil scan ke file PDF. Silakan coba lagi.',
      );
    } finally {
      setIsExporting(false);
    }
  }, [isExporting, margin, onExportSaved, outputName, pageSize, pages, suggestedName]);

  const handleRedownload = useCallback(async () => {
    if (!exportSuccess || isExporting) return;
    try {
      await fileService.saveFile(exportSuccess.data, {
        defaultName: exportSuccess.fileName,
        mimeType: 'application/pdf',
      });
    } catch {
      setExportError('Gagal mengunduh ulang file PDF hasil scan.');
    }
  }, [exportSuccess, isExporting]);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.25fr_0.75fr]">
      {/* Left/Center Live Filtered Preview Stage */}
      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate text-sm font-semibold text-text" title={activePage.name}>
                Hal {activeIndex + 1} · {activePage.name}
              </p>
              {activePage.isCropped && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-xs text-accent">
                  <Crop className="h-3 w-3" aria-hidden="true" />
                  <span>Diluruskan</span>
                </span>
              )}
            </div>
            <p className="text-xs text-text-secondary">
              Filter aktif:{' '}
              <span className="font-medium text-text">
                {compareOriginal ? 'Perbandingan (Asli)' : activePresetMeta.label}
              </span>
              {cachedPreview && cachedPreview.width > 0 && (
                <span className="font-mono-tabular">
                  {' '}
                  · {cachedPreview.width}×{cachedPreview.height} px
                </span>
              )}
            </p>
          </div>

          {activePresetId !== 'original' && (
            <button
              type="button"
              aria-pressed={compareOriginal}
              onClick={() => setCompareOriginal((prev) => !prev)}
              className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                compareOriginal
                  ? 'border-accent bg-surface-elevated text-accent'
                  : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
              }`}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{compareOriginal ? 'Lihat Hasil Filter' : 'Bandingkan Asli'}</span>
            </button>
          )}
        </div>

        {/* Preview Canvas Box */}
        <div className="relative flex min-h-[340px] items-center justify-center overflow-hidden rounded-lg border border-border bg-base p-4 sm:min-h-[460px] sm:p-6">
          {isRenderingPreview && (
            <div
              role="status"
              className="flex flex-col items-center gap-2 text-xs text-text-secondary"
            >
              <Loader2 className="h-6 w-6 animate-spin text-accent" aria-hidden="true" />
              <span>Menerapkan filter {activePresetMeta.label}...</span>
            </div>
          )}

          {!isRenderingPreview && cachedPreview?.error && (
            <div
              role="alert"
              className="flex max-w-sm items-start gap-2 rounded-md border border-error/40 bg-error/10 p-3 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{cachedPreview.error}</span>
            </div>
          )}

          {!isRenderingPreview && cachedPreview?.blobUrl && (
            <img
              src={cachedPreview.blobUrl}
              alt={`Pratinjau halaman ${activeIndex + 1} dengan filter ${
                compareOriginal ? 'Asli' : activePresetMeta.label
              }`}
              className="max-h-[60vh] max-w-full rounded-sm object-contain shadow-floating"
            />
          )}
        </div>

        {/* Page Strip Navigation */}
        {pages.length > 1 && (
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
            <button
              type="button"
              disabled={isExporting || activeIndex === 0}
              onClick={() => {
                setCompareOriginal(false);
                onSelectPage(pages[activeIndex - 1].id);
              }}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-border bg-base px-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Sebelumnya</span>
            </button>

            <div className="flex items-center gap-1 overflow-x-auto py-0.5">
              {pages.map((page, index) => {
                const isActive = page.id === activePage.id;
                return (
                  <button
                    key={page.id}
                    type="button"
                    disabled={isExporting}
                    onClick={() => {
                      setCompareOriginal(false);
                      onSelectPage(page.id);
                    }}
                    aria-current={isActive ? 'page' : undefined}
                    className={`inline-flex h-8 min-w-[34px] items-center justify-center rounded-md border px-2 font-mono-tabular text-xs font-medium transition-colors ${
                      isActive
                        ? 'border-accent bg-surface-elevated text-accent'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    {index + 1}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={isExporting || activeIndex === pages.length - 1}
              onClick={() => {
                setCompareOriginal(false);
                onSelectPage(pages[activeIndex + 1].id);
              }}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-border bg-base px-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40"
            >
              <span>Berikutnya</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </section>

      {/* Right Sidebar: 5 Filter Presets + PDF Export Controls */}
      <aside className="flex flex-col gap-4">
        {/* Filter Preset Picker */}
        <section
          aria-labelledby="scan-filter-preset-heading"
          className="space-y-3 rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 id="scan-filter-preset-heading" className="text-sm font-semibold text-text">
                Preset Filter Dokumen
              </h2>
            </div>
            <span className="font-mono-tabular text-xs text-text-secondary">
              {BUILT_IN_SCAN_FILTER_PRESETS.length} preset
            </span>
          </div>

          <div
            role="radiogroup"
            aria-labelledby="scan-filter-preset-heading"
            className="space-y-2"
          >
            {BUILT_IN_SCAN_FILTER_PRESETS.map((preset) => {
              const isSelected = preset.id === activePresetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={isExporting}
                  onClick={() => {
                    setCompareOriginal(false);
                    onChangePageFilter(activePage.id, preset.id);
                  }}
                  className={`flex w-full flex-col gap-1 rounded-lg border p-3 text-left transition-colors duration-150 disabled:opacity-55 ${
                    isSelected
                      ? 'border-accent bg-surface-elevated'
                      : 'border-border bg-base hover:bg-surface-elevated'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          isSelected ? 'border-accent' : 'border-text-secondary'
                        }`}
                      >
                        {isSelected && <span className="h-2 w-2 rounded-full bg-accent" />}
                      </span>
                      <span className="text-xs font-semibold text-text">{preset.label}</span>
                    </div>
                    {preset.recommendedForOcr && (
                      <span className="rounded-md border border-border bg-surface px-1.5 py-0.5 text-[11px] text-text-secondary">
                        OCR
                      </span>
                    )}
                  </div>
                  <p className="pl-6 text-xs leading-relaxed text-text-secondary">
                    {preset.description}
                  </p>
                </button>
              );
            })}
          </div>

          {pages.length > 1 && (
            <Button
              variant="secondary"
              disabled={isExporting}
              onClick={() => onApplyFilterToAll(activePresetId)}
              className="w-full text-xs"
            >
              <CopyCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Terapkan &ldquo;{activePresetMeta.label}&rdquo; ke Semua ({pages.length} hal)</span>
            </Button>
          )}
        </section>

        {/* PDF Export Settings */}
        <section
          aria-labelledby="scan-export-pdf-heading"
          className="space-y-3.5 rounded-lg border border-border bg-surface p-4"
        >
          <h2 id="scan-export-pdf-heading" className="text-sm font-semibold text-text">
            Ekspor ke PDF
          </h2>

          {/* Page Size */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-text-secondary">Ukuran halaman</span>
            <div className="grid grid-cols-3 gap-1.5">
              {PAGE_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isExporting}
                  aria-pressed={pageSize === opt.value}
                  onClick={() => setPageSize(opt.value)}
                  className={`min-h-[34px] rounded-md border px-2 text-xs font-medium transition-colors ${
                    pageSize === opt.value
                      ? 'border-accent bg-surface-elevated text-accent'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Margin */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-text-secondary">Margin</span>
            <div className="grid grid-cols-3 gap-1.5">
              {MARGIN_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isExporting}
                  aria-pressed={margin === opt.value}
                  onClick={() => setMargin(opt.value)}
                  className={`min-h-[34px] rounded-md border px-2 text-xs font-medium transition-colors ${
                    margin === opt.value
                      ? 'border-accent bg-surface-elevated text-accent'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Output File Name */}
          <div className="space-y-1.5">
            <label
              htmlFor="scan-export-filename"
              className="block text-xs font-medium text-text-secondary"
            >
              Nama file PDF
            </label>
            <input
              id="scan-export-filename"
              type="text"
              disabled={isExporting}
              value={outputName}
              onChange={(event) => setCustomFileName(event.target.value)}
              placeholder={suggestedName}
              className="min-h-[40px] w-full rounded-md border border-border bg-base px-3 font-mono-tabular text-sm text-text placeholder:text-text-secondary focus:border-accent disabled:opacity-55"
            />
          </div>

          {exportError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-error/40 bg-error/10 p-3 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{exportError}</span>
            </div>
          )}

          {isExporting && exportProgress && (
            <div className="space-y-1.5" role="status" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-text-secondary">{exportProgress.label}</span>
                <span className="shrink-0 font-mono-tabular text-text">
                  {exportProgress.percent}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={exportProgress.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 w-full overflow-hidden rounded-md bg-base"
              >
                <div
                  style={{ width: `${exportProgress.percent}%` }}
                  className="h-full rounded-md bg-accent transition-[width] duration-150"
                />
              </div>
            </div>
          )}

          <Button
            variant="primary"
            disabled={isExporting}
            onClick={() => void handleExportPdf()}
            className="w-full"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Menyusun PDF...</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Ekspor &amp; Simpan PDF ({pages.length} hal)</span>
              </>
            )}
          </Button>
        </section>

        {/* Export Success Card */}
        {exportSuccess && (
          <section
            role="status"
            className="space-y-3 rounded-lg border border-accent/40 bg-surface p-4"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-text">PDF hasil scan disimpan</p>
                <p
                  className="mt-0.5 truncate font-mono-tabular text-xs text-text-secondary"
                  title={exportSuccess.fileName}
                >
                  {exportSuccess.fileName}
                </p>
                <p className="mt-0.5 font-mono-tabular text-xs text-text-secondary">
                  {exportSuccess.pageCount} halaman · {formatFileSize(exportSuccess.byteLength)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {onOpenExportedDocument && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    onOpenExportedDocument({
                      name: exportSuccess.fileName,
                      size: exportSuccess.byteLength,
                      numPages: exportSuccess.pageCount,
                      data: exportSuccess.data,
                    })
                  }
                  className="flex-1 text-xs"
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  <span>Buka di Viewer</span>
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => void handleRedownload()}
                className="text-xs"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Unduh Lagi</span>
              </Button>
            </div>
          </section>
        )}

        {/* Back / Next Stage Navigation */}
        <div className="flex flex-col gap-2">
          <Button
            variant="secondary"
            disabled={isExporting}
            onClick={onProceedToOcr}
            className="w-full border-accent/50 text-xs text-accent hover:bg-surface-elevated"
          >
            <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ekstrak Teks OCR (Opsional)</span>
          </Button>
          <Button
            variant="secondary"
            disabled={isExporting}
            onClick={onBackToCrop}
            className="w-full text-xs"
          >
            <span>Kembali ke Crop &amp; Perspektif</span>
          </Button>
        </div>
      </aside>
    </div>
  );
}
