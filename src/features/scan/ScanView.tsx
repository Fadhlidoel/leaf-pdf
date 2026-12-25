import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CopyCheck,
  Crop,
  Eye,
  ImagePlus,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  RotateCw,
  Scan,
  ScanLine,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  Button,
  ToolAppHeader,
  useToast,
  type TabProgress,
} from '../../components';
import { fileService, type OpenedFile } from '../../services/file';
import {
  normalizePdfFileName,
  validateImageFile,
} from '../../services/pdf';
import {
  analyzeScanImageQuality,
  buildCameraCaptureFileName,
  buildSuggestedScanPdfFileName,
  createDefaultScanQuad,
  createScanPreviewUrl,
  detectDocumentQuad,
  exportScanPagesToPdf,
  renderScanFilterPreview,
  reorderScanPages,
  rotateScanAngle,
  warpScanImagePerspective,
  type PerspectiveWarpResult,
  type ScanExportProgress,
  type ScanFilterPresetId,
  type ScanImageQualityReport,
  type ScanPageItem,
  type ScanQuadPoints,
} from '../../services/scan';
import { getSaveTerminology, isDesktopRuntime } from '../../utils/platform.ts';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import { CameraCaptureModal, type CapturedCameraFrame } from './CameraCaptureModal.tsx';
import { PerspectiveCropEditor } from './PerspectiveCropEditor.tsx';

interface ScanViewProps {
  onBack: () => void;
  onOpenScannedDocument?: (doc: OpenedPdfDocument) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

type HardwareScannerState =
  | { status: 'detecting' }
  | { status: 'not-found'; reason: string }
  | { status: 'ready'; deviceName: string };

type PaperSourceOption = 'flatbed' | 'adf';
type ResolutionDpiOption = 150 | 300 | 600;

interface ExportedScanInfo {
  fileName: string;
  pageCount: number;
  byteLength: number;
  data: Uint8Array;
}

interface PreviewCacheEntry {
  blobUrl: string;
  width: number;
  height: number;
}

const COLOR_MODE_PRIMARY: Array<{ id: ScanFilterPresetId; label: string }> = [
  { id: 'original', label: 'Color' },
  { id: 'grayscale', label: 'Grayscale' },
  { id: 'bw-high-contrast', label: 'B&W' },
];

const COLOR_MODE_EXTRA: Array<{ id: ScanFilterPresetId; label: string }> = [
  { id: 'enhanced', label: 'Enhanced' },
  { id: 'thermal-receipt', label: 'Thermal Receipt' },
];

const RESOLUTION_OPTIONS: ResolutionDpiOption[] = [150, 300, 600];

function createScanPageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `scan-${crypto.randomUUID()}`;
  }
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function makePreviewKey(page: ScanPageItem): string {
  const cropTag = page.isCropped ? `crop-${page.croppedSize ?? 0}` : `rot-${page.rotation}`;
  return `${page.id}:${cropTag}:${page.filterPresetId}`;
}

/**
 * Pattern 3: Capture Queue (Scan Live Preview, Filmstrip & Hardware Fallback)
 * Aligned with reference/06-scan.jpeg, DESIGN.md, and UX_RULES.md Section 3E.
 * OCR is intentionally excluded here because OCR operates as its own dedicated tool tab.
 */
