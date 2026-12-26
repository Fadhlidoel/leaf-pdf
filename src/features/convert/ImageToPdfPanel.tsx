import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  FolderOpen,
  GripVertical,
  Loader2,
  Plus,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Button, RadioOptionCard, ToolAppHeader, useToast } from '../../components';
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
import { getSaveTerminology } from '../../utils/platform.ts';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import type { ImageQueueItem } from './types.ts';

interface ImageToPdfPanelProps {
  topSlot?: ReactNode;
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

const PAGE_SIZE_OPTIONS: { value: ImageToPdfPageSize; title: string; description: string }[] = [
  { value: 'a4', title: 'A4', description: 'Halaman dokumen standar 210 × 297 mm' },
  { value: 'letter', title: 'Letter', description: 'Halaman US Letter 216 × 279 mm' },
  { value: 'fit', title: 'Sesuai Ukuran Gambar', description: 'Menyesuaikan ukuran halaman dengan dimensi asli gambar' },
];

const ORIENTATION_OPTIONS: { value: ImageToPdfOrientation; label: string }[] = [
  { value: 'auto', label: 'Otomatis' },
  { value: 'portrait', label: 'Potret' },
  { value: 'landscape', label: 'Lanskap' },
];

const MARGIN_OPTIONS: { value: ImageToPdfMargin; label: string }[] = [
  { value: 'none', label: 'Tanpa Margin' },
  { value: 'small', label: 'Kecil' },
  { value: 'normal', label: 'Sedang' },
  { value: 'large', label: 'Besar' },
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
  topSlot,
  onOpenConvertedDocument,
  onDirtyChange,
  onBusyChange,
}: ImageToPdfPanelProps) {
  const { showToast } = useToast();
  const { saveAsPdf } = getSaveTerminology();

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

  const ingestFiles = useCallback(
    async (files: OpenedFile[]) => {
      if (files.length === 0) return;

      setIsImporting(true);
      setSuccessInfo(null);

      const added: ImageQueueItem[] = [];

      for (const file of files) {
        const validation = validateImageFile(file);
        if (!validation.ok) {
          showToast({
            variant: 'error',
            title: `File ditolak: ${file.name}`,
            description: validation.message,
          });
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
          showToast({
            variant: 'error',
            title: `Gagal membaca ${file.name}`,
            description: 'File gambar mungkin rusak atau tidak didukung.',
          });
        }
      }

      if (added.length > 0) {
        setItems((prev) => [...prev, ...added]);
        setIsSavedCurrentQueue(false);
      }

      setIsImporting(false);
    },
    [showToast],
  );

  const handlePickFiles = useCallback(async () => {
    if (isBusy) return;
    try {
      const files = await fileService.openFiles({
        multiple: true,
        filters: [{ name: 'Gambar (PNG, JPG, WebP)', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      });
      await ingestFiles(files);
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal membuka pemilih file',
        description: 'Silakan coba lagi.',
      });
    }
  }, [ingestFiles, isBusy, showToast]);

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
      showToast({
        variant: 'error',
        title: 'Gagal membaca file gambar dari perangkat',
      });
    }
  }

  function handleRowDragStart(event: DragEvent<HTMLTableRowElement>, id: string) {
    if (isBusy) {
      event.preventDefault();
      return;
    }
    setDraggingId(id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  }

  function handleRowDragOver(event: DragEvent<HTMLTableRowElement>, targetId: string) {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverId !== targetId) {
      setDragOverId(targetId);
    }
  }

  function handleRowDrop(event: DragEvent<HTMLTableRowElement>, targetId: string) {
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
      showToast({
        variant: 'success',
        title: `PDF berhasil dibuat: ${exported.fileName}`,
      });
    } catch (error) {
      showToast({
        variant: 'error',
        title: 'Gagal mengonversi gambar ke PDF',
        description: error instanceof Error ? error.message : 'Terjadi kesalahan.',
      });
    } finally {
      setIsConverting(false);
    }
  }

  const canConvert = items.length > 0 && !isBusy;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text">
      <ToolAppHeader />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      {/* Left/Main Stage (~70%) */}
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-6 sm:px-7"
        onDragEnter={handleExternalDragEnter}
        onDragOver={handleExternalDragOver}
        onDragLeave={handleExternalDragLeave}
        onDrop={(e) => void handleExternalDrop(e)}
      >
        {/* Drag overlay when queue has items */}
        {isExternalDragActive && items.length > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-accent bg-base/88"
          >
            <div className="text-center">
              <p className="text-sm font-semibold text-text">Lepaskan gambar untuk masuk ke antrean</p>
              <p className="mt-1 text-xs text-text-secondary">
                PNG, JPG, dan WebP akan ditambahkan ke urutan halaman PDF.
              </p>
            </div>
          </div>
        )}

        {/* Header Row */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
              Konversi Gambar ke PDF
            </h1>
            <p className="mt-0.5 text-[12px] text-text-secondary">
              Gabungkan gambar PNG, JPG, atau WebP menjadi satu dokumen PDF offline
            </p>
          </div>

          {items.length > 0 && (
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={() => void handlePickFiles()}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tambah Gambar</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={handleClearAll}
                className="text-text-secondary hover:text-error"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hapus Semua</span>
              </Button>
            </div>
          )}
        </div>

        {/* Mode Switcher */}
        {topSlot}

        {/* In-Place Conversion Success Strip */}
        {successInfo && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/40 bg-[var(--status-success-bg)] px-4 py-3 text-xs"
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
              <div>
                <p className="font-medium text-text">
                  PDF siap: <span className="font-mono-tabular">{successInfo.fileName}</span>
                </p>
                <p className="font-mono-tabular text-[11px] text-text-secondary">
                  {successInfo.imageCount} gambar → {successInfo.pageCount} halaman ·{' '}
                  {formatFileSize(successInfo.data.byteLength)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  onOpenConvertedDocument({
                    name: successInfo.fileName,
                    size: successInfo.data.byteLength,
                    numPages: successInfo.pageCount,
                    data: successInfo.data,
                  })
                }
              >
                <Eye className="h-3 w-3" aria-hidden="true" />
                <span>Buka</span>
              </Button>
              <button
                type="button"
                onClick={() => setSuccessInfo(null)}
                aria-label="Tutup banner"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary hover:bg-hover hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Converting Progress Strip */}
        {isConverting && exportProgress && (
          <div className="rounded-lg border border-border bg-surface px-4 py-3">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-text-secondary">{exportProgress.label}</span>
              <span className="font-mono-tabular font-medium text-accent">
                {Math.round(exportProgress.percent)}%
              </span>
            </div>
            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-border">
              <div
                className="h-full rounded-full bg-accent transition-all duration-150"
                style={{ width: `${Math.max(5, Math.min(100, exportProgress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {/* Empty Dropzone or Image Queue Table */}
        {items.length === 0 ? (
          <div
            className={`flex min-h-[260px] flex-1 flex-col items-center justify-center rounded-[10px] border-[1.5px] border-dashed px-6 py-12 text-center transition-colors duration-150 ${
              isExternalDragActive
                ? 'border-accent bg-[rgba(203,242,61,0.06)]'
                : 'border-border-strong bg-surface-elevated/40'
            }`}
          >
            <Upload
              className={`h-9 w-9 transition-colors duration-150 ${
                isExternalDragActive ? 'text-accent' : 'text-text-muted'
              }`}
              aria-hidden="true"
            />
            <p className="mt-3 text-sm font-semibold text-text">
              Lepaskan gambar ke sini untuk dijadikan PDF
            </p>
            <p className="mt-1 max-w-md text-xs text-text-secondary">
              Mendukung PNG, JPG, dan WebP secara lokal. Urutan gambar dapat diatur ulang dengan
              seret dan lepas.
            </p>
            <div className="mt-5">
              <Button
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={() => void handlePickFiles()}
              >
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                <span>Pilih Gambar</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full min-w-[580px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border text-[12px] font-medium text-text-muted">
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Gambar
                  </th>
                  <th scope="col" className="w-24 px-4 py-2.5 font-medium">
                    Format
                  </th>
                  <th scope="col" className="w-32 px-4 py-2.5 font-medium">
                    Dimensi
                  </th>
                  <th scope="col" className="w-24 px-4 py-2.5 text-right font-medium">
                    Ukuran
                  </th>
                  <th scope="col" className="w-28 px-4 py-2.5 text-right font-medium">
                    Urutan
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-[13px]">
                {items.map((item, index) => {
                  const isDragged = draggingId === item.id;
                  const isDragTarget = dragOverId === item.id && draggingId !== item.id;

                  return (
                    <tr
                      key={item.id}
                      draggable={!isBusy}
                      onDragStart={(e) => handleRowDragStart(e, item.id)}
                      onDragOver={(e) => handleRowDragOver(e, item.id)}
                      onDrop={(e) => handleRowDrop(e, item.id)}
                      onDragEnd={handleRowDragEnd}
                      className={`h-[50px] transition-colors duration-150 ${
                        isDragTarget
                          ? 'bg-[var(--accent-row-bg)]'
                          : isDragged
                            ? 'opacity-45'
                            : 'hover:bg-hover'
                      }`}
                    >
                      <td className="px-4 py-1.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <GripVertical
                            className="h-4 w-4 shrink-0 cursor-grab text-text-muted active:cursor-grabbing"
                            aria-hidden="true"
                          />
                          <span className="w-5 shrink-0 font-mono-tabular text-[11px] text-text-muted">
                            {index + 1}
                          </span>
                          <img
                            src={item.previewUrl}
                            alt=""
                            className="h-8 w-8 shrink-0 rounded-[4px] border border-border bg-base object-cover"
                          />
                          <span title={item.name} className="truncate font-medium text-text">
                            {item.name}
                          </span>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-4 py-1.5">
                        <span className="rounded-md border border-border bg-surface-elevated px-2 py-0.5 font-mono-tabular text-[11px] uppercase text-text-secondary">
                          {item.format === 'jpeg' ? 'JPG' : item.format}
                        </span>
                      </td>

                      <td className="whitespace-nowrap px-4 py-1.5 font-mono-tabular text-[12px] text-text-secondary">
                        {item.width} × {item.height}
                      </td>

                      <td className="whitespace-nowrap px-4 py-1.5 text-right font-mono-tabular text-[12px] text-text-secondary">
                        {formatFileSize(item.size)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-1.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy || index === 0}
                            onClick={() => handleMoveItem(index, -1)}
                            aria-label={`Naikkan ${item.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-elevated hover:text-text disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || index === items.length - 1}
                            onClick={() => handleMoveItem(index, 1)}
                            aria-label={`Turunkan ${item.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-elevated hover:text-text disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRemoveItem(item.id)}
                            aria-label={`Hapus ${item.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-elevated hover:text-error disabled:opacity-30"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Right Settings Inspector (320px matching BatchQueueWorkspace) */}
      <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-surface lg:w-[320px] lg:border-t-0 lg:border-l">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-4">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold text-text">Pengaturan Gambar ke PDF</h2>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {/* Page Size Radio Cards */}
          <div className="space-y-2.5" role="radiogroup" aria-label="Ukuran halaman">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Ukuran Halaman
            </p>
            <div className="space-y-2">
              {PAGE_SIZE_OPTIONS.map((opt) => (
                <RadioOptionCard
                  key={opt.value}
                  title={opt.title}
                  description={opt.description}
                  selected={pageSize === opt.value}
                  disabled={isBusy}
                  onSelect={() => {
                    setPageSize(opt.value);
                    setIsSavedCurrentQueue(false);
                  }}
                />
              ))}
            </div>
          </div>

          {/* Orientation */}
          {pageSize !== 'fit' && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                Orientasi
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {ORIENTATION_OPTIONS.map((opt) => {
                  const selected = orientation === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={selected}
                      onClick={() => {
                        setOrientation(opt.value);
                        setIsSavedCurrentQueue(false);
                      }}
                      className={`h-8 rounded-md border text-xs font-medium transition-colors duration-150 disabled:opacity-45 ${
                        selected
                          ? 'border-accent bg-[var(--accent-soft)] text-accent'
                          : 'border-border-control bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Margin */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Margin Halaman
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {MARGIN_OPTIONS.map((opt) => {
                const selected = margin === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={isBusy}
                    aria-pressed={selected}
                    onClick={() => {
                      setMargin(opt.value);
                      setIsSavedCurrentQueue(false);
                    }}
                    className={`h-8 rounded-md border text-xs font-medium transition-colors duration-150 disabled:opacity-45 ${
                      selected
                        ? 'border-accent bg-[var(--accent-soft)] text-accent'
                        : 'border-border-control bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Output Filename */}
          <div className="space-y-1.5">
            <label
              htmlFor="image-to-pdf-filename"
              className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
            >
              Nama File Output
            </label>
            <input
              id="image-to-pdf-filename"
              type="text"
              disabled={isBusy || items.length === 0}
              value={displayedOutputName}
              onChange={(e) => {
                setOutputName(e.target.value);
                setIsOutputNameDirty(true);
                setIsSavedCurrentQueue(false);
              }}
              placeholder="gambar-ke-pdf.pdf"
              className="h-9 w-full rounded-md border border-border-control bg-surface-elevated px-3 font-mono-tabular text-[12px] text-text placeholder:text-text-muted focus:border-accent disabled:opacity-45"
            />
          </div>

          {/* Summary Card */}
          {items.length > 0 && (
            <div className="rounded-lg border border-border bg-base p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                Ringkasan
              </p>
              <p className="mt-1.5 font-mono-tabular text-[12px] text-text-secondary">
                <span className="text-text">{items.length}</span> gambar ·{' '}
                {formatFileSize(totalSize)}
              </p>
              <p className="mt-0.5 text-[11px] text-text-muted">
                Output: 1 PDF ({items.length} halaman)
              </p>
            </div>
          )}
        </div>

        {/* Sticky Inspector Footer */}
        <div className="shrink-0 space-y-2 border-t border-border p-4">
          <Button
            variant="primary"
            size="lg"
            disabled={!canConvert}
            onClick={() => void runConvert('save')}
            className="w-full"
          >
            {isConverting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Membuat PDF...</span>
              </>
            ) : (
              <span>
                {saveAsPdf} ({items.length})
              </span>
            )}
          </Button>

          {items.length > 0 && (
            <Button
              variant="secondary"
              size="md"
              disabled={!canConvert}
              onClick={() => void runConvert('preview')}
              className="w-full text-xs"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Buka Langsung di Penampil</span>
            </Button>
          )}
        </div>
      </aside>
      </div>
    </div>
  );
}
