import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  Layers,
  Loader2,
  Scissors,
  X,
} from 'lucide-react';
import { Button, UnsavedChangesModal, type TabProgress } from '../../components';
import { fileService, type OpenedFile } from '../../services/file';
import {
  buildSuggestedExtractFileName,
  extractPdfPages,
  formatPageNumbersAsRange,
  getPdfDocumentPageMetrics,
  normalizePdfFileName,
  openPdfDocument,
  parsePageRangeInput,
  runPdfExportPipeline,
  splitPdfToSinglePages,
  validatePdfFile,
  type ExportProgress,
  type PDFDocumentProxy,
  type PdfDocumentSession,
  type PdfPageDimensions,
} from '../../services/pdf';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import { SplitPageThumbnail } from './SplitPageThumbnail.tsx';

interface SplitViewProps {
  onBack: () => void;
  onSwitchToMerge?: () => void;
  onOpenExtractedDocument: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

type SplitMode = 'extract' | 'single';
type PreviewFilter = 'all' | 'selected';

interface LoadedSplitSource {
  file: OpenedFile;
  pdfDoc: PDFDocumentProxy;
  numPages: number;
  defaultPageSize: PdfPageDimensions;
  pageDimensions: Record<number, PdfPageDimensions>;
}

interface SplitSuccessInfo {
  mode: SplitMode;
  fileName: string;
  fileCount: number;
  pageCount: number;
  byteLength: number;
  extractedData?: Uint8Array;
}

const FALLBACK_PAGE_SIZE: PdfPageDimensions = { width: 595, height: 842 };
const THUMB_BUFFER_PX = 320;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function SplitView({
  onBack,
  onSwitchToMerge,
  onOpenExtractedDocument,
  onProgressChange,
}: SplitViewProps) {
  const sessionRef = useRef<PdfDocumentSession | null>(null);
  const thumbElementsRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const externalDragDepthRef = useRef(0);

  const [source, setSource] = useState<LoadedSplitSource | null>(null);
  const [splitMode, setSplitMode] = useState<SplitMode>('extract');
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [rangeInput, setRangeInput] = useState('');
  const [outputName, setOutputName] = useState('');
  const [isOutputNameDirty, setIsOutputNameDirty] = useState(false);

  const [visibleThumbs, setVisibleThumbs] = useState<Set<number>>(
    () => new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
  );

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [isSavedCurrentState, setIsSavedCurrentState] = useState(false);
  const [isUnsavedModalOpen, setIsUnsavedModalOpen] = useState(false);
  const [pendingLeaveTarget, setPendingLeaveTarget] = useState<'back' | 'merge'>('back');
  const [isDragActive, setIsDragActive] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<SplitSuccessInfo | null>(null);

  const isBusy = isLoadingFile || isProcessing;
  const isDirty = Boolean(source && !isSavedCurrentState);

  useEffect(() => {
    if (!isProcessing) {
      onProgressChange?.({ isProcessing: false });
      return;
    }
    const label =
      exportProgress && typeof exportProgress.percent === 'number'
        ? `${Math.round(exportProgress.percent)}%`
        : undefined;
    onProgressChange?.({ isProcessing: true, label });
  }, [exportProgress, isProcessing, onProgressChange]);

  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Destroy pdf.js session cleanly on unmount.
  useEffect(() => {
    return () => {
      if (sessionRef.current) {
        void sessionRef.current.destroy();
        sessionRef.current = null;
      }
    };
  }, []);

  const loadSourceFile = useCallback(async (file: OpenedFile) => {
    setErrorMessage(null);
    setSuccessInfo(null);

    const validation = validatePdfFile(file);
    if (!validation.ok) {
      setErrorMessage(validation.message);
      return;
    }

    setIsLoadingFile(true);
    try {
      const openedSession = await openPdfDocument(file.data);
      const metrics =
        openedSession.doc.numPages > 0
          ? await getPdfDocumentPageMetrics(openedSession.doc).catch(() => ({
              pageDimensions: {} as Record<number, PdfPageDimensions>,
              defaultPageSize: FALLBACK_PAGE_SIZE,
              referencePageSize: FALLBACK_PAGE_SIZE,
            }))
          : {
              pageDimensions: {} as Record<number, PdfPageDimensions>,
              defaultPageSize: FALLBACK_PAGE_SIZE,
              referencePageSize: FALLBACK_PAGE_SIZE,
            };

      // Release previous session if replacing document.
      if (sessionRef.current) {
        void sessionRef.current.destroy();
      }
      sessionRef.current = openedSession;

      const total = openedSession.doc.numPages;
      setSource({
        file,
        pdfDoc: openedSession.doc,
        numPages: total,
        defaultPageSize: metrics.defaultPageSize,
        pageDimensions: metrics.pageDimensions,
      });
      setRangeInput(total > 1 ? `1-${total}` : total === 1 ? '1' : '');
      setIsOutputNameDirty(false);
      setOutputName('');
      setIsSavedCurrentState(false);
      setPreviewFilter('all');
      setVisibleThumbs(new Set(Array.from({ length: Math.min(total, 12) }, (_, i) => i + 1)));
    } catch {
      setErrorMessage(
        `Dokumen "${file.name}" tidak dapat dibaca. File mungkin rusak atau dilindungi kata sandi.`,
      );
    } finally {
      setIsLoadingFile(false);
    }
  }, []);

  const handlePickFile = useCallback(async () => {
    if (isBusy) return;
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      const file = files[0];
      if (!file) return;
      await loadSourceFile(file);
    } catch {
      setErrorMessage('Gagal membuka pemilih file perangkat. Silakan coba lagi.');
    }
  }, [isBusy, loadSourceFile]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const hasModifier = event.ctrlKey || event.metaKey;
      if (!hasModifier) return;
      if (event.key.toLowerCase() === 'o') {
        event.preventDefault();
        void handlePickFile();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlePickFile]);

