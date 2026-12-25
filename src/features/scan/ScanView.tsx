import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Crop,
  FileSearch,
  ImagePlus,
  Loader2,
  Plus,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { Button, UnsavedChangesModal, type TabProgress } from '../../components';
import { fileService, type OpenedFile } from '../../services/file';
import { validateImageFile } from '../../services/pdf';
import {
  analyzeScanImageQuality,
  BUILT_IN_SCAN_FILTER_PRESETS,
  buildCameraCaptureFileName,
  createDefaultScanQuad,
  createScanPreviewUrl,
  reorderScanPages,
  rotateScanAngle,
  type PerspectiveWarpResult,
  type ScanFilterPresetId,
  type ScanImageQualityReport,
  type ScanPageItem,
  type ScanQuadPoints,
} from '../../services/scan';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import { CameraCaptureModal, type CapturedCameraFrame } from './CameraCaptureModal.tsx';
import { FilterExportPanel } from './FilterExportPanel.tsx';
import { PerspectiveCropEditor } from './PerspectiveCropEditor.tsx';
import { ScanPageCard } from './ScanPageCard.tsx';
import { ScanPagePreviewModal } from './ScanPagePreviewModal.tsx';

// Lazy-load Stage 4 OCR panel so tesseract.js & OCR UI never inflate the initial bundle
const LazyOcrPanel = lazy(() =>
  import('./OcrPanel.tsx').then((mod) => ({ default: mod.OcrPanel })),
);

interface ScanViewProps {
  onBack: () => void;
  onOpenScannedDocument?: (doc: OpenedPdfDocument) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

interface RemovedPageUndo {
  page: ScanPageItem;
  index: number;
}

function createScanPageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `scan-${crypto.randomUUID()}`;
  }
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

type ScanWorkflowStage = 'pages' | 'crop' | 'filter' | 'ocr';

const PIPELINE_STEPS = [
  { id: 'pages', number: 1, label: 'Halaman', icon: ImagePlus, available: true },
  { id: 'crop', number: 2, label: 'Crop & Perspektif', icon: Crop, available: true },
  { id: 'filter', number: 3, label: 'Filter & PDF', icon: SlidersHorizontal, available: true },
  { id: 'ocr', number: 4, label: 'OCR Teks', icon: FileSearch, available: true },
] as const;

