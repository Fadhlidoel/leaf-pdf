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
  CheckCircle2,
  Eye,
  GripVertical,
  Loader2,
  Plus,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  Button,
  ToolInputDropzone,
  UnlockPdfModal,
  useToast,
  type TabProgress,
} from '../../components';
import {
  fileService,
  resolveBrowserFileLocation,
  type OpenedFile,
} from '../../services/file';
import {
  buildSuggestedMergeFileName,
  isPdfPasswordError,
  mergePdfPageSpecs,
  normalizePdfFileName,
  openPdfDocument,
  validatePdfFile,
  type PDFDocumentProxy,
  type PdfDocumentSession,
} from '../../services/pdf';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import { PageThumbCanvas } from './PageThumbCanvas.tsx';
import { PageZoomModal } from './PageZoomModal.tsx';

/**
 * DESIGN.md Section 2E: Source File Coding palette for Merge Visual Grid.
 */
const SOURCE_FILE_COLORS = ['#2DD4BF', '#F59E0B', '#60A5FA', '#A78BFA'] as const;

interface LoadedMergeSource {
  id: string;
  name: string;
  size: number;
  data: Uint8Array;
  color: string;
  session: PdfDocumentSession;
  pdfDoc: PDFDocumentProxy;
}

interface MergePageCardItem {
  id: string;
  sourceId: string;
  sourcePageNumber: number;
  rotationDelta: 0 | 90 | 180 | 270;
}

interface ExportedMergeInfo {
  fileName: string;
  totalPages: number;
  fileCount: number;
  data: Uint8Array;
}

