import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Eye,
  GripVertical,
  ImagePlus,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import { fileService, type OpenedFile } from '../../services/file';
import {
  buildSuggestedImagePdfFileName,
  convertImagesToPdf,
  getImageMimeType,
  normalizePdfFileName,
  readImageDimensions,
  runPdfExportPipeline,
  validateImageFile,
  type ExportProgress,
  type ImageToPdfMargin,
  type ImageToPdfOrientation,
  type ImageToPdfPageSize,
} from '../../services/pdf';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import type { ImageQueueItem } from './types.ts';

interface ImageToPdfPanelProps {
  onOpenConvertedDocument: (doc: OpenedPdfDocument) => void;
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}

interface ImageConvertSuccess {
  fileName: string;
  pageCount: number;
  imageCount: number;
  data: Uint8Array;
}

const PAGE_SIZE_OPTIONS: { value: ImageToPdfPageSize; label: string; hint: string }[] = [
  { value: 'a4', label: 'A4', hint: '210 × 297 mm' },
  { value: 'letter', label: 'Letter', hint: '216 × 279 mm' },
  { value: 'fit', label: 'Sesuai Gambar', hint: 'Ukuran asli' },
];

const ORIENTATION_OPTIONS: { value: ImageToPdfOrientation; label: string }[] = [
  { value: 'auto', label: 'Otomatis' },
  { value: 'portrait', label: 'Potret' },
  { value: 'landscape', label: 'Lanskap' },
];

const MARGIN_OPTIONS: { value: ImageToPdfMargin; label: string; hint: string }[] = [
  { value: 'none', label: 'Tanpa Margin', hint: '0 pt' },
  { value: 'small', label: 'Kecil', hint: '6 mm' },
  { value: 'normal', label: 'Normal', hint: '13 mm' },
  { value: 'large', label: 'Besar', hint: '19 mm' },
];

