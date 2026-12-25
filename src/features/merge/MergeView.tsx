import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  FileText,
  GripVertical,
  Layers,
  Loader2,
  Plus,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import { Button, UnsavedChangesModal, type TabProgress } from '../../components';
import { fileService, type OpenedFile } from '../../services/file';
import {
  buildSuggestedMergeFileName,
  inspectPdfBytes,
  mergePdfDocuments,
  normalizePdfFileName,
  runPdfExportPipeline,
  validatePdfFile,
  type ExportProgress,
} from '../../services/pdf';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import type { MergeQueueItem } from './types.ts';

interface MergeViewProps {
  onBack: () => void;
  onSwitchToSplit?: () => void;
  onOpenMergedDocument: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

interface MergeSuccessInfo {
  fileName: string;
  totalPages: number;
  fileCount: number;
  data: Uint8Array;
}

function createItemId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `merge-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function reorderItems<T>(list: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length
  ) {
    return list;
  }
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function MergeView({
  onBack,
  onSwitchToSplit,
  onOpenMergedDocument,
  onProgressChange,
}: MergeViewProps) {
  const [items, setItems] = useState<MergeQueueItem[]>([]);
  const [outputName, setOutputName] = useState('');
  const [isOutputNameDirty, setIsOutputNameDirty] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isMerging, setIsMerging] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [isSavedCurrentQueue, setIsSavedCurrentQueue] = useState(false);
  const [isUnsavedModalOpen, setIsUnsavedModalOpen] = useState(false);
  const [pendingLeaveTarget, setPendingLeaveTarget] = useState<'back' | 'split'>('back');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<MergeSuccessInfo | null>(null);

  // External file drag state
  const [isExternalDragActive, setIsExternalDragActive] = useState(false);
  const externalDragDepthRef = useRef(0);

  // Row reorder drag state
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const isBusy = isImporting || isMerging;

  useEffect(() => {
    if (!isMerging) {
      onProgressChange?.({ isProcessing: false });
      return;
    }
    const label =
      exportProgress && typeof exportProgress.percent === 'number'
        ? `${Math.round(exportProgress.percent)}%`
        : undefined;
    onProgressChange?.({ isProcessing: true, label });
  }, [exportProgress, isMerging, onProgressChange]);
  const isDirty = items.length > 0 && !isSavedCurrentQueue;

  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const totals = useMemo(() => {
    let totalPages = 0;
    let totalSize = 0;
    for (const item of items) {
      totalPages += item.numPages;
      totalSize += item.size;
    }
    return { totalPages, totalSize };
  }, [items]);

  const suggestedName = useMemo(() => buildSuggestedMergeFileName(items), [items]);
  const displayedOutputName = isOutputNameDirty ? outputName : suggestedName;

  const ingestFiles = useCallback(async (files: OpenedFile[]) => {
    if (files.length === 0) return;

    setIsImporting(true);
    setErrorMessage(null);
    setSuccessInfo(null);

    const added: MergeQueueItem[] = [];
    const errors: string[] = [];

    for (const file of files) {
      const validation = validatePdfFile(file);
      if (!validation.ok) {
        errors.push(validation.message);
        continue;
      }

      try {
        const info = await inspectPdfBytes(file.data);
        added.push({
          id: createItemId(),
          name: file.name,
          size: file.size,
          numPages: info.numPages,
          title: info.title,
          data: file.data,
        });
      } catch {
        errors.push(
          `Dokumen "${file.name}" tidak dapat dibaca. File mungkin rusak atau dilindungi kata sandi.`,
        );
      }
    }

    if (added.length > 0) {
      setItems((prev) => [...prev, ...added]);
      setIsSavedCurrentQueue(false);
    }

    if (errors.length > 0) {
      setErrorMessage(
        errors.length === 1
          ? errors[0]
          : `${errors.length} file tidak dapat ditambahkan: ${errors[0]}`,
      );
    }

    setIsImporting(false);
  }, []);

  const handlePickFiles = useCallback(async () => {
    if (isBusy) return;
    try {
      const files = await fileService.openFiles({
        multiple: true,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      await ingestFiles(files);
    } catch {
      setErrorMessage('Gagal membuka pemilih file perangkat. Silakan coba lagi.');
    }
  }, [ingestFiles, isBusy]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const hasModifier = event.ctrlKey || event.metaKey;
      if (!hasModifier) return;

      if (event.key.toLowerCase() === 'o') {
        event.preventDefault();
        void handlePickFiles();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlePickFiles]);

  function handleMoveItem(index: number, direction: -1 | 1) {
    setSuccessInfo(null);
    setIsSavedCurrentQueue(false);
    setItems((prev) => reorderItems(prev, index, index + direction));
  }

  function handleRemoveItem(id: string) {
    setSuccessInfo(null);
    setIsSavedCurrentQueue(false);
    setItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (next.length === 0) {
        setIsOutputNameDirty(false);
        setOutputName('');
      }
      return next;
    });
  }

  function handleClearAll() {
    setItems([]);
    setOutputName('');
    setIsOutputNameDirty(false);
    setIsSavedCurrentQueue(false);
    setErrorMessage(null);
    setSuccessInfo(null);
  }

  function requestLeave(target: 'back' | 'split') {
    if (isMerging) return;
    if (isDirty) {
      setPendingLeaveTarget(target);
      setIsUnsavedModalOpen(true);
      return;
    }
    if (target === 'split' && onSwitchToSplit) {
      onSwitchToSplit();
    } else {
      onBack();
    }
  }

  function handleRequestBack() {
    requestLeave('back');
  }

  // External file drop handlers
  function handleExternalDragEnter(event: DragEvent<HTMLElement>) {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsExternalDragActive(true);
    }
  }

  function handleExternalDragOver(event: DragEvent<HTMLElement>) {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!isExternalDragActive && event.dataTransfer?.types.includes('Files')) {
      setIsExternalDragActive(true);
    }
  }

  function handleExternalDragLeave(event: DragEvent<HTMLElement>) {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1);
    if (externalDragDepthRef.current === 0) {
      setIsExternalDragActive(false);
    }
  }

  async function handleExternalDrop(event: DragEvent<HTMLElement>) {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = 0;
    setIsExternalDragActive(false);

    if (isBusy) return;

    const droppedList = event.dataTransfer?.files;
    if (!droppedList || droppedList.length === 0) return;

    try {
      const openedFiles = await Promise.all(
        Array.from(droppedList).map(async (rawFile): Promise<OpenedFile> => ({
          name: rawFile.name,
          size: rawFile.size,
          type: rawFile.type || 'application/octet-stream',
          data: new Uint8Array(await rawFile.arrayBuffer()),
        })),
      );
      await ingestFiles(openedFiles);
    } catch {
      setErrorMessage('Gagal membaca file yang dijatuhkan dari perangkat.');
    }
  }

  // Row drag-and-drop reorder handlers
  function handleRowDragStart(event: DragEvent<HTMLLIElement>, id: string) {
    if (isBusy) {
      event.preventDefault();
      return;
    }
    setDraggingId(id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  }

  function handleRowDragOver(event: DragEvent<HTMLLIElement>, targetId: string) {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverId !== targetId) {
      setDragOverId(targetId);
    }
  }

  function handleRowDrop(event: DragEvent<HTMLLIElement>, targetId: string) {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();

    if (draggingId !== targetId) {
      setSuccessInfo(null);
      setIsSavedCurrentQueue(false);
      setItems((prev) => {
        const fromIndex = prev.findIndex((item) => item.id === draggingId);
        const toIndex = prev.findIndex((item) => item.id === targetId);
        return reorderItems(prev, fromIndex, toIndex);
      });
    }

    setDraggingId(null);
    setDragOverId(null);
  }

  function handleRowDragEnd() {
    setDraggingId(null);
    setDragOverId(null);
  }

  async function runMerge(mode: 'save' | 'preview', exitAfterSave = false) {
    if (items.length < 2 || isBusy) return;

    setIsMerging(true);
    setErrorMessage(null);
    setSuccessInfo(null);
    setExportProgress(null);

    try {
      if (mode === 'preview') {
        const result = await mergePdfDocuments(
          items.map((item) => ({ name: item.name, data: item.data })),
        );
        const finalFileName = normalizePdfFileName(displayedOutputName, result.suggestedFileName);
        onOpenMergedDocument({
          name: finalFileName,
          size: result.data.byteLength,
          numPages: result.totalPages,
          data: result.data,
        });
        return;
      }

      let mergedPageCount = totals.totalPages;
      const exported = await runPdfExportPipeline({
        fileName: displayedOutputName,
        fallbackFileName: suggestedName,
        build: async (reportProgress) => {
          reportProgress(40, `Menggabungkan ${items.length} file PDF...`);
          const result = await mergePdfDocuments(
            items.map((item) => ({ name: item.name, data: item.data })),
          );
          mergedPageCount = result.totalPages;
          reportProgress(80, 'Menyusun file PDF gabungan...');
          return result.data;
        },
        onProgress: setExportProgress,
      });

      setIsSavedCurrentQueue(true);
      setIsUnsavedModalOpen(false);
      setSuccessInfo({
        fileName: exported.fileName,
        totalPages: mergedPageCount,
        fileCount: items.length,
        data: exported.data,
      });

      if (exitAfterSave) {
        if (pendingLeaveTarget === 'split' && onSwitchToSplit) {
          onSwitchToSplit();
        } else {
          onBack();
        }
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Terjadi kesalahan saat menggabungkan dokumen PDF.',
      );
    } finally {
      setIsMerging(false);
    }
  }

  const canMerge = items.length >= 2 && !isBusy;

  return (
    <div
      className="flex min-h-full flex-col bg-base text-text"
      onDragEnter={handleExternalDragEnter}
      onDragOver={handleExternalDragOver}
      onDragLeave={handleExternalDragLeave}
      onDrop={handleExternalDrop}
    >
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleRequestBack}
              disabled={isMerging}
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
                {items.length === 0
                  ? 'Satukan beberapa dokumen menjadi satu file PDF'
                  : `${items.length} file, ${totals.totalPages} halaman (${formatFileSize(totals.totalSize)})`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {onSwitchToSplit && (
              <div
                role="tablist"
                aria-label="Mode Gabung atau Pisah PDF"
                className="grid shrink-0 grid-cols-2 rounded-lg border border-border bg-base p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={true}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-ink"
                >
                  <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Gabung</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  disabled={isBusy}
                  onClick={() => requestLeave('split')}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium text-text-secondary transition-colors duration-150 hover:text-text disabled:opacity-50"
                >
                  <Scissors className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Pisah</span>
                </button>
              </div>
            )}

            {items.length > 0 && (
              <>
                <Button
                  variant="secondary"
                  onClick={handlePickFiles}
                  disabled={isBusy}
                  className="min-h-[38px] px-3 text-xs sm:text-sm"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Tambah PDF</span>
                </Button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  disabled={isBusy}
                  aria-label="Hapus semua file dari daftar"
                  className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-border bg-surface px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-elevated hover:text-error disabled:opacity-50"
                >
                  Bersihkan
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 py-6 sm:px-8 sm:py-8">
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
                  File gabungan berhasil disimpan:{' '}
                  <span className="font-mono-tabular">{successInfo.fileName}</span>
                </p>
                <p className="mt-0.5 text-text-secondary">
                  {successInfo.fileCount} file digabung menjadi {successInfo.totalPages} halaman (
                  {formatFileSize(successInfo.data.byteLength)}).
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="secondary"
                onClick={() =>
                  onOpenMergedDocument({
                    name: successInfo.fileName,
                    size: successInfo.data.byteLength,
                    numPages: successInfo.totalPages,
                    data: successInfo.data,
                  })
                }
                className="min-h-[40px] px-3 text-xs"
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Buka di Viewer</span>
              </Button>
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
        {items.length === 0 ? (
          <section
            aria-label="Area unggah beberapa file PDF"
            className={`flex flex-1 flex-col items-center justify-center rounded-lg border px-6 py-14 text-center transition-colors duration-150 sm:px-10 sm:py-20 ${
              isExternalDragActive
                ? 'border-accent bg-accent/[0.06]'
                : 'border-dashed border-border bg-surface'
            }`}
          >
            <div className="mx-auto flex max-w-md flex-col items-center space-y-5">
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-lg transition-colors duration-150 ${
                  isExternalDragActive
                    ? 'bg-accent/15 text-accent'
                    : 'bg-surface-elevated text-text-secondary'
                }`}
                aria-hidden="true"
              >
                {isImporting ? (
                  <Loader2 className="h-5 w-5 animate-spin text-accent" />
                ) : (
                  <FilePlus2 className="h-5 w-5" />
                )}
              </div>

              <div className="space-y-2">
                <h2 className="text-xl font-semibold tracking-tight text-text sm:text-2xl">
                  {isExternalDragActive
                    ? 'Lepaskan file PDF di sini'
                    : 'Pilih beberapa file PDF untuk digabungkan'}
                </h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  Tarik dan lepaskan beberapa file PDF ke area ini, atau pilih langsung dari
                  perangkat. Anda dapat mengatur urutan file sebelum menggabungkannya.
                </p>
              </div>

              <div className="pt-1">
                <Button onClick={handlePickFiles} disabled={isBusy}>
                  {isImporting ? 'Memeriksa file...' : 'Pilih file PDF'}
                </Button>
              </div>

              {isImporting && (
                <p role="status" className="text-xs text-text-secondary">
                  Memvalidasi dokumen PDF yang dipilih...
                </p>
              )}
            </div>
          </section>
        ) : (
          <>
            {/* Compact Dropzone Hint */}
            <div
              className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs transition-colors duration-150 ${
                isExternalDragActive
                  ? 'border-accent bg-accent/[0.08] text-text'
                  : 'border-dashed border-border bg-surface/60 text-text-secondary'
              }`}
            >
              <span className="flex items-center gap-2">
                {isImporting ? (
                  <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                ) : (
                  <FilePlus2 className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
                )}
                <span>
                  {isImporting
                    ? 'Memeriksa file PDF tambahan...'
                    : isExternalDragActive
                      ? 'Lepaskan file untuk menambahkannya ke akhir daftar.'
                      : 'Tarik file PDF lain ke halaman ini untuk menambahkan, atau seret baris untuk mengubah urutan.'}
                </span>
              </span>
            </div>

            {/* Ordered Queue */}
            <section aria-labelledby="merge-queue-heading" className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 id="merge-queue-heading" className="text-xs font-medium text-text-secondary">
                  Urutan Dokumen ({items.length} file)
                </h2>
                <span className="font-mono-tabular text-xs text-text-secondary">
                  Total {totals.totalPages} halaman
                </span>
              </div>

              <ol className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
                {items.map((item, index) => {
                  const isDragging = draggingId === item.id;
                  const isDragOver = dragOverId === item.id && draggingId !== item.id;

                  return (
                    <li
                      key={item.id}
                      draggable={!isBusy}
                      onDragStart={(event) => handleRowDragStart(event, item.id)}
                      onDragOver={(event) => handleRowDragOver(event, item.id)}
                      onDrop={(event) => handleRowDrop(event, item.id)}
                      onDragEnd={handleRowDragEnd}
                      className={`flex flex-col gap-3 px-4 py-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                        isDragging ? 'opacity-50' : ''
                      } ${isDragOver ? 'bg-accent/[0.08] ring-1 ring-inset ring-accent/50' : ''}`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span
                          aria-hidden="true"
                          title="Seret untuk mengubah urutan"
                          className="hidden cursor-grab text-text-secondary active:cursor-grabbing sm:inline-flex"
                        >
                          <GripVertical className="h-4 w-4" />
                        </span>

                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-base font-mono-tabular text-xs font-medium text-text-secondary">
                          {index + 1}
                        </span>

                        <FileText
                          className="h-4 w-4 shrink-0 text-text-secondary"
                          aria-hidden="true"
                        />

                        <div className="min-w-0 flex-1">
                          <p
                            title={item.name}
                            className="truncate text-sm font-medium text-text"
                          >
                            {item.name}
                          </p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular text-xs text-text-secondary">
                            <span>{item.numPages} halaman</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatFileSize(item.size)}</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => handleMoveItem(index, -1)}
                          disabled={index === 0 || isBusy}
                          aria-label={`Pindahkan ${item.name} ke atas`}
                          title="Pindah ke atas"
                          className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40 sm:h-9 sm:w-9"
                        >
                          <ArrowUp className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveItem(index, 1)}
                          disabled={index === items.length - 1 || isBusy}
                          aria-label={`Pindahkan ${item.name} ke bawah`}
                          title="Pindah ke bawah"
                          className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40 sm:h-9 sm:w-9"
                        >
                          <ArrowDown className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          disabled={isBusy}
                          aria-label={`Hapus ${item.name} dari daftar`}
                          title="Hapus dari daftar"
                          className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-base text-text-secondary transition-colors hover:border-error/40 hover:bg-error/10 hover:text-error disabled:opacity-40 sm:h-9 sm:w-9"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>

              {items.length === 1 && (
                <p className="px-1 text-xs text-text-secondary">
                  Tambahkan minimal 1 file PDF lagi untuk mulai menggabungkan dokumen.
                </p>
              )}
            </section>

            {/* Output Settings & Actions */}
            <section
              aria-label="Pengaturan dan ekspor hasil gabungan"
              className="mt-auto rounded-lg border border-border bg-surface p-5"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <label
                    htmlFor="merge-output-name"
                    className="block text-xs font-medium text-text-secondary"
                  >
                    Nama file hasil
                  </label>
                  <input
                    id="merge-output-name"
                    type="text"
                    value={displayedOutputName}
                    disabled={isBusy}
                    onChange={(event) => {
                      setIsOutputNameDirty(true);
                      setIsSavedCurrentQueue(false);
                      setOutputName(event.target.value);
                    }}
                    placeholder="gabungan-dokumen.pdf"
                    className="min-h-[44px] w-full rounded-lg border border-border bg-base px-3 text-sm text-text placeholder:text-text-secondary focus:border-accent disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Button
                    variant="secondary"
                    onClick={() => void runMerge('preview')}
                    disabled={!canMerge}
                  >
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    <span>Pratinjau</span>
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => void runMerge('save')}
                    disabled={!canMerge}
                  >
                    {isMerging ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Menggabungkan...</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4" aria-hidden="true" />
                        <span>Gabungkan & Simpan</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {isMerging && exportProgress && (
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
        description="Daftar file PDF untuk digabungkan belum disimpan. Yakin ingin kembali ke beranda?"
        summary={`${items.length} file (${totals.totalPages} halaman) dalam antrean gabung`}
        canSave={items.length >= 2}
        saveLabel="Simpan"
        discardLabel="Keluar"
        isSaving={isMerging}
        onCancel={() => setIsUnsavedModalOpen(false)}
        onDiscard={() => {
          setIsUnsavedModalOpen(false);
          if (pendingLeaveTarget === 'split' && onSwitchToSplit) {
            onSwitchToSplit();
          } else {
            onBack();
          }
        }}
        onSave={() => void runMerge('save', true)}
      />
    </div>
  );
}