export function ScanView({
  onBack,
  onOpenScannedDocument,
  onDocumentSaved,
  onProgressChange,
}: ScanViewProps) {
  const [pages, setPages] = useState<ScanPageItem[]>([]);
  const [activeStage, setActiveStage] = useState<ScanWorkflowStage>('pages');
  const [activeCropPageId, setActiveCropPageId] = useState<string | null>(null);
  const [hasExportedCurrentState, setHasExportedCurrentState] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  useEffect(() => {
    onProgressChange?.({ isProcessing: isImporting });
  }, [isImporting, onProgressChange]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [removedUndo, setRemovedUndo] = useState<RemovedPageUndo | null>(null);

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraSessionCount, setCameraSessionCount] = useState(0);
  const [lastCameraQuality, setLastCameraQuality] = useState<ScanImageQualityReport | null>(null);
  const cameraCaptureCounterRef = useRef(0);

  const [previewPageId, setPreviewPageId] = useState<string | null>(null);
  const [isUnsavedModalOpen, setIsUnsavedModalOpen] = useState(false);

  // External file drop vs internal grid reorder drag state
  const [isExternalDragActive, setIsExternalDragActive] = useState(false);
  const externalDragDepthRef = useRef(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // Track all created ObjectURLs so unmount cleans up cleanly
  const previewUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const isDirty = pages.length > 0 && !hasExportedCurrentState;
  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const revokeUrl = useCallback((url: string) => {
    URL.revokeObjectURL(url);
    previewUrlsRef.current.delete(url);
  }, []);

  const ingestImageFiles = useCallback(async (files: OpenedFile[]) => {
    if (files.length === 0) return;

    setIsImporting(true);
    setErrorMessage(null);

    const added: ScanPageItem[] = [];
    const errors: string[] = [];

    for (const file of files) {
      const validation = validateImageFile(file);
      if (!validation.ok) {
        errors.push(validation.message);
        continue;
      }

      try {
        const quality = await analyzeScanImageQuality(file.data, validation.format);
        const previewUrl = createScanPreviewUrl(file.data, validation.format);
        previewUrlsRef.current.add(previewUrl);

        added.push({
          id: createScanPageId(),
          name: file.name,
          source: 'upload',
          format: validation.format,
          data: file.data,
          size: file.data.byteLength,
          width: quality.width,
          height: quality.height,
          previewUrl,
          rotation: 0,
          quad: createDefaultScanQuad(),
          isCropped: false,
          filterPresetId: 'original',
          quality,
          capturedAt: Date.now(),
        });
      } catch {
        errors.push(`Gagal memproses gambar "${file.name}". File mungkin rusak.`);
      }
    }

    if (added.length > 0) {
      setPages((prev) => [...prev, ...added]);
      setHasExportedCurrentState(false);
    }
    if (errors.length > 0) {
      setErrorMessage(errors.slice(0, 3).join(' '));
    }
    setIsImporting(false);
  }, []);

  const handlePickPhotos = useCallback(async () => {
    if (isImporting) return;
    setErrorMessage(null);
    try {
      const files = await fileService.openFiles({
        multiple: true,
        filters: [{ name: 'Foto Dokumen', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      });
      await ingestImageFiles(files);
    } catch {
      setErrorMessage('Gagal membuka pemilih foto perangkat. Silakan coba lagi.');
    }
  }, [ingestImageFiles, isImporting]);

  const handleOpenCamera = useCallback(() => {
    setErrorMessage(null);
    setCameraSessionCount(0);
    setLastCameraQuality(null);
    setIsCameraOpen(true);
  }, []);

  const handleCameraFrameCaptured = useCallback(async (frame: CapturedCameraFrame) => {
    const quality = await analyzeScanImageQuality(frame.data, 'jpeg');
    const previewUrl = createScanPreviewUrl(frame.data, 'jpeg');
    previewUrlsRef.current.add(previewUrl);

    cameraCaptureCounterRef.current += 1;
    const newPage: ScanPageItem = {
      id: createScanPageId(),
      name: buildCameraCaptureFileName(cameraCaptureCounterRef.current),
      source: 'camera',
      format: 'jpeg',
      data: frame.data,
      size: frame.data.byteLength,
      width: quality.width,
      height: quality.height,
      previewUrl,
      rotation: 0,
      quad: createDefaultScanQuad(),
      isCropped: false,
      filterPresetId: 'original',
      quality,
      capturedAt: Date.now(),
    };

    setPages((prev) => [...prev, newPage]);
    setHasExportedCurrentState(false);
    setCameraSessionCount((count) => count + 1);
    setLastCameraQuality(quality);
  }, []);

  // External drag-and-drop handlers
  function handleExternalDragEnter(event: DragEvent<HTMLDivElement>) {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsExternalDragActive(true);
    }
  }

  function handleExternalDragOver(event: DragEvent<HTMLDivElement>) {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (event.dataTransfer?.types.includes('Files') && !isExternalDragActive) {
      setIsExternalDragActive(true);
    }
  }

  function handleExternalDragLeave(event: DragEvent<HTMLDivElement>) {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1);
    if (externalDragDepthRef.current === 0) {
      setIsExternalDragActive(false);
    }
  }

  async function handleExternalDrop(event: DragEvent<HTMLDivElement>) {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = 0;
    setIsExternalDragActive(false);

    if (isImporting) return;
    const droppedFiles = event.dataTransfer?.files;
    if (!droppedFiles || droppedFiles.length === 0) return;

    const opened: OpenedFile[] = [];
    for (const file of Array.from(droppedFiles)) {
      try {
        const buffer = await file.arrayBuffer();
        opened.push({
          name: file.name,
          size: file.size,
          type: file.type || 'application/octet-stream',
          data: new Uint8Array(buffer),
        });
      } catch {
        setErrorMessage(`Gagal membaca "${file.name}" dari perangkat.`);
      }
    }

    await ingestImageFiles(opened);
  }

  // Internal card drag-and-drop reordering
  function handleCardDragStart(event: DragEvent<HTMLElement>, id: string) {
    setDraggingId(id);
    setDragOverId(id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  }

  function handleCardDragOver(event: DragEvent<HTMLElement>, targetId: string) {
    if (!draggingId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverId !== targetId) {
      setDragOverId(targetId);
    }
  }

  function handleCardDrop(event: DragEvent<HTMLElement>, targetId: string) {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();

    setPages((prev) => {
      const fromIndex = prev.findIndex((p) => p.id === draggingId);
      const toIndex = prev.findIndex((p) => p.id === targetId);
      return reorderScanPages(prev, fromIndex, toIndex);
    });
    setDraggingId(null);
    setDragOverId(null);
  }

  function handleCardDragEnd() {
    setDraggingId(null);
    setDragOverId(null);
  }

  const handleMovePage = useCallback((fromIndex: number, toIndex: number) => {
    setPages((prev) => reorderScanPages(prev, fromIndex, toIndex));
  }, []);

  const handleRotatePage = useCallback(
    (id: string, delta: 90 | -90 = 90) => {
      setPages((prev) =>
        prev.map((page) => {
          if (page.id !== id) return page;
          if (page.croppedPreviewUrl) {
            revokeUrl(page.croppedPreviewUrl);
          }
          return {
            ...page,
            rotation: rotateScanAngle(page.rotation, delta),
            quad: createDefaultScanQuad(),
            isCropped: false,
            croppedData: undefined,
            croppedPreviewUrl: undefined,
            croppedWidth: undefined,
            croppedHeight: undefined,
            croppedSize: undefined,
          };
        }),
      );
    },
    [revokeUrl],
  );

  const handleUpdateQuad = useCallback((id: string, quad: ScanQuadPoints) => {
    setPages((prev) => prev.map((page) => (page.id === id ? { ...page, quad } : page)));
  }, []);

  const handleApplyCrop = useCallback(
    (id: string, quad: ScanQuadPoints, result: PerspectiveWarpResult) => {
      previewUrlsRef.current.add(result.previewUrl);
      setPages((prev) =>
        prev.map((page) => {
          if (page.id !== id) return page;
          if (page.croppedPreviewUrl) {
            revokeUrl(page.croppedPreviewUrl);
          }
          return {
            ...page,
            quad,
            isCropped: true,
            croppedData: result.data,
            croppedPreviewUrl: result.previewUrl,
            croppedWidth: result.width,
            croppedHeight: result.height,
            croppedSize: result.size,
          };
        }),
      );
    },
    [revokeUrl],
  );

  const handleResetCrop = useCallback(
    (id: string) => {
      setPages((prev) =>
        prev.map((page) => {
          if (page.id !== id) return page;
          if (page.croppedPreviewUrl) {
            revokeUrl(page.croppedPreviewUrl);
          }
          return {
            ...page,
            quad: createDefaultScanQuad(),
            isCropped: false,
            croppedData: undefined,
            croppedPreviewUrl: undefined,
            croppedWidth: undefined,
            croppedHeight: undefined,
            croppedSize: undefined,
          };
        }),
      );
    },
    [revokeUrl],
  );

  const handleOpenCropForPage = useCallback((id?: string) => {
    setPages((current) => {
      if (current.length === 0) return current;
      const targetId = id && current.some((p) => p.id === id) ? id : current[0].id;
      setActiveCropPageId(targetId);
      setActiveStage('crop');
      return current;
    });
  }, []);

  const handleOpenFilterStage = useCallback((id?: string) => {
    setPages((current) => {
      if (current.length === 0) return current;
      const targetId = id && current.some((p) => p.id === id) ? id : current[0].id;
      setActiveCropPageId(targetId);
      setActiveStage('filter');
      return current;
    });
  }, []);

  const handleOpenOcrStage = useCallback((id?: string) => {
    setPages((current) => {
      if (current.length === 0) return current;
      const targetId = id && current.some((p) => p.id === id) ? id : current[0].id;
      setActiveCropPageId(targetId);
      setActiveStage('ocr');
      return current;
    });
  }, []);

  const handleChangePageFilter = useCallback((id: string, presetId: ScanFilterPresetId) => {
    setHasExportedCurrentState(false);
    setPages((prev) =>
      prev.map((page) => (page.id === id ? { ...page, filterPresetId: presetId } : page)),
    );
  }, []);

  const handleApplyFilterToAll = useCallback((presetId: ScanFilterPresetId) => {
    setHasExportedCurrentState(false);
    setPages((prev) => prev.map((page) => ({ ...page, filterPresetId: presetId })));
  }, []);

  const handleRemovePage = useCallback(
    (id: string) => {
      // Revoke any previously held undo snapshot before replacing it
      if (removedUndo) {
        revokeUrl(removedUndo.page.previewUrl);
        if (removedUndo.page.croppedPreviewUrl) {
          revokeUrl(removedUndo.page.croppedPreviewUrl);
        }
      }

      setPages((prev) => {
        const index = prev.findIndex((p) => p.id === id);
        if (index === -1) return prev;
        setRemovedUndo({ page: prev[index], index });
        const next = prev.filter((p) => p.id !== id);
        if (next.length === 0) {
          setActiveStage('pages');
          setActiveCropPageId(null);
        } else if (activeCropPageId === id) {
          setActiveCropPageId(next[Math.min(index, next.length - 1)].id);
        }
        return next;
      });
      if (previewPageId === id) {
        setPreviewPageId(null);
      }
    },
    [activeCropPageId, previewPageId, removedUndo, revokeUrl],
  );

  const handleUndoRemove = useCallback(() => {
    if (!removedUndo) return;
    const { page, index } = removedUndo;
    setPages((prev) => {
      const next = prev.slice();
      const clampedIndex = Math.min(Math.max(0, index), next.length);
      next.splice(clampedIndex, 0, page);
      return next;
    });
    setRemovedUndo(null);
  }, [removedUndo]);

  const handleDismissUndo = useCallback(() => {
    if (removedUndo) {
      revokeUrl(removedUndo.page.previewUrl);
      if (removedUndo.page.croppedPreviewUrl) {
        revokeUrl(removedUndo.page.croppedPreviewUrl);
      }
      setRemovedUndo(null);
    }
  }, [removedUndo, revokeUrl]);

  const handleClearAll = useCallback(() => {
    for (const page of pages) {
      revokeUrl(page.previewUrl);
      if (page.croppedPreviewUrl) {
        revokeUrl(page.croppedPreviewUrl);
      }
    }
    if (removedUndo) {
      revokeUrl(removedUndo.page.previewUrl);
      if (removedUndo.page.croppedPreviewUrl) {
        revokeUrl(removedUndo.page.croppedPreviewUrl);
      }
      setRemovedUndo(null);
    }
    setPages([]);
    setActiveStage('pages');
    setActiveCropPageId(null);
    setPreviewPageId(null);
    setErrorMessage(null);
  }, [pages, removedUndo, revokeUrl]);

  const handleRequestBack = useCallback(() => {
    if (isImporting) return;
    if (isDirty) {
      setIsUnsavedModalOpen(true);
      return;
    }
    onBack();
  }, [isDirty, isImporting, onBack]);

  const totalBytes = useMemo(() => pages.reduce((sum, page) => sum + page.size, 0), [pages]);
  const readyCount = useMemo(
    () => pages.filter((page) => page.quality.status === 'ready').length,
    [pages],
  );
  const cautionCount = pages.length - readyCount;

  const previewIndex = previewPageId ? pages.findIndex((p) => p.id === previewPageId) : -1;
  const previewPage = previewIndex >= 0 ? pages[previewIndex] : null;

  return (
    <div
      className="relative flex min-h-full flex-col bg-base text-text"
      onDragEnter={handleExternalDragEnter}
      onDragOver={handleExternalDragOver}
      onDragLeave={handleExternalDragLeave}
      onDrop={(event) => void handleExternalDrop(event)}
    >
      {/* Full-window drop feedback overlay */}
      {isExternalDragActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-base/85 p-6"
        >
          <div className="rounded-lg border-2 border-dashed border-accent bg-surface-elevated px-8 py-6 text-center shadow-floating">
            <p className="text-base font-semibold text-text">
              Lepaskan foto dokumen untuk ditambahkan
            </p>
            <p className="mt-1 text-xs text-text-secondary">
              Mendukung satu atau banyak foto PNG, JPG/JPEG, dan WebP secara offline.
            </p>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleRequestBack}
              disabled={isImporting}
              aria-label="Kembali"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50 sm:h-9 sm:w-9"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-semibold tracking-tight text-text">
                  Scan Dokumen
                </h1>
                {pages.length > 0 && (
                  <span className="rounded-md border border-border bg-base px-1.5 py-0.5 font-mono-tabular text-xs text-text-secondary">
                    {pages.length} hal
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-text-secondary">
                Import foto atau tangkap kamera, periksa kualitas, lalu urutkan halaman sebelum
                crop &amp; filter
              </p>
            </div>
          </div>

          {pages.length > 0 && (
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="secondary"
                disabled={isImporting}
                onClick={handleOpenCamera}
                className="text-xs"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                <span>Kamera</span>
              </Button>
              <Button
                variant="primary"
                disabled={isImporting}
                onClick={() => void handlePickPhotos()}
                className="text-xs"
              >
                {isImporting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Memuat...</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Tambah Foto</span>
                  </>
                )}
              </Button>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 py-6 sm:px-8 sm:py-8">
        {/* 4-Stage Scan & OCR Pipeline Bar */}
        <nav
          aria-label="Tahapan Scan dan OCR"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {PIPELINE_STEPS.map((step) => {
            const Icon = step.icon;
            const isActive = step.id === activeStage;
            const canClick =
              step.available &&
              (step.id === 'pages' ||
                ((step.id === 'crop' || step.id === 'filter' || step.id === 'ocr') &&
                  pages.length > 0));
            return (
              <button
                key={step.id}
                type="button"
                disabled={!canClick}
                aria-current={isActive ? 'step' : undefined}
                onClick={() => {
                  if (step.id === 'pages') setActiveStage('pages');
                  else if (step.id === 'crop') handleOpenCropForPage(activeCropPageId ?? undefined);
                  else if (step.id === 'filter')
                    handleOpenFilterStage(activeCropPageId ?? undefined);
                  else if (step.id === 'ocr') handleOpenOcrStage(activeCropPageId ?? undefined);
                }}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                  isActive
                    ? 'border-accent bg-surface-elevated text-text'
                    : canClick
                      ? 'border-border bg-surface text-text-secondary hover:bg-surface-elevated hover:text-text'
                      : 'border-border bg-surface text-text-secondary opacity-65'
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono-tabular text-xs font-semibold ${
                    isActive
                      ? 'bg-accent text-accent-ink'
                      : 'border border-border bg-base text-text-secondary'
                  }`}
                >
                  {step.number}
                </span>
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-accent' : 'text-text-secondary'}`}
                  aria-hidden="true"
                />
                <span className="truncate font-medium">{step.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Error Banner */}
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

        {/* Undo Deleted Page Banner */}
        {removedUndo && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-elevated px-4 py-2.5 text-xs text-text"
          >
            <span>
              Halaman <strong className="font-medium">{removedUndo.page.name}</strong> dihapus dari
              daftar scan.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleUndoRemove}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium text-accent transition-colors hover:bg-base"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Urungkan</span>
              </button>
              <button
                type="button"
                onClick={handleDismissUndo}
                aria-label="Tutup notifikasi hapus"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary hover:bg-base hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Importing Indicator */}
        {isImporting && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
            <span>Memvalidasi foto dan menganalisis kesiapan scan &amp; OCR...</span>
          </div>
        )}

        {/* Empty State */}
        {pages.length === 0 && !isImporting && (
          <section className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface px-6 py-12 text-center">
            <div
              aria-hidden="true"
              className="flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-base text-accent"
            >
              <ScanLine className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-text">
              Import foto dokumen atau tangkap dengan kamera
            </h2>
            <p className="mt-1.5 max-w-lg text-sm text-text-secondary">
              Pilih satu atau banyak foto (PNG, JPG, WebP) atau potret langsung lewat kamera
              browser. Setiap foto otomatis diperiksa resolusi, pencahayaan, dan ketajamannya agar
              siap dipindai &amp; di-OCR.
            </p>

            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
              <Button variant="primary" onClick={() => void handlePickPhotos()}>
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
                <span>Pilih Foto Dokumen</span>
              </Button>
              <Button variant="secondary" onClick={handleOpenCamera}>
                <Camera className="h-4 w-4" aria-hidden="true" />
                <span>Buka Kamera</span>
              </Button>
            </div>

            {/* Honest capture tips */}
            <div className="mt-8 grid w-full max-w-2xl grid-cols-1 gap-2.5 text-left sm:grid-cols-3">
              <div className="rounded-md border border-border bg-base p-3">
                <p className="text-xs font-medium text-text">Resolusi cukup</p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Minimal 900×600 px agar huruf kecil terbaca jelas saat OCR.
                </p>
              </div>
              <div className="rounded-md border border-border bg-base p-3">
                <p className="text-xs font-medium text-text">Pencahayaan merata</p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Hindari bayangan tajam atau silau agar filter dokumen bersih.
                </p>
              </div>
              <div className="rounded-md border border-border bg-base p-3">
                <p className="text-xs font-medium text-text">4 sudut terlihat</p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Pastikan tepi kertas utuh untuk koreksi perspektif di tahap berikutnya.
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Stage 2: Interactive 4-Point Crop & Perspective Editor */}
        {pages.length > 0 && activeStage === 'crop' && (
          <PerspectiveCropEditor
            pages={pages}
            activePageId={activeCropPageId ?? pages[0].id}
            onSelectPage={(id) => setActiveCropPageId(id)}
            onUpdateQuad={handleUpdateQuad}
            onRotatePage={handleRotatePage}
            onApplyCrop={(id, quad, result) => {
              setHasExportedCurrentState(false);
              handleApplyCrop(id, quad, result);
            }}
            onResetCrop={(id) => {
              setHasExportedCurrentState(false);
              handleResetCrop(id);
            }}
            onBackToPages={() => setActiveStage('pages')}
            onProceedToFilter={() => handleOpenFilterStage(activeCropPageId ?? undefined)}
          />
        )}

        {/* Stage 3: Document Filters & PDF Export */}
        {pages.length > 0 && activeStage === 'filter' && (
          <FilterExportPanel
            pages={pages}
            activePageId={activeCropPageId ?? pages[0].id}
            onSelectPage={(id) => setActiveCropPageId(id)}
            onChangePageFilter={handleChangePageFilter}
            onApplyFilterToAll={handleApplyFilterToAll}
            onBackToCrop={() => handleOpenCropForPage(activeCropPageId ?? undefined)}
            onProceedToOcr={() => handleOpenOcrStage(activeCropPageId ?? undefined)}
            onExportSaved={(doc) => {
              setHasExportedCurrentState(true);
              onDocumentSaved?.(doc);
            }}
            onOpenExportedDocument={onOpenScannedDocument}
          />
        )}

        {/* Stage 4: Optional Lazy-Loaded OCR Panel */}
        {pages.length > 0 && activeStage === 'ocr' && (
          <Suspense
            fallback={
              <div
                role="status"
                className="flex items-center justify-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-12 text-sm text-text-secondary"
              >
                <Loader2 className="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
                <span>Memuat panel OCR...</span>
              </div>
            }
          >
            <LazyOcrPanel
              pages={pages}
              activePageId={activeCropPageId ?? pages[0].id}
              onSelectPage={(id) => setActiveCropPageId(id)}
              onBackToFilter={() => handleOpenFilterStage(activeCropPageId ?? undefined)}
            />
          </Suspense>
        )}

        {/* Stage 1: Populated Preview Grid & Management */}
        {pages.length > 0 && activeStage === 'pages' && (
          <>
            {/* Summary Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono-tabular font-medium text-text">
                  {pages.length} halaman · {formatFileSize(totalBytes)}
                </span>
                <span className="inline-flex items-center gap-1 text-accent">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{readyCount} siap dipindai</span>
                </span>
                {cautionCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-error">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{cautionCount} perlu dicek kualitasnya</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={isImporting}
                onClick={handleClearAll}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-text-secondary transition-colors hover:bg-error/15 hover:text-error disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hapus Semua</span>
              </button>
            </div>

            {/* Preview Grid */}
            <section aria-label="Daftar halaman scan">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {pages.map((page, index) => (
                  <ScanPageCard
                    key={page.id}
                    page={page}
                    index={index}
                    totalPages={pages.length}
                    isDragging={draggingId === page.id}
                    isDragTarget={dragOverId === page.id && draggingId !== page.id}
                    disabled={isImporting}
                    onDragStart={handleCardDragStart}
                    onDragOver={handleCardDragOver}
                    onDrop={handleCardDrop}
                    onDragEnd={handleCardDragEnd}
                    onMoveLeft={(idx) => handleMovePage(idx, idx - 1)}
                    onMoveRight={(idx) => handleMovePage(idx, idx + 1)}
                    onRotate={(id) => handleRotatePage(id, 90)}
                    onCrop={(id) => handleOpenCropForPage(id)}
                    onPreview={(id) => setPreviewPageId(id)}
                    onRemove={handleRemovePage}
                  />
                ))}
              </div>
            </section>

            {/* Next Pipeline Stage Preview Card (Honest Handoff to 2uo.2 / 2uo.3 / 2uo.4) */}
            <section className="rounded-lg border border-border bg-surface p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-text">
                    Daftar halaman siap untuk tahap Crop &amp; Filter
                  </h2>
                  <p className="text-xs leading-relaxed text-text-secondary">
                    Urutan halaman, rotasi, dan pemeriksaan kualitas tersimpan lokal. Tahap
                    berikutnya akan membuka koreksi perspektif 4-titik,{' '}
                    {BUILT_IN_SCAN_FILTER_PRESETS.length} preset filter dokumen (
                    {BUILT_IN_SCAN_FILTER_PRESETS.map((p) => p.label).join(', ')}), ekspor PDF, dan
                    OCR teks opsional.
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={isImporting}
                    onClick={() => handleOpenFilterStage(activeCropPageId ?? undefined)}
                    className="text-xs"
                  >
                    <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                    <span>Langsung Filter &amp; PDF</span>
                  </Button>
                  <Button
                    variant="primary"
                    disabled={isImporting}
                    onClick={() => handleOpenCropForPage(activeCropPageId ?? undefined)}
                    className="text-xs"
                  >
                    <Crop className="h-4 w-4" aria-hidden="true" />
                    <span>Lanjut ke Crop &amp; Perspektif</span>
                  </Button>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {/* Camera Capture Modal */}
      <CameraCaptureModal
        isOpen={isCameraOpen}
        capturedCountInSession={cameraSessionCount}
        lastCaptureQuality={lastCameraQuality}
        onCaptureFrame={handleCameraFrameCaptured}
        onClose={() => setIsCameraOpen(false)}
      />

      {/* Full Page Quality Inspection Modal */}
      <ScanPagePreviewModal
        page={previewPage}
        pageNumber={previewIndex + 1}
        onRotate={handleRotatePage}
        onRemove={handleRemovePage}
        onClose={() => setPreviewPageId(null)}
      />

      {/* Unsaved Pages Guard */}
      <UnsavedChangesModal
        isOpen={isUnsavedModalOpen}
        title="Daftar foto scan belum diproses"
        description="Halaman foto yang sudah diimpor atau ditangkap kamera akan hilang jika kamu keluar dari layar Scan."
        summary={`${pages.length} halaman scan di antrean`}
        canSave={false}
        onCancel={() => setIsUnsavedModalOpen(false)}
        onDiscard={() => {
          setIsUnsavedModalOpen(false);
          handleClearAll();
          onBack();
        }}
      />
    </div>
  );
}