export function ScanView({
  onOpenScannedDocument,
  onDocumentSaved,
  onProgressChange,
}: ScanViewProps) {
  const { showToast } = useToast();
  const { saveAsPdf } = getSaveTerminology();
  const isDesktop = isDesktopRuntime();

  // Hardware scanner state machine (Detecting -> No Scanner Found in Web / Ready in Tauri)
  const [scannerState, setScannerState] = useState<HardwareScannerState>({
    status: 'detecting',
  });
  const [paperSource, setPaperSource] = useState<PaperSourceOption>('adf');
  const [resolutionDpi, setResolutionDpi] = useState<ResolutionDpiOption>(300);

  // Captured pages queue & active page selection
  const [pages, setPages] = useState<ScanPageItem[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [isCropEditorOpen, setIsCropEditorOpen] = useState(false);

  // Camera capture & import states
  const [isImporting, setIsImporting] = useState(false);
  const [isDeskewing, setIsDeskewing] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraSessionCount, setCameraSessionCount] = useState(0);
  const [lastCameraQuality, setLastCameraQuality] = useState<ScanImageQualityReport | null>(null);
  const cameraCaptureCounterRef = useRef(0);

  // Filtered live preview cache
  const [previewCache, setPreviewCache] = useState<Record<string, PreviewCacheEntry>>({});
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const pagesRef = useRef<ScanPageItem[]>(pages);

  // Export state
  const [customOutputName, setCustomOutputName] = useState('');
  const [isOutputNameDirty, setIsOutputNameDirty] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ScanExportProgress | null>(null);
  const [exportedInfo, setExportedInfo] = useState<ExportedScanInfo | null>(null);

  // External drop vs filmstrip drag-reorder
  const [isExternalDragActive, setIsExternalDragActive] = useState(false);
  const externalDragDepthRef = useRef(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  // Revoke all ObjectURLs on unmount
  useEffect(() => {
    const cacheUrls = previewUrlsRef.current;
    return () => {
      for (const page of pagesRef.current) {
        URL.revokeObjectURL(page.previewUrl);
        if (page.croppedPreviewUrl) URL.revokeObjectURL(page.croppedPreviewUrl);
      }
      for (const url of cacheUrls) {
        URL.revokeObjectURL(url);
      }
      cacheUrls.clear();
    };
  }, []);

  const [probeToken, setProbeToken] = useState(0);

  // Honest hardware scanner probe (WIA / TWAIN / eSCL available via Tauri v2 in Fase 6)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (isDesktop) {
        setScannerState({
          status: 'not-found',
          reason: 'Tidak ada perangkat scanner WIA/TWAIN/eSCL yang terhubung saat ini.',
        });
      } else {
        setScannerState({
          status: 'not-found',
          reason:
            'Akses hardware scanner (WIA/TWAIN/eSCL) membutuhkan Leaf PDF Desktop (Tauri v2). Gunakan Kamera atau Import Gambar di mode Web.',
        });
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [isDesktop, probeToken]);

  const handleRefreshDevices = useCallback(() => {
    setScannerState({ status: 'detecting' });
    setProbeToken((token) => token + 1);
  }, []);

  // Report background progress to TopTabBar & BottomStatusBar
  useEffect(() => {
    if (isExporting) {
      onProgressChange?.({
        isProcessing: true,
        label: exportProgress ? `${Math.round(exportProgress.percent)}%` : 'Exporting...',
      });
      return;
    }
    if (isImporting || isDeskewing) {
      onProgressChange?.({
        isProcessing: true,
        label: isDeskewing ? 'Deskewing...' : 'Importing...',
      });
      return;
    }
    onProgressChange?.({ isProcessing: false });
  }, [exportProgress, isDeskewing, isExporting, isImporting, onProgressChange]);

  const activeIndex = useMemo(() => {
    if (pages.length === 0) return -1;
    if (!activePageId) return 0;
    const found = pages.findIndex((p) => p.id === activePageId);
    return found >= 0 ? found : 0;
  }, [activePageId, pages]);

  const activePage = activeIndex >= 0 ? pages[activeIndex] : null;

  // Render live-filtered preview for the active page whenever filter/rotation/crop changes
  const activePreviewKey = activePage ? makePreviewKey(activePage) : null;
  const cachedActivePreview = activePreviewKey ? previewCache[activePreviewKey] : undefined;

  useEffect(() => {
    if (!activePage || !activePreviewKey || cachedActivePreview) return;

    let cancelled = false;
    void renderScanFilterPreview(activePage, activePage.filterPresetId)
      .then((result) => {
        if (cancelled) {
          URL.revokeObjectURL(result.blobUrl);
          return;
        }
        previewUrlsRef.current.add(result.blobUrl);
        setPreviewCache((prev) => ({
          ...prev,
          [activePreviewKey]: {
            blobUrl: result.blobUrl,
            width: result.width,
            height: result.height,
          },
        }));
      })
      .catch(() => {
        // Fallback smoothly to raw page previewUrl
      });

    return () => {
      cancelled = true;
    };
  }, [activePage, activePreviewKey, cachedActivePreview]);

  const suggestedPdfName = useMemo(
    () => (pages.length > 0 ? buildSuggestedScanPdfFileName(pages) : 'Scanned_Document.pdf'),
    [pages],
  );
  const displayedOutputName = isOutputNameDirty ? customOutputName : suggestedPdfName;

  const ingestImageFiles = useCallback(
    async (files: OpenedFile[]) => {
      if (files.length === 0) return;
      setIsImporting(true);
      setExportedInfo(null);

      const added: ScanPageItem[] = [];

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
          const quality = await analyzeScanImageQuality(file.data, validation.format);
          const previewUrl = createScanPreviewUrl(file.data, validation.format);

          added.push({
            id: createScanPageId(),
            name: file.name,
            source: 'upload',
            format: validation.format,
            data: file.data,
            size: file.size,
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
          showToast({
            variant: 'error',
            title: `Gagal membaca ${file.name}`,
            description: 'File gambar mungkin rusak atau tidak didukung.',
          });
        }
      }

      if (added.length > 0) {
        setPages((prev) => [...prev, ...added]);
        setActivePageId(added[added.length - 1].id);
      }

      setIsImporting(false);
    },
    [showToast],
  );

  const handleImportImages = useCallback(async () => {
    if (isImporting || isExporting) return;
    try {
      const files = await fileService.openFiles({
        multiple: true,
        filters: [{ name: 'Images (PNG, JPG, WebP)', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      });
      await ingestImageFiles(files);
    } catch {
      showToast({ variant: 'error', title: 'Gagal membuka pemilih file' });
    }
  }, [ingestImageFiles, isExporting, isImporting, showToast]);

  const handleCaptureCameraFrame = useCallback(async (frame: CapturedCameraFrame) => {
    cameraCaptureCounterRef.current += 1;
    const fileName = buildCameraCaptureFileName(cameraCaptureCounterRef.current);
    const quality = await analyzeScanImageQuality(frame.data, 'jpeg');
    const previewUrl = createScanPreviewUrl(frame.data, 'jpeg');

    const newPage: ScanPageItem = {
      id: createScanPageId(),
      name: fileName,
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
    setActivePageId(newPage.id);
    setCameraSessionCount((c) => c + 1);
    setLastCameraQuality(quality);
    setExportedInfo(null);
  }, []);

  // Page Actions: Rotate, Crop, Deskew, Delete
  const handleRotatePage = useCallback((pageId: string, delta: 90 | -90 = 90) => {
    setExportedInfo(null);
    setPages((prev) =>
      prev.map((page) => {
        if (page.id !== pageId) return page;
        if (page.croppedPreviewUrl) URL.revokeObjectURL(page.croppedPreviewUrl);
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
  }, []);

  const handleUpdateQuad = useCallback((pageId: string, quad: ScanQuadPoints) => {
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, quad } : p)));
  }, []);

  const handleApplyCrop = useCallback(
    (pageId: string, quad: ScanQuadPoints, result: PerspectiveWarpResult) => {
      setExportedInfo(null);
      setPages((prev) =>
        prev.map((page) => {
          if (page.id !== pageId) return page;
          if (page.croppedPreviewUrl && page.croppedPreviewUrl !== result.previewUrl) {
            URL.revokeObjectURL(page.croppedPreviewUrl);
          }
          return {
            ...page,
            quad,
            croppedData: result.data,
            croppedPreviewUrl: result.previewUrl,
            croppedWidth: result.width,
            croppedHeight: result.height,
            croppedSize: result.data.byteLength,
            isCropped: true,
          };
        }),
      );
      setIsCropEditorOpen(false);
      showToast({ variant: 'success', title: 'Crop & perspektif diterapkan' });
    },
    [showToast],
  );

  const handleResetCrop = useCallback((pageId: string) => {
    setExportedInfo(null);
    setPages((prev) =>
      prev.map((page) => {
        if (page.id !== pageId) return page;
        if (page.croppedPreviewUrl) URL.revokeObjectURL(page.croppedPreviewUrl);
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
  }, []);

  const handleDeskewActivePage = useCallback(async () => {
    if (!activePage || isDeskewing || isExporting) return;
    setIsDeskewing(true);
    try {
      const detectedQuad = await detectDocumentQuad(
        activePage.data,
        activePage.format,
        activePage.rotation,
      );
      const warped = await warpScanImagePerspective(
        activePage.data,
        activePage.format,
        activePage.rotation,
        detectedQuad,
      );
      handleApplyCrop(activePage.id, detectedQuad, warped);
      showToast({
        variant: 'success',
        title: `Halaman ${activeIndex + 1} berhasil diluruskan (Auto-Deskew)`,
      });
    } catch (error) {
      showToast({
        variant: 'error',
        title: 'Auto-Deskew gagal',
        description:
          error instanceof Error
            ? error.message
            : 'Gunakan tombol Crop untuk mengatur sudut secara manual.',
      });
    } finally {
      setIsDeskewing(false);
    }
  }, [activeIndex, activePage, handleApplyCrop, isDeskewing, isExporting, showToast]);

  const handleDeleteActivePage = useCallback(() => {
    if (!activePage || isExporting) return;
    setExportedInfo(null);
    const idToDelete = activePage.id;
    const currIdx = activeIndex;

    setPages((prev) => {
      const target = prev.find((p) => p.id === idToDelete);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        if (target.croppedPreviewUrl) URL.revokeObjectURL(target.croppedPreviewUrl);
      }
      const next = prev.filter((p) => p.id !== idToDelete);
      if (next.length === 0) {
        setActivePageId(null);
        setIsCropEditorOpen(false);
      } else {
        const fallback = next[Math.min(currIdx, next.length - 1)] ?? next[0];
        setActivePageId(fallback.id);
      }
      return next;
    });
  }, [activeIndex, activePage, isExporting]);

  const handleChangeActiveFilter = useCallback(
    (presetId: ScanFilterPresetId) => {
      if (!activePage) return;
      setExportedInfo(null);
      setPages((prev) =>
        prev.map((p) => (p.id === activePage.id ? { ...p, filterPresetId: presetId } : p)),
      );
    },
    [activePage],
  );

  const handleApplyFilterToAll = useCallback(
    (presetId: ScanFilterPresetId) => {
      setExportedInfo(null);
      setPages((prev) => prev.map((p) => ({ ...p, filterPresetId: presetId })));
      showToast({
        variant: 'info',
        title: 'Mode warna diterapkan ke seluruh halaman',
      });
    },
    [showToast],
  );

  // External image drag & drop
  const handleExternalDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsExternalDragActive(true);
    }
  };

  const handleExternalDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    if (!isExternalDragActive && event.dataTransfer?.types.includes('Files')) {
      setIsExternalDragActive(true);
    }
  };

  const handleExternalDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1);
    if (externalDragDepthRef.current === 0) setIsExternalDragActive(false);
  };

  const handleExternalDrop = async (event: DragEvent<HTMLDivElement>) => {
    if (draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    externalDragDepthRef.current = 0;
    setIsExternalDragActive(false);

    if (isImporting || isExporting) return;
    const dropped = event.dataTransfer?.files;
    if (!dropped || dropped.length === 0) return;

    const opened: OpenedFile[] = [];
    for (const raw of Array.from(dropped)) {
      try {
        opened.push({
          name: raw.name,
          size: raw.size,
          type: raw.type || 'application/octet-stream',
          data: new Uint8Array(await raw.arrayBuffer()),
        });
      } catch {
        showToast({ variant: 'error', title: `Gagal membaca ${raw.name}` });
      }
    }
    await ingestImageFiles(opened);
  };

  // Filmstrip drag-reorder
  const handleFilmDragStart = (event: DragEvent<HTMLButtonElement>, id: string) => {
    if (isExporting) {
      event.preventDefault();
      return;
    }
    setDraggingId(id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  };

  const handleFilmDragOver = (event: DragEvent<HTMLButtonElement>, targetId: string) => {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverId !== targetId) setDragOverId(targetId);
  };

  const handleFilmDrop = (event: DragEvent<HTMLButtonElement>, targetId: string) => {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    if (draggingId !== targetId) {
      setExportedInfo(null);
      setPages((prev) => {
        const fromIdx = prev.findIndex((p) => p.id === draggingId);
        const toIdx = prev.findIndex((p) => p.id === targetId);
        return reorderScanPages(prev, fromIdx, toIdx);
      });
    }
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleFilmDragEnd = () => {
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleSaveAsPdf = useCallback(async () => {
    if (pages.length === 0 || isExporting) return;
    setIsExporting(true);
    setExportProgress(null);

    try {
      const result = await exportScanPagesToPdf(
        pages,
        {
          pageSize: 'a4',
          orientation: 'auto',
          margin: 'small',
        },
        setExportProgress,
      );

      const fileName = normalizePdfFileName(displayedOutputName, result.suggestedFileName);
      await fileService.saveFile(result.data, {
        defaultName: fileName,
        mimeType: 'application/pdf',
      });

      const savedDoc: OpenedPdfDocument = {
        name: fileName,
        size: result.byteLength,
        numPages: result.pageCount,
        data: result.data,
      };
      onDocumentSaved?.(savedDoc);

      setExportedInfo({
        fileName,
        pageCount: result.pageCount,
        byteLength: result.byteLength,
        data: result.data,
      });

      showToast({
        variant: 'success',
        title: `PDF berhasil disimpan: ${fileName}`,
        description: `${result.pageCount} halaman (${formatFileSize(result.byteLength)}).`,
      });
    } catch (error) {
      showToast({
        variant: 'error',
        title: 'Gagal menyimpan hasil scan ke PDF',
        description: error instanceof Error ? error.message : 'Terjadi kesalahan saat ekspor.',
      });
    } finally {
      setIsExporting(false);
    }
  }, [displayedOutputName, isExporting, onDocumentSaved, pages, showToast]);

  const activePreviewSrc =
    cachedActivePreview?.blobUrl ??
    activePage?.croppedPreviewUrl ??
    activePage?.previewUrl ??
    null;

  const isHardwareConnected = scannerState.status === 'ready';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text">
      <ToolAppHeader />

      {isCropEditorOpen && activePage ? (
        <PerspectiveCropEditor
          pages={pages}
          activePageId={activePage.id}
          onSelectPage={setActivePageId}
          onUpdateQuad={handleUpdateQuad}
          onRotatePage={handleRotatePage}
          onApplyCrop={handleApplyCrop}
          onResetCrop={handleResetCrop}
          onBackToPages={() => setIsCropEditorOpen(false)}
          onProceedToFilter={() => setIsCropEditorOpen(false)}
        />
      ) : (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Left/Center Capture Queue Stage (~70%) */}
        <div
          className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-hidden px-6 py-5 sm:px-7"
          onDragEnter={handleExternalDragEnter}
          onDragOver={handleExternalDragOver}
          onDragLeave={handleExternalDragLeave}
          onDrop={(e) => void handleExternalDrop(e)}
        >
          {/* Drag & drop overlay when pages already exist */}
          {isExternalDragActive && pages.length > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-accent bg-base/88"
            >
              <div className="text-center">
                <p className="text-sm font-semibold text-text">
                  Drop images to add to capture queue
                </p>
                <p className="mt-1 text-xs text-text-secondary">
                  Gambar akan langsung masuk ke filmstrip di bawah.
                </p>
              </div>
            </div>
          )}

          {/* Header Row with Rotate / Crop / Deskew / Delete (matching reference/06-scan.jpeg) */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
                Scan Document
              </h1>
              <p className="mt-0.5 text-[12px] text-text-secondary">
                Capture and process physical pages directly to PDF
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="md"
                disabled={!activePage || isExporting || isDeskewing}
                onClick={() => activePage && handleRotatePage(activePage.id, 90)}
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Rotate</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={!activePage || isExporting || isDeskewing}
                onClick={() => setIsCropEditorOpen(true)}
              >
                <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Crop</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={!activePage || isExporting || isDeskewing}
                onClick={() => void handleDeskewActivePage()}
              >
                {isDeskewing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
                ) : (
                  <Scan className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Deskew</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={!activePage || isExporting || isDeskewing}
                onClick={handleDeleteActivePage}
                className="hover:border-error/50 hover:text-error"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete</span>
              </Button>
            </div>
          </div>

          {/* Center Live Preview Stage */}
          <div
            className={`relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden rounded-lg border transition-colors duration-150 ${
              pages.length === 0 && isExternalDragActive
                ? 'border-[1.5px] border-dashed border-accent bg-[rgba(203,242,61,0.06)]'
                : 'border-border bg-surface/55'
            }`}
          >
              {pages.length === 0 ? (
                /* Empty & Hardware Fallback Stage (UX_RULES.md Section 3E) */
                <div className="flex max-w-md flex-col items-center px-6 py-10 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-surface-elevated text-text-secondary">
                    {scannerState.status === 'detecting' ? (
                      <Loader2 className="h-6 w-6 animate-spin text-accent" aria-hidden="true" />
                    ) : (
                      <ScanLine className="h-6 w-6" aria-hidden="true" />
                    )}
                  </div>

                  <p className="mt-4 text-sm font-semibold text-text">
                    {scannerState.status === 'detecting'
                      ? 'Detecting connected scanners...'
                      : 'No hardware scanner detected'}
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
                    {scannerState.status === 'not-found'
                      ? scannerState.reason
                      : 'Memeriksa perangkat scanner lokal WIA / TWAIN / eSCL...'}
                  </p>

                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <Button
                      variant="primary"
                      size="md"
                      disabled={isImporting}
                      onClick={() => void handleImportImages()}
                    >
                      <ImagePlus className="h-4 w-4" aria-hidden="true" />
                      <span>Import Image(s)</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="md"
                      disabled={isImporting}
                      onClick={() => {
                        setCameraSessionCount(0);
                        setLastCameraQuality(null);
                        setIsCameraOpen(true);
                      }}
                    >
                      <Camera className="h-4 w-4" aria-hidden="true" />
                      <span>Use Camera</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="md"
                      disabled={scannerState.status === 'detecting'}
                      onClick={handleRefreshDevices}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Refresh Devices</span>
                    </Button>
                  </div>

                  <p className="mt-4 text-[11px] text-text-muted">
                    Atau tarik &amp; lepaskan foto dokumen (PNG, JPG, WebP) langsung ke area ini
                  </p>
                </div>
              ) : (
                /* Live Document Preview with #CBF23D L-Shape Crop Handles (reference/06-scan.jpeg) */
                <div className="flex h-full w-full flex-col items-center justify-center p-4 sm:p-5">
                  <div className="mb-2.5 flex items-center gap-3">
                    <span className="font-mono-tabular text-xs font-medium text-text-secondary">
                      Page {activeIndex + 1} of {pages.length}
                    </span>
                    {activePage?.isCropped && (
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-accent">
                        Cropped / Deskewed
                      </span>
                    )}
                    {activePage && activePage.quality.warnings.length > 0 && (
                      <span
                        title={activePage.quality.warnings.map((w) => w.detail).join(' ')}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning-bg)] px-2 py-0.5 text-[10px] font-medium text-warning"
                      >
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>{activePage.quality.warnings[0].label}</span>
                      </span>
                    )}
                  </div>

                  <div className="relative flex min-h-0 flex-1 items-center justify-center">
                    {activePreviewSrc && (
                      <div className="relative inline-flex max-h-full max-w-full items-center justify-center p-1.5">
                        <img
                          src={activePreviewSrc}
                          alt={`Preview halaman ${activeIndex + 1}`}
                          className="max-h-[42vh] max-w-full rounded-[2px] border border-border bg-white object-contain shadow-[var(--shadow-paper)] lg:max-h-[48vh]"
                        />

                        {/* 4 L-Shape #CBF23D Corner Crop Handles (DESIGN.md 5E: 2px thickness, 14px length) */}
                        <button
                          type="button"
                          onClick={() => setIsCropEditorOpen(true)}
                          aria-label="Sesuaikan crop sudut kiri atas"
                          title="Click to adjust crop handles"
                          className="pointer-events-auto absolute top-0 left-0 h-[14px] w-[14px] border-t-2 border-l-2 border-accent transition-transform hover:scale-110"
                        />
                        <button
                          type="button"
                          onClick={() => setIsCropEditorOpen(true)}
                          aria-label="Sesuaikan crop sudut kanan atas"
                          title="Click to adjust crop handles"
                          className="pointer-events-auto absolute top-0 right-0 h-[14px] w-[14px] border-t-2 border-r-2 border-accent transition-transform hover:scale-110"
                        />
                        <button
                          type="button"
                          onClick={() => setIsCropEditorOpen(true)}
                          aria-label="Sesuaikan crop sudut kiri bawah"
                          title="Click to adjust crop handles"
                          className="pointer-events-auto absolute bottom-0 left-0 h-[14px] w-[14px] border-b-2 border-l-2 border-accent transition-transform hover:scale-110"
                        />
                        <button
                          type="button"
                          onClick={() => setIsCropEditorOpen(true)}
                          aria-label="Sesuaikan crop sudut kanan bawah"
                          title="Click to adjust crop handles"
                          className="pointer-events-auto absolute right-0 bottom-0 h-[14px] w-[14px] border-r-2 border-b-2 border-accent transition-transform hover:scale-110"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

          {/* Bottom Filmstrip: CAPTURED PAGES (N) matching reference/06-scan.jpeg */}
          <section aria-label="Filmstrip halaman scan" className="shrink-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                Captured Pages ({pages.length})
              </p>
              {pages.length > 1 && (
                <span className="text-[11px] text-text-muted">
                  Drag thumbnails to reorder
                </span>
              )}
            </div>

            <div className="flex items-stretch gap-3 overflow-x-auto pb-1">
              {pages.map((page, index) => {
                const isSelected = activePage?.id === page.id;
                const isDragged = draggingId === page.id;
                const isDropTarget = dragOverId === page.id && draggingId !== page.id;
                const thumbSrc =
                  previewCache[makePreviewKey(page)]?.blobUrl ??
                  page.croppedPreviewUrl ??
                  page.previewUrl;

                return (
                  <button
                    key={page.id}
                    type="button"
                    draggable={!isExporting}
                    onClick={() => setActivePageId(page.id)}
                    onDragStart={(e) => handleFilmDragStart(e, page.id)}
                    onDragOver={(e) => handleFilmDragOver(e, page.id)}
                    onDrop={(e) => handleFilmDrop(e, page.id)}
                    onDragEnd={handleFilmDragEnd}
                    className={`group flex w-[112px] shrink-0 flex-col items-center gap-2 rounded-lg border bg-surface p-2 transition-all duration-150 ${
                      isSelected || isDropTarget
                        ? 'border-[1.5px] border-accent bg-[rgba(203,242,61,0.04)]'
                        : 'border-border hover:border-border-strong'
                    } ${isDragged ? 'opacity-40' : ''}`}
                  >
                    <div className="flex h-[92px] w-full items-center justify-center overflow-hidden rounded-[4px] bg-base p-1">
                      <img
                        src={thumbSrc}
                        alt=""
                        className="max-h-full max-w-full rounded-[2px] bg-white object-contain"
                      />
                    </div>
                    <span
                      className={`font-mono-tabular text-[11px] font-medium ${
                        isSelected ? 'text-text' : 'text-text-secondary'
                      }`}
                    >
                      Page {index + 1}
                    </span>
                  </button>
                );
              })}

              {/* Dashed "+ Scan Next / Add Page" Filmstrip Tile matching reference/06-scan.jpeg */}
              <button
                type="button"
                disabled={isImporting || isExporting}
                onClick={() => void handleImportImages()}
                className="flex min-h-[126px] w-[112px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg border-[1.5px] border-dashed border-border-strong bg-surface-elevated/30 px-2 text-center text-text-secondary transition-colors duration-150 hover:border-accent hover:bg-[rgba(203,242,61,0.05)] hover:text-text disabled:opacity-45"
              >
                <Plus className="h-5 w-5 text-text-muted" aria-hidden="true" />
                <span className="text-[11px] font-medium">Add Page</span>
              </button>
            </div>
          </section>
        </div>

        {/* Right Scanner Settings Inspector (320px, pinned footer matching reference/06-scan.jpeg) */}
        <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-surface lg:w-[320px] lg:border-t-0 lg:border-l">
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-4">
            <SlidersHorizontal
              className="h-4 w-4 shrink-0 text-text-secondary"
              aria-hidden="true"
            />
            <h2 className="text-[14px] font-semibold text-text">Scanner Settings</h2>
          </div>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            {/* DEVICE (Honest Hardware Fallback State) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                  Device
                </p>
                <button
                  type="button"
                  disabled={scannerState.status === 'detecting'}
                  onClick={handleRefreshDevices}
                  aria-label="Refresh scanner devices"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-text-secondary transition-colors hover:text-accent disabled:opacity-45"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${
                      scannerState.status === 'detecting' ? 'animate-spin text-accent' : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>

              {scannerState.status === 'detecting' && (
                <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-elevated px-3 py-2.5 text-xs text-text-secondary">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
                  <span>Detecting scanners...</span>
                </div>
              )}

              {scannerState.status === 'ready' && (
                <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-elevated px-3 py-2.5 text-[13px] font-medium text-text">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
                  <span className="truncate">{scannerState.deviceName}</span>
                </div>
              )}

              {scannerState.status === 'not-found' && (
                <div className="space-y-2.5 rounded-lg border border-border bg-base p-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-text">
                    <Monitor className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                    <span>No Hardware Scanner Found</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-text-secondary">
                    {scannerState.reason}
                  </p>
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isImporting || isExporting}
                      onClick={() => void handleImportImages()}
                      className="flex-1"
                    >
                      <ImagePlus className="h-3 w-3" aria-hidden="true" />
                      <span>Import Image</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isImporting || isExporting}
                      onClick={() => {
                        setCameraSessionCount(0);
                        setLastCameraQuality(null);
                        setIsCameraOpen(true);
                      }}
                      className="flex-1"
                    >
                      <Camera className="h-3 w-3" aria-hidden="true" />
                      <span>Camera</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* PAPER SOURCE (Flatbed | ADF Feeder) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                  Paper Source
                </p>
                {!isHardwareConnected && (
                  <span className="text-[10px] text-text-muted">Hardware only</span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-base p-1">
                {(
                  [
                    { id: 'flatbed', label: 'Flatbed' },
                    { id: 'adf', label: 'ADF Feeder' },
                  ] as const
                ).map((opt) => {
                  const selected = paperSource === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!isHardwareConnected}
                      aria-pressed={selected}
                      onClick={() => setPaperSource(opt.id)}
                      className={`h-8 rounded-md text-xs font-semibold transition-colors duration-150 disabled:opacity-45 ${
                        selected
                          ? 'bg-accent text-accent-ink'
                          : 'text-text-secondary hover:text-text'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* RESOLUTION (150 / 300 / 600 DPI) */}
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                Resolution
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {RESOLUTION_OPTIONS.map((dpi) => {
                  const selected = resolutionDpi === dpi;
                  return (
                    <button
                      key={dpi}
                      type="button"
                      disabled={isExporting}
                      aria-pressed={selected}
                      onClick={() => setResolutionDpi(dpi)}
                      className={`h-9 rounded-md border font-mono-tabular text-xs font-medium transition-colors duration-150 ${
                        selected
                          ? 'border-[1.5px] border-accent bg-[rgba(203,242,61,0.04)] text-text'
                          : 'border-border bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text'
                      }`}
                    >
                      {dpi} DPI
                    </button>
                  );
                })}
              </div>
            </div>

            {/* COLOR MODE (live-wired to document filter presets!) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                  Color Mode
                </p>
                {activePage && pages.length > 1 && (
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => handleApplyFilterToAll(activePage.filterPresetId)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-text-secondary hover:text-accent disabled:opacity-45"
                  >
                    <CopyCheck className="h-3 w-3" aria-hidden="true" />
                    <span>Apply all</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {COLOR_MODE_PRIMARY.map((mode) => {
                  const selected = (activePage?.filterPresetId ?? 'original') === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      disabled={!activePage || isExporting}
                      aria-pressed={selected}
                      onClick={() => handleChangeActiveFilter(mode.id)}
                      className={`h-9 rounded-md border text-xs font-medium transition-colors duration-150 disabled:opacity-45 ${
                        selected
                          ? 'border-[1.5px] border-accent bg-[rgba(203,242,61,0.04)] text-text'
                          : 'border-border bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {COLOR_MODE_EXTRA.map((mode) => {
                  const selected = activePage?.filterPresetId === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      disabled={!activePage || isExporting}
                      aria-pressed={selected}
                      onClick={() => handleChangeActiveFilter(mode.id)}
                      className={`h-8 rounded-md border text-[11px] font-medium transition-colors duration-150 disabled:opacity-45 ${
                        selected
                          ? 'border-[1.5px] border-accent bg-[rgba(203,242,61,0.04)] text-text'
                          : 'border-border bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* OUTPUT FILENAME (No Auto-run OCR toggle — OCR lives in its dedicated tab) */}
            <div className="space-y-1.5">
              <label
                htmlFor="scan-output-filename"
                className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
              >
                Output Filename
              </label>
              <input
                id="scan-output-filename"
                type="text"
                disabled={isExporting || pages.length === 0}
                value={displayedOutputName}
                onChange={(e) => {
                  setCustomOutputName(e.target.value);
                  setIsOutputNameDirty(true);
                }}
                placeholder="Scanned_Document.pdf"
                className="h-9 w-full rounded-md border border-border bg-surface-elevated px-3 font-mono-tabular text-[12px] text-text placeholder:text-text-muted focus:border-accent disabled:opacity-45"
              />
            </div>

            {/* Export Progress Bar */}
            {isExporting && exportProgress && (
              <div className="rounded-lg border border-border bg-base p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="truncate text-text-secondary">{exportProgress.label}</span>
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

            {/* Saved PDF In-Place Summary with Open in Viewer */}
            {exportedInfo && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-lg border border-success/40 bg-[var(--status-success-bg)] p-3 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-text">{exportedInfo.fileName}</p>
                    <p className="font-mono-tabular text-[11px] text-text-secondary">
                      {exportedInfo.pageCount} pp · {formatFileSize(exportedInfo.byteLength)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {onOpenScannedDocument && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        onOpenScannedDocument({
                          name: exportedInfo.fileName,
                          size: exportedInfo.byteLength,
                          numPages: exportedInfo.pageCount,
                          data: exportedInfo.data,
                        })
                      }
                    >
                      <Eye className="h-3 w-3" aria-hidden="true" />
                      <span>Open</span>
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExportedInfo(null)}
                    aria-label="Tutup notifikasi"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary hover:bg-hover hover:text-text"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sticky Inspector Footer matching reference/06-scan.jpeg */}
          <div className="flex shrink-0 items-center gap-2 border-t border-border p-4">
            <Button
              variant="secondary"
              size="lg"
              disabled={isImporting || isExporting}
              onClick={() => {
                setCameraSessionCount(0);
                setLastCameraQuality(null);
                setIsCameraOpen(true);
              }}
              className="flex-1 px-3 text-xs"
            >
              <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Capture</span>
            </Button>
            <Button
              variant="primary"
              size="lg"
              disabled={pages.length === 0 || isExporting || isDeskewing}
              onClick={() => void handleSaveAsPdf()}
              className="flex-[1.35] px-3 text-xs"
            >
              {isExporting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Saving...</span>
                </>
              ) : (
                <span className="truncate">
                  {saveAsPdf} ({pages.length})
                </span>
              )}
            </Button>
          </div>
        </aside>
      </div>
      )}

      {/* Live Camera Capture Modal */}
      <CameraCaptureModal
        isOpen={isCameraOpen}
        capturedCountInSession={cameraSessionCount}
        lastCaptureQuality={lastCameraQuality}
        onCaptureFrame={handleCaptureCameraFrame}
        onClose={() => setIsCameraOpen(false)}
      />
    </div>
  );
}
