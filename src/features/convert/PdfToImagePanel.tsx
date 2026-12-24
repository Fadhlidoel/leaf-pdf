import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Download,
  FilePlus2,
  FolderOpen,
  Loader2,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import { fileService, type OpenedFile } from '../../services/file';
import {
  buildPdfImagesZipFileName,
  convertPdfPagesToImages,
  formatPageNumbersAsRange,
  getPdfDocumentPageMetrics,
  openPdfDocument,
  packageImagesAsZip,
  parsePageRangeInput,
  renderPdfPageToImage,
  validatePdfFile,
  type PDFDocumentProxy,
  type PdfDocumentSession,
  type PdfImageOutputFormat,
  type PdfPageDimensions,
} from '../../services/pdf';
import { formatFileSize } from '../home';
import { PdfToImagePageCard } from './PdfToImagePageCard.tsx';

interface PdfToImagePanelProps {
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}

interface LoadedConvertPdf {
  file: OpenedFile;
  pdfDoc: PDFDocumentProxy;
  numPages: number;
  defaultPageSize: PdfPageDimensions;
  pageDimensions: Record<number, PdfPageDimensions>;
}

interface PdfToImageSuccess {
  summary: string;
  detail: string;
}

const FALLBACK_PAGE_SIZE: PdfPageDimensions = { width: 595, height: 842 };
const THUMB_BUFFER_PX = 320;

const SCALE_OPTIONS: { value: number; label: string; hint: string }[] = [
  { value: 1, label: 'Standar', hint: '1x · 72 DPI' },
  { value: 2, label: 'Tinggi', hint: '2x · 144 DPI' },
  { value: 3, label: 'Sangat Tinggi', hint: '3x · 216 DPI' },
];