  // Observe thumbnail cards relative to viewport for lazy rendering.
  useEffect(() => {
    if (!source) return;

    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleThumbs((prev) => {
          let changed = false;
          const next = new Set(prev);

          for (const entry of entries) {
            const pageNum = Number((entry.target as HTMLElement).dataset.splitPage);
            if (!Number.isFinite(pageNum)) continue;

            if (entry.isIntersecting) {
              if (!next.has(pageNum)) {
                next.add(pageNum);
                changed = true;
              }
            } else if (next.has(pageNum)) {
              next.delete(pageNum);
              changed = true;
            }
          }

          return changed ? next : prev;
        });
      },
      {
        root: null,
        rootMargin: `${THUMB_BUFFER_PX}px 0px ${THUMB_BUFFER_PX}px 0px`,
        threshold: 0,
      },
    );

    observerRef.current = observer;
    for (const el of thumbElementsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [source, previewFilter]);

  const registerThumbElement = useCallback((pageNumber: number, el: HTMLButtonElement | null) => {
    const existing = thumbElementsRef.current.get(pageNumber);
    if (existing && existing !== el) {
      observerRef.current?.unobserve(existing);
      thumbElementsRef.current.delete(pageNumber);
    }
    if (el) {
      thumbElementsRef.current.set(pageNumber, el);
      observerRef.current?.observe(el);
    }
  }, []);

  // Parse and validate range input live.
  const rangeParse = useMemo(() => {
    if (!source) return null;
    if (!rangeInput.trim()) {
      return { ok: false as const, message: '' };
    }
    return parsePageRangeInput(rangeInput, source.numPages);
  }, [rangeInput, source]);

  const selectedPages = useMemo(() => {
    return rangeParse?.ok ? rangeParse.pages : [];
  }, [rangeParse]);

  const selectedOrderMap = useMemo(() => {
    const map = new Map<number, number>();
    selectedPages.forEach((pageNum, index) => {
      map.set(pageNum, index + 1);
    });
    return map;
  }, [selectedPages]);

  const suggestedName = useMemo(() => {
    if (!source) return 'dokumen-ekstrak.pdf';
    return buildSuggestedExtractFileName(source.file.name, selectedPages);
  }, [selectedPages, source]);

