import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileOutput, FileSpreadsheet, ImagePlus } from 'lucide-react';
import {
  applyOutputFileSuffix,
  BatchQueueWorkspace,
  createBatchItemId,
  FileSuffixInput,
  RadioOptionCard,
  useToast,
  type BatchQueueItem,
  type TabProgress,
} from '../../components';
import {
  fileService,
  resolveBrowserFileLocation,
  type OpenedFile,
} from '../../services/file';
import {
  createStoreZip,
  extractPdfTextDocument,
  inspectPdfBytes,
  isPdfPasswordError,
  openPdfDocument,
  packageImagesAsZip,
  parsePageRangeInput,
  renderPdfPageToImage,
  unlockPdfDocument,
  validatePdfFile,
} from '../../services/pdf';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import { ImageToPdfPanel } from './ImageToPdfPanel.tsx';
import { OfficeConvertPanel } from './OfficeConvertPanel.tsx';
import type { ConvertDirection } from './types.ts';

interface ConvertViewProps {
  initialDirection?: ConvertDirection;
  onBack: () => void;
  onOpenConvertedDocument: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

type PdfTargetFormat = 'png' | 'jpeg' | 'txt';

interface ConvertItemMeta {
  pageCount: number;
  targetFormat: PdfTargetFormat;
}

const TARGET_FORMAT_OPTIONS: Array<{
  id: PdfTargetFormat;
  title: string;
  description: string;
}> = [
  {
    id: 'png',
    title: 'Gambar PNG (.png)',
    description: 'Gambar tajam tanpa penurunan kualitas (dikemas .zip untuk multi-halaman)',
  },
  {
    id: 'jpeg',
    title: 'Gambar JPG (.jpg)',
    description: 'Ukuran file lebih ringan, cocok untuk berbagi dan presentasi',
  },
  {
    id: 'txt',
    title: 'Teks Polos (.txt)',
    description: 'Ekstrak teks yang dapat disalin dari halaman PDF secara offline',
  },
];

const DPI_SCALE_OPTIONS = [
  { scale: 1, label: '72 DPI (Cepat)' },
  { scale: 2, label: '144 DPI (Direkomendasikan)' },
  { scale: 3, label: '216 DPI (Detail Tinggi)' },
];

function deduplicateFileName(name: string, used: Set<string>): string {
  if (!used.has(name.toLowerCase())) {
    used.add(name.toLowerCase());
    return name;
  }
  const dotIdx = name.lastIndexOf('.');
  const base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
  const ext = dotIdx > 0 ? name.slice(dotIdx) : '';
  let counter = 2;
  while (used.has(`${base}-${counter}${ext}`.toLowerCase())) {
    counter += 1;
  }
  const candidate = `${base}-${counter}${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export function ConvertView({
  initialDirection = 'pdf-to-image',
  onOpenConvertedDocument,
  onProgressChange,
}: ConvertViewProps) {
  const { showToast } = useToast();

  const [direction, setDirection] = useState<ConvertDirection>(initialDirection);

  // Batch PDF -> PNG / JPG / TXT state
  const [items, setItems] = useState<BatchQueueItem<ConvertItemMeta>[]>([]);
  const [targetFormat, setTargetFormat] = useState<PdfTargetFormat>('png');
  const [pageRangeInput, setPageRangeInput] = useState('');
  const [imageScale, setImageScale] = useState<number>(2);
  const [fileSuffix, setFileSuffix] = useState('_converted');
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [isSavingAll, setIsSavingAll] = useState(false);

  // Image -> PDF busy state
  const [isImagePanelBusy, setIsImagePanelBusy] = useState(false);

  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const cancelAllRef = useRef(false);
  const activeItemAbortRef = useRef<AbortController | null>(null);
  const activeItemIdRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      cancelAllRef.current = true;
      activeItemAbortRef.current?.abort();
    };
  }, []);

  // Report processing progress to TopTabBar & BottomStatusBar
  useEffect(() => {
    if (isBatchProcessing) {
      const done = items.filter((item) => item.status === 'done').length;
      onProgressChange?.({
        isProcessing: true,
        label: `${done}/${items.length}`,
      });
      return;
    }
    if (isImagePanelBusy) {
      onProgressChange?.({ isProcessing: true });
      return;
    }
    onProgressChange?.({ isProcessing: false });
  }, [isBatchProcessing, isImagePanelBusy, items, onProgressChange]);

  const enqueueOpenedFiles = useCallback(
    async (openedFiles: OpenedFile[]) => {
      const nextItems: BatchQueueItem<ConvertItemMeta>[] = [];

      for (const file of openedFiles) {
        const validation = validatePdfFile(file);
        if (!validation.ok) {
          showToast({
            variant: 'error',
            title: `File ditolak: ${file.name}`,
            description: validation.message,
          });
          continue;
        }

        let initialStatus: 'queued' | 'locked' = 'queued';
        try {
          await inspectPdfBytes(file.data);
        } catch (error) {
          if (isPdfPasswordError(error)) {
            initialStatus = 'locked';
          }
        }

        nextItems.push({
          id: createBatchItemId('cnv'),
          name: file.name,
          size: file.size,
          data: file.data,
          path: file.path,
          location: file.location,
          status: initialStatus,
          progressPercent: 0,
        });
      }

      if (nextItems.length > 0) {
        setItems((prev) => [...prev, ...nextItems]);
      }
    },
    [showToast],
  );

  const handleBrowseFiles = useCallback(async () => {
    try {
      const files = await fileService.openFiles({
        multiple: true,
        filters: [{ name: 'Dokumen PDF', extensions: ['pdf'] }],
      });
      if (files.length > 0) {
        await enqueueOpenedFiles(files);
      }
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal membuka pemilih file',
        description: 'Silakan coba lagi.',
      });
    }
  }, [enqueueOpenedFiles, showToast]);

  const handleDropFiles = useCallback(
    async (files: File[], entryPaths?: Array<string | undefined>) => {
      const opened: OpenedFile[] = [];
      for (let i = 0; i < files.length; i += 1) {
        const raw = files[i];
        try {
          const loc = resolveBrowserFileLocation(raw, entryPaths?.[i]);
          opened.push({
            name: raw.name,
            size: raw.size,
            type: raw.type || 'application/octet-stream',
            data: new Uint8Array(await raw.arrayBuffer()),
            path: loc.path,
            location: loc.location,
          });
        } catch {
          showToast({
            variant: 'error',
            title: `Gagal membaca ${raw.name}`,
          });
        }
      }
      if (opened.length > 0) {
        await enqueueOpenedFiles(opened);
      }
    },
    [enqueueOpenedFiles, showToast],
  );

  const handleUnlockItem = useCallback(
    async (id: string, password: string): Promise<string | null> => {
      const target = itemsRef.current.find((item) => item.id === id);
      if (!target) return 'Item tidak ditemukan.';

      try {
        const unlocked = await unlockPdfDocument(
          { name: target.name, data: target.data },
          password,
        );
        await inspectPdfBytes(unlocked.data);
        setItems((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  data: unlocked.data,
                  size: unlocked.data.byteLength,
                  status: 'queued',
                  errorMessage: undefined,
                }
              : item,
          ),
        );
        showToast({
          variant: 'success',
          title: `${target.name} berhasil dibuka kuncinya`,
        });
        return null;
      } catch (error) {
        return error instanceof Error
          ? error.message
          : 'Kata sandi salah atau dokumen tidak dapat dibuka.';
      }
    },
    [showToast],
  );

  const handleProcessAll = useCallback(async () => {
    if (isBatchProcessing) return;

    const runnableIds = itemsRef.current
      .filter(
        (item) =>
          item.status === 'queued' || item.status === 'failed' || item.status === 'canceled',
      )
      .map((item) => item.id);

    if (runnableIds.length === 0) return;

    cancelAllRef.current = false;
    setIsBatchProcessing(true);

    try {
      for (const id of runnableIds) {
        if (cancelAllRef.current) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === id && item.status === 'queued'
                ? { ...item, status: 'canceled', progressPercent: 0 }
                : item,
            ),
          );
          continue;
        }

        const currentItem = itemsRef.current.find((item) => item.id === id);
        if (!currentItem || currentItem.status === 'done' || currentItem.status === 'locked') {
          continue;
        }

        const itemAbort = new AbortController();
        activeItemAbortRef.current = itemAbort;
        activeItemIdRef.current = id;

        setItems((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  status: 'processing',
                  progressPercent: 5,
                  errorMessage: undefined,
                }
              : item,
          ),
        );

        try {
          const session = await openPdfDocument(currentItem.data);
          try {
            const totalPages = session.doc.numPages;
            let selectedPages: number[];

            if (pageRangeInput.trim()) {
              const parsed = parsePageRangeInput(pageRangeInput, totalPages);
              if (!parsed.ok) {
                throw new Error(parsed.message ?? 'Rentang halaman tidak valid.');
              }
              selectedPages = parsed.pages;
            } else {
              selectedPages = Array.from({ length: totalPages }, (_, idx) => idx + 1);
            }

            if (targetFormat === 'txt') {
              const txtResult = await extractPdfTextDocument(
                session.doc,
                currentItem.name,
                selectedPages,
                (prog) => {
                  const pct = Math.round((prog.completed / Math.max(1, prog.total)) * 95);
                  setItems((prev) =>
                    prev.map((item) =>
                      item.id === id && item.status === 'processing'
                        ? { ...item, progressPercent: Math.max(8, pct) }
                        : item,
                    ),
                  );
                },
                itemAbort.signal,
              );

              const fileName = applyOutputFileSuffix(
                currentItem.name,
                fileSuffix || '_converted',
                'txt',
              );

              setItems((prev) =>
                prev.map((item) =>
                  item.id === id
                    ? {
                        ...item,
                        status: 'done',
                        progressPercent: 100,
                        resultSummary: `${txtResult.pageCount} hlm · TXT`,
                        resultHighlight: formatFileSize(txtResult.data.byteLength),
                        output: {
                          fileName,
                          mimeType: 'text/plain;charset=utf-8',
                          data: txtResult.data,
                          isPdf: false,
                          pageCount: txtResult.pageCount,
                        },
                        meta: {
                          pageCount: txtResult.pageCount,
                          targetFormat: 'txt',
                        },
                      }
                    : item,
                ),
              );
            } else {
              const renderedImages = [];
              for (let idx = 0; idx < selectedPages.length; idx += 1) {
                if (itemAbort.signal.aborted) {
                  throw new DOMException('Konversi dibatalkan.', 'AbortError');
                }
                const pageNum = selectedPages[idx];
                const rendered = await renderPdfPageToImage(
                  session.doc,
                  currentItem.name,
                  pageNum,
                  {
                    format: targetFormat,
                    scale: imageScale,
                    quality: 0.88,
                  },
                );
                renderedImages.push(rendered);
                const pct = Math.round(((idx + 1) / selectedPages.length) * 92);
                setItems((prev) =>
                  prev.map((item) =>
                    item.id === id && item.status === 'processing'
                      ? { ...item, progressPercent: Math.max(8, pct) }
                      : item,
                  ),
                );
              }

              const ext = targetFormat === 'jpeg' ? 'jpg' : 'png';
              const formatLabel = targetFormat === 'jpeg' ? 'JPG' : 'PNG';

              let outData: Uint8Array;
              let outName: string;
              let outMime: string;

              if (renderedImages.length === 1) {
                outData = renderedImages[0].data;
                outName = applyOutputFileSuffix(
                  currentItem.name,
                  fileSuffix || '_converted',
                  ext,
                );
                outMime = renderedImages[0].mimeType;
              } else {
                outData = packageImagesAsZip(renderedImages);
                outName = applyOutputFileSuffix(
                  currentItem.name,
                  `${fileSuffix || '_converted'}_${ext}`,
                  'zip',
                );
                outMime = 'application/zip';
              }

              setItems((prev) =>
                prev.map((item) =>
                  item.id === id
                    ? {
                        ...item,
                        status: 'done',
                        progressPercent: 100,
                        resultSummary:
                          renderedImages.length === 1
                            ? `1 hlm · ${formatLabel}`
                            : `${renderedImages.length} hlm · ${formatLabel} (.zip)`,
                        resultHighlight: formatFileSize(outData.byteLength),
                        output: {
                          fileName: outName,
                          mimeType: outMime,
                          data: outData,
                          isPdf: false,
                          pageCount: renderedImages.length,
                        },
                        meta: {
                          pageCount: renderedImages.length,
                          targetFormat,
                        },
                      }
                    : item,
                ),
              );
            }
          } finally {
            await session.destroy();
          }
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') {
            setItems((prev) =>
              prev.map((item) =>
                item.id === id
                  ? { ...item, status: 'canceled', progressPercent: 0 }
                  : item,
              ),
            );
          } else if (isPdfPasswordError(error)) {
            setItems((prev) =>
              prev.map((item) =>
                item.id === id
                  ? {
                      ...item,
                      status: 'locked',
                      progressPercent: 0,
                      errorMessage: 'File terkunci kata sandi',
                    }
                  : item,
              ),
            );
          } else {
            setItems((prev) =>
              prev.map((item) =>
                item.id === id
                  ? {
                      ...item,
                      status: 'failed',
                      progressPercent: 0,
                      errorMessage:
                        error instanceof Error ? error.message : 'Gagal mengonversi PDF.',
                    }
                  : item,
              ),
            );
          }
        } finally {
          activeItemAbortRef.current = null;
          activeItemIdRef.current = null;
        }
      }
    } finally {
      setIsBatchProcessing(false);
    }
  }, [fileSuffix, imageScale, isBatchProcessing, pageRangeInput, targetFormat]);

  const handleCancelRemaining = useCallback(() => {
    cancelAllRef.current = true;
    activeItemAbortRef.current?.abort();
  }, []);

  const handleCancelItem = useCallback((id: string) => {
    if (activeItemIdRef.current === id) {
      activeItemAbortRef.current?.abort();
    }
  }, []);

  const handleRemoveItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleRetryItem = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, status: 'queued', progressPercent: 0, errorMessage: undefined }
          : item,
      ),
    );
  }, []);

  const handleClearCompleted = useCallback(() => {
    setItems((prev) => prev.filter((item) => item.status !== 'done'));
  }, []);

  const handleSaveItem = useCallback(
    async (item: BatchQueueItem<ConvertItemMeta>) => {
      if (!item.output) return;
      try {
        await fileService.saveFile(item.output.data, {
          defaultName: item.output.fileName,
          mimeType: item.output.mimeType,
        });
      } catch {
        showToast({
          variant: 'error',
          title: `Gagal menyimpan ${item.output.fileName}`,
        });
      }
    },
    [showToast],
  );

  const handleSaveAll = useCallback(async () => {
    const completed = itemsRef.current.filter((item) => item.status === 'done' && item.output);
    if (completed.length === 0 || isSavingAll) return;

    if (completed.length === 1) {
      await handleSaveItem(completed[0]);
      return;
    }

    setIsSavingAll(true);
    try {
      const usedNames = new Set<string>();
      const zipBytes = createStoreZip(
        completed.map((item) => ({
          name: deduplicateFileName(item.output!.fileName, usedNames),
          data: item.output!.data,
        })),
      );
      await fileService.saveFile(zipBytes, {
        defaultName: `leafpdf-converted-${completed.length}-files.zip`,
        mimeType: 'application/zip',
      });
      showToast({
        variant: 'success',
        title: `${completed.length} hasil konversi dikemas (.zip)`,
      });
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal menyimpan arsip ZIP',
      });
    } finally {
      setIsSavingAll(false);
    }
  }, [handleSaveItem, isSavingAll, showToast]);

  const totalConvertedPages = useMemo(
    () =>
      items.reduce(
        (acc, item) => (item.status === 'done' ? acc + (item.meta?.pageCount ?? 0) : acc),
        0,
      ),
    [items],
  );

  const modeSwitcher = (
    <div
      role="tablist"
      aria-label="Mode konversi"
      className="inline-flex flex-wrap items-center gap-1 self-start rounded-lg border border-border bg-surface p-1"
    >
      <button
        type="button"
        role="tab"
        aria-selected={direction === 'pdf-to-image'}
        disabled={isBatchProcessing || isImagePanelBusy}
        onClick={() => setDirection('pdf-to-image')}
        className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors duration-150 disabled:opacity-45 ${
          direction === 'pdf-to-image'
            ? 'bg-[var(--accent-soft)] text-accent'
            : 'text-text-secondary hover:bg-hover hover:text-text'
        }`}
      >
        <FileOutput className="h-3.5 w-3.5" aria-hidden="true" />
        <span>PDF → PNG / JPG / TXT</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={direction === 'image-to-pdf'}
        disabled={isBatchProcessing || isImagePanelBusy}
        onClick={() => setDirection('image-to-pdf')}
        className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors duration-150 disabled:opacity-45 ${
          direction === 'image-to-pdf'
            ? 'bg-[var(--accent-soft)] text-accent'
            : 'text-text-secondary hover:bg-hover hover:text-text'
        }`}
      >
        <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Gambar → PDF</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={direction === 'pdf-office'}
        disabled={isBatchProcessing || isImagePanelBusy}
        onClick={() => setDirection('pdf-office')}
        className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors duration-150 disabled:opacity-45 ${
          direction === 'pdf-office'
            ? 'bg-[var(--accent-soft)] text-accent'
            : 'text-text-secondary hover:bg-hover hover:text-text'
        }`}
      >
        <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Office ↔ PDF</span>
      </button>
    </div>
  );

  // Mode 1: Multi-file Batch PDF -> PNG / JPG / TXT
  if (direction === 'pdf-to-image') {
    const previewExt = targetFormat === 'jpeg' ? 'jpg' : targetFormat;

    const settingsContent = (
      <>
        <div className="space-y-2.5" role="radiogroup" aria-label="Format tujuan">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
            Format Tujuan
          </p>
          <div className="space-y-2">
            {TARGET_FORMAT_OPTIONS.map((opt) => (
              <RadioOptionCard
                key={opt.id}
                title={opt.title}
                description={opt.description}
                selected={targetFormat === opt.id}
                disabled={isBatchProcessing}
                onSelect={() => setTargetFormat(opt.id)}
              />
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="convert-page-range"
            className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
          >
            Rentang Halaman
          </label>
          <input
            id="convert-page-range"
            type="text"
            disabled={isBatchProcessing}
            value={pageRangeInput}
            onChange={(e) => setPageRangeInput(e.target.value)}
            placeholder="Semua halaman (mis. 1-3, 5)"
            className="h-9 w-full rounded-md border border-border-control bg-surface-elevated px-3 font-mono-tabular text-[12px] text-text placeholder:text-text-muted focus:border-accent disabled:opacity-45"
          />
          <p className="text-[11px] text-text-muted">
            Kosongkan untuk mengonversi seluruh halaman pada setiap file PDF.
          </p>
        </div>

        {targetFormat !== 'txt' && (
          <div className="space-y-1.5">
            <label
              htmlFor="convert-dpi-select"
              className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
            >
              Resolusi Gambar
            </label>
            <select
              id="convert-dpi-select"
              disabled={isBatchProcessing}
              value={imageScale}
              onChange={(e) => setImageScale(Number(e.target.value))}
              className="h-9 w-full rounded-md border border-border-control bg-surface-elevated px-3 text-[12px] text-text focus:border-accent disabled:opacity-45"
            >
              {DPI_SCALE_OPTIONS.map((opt) => (
                <option key={opt.scale} value={opt.scale}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <FileSuffixInput
          id="convert-file-suffix"
          value={fileSuffix}
          onChange={setFileSuffix}
          disabled={isBatchProcessing}
          previewExtension={previewExt}
          placeholder="_converted"
        />
      </>
    );

    return (
      <BatchQueueWorkspace
        title="Konversi PDF"
        subtitle="Ubah dokumen PDF ke PNG, JPG, TXT, atau sebaliknya secara lokal"
        settingsTitle="Pengaturan Konversi"
        resultColumnHeader="Hasil"
        dropzoneTitle="Lepaskan file PDF ke sini untuk dikonversi"
        dropzoneDescription="Konversi satu atau banyak file PDF ke gambar PNG/JPG atau teks (.txt) secara lokal."
        topSlot={modeSwitcher}
        items={items}
        isProcessing={isBatchProcessing}
        settingsContent={settingsContent}
        summaryHighlight={
          totalConvertedPages > 0 ? `${totalConvertedPages} halaman diekspor` : null
        }
        onAddFilesClick={() => void handleBrowseFiles()}
        onDropFiles={(files, paths) => void handleDropFiles(files, paths)}
        onPickRecentFile={(file) => void enqueueOpenedFiles([file])}
        onRecentError={(msg) => showToast({ variant: 'error', title: msg })}
        onRemoveItem={handleRemoveItem}
        onRetryItem={handleRetryItem}
        onCancelItem={handleCancelItem}
        onUnlockItem={handleUnlockItem}
        onSaveItem={(item) => void handleSaveItem(item)}
        onProcessAll={() => void handleProcessAll()}
        onCancelRemaining={handleCancelRemaining}
        onSaveAll={() => void handleSaveAll()}
        onClearCompleted={handleClearCompleted}
        isSavingAll={isSavingAll}
      />
    );
  }

  // Mode 2 (Image -> PDF) & Mode 3 (Office Fallback) share the exact same Split 70/30 workspace
  if (direction === 'image-to-pdf') {
    return (
      <ImageToPdfPanel
        topSlot={modeSwitcher}
        onOpenConvertedDocument={onOpenConvertedDocument}
        onDirtyChange={() => {
          // Handled inside persistent tab workspace
        }}
        onBusyChange={setIsImagePanelBusy}
      />
    );
  }

  return (
    <OfficeConvertPanel
      topSlot={modeSwitcher}
      onOpenConvertedDocument={onOpenConvertedDocument}
      onSwitchToImageToPdf={() => setDirection('image-to-pdf')}
      onSwitchToPdfToImage={() => setDirection('pdf-to-image')}
    />
  );
}