const JPEG_QUALITY_OPTIONS: { value: number; label: string }[] = [
  { value: 0.72, label: '72%' },
  { value: 0.85, label: '85%' },
  { value: 0.92, label: '92%' },
  { value: 1, label: '100%' },
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function PdfToImagePanel({ onDirtyChange, onBusyChange }: PdfToImagePanelProps) {
  const sessionRef = useRef<PdfDocumentSession | null>(null);
  const thumbElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const externalDragDepthRef = useRef(0);

  const [source, setSource] = useState<LoadedConvertPdf | null>(null);
  const [format, setFormat] = useState<PdfImageOutputFormat>('png');
  const [scale, setScale] = useState<number>(2);
  const [jpegQuality, setJpegQuality] = useState<number>(0.92);
  const [rangeInput, setRangeInput] = useState('');

  const [visibleThumbs, setVisibleThumbs] = useState<Set<number>>(
    () => new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
  );

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isExportingBatch, setIsExportingBatch] = useState(false);
  const [downloadingSinglePage, setDownloadingSinglePage] = useState<number | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ percent: number; label: string } | null>(
    null,
  );
  const [isDragActive, setIsDragActive] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<PdfToImageSuccess | null>(null);

  const isBusy = isLoadingFile || isExportingBatch || downloadingSinglePage !== null;

  useEffect(() => {
    onDirtyChange(false);
  }, [onDirtyChange]);

  useEffect(() => {
    onBusyChange(isBusy);
  }, [isBusy, onBusyChange]);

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

  useEffect(() => {
    if (!source) return;

    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleThumbs((prev) => {
          let changed = false;
          const next = new Set(prev);

          for (const entry of entries) {
            const pageNum = Number((entry.target as HTMLElement).dataset.convertPage);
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
  }, [source]);

  const registerThumbElement = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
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

  const rangeParse = useMemo(() => {
    if (!source) return null;
    if (!rangeInput.trim()) {
      return { ok: false as const, message: '' };
    }
    return parsePageRangeInput(rangeInput, source.numPages);
  }, [rangeInput, source]);

  const selectedPages = useMemo(
    () => (rangeParse?.ok ? rangeParse.pages : []),
    [rangeParse],
  );

  const selectedSet = useMemo(() => new Set(selectedPages), [selectedPages]);

  const handleTogglePage = useCallback(
    (pageNumber: number) => {
      if (!source || isBusy) return;
      setSuccessInfo(null);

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

    if (kind === 'clear') {
      setRangeInput('');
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

  const handleDownloadSinglePage = useCallback(
    async (pageNumber: number) => {
      if (!source || isBusy) return;

      setDownloadingSinglePage(pageNumber);
      setErrorMessage(null);
      setSuccessInfo(null);

      try {
        const rendered = await renderPdfPageToImage(
          source.pdfDoc,
          source.file.name,
          pageNumber,
          { format, scale, quality: jpegQuality },
        );

        await fileService.saveFile(rendered.data, {
          defaultName: rendered.fileName,
          mimeType: rendered.mimeType,
        });

        setSuccessInfo({
          summary: `Halaman ${pageNumber} berhasil diunduh: ${rendered.fileName}`,
          detail: `${rendered.width} × ${rendered.height} px (${formatFileSize(rendered.byteLength)}).`,
        });
      } catch (error) {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : `Gagal merender halaman ${pageNumber} ke gambar.`,
        );
      } finally {
        setDownloadingSinglePage(null);
      }
    },
    [format, isBusy, jpegQuality, scale, source],
  );

  async function runBatchExport(delivery: 'zip' | 'individual') {
    if (!source || isBusy) return;

    const parsed = parsePageRangeInput(rangeInput, source.numPages);
    if (!parsed.ok) {
      setErrorMessage(parsed.message);
      return;
    }

    setIsExportingBatch(true);
    setErrorMessage(null);
    setSuccessInfo(null);
    setBatchProgress({
      percent: 5,
      label: `Menyiapkan konversi ${parsed.pages.length} halaman...`,
    });

    try {
      const renderedImages = await convertPdfPagesToImages(
        source.pdfDoc,
        source.file.name,
        parsed.pages,
        { format, scale, quality: jpegQuality },
        (progress) => {
          const pct = Math.min(85, 10 + Math.round((progress.completed / progress.total) * 75));
          setBatchProgress({
            percent: pct,
            label: `Merender halaman ${progress.currentPage} (${progress.completed}/${progress.total})...`,
          });
        },
      );

      if (delivery === 'zip' && renderedImages.length > 1) {
        setBatchProgress({ percent: 92, label: 'Mengemas arsip ZIP...' });
        const zipBytes = packageImagesAsZip(renderedImages);
        const zipName = buildPdfImagesZipFileName(source.file.name, format);
        await fileService.saveFile(zipBytes, {
          defaultName: zipName,
          mimeType: 'application/zip',
        });

        setBatchProgress({ percent: 100, label: 'Arsip ZIP berhasil disimpan.' });
        setSuccessInfo({
          summary: `${renderedImages.length} gambar dikemas dalam ${zipName}`,
          detail: `Format ${format.toUpperCase()}, skala ${scale}x (${formatFileSize(zipBytes.byteLength)}).`,
        });
      } else {
        let totalBytes = 0;
        for (let i = 0; i < renderedImages.length; i += 1) {
          const img = renderedImages[i];
          totalBytes += img.byteLength;
          setBatchProgress({
            percent: 85 + Math.round(((i + 1) / renderedImages.length) * 15),
            label: `Menyimpan ${img.fileName} (${i + 1}/${renderedImages.length})...`,
          });
          await fileService.saveFile(img.data, {
            defaultName: img.fileName,
            mimeType: img.mimeType,
          });
          if (i < renderedImages.length - 1) {
            await sleep(120);
          }
        }

        setBatchProgress({ percent: 100, label: 'Semua gambar berhasil disimpan.' });
        setSuccessInfo({
          summary:
            renderedImages.length === 1
              ? `Gambar berhasil disimpan: ${renderedImages[0].fileName}`
              : `${renderedImages.length} file gambar berhasil diunduh`,
          detail: `Format ${format.toUpperCase()}, skala ${scale}x (total ${formatFileSize(totalBytes)}).`,
        });
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Terjadi kesalahan saat mengonversi PDF ke gambar.',
      );
    } finally {
      setIsExportingBatch(false);
    }
  }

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

  const inlineRangeError =
    rangeParse && !rangeParse.ok && rangeParse.message ? rangeParse.message : null;
  const hasValidSelection = Boolean(source && rangeParse?.ok && selectedPages.length > 0);
  const formatLabel = format === 'jpeg' ? 'JPG' : 'PNG';

  return (
    <div
      className="flex flex-1 flex-col gap-5"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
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
          className="flex items-start justify-between gap-3 rounded-lg border border-accent/40 bg-accent/10 px-4 py-3.5"
        >
          <div className="flex items-start gap-2.5 text-xs leading-relaxed text-text">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <div>
              <p className="font-medium text-text">{successInfo.summary}</p>
              <p className="mt-0.5 text-text-secondary">{successInfo.detail}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSuccessInfo(null)}
            aria-label="Tutup notifikasi berhasil"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-elevated hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Empty State */}
      {!source ? (
        <section
          aria-label="Area unggah PDF untuk dikonversi ke gambar"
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
                {isDragActive
                  ? 'Lepaskan file PDF di sini'
                  : 'Pilih file PDF untuk diekspor ke gambar'}
              </h2>
              <p className="text-sm leading-relaxed text-text-secondary">
                Render setiap halaman PDF menjadi gambar PNG atau JPEG secara lokal di perangkat.
                Anda dapat mengunduh per halaman atau batch sekaligus.
              </p>
            </div>

            <div className="pt-1">
              <Button onClick={handlePickFile} disabled={isBusy}>
                {isLoadingFile ? 'Memuat dokumen...' : 'Pilih file PDF'}
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* Source bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-text">{source.file.name}</p>
              <p className="font-mono-tabular text-xs text-text-secondary">
                {source.numPages} halaman · {formatFileSize(source.file.size)}
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={handlePickFile}
              disabled={isBusy}
              className="min-h-[38px] px-3 text-xs"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ganti PDF</span>
            </Button>
          </div>

          {/* Output Options */}
          <section
            aria-label="Pengaturan ekspor gambar"
            className="space-y-4 rounded-lg border border-border bg-surface p-5"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {/* Format */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-text-secondary">Format Gambar</span>
                <div role="group" aria-label="Format output gambar" className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-pressed={format === 'png'}
                    onClick={() => {
                      setFormat('png');
                      setSuccessInfo(null);
                    }}
                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-lg border px-3 py-1.5 transition-colors ${
                      format === 'png'
                        ? 'border-accent bg-accent/10 text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    <span className="text-xs font-medium">PNG</span>
                    <span className="text-xs text-text-secondary">Tajam / Lossless</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-pressed={format === 'jpeg'}
                    onClick={() => {
                      setFormat('jpeg');
                      setSuccessInfo(null);
                    }}
                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-lg border px-3 py-1.5 transition-colors ${
                      format === 'jpeg'
                        ? 'border-accent bg-accent/10 text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    <span className="text-xs font-medium">JPEG</span>
                    <span className="text-xs text-text-secondary">Ukuran ringan</span>
                  </button>
                </div>
              </div>

              {/* Scale / DPI */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-text-secondary">
                  Resolusi Render
                </span>
                <div role="group" aria-label="Resolusi render gambar" className="grid grid-cols-3 gap-1.5">
                  {SCALE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={scale === opt.value}
                      onClick={() => {
                        setScale(opt.value);
                        setSuccessInfo(null);
                      }}
                      className={`flex min-h-[44px] flex-col items-center justify-center rounded-lg border px-2 py-1.5 text-center transition-colors ${
                        scale === opt.value
                          ? 'border-accent bg-accent/10 text-text'
                          : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                      }`}
                    >
                      <span className="text-xs font-medium">{opt.label}</span>
                      <span className="font-mono-tabular text-xs text-text-secondary">
                        {opt.hint}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* JPEG quality or PNG note */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-text-secondary">
                  Kualitas Kompresi
                </span>
                {format === 'jpeg' ? (
                  <div
                    role="group"
                    aria-label="Kualitas JPEG"
                    className="grid grid-cols-4 gap-1.5"
                  >
                    {JPEG_QUALITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={isBusy}
                        aria-pressed={jpegQuality === opt.value}
                        onClick={() => {
                          setJpegQuality(opt.value);
                          setSuccessInfo(null);
                        }}
                        className={`inline-flex min-h-[44px] items-center justify-center rounded-lg border font-mono-tabular text-xs font-medium transition-colors ${
                          jpegQuality === opt.value
                            ? 'border-accent bg-accent/10 text-text'
                            : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex min-h-[44px] items-center rounded-lg border border-border bg-base px-3 text-xs text-text-secondary">
                    PNG selalu disimpan tanpa kompresi lossy.
                  </div>
                )}
              </div>
            </div>

            {/* Page Range Selection */}
            <div className="space-y-2 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="convert-range-input"
                  className="text-xs font-medium text-text-secondary"
                >
                  Halaman untuk unduh batch (contoh: 1-3, 5)
                </label>
                <span className="font-mono-tabular text-xs text-text-secondary">
                  {selectedPages.length} dari {source.numPages} halaman dipilih
                </span>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  id="convert-range-input"
                  type="text"
                  value={rangeInput}
                  disabled={isBusy}
                  aria-invalid={inlineRangeError ? 'true' : 'false'}
                  onChange={(event) => {
                    setRangeInput(event.target.value);
                    setSuccessInfo(null);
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
                    disabled={isBusy || !rangeInput}
                    onClick={() => applyQuickSelection('clear')}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-border bg-base px-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50"
                  >
                    Kosongkan
                  </button>
                </div>
              </div>

              {inlineRangeError && (
                <p role="alert" className="text-xs text-error">
                  {inlineRangeError}
                </p>
              )}
            </div>
          </section>

          {/* Page Thumbnails with per-page download */}
          <section aria-labelledby="convert-pages-heading" className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 id="convert-pages-heading" className="text-xs font-medium text-text-secondary">
                Pratinjau Halaman ({source.numPages} halaman)
              </h2>
              <span className="text-xs text-text-secondary">
                Klik kartu untuk memilih batch, atau unduh satuan langsung
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {Array.from({ length: source.numPages }, (_, index) => {
                const pageNumber = index + 1;
                const dims = source.pageDimensions[pageNumber] ?? source.defaultPageSize;
                return (
                  <PdfToImagePageCard
                    key={pageNumber}
                    pdfDoc={source.pdfDoc}
                    pageNumber={pageNumber}
                    dimensions={dims}
                    isSelected={selectedSet.has(pageNumber)}
                    isInRenderWindow={visibleThumbs.has(pageNumber)}
                    isDownloadingSingle={downloadingSinglePage === pageNumber}
                    disabled={isBusy}
                    formatLabel={formatLabel}
                    onToggle={handleTogglePage}
                    onDownloadSingle={(p) => void handleDownloadSinglePage(p)}
                    registerElement={registerThumbElement}
                  />
                );
              })}
            </div>
          </section>

          {/* Batch Export Footer */}
          <section
            aria-label="Ekspor batch gambar"
            className="mt-auto rounded-lg border border-border bg-surface p-5"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm font-medium text-text">
                  Unduh {selectedPages.length} halaman sebagai {formatLabel}
                </p>
                <p className="text-xs text-text-secondary">
                  Skala {scale}x
                  {format === 'jpeg' ? ` · Kualitas ${Math.round(jpegQuality * 100)}%` : ' · Lossless'}
                  {selectedPages.length > 1
                    ? ' · Tersedia arsip ZIP atau file terpisah'
                    : ''}
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                {selectedPages.length > 1 && (
                  <Button
                    variant="secondary"
                    onClick={() => void runBatchExport('individual')}
                    disabled={!hasValidSelection || isBusy}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Unduh per File</span>
                  </Button>
                )}

                <Button
                  variant="primary"
                  onClick={() =>
                    void runBatchExport(selectedPages.length > 1 ? 'zip' : 'individual')
                  }
                  disabled={!hasValidSelection || isBusy}
                >
                  {isExportingBatch ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Merender...</span>
                    </>
                  ) : selectedPages.length > 1 ? (
                    <>
                      <Archive className="h-4 w-4" aria-hidden="true" />
                      <span>Unduh Batch (ZIP)</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>Unduh {formatLabel}</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {isExportingBatch && batchProgress && (
              <div className="mt-4 space-y-1.5" role="status" aria-live="polite">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-text-secondary">{batchProgress.label}</span>
                  <span className="font-mono-tabular text-text">{batchProgress.percent}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={batchProgress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2 w-full overflow-hidden rounded-md bg-base"
                >
                  <div
                    style={{ width: `${batchProgress.percent}%` }}
                    className="h-full rounded-md bg-accent transition-[width] duration-150"
                  />
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
