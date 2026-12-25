import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Info,
  Loader2,
  Minimize2,
  Monitor,
  RefreshCw,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import {
  DESKTOP_TOOL_METADATA,
  getDesktopToolStatus,
  type DesktopToolStatus,
} from '../../services/desktopBridge';
import { fileService, type OpenedFile } from '../../services/file';
import {
  buildSuggestedCompressedFileName,
  COMPRESSION_PRESET_LIST,
  COMPRESSION_PRESETS,
  compressPdfDocument,
  estimatePdfCompression,
  openPdfDocument,
  runPdfExportPipeline,
  validatePdfFile,
  type CompressionEstimate,
  type CompressionPresetId,
  type CompressionProgress,
  type CompressPdfResult,
  type PDFDocumentProxy,
  type PdfDocumentSession,
} from '../../services/pdf';
import { formatFileSize, type OpenedPdfDocument } from '../home';

interface CompressViewProps {
  initialDocument?: OpenedPdfDocument | null;
  onBack: () => void;
  onOpenCompressedDocument: (doc: OpenedPdfDocument) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
}

interface LoadedCompressSource {
  name: string;
  size: number;
  data: Uint8Array;
  numPages: number;
  title?: string;
  pdfDoc: PDFDocumentProxy;
  sourceKey: string;
}

interface SavedCompressionResult extends CompressPdfResult {
  savedFileName: string;
}

interface EstimateEntry {
  estimate: CompressionEstimate | null;
  error: string | null;
}

function makeSourceKey(name: string, size: number, data: Uint8Array): string {
  const head = data.byteLength > 0 ? data[0] : 0;
  const tail = data.byteLength > 1 ? data[data.byteLength - 1] : 0;
  return `${name}:${size}:${head}:${tail}`;
}