  const displayedOutputName = isOutputNameDirty ? outputName : suggestedName;

  const displayedPageNumbers = useMemo(() => {
    if (!source) return [];
    if (previewFilter === 'selected') {
      return selectedPages;
    }
    return Array.from({ length: source.numPages }, (_, index) => index + 1);
  }, [previewFilter, selectedPages, source]);

  const handleTogglePage = useCallback(
    (pageNumber: number) => {
      if (!source || isBusy) return;
      setSuccessInfo(null);
      setIsSavedCurrentState(false);

      const currentPages = rangeParse?.ok ? rangeParse.pages : [];
      const exists = currentPages.includes(pageNumber);
      const nextPages = exists
        ? currentPages.filter((p) => p !== pageNumber)
        : [...currentPages, pageNumber].sort((a, b) => a - b);

      setRangeInput(formatPageNumbersAsRange(nextPages));
    },
    [isBusy, rangeParse, source],
  );

  function applyQuickSelection(kind: 'all' | 'odd' | 'even' | 'clear') {
    if (!source || isBusy) return;
    setSuccessInfo(null);
    setIsSavedCurrentState(false);

    if (kind === 'clear') {
      setRangeInput('');
      setPreviewFilter('all');
      return;
    }

    if (kind === 'all') {
      setRangeInput(source.numPages > 1 ? `1-${source.numPages}` : '1');
      return;
    }

    const pages: number[] = [];
    for (let i = 1; i <= source.numPages; i += 1) {
      if (kind === 'odd' && i % 2 === 1) pages.push(i);
      if (kind === 'even' && i % 2 === 0) pages.push(i);
    }
    setRangeInput(formatPageNumbersAsRange(pages));
  }

