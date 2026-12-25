import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Monitor } from 'lucide-react';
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
  getDesktopToolStatus,
  type DesktopToolStatus,
} from '../../services/desktopBridge';
import {
  fileService,
  resolveBrowserFileLocation,
  type OpenedFile,
} from '../../services/file';
import {
  compressPdfDocument,
  createStoreZip,
  inspectPdfBytes,
  isPdfPasswordError,
  unlockPdfDocument,
  validatePdfFile,
  type CompressionPresetId,
} from '../../services/pdf';
import { formatFileSize, type OpenedPdfDocument } from '../home';

interface CompressViewProps {
  initialDocument?: OpenedPdfDocument | null;
  onBack: () => void;
  onOpenCompressedDocument: (doc: OpenedPdfDocument) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

interface CompressItemMeta {
  savedBytes: number;
  compressedBytes: number;
  pageCount: number;
}

interface CompressPresetOption {
  id: CompressionPresetId;
  title: string;
  description: string;
}

const COMPRESS_OPTIONS: readonly CompressPresetOption[] = [
  {
    id: 'light',
    title: 'Basic (High Quality)',
    description: 'Slight compression (144 DPI), maximum visual fidelity',
  },
  {
    id: 'balanced',
    title: 'Recommended (Balanced)',
    description: 'Good compression (120 DPI), high image/text quality',
  },
  {
    id: 'strong',
    title: 'Extreme (Smallest Size)',
    description: 'Maximum compression (96 DPI), smallest email-ready size',
  },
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

export function CompressView({
  initialDocument = null,
  onOpenCompressedDocument,
  onDocumentSaved,
  onProgressChange,
}: CompressViewProps) {
  const { showToast } = useToast();

  const [items, setItems] = useState<BatchQueueItem<CompressItemMeta>[]>(() =>
    initialDocument
      ? [
          {
            id: createBatchItemId('cmp'),
            name: initialDocument.name,
            size: initialDocument.size,
            data: initialDocument.data,
            path: initialDocument.path,
            location: initialDocument.location,
            status: 'queued',
            progressPercent: 0,
          },
        ]
      : [],
  );
  const [presetId, setPresetId] = useState<CompressionPresetId>('balanced');
  const [fileSuffix, setFileSuffix] = useState('_compressed');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSavingAll, setIsSavingAll] = useState(false);
  const [gsStatus, setGsStatus] = useState<DesktopToolStatus | null>(null);

  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const cancelAllRef = useRef(false);
  const activeItemAbortRef = useRef<AbortController | null>(null);
  const activeItemIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getDesktopToolStatus('ghostscript').then((res) => {
      if (!cancelled) setGsStatus(res);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Abort active job if tab is unmounted
  useEffect(() => {
    return () => {
      cancelAllRef.current = true;
      activeItemAbortRef.current?.abort();
    };
  }, []);

  // Report compact progress to TopTabBar & BottomStatusBar
  useEffect(() => {
    if (!isProcessing) {
      onProgressChange?.({ isProcessing: false });
      return;
    }
    const completed = items.filter((item) => item.status === 'done').length;
    onProgressChange?.({
      isProcessing: true,
      label: `${completed}/${items.length}`,
    });
  }, [isProcessing, items, onProgressChange]);

  const enqueueOpenedFiles = useCallback(
    async (openedFiles: OpenedFile[]) => {
      const nextItems: BatchQueueItem<CompressItemMeta>[] = [];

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

        // Pre-check password protection non-blockingly so locked files show inline Unlock immediately
        let initialStatus: 'queued' | 'locked' = 'queued';
        try {
          await inspectPdfBytes(file.data);
        } catch (error) {
          if (isPdfPasswordError(error)) {
            initialStatus = 'locked';
          }
        }

        nextItems.push({
          id: createBatchItemId('cmp'),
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
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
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
    if (isProcessing) return;

    const runnableIds = itemsRef.current
      .filter(
        (item) =>
          item.status === 'queued' || item.status === 'failed' || item.status === 'canceled',
      )
      .map((item) => item.id);

    if (runnableIds.length === 0) return;

    cancelAllRef.current = false;
    setIsProcessing(true);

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
          const result = await compressPdfDocument(
            { name: currentItem.name, data: currentItem.data },
            presetId,
            (prog) => {
              setItems((prev) =>
                prev.map((item) =>
                  item.id === id && item.status === 'processing'
                    ? { ...item, progressPercent: prog.percent, progressLabel: prog.label }
                    : item,
                ),
              );
            },
            itemAbort.signal,
          );

          const outputName = applyOutputFileSuffix(
            currentItem.name,
            fileSuffix || '_compressed',
            'pdf',
          );

          const resultSummary = `${formatFileSize(result.originalBytes)} → ${formatFileSize(
            result.compressedBytes,
          )}`;
          const resultHighlight =
            result.savedPercent > 0
              ? `(-${result.savedPercent}%)`
              : result.didNotShrink
                ? '(0%)'
                : undefined;

          setItems((prev) =>
            prev.map((item) =>
              item.id === id
                ? {
                    ...item,
                    status: 'done',
                    progressPercent: 100,
                    resultSummary,
                    resultHighlight,
                    output: {
                      fileName: outputName,
                      mimeType: 'application/pdf',
                      data: result.data,
                      isPdf: true,
                      pageCount: result.pageCount,
                    },
                    meta: {
                      savedBytes: Math.max(0, result.savedBytes),
                      compressedBytes: result.compressedBytes,
                      pageCount: result.pageCount,
                    },
                  }
                : item,
            ),
          );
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
                      errorMessage: 'File terkunci password',
                    }
                  : item,
              ),
            );
          } else {
            // Partial failure: record error on this row and continue remaining queue
            setItems((prev) =>
              prev.map((item) =>
                item.id === id
                  ? {
                      ...item,
                      status: 'failed',
                      progressPercent: 0,
                      errorMessage:
                        error instanceof Error
                          ? error.message
                          : 'Gagal mengompresi file PDF.',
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
      setIsProcessing(false);
    }
  }, [fileSuffix, isProcessing, presetId]);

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
    async (item: BatchQueueItem<CompressItemMeta>) => {
      if (!item.output) return;
      try {
        await fileService.saveFile(item.output.data, {
          defaultName: item.output.fileName,
          mimeType: item.output.mimeType,
        });
        if (item.output.isPdf) {
          onDocumentSaved?.({
            name: item.output.fileName,
            size: item.output.data.byteLength,
            numPages: item.output.pageCount ?? 1,
            location: item.location,
            data: item.output.data,
          });
        }
      } catch {
        showToast({
          variant: 'error',
          title: `Gagal menyimpan ${item.output.fileName}`,
        });
      }
    },
    [onDocumentSaved, showToast],
  );

  const handleOpenItem = useCallback(
    (item: BatchQueueItem<CompressItemMeta>) => {
      if (!item.output || !item.output.isPdf) return;
      onOpenCompressedDocument({
        name: item.output.fileName,
        size: item.output.data.byteLength,
        numPages: item.output.pageCount ?? 1,
        location: item.location,
        data: item.output.data,
      });
    },
    [onOpenCompressedDocument],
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
        defaultName: `leafpdf-compressed-${completed.length}-files.zip`,
        mimeType: 'application/zip',
      });
      showToast({
        variant: 'success',
        title: `${completed.length} file berhasil dikemas (.zip)`,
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

  const totalSavedBytes = useMemo(
    () =>
      items.reduce(
        (acc, item) => (item.status === 'done' ? acc + (item.meta?.savedBytes ?? 0) : acc),
        0,
      ),
    [items],
  );

  const summaryHighlight =
    totalSavedBytes > 0 ? `Saved ${formatFileSize(totalSavedBytes)}` : null;

  const settingsContent = (
    <>
      <div className="space-y-2.5" role="radiogroup" aria-label="Compression level">
        <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
          Compression Level
        </p>
        <div className="space-y-2">
          {COMPRESS_OPTIONS.map((option) => (
            <RadioOptionCard
              key={option.id}
              title={option.title}
              description={option.description}
              selected={presetId === option.id}
              disabled={isProcessing}
              onSelect={() => setPresetId(option.id)}
            />
          ))}
        </div>
      </div>

      <FileSuffixInput
        id="compress-file-suffix"
        value={fileSuffix}
        onChange={setFileSuffix}
        disabled={isProcessing}
        previewExtension="pdf"
        placeholder="_compressed"
      />

      {gsStatus && !gsStatus.available && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-base p-3 text-[11px] leading-relaxed text-text-secondary">
          <Monitor className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
          <span>
            Berjalan 100% offline dengan kompresor lokal. Mode vector-preserving Ghostscript aktif
            otomatis di Leaf PDF Desktop.
          </span>
        </div>
      )}
    </>
  );

  return (
    <BatchQueueWorkspace
      title="Compress PDF"
      subtitle="Reduce file size while preserving document quality"
      settingsTitle="Compression Settings"
      resultColumnHeader="Size Result"
      dropzoneTitle="Drop PDF files here to compress"
      dropzoneDescription="Kompres satu atau banyak dokumen PDF sekaligus secara lokal tanpa mengunggah ke server."
      items={items}
      isProcessing={isProcessing}
      settingsContent={settingsContent}
      summaryHighlight={summaryHighlight}
      onAddFilesClick={() => void handleBrowseFiles()}
      onDropFiles={(files, paths) => void handleDropFiles(files, paths)}
      onPickRecentFile={(file) => void enqueueOpenedFiles([file])}
      onRecentError={(msg) => showToast({ variant: 'error', title: msg })}
      onRemoveItem={handleRemoveItem}
      onRetryItem={handleRetryItem}
      onCancelItem={handleCancelItem}
      onUnlockItem={handleUnlockItem}
      onSaveItem={(item) => void handleSaveItem(item)}
      onOpenItem={handleOpenItem}
      onProcessAll={() => void handleProcessAll()}
      onCancelRemaining={handleCancelRemaining}
      onSaveAll={() => void handleSaveAll()}
      onClearCompleted={handleClearCompleted}
      isSavingAll={isSavingAll}
    />
  );
}