interface MergeGridWorkspaceProps {
  modeSwitcher: ReactNode;
  onOpenMergedDocument: (doc: OpenedPdfDocument) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function reorderList<T>(list: T[], fromIndex: number, toIndex: number): T[] {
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

function nextRotation(current: 0 | 90 | 180 | 270): 0 | 90 | 180 | 270 {
  return (((current + 90) % 360) as 0 | 90 | 180 | 270);
}

export function MergeGridWorkspace({
  modeSwitcher,
  onOpenMergedDocument,
  onDocumentSaved,
  onProgressChange,
}: MergeGridWorkspaceProps) {
  const { showToast } = useToast();

  const [sources, setSources] = useState<LoadedMergeSource[]>([]);
  const [pages, setPages] = useState<MergePageCardItem[]>([]);
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [outputName, setOutputName] = useState('');
  const [isOutputNameDirty, setIsOutputNameDirty] = useState(false);

  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportedInfo, setExportedInfo] = useState<ExportedMergeInfo | null>(null);
  const [pendingUnlockFile, setPendingUnlockFile] = useState<OpenedFile | null>(null);

  // External file drop vs internal thumbnail / source-file drag-reorder
  const [isExternalDragActive, setIsExternalDragActive] = useState(false);
  const externalDragDepthRef = useRef(0);
  const [draggingPageId, setDraggingPageId] = useState<string | null>(null);
  const [dragOverPageId, setDragOverPageId] = useState<string | null>(null);
  const [draggingSourceId, setDraggingSourceId] = useState<string | null>(null);
  const [dragOverSourceId, setDragOverSourceId] = useState<string | null>(null);

  // Zoom preview modal
  const [zoomPageId, setZoomPageId] = useState<string | null>(null);

  const colorCursorRef = useRef(0);
  const sessionsRef = useRef<Set<PdfDocumentSession>>(new Set());

  useEffect(() => {
    const sessions = sessionsRef.current;
    return () => {
      for (const session of sessions) {
        void session.destroy();
      }
      sessions.clear();
    };
  }, []);

  useEffect(() => {
    onProgressChange?.({
      isProcessing: isExporting,
      label: isExporting ? 'Menggabungkan...' : undefined,
    });
  }, [isExporting, onProgressChange]);

  const sourcesById = useMemo(() => {
    const map = new Map<string, LoadedMergeSource>();
    for (const src of sources) {
      map.set(src.id, src);
    }
    return map;
  }, [sources]);

  const pageCountBySource = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of pages) {
      counts.set(p.sourceId, (counts.get(p.sourceId) ?? 0) + 1);
    }
    return counts;
  }, [pages]);

  const suggestedFileName = useMemo(
    () => buildSuggestedMergeFileName(sources),
    [sources],
  );
  const displayedOutputName = isOutputNameDirty ? outputName : suggestedFileName;

  const ingestOpenedFiles = useCallback(
    async (files: OpenedFile[]) => {
      if (files.length === 0) return;
      setIsLoadingFiles(true);
      setExportedInfo(null);

      const addedSources: LoadedMergeSource[] = [];
      const addedPages: MergePageCardItem[] = [];

      for (const file of files) {
        const validation = validatePdfFile(file);
        if (!validation.ok) {
          showToast({
            variant: 'error',
            title: `File ditolak: ${file.name}`,
            description: validation.message,
          });
          continue;
        }

        try {
          const session = await openPdfDocument(file.data);
          sessionsRef.current.add(session);

          const sourceId = createId('src');
          const color =
            SOURCE_FILE_COLORS[colorCursorRef.current % SOURCE_FILE_COLORS.length];
          colorCursorRef.current += 1;

          addedSources.push({
            id: sourceId,
            name: file.name,
            size: file.size,
            data: file.data,
            color,
            session,
            pdfDoc: session.doc,
          });

          const total = session.doc.numPages;
          for (let pageNum = 1; pageNum <= total; pageNum += 1) {
            addedPages.push({
              id: createId('pg'),
              sourceId,
              sourcePageNumber: pageNum,
              rotationDelta: 0,
            });
          }
        } catch (error) {
          if (isPdfPasswordError(error)) {
            setPendingUnlockFile(file);
          } else {
            showToast({
              variant: 'error',
              title: `Gagal memuat ${file.name}`,
              description: 'File mungkin rusak atau bukan PDF yang valid.',
            });
          }
        }
      }

      if (addedSources.length > 0) {
        setSources((prev) => [...prev, ...addedSources]);
        setPages((prev) => [...prev, ...addedPages]);
      }

      setIsLoadingFiles(false);
    },
    [showToast],
  );

  const handleAddPdfClick = useCallback(async () => {
    if (isLoadingFiles || isExporting) return;
    try {
      const files = await fileService.openFiles({
        multiple: true,
        filters: [{ name: 'Dokumen PDF', extensions: ['pdf'] }],
      });
      await ingestOpenedFiles(files);
    } catch {
      showToast({ variant: 'error', title: 'Gagal membuka pemilih file' });
    }
  }, [ingestOpenedFiles, isExporting, isLoadingFiles, showToast]);

  const handleExternalDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (draggingPageId || draggingSourceId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsExternalDragActive(true);
    }
  };

  const handleExternalDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (draggingPageId || draggingSourceId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    if (!isExternalDragActive && event.dataTransfer?.types.includes('Files')) {
      setIsExternalDragActive(true);
    }
  };

  const handleExternalDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (draggingPageId || draggingSourceId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1);
    if (externalDragDepthRef.current === 0) {
      setIsExternalDragActive(false);
    }
  };

  const handleExternalDrop = async (event: DragEvent<HTMLDivElement>) => {
    if (draggingPageId || draggingSourceId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = 0;
    setIsExternalDragActive(false);

    if (isLoadingFiles || isExporting) return;
    const dropped = event.dataTransfer?.files;
    if (!dropped || dropped.length === 0) return;

    const opened: OpenedFile[] = [];
    for (let i = 0; i < dropped.length; i += 1) {
      const raw = dropped[i];
      const item = event.dataTransfer?.items?.[i];
      const entryPath =
        item && typeof item.webkitGetAsEntry === 'function'
          ? item.webkitGetAsEntry()?.fullPath
          : undefined;
      const loc = resolveBrowserFileLocation(raw, entryPath);
      try {
        opened.push({
          name: raw.name,
          size: raw.size,
          type: raw.type || 'application/octet-stream',
          data: new Uint8Array(await raw.arrayBuffer()),
          path: loc.path,
          location: loc.location,
        });
      } catch {
        showToast({ variant: 'error', title: `Gagal membaca ${raw.name}` });
      }
    }
    await ingestOpenedFiles(opened);
  };

  const handleRemoveSource = useCallback((sourceId: string) => {
    setExportedInfo(null);
    setSources((prev) => {
      const target = prev.find((s) => s.id === sourceId);
      if (target) {
        sessionsRef.current.delete(target.session);
        void target.session.destroy();
      }
      return prev.filter((s) => s.id !== sourceId);
    });
    setPages((prev) => prev.filter((p) => p.sourceId !== sourceId));
  }, []);

  const handleRotatePage = useCallback((pageId: string) => {
    setExportedInfo(null);
    setPages((prev) =>
      prev.map((p) =>
        p.id === pageId ? { ...p, rotationDelta: nextRotation(p.rotationDelta) } : p,
      ),
    );
  }, []);

  const handleDeletePage = useCallback((pageId: string) => {
    setExportedInfo(null);
    setPages((prev) => prev.filter((p) => p.id !== pageId));
    setSelectedPageId((curr) => (curr === pageId ? null : curr));
    setZoomPageId((curr) => (curr === pageId ? null : curr));
  }, []);

  // Thumbnail cross-file drag-and-drop reorder
  const handleThumbDragStart = (event: DragEvent<HTMLDivElement>, pageId: string) => {
    if (isExporting) {
      event.preventDefault();
      return;
    }
    setDraggingPageId(pageId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', pageId);
  };

  const handleThumbDragOver = (event: DragEvent<HTMLDivElement>, targetPageId: string) => {
    if (!draggingPageId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverPageId !== targetPageId) {
      setDragOverPageId(targetPageId);
    }
  };

  const handleThumbDrop = (event: DragEvent<HTMLDivElement>, targetPageId: string) => {
    if (!draggingPageId) return;
    event.preventDefault();
    event.stopPropagation();

    if (draggingPageId !== targetPageId) {
      setExportedInfo(null);
      setPages((prev) => {
        const fromIdx = prev.findIndex((p) => p.id === draggingPageId);
        const toIdx = prev.findIndex((p) => p.id === targetPageId);
        return reorderList(prev, fromIdx, toIdx);
      });
    }

    setDraggingPageId(null);
    setDragOverPageId(null);
  };

  const handleThumbDragEnd = () => {
    setDraggingPageId(null);
    setDragOverPageId(null);
  };

  // Source File card drag-reorder in right inspector (reorders entire source files & their pages)
  const handleSourceDragStart = (event: DragEvent<HTMLLIElement>, sourceId: string) => {
    if (isExporting) {
      event.preventDefault();
      return;
    }
    setDraggingSourceId(sourceId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', sourceId);
  };

  const handleSourceDragOver = (event: DragEvent<HTMLLIElement>, targetSourceId: string) => {
    if (!draggingSourceId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverSourceId !== targetSourceId) {
      setDragOverSourceId(targetSourceId);
    }
  };

  const handleSourceDrop = (event: DragEvent<HTMLLIElement>, targetSourceId: string) => {
    if (!draggingSourceId) return;
    event.preventDefault();
    event.stopPropagation();

    if (draggingSourceId !== targetSourceId) {
      setExportedInfo(null);
      setSources((prev) => {
        const fromIdx = prev.findIndex((s) => s.id === draggingSourceId);
        const toIdx = prev.findIndex((s) => s.id === targetSourceId);
        const reordered = reorderList(prev, fromIdx, toIdx);
        const orderRank = new Map(reordered.map((s, idx) => [s.id, idx]));
        setPages((prevPages) =>
          prevPages
            .slice()
            .sort(
              (a, b) =>
                (orderRank.get(a.sourceId) ?? 0) - (orderRank.get(b.sourceId) ?? 0),
            ),
        );
        return reordered;
      });
    }

    setDraggingSourceId(null);
    setDragOverSourceId(null);
  };

  const handleSourceDragEnd = () => {
    setDraggingSourceId(null);
    setDragOverSourceId(null);
  };

  const handleExportMerged = useCallback(async () => {
    if (pages.length === 0 || isExporting) return;

    setIsExporting(true);
    try {
      const sourceMap = new Map(
        sources.map((s) => [s.id, { name: s.name, data: s.data }] as const),
      );
      const specs = pages.map((p) => ({
        sourceId: p.sourceId,
        pageNumber: p.sourcePageNumber,
        rotationDelta: p.rotationDelta,
      }));

      const finalFileName = normalizePdfFileName(displayedOutputName, suggestedFileName);
      const result = await mergePdfPageSpecs(sourceMap, specs, finalFileName);

      await fileService.saveFile(result.data, {
        defaultName: result.suggestedFileName,
        mimeType: 'application/pdf',
      });

      const savedDoc: OpenedPdfDocument = {
        name: result.suggestedFileName,
        size: result.data.byteLength,
        numPages: result.totalPages,
        data: result.data,
      };
      onDocumentSaved?.(savedDoc);

      setExportedInfo({
        fileName: result.suggestedFileName,
        totalPages: result.totalPages,
        fileCount: result.fileCount,
        data: result.data,
      });

      showToast({
        variant: 'success',
        title: `PDF berhasil digabungkan: ${result.suggestedFileName}`,
        description: `${result.totalPages} halaman dari ${result.fileCount} file.`,
      });
    } catch (error) {
      showToast({
        variant: 'error',
        title: 'Gagal menggabungkan PDF',
        description:
          error instanceof Error ? error.message : 'Terjadi kesalahan saat menggabungkan PDF.',
      });
    } finally {
      setIsExporting(false);
    }
  }, [
    displayedOutputName,
    isExporting,
    onDocumentSaved,
    pages,
    showToast,
    sources,
    suggestedFileName,
  ]);

  const zoomPage = zoomPageId ? (pages.find((p) => p.id === zoomPageId) ?? null) : null;
  const zoomSource = zoomPage ? (sourcesById.get(zoomPage.sourceId) ?? null) : null;
  const zoomOutputIndex = zoomPage ? pages.findIndex((p) => p.id === zoomPage.id) + 1 : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text lg:flex-row">
      {/* Left/Main Visual Grid Stage (~70%, independent vertical scroll) */}
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-6 sm:px-7"
        onDragEnter={handleExternalDragEnter}
        onDragOver={handleExternalDragOver}
        onDragLeave={handleExternalDragLeave}
        onDrop={(e) => void handleExternalDrop(e)}
      >
        {isExternalDragActive && pages.length > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-accent bg-base/88"
          >
            <div className="text-center">
              <p className="text-sm font-semibold text-text">
                Lepaskan file PDF untuk ditambahkan ke daftar
              </p>
              <p className="mt-1 text-xs text-text-secondary">
                Halaman dari PDF baru akan diberi kode warna unik.
              </p>
            </div>
          </div>
        )}

        {/* Header Row matching reference/04-merge.jpeg */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
              Gabung &amp; Pisah
            </h1>
            <p className="mt-0.5 text-[12px] text-text-secondary">
              Satukan beberapa dokumen PDF menjadi satu file
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {modeSwitcher}
            <Button
              variant="secondary"
              size="md"
              disabled={isLoadingFiles || isExporting}
              onClick={() => void handleAddPdfClick()}
            >
              {isLoadingFiles ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
              ) : (
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Tambah PDF</span>
            </Button>
          </div>
        </div>

        {/* In-place export success strip */}
        {exportedInfo && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/40 bg-[var(--status-success-bg)] px-4 py-3 text-xs"
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
              <div>
                <p className="font-medium text-text">
                  PDF gabungan siap:{' '}
                  <span className="font-mono-tabular">{exportedInfo.fileName}</span>
                </p>
                <p className="font-mono-tabular text-[11px] text-text-secondary">
                  {exportedInfo.totalPages} halaman dari {exportedInfo.fileCount} file ·{' '}
                  {formatFileSize(exportedInfo.data.byteLength)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  onOpenMergedDocument({
                    name: exportedInfo.fileName,
                    size: exportedInfo.data.byteLength,
                    numPages: exportedInfo.totalPages,
                    data: exportedInfo.data,
                  })
                }
              >
                <Eye className="h-3 w-3" aria-hidden="true" />
                <span>Buka</span>
              </Button>
              <button
                type="button"
                onClick={() => setExportedInfo(null)}
                aria-label="Tutup banner"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary hover:bg-hover hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Empty State or Color-Coded Page Thumbnail Grid */}
        {pages.length === 0 ? (
          <ToolInputDropzone
            title="Lepaskan 2 atau lebih file PDF ke sini untuk digabung"
            description="Setiap file sumber ditandai garis warna 3px unik di atas pratinjau. Seret halaman untuk mengatur ulang urutan lintas file."
            browseLabel="Pilih File PDF"
            isDragActive={isExternalDragActive}
            showRecentFiles
            onBrowseFiles={() => void handleAddPdfClick()}
            onPickRecentFile={(file) => void ingestOpenedFiles([file])}
            onRecentError={(msg) => showToast({ variant: 'error', title: msg })}
          />
        ) : (
          <div className="grid grid-cols-2 gap-4 pb-4 sm:grid-cols-3 xl:grid-cols-4">
            {pages.map((pageItem, index) => {
              const source = sourcesById.get(pageItem.sourceId);
              if (!source) return null;

              const isDragged = draggingPageId === pageItem.id;
              const isDropTarget =
                dragOverPageId === pageItem.id && draggingPageId !== pageItem.id;
              const isSelected = selectedPageId === pageItem.id;

              return (
                <div
                  key={pageItem.id}
                  draggable={!isExporting}
                  onClick={() => setSelectedPageId(pageItem.id)}
                  onDragStart={(e) => handleThumbDragStart(e, pageItem.id)}
                  onDragOver={(e) => handleThumbDragOver(e, pageItem.id)}
                  onDrop={(e) => handleThumbDrop(e, pageItem.id)}
                  onDragEnd={handleThumbDragEnd}
                  style={
                    isDropTarget || isSelected
                      ? undefined
                      : { borderTopColor: source.color, borderTopWidth: '3px' }
                  }
                  className={`group relative flex flex-col overflow-hidden rounded-lg bg-surface transition-all duration-150 ${
                    isDropTarget || isSelected
                      ? 'border-[1.5px] border-accent'
                      : 'border border-border hover:border-border-strong'
                  } ${isDragged ? 'opacity-45' : ''}`}
                >
                  {/* Color-coded top indicator strip when selected (keeps 3px source coding visible!) */}
                  {(isDropTarget || isSelected) && (
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: source.color }}
                      className="h-[3px] w-full shrink-0"
                    />
                  )}

                  {/* Color-tinted Source Header matching reference/04-merge.jpeg */}
                  <div
                    style={{ backgroundColor: `${source.color}14` }}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <span
                      title={source.name}
                      style={{ color: source.color }}
                      className="truncate text-[11px] font-semibold"
                    >
                      {source.name}
                    </span>
                    {pageItem.rotationDelta !== 0 && (
                      <span className="shrink-0 rounded bg-surface-elevated px-1.5 py-0.5 font-mono-tabular text-[10px] text-accent">
                        {pageItem.rotationDelta}°
                      </span>
                    )}
                  </div>

                  {/* Page Thumbnail + Hover Quick Actions (Zoom, Rotate 90°, Delete) */}
                  <div className="relative px-3 pt-2.5">
                    <PageThumbCanvas
                      pdfDoc={source.pdfDoc}
                      pageNumber={pageItem.sourcePageNumber}
                      rotationDelta={pageItem.rotationDelta}
                    />

                    <div
                      className={`absolute top-4 right-4 flex items-center gap-1 transition-opacity duration-150 ${
                        isSelected
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setZoomPageId(pageItem.id);
                        }}
                        aria-label={`Pratinjau perbesar halaman ${index + 1}`}
                        title="Pratinjau Perbesar"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-strong bg-surface-elevated/95 text-text shadow-floating transition-colors hover:border-accent hover:text-accent"
                      >
                        <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRotatePage(pageItem.id);
                        }}
                        aria-label={`Putar halaman ${index + 1} 90 derajat`}
                        title="Putar 90°"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-strong bg-surface-elevated/95 text-text shadow-floating transition-colors hover:border-accent hover:text-accent"
                      >
                        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeletePage(pageItem.id);
                        }}
                        aria-label={`Hapus halaman ${index + 1}`}
                        title="Hapus Halaman"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-strong bg-surface-elevated/95 text-text shadow-floating transition-colors hover:border-error hover:text-error"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-[11px] text-text-secondary">
                    <span className="shrink-0 font-mono-tabular font-medium text-text">
                      Halaman {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-right text-text-muted">
                      {source.name}
                    </span>
                    <GripVertical
                      className="h-3.5 w-3.5 shrink-0 cursor-grab text-text-muted active:cursor-grabbing"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right Settings Inspector (320px, pinned footer matching reference/04-merge.jpeg) */}
      <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-surface lg:w-[320px] lg:border-t-0 lg:border-l">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-4">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold text-text">Pengaturan Gabung</h2>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {/* Source Files List with drag-reorder & color dot */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              File Sumber ({sources.length})
            </p>
            {sources.length === 0 ? (
              <p className="rounded-lg border border-border bg-base px-3.5 py-3 text-xs text-text-muted">
                Belum ada file PDF ditambahkan.
              </p>
            ) : (
              <ul className="space-y-2">
                {sources.map((src) => {
                  const remaining = pageCountBySource.get(src.id) ?? 0;
                  const isSourceDrop =
                    dragOverSourceId === src.id && draggingSourceId !== src.id;
                  return (
                    <li
                      key={src.id}
                      draggable={!isExporting && sources.length > 1}
                      onDragStart={(e) => handleSourceDragStart(e, src.id)}
                      onDragOver={(e) => handleSourceDragOver(e, src.id)}
                      onDrop={(e) => handleSourceDrop(e, src.id)}
                      onDragEnd={handleSourceDragEnd}
                      className={`flex items-center justify-between gap-2 rounded-lg border bg-surface-elevated px-2.5 py-2.5 transition-colors duration-150 ${
                        isSourceDrop
                          ? 'border-accent bg-[var(--accent-row-bg)]'
                          : 'border-border hover:border-border-strong'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <GripVertical
                          className="h-3.5 w-3.5 shrink-0 cursor-grab text-text-muted active:cursor-grabbing"
                          aria-hidden="true"
                        />
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: src.color }}
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                        />
                        <div className="min-w-0">
                          <p
                            title={src.name}
                            className="truncate text-[13px] font-medium text-text"
                          >
                            {src.name}
                          </p>
                          <p className="font-mono-tabular text-[11px] text-text-muted">
                            {remaining} halaman · {formatFileSize(src.size)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isExporting}
                        onClick={() => handleRemoveSource(src.id)}
                        aria-label={`Hapus file ${src.name}`}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-hover hover:text-error disabled:opacity-40"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Output Filename */}
          <div className="space-y-1.5">
            <label
              htmlFor="merge-output-filename"
              className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
            >
              Nama File Output
            </label>
            <input
              id="merge-output-filename"
              type="text"
              disabled={isExporting || pages.length === 0}
              value={displayedOutputName}
              onChange={(e) => {
                setOutputName(e.target.value);
                setIsOutputNameDirty(true);
              }}
              placeholder="dokumen-gabungan.pdf"
              className="h-9 w-full rounded-md border border-border-control bg-surface-elevated px-3 font-mono-tabular text-[12px] text-text placeholder:text-text-muted focus:border-accent disabled:opacity-45"
            />
          </div>

          {/* Summary Card */}
          <div className="rounded-lg border border-border bg-base p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Ringkasan
            </p>
            <p className="mt-1.5 font-mono-tabular text-[12px] text-text-secondary">
              Total: <span className="font-medium text-text">{pages.length} halaman</span> dari{' '}
              <span className="font-medium text-text">{sources.length}</span> file
            </p>
            {sources.length === 1 && (
              <p className="mt-1 text-[11px] text-text-muted">
                Tambahkan PDF lain untuk menggabungkan, atau ekspor halaman yang sudah diatur.
              </p>
            )}
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 border-t border-border p-4">
          <Button
            variant="primary"
            size="lg"
            disabled={pages.length === 0 || isExporting}
            onClick={() => void handleExportMerged()}
            className="w-full"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Mengekspor PDF...</span>
              </>
            ) : (
              <span>Gabungkan &amp; Simpan PDF</span>
            )}
          </Button>
        </div>
      </aside>

      {/* Zoom Preview Modal */}
      <PageZoomModal
        isOpen={Boolean(zoomPage && zoomSource)}
        pdfDoc={zoomSource?.pdfDoc ?? null}
        pageNumber={zoomPage?.sourcePageNumber ?? 1}
        rotationDelta={zoomPage?.rotationDelta ?? 0}
        title={zoomSource?.name ?? ''}
        subtitle={
          zoomPage
            ? `Halaman Output ${zoomOutputIndex} (Halaman Asal ${zoomPage.sourcePageNumber})`
            : undefined
        }
        onRotate={zoomPage ? () => handleRotatePage(zoomPage.id) : undefined}
        onClose={() => setZoomPageId(null)}
      />

      {/* Unlock modal if user drops a password-protected PDF */}
      {pendingUnlockFile && (
        <UnlockPdfModal
          isOpen={Boolean(pendingUnlockFile)}
          fileName={pendingUnlockFile.name}
          fileData={pendingUnlockFile.data}
          onClose={() => setPendingUnlockFile(null)}
          onUnlocked={(unlocked) => {
            const orig = pendingUnlockFile;
            setPendingUnlockFile(null);
            void ingestOpenedFiles([
              {
                name: unlocked.name,
                size: unlocked.size,
                type: 'application/pdf',
                data: unlocked.data,
                path: orig.path,
                location: orig.location,
              },
            ]);
          }}
        />
      )}
    </div>
  );
}
