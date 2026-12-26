import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  createOfflineTesseractWorker,
  runPdfOcr,
  type PdfOcrOutputMode,
} from '../../services/ocr';
import {
  createStoreZip,
  inspectPdfBytes,
  isPdfPasswordError,
  unlockPdfDocument,
  validatePdfFile,
} from '../../services/pdf';
import { OCR_LANGUAGE_OPTIONS, type OcrLanguageCode } from '../../services/scan';
import { formatFileSize, type OpenedPdfDocument } from '../home';

interface OcrTabViewProps {
  onOpenDocument?: (doc: OpenedPdfDocument) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

interface OcrItemMeta {
  pageCount: number;
  wordCount: number;
  outputMode: PdfOcrOutputMode;
}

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

export function OcrTabView({
  onOpenDocument,
  onDocumentSaved,
  onProgressChange,
}: OcrTabViewProps) {
  const { showToast } = useToast();

  const [items, setItems] = useState<BatchQueueItem<OcrItemMeta>[]>([]);
  const [language, setLanguage] = useState<OcrLanguageCode>('ind+eng');
  const [outputMode, setOutputMode] = useState<PdfOcrOutputMode>('searchable-pdf');
  const [fileSuffix, setFileSuffix] = useState('_ocr');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSavingAll, setIsSavingAll] = useState(false);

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

  // Report compact progress to TopTabBar & BottomStatusBar
  useEffect(() => {
    if (!isProcessing) {
      onProgressChange?.({ isProcessing: false });
      return;
    }
    const done = items.filter((item) => item.status === 'done').length;
    onProgressChange?.({
      isProcessing: true,
      label: `${done}/${items.length}`,
    });
  }, [isProcessing, items, onProgressChange]);

  const enqueueOpenedFiles = useCallback(
    async (openedFiles: OpenedFile[]) => {
      const nextItems: BatchQueueItem<OcrItemMeta>[] = [];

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
          id: createBatchItemId('ocr'),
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

    let sharedWorker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | null =
      null;

    try {
      const created = await createOfflineTesseractWorker(language);
      sharedWorker = created.worker;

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
          const result = await runPdfOcr(
            { name: currentItem.name, data: currentItem.data },
            {
              language,
              outputMode,
              sharedWorker,
            },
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

          const outFileName = applyOutputFileSuffix(
            currentItem.name,
            fileSuffix || '_ocr',
            result.extension,
          );

          const modeTag =
            result.outputMode === 'searchable-pdf' ? 'PDF Dapat Dicari' : 'Teks Polos';

          setItems((prev) =>
            prev.map((item) =>
              item.id === id
                ? {
                    ...item,
                    status: 'done',
                    progressPercent: 100,
                    resultSummary: `${modeTag} · ${formatFileSize(result.data.byteLength)}`,
                    resultHighlight: `${result.wordCount.toLocaleString('id-ID')} kata`,
                    output: {
                      fileName: outFileName,
                      mimeType: result.mimeType,
                      data: result.data,
                      isPdf: result.outputMode === 'searchable-pdf',
                      pageCount: result.pageCount,
                    },
                    meta: {
                      pageCount: result.pageCount,
                      wordCount: result.wordCount,
                      outputMode: result.outputMode,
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
                        error instanceof Error ? error.message : 'Gagal menjalankan OCR.',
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
    } catch (error) {
      showToast({
        variant: 'error',
        title: 'Mesin OCR gagal dimulai',
        description:
          error instanceof Error ? error.message : 'Gagal memuat model bahasa OCR.',
      });
    } finally {
      if (sharedWorker) {
        await sharedWorker.terminate();
      }
      setIsProcessing(false);
    }
  }, [fileSuffix, isProcessing, language, outputMode, showToast]);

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
    async (item: BatchQueueItem<OcrItemMeta>) => {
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
    (item: BatchQueueItem<OcrItemMeta>) => {
      if (!item.output || !item.output.isPdf || !onOpenDocument) return;
      onOpenDocument({
        name: item.output.fileName,
        size: item.output.data.byteLength,
        numPages: item.output.pageCount ?? 1,
        location: item.location,
        data: item.output.data,
      });
    },
    [onOpenDocument],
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
        defaultName: `leafpdf-ocr-${completed.length}-files.zip`,
        mimeType: 'application/zip',
      });
      showToast({
        variant: 'success',
        title: `${completed.length} hasil OCR dikemas (.zip)`,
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

  const totalRecognizedWords = useMemo(
    () =>
      items.reduce(
        (acc, item) => (item.status === 'done' ? acc + (item.meta?.wordCount ?? 0) : acc),
        0,
      ),
    [items],
  );

  const settingsContent = (
    <>
      <div className="space-y-1.5">
        <label
          htmlFor="ocr-language-select"
          className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
        >
          Bahasa Dokumen
        </label>
        <select
          id="ocr-language-select"
          disabled={isProcessing}
          value={language}
          onChange={(e) => setLanguage(e.target.value as OcrLanguageCode)}
          className="h-9 w-full rounded-md border border-border-control bg-surface-elevated px-3 text-[13px] text-text focus:border-accent disabled:opacity-45"
        >
          {OCR_LANGUAGE_OPTIONS.map((opt) => (
            <option key={opt.code} value={opt.code}>
              {opt.label} ({opt.shortLabel})
            </option>
          ))}
        </select>
        <p className="text-[11px] text-text-muted">
          Mendukung dokumen multi-bahasa (ID + EN) secara offline di perangkat.
        </p>
      </div>

      <div className="space-y-2.5" role="radiogroup" aria-label="Format output OCR">
        <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
          Format Output
        </p>
        <div className="space-y-2">
          <RadioOptionCard
            title="PDF Dapat Dicari (.pdf)"
            description="Menanamkan lapisan teks transparan yang bisa dicari & disalin di penampil"
            selected={outputMode === 'searchable-pdf'}
            disabled={isProcessing}
            onSelect={() => setOutputMode('searchable-pdf')}
          />
          <RadioOptionCard
            title="Teks Polos (.txt)"
            description="Ekstrak seluruh teks hasil OCR ke file teks biasa"
            selected={outputMode === 'text'}
            disabled={isProcessing}
            onSelect={() => setOutputMode('text')}
          />
        </div>
      </div>

      <FileSuffixInput
        id="ocr-file-suffix"
        value={fileSuffix}
        onChange={setFileSuffix}
        disabled={isProcessing}
        previewExtension={outputMode === 'searchable-pdf' ? 'pdf' : 'txt'}
        placeholder="_ocr"
      />
    </>
  );

  return (
    <BatchQueueWorkspace
      title="OCR Dokumen"
      subtitle="Kenali teks menjadi PDF yang dapat dicari atau teks polos secara lokal"
      settingsTitle="Pengaturan OCR"
      resultColumnHeader="Hasil OCR"
      dropzoneTitle="Lepaskan file PDF ke sini untuk OCR"
      dropzoneDescription="Kenali teks pada satu atau banyak dokumen PDF pindaian secara lokal tanpa unggah ke server."
      items={items}
      isProcessing={isProcessing}
      settingsContent={settingsContent}
      summaryHighlight={
        totalRecognizedWords > 0 ? `${totalRecognizedWords.toLocaleString('id-ID')} kata` : null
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
      onOpenItem={handleOpenItem}
      onProcessAll={() => void handleProcessAll()}
      onCancelRemaining={handleCancelRemaining}
      onSaveAll={() => void handleSaveAll()}
      onClearCompleted={handleClearCompleted}
      isSavingAll={isSavingAll}
    />
  );
}