export function CompressView({
  initialDocument = null,
  onBack,
  onOpenCompressedDocument,
  onDocumentSaved,
}: CompressViewProps) {
  const sessionRef = useRef<PdfDocumentSession | null>(null);
  const estimateAbortRef = useRef<AbortController | null>(null);
  const compressAbortRef = useRef<AbortController | null>(null);
  const dragDepthRef = useRef(0);

  const [source, setSource] = useState<LoadedCompressSource | null>(null);
  const [presetId, setPresetId] = useState<CompressionPresetId>('balanced');
  const [customOutputName, setCustomOutputName] = useState<string | null>(null);
  const [estimatesByKey, setEstimatesByKey] = useState<Record<string, EstimateEntry>>({});

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [progress, setProgress] = useState<CompressionProgress | null>(null);
  const [savedResult, setSavedResult] = useState<SavedCompressionResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const [gsStatus, setGsStatus] = useState<DesktopToolStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getDesktopToolStatus('ghostscript').then((result) => {
      if (!cancelled) {
        setGsStatus(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const isBusy = isLoadingFile || isCompressing;

  const destroyCurrentSession = useCallback(() => {
    estimateAbortRef.current?.abort();
    estimateAbortRef.current = null;
    if (sessionRef.current) {
      void sessionRef.current.destroy();
      sessionRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      compressAbortRef.current?.abort();
      destroyCurrentSession();
    };
  }, [destroyCurrentSession]);

  const loadPdfSource = useCallback(
    async (file: { name: string; size: number; data: Uint8Array; title?: string }) => {
      setErrorMessage(null);
      setSavedResult(null);
      setEstimatesByKey({});
      setIsLoadingFile(true);

      try {
        const nextSession = await openPdfDocument(file.data);
        destroyCurrentSession();
        sessionRef.current = nextSession;

        const loaded: LoadedCompressSource = {
          name: file.name,
          size: file.data.byteLength,
          data: file.data,
          numPages: nextSession.doc.numPages,
          title: file.title,
          pdfDoc: nextSession.doc,
          sourceKey: makeSourceKey(file.name, file.data.byteLength, file.data),
        };

        setSource(loaded);
        setCustomOutputName(null);
      } catch {
        setErrorMessage(
          `Dokumen "${file.name}" tidak dapat dibaca. File mungkin rusak atau dilindungi kata sandi.`,
        );
      } finally {
        setIsLoadingFile(false);
      }
    },
    [destroyCurrentSession],
  );

  // Preload active workspace PDF when launched from WorkspaceFeatureBar
  const initialDocLoadedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialDocument) return;
    const key = makeSourceKey(initialDocument.name, initialDocument.size, initialDocument.data);
    if (initialDocLoadedRef.current === key) return;
    initialDocLoadedRef.current = key;
    void loadPdfSource(initialDocument);
  }, [initialDocument, loadPdfSource]);

  const estimateKey = source ? `${source.sourceKey}:${presetId}` : null;
  const currentEstimateEntry = estimateKey ? estimatesByKey[estimateKey] : undefined;
  const estimate = currentEstimateEntry?.estimate ?? null;
  const estimateError = currentEstimateEntry?.error ?? null;
  const isEstimating = Boolean(estimateKey && !currentEstimateEntry);

  const suggestedOutputName = source
    ? buildSuggestedCompressedFileName(source.name, presetId)
    : '';
  const outputName = customOutputName ?? suggestedOutputName;

  // Compute honest sampling-based size estimate whenever source or preset changes
  useEffect(() => {
    if (!source || !estimateKey || currentEstimateEntry) {
      return;
    }

    estimateAbortRef.current?.abort();
    const controller = new AbortController();
    estimateAbortRef.current = controller;

    void estimatePdfCompression(source.pdfDoc, source.size, presetId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setEstimatesByKey((prev) => ({
          ...prev,
          [estimateKey]: { estimate: result, error: null },
        }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setEstimatesByKey((prev) => ({
          ...prev,
          [estimateKey]: {
            estimate: null,
            error:
              error instanceof Error
                ? error.message
                : 'Gagal menghitung estimasi ukuran kompresi.',
          },
        }));
      });

    return () => {
      controller.abort();
    };
  }, [currentEstimateEntry, estimateKey, presetId, source]);

  const handleOpenOpenedFile = useCallback(
    async (file: OpenedFile) => {
      const validation = validatePdfFile(file);
      if (!validation.ok) {
        setErrorMessage(validation.message);
        return;
      }
      await loadPdfSource({
        name: file.name,
        size: file.size,
        data: file.data,
      });
    },
    [loadPdfSource],
  );

  const handlePickFile = useCallback(async () => {
    if (isBusy) return;
    setErrorMessage(null);
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      const file = files[0];
      if (!file) return;
      await handleOpenOpenedFile(file);
    } catch {
      setErrorMessage('Gagal membuka pemilih file perangkat. Silakan coba lagi.');
    }
  }, [handleOpenOpenedFile, isBusy]);

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsDragActive(true);
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragActive) {
      setIsDragActive(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragActive(false);

    if (isBusy) return;
    const dropped = event.dataTransfer?.files?.[0];
    if (!dropped) return;

    try {
      const buffer = await dropped.arrayBuffer();
      await handleOpenOpenedFile({
        name: dropped.name,
        size: dropped.size,
        type: dropped.type || 'application/octet-stream',
        data: new Uint8Array(buffer),
      });
    } catch {
      setErrorMessage(`Gagal membaca "${dropped.name}" dari perangkat.`);
    }
  }

  const handleCompressAndSave = useCallback(async () => {
    if (!source || isBusy) return;

    setErrorMessage(null);
    setSavedResult(null);
    setIsCompressing(true);
    setProgress({
      completedPages: 0,
      totalPages: source.numPages,
      currentPage: 1,
      percent: 5,
      label: 'Menyiapkan kompresi PDF...',
    });

    const controller = new AbortController();
    compressAbortRef.current = controller;

    try {
      let compressResult: CompressPdfResult | null = null;
      const fallbackName = buildSuggestedCompressedFileName(source.name, presetId);

      const exported = await runPdfExportPipeline({
        fileName: outputName.trim() || fallbackName,
        fallbackFileName: fallbackName,
        build: async (reportProgress) => {
          const result = await compressPdfDocument(
            {
              name: source.name,
              data: source.data,
              pdfDoc: source.pdfDoc,
            },
            presetId,
            (step) => {
              setProgress(step);
              reportProgress(step.percent, step.label);
            },
            controller.signal,
          );
          compressResult = result;
          return result.data;
        },
        onProgress: (exportStep) => {
          if (exportStep.stage === 'saving' || exportStep.stage === 'done') {
            setProgress({
              completedPages: source.numPages,
              totalPages: source.numPages,
              currentPage: source.numPages,
              percent: exportStep.percent,
              label: exportStep.label,
            });
          }
        },
      });

      if (!compressResult) {
        throw new Error('Hasil kompresi tidak tersedia.');
      }

      const finalResult: SavedCompressionResult = {
        ...(compressResult as CompressPdfResult),
        savedFileName: exported.fileName,
      };
      setSavedResult(finalResult);

      onDocumentSaved?.({
        name: exported.fileName,
        size: finalResult.compressedBytes,
        numPages: finalResult.pageCount,
        title: source.title,
        data: finalResult.data,
      });
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setErrorMessage('Proses kompresi dibatalkan.');
      } else {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Gagal mengompresi dokumen PDF. Silakan coba lagi.',
        );
      }
    } finally {
      compressAbortRef.current = null;
      setIsCompressing(false);
    }
  }, [isBusy, onDocumentSaved, outputName, presetId, source]);

  const handleCancelCompression = useCallback(() => {
    compressAbortRef.current?.abort();
  }, []);

  const handleResaveResult = useCallback(async () => {
    if (!savedResult || isBusy) return;
    try {
      await fileService.saveFile(savedResult.data, {
        defaultName: savedResult.savedFileName,
        mimeType: 'application/pdf',
      });
    } catch {
      setErrorMessage('Gagal menyimpan ulang file PDF hasil kompresi.');
    }
  }, [isBusy, savedResult]);

  const activePreset = COMPRESSION_PRESETS[presetId];

  // Use actual result when it matches current preset; otherwise use sampling estimate
  const hasActualForPreset = Boolean(savedResult && savedResult.presetId === presetId);
  const displayedAfterBytes = hasActualForPreset
    ? savedResult!.compressedBytes
    : (estimate?.estimatedBytes ?? null);
  const displayedSavedBytes = hasActualForPreset
    ? savedResult!.savedBytes
    : (estimate?.savedBytes ?? null);
  const displayedSavedPercent = hasActualForPreset
    ? savedResult!.savedPercent
    : (estimate?.savedPercent ?? null);
  const isLargerThanOriginal =
    source && displayedAfterBytes !== null ? displayedAfterBytes >= source.size : false;
  const afterBarWidthPercent =
    source && displayedAfterBytes !== null && source.size > 0
      ? Math.min(100, Math.max(4, Math.round((displayedAfterBytes / source.size) * 100)))
      : 0;

  return (
    <div
      className="relative flex min-h-screen flex-col bg-base text-text"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-base/85 p-6"
        >
          <div className="rounded-lg border-2 border-dashed border-accent bg-surface-elevated px-8 py-6 text-center shadow-floating">
            <p className="text-base font-semibold text-text">Lepaskan file PDF untuk dikompresi</p>
            <p className="mt-1 text-xs text-text-secondary">
              Kompresi berjalan sepenuhnya offline di perangkat kamu.
            </p>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={onBack}
              disabled={isBusy}
              aria-label="Kembali"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50 sm:h-9 sm:w-9"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight text-text">
                Kompres PDF
              </h1>
              <p className="truncate text-xs text-text-secondary">
                Optimasi resolusi render dan kualitas JPEG secara lokal di perangkat kamu
              </p>
            </div>
          </div>

          {source && (
            <Button
              variant="secondary"
              disabled={isBusy}
              onClick={() => void handlePickFile()}
              className="shrink-0 text-xs"
            >
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Ganti PDF</span>
            </Button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 py-6 sm:px-8 sm:py-8">
        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-error/40 bg-error/10 px-4 py-3 text-sm text-error"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              aria-label="Tutup pesan kesalahan"
              className="-mr-1 -mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-error hover:bg-error/15"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {isLoadingFile && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
            <span>Memuat dan menganalisis halaman dokumen PDF...</span>
          </div>
        )}

        {/* Empty State */}
        {!source && !isLoadingFile && (
          <section className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface px-6 py-14 text-center">
            <div
              aria-hidden="true"
              className="flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-base text-accent"
            >
              <Minimize2 className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-text">
              Pilih dokumen PDF untuk dikompresi
            </h2>
            <p className="mt-1.5 max-w-md text-sm text-text-secondary">
              Tarik dan lepaskan file PDF ke area ini, atau pilih dari perangkat. Tersedia preset
              Ringan, Seimbang, dan Kuat dengan estimasi ukuran sebelum diproses.
            </p>
            <div className="mt-6">
              <Button variant="primary" onClick={() => void handlePickFile()}>
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                <span>Pilih File PDF</span>
              </Button>
            </div>
            <p className="mt-4 text-xs text-text-secondary">
              Pemrosesan dilakukan sepenuhnya offline di browser tanpa mengunggah file ke server.
            </p>
          </section>
        )}

        {/* Loaded State */}
        {source && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.15fr_0.85fr]">
            {/* Left Column: Document Info + Preset Picker */}
            <div className="flex flex-col gap-5">
              {/* Source Document Summary */}
              <section className="rounded-lg border border-border bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div
                      aria-hidden="true"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border bg-base text-text-secondary"
                    >
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p
                        className="truncate text-sm font-medium text-text"
                        title={source.name}
                      >
                        {source.name}
                      </p>
                      <p className="mt-0.5 font-mono-tabular text-xs text-text-secondary">
                        {source.numPages} halaman · {formatFileSize(source.size)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handlePickFile()}
                    className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-md border border-border bg-base px-2.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ganti</span>
                  </button>
                </div>
              </section>

              {/* Preset Selection */}
              <section aria-labelledby="compress-preset-heading" className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 id="compress-preset-heading" className="text-sm font-semibold text-text">
                    Pilih tingkat kompresi
                  </h2>
                  <span className="font-mono-tabular text-xs text-text-secondary">
                    {activePreset.dpi} DPI · JPEG {Math.round(activePreset.jpegQuality * 100)}%
                  </span>
                </div>

                <div
                  role="radiogroup"
                  aria-labelledby="compress-preset-heading"
                  className="space-y-2.5"
                >
                  {COMPRESSION_PRESET_LIST.map((preset) => {
                    const isSelected = preset.id === presetId;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={isBusy}
                        onClick={() => {
                          setPresetId(preset.id);
                          setErrorMessage(null);
                        }}
                        className={`flex w-full flex-col gap-1.5 rounded-lg border p-4 text-left transition-colors duration-150 disabled:opacity-55 ${
                          isSelected
                            ? 'border-accent bg-surface-elevated'
                            : 'border-border bg-surface hover:bg-surface-elevated'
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
                              {isSelected && (
                                <span className="h-2 w-2 rounded-full bg-accent" />
                              )}
                            </span>
                            <span className="text-sm font-semibold text-text">{preset.label}</span>
                            <span
                              className={`rounded-md border px-1.5 py-0.5 text-xs ${
                                preset.recommended
                                  ? 'border-accent/40 bg-accent/15 text-accent'
                                  : 'border-border bg-base text-text-secondary'
                              }`}
                            >
                              {preset.tagline}
                            </span>
                          </div>
                          <span className="font-mono-tabular text-xs text-text-secondary">
                            {preset.dpi} DPI · {Math.round(preset.jpegQuality * 100)}%
                          </span>
                        </div>
                        <p className="pl-6 text-xs leading-relaxed text-text-secondary">
                          {preset.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Honest Technical Note */}
              <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface p-3.5 text-xs text-text-secondary">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
                <p className="leading-relaxed">
                  Kompresi web merender ulang tiap halaman sebagai gambar JPEG teroptimasi dengan
                  ukuran halaman asli tetap terjaga. Teks pada hasil kompresi tidak lagi dapat
                  diseleksi; file asli tidak akan ditimpa.
                </p>
              </div>

              {/* Desktop Bridge Fallback Card (Ghostscript vector-preserving compression) */}
              <section
                aria-label="Kompresi lanjutan Ghostscript"
                className="flex items-start gap-2.5 rounded-lg border border-border bg-surface p-3.5 text-xs text-text-secondary"
              >
                <Monitor className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-text">
                      Kompresi Lanjutan (Ghostscript)
                    </span>
                    <span className="rounded-md border border-border bg-base px-1.5 py-0.5 text-[11px] text-text-secondary">
                      {gsStatus?.available ? `Aktif · ${gsStatus.version ?? 'Desktop'}` : 'Mode Desktop (Tauri v2)'}
                    </span>
                  </div>
                  <p className="leading-relaxed">
                    {gsStatus?.available
                      ? DESKTOP_TOOL_METADATA.ghostscript.purpose
                      : (gsStatus?.reason ?? DESKTOP_TOOL_METADATA.ghostscript.webFallbackSummary)}
                  </p>
                </div>
              </section>
            </div>

            {/* Right Column: Size Comparison + Export */}
            <div className="flex flex-col gap-4">
              <section
                aria-labelledby="size-comparison-heading"
                className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 id="size-comparison-heading" className="text-sm font-semibold text-text">
                    {hasActualForPreset ? 'Hasil Perbandingan Ukuran' : 'Estimasi Perbandingan Ukuran'}
                  </h2>
                  {isEstimating && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
                      <span>Menghitung...</span>
                    </span>
                  )}
                </div>

                {/* Before vs After Numbers */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-md border border-border bg-base p-3">
                    <span className="block text-xs text-text-secondary">Ukuran asli</span>
                    <span className="mt-1 block font-mono-tabular text-base font-semibold text-text">
                      {formatFileSize(source.size)}
                    </span>
                  </div>

                  <div className="rounded-md border border-border bg-base p-3">
                    <span className="block text-xs text-text-secondary">
                      {hasActualForPreset ? 'Ukuran akhir' : 'Estimasi hasil'}
                    </span>
                    <span
                      className={`mt-1 block font-mono-tabular text-base font-semibold ${
                        displayedAfterBytes === null
                          ? 'text-text-secondary'
                          : isLargerThanOriginal
                            ? 'text-error'
                            : 'text-accent'
                      }`}
                    >
                      {displayedAfterBytes !== null
                        ? `${hasActualForPreset ? '' : '~'}${formatFileSize(displayedAfterBytes)}`
                        : isEstimating
                          ? '...'
                          : '—'}
                    </span>
                  </div>
                </div>

                {/* Proportional Comparison Bars */}
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-text-secondary">Sebelum</span>
                      <span className="font-mono-tabular text-text-secondary">100%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-md bg-base">
                      <div className="h-full w-full rounded-md bg-border" />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-text-secondary">
                        {hasActualForPreset ? 'Sesudah (aktual)' : `Sesudah (${activePreset.label})`}
                      </span>
                      <span className="font-mono-tabular text-text">
                        {displayedSavedPercent !== null
                          ? isLargerThanOriginal
                            ? `+${Math.abs(displayedSavedPercent).toFixed(1)}%`
                            : `-${displayedSavedPercent.toFixed(1)}%`
                          : '—'}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-md bg-base">
                      <div
                        style={{ width: `${afterBarWidthPercent}%` }}
                        className={`h-full rounded-md transition-[width] duration-150 ${
                          isLargerThanOriginal ? 'bg-error' : 'bg-accent'
                        }`}
                      />
                    </div>
                  </div>
                </div>

                {/* Savings summary / Warning */}
                {estimateError && (
                  <p className="text-xs text-error">{estimateError}</p>
                )}

                {displayedSavedBytes !== null && displayedSavedPercent !== null && (
                  isLargerThanOriginal ? (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-md border border-error/40 bg-error/10 p-3 text-xs text-error"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <p className="leading-relaxed">
                        File ini sudah sangat ringan (kemungkinan dominan teks vektor). Kompresi
                        gambar dengan preset <strong>{activePreset.label}</strong> diperkirakan
                        tidak memperkecil ukuran. Coba preset <strong>Kuat</strong> atau pertahankan
                        file asli.
                      </p>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-base px-3 py-2 text-xs">
                      <span className="text-text-secondary">
                        {hasActualForPreset ? 'Penghematan aktual' : 'Perkiraan hemat'}
                      </span>
                      <span className="font-mono-tabular font-medium text-accent">
                        {formatFileSize(displayedSavedBytes)} ({displayedSavedPercent.toFixed(1)}%)
                      </span>
                    </div>
                  )
                )}

                {estimate && !hasActualForPreset && (
                  <p className="text-xs text-text-secondary">
                    {estimate.isExactSample
                      ? `Dihitung dari seluruh ${estimate.totalPages} halaman dokumen.`
                      : `Estimasi dari sampel ${estimate.sampledPages.length} halaman (${estimate.sampledPages.join(', ')}) dari total ${estimate.totalPages} halaman.`}
                  </p>
                )}

                {/* Output File Name */}
                <div className="space-y-1.5 border-t border-border pt-4">
                  <label
                    htmlFor="compress-output-filename"
                    className="block text-xs font-medium text-text-secondary"
                  >
                    Nama file output
                  </label>
                  <input
                    id="compress-output-filename"
                    type="text"
                    disabled={isBusy}
                    value={outputName}
                    onChange={(event) => {
                      setCustomOutputName(event.target.value);
                    }}
                    placeholder={buildSuggestedCompressedFileName(source.name, presetId)}
                    className="min-h-[40px] w-full rounded-md border border-border bg-base px-3 font-mono-tabular text-sm text-text placeholder:text-text-secondary focus:border-accent disabled:opacity-55"
                  />
                </div>

                {/* Progress Bar during Compression */}
                {isCompressing && progress && (
                  <div className="space-y-1.5" role="status" aria-live="polite">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate text-text-secondary">{progress.label}</span>
                      <span className="shrink-0 font-mono-tabular text-text">
                        {progress.percent}%
                      </span>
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

                {/* Primary CTA */}
                <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                  <Button
                    variant="primary"
                    disabled={isBusy}
                    onClick={() => void handleCompressAndSave()}
                    className="flex-1"
                  >
                    {isCompressing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Mengompresi...</span>
                      </>
                    ) : (
                      <>
                        <Minimize2 className="h-4 w-4" aria-hidden="true" />
                        <span>Kompres & Simpan PDF</span>
                      </>
                    )}
                  </Button>

                  {isCompressing && (
                    <Button variant="secondary" onClick={handleCancelCompression}>
                      Batal
                    </Button>
                  )}
                </div>
              </section>

              {/* Success Card */}
              {savedResult && (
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
                      <p className="text-sm font-semibold text-text">PDF terkompresi disimpan</p>
                      <p
                        className="mt-0.5 truncate font-mono-tabular text-xs text-text-secondary"
                        title={savedResult.savedFileName}
                      >
                        {savedResult.savedFileName}
                      </p>
                      <p className="mt-1 font-mono-tabular text-xs text-text-secondary">
                        {formatFileSize(savedResult.originalBytes)} →{' '}
                        <span className="font-medium text-text">
                          {formatFileSize(savedResult.compressedBytes)}
                        </span>{' '}
                        ({savedResult.didNotShrink
                          ? `+${Math.abs(savedResult.savedPercent).toFixed(1)}%`
                          : `hemat ${savedResult.savedPercent.toFixed(1)}%`})
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      onClick={() =>
                        onOpenCompressedDocument({
                          name: savedResult.savedFileName,
                          size: savedResult.compressedBytes,
                          numPages: savedResult.pageCount,
                          title: source.title,
                          data: savedResult.data,
                        })
                      }
                      className="flex-1 text-xs"
                    >
                      <Eye className="h-4 w-4" aria-hidden="true" />
                      <span>Buka di Viewer</span>
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void handleResaveResult()}
                      className="text-xs"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>Unduh Lagi</span>
                    </Button>
                  </div>
                </section>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