function createItemId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `img-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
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

function createPreviewUrl(data: Uint8Array, mimeType: string): string {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return URL.createObjectURL(new Blob([copy.buffer], { type: mimeType }));
}

export function ImageToPdfPanel({
  onOpenConvertedDocument,
  onDirtyChange,
  onBusyChange,
}: ImageToPdfPanelProps) {
  const [items, setItems] = useState<ImageQueueItem[]>([]);
  const [pageSize, setPageSize] = useState<ImageToPdfPageSize>('a4');
  const [orientation, setOrientation] = useState<ImageToPdfOrientation>('auto');
  const [margin, setMargin] = useState<ImageToPdfMargin>('normal');
  const [outputName, setOutputName] = useState('');
  const [isOutputNameDirty, setIsOutputNameDirty] = useState(false);

  const [isImporting, setIsImporting] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [isSavedCurrentQueue, setIsSavedCurrentQueue] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<ImageConvertSuccess | null>(null);

  const [isExternalDragActive, setIsExternalDragActive] = useState(false);
  const externalDragDepthRef = useRef(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const isBusy = isImporting || isConverting;
  const isDirty = items.length > 0 && !isSavedCurrentQueue;

  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    onBusyChange(isBusy);
  }, [isBusy, onBusyChange]);

  // Revoke all remaining ObjectURLs on unmount
  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const totalSize = useMemo(
    () => items.reduce((sum, item) => sum + item.size, 0),
    [items],
  );

  const suggestedName = useMemo(() => buildSuggestedImagePdfFileName(items), [items]);
  const displayedOutputName = isOutputNameDirty ? outputName : suggestedName;

  const ingestFiles = useCallback(async (files: OpenedFile[]) => {
    if (files.length === 0) return;

    setIsImporting(true);
    setErrorMessage(null);
    setSuccessInfo(null);

    const added: ImageQueueItem[] = [];
    const errors: string[] = [];

    for (const file of files) {
      const validation = validateImageFile(file);
      if (!validation.ok) {
        errors.push(validation.message);
        continue;
      }

      try {
        const dims = await readImageDimensions(file.data, validation.format);
        const previewUrl = createPreviewUrl(file.data, getImageMimeType(validation.format));
        previewUrlsRef.current.add(previewUrl);

        added.push({
          id: createItemId(),
          name: file.name,
          size: file.size,
          format: validation.format,
          width: dims.width,
          height: dims.height,
          previewUrl,
          data: file.data,
        });
      } catch {
        errors.push(`Gambar "${file.name}" tidak dapat dibaca atau rusak.`);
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
        filters: [{ name: 'Gambar (PNG, JPG, WebP)', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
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
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        previewUrlsRef.current.delete(target.previewUrl);
      }
      const next = prev.filter((item) => item.id !== id);
      if (next.length === 0) {
        setIsOutputNameDirty(false);
        setOutputName('');
      }
      return next;
    });
  }

  function handleClearAll() {
    for (const item of items) {
      URL.revokeObjectURL(item.previewUrl);
      previewUrlsRef.current.delete(item.previewUrl);
    }
    setItems([]);
    setOutputName('');
    setIsOutputNameDirty(false);
    setIsSavedCurrentQueue(false);
    setErrorMessage(null);
    setSuccessInfo(null);
  }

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
      setErrorMessage('Gagal membaca file gambar yang dijatuhkan dari perangkat.');
    }
  }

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

  async function runConvert(mode: 'save' | 'preview') {
    if (items.length === 0 || isBusy) return;

    setIsConverting(true);
    setErrorMessage(null);
    setSuccessInfo(null);
    setExportProgress(null);

    const options = { pageSize, orientation, margin };
    const sources = items.map((item) => ({
      name: item.name,
      data: item.data,
      format: item.format,
      width: item.width,
      height: item.height,
    }));

    try {
      if (mode === 'preview') {
        const result = await convertImagesToPdf(sources, options);
        const finalFileName = normalizePdfFileName(displayedOutputName, result.suggestedFileName);
        onOpenConvertedDocument({
          name: finalFileName,
          size: result.data.byteLength,
          numPages: result.pageCount,
          data: result.data,
        });
        return;
      }

      let convertedPages = items.length;
      const exported = await runPdfExportPipeline({
        fileName: displayedOutputName,
        fallbackFileName: suggestedName,
        build: async (reportProgress) => {
          const result = await convertImagesToPdf(
            sources,
            options,
            (completed, total, currentName) => {
              const pct = 15 + Math.round((completed / Math.max(1, total)) * 65);
              reportProgress(
                pct,
                `Menyusun halaman ${Math.min(completed + 1, total)} dari ${total} (${currentName})...`,
              );
            },
          );
          convertedPages = result.pageCount;
          reportProgress(85, 'Menyimpan struktur PDF...');
          return result.data;
        },
        onProgress: setExportProgress,
      });

      setIsSavedCurrentQueue(true);
      setSuccessInfo({
        fileName: exported.fileName,
        pageCount: convertedPages,
        imageCount: items.length,
        data: exported.data,
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Terjadi kesalahan saat mengonversi gambar ke PDF.',
      );
    } finally {
      setIsConverting(false);
    }
  }

  const canConvert = items.length > 0 && !isBusy;

  return (
    <div
      className="flex flex-1 flex-col gap-5"
      onDragEnter={handleExternalDragEnter}
      onDragOver={handleExternalDragOver}
      onDragLeave={handleExternalDragLeave}
      onDrop={handleExternalDrop}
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
          className="flex flex-col gap-3 rounded-lg border border-accent/40 bg-accent/10 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5 text-xs leading-relaxed text-text">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <div>
              <p className="font-medium text-text">
                PDF berhasil dibuat:{' '}
                <span className="font-mono-tabular">{successInfo.fileName}</span>
              </p>
              <p className="mt-0.5 text-text-secondary">
                {successInfo.imageCount} gambar dikonversi menjadi {successInfo.pageCount} halaman (
                {formatFileSize(successInfo.data.byteLength)}).
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                onOpenConvertedDocument({
                  name: successInfo.fileName,
                  size: successInfo.data.byteLength,
                  numPages: successInfo.pageCount,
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
          aria-label="Area unggah gambar untuk dikonversi ke PDF"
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
                <ImagePlus className="h-5 w-5" />
              )}
            </div>

            <div className="space-y-2">
              <h2 className="text-xl font-semibold tracking-tight text-text sm:text-2xl">
                {isExternalDragActive
                  ? 'Lepaskan gambar di sini'
                  : 'Pilih gambar PNG, JPG, atau WebP'}
              </h2>
              <p className="text-sm leading-relaxed text-text-secondary">
                Tarik dan lepaskan satu atau beberapa gambar ke area ini. Atur urutan, orientasi,
                ukuran kertas, dan margin sebelum menyimpannya sebagai PDF lokal.
              </p>
            </div>

            <div className="pt-1">
              <Button onClick={handlePickFiles} disabled={isBusy}>
                {isImporting ? 'Memeriksa gambar...' : 'Pilih file gambar'}
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* Action bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-surface/60 px-4 py-3 text-xs">
            <span className="flex items-center gap-2 text-text-secondary">
              {isImporting ? (
                <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
              ) : (
                <ImagePlus className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
              )}
              <span>
                {isExternalDragActive
                  ? 'Lepaskan gambar untuk menambahkannya ke akhir daftar.'
                  : `${items.length} gambar (${formatFileSize(totalSize)}) · Seret baris untuk mengubah urutan halaman.`}
              </span>
            </span>

            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={handlePickFiles}
                disabled={isBusy}
                className="min-h-[36px] px-3 text-xs"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tambah Gambar</span>
              </Button>
              <button
                type="button"
                onClick={handleClearAll}
                disabled={isBusy}
                className="inline-flex min-h-[36px] items-center rounded-lg border border-border bg-base px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-elevated hover:text-error disabled:opacity-50"
              >
                Bersihkan
              </button>
            </div>
          </div>

          {/* Layout & Orientation Settings */}
          <section
            aria-label="Pengaturan halaman PDF"
            className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-surface p-5 md:grid-cols-3"
          >
            {/* Page size */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-text-secondary">Ukuran Halaman</span>
              <div role="group" aria-label="Ukuran halaman PDF" className="grid grid-cols-3 gap-1.5">
                {PAGE_SIZE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={isBusy}
                    aria-pressed={pageSize === opt.value}
                    onClick={() => {
                      setPageSize(opt.value);
                      setIsSavedCurrentQueue(false);
                      setSuccessInfo(null);
                    }}
                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-lg border px-2 py-1.5 text-center transition-colors ${
                      pageSize === opt.value
                        ? 'border-accent bg-accent/10 text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    <span className="text-xs font-medium">{opt.label}</span>
                    <span className="text-xs text-text-secondary">{opt.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Orientation */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-text-secondary">Orientasi</span>
              <div role="group" aria-label="Orientasi halaman PDF" className="grid grid-cols-3 gap-1.5">
                {ORIENTATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={isBusy}
                    aria-pressed={orientation === opt.value}
                    onClick={() => {
                      setOrientation(opt.value);
                      setIsSavedCurrentQueue(false);
                      setSuccessInfo(null);
                    }}
                    className={`inline-flex min-h-[44px] items-center justify-center rounded-lg border px-2 text-xs font-medium transition-colors ${
                      orientation === opt.value
                        ? 'border-accent bg-accent/10 text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Margin */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-text-secondary">Margin</span>
              <div role="group" aria-label="Margin halaman PDF" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 md:grid-cols-2">
                {MARGIN_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={isBusy}
                    aria-pressed={margin === opt.value}
                    onClick={() => {
                      setMargin(opt.value);
                      setIsSavedCurrentQueue(false);
                      setSuccessInfo(null);
                    }}
                    className={`inline-flex min-h-[40px] items-center justify-between gap-1 rounded-lg border px-2.5 text-xs transition-colors ${
                      margin === opt.value
                        ? 'border-accent bg-accent/10 font-medium text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    <span className="shrink-0 font-mono-tabular text-xs text-text-secondary">
                      {opt.hint}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Ordered Image Queue */}
          <section aria-labelledby="image-queue-heading" className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 id="image-queue-heading" className="text-xs font-medium text-text-secondary">
                Urutan Gambar ({items.length} halaman)
              </h2>
              <span className="font-mono-tabular text-xs text-text-secondary">
                {formatFileSize(totalSize)}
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
                    className={`flex flex-col gap-3 px-4 py-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${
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

                      <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-base">
                        <img
                          src={item.previewUrl}
                          alt={item.name}
                          className="h-full w-full object-contain"
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <p title={item.name} className="truncate text-sm font-medium text-text">
                          {item.name}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular text-xs text-text-secondary">
                          <span className="uppercase">{item.format}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {item.width} × {item.height} px
                          </span>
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
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40 sm:h-9 sm:w-9"
                      >
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveItem(index, 1)}
                        disabled={index === items.length - 1 || isBusy}
                        aria-label={`Pindahkan ${item.name} ke bawah`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40 sm:h-9 sm:w-9"
                      >
                        <ArrowDown className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.id)}
                        disabled={isBusy}
                        aria-label={`Hapus ${item.name} dari daftar`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-base text-text-secondary transition-colors hover:border-error/40 hover:bg-error/10 hover:text-error disabled:opacity-40 sm:h-9 sm:w-9"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          {/* Output Name & Export Actions */}
          <section
            aria-label="Ekspor gambar ke PDF"
            className="mt-auto rounded-lg border border-border bg-surface p-5"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0 flex-1 space-y-1.5">
                <label
                  htmlFor="convert-pdf-output-name"
                  className="block text-xs font-medium text-text-secondary"
                >
                  Nama file PDF hasil
                </label>
                <input
                  id="convert-pdf-output-name"
                  type="text"
                  value={displayedOutputName}
                  disabled={isBusy}
                  onChange={(event) => {
                    setIsOutputNameDirty(true);
                    setIsSavedCurrentQueue(false);
                    setOutputName(event.target.value);
                  }}
                  placeholder="gambar-ke-pdf.pdf"
                  className="min-h-[44px] w-full rounded-lg border border-border bg-base px-3 text-sm text-text placeholder:text-text-secondary focus:border-accent disabled:opacity-60"
                />
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Button
                  variant="secondary"
                  onClick={() => void runConvert('preview')}
                  disabled={!canConvert}
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  <span>Pratinjau</span>
                </Button>
                <Button
                  variant="primary"
                  onClick={() => void runConvert('save')}
                  disabled={!canConvert}
                >
                  {isConverting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Mengonversi...</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>Konversi & Simpan PDF</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {isConverting && exportProgress && (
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
    </div>
  );
}