  // Drag-and-drop handlers
  function handleDragEnter(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsDragActive(true);
    }
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragActive && event.dataTransfer?.types.includes('Files')) {
      setIsDragActive(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1);
    if (externalDragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  }

  async function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = 0;
    setIsDragActive(false);

    if (isBusy) return;
    const dropped = event.dataTransfer?.files?.[0];
    if (!dropped) return;

    try {
      const buffer = await dropped.arrayBuffer();
      await loadSourceFile({
        name: dropped.name,
        size: dropped.size,
        type: dropped.type || 'application/octet-stream',
        data: new Uint8Array(buffer),
      });
    } catch {
      setErrorMessage(`Gagal membaca "${dropped.name}" dari perangkat.`);
    }
  }

  function requestLeave(target: 'back' | 'merge') {
    if (isProcessing) return;
    if (isDirty) {
      setPendingLeaveTarget(target);
      setIsUnsavedModalOpen(true);
      return;
    }
    if (target === 'merge' && onSwitchToMerge) {
      onSwitchToMerge();
    } else {
      onBack();
    }
  }

  function handleRequestBack() {
    requestLeave('back');
  }

  async function runExport(action: 'save' | 'preview', exitAfterSave = false) {
    if (!source || isBusy) return;

    const parsed = parsePageRangeInput(rangeInput, source.numPages);
    if (!parsed.ok) {
      setErrorMessage(parsed.message);
      return;
    }

    setIsProcessing(true);
    setErrorMessage(null);
    setSuccessInfo(null);
    setExportProgress(null);

    try {
      if (splitMode === 'extract' || action === 'preview') {
        if (action === 'preview') {
          const result = await extractPdfPages(
            { name: source.file.name, data: source.file.data },
            parsed.pages,
          );
          const finalName = normalizePdfFileName(displayedOutputName, result.suggestedFileName);
          onOpenExtractedDocument({
            name: finalName,
            size: result.data.byteLength,
            numPages: result.pageCount,
            data: result.data,
          });
          return;
        }

        let extractedPageCount = parsed.pages.length;
        const exported = await runPdfExportPipeline({
          fileName: displayedOutputName,
          fallbackFileName: suggestedName,
          build: async (reportProgress) => {
            reportProgress(40, `Mengekstrak ${parsed.pages.length} halaman...`);
            const result = await extractPdfPages(
              { name: source.file.name, data: source.file.data },
              parsed.pages,
            );
            extractedPageCount = result.pageCount;
            reportProgress(80, 'Menyusun file PDF baru...');
            return result.data;
          },
          onProgress: setExportProgress,
        });

        setIsSavedCurrentState(true);
        setIsUnsavedModalOpen(false);
        setSuccessInfo({
          mode: 'extract',
          fileName: exported.fileName,
          fileCount: 1,
          pageCount: extractedPageCount,
          byteLength: exported.byteLength,
          extractedData: exported.data,
        });

        if (exitAfterSave) {
          onBack();
        }
        return;
      }

      // Single-page split mode
      setExportProgress({
        stage: 'building',
        percent: 20,
        label: `Memisahkan ${parsed.pages.length} halaman tunggal...`,
      });
      const singleFiles = await splitPdfToSinglePages(
        { name: source.file.name, data: source.file.data },
        parsed.pages,
      );

      let totalBytes = 0;
      for (let i = 0; i < singleFiles.length; i += 1) {
        const file = singleFiles[i];
        totalBytes += file.data.byteLength;
        setExportProgress({
          stage: 'saving',
          percent: 30 + Math.round(((i + 1) / singleFiles.length) * 65),
          label: `Menyimpan file ${i + 1} dari ${singleFiles.length} (${file.fileName})...`,
        });
        await fileService.saveFile(file.data, {
          defaultName: file.fileName,
          mimeType: 'application/pdf',
        });
        if (i < singleFiles.length - 1) {
          await sleep(120);
        }
      }

      setExportProgress({ stage: 'done', percent: 100, label: 'Semua file berhasil disimpan.' });
      setIsSavedCurrentState(true);
      setIsUnsavedModalOpen(false);
      setSuccessInfo({
        mode: 'single',
        fileName:
          singleFiles.length === 1
            ? singleFiles[0].fileName
            : `${singleFiles[0].fileName} (+${singleFiles.length - 1} lainnya)`,
        fileCount: singleFiles.length,
        pageCount: singleFiles.length,
        byteLength: totalBytes,
      });

      if (exitAfterSave) {
        if (pendingLeaveTarget === 'merge' && onSwitchToMerge) {
          onSwitchToMerge();
        } else {
          onBack();
        }
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Terjadi kesalahan saat memisahkan halaman dokumen PDF.',
      );
    } finally {
      setIsProcessing(false);
    }
  }

  const hasValidSelection = Boolean(source && rangeParse?.ok && selectedPages.length > 0);
  const inlineRangeError =
    rangeParse && !rangeParse.ok && rangeParse.message ? rangeParse.message : null;

  return (
    <div
      className="flex min-h-full flex-col bg-base text-text"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleRequestBack}
              disabled={isProcessing}
              aria-label="Kembali ke beranda"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50 sm:h-9 sm:w-9"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-semibold tracking-tight text-text">
                  Gabung & Pisah PDF
                </h1>
                {isDirty && (
                  <span className="inline-flex shrink-0 items-center rounded-md border border-accent/40 bg-accent/15 px-1.5 py-0.5 text-xs font-medium text-accent">
                    Belum disimpan
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-text-secondary">
                {source
                  ? `${source.file.name} (${source.numPages} halaman, ${formatFileSize(source.file.size)})`
                  : 'Ekstrak rentang halaman atau pisahkan menjadi file per halaman'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {onSwitchToMerge && (
              <div
                role="tablist"
                aria-label="Mode Gabung atau Pisah PDF"
                className="grid shrink-0 grid-cols-2 rounded-lg border border-border bg-base p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  disabled={isBusy}
                  onClick={() => requestLeave('merge')}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium text-text-secondary transition-colors duration-150 hover:text-text disabled:opacity-50"
                >
                  <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Gabung</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={true}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-ink"
                >
                  <Scissors className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Pisah</span>
                </button>
              </div>
            )}

            {source && (
              <Button
                variant="secondary"
                onClick={handlePickFile}
                disabled={isBusy}
                className="min-h-[38px] shrink-0 px-3 text-xs sm:text-sm"
              >
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                <span>Ganti PDF</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 py-6 sm:px-8 sm:py-8">
        {/* Error Banner */}
        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-error/40 bg-error/10 px-4 py-3 text-xs leading-relaxed text-error"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              aria-label="Tutup pesan kesalahan"
              className="-mr-1 -mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-error hover:bg-error/15"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Success Banner */}
        {successInfo && (
          <div
            role="status"
            className="flex flex-col gap-3 rounded-lg border border-accent/40 bg-accent/10 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5 text-xs leading-relaxed text-text">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <div>
                <p className="font-medium text-text">
                  {successInfo.mode === 'extract'
                    ? 'Halaman berhasil diekstrak: '
                    : `${successInfo.fileCount} file halaman tunggal berhasil disimpan: `}
                  <span className="font-mono-tabular">{successInfo.fileName}</span>
                </p>
                <p className="mt-0.5 text-text-secondary">
                  {successInfo.pageCount} halaman ({formatFileSize(successInfo.byteLength)}).
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {successInfo.extractedData && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    onOpenExtractedDocument({
                      name: successInfo.fileName,
                      size: successInfo.byteLength,
                      numPages: successInfo.pageCount,
                      data: successInfo.extractedData!,
                    })
                  }
                  className="min-h-[40px] px-3 text-xs"
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Buka di Viewer</span>
                </Button>
              )}
              <button
                type="button"
                onClick={() => setSuccessInfo(null)}
                aria-label="Tutup notifikasi berhasil"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-elevated hover:text-text"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Empty State */}
        {!source ? (
          <section
            aria-label="Area unggah PDF untuk dipisahkan"
            className={`flex flex-1 flex-col items-center justify-center rounded-lg border px-6 py-14 text-center transition-colors duration-150 sm:px-10 sm:py-20 ${
              isDragActive
                ? 'border-accent bg-accent/[0.06]'
                : 'border-dashed border-border bg-surface'
            }`}
          >
            <div className="mx-auto flex max-w-md flex-col items-center space-y-5">
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-lg transition-colors duration-150 ${
                  isDragActive
                    ? 'bg-accent/15 text-accent'
                    : 'bg-surface-elevated text-text-secondary'
                }`}
                aria-hidden="true"
              >
                {isLoadingFile ? (
                  <Loader2 className="h-5 w-5 animate-spin text-accent" />
                ) : (
                  <FilePlus2 className="h-5 w-5" />
                )}
              </div>

              <div className="space-y-2">
                <h2 className="text-xl font-semibold tracking-tight text-text sm:text-2xl">
                  {isDragActive ? 'Lepaskan file PDF di sini' : 'Pilih dokumen PDF untuk dipisahkan'}
                </h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  Pilih file PDF lokal untuk mengekstrak rentang halaman tertentu (misalnya 1-3, 5,
                  8-10) atau memisahkannya menjadi file per halaman tunggal.
                </p>
              </div>

              <div className="pt-1">
                <Button onClick={handlePickFile} disabled={isBusy}>
                  {isLoadingFile ? 'Memuat dokumen...' : 'Pilih file PDF'}
                </Button>
              </div>

              {isLoadingFile && (
                <p role="status" className="text-xs text-text-secondary">
                  Membaca struktur halaman dokumen...
                </p>
              )}
            </div>
          </section>
        ) : (
          <>
            {/* Split Mode & Range Selection Controls */}
            <section
              aria-label="Pengaturan pemisahan halaman"
              className="space-y-4 rounded-lg border border-border bg-surface p-5"
            >
              {/* Mode selector */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div role="group" aria-label="Mode pemisahan" className="grid grid-cols-1 gap-2 sm:flex">
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-pressed={splitMode === 'extract'}
                    onClick={() => {
                      setSplitMode('extract');
                      setSuccessInfo(null);
                      setIsSavedCurrentState(false);
                    }}
                    className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3.5 text-xs font-medium transition-colors sm:text-sm ${
                      splitMode === 'extract'
                        ? 'border-accent bg-accent/10 text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Ekstrak ke 1 PDF</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    aria-pressed={splitMode === 'single'}
                    onClick={() => {
                      setSplitMode('single');
                      setSuccessInfo(null);
                      setIsSavedCurrentState(false);
                    }}
                    className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3.5 text-xs font-medium transition-colors sm:text-sm ${
                      splitMode === 'single'
                        ? 'border-accent bg-accent/10 text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    <Scissors className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Pisah per Halaman Tunggal</span>
                  </button>
                </div>

                <span className="font-mono-tabular text-xs text-text-secondary">
                  {selectedPages.length} dari {source.numPages} halaman dipilih
                </span>
              </div>

              {/* Range input + quick actions */}
              <div className="space-y-2">
                <label
                  htmlFor="split-range-input"
                  className="block text-xs font-medium text-text-secondary"
                >
                  Rentang atau nomor halaman (contoh: 1-3, 5, 8-10)
                </label>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    id="split-range-input"
                    type="text"
                    value={rangeInput}
                    disabled={isBusy}
                    aria-invalid={inlineRangeError ? 'true' : 'false'}
                    aria-describedby={inlineRangeError ? 'split-range-error' : 'split-range-help'}
                    onChange={(event) => {
                      setRangeInput(event.target.value);
                      setSuccessInfo(null);
                      setIsSavedCurrentState(false);
                    }}
                    placeholder={source.numPages > 1 ? `1-${source.numPages}` : '1'}
                    className={`min-h-[44px] flex-1 rounded-lg border bg-base px-3 font-mono-tabular text-sm text-text placeholder:text-text-secondary disabled:opacity-60 ${
                      inlineRangeError
                        ? 'border-error focus:border-error'
                        : 'border-border focus:border-accent'
                    }`}
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => applyQuickSelection('all')}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-border bg-base px-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50"
                    >
                      Semua
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || source.numPages < 2}
                      onClick={() => applyQuickSelection('odd')}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-border bg-base px-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50"
                    >
                      Ganjil
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || source.numPages < 2}
                      onClick={() => applyQuickSelection('even')}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-border bg-base px-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50"
                    >
                      Genap
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || !rangeInput.trim()}
                      onClick={() => applyQuickSelection('clear')}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-border bg-base px-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-error disabled:opacity-50"
                    >
                      Kosongkan
                    </button>
                  </div>
                </div>

                {inlineRangeError ? (
                  <p id="split-range-error" role="alert" className="text-xs text-error">
                    {inlineRangeError}
                  </p>
                ) : (
                  <p id="split-range-help" className="text-xs text-text-secondary">
                    Ketik urutan halaman sesuai keinginan (urutan output mengikuti input) atau klik
                    thumbnail di bawah untuk memilih.
                  </p>
                )}
              </div>
            </section>

            {/* Preview Grid Header & Filter */}
            <section aria-labelledby="split-preview-heading" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 id="split-preview-heading" className="text-xs font-medium text-text-secondary">
                  Pratinjau Halaman
                </h2>

                <div
                  role="group"
                  aria-label="Filter tampilan halaman"
                  className="inline-flex rounded-lg border border-border bg-surface p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewFilter('all')}
                    aria-pressed={previewFilter === 'all'}
                    className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors ${
                      previewFilter === 'all'
                        ? 'bg-surface-elevated text-text'
                        : 'text-text-secondary hover:text-text'
                    }`}
                  >
                    Semua ({source.numPages})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewFilter('selected')}
                    aria-pressed={previewFilter === 'selected'}
                    className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors ${
                      previewFilter === 'selected'
                        ? 'bg-surface-elevated text-accent'
                        : 'text-text-secondary hover:text-text'
                    }`}
                  >
                    Terpilih ({selectedPages.length})
                  </button>
                </div>
              </div>

              {displayedPageNumbers.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border bg-surface px-6 py-12 text-center">
                  <p className="text-sm text-text-secondary">
                    Belum ada halaman yang dipilih. Masukkan rentang halaman atau beralih ke tab
                    Semua untuk memilih halaman.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {displayedPageNumbers.map((pageNumber) => {
                    const orderIndex = selectedOrderMap.get(pageNumber);
                    return (
                      <SplitPageThumbnail
                        key={`${previewFilter}-${pageNumber}`}
                        pdfDoc={source.pdfDoc}
                        pageNumber={pageNumber}
                        dimensions={source.pageDimensions[pageNumber] ?? source.defaultPageSize}
                        isSelected={orderIndex !== undefined}
                        selectionOrder={orderIndex}
                        isInRenderWindow={visibleThumbs.has(pageNumber)}
                        disabled={isBusy}
                        onToggle={handleTogglePage}
                        registerElement={registerThumbElement}
                      />
                    );
                  })}
                </div>
              )}
            </section>

            {/* Export Action Footer */}
            <section
              aria-label="Ekspor halaman terpilih"
              className="mt-auto rounded-lg border border-border bg-surface p-5"
            >
              {splitMode === 'extract' ? (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <label
                      htmlFor="split-output-name"
                      className="block text-xs font-medium text-text-secondary"
                    >
                      Nama file hasil
                    </label>
                    <input
                      id="split-output-name"
                      type="text"
                      value={displayedOutputName}
                      disabled={isBusy}
                      onChange={(event) => {
                        setIsOutputNameDirty(true);
                        setOutputName(event.target.value);
                      }}
                      placeholder="dokumen-ekstrak.pdf"
                      className="min-h-[44px] w-full rounded-lg border border-border bg-base px-3 text-sm text-text placeholder:text-text-secondary focus:border-accent disabled:opacity-60"
                    />
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <Button
                      variant="secondary"
                      onClick={() => void runExport('preview')}
                      disabled={!hasValidSelection || isBusy}
                    >
                      <Eye className="h-4 w-4" aria-hidden="true" />
                      <span>Pratinjau</span>
                    </Button>
                    <Button
                      variant="primary"
                      onClick={() => void runExport('save')}
                      disabled={!hasValidSelection || isBusy}
                    >
                      {isProcessing ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>Memproses...</span>
                        </>
                      ) : (
                        <>
                          <Download className="h-4 w-4" aria-hidden="true" />
                          <span>Ekstrak & Simpan</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-text">
                      Ekspor {selectedPages.length} file PDF terpisah (1 halaman per file)
                    </p>
                    <p className="text-xs text-text-secondary">
                      Setiap halaman terpilih akan disimpan sebagai file{' '}
                      <span className="font-mono-tabular text-text">nama-hal-N.pdf</span>.
                    </p>
                  </div>

                  <Button
                    variant="primary"
                    onClick={() => void runExport('save')}
                    disabled={!hasValidSelection || isBusy}
                    className="shrink-0"
                  >
                    {isProcessing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Memisahkan...</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4" aria-hidden="true" />
                        <span>Simpan per Halaman</span>
                      </>
                    )}
                  </Button>
                </div>
              )}

              {isProcessing && exportProgress && (
                <div className="mt-4 space-y-1.5" role="status" aria-live="polite">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-text-secondary">{exportProgress.label}</span>
                    <span className="font-mono-tabular text-text">{exportProgress.percent}%</span>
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
            </section>
          </>
        )}
      </main>

      <UnsavedChangesModal
        isOpen={isUnsavedModalOpen}
        title="Perubahan belum disimpan"
        description="Pilihan pemisahan halaman belum disimpan ke file PDF baru. Yakin ingin kembali ke beranda?"
        summary={
          source
            ? `${selectedPages.length} dari ${source.numPages} halaman dipilih (${source.file.name})`
            : undefined
        }
        canSave={hasValidSelection}
        saveLabel="Simpan"
        discardLabel="Keluar"
        isSaving={isProcessing}
        onCancel={() => setIsUnsavedModalOpen(false)}
        onDiscard={() => {
          setIsUnsavedModalOpen(false);
          if (pendingLeaveTarget === 'merge' && onSwitchToMerge) {
            onSwitchToMerge();
          } else {
            onBack();
          }
        }}
        onSave={() => void runExport('save', true)}
      />
    </div>
  );
}
