import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOpen,
  LayoutGrid,
  Loader2,
  Lock,
  Maximize2,
  Minus,
  MoveHorizontal,
  PanelLeft,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Search,
  Signature,
  Stamp,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  Button,
  CommandPalette,
  ProtectPdfModal,
  SavePdfDialog,
  UnsavedChangesModal,
  type CommandItem,
  type StatusBarViewerInfo,
} from '../../components';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import { fileService } from '../../services/file';
import {
  buildOrganizedPdfFileName,
  createDefaultImageWatermark,
  createDefaultTextWatermark,
  createInitialPageOrder,
  exportAnnotatedPdf,
  getPdfDocumentPageMetrics,
  isWatermarkRenderable,
  normalizeRotation,
  openPdfDocument,
  resolveWatermarkTargetPages,
  runPdfExportPipeline,
  searchPdfDocument,
  type ExportProgress,
  type ImageAnnotation,
  type OrganizedPageSpec,
  type PdfAnnotation,
  type PDFDocumentProxy,
  type PdfDocumentSession,
  type PdfPageDimensions,
  type PdfPageTextCache,
  type PdfSearchMatch,
  type PdfWatermarkConfig,
  type SignatureAnnotation,
  type WatermarkImageAsset,
} from '../../services/pdf';
import {
  dataUrlToUint8Array,
  deleteSavedSignature,
  loadSavedSignatures,
  saveSignatureToLocal,
  type SavedSignature,
} from '../../services/signature';
import { AnnotationPanel } from './AnnotationPanel.tsx';
import { FloatingToolPill } from './FloatingToolPill.tsx';
import { OrganizePagesGrid } from './OrganizePagesGrid.tsx';
import type {
  AnnotationTool,
  AnnotationToolSettings,
  StagedImageAsset,
  StagedSignatureAsset,
} from './PageAnnotationOverlay.tsx';
import { PageContextMenu, type PageContextMenuState } from './PageContextMenu.tsx';
import { PdfPageCanvas } from './PdfPageCanvas.tsx';
import { SignatureModal, type CreatedSignaturePayload } from './SignatureModal.tsx';
import { ThumbnailSidebar } from './ThumbnailSidebar.tsx';
import { ViewerToolbar, type ZoomMode } from './ViewerToolbar.tsx';
import { WorkspaceFeatureBar, type WorkspaceFeatureMode } from './WorkspaceFeatureBar.tsx';

export interface PdfViewerHandle {
  requestClose: () => void;
}

interface PdfViewerProps {
  ref?: Ref<PdfViewerHandle>;
  document: OpenedPdfDocument;
  isActive?: boolean;
  initialMode?: WorkspaceFeatureMode;
  initialZoomMode?: ZoomMode;
  onClose: () => void;
  onOpenAnother: () => void;
  onOpenCompress?: () => void;
  onOpenConvert?: () => void;
  onOpenScan?: () => void;
  onOpenMergeSplit?: () => void;
  onDirtyChange?: (isDirty: boolean) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
  onStatusBarInfoChange?: (info: StatusBarViewerInfo | null) => void;
  externalError?: string | null;
  onDismissExternalError?: () => void;
}

type ViewerLoadState =
  | { status: 'loading' }
  | {
      status: 'ready';
      pdfDoc: PDFDocumentProxy;
      numPages: number;
      defaultPageSize: PdfPageDimensions;
      referencePageSize: PdfPageDimensions;
    }
  | { status: 'error'; message: string };

interface EditorSnapshot {
  pages: OrganizedPageSpec[];
  annotations: PdfAnnotation[];
  watermark: PdfWatermarkConfig | null;
}

interface EditorHistory {
  past: EditorSnapshot[];
  present: EditorSnapshot;
  future: EditorSnapshot[];
}

const DEFAULT_TOOL_SETTINGS: AnnotationToolSettings = {
  textColor: '#111315',
  textSize: 16,
  textFontFamily: 'sans',
  textFontWeight: 'normal',
  textFontStyle: 'normal',
  textAlign: 'left',
  textLineHeight: 1.25,
  highlightColor: '#FACC15',
  highlightOpacity: 0.35,
  drawColor: '#DC2626',
  drawWidth: 3,
};

function detectImageMime(fileName: string, mimeType: string): 'image/png' | 'image/jpeg' | null {
  const lowerMime = mimeType.toLowerCase();
  const lowerName = fileName.toLowerCase();
  if (lowerMime === 'image/png' || lowerName.endsWith('.png')) return 'image/png';
  if (
    lowerMime === 'image/jpeg' ||
    lowerMime === 'image/jpg' ||
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg')
  ) {
    return 'image/jpeg';
  }
  return null;
}

function loadImageDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 200, height: img.naturalHeight || 200 });
    img.onerror = () => reject(new Error('Gagal membaca dimensi gambar.'));
    img.src = url;
  });
}

function areWatermarksEqual(
  a: PdfWatermarkConfig | null,
  b: PdfWatermarkConfig | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.kind === b.kind &&
    a.text === b.text &&
    a.fontFamily === b.fontFamily &&
    a.color === b.color &&
    a.fontSize === b.fontSize &&
    a.image === b.image &&
    a.imageScale === b.imageScale &&
    a.opacity === b.opacity &&
    a.rotation === b.rotation &&
    a.position === b.position &&
    a.pageMode === b.pageMode &&
    a.pageRange === b.pageRange
  );
}

function areEditorSnapshotsEqual(a: EditorSnapshot, b: EditorSnapshot): boolean {
  if (a === b) return true;
  if (a.pages.length !== b.pages.length || a.annotations.length !== b.annotations.length) {
    return false;
  }
  if (!areWatermarksEqual(a.watermark, b.watermark)) {
    return false;
  }
  for (let i = 0; i < a.pages.length; i += 1) {
    if (
      a.pages[i].id !== b.pages[i].id ||
      a.pages[i].sourcePageNumber !== b.pages[i].sourcePageNumber ||
      a.pages[i].rotationDelta !== b.pages[i].rotationDelta
    ) {
      return false;
    }
  }
  for (let i = 0; i < a.annotations.length; i += 1) {
    if (a.annotations[i] !== b.annotations[i]) {
      return false;
    }
  }
  return true;
}

function buildEditChangeSummary(
  pages: OrganizedPageSpec[],
  originalPageCount: number,
  annotations: PdfAnnotation[],
  watermark: PdfWatermarkConfig | null,
): string {
  const parts: string[] = [];
  const deletedCount = Math.max(0, originalPageCount - pages.length);
  if (deletedCount > 0) {
    parts.push(`${deletedCount} halaman dihapus`);
  }
  const rotatedCount = pages.filter((p) => p.rotationDelta !== 0).length;
  if (rotatedCount > 0) {
    parts.push(`${rotatedCount} halaman diputar`);
  }
  const isReordered =
    deletedCount === 0 && pages.some((p, index) => p.sourcePageNumber !== index + 1);
  if (isReordered) {
    parts.push('urutan halaman diubah');
  }
  const signatureCount = annotations.filter((ann) => ann.type === 'signature').length;
  const otherAnnotationCount = annotations.length - signatureCount;
  if (signatureCount > 0) {
    parts.push(`${signatureCount} tanda tangan`);
  }
  if (otherAnnotationCount > 0) {
    parts.push(`${otherAnnotationCount} anotasi`);
  }
  if (isWatermarkRenderable(watermark)) {
    parts.push(watermark.kind === 'text' ? 'watermark teks' : 'watermark gambar');
  }
  return parts.length > 0 ? parts.join(', ') : 'Tidak ada perubahan baru';
}

const FALLBACK_PAGE_SIZE: PdfPageDimensions = { width: 595, height: 842 }; // A4 portrait
const EMPTY_ANNOTATIONS: PdfAnnotation[] = [];
const MAX_FIT_WIDTH = 1040;
const HORIZONTAL_PADDING = 48;
const VERTICAL_FIT_PADDING = 112;
const RENDER_BUFFER_PX = 420;
const PAGE_GAP_PX = 24;
const VIEWER_TOP_PADDING_PX = 64;
const VIEWER_BOTTOM_PADDING_PX = 96;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
const MIN_GRID_ZOOM = 0.75;
const MAX_GRID_ZOOM = 2.0;
const GRID_ZOOM_STEP = 0.15;
const DEFAULT_GRID_ZOOM = 1.0;
const SEARCH_DEBOUNCE_MS = 180;
const MAX_HISTORY_ENTRIES = 50;
const FLOATING_BARS_IDLE_HIDE_MS = 1200;
const POINTER_REVEAL_THRESHOLD_PX = 24;
const POINTER_ACCUM_WINDOW_MS = 350;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(value.toFixed(3))));
}

function clampGridZoom(value: number): number {
  return Math.min(MAX_GRID_ZOOM, Math.max(MIN_GRID_ZOOM, Number(value.toFixed(2))));
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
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

export function PdfViewer({
  ref,
  document: openedDoc,
  isActive = true,
  initialMode = 'view',
  initialZoomMode = 'fit-width',
  onClose,
  onOpenAnother,
  onOpenCompress,
  onOpenConvert,
  onOpenScan,
  onOpenMergeSplit,
  onDirtyChange,
  onDocumentSaved,
  onStatusBarInfoChange,
  externalError = null,
  onDismissExternalError,
}: PdfViewerProps) {
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const pageTextCacheRef = useRef<PdfPageTextCache>(new Map());
  const dirtyChangeCallbackRef = useRef(onDirtyChange);
  useEffect(() => {
    dirtyChangeCallbackRef.current = onDirtyChange;
  }, [onDirtyChange]);

  const [loadState, setLoadState] = useState<ViewerLoadState>({ status: 'loading' });
  const [activeFeature, setActiveFeature] = useState<WorkspaceFeatureMode>(initialMode);
  const [isToolPillCollapsed, setIsToolPillCollapsed] = useState(false);
  const [areFloatingBarsVisible, setAreFloatingBarsVisible] = useState(true);
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const floatingHideTimerRef = useRef<number | null>(null);
  const lastPointerPosRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const pointerMoveAccumRef = useRef(0);
  const [deletedPageNotice, setDeletedPageNotice] = useState<string | null>(null);
  const [pageDimensions, setPageDimensions] = useState<Record<number, PdfPageDimensions>>({});
  const [editorHistory, setEditorHistory] = useState<EditorHistory>({
    past: [],
    present: { pages: [], annotations: [], watermark: null },
    future: [],
  });
  const [scrollTop, setScrollTop] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: MAX_FIT_WIDTH,
    height: 760,
  });
  const [zoomMode, setZoomMode] = useState<ZoomMode>(initialZoomMode);
  const [customScale, setCustomScale] = useState<number>(1);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024,
  );
  const [isAnnotationPanelOpen, setIsAnnotationPanelOpen] = useState<boolean>(
    () =>
      initialMode === 'edit' ||
      (typeof window !== 'undefined' && window.innerWidth >= 1280),
  );
  const [readingMode, setReadingMode] = useState(false);
  const [isOrganizeMode, setIsOrganizeMode] = useState(false);
  const [gridZoom, setGridZoom] = useState<number>(DEFAULT_GRID_ZOOM);

  const toggleReadingMode = useCallback(() => {
    setReadingMode((prev) => !prev);
  }, []);

  // Annotation & signature tool state
  const [activeTool, setActiveTool] = useState<AnnotationTool>('select');
  const [toolSettings, setToolSettings] = useState<AnnotationToolSettings>(DEFAULT_TOOL_SETTINGS);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [stagedImage, setStagedImage] = useState<StagedImageAsset | null>(null);
  const [savedSignatures, setSavedSignatures] = useState<SavedSignature[]>(() =>
    loadSavedSignatures(),
  );
  const [stagedSignature, setStagedSignature] = useState<StagedSignatureAsset | null>(null);
  const [isSignatureModalOpen, setIsSignatureModalOpen] = useState(false);
  const [isProtectModalOpen, setIsProtectModalOpen] = useState(false);
  const createdObjectUrlsRef = useRef<string[]>([]);

  // Right-click context menu state for pages
  const [pageContextMenu, setPageContextMenu] = useState<PageContextMenuState | null>(null);

  // Save / export & unsaved-changes guard state
  const [lastSavedSnapshot, setLastSavedSnapshot] = useState<EditorSnapshot | null>(null);
  const [isSaveDialogOpen, setIsSaveDialogOpen] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [pendingNavigation, setPendingNavigation] = useState<'close' | 'open-another' | null>(
    null,
  );
  const [isUnsavedModalOpen, setIsUnsavedModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null);

  // Text search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<PdfSearchMatch[]>([]);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);

  // Command palette state
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

  const organizedPages = editorHistory.present.pages;
  const annotations = editorHistory.present.annotations;
  const watermark = editorHistory.present.watermark;
  const canUndo = editorHistory.past.length > 0;
  const canRedo = editorHistory.future.length > 0;
  const isDirty =
    loadState.status === 'ready' &&
    lastSavedSnapshot !== null &&
    !areEditorSnapshotsEqual(editorHistory.present, lastSavedSnapshot);

  useEffect(() => {
    dirtyChangeCallbackRef.current?.(isDirty);
  }, [isDirty]);

  // Warn before browser tab refresh/close when unsaved edits exist.
  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Revoke object URLs created for inserted images on unmount.
  useEffect(() => {
    const urls = createdObjectUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.length = 0;
    };
  }, []);

  // Load PDFDocumentProxy once for this mounted viewer instance and destroy cleanly on unmount.
  useEffect(() => {
    let isCancelled = false;
    let session: PdfDocumentSession | null = null;
    const textCache = pageTextCacheRef.current;

    async function load() {
      try {
        const openedSession = await openPdfDocument(openedDoc.data);
        if (isCancelled) {
          void openedSession.destroy();
          return;
        }
        session = openedSession;

        const metrics =
          openedSession.doc.numPages > 0
            ? await getPdfDocumentPageMetrics(openedSession.doc, 1).catch(() => ({
                pageDimensions: {} as Record<number, PdfPageDimensions>,
                defaultPageSize: FALLBACK_PAGE_SIZE,
                referencePageSize: FALLBACK_PAGE_SIZE,
              }))
            : {
                pageDimensions: {} as Record<number, PdfPageDimensions>,
                defaultPageSize: FALLBACK_PAGE_SIZE,
                referencePageSize: FALLBACK_PAGE_SIZE,
              };

        if (isCancelled) {
          void openedSession.destroy();
          return;
        }

        const initialPages = createInitialPageOrder(openedSession.doc.numPages);
        const initialSnapshot: EditorSnapshot = {
          pages: initialPages,
          annotations: [],
          watermark: null,
        };
        setPageDimensions(metrics.pageDimensions);
        setEditorHistory({
          past: [],
          present: initialSnapshot,
          future: [],
        });
        setLastSavedSnapshot(initialSnapshot);
        setScrollTop(0);
        setCurrentPage(1);
        setLoadState({
          status: 'ready',
          pdfDoc: openedSession.doc,
          numPages: openedSession.doc.numPages,
          defaultPageSize: metrics.defaultPageSize,
          referencePageSize: metrics.referencePageSize,
        });
      } catch {
        if (!isCancelled) {
          setLoadState({
            status: 'error',
            message: `Gagal memuat "${openedDoc.name}" di penampil. Pastikan file PDF tidak rusak.`,
          });
        }
      }
    }

    void load();

    return () => {
      isCancelled = true;
      textCache.clear();
      if (session) {
        void session.destroy();
      }
    };
  }, [openedDoc]);

  // Measure available scroll viewport width & height for fit-width and fit-page modes.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const updateSize = () => {
      const nextWidth = container.clientWidth;
      const nextHeight = container.clientHeight;
      setViewportSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight },
      );
    };

    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [loadState.status, isSidebarOpen, isAnnotationPanelOpen, isOrganizeMode]);

  const registerElement = useCallback(() => {}, []);
  const handleCloseSidebar = useCallback(() => setIsSidebarOpen(false), []);
  const handleCloseAnnotationPanel = useCallback(() => setIsAnnotationPanelOpen(false), []);
  const handleRequestSignatureModal = useCallback(() => setIsSignatureModalOpen(true), []);

  const handleDimensionsResolved = useCallback(
    (sourcePageNumber: number, dimensions: PdfPageDimensions) => {
      setPageDimensions((prev) => {
        const existing = prev[sourcePageNumber];
        if (
          existing &&
          Math.abs(existing.width - dimensions.width) < 0.5 &&
          Math.abs(existing.height - dimensions.height) < 0.5
        ) {
          return prev;
        }
        return { ...prev, [sourcePageNumber]: dimensions };
      });
    },
    [],
  );

  // Unified editor mutations (pages + annotations) with undo/redo stack
  const commitEditorMutation = useCallback(
    (updater: (current: EditorSnapshot) => EditorSnapshot) => {
      setSaveSuccessMessage(null);
      setSaveErrorMessage(null);
      setEditorHistory((prev) => {
        const next = updater(prev.present);
        if (next === prev.present) return prev;
        const nextPast = [...prev.past, prev.present];
        if (nextPast.length > MAX_HISTORY_ENTRIES) {
          nextPast.shift();
        }
        return {
          past: nextPast,
          present: next,
          future: [],
        };
      });
    },
    [],
  );

  const handleRotatePage = useCallback(
    (pageId: string, delta: 90 | -90 | 180) => {
      commitEditorMutation((snap) => ({
        ...snap,
        pages: snap.pages.map((spec) =>
          spec.id === pageId
            ? { ...spec, rotationDelta: normalizeRotation(spec.rotationDelta + delta) }
            : spec,
        ),
      }));
    },
    [commitEditorMutation],
  );

  const handleDeletePage = useCallback(
    (pageId: string) => {
      let deletedDisplayNum = -1;
      commitEditorMutation((snap) => {
        if (snap.pages.length <= 1) return snap;
        const idx = snap.pages.findIndex((spec) => spec.id === pageId);
        if (idx >= 0) deletedDisplayNum = idx + 1;
        return {
          ...snap,
          pages: snap.pages.filter((spec) => spec.id !== pageId),
          annotations: snap.annotations.filter((ann) => ann.pageId !== pageId),
        };
      });
      if (deletedDisplayNum > 0) {
        setDeletedPageNotice(`Halaman ${deletedDisplayNum} dihapus.`);
      }
    },
    [commitEditorMutation],
  );

  const handleMovePage = useCallback(
    (pageId: string, direction: -1 | 1) => {
      commitEditorMutation((snap) => {
        const fromIndex = snap.pages.findIndex((spec) => spec.id === pageId);
        if (fromIndex < 0) return snap;
        const nextPages = reorderList(snap.pages, fromIndex, fromIndex + direction);
        if (nextPages === snap.pages) return snap;
        return { ...snap, pages: nextPages };
      });
    },
    [commitEditorMutation],
  );

  const handleReorderPages = useCallback(
    (fromId: string, toId: string) => {
      if (fromId === toId) return;
      commitEditorMutation((snap) => {
        const fromIndex = snap.pages.findIndex((spec) => spec.id === fromId);
        const toIndex = snap.pages.findIndex((spec) => spec.id === toId);
        const nextPages = reorderList(snap.pages, fromIndex, toIndex);
        if (nextPages === snap.pages) return snap;
        return { ...snap, pages: nextPages };
      });
    },
    [commitEditorMutation],
  );

  const handleAddAnnotation = useCallback(
    (annotation: PdfAnnotation) => {
      commitEditorMutation((snap) => ({
        ...snap,
        annotations: [...snap.annotations, annotation],
      }));
      if (
        annotation.type === 'text' ||
        annotation.type === 'image' ||
        annotation.type === 'signature'
      ) {
        setActiveTool('select');
      }
    },
    [commitEditorMutation],
  );

  const handleMoveAnnotation = useCallback(
    (id: string, dx: number, dy: number) => {
      commitEditorMutation((snap) => ({
        ...snap,
        annotations: snap.annotations.map((ann) => {
          if (ann.id !== id) return ann;
          if (ann.type === 'draw') {
            return {
              ...ann,
              points: ann.points.map((pt) => ({
                x: Math.min(1, Math.max(0, pt.x + dx)),
                y: Math.min(1, Math.max(0, pt.y + dy)),
              })),
            };
          }
          const maxX = ann.type === 'text' ? 0.96 : Math.max(0, 1 - ann.width);
          const maxY = ann.type === 'text' ? 0.96 : Math.max(0, 1 - ann.height);
          return {
            ...ann,
            x: Math.min(maxX, Math.max(0, ann.x + dx)),
            y: Math.min(maxY, Math.max(0, ann.y + dy)),
          };
        }),
      }));
    },
    [commitEditorMutation],
  );

  const handleResizeAnnotation = useCallback(
    (id: string, width: number, height: number) => {
      commitEditorMutation((snap) => ({
        ...snap,
        annotations: snap.annotations.map((ann) => {
          if (
            ann.id !== id ||
            (ann.type !== 'image' && ann.type !== 'signature' && ann.type !== 'highlight')
          ) {
            return ann;
          }
          return {
            ...ann,
            width: Math.min(1 - ann.x, Math.max(0.04, width)),
            height: Math.min(1 - ann.y, Math.max(0.015, height)),
          };
        }),
      }));
    },
    [commitEditorMutation],
  );

  const handleUpdateAnnotation = useCallback((id: string, patch: Partial<PdfAnnotation>) => {
    setSaveSuccessMessage(null);
    setSaveErrorMessage(null);
    setEditorHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        annotations: prev.present.annotations.map((ann) =>
          ann.id === id ? ({ ...ann, ...patch } as PdfAnnotation) : ann,
        ),
      },
    }));
  }, []);

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      commitEditorMutation((snap) => ({
        ...snap,
        annotations: snap.annotations.filter((ann) => ann.id !== id),
      }));
      setSelectedAnnotationId((curr) => (curr === id ? null : curr));
    },
    [commitEditorMutation],
  );

  const handleUpdateToolSettings = useCallback((patch: Partial<AnnotationToolSettings>) => {
    setToolSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSelectSavedSignature = useCallback((saved: SavedSignature) => {
    try {
      const data = dataUrlToUint8Array(saved.dataUrl);
      setStagedSignature({
        savedId: saved.id,
        label: saved.label,
        data,
        previewUrl: saved.dataUrl,
        naturalWidth: saved.naturalWidth,
        naturalHeight: saved.naturalHeight,
      });
      setSelectedAnnotationId(null);
      setActiveTool('signature');
      setSaveErrorMessage(null);
    } catch {
      setSaveErrorMessage('Gagal memuat tanda tangan tersimpan. Silakan buat tanda tangan baru.');
    }
  }, []);

  const handleConfirmCreatedSignature = useCallback((payload: CreatedSignaturePayload) => {
    let savedId: string | undefined;
    if (payload.saveLocally) {
      const result = saveSignatureToLocal({
        label: payload.label,
        kind: payload.kind,
        dataUrl: payload.dataUrl,
        naturalWidth: payload.naturalWidth,
        naturalHeight: payload.naturalHeight,
      });
      savedId = result.saved.id;
      setSavedSignatures(result.list);
    }

    setStagedSignature({
      savedId,
      label: payload.label,
      data: payload.data,
      previewUrl: payload.dataUrl,
      naturalWidth: payload.naturalWidth,
      naturalHeight: payload.naturalHeight,
    });
    setIsSignatureModalOpen(false);
    setActiveFeature('edit');
    setIsOrganizeMode(false);
    setSelectedAnnotationId(null);
    setActiveTool('signature');
    setIsAnnotationPanelOpen(true);
    setSaveErrorMessage(null);
  }, []);

  const handleDeleteSavedSignature = useCallback((id: string) => {
    const next = deleteSavedSignature(id);
    setSavedSignatures(next);
    setStagedSignature((curr) => (curr?.savedId === id ? null : curr));
  }, []);

  const handleSelectTool = useCallback(
    (tool: AnnotationTool) => {
      setIsOrganizeMode(false);
      setActiveTool(tool);
      if (tool !== 'select') {
        setSelectedAnnotationId(null);
        setIsAnnotationPanelOpen(true);
      }
      if (tool === 'signature' && !stagedSignature) {
        if (savedSignatures.length > 0) {
          handleSelectSavedSignature(savedSignatures[0]);
        } else {
          setIsSignatureModalOpen(true);
        }
      }
    },
    [handleSelectSavedSignature, savedSignatures, stagedSignature],
  );

  const handleSelectFeature = useCallback((mode: WorkspaceFeatureMode) => {
    setActiveFeature(mode);
    setIsToolPillCollapsed(false);
    setAreFloatingBarsVisible(true);
    if (mode === 'edit') {
      setIsOrganizeMode(false);
      setIsAnnotationPanelOpen(true);
    } else {
      setActiveTool('select');
      setSelectedAnnotationId(null);
    }
  }, []);

  const handlePickImage = useCallback(async () => {
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'Gambar', extensions: ['png', 'jpg', 'jpeg'] }],
      });
      const file = files[0];
      if (!file) return;

      const mimeType = detectImageMime(file.name, file.type);
      if (!mimeType) {
        setSaveErrorMessage('Format gambar tidak didukung. Pilih file PNG atau JPG.');
        return;
      }

      const blobBytes = new Uint8Array(file.data.byteLength);
      blobBytes.set(file.data);
      const previewUrl = URL.createObjectURL(new Blob([blobBytes], { type: mimeType }));
      createdObjectUrlsRef.current.push(previewUrl);

      const dims = await loadImageDimensions(previewUrl);
      setStagedImage({
        fileName: file.name,
        mimeType,
        data: file.data,
        previewUrl,
        naturalWidth: dims.width,
        naturalHeight: dims.height,
      });
      setSelectedAnnotationId(null);
      setActiveTool('image');
      setSaveErrorMessage(null);
    } catch {
      setSaveErrorMessage('Gagal memuat gambar yang dipilih. Pastikan file PNG/JPG valid.');
    }
  }, []);

  const handleAddTextWatermark = useCallback(() => {
    commitEditorMutation((snap) => ({
      ...snap,
      watermark: createDefaultTextWatermark(),
    }));
  }, [commitEditorMutation]);

  const handlePickWatermarkImage = useCallback(async () => {
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'Gambar', extensions: ['png', 'jpg', 'jpeg'] }],
      });
      const file = files[0];
      if (!file) return;

      const mimeType = detectImageMime(file.name, file.type);
      if (!mimeType) {
        setSaveErrorMessage('Format gambar watermark tidak didukung. Pilih file PNG atau JPG.');
        return;
      }

      const blobBytes = new Uint8Array(file.data.byteLength);
      blobBytes.set(file.data);
      const previewUrl = URL.createObjectURL(new Blob([blobBytes], { type: mimeType }));
      createdObjectUrlsRef.current.push(previewUrl);

      const dims = await loadImageDimensions(previewUrl);
      const asset: WatermarkImageAsset = {
        fileName: file.name,
        mimeType,
        data: file.data,
        previewUrl,
        naturalWidth: dims.width,
        naturalHeight: dims.height,
      };

      commitEditorMutation((snap) => ({
        ...snap,
        watermark: snap.watermark
          ? { ...snap.watermark, kind: 'image', image: asset }
          : createDefaultImageWatermark(asset),
      }));
      setSaveErrorMessage(null);
    } catch {
      setSaveErrorMessage('Gagal memuat gambar watermark. Pastikan file PNG/JPG valid.');
    }
  }, [commitEditorMutation]);

  const handleUpdateWatermark = useCallback((patch: Partial<PdfWatermarkConfig>) => {
    setSaveSuccessMessage(null);
    setSaveErrorMessage(null);
    setEditorHistory((prev) => {
      if (!prev.present.watermark) return prev;
      return {
        ...prev,
        present: {
          ...prev.present,
          watermark: { ...prev.present.watermark, ...patch },
        },
      };
    });
  }, []);

  const handleRemoveWatermark = useCallback(() => {
    commitEditorMutation((snap) => {
      if (!snap.watermark) return snap;
      return {
        ...snap,
        watermark: null,
      };
    });
  }, [commitEditorMutation]);

  const handleUndo = useCallback(() => {
    setSaveSuccessMessage(null);
    setSaveErrorMessage(null);
    setDeletedPageNotice(null);
    setEditorHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future],
      };
    });
  }, []);

  const handleRedo = useCallback(() => {
    setSaveSuccessMessage(null);
    setSaveErrorMessage(null);
    setEditorHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      return {
        past: [...prev.past, prev.present],
        present: next,
        future: prev.future.slice(1),
      };
    });
  }, []);

  // Right-click context menu handlers
  const handleOpenPageContextMenu = useCallback((pageId: string, x: number, y: number) => {
    setPageContextMenu({ pageId, x, y });
  }, []);

  const handleClosePageContextMenu = useCallback(() => {
    setPageContextMenu(null);
  }, []);

  const handleOpenSaveDialog = useCallback(() => {
    if (loadState.status !== 'ready' || organizedPages.length === 0 || isSaving) return;
    setSaveErrorMessage(null);
    setExportProgress(null);
    setPendingNavigation(null);
    setIsSaveDialogOpen(true);
  }, [isSaving, loadState.status, organizedPages.length]);

  const handleRequestClose = useCallback(() => {
    if (isSaving) return;
    if (isDirty) {
      setPendingNavigation('close');
      setIsUnsavedModalOpen(true);
      return;
    }
    onClose();
  }, [isDirty, isSaving, onClose]);

  useImperativeHandle(
    ref,
    () => ({
      requestClose: handleRequestClose,
    }),
    [handleRequestClose],
  );

  const handleRequestOpenAnother = useCallback(() => {
    if (isSaving) return;
    if (isDirty) {
      setPendingNavigation('open-another');
      setIsUnsavedModalOpen(true);
      return;
    }
    onOpenAnother();
  }, [isDirty, isSaving, onOpenAnother]);

  const handleConfirmDiscardAndLeave = useCallback(() => {
    const action = pendingNavigation;
    setIsUnsavedModalOpen(false);
    setPendingNavigation(null);
    if (action === 'close') {
      onClose();
    } else if (action === 'open-another') {
      onOpenAnother();
    }
  }, [onClose, onOpenAnother, pendingNavigation]);

  const handleSaveFromUnsavedModal = useCallback(() => {
    setIsUnsavedModalOpen(false);
    setSaveErrorMessage(null);
    setExportProgress(null);
    setIsSaveDialogOpen(true);
  }, []);

  const handleConfirmSavePdf = useCallback(
    async (requestedFileName: string) => {
      if (loadState.status !== 'ready' || organizedPages.length === 0 || isSaving) return;

      setIsSaving(true);
      setSaveSuccessMessage(null);
      setSaveErrorMessage(null);

      const snapshotBeingSaved = editorHistory.present;

      try {
        const exported = await runPdfExportPipeline({
          fileName: requestedFileName,
          fallbackFileName: buildOrganizedPdfFileName(openedDoc.name),
          build: async (reportProgress) => {
            const result = await exportAnnotatedPdf(
              { name: openedDoc.name, data: openedDoc.data },
              snapshotBeingSaved.pages,
              snapshotBeingSaved.annotations,
              reportProgress,
              snapshotBeingSaved.watermark,
            );
            return result.data;
          },
          onProgress: setExportProgress,
        });

        setLastSavedSnapshot(snapshotBeingSaved);
        setIsSaveDialogOpen(false);
        setSaveSuccessMessage(
          `Perubahan berhasil disimpan ke "${exported.fileName}" (${snapshotBeingSaved.pages.length} halaman, ${formatFileSize(exported.byteLength)}).`,
        );
        onDocumentSaved?.({
          name: exported.fileName,
          size: exported.byteLength,
          numPages: snapshotBeingSaved.pages.length,
          data: exported.data,
        });

        const nextAction = pendingNavigation;
        setPendingNavigation(null);
        if (nextAction === 'close') {
          onClose();
        } else if (nextAction === 'open-another') {
          onOpenAnother();
        }
      } catch (error) {
        setSaveErrorMessage(
          error instanceof Error
            ? error.message
            : 'Gagal menyimpan perubahan halaman ke file PDF baru.',
        );
      } finally {
        setIsSaving(false);
      }
    },
    [
      editorHistory.present,
      isSaving,
      loadState.status,
      onClose,
      onDocumentSaved,
      onOpenAnother,
      openedDoc.data,
      openedDoc.name,
      organizedPages.length,
      pendingNavigation,
    ],
  );

  const totalPages = loadState.status === 'ready' ? organizedPages.length : openedDoc.numPages;
  const clampedCurrentPage = Math.min(Math.max(1, currentPage), Math.max(1, totalPages));
  const activePageSpec = organizedPages[clampedCurrentPage - 1] ?? null;

  const annotationsByPageId = useMemo(() => {
    const map = new Map<string, PdfAnnotation[]>();
    for (const ann of annotations) {
      const list = map.get(ann.pageId);
      if (list) {
        list.push(ann);
      } else {
        map.set(ann.pageId, [ann]);
      }
    }
    return map;
  }, [annotations]);

  const currentPageAnnotations = useMemo(() => {
    if (!activePageSpec) return [];
    return annotationsByPageId.get(activePageSpec.id) ?? [];
  }, [activePageSpec, annotationsByPageId]);

  const selectedAnnotation = useMemo(() => {
    if (!selectedAnnotationId) return null;
    return annotations.find((ann) => ann.id === selectedAnnotationId) ?? null;
  }, [annotations, selectedAnnotationId]);

  const watermarkTargetPageSet = useMemo(() => {
    if (!isWatermarkRenderable(watermark) || organizedPages.length === 0) return null;
    const resolved = resolveWatermarkTargetPages(
      watermark.pageMode,
      watermark.pageRange,
      organizedPages.length,
    );
    return resolved.ok ? new Set(resolved.pages) : null;
  }, [organizedPages.length, watermark]);

  const handleInsertStagedImageOnCurrentPage = useCallback(() => {
    if (!stagedImage || !activePageSpec) return;
    const rawDims =
      pageDimensions[activePageSpec.sourcePageNumber] ??
      (loadState.status === 'ready' ? loadState.defaultPageSize : FALLBACK_PAGE_SIZE);
    const isQuarter = activePageSpec.rotationDelta === 90 || activePageSpec.rotationDelta === 270;
    const pageW = isQuarter ? rawDims.height : rawDims.width;
    const pageH = isQuarter ? rawDims.width : rawDims.height;

    const aspect =
      stagedImage.naturalHeight > 0 ? stagedImage.naturalWidth / stagedImage.naturalHeight : 1;
    const wNorm = 0.32;
    const hNorm = Math.min(0.8, (wNorm * pageW) / Math.max(0.1, aspect) / Math.max(1, pageH));

    const ann: ImageAnnotation = {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      pageId: activePageSpec.id,
      type: 'image',
      x: Math.max(0, (1 - wNorm) / 2),
      y: Math.max(0, (1 - hNorm) / 2),
      width: wNorm,
      height: hNorm,
      mimeType: stagedImage.mimeType,
      fileName: stagedImage.fileName,
      data: stagedImage.data,
      previewUrl: stagedImage.previewUrl,
      color: '#000000',
    };
    handleAddAnnotation(ann);
    setSelectedAnnotationId(ann.id);
  }, [activePageSpec, handleAddAnnotation, loadState, pageDimensions, stagedImage]);

  const handleInsertStagedSignatureOnCurrentPage = useCallback(() => {
    if (!stagedSignature || !activePageSpec) return;
    const rawDims =
      pageDimensions[activePageSpec.sourcePageNumber] ??
      (loadState.status === 'ready' ? loadState.defaultPageSize : FALLBACK_PAGE_SIZE);
    const isQuarter = activePageSpec.rotationDelta === 90 || activePageSpec.rotationDelta === 270;
    const pageW = isQuarter ? rawDims.height : rawDims.width;
    const pageH = isQuarter ? rawDims.width : rawDims.height;

    const aspect =
      stagedSignature.naturalHeight > 0
        ? stagedSignature.naturalWidth / stagedSignature.naturalHeight
        : 2.5;
    let wNorm = 0.24;
    let hNorm = (wNorm * pageW) / Math.max(0.15, aspect) / Math.max(1, pageH);
    if (hNorm > 0.45) {
      hNorm = 0.45;
      wNorm = Math.min(0.8, (hNorm * pageH * Math.max(0.15, aspect)) / Math.max(1, pageW));
    }

    const ann: SignatureAnnotation = {
      id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      pageId: activePageSpec.id,
      type: 'signature',
      x: Math.max(0, (1 - wNorm) / 2),
      y: Math.max(0, (1 - hNorm) / 2),
      width: wNorm,
      height: hNorm,
      label: stagedSignature.label,
      mimeType: 'image/png',
      data: stagedSignature.data,
      previewUrl: stagedSignature.previewUrl,
      color: '#111315',
    };
    handleAddAnnotation(ann);
    setSelectedAnnotationId(ann.id);
  }, [activePageSpec, handleAddAnnotation, loadState, pageDimensions, stagedSignature]);

  const referencePageDims = useMemo(() => {
    return loadState.status === 'ready' ? loadState.referencePageSize : FALLBACK_PAGE_SIZE;
  }, [loadState]);

  const scale = useMemo(() => {
    const availableWidth = Math.max(240, viewportSize.width - HORIZONTAL_PADDING);

    if (zoomMode === 'custom') {
      return clampZoom(customScale);
    }

    if (zoomMode === 'fit-page') {
      const availableHeight = Math.max(240, viewportSize.height - VERTICAL_FIT_PADDING);
      const widthRatio = availableWidth / Math.max(1, referencePageDims.width);
      const heightRatio = availableHeight / Math.max(1, referencePageDims.height);
      return clampZoom(Math.min(widthRatio, heightRatio));
    }

    // fit-width
    const targetWidth = Math.min(availableWidth, MAX_FIT_WIDTH);
    return clampZoom(targetWidth / Math.max(1, referencePageDims.width));
  }, [customScale, referencePageDims, viewportSize, zoomMode]);

  const defaultPageDims =
    loadState.status === 'ready' ? loadState.defaultPageSize : FALLBACK_PAGE_SIZE;

  const pageLayout = useMemo(() => {
    const count = organizedPages.length;
    const tops: number[] = new Array(count);
    const heights: number[] = new Array(count);
    let maxWidth = 0;
    let y = VIEWER_TOP_PADDING_PX;

    for (let i = 0; i < count; i += 1) {
      const spec = organizedPages[i];
      const raw = pageDimensions[spec.sourcePageNumber] ?? defaultPageDims;
      const isQuarter = spec.rotationDelta === 90 || spec.rotationDelta === 270;
      const effW = isQuarter ? raw.height : raw.width;
      const effH = isQuarter ? raw.width : raw.height;
      const w = Math.max(1, Math.round(effW * scale));
      const h = Math.max(1, Math.round(effH * scale));
      if (w > maxWidth) maxWidth = w;
      tops[i] = y;
      heights[i] = h;
      y += h + PAGE_GAP_PX;
    }

    const totalHeight =
      count > 0 ? y - PAGE_GAP_PX + VIEWER_BOTTOM_PADDING_PX : VIEWER_TOP_PADDING_PX + VIEWER_BOTTOM_PADDING_PX;
    return { tops, heights, maxWidth, totalHeight };
  }, [defaultPageDims, organizedPages, pageDimensions, scale]);

  const visiblePageRange = useMemo(() => {
    const count = organizedPages.length;
    if (count === 0) return { start: 0, end: -1 };
    const { tops, heights } = pageLayout;
    const minVisible = Math.max(0, scrollTop - RENDER_BUFFER_PX);
    const maxVisible = scrollTop + viewportSize.height + RENDER_BUFFER_PX;

    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tops[mid] + heights[mid] < minVisible) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const start = lo;
    let end = lo;
    while (end < count - 1 && tops[end] <= maxVisible) {
      end += 1;
    }
    return { start, end };
  }, [organizedPages.length, pageLayout, scrollTop, viewportSize.height]);

  const scrollToPage = useCallback(
    (targetDisplayPage: number, offsetWithinPagePx?: number) => {
      if (organizedPages.length <= 0) return;
      const clamped = Math.min(organizedPages.length, Math.max(1, targetDisplayPage));
      setCurrentPage(clamped);

      const container = scrollContainerRef.current;
      const pageTop = pageLayout.tops[clamped - 1];
      if (container && pageTop !== undefined) {
        const targetTop =
          offsetWithinPagePx !== undefined
            ? Math.max(0, pageTop + offsetWithinPagePx - container.clientHeight * 0.35)
            : Math.max(0, pageTop - 24);
        container.scrollTo({ top: targetTop, behavior: 'auto' });
        setScrollTop(targetTop);
      }
    },
    [organizedPages.length, pageLayout.tops],
  );

  const handleOpenPageFromGrid = useCallback(
    (displayPageNumber: number) => {
      setIsOrganizeMode(false);
      window.requestAnimationFrame(() => {
        scrollToPage(displayPageNumber);
      });
    },
    [scrollToPage],
  );

  // Debounced full-document text search with AbortController & per-document text cache.
  useEffect(() => {
    if (loadState.status !== 'ready') return;

    const trimmed = searchQuery.trim();
    if (!trimmed) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsSearching(true);
      void searchPdfDocument(loadState.pdfDoc, trimmed, pageTextCacheRef.current, controller.signal)
        .then((matches) => {
          if (controller.signal.aborted) return;
          const activeSourceSet = new Set(organizedPages.map((p) => p.sourcePageNumber));
          const visibleMatches = matches.filter((m) => activeSourceSet.has(m.pageNumber));
          setSearchMatches(visibleMatches);
          setActiveMatchIndex(0);
          setIsSearching(false);
          if (visibleMatches.length > 0) {
            const first = visibleMatches[0];
            const displayIdx = organizedPages.findIndex(
              (p) => p.sourcePageNumber === first.pageNumber,
            );
            if (displayIdx >= 0) {
              scrollToPage(displayIdx + 1, first.rect.top * scale);
            }
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSearchMatches([]);
            setIsSearching(false);
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadState, searchQuery, scale, organizedPages, scrollToPage]);

  const handleSearchQueryChange = useCallback((value: string) => {
    setSearchQuery(value);
    if (!value.trim()) {
      setSearchMatches([]);
      setActiveMatchIndex(0);
      setIsSearching(false);
    }
  }, []);

  const handleCloseSearch = useCallback(() => {
    setSearchQuery('');
    setSearchMatches([]);
    setActiveMatchIndex(0);
    setIsSearching(false);
  }, []);

  const focusInlineSearch = useCallback(() => {
    setIsPaletteOpen(false);
    setSearchFocusToken((token) => token + 1);
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, []);

  const clearFloatingHideTimer = useCallback(() => {
    if (floatingHideTimerRef.current !== null) {
      window.clearTimeout(floatingHideTimerRef.current);
      floatingHideTimerRef.current = null;
    }
  }, []);

  const isAnyFloatingBarActive = useCallback((): boolean => {
    const stage = canvasStageRef.current;
    if (!stage) return false;
    if (stage.querySelector('[data-floating-bar-surface]:hover')) {
      return true;
    }
    const activeEl = document.activeElement;
    if (
      activeEl instanceof HTMLElement &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
      activeEl.closest('[data-floating-bar-surface]') &&
      stage.contains(activeEl)
    ) {
      return true;
    }
    return false;
  }, []);

  const scheduleFloatingBarsHide = useCallback(() => {
    clearFloatingHideTimer();
    const startTimer = () => {
      floatingHideTimerRef.current = window.setTimeout(() => {
        floatingHideTimerRef.current = null;
        if (isAnyFloatingBarActive()) {
          startTimer();
          return;
        }
        setAreFloatingBarsVisible(false);
      }, FLOATING_BARS_IDLE_HIDE_MS);
    };
    startTimer();
  }, [clearFloatingHideTimer, isAnyFloatingBarActive]);

  const revealFloatingBars = useCallback(() => {
    setAreFloatingBarsVisible(true);
    scheduleFloatingBarsHide();
  }, [scheduleFloatingBarsHide]);

  const handleFloatingBarInteractionStart = useCallback(() => {
    setAreFloatingBarsVisible(true);
    scheduleFloatingBarsHide();
  }, [scheduleFloatingBarsHide]);

  const handleFloatingBarInteractionEnd = useCallback(() => {
    scheduleFloatingBarsHide();
  }, [scheduleFloatingBarsHide]);

  const handleCanvasPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const now = performance.now();
      const prev = lastPointerPosRef.current;
      const next = { x: event.clientX, y: event.clientY, time: now };
      lastPointerPosRef.current = next;
      if (!prev) return;

      if (now - prev.time > POINTER_ACCUM_WINDOW_MS) {
        pointerMoveAccumRef.current = 0;
      }

      const distance = Math.hypot(next.x - prev.x, next.y - prev.y);
      if (distance <= 0) return;

      pointerMoveAccumRef.current += distance;
      if (pointerMoveAccumRef.current >= POINTER_REVEAL_THRESHOLD_PX) {
        pointerMoveAccumRef.current = 0;
        revealFloatingBars();
      }
    },
    [revealFloatingBars],
  );

  // Auto-hide floating toolbars after initial mount / mode switch and clean up timer on unmount.
  useEffect(() => {
    if (loadState.status !== 'ready') return;
    scheduleFloatingBarsHide();
    return () => {
      clearFloatingHideTimer();
    };
  }, [loadState.status, activeFeature, isOrganizeMode, scheduleFloatingBarsHide, clearFloatingHideTimer]);

  const jumpToMatch = useCallback(
    (index: number) => {
      if (searchMatches.length === 0) return;
      const wrapped = ((index % searchMatches.length) + searchMatches.length) % searchMatches.length;
      setActiveMatchIndex(wrapped);
      const match = searchMatches[wrapped];
      const displayIdx = organizedPages.findIndex((p) => p.sourcePageNumber === match.pageNumber);
      if (displayIdx >= 0) {
        if (isOrganizeMode) {
          setIsOrganizeMode(false);
        }
        scrollToPage(displayIdx + 1, match.rect.top * scale);
      }
    },
    [isOrganizeMode, organizedPages, searchMatches, scale, scrollToPage],
  );

  const handleNextMatch = useCallback(() => {
    jumpToMatch(activeMatchIndex + 1);
  }, [activeMatchIndex, jumpToMatch]);

  const handlePrevMatch = useCallback(() => {
    jumpToMatch(activeMatchIndex - 1);
  }, [activeMatchIndex, jumpToMatch]);

  const matchesBySourcePage = useMemo(() => {
    const map = new Map<number, PdfSearchMatch[]>();
    for (const match of searchMatches) {
      const list = map.get(match.pageNumber);
      if (list) {
        list.push(match);
      } else {
        map.set(match.pageNumber, [match]);
      }
    }
    return map;
  }, [searchMatches]);

  const activeMatchId = searchMatches[activeMatchIndex]?.id ?? null;

  const handlePrevPage = useCallback(() => {
    scrollToPage(clampedCurrentPage - 1);
  }, [clampedCurrentPage, scrollToPage]);

  const handleNextPage = useCallback(() => {
    scrollToPage(clampedCurrentPage + 1);
  }, [clampedCurrentPage, scrollToPage]);

  const handleZoomIn = useCallback(() => {
    if (isOrganizeMode) {
      setGridZoom((prev) => clampGridZoom(prev + GRID_ZOOM_STEP));
      return;
    }
    const nextStep = Math.floor(scale / ZOOM_STEP + 0.001) * ZOOM_STEP + ZOOM_STEP;
    setCustomScale(clampZoom(nextStep));
    setZoomMode('custom');
  }, [isOrganizeMode, scale]);

  const handleZoomOut = useCallback(() => {
    if (isOrganizeMode) {
      setGridZoom((prev) => clampGridZoom(prev - GRID_ZOOM_STEP));
      return;
    }
    const prevStep = Math.ceil(scale / ZOOM_STEP - 0.001) * ZOOM_STEP - ZOOM_STEP;
    setCustomScale(clampZoom(prevStep));
    setZoomMode('custom');
  }, [isOrganizeMode, scale]);

  const handleFitWidth = useCallback(() => {
    if (isOrganizeMode) {
      setGridZoom(DEFAULT_GRID_ZOOM);
      return;
    }
    setZoomMode('fit-width');
  }, [isOrganizeMode]);

  const handleFitPage = useCallback(() => {
    setZoomMode('fit-page');
  }, []);

  const canUseDocumentTools = loadState.status === 'ready' && organizedPages.length > 0;

  // Global keyboard shortcuts (only when this tab is active).
  useEffect(() => {
    if (!isActive) return;

    function handleKeyDown(event: KeyboardEvent) {
      const hasModifier = event.ctrlKey || event.metaKey;
      const lowerKey = event.key.toLowerCase();

      if (hasModifier && lowerKey === 'k') {
        event.preventDefault();
        setIsPaletteOpen((open) => !open);
        return;
      }

      if (hasModifier && lowerKey === 'o') {
        event.preventDefault();
        onOpenAnother();
        return;
      }

      if (hasModifier && lowerKey === 'f' && canUseDocumentTools) {
        event.preventDefault();
        focusInlineSearch();
        return;
      }

      if (hasModifier && lowerKey === 's' && canUseDocumentTools && !isSaving) {
        event.preventDefault();
        handleOpenSaveDialog();
        return;
      }

      if (
        isPaletteOpen ||
        isSaveDialogOpen ||
        isUnsavedModalOpen ||
        isSignatureModalOpen ||
        isProtectModalOpen ||
        !canUseDocumentTools
      )
        return;
      if (isEditableElement(event.target)) return;

      if (hasModifier && lowerKey === 'z' && !event.shiftKey) {
        if (canUndo) {
          event.preventDefault();
          handleUndo();
        }
        return;
      }

      if (hasModifier && (lowerKey === 'y' || (lowerKey === 'z' && event.shiftKey))) {
        if (canRedo) {
          event.preventDefault();
          handleRedo();
        }
        return;
      }

      if (hasModifier && (event.key === '=' || event.key === '+')) {
        event.preventDefault();
        handleZoomIn();
        return;
      }

      if (hasModifier && event.key === '-') {
        event.preventDefault();
        handleZoomOut();
        return;
      }

      if (hasModifier && event.key === '0') {
        event.preventDefault();
        handleFitWidth();
        return;
      }

      if (hasModifier || event.altKey) return;

      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedAnnotationId) {
        event.preventDefault();
        handleDeleteAnnotation(selectedAnnotationId);
        return;
      }

      switch (event.key) {
        case 'ArrowLeft':
        case 'PageUp':
          if (!isOrganizeMode) {
            event.preventDefault();
            handlePrevPage();
          }
          break;
        case 'ArrowRight':
        case 'PageDown':
          if (!isOrganizeMode) {
            event.preventDefault();
            handleNextPage();
          }
          break;
        case 'Home':
          if (!isOrganizeMode) {
            event.preventDefault();
            scrollToPage(1);
          }
          break;
        case 'End':
          if (!isOrganizeMode) {
            event.preventDefault();
            scrollToPage(totalPages);
          }
          break;
        case '+':
        case '=':
          event.preventDefault();
          handleZoomIn();
          break;
        case '-':
          event.preventDefault();
          handleZoomOut();
          break;
        case '[':
        case 'b':
          event.preventDefault();
          setIsSidebarOpen((open) => !open);
          break;
        default:
          break;
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isActive,
    canUseDocumentTools,
    canUndo,
    canRedo,
    isOrganizeMode,
    isPaletteOpen,
    isProtectModalOpen,
    isSaveDialogOpen,
    isSaving,
    isSignatureModalOpen,
    isUnsavedModalOpen,
    totalPages,
    onOpenAnother,
    focusInlineSearch,
    handleUndo,
    handleRedo,
    handleOpenSaveDialog,
    handlePrevPage,
    handleNextPage,
    handleZoomIn,
    handleZoomOut,
    handleFitWidth,
    scrollToPage,
    selectedAnnotationId,
    handleDeleteAnnotation,
  ]);

  const commands = useMemo<CommandItem[]>(() => {
    return [
      {
        id: 'open-signature',
        label: 'Tambah tanda tangan (TTD)',
        group: 'Edit',
        keywords: ['ttd', 'tanda tangan', 'signature', 'sign', 'paraf'],
        icon: Signature,
        disabled: !canUseDocumentTools,
        onSelect: () => {
          setActiveFeature('edit');
          setIsOrganizeMode(false);
          setActiveTool('signature');
          setSelectedAnnotationId(null);
          setIsAnnotationPanelOpen(true);
          setIsSignatureModalOpen(true);
        },
      },
      {
        id: 'open-protect-pdf',
        label: 'Kunci PDF dengan kata sandi (AES-256)',
        group: 'Keamanan',
        keywords: ['lock', 'kunci', 'password', 'encrypt', 'enkripsi', 'proteksi', 'sandi'],
        icon: Lock,
        disabled: !canUseDocumentTools || isSaving,
        onSelect: () => {
          setIsProtectModalOpen(true);
        },
      },
      {
        id: 'open-watermark',
        label: watermark ? 'Atur watermark dokumen' : 'Tambah watermark dokumen',
        group: 'Edit',
        keywords: ['watermark', 'cap', 'stempel', 'teks', 'gambar'],
        icon: Stamp,
        disabled: !canUseDocumentTools,
        onSelect: () => {
          setActiveFeature('edit');
          setIsOrganizeMode(false);
          setActiveTool('watermark');
          setSelectedAnnotationId(null);
          setIsAnnotationPanelOpen(true);
        },
      },
      {
        id: 'toggle-organize',
        label: isOrganizeMode ? 'Kembali ke mode baca' : 'Buka grid atur halaman',
        group: 'Halaman',
        keywords: ['organize', 'atur', 'grid', 'reorder', 'urutkan'],
        icon: LayoutGrid,
        disabled: !canUseDocumentTools,
        onSelect: () => setIsOrganizeMode((v) => !v),
      },
      {
        id: 'rotate-current-cw',
        label: `Putar halaman ${clampedCurrentPage} kanan 90°`,
        group: 'Halaman',
        keywords: ['rotate', 'putar', '90', 'kanan'],
        icon: RotateCw,
        disabled: !activePageSpec,
        onSelect: () => {
          if (activePageSpec) handleRotatePage(activePageSpec.id, 90);
        },
      },
      {
        id: 'rotate-current-ccw',
        label: `Putar halaman ${clampedCurrentPage} kiri 90°`,
        group: 'Halaman',
        keywords: ['rotate', 'putar', '270', 'kiri'],
        icon: RotateCcw,
        disabled: !activePageSpec,
        onSelect: () => {
          if (activePageSpec) handleRotatePage(activePageSpec.id, -90);
        },
      },
      {
        id: 'delete-current-page',
        label: `Hapus halaman ${clampedCurrentPage}`,
        group: 'Halaman',
        keywords: ['delete', 'hapus', 'remove'],
        icon: Trash2,
        disabled: !activePageSpec || organizedPages.length <= 1,
        onSelect: () => {
          if (activePageSpec) handleDeletePage(activePageSpec.id);
        },
      },
      {
        id: 'undo-organize',
        label: 'Urungkan perubahan halaman',
        group: 'Riwayat',
        keywords: ['undo', 'urungkan', 'batal'],
        shortcut: ['Ctrl', 'Z'],
        icon: Undo2,
        disabled: !canUndo,
        onSelect: handleUndo,
      },
      {
        id: 'redo-organize',
        label: 'Ulangi perubahan halaman',
        group: 'Riwayat',
        keywords: ['redo', 'ulangi'],
        shortcut: ['Ctrl', 'Y'],
        icon: Redo2,
        disabled: !canRedo,
        onSelect: handleRedo,
      },
      {
        id: 'save-organized',
        label: 'Simpan PDF',
        group: 'Dokumen',
        keywords: ['save', 'simpan', 'export', 'ekspor'],
        shortcut: ['Ctrl', 'S'],
        icon: Download,
        disabled: !canUseDocumentTools || isSaving,
        onSelect: handleOpenSaveDialog,
      },
      {
        id: 'search-text',
        label: 'Cari teks dalam PDF',
        group: 'Pencarian',
        keywords: ['find', 'search', 'kata', 'teks'],
        shortcut: ['Ctrl', 'F'],
        icon: Search,
        disabled: !canUseDocumentTools,
        onSelect: focusInlineSearch,
      },
      {
        id: 'toggle-sidebar',
        label: isSidebarOpen ? 'Tutup sidebar thumbnail' : 'Buka sidebar thumbnail',
        group: 'Tampilan',
        keywords: ['sidebar', 'thumbnail', 'panel', 'halaman'],
        shortcut: ['['],
        icon: PanelLeft,
        disabled: !canUseDocumentTools,
        onSelect: () => setIsSidebarOpen((open) => !open),
      },
      {
        id: 'open-another',
        label: 'Buka file PDF lain',
        group: 'Dokumen',
        keywords: ['open', 'file', 'buka', 'ganti'],
        shortcut: ['Ctrl', 'O'],
        icon: FolderOpen,
        onSelect: handleRequestOpenAnother,
      },
      {
        id: 'zoom-in',
        label: 'Perbesar tampilan',
        group: 'Zoom',
        keywords: ['zoom', 'in', 'besar'],
        shortcut: ['+'],
        icon: Plus,
        disabled: !canUseDocumentTools || scale >= MAX_ZOOM - 0.001,
        onSelect: handleZoomIn,
      },
      {
        id: 'zoom-out',
        label: 'Perkecil tampilan',
        group: 'Zoom',
        keywords: ['zoom', 'out', 'kecil'],
        shortcut: ['-'],
        icon: Minus,
        disabled: !canUseDocumentTools || scale <= MIN_ZOOM + 0.001,
        onSelect: handleZoomOut,
      },
      {
        id: 'fit-width',
        label: 'Sesuaikan lebar halaman',
        group: 'Zoom',
        keywords: ['fit', 'width', 'lebar'],
        shortcut: ['Ctrl', '0'],
        icon: MoveHorizontal,
        disabled: !canUseDocumentTools,
        onSelect: handleFitWidth,
      },
      {
        id: 'fit-page',
        label: 'Sesuaikan satu halaman penuh',
        group: 'Zoom',
        keywords: ['fit', 'page', 'penuh'],
        icon: Maximize2,
        disabled: !canUseDocumentTools,
        onSelect: handleFitPage,
      },
      {
        id: 'next-page',
        label: 'Halaman berikutnya',
        group: 'Navigasi',
        keywords: ['next', 'lanjut', 'halaman'],
        shortcut: ['→'],
        icon: ChevronRight,
        disabled: !canUseDocumentTools || clampedCurrentPage >= totalPages,
        onSelect: handleNextPage,
      },
      {
        id: 'prev-page',
        label: 'Halaman sebelumnya',
        group: 'Navigasi',
        keywords: ['prev', 'kembali', 'halaman'],
        shortcut: ['←'],
        icon: ChevronLeft,
        disabled: !canUseDocumentTools || clampedCurrentPage <= 1,
        onSelect: handlePrevPage,
      },
      {
        id: 'back-home',
        label: 'Kembali ke Beranda',
        group: 'Dokumen',
        keywords: ['home', 'beranda', 'tutup', 'close'],
        icon: ArrowLeft,
        onSelect: handleRequestClose,
      },
    ];
  }, [
    activePageSpec,
    canRedo,
    canUndo,
    canUseDocumentTools,
    clampedCurrentPage,
    focusInlineSearch,
    handleDeletePage,
    handleFitPage,
    handleFitWidth,
    handleNextPage,
    handleOpenSaveDialog,
    handlePrevPage,
    handleRedo,
    handleRequestClose,
    handleRequestOpenAnother,
    handleRotatePage,
    handleUndo,
    handleZoomIn,
    handleZoomOut,
    isOrganizeMode,
    isSaving,
    isSidebarOpen,
    organizedPages.length,
    scale,
    totalPages,
    watermark,
  ]);

  const statusBarCallbackRef = useRef(onStatusBarInfoChange);
  useEffect(() => {
    statusBarCallbackRef.current = onStatusBarInfoChange;
  }, [onStatusBarInfoChange]);

  // Report viewer status (Page X / Y, Zoom %, Reading Mode toggle) to BottomStatusBar
  useEffect(() => {
    const report = statusBarCallbackRef.current;
    if (!report) return;
    if (loadState.status !== 'ready') {
      report(null);
      return;
    }
    report({
      pageSummary: `Halaman ${clampedCurrentPage} / ${totalPages}`,
      zoomPercent: isOrganizeMode ? Math.round(gridZoom * 100) : Math.round(scale * 100),
      readingMode,
      onToggleReadingMode: toggleReadingMode,
    });
  }, [
    clampedCurrentPage,
    gridZoom,
    isOrganizeMode,
    loadState.status,
    readingMode,
    scale,
    toggleReadingMode,
    totalPages,
  ]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-base text-text">
      <h1 className="sr-only">{openedDoc.name}</h1>

      {/* Row 2: Feature Bar (6 labeled features + inline search + primary lime Save) */}
      <WorkspaceFeatureBar
        activeFeature={activeFeature}
        canUseDocumentTools={canUseDocumentTools}
        isDirty={isDirty}
        isSaving={isSaving}
        searchInputRef={searchInputRef}
        searchFocusToken={searchFocusToken}
        searchQuery={searchQuery}
        isSearching={isSearching}
        totalMatches={searchMatches.length}
        activeMatchIndex={activeMatchIndex}
        onSelectFeature={handleSelectFeature}
        onOpenCompress={() => onOpenCompress?.()}
        onOpenConvert={() => onOpenConvert?.()}
        onOpenScan={() => onOpenScan?.()}
        onOpenMergeSplit={() => onOpenMergeSplit?.()}
        onSearchQueryChange={handleSearchQueryChange}
        onPrevMatch={handlePrevMatch}
        onNextMatch={handleNextMatch}
        onClearSearch={handleCloseSearch}
        onSavePdf={handleOpenSaveDialog}
      />

      {(externalError || saveErrorMessage) && (
        <div className="shrink-0 border-b border-error/30 bg-error/10 px-4 py-2 sm:px-6">
          <div
            role="alert"
            className="mx-auto flex w-full max-w-6xl items-center gap-2.5 text-xs text-error"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">{saveErrorMessage ?? externalError}</span>
            <button
              type="button"
              onClick={() => {
                setSaveErrorMessage(null);
                onDismissExternalError?.();
              }}
              aria-label="Tutup pesan kesalahan"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-error hover:bg-error/15"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {saveSuccessMessage && (
        <div className="shrink-0 border-b border-accent/30 bg-accent/10 px-4 py-2 sm:px-6">
          <div
            role="status"
            className="mx-auto flex w-full max-w-6xl items-center gap-2.5 text-xs text-text"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span className="flex-1">{saveSuccessMessage}</span>
            <button
              type="button"
              onClick={() => setSaveSuccessMessage(null)}
              aria-label="Tutup notifikasi simpan"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-surface-elevated hover:text-text"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {deletedPageNotice && (
        <div className="shrink-0 border-b border-border bg-surface-elevated px-4 py-2 sm:px-6">
          <div
            role="status"
            className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 text-xs text-text"
          >
            <span>{deletedPageNotice}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!canUndo}
                onClick={handleUndo}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-border bg-surface px-2.5 font-medium text-accent transition-colors duration-150 hover:bg-base disabled:opacity-45"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Urungkan</span>
              </button>
              <button
                type="button"
                onClick={() => setDeletedPageNotice(null)}
                aria-label="Tutup notifikasi hapus halaman"
                className="flex h-7 w-7 items-center justify-center rounded-md text-text-secondary hover:bg-surface hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main 3-column workspace area: Left Page Panel + Center Canvas + Right Settings Panel */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {canUseDocumentTools && !isOrganizeMode && (
          <>
            <ThumbnailSidebar
              pdfDoc={loadState.pdfDoc}
              pages={organizedPages}
              currentPage={clampedCurrentPage}
              defaultPageSize={loadState.defaultPageSize}
              pageDimensions={pageDimensions}
              isOpen={isSidebarOpen}
              onCloseMobile={handleCloseSidebar}
              onSelectPage={scrollToPage}
              onRotatePage={handleRotatePage}
              onDeletePage={handleDeletePage}
              onMovePage={handleMovePage}
              onReorderPages={handleReorderPages}
            />

            {/* Floating round collapse button (9999px) on right edge of Page panel */}
            <button
              type="button"
              onClick={() => setIsSidebarOpen((open) => !open)}
              aria-expanded={isSidebarOpen}
              aria-controls="pdf-thumbnail-sidebar"
              aria-label={isSidebarOpen ? 'Ciutkan panel halaman' : 'Tampilkan panel halaman'}
              title={isSidebarOpen ? 'Ciutkan panel halaman ([)' : 'Tampilkan panel halaman ([)'}
              className={`absolute top-1/2 z-20 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface-elevated text-text-secondary shadow-floating transition-colors duration-150 hover:text-text active:bg-base ${
                isSidebarOpen ? 'left-3 md:left-[192px]' : 'left-3'
              }`}
            >
              {isSidebarOpen ? (
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </>
        )}

        {/* Center Canvas Container */}
        <div
          ref={canvasStageRef}
          onPointerMove={handleCanvasPointerMove}
          onWheel={revealFloatingBars}
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-base"
        >
          {/* Row 3: Floating active tool pill centered over top of canvas */}
          {canUseDocumentTools && (
            <FloatingToolPill
              activeFeature={activeFeature}
              activeTool={activeTool}
              isOrganizeMode={isOrganizeMode}
              canUndo={canUndo}
              canRedo={canRedo}
              isSaving={isSaving}
              isCollapsed={isToolPillCollapsed}
              isVisible={areFloatingBarsVisible}
              onInteractionStart={handleFloatingBarInteractionStart}
              onInteractionEnd={handleFloatingBarInteractionEnd}
              onToggleCollapse={() => {
                setIsToolPillCollapsed((v) => !v);
                revealFloatingBars();
              }}
              onSelectTool={handleSelectTool}
              onToggleOrganize={() => setIsOrganizeMode((v) => !v)}
              onOpenProtectPdf={() => setIsProtectModalOpen(true)}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onRotateCurrentPage={(delta) => {
                if (activePageSpec) handleRotatePage(activePageSpec.id, delta);
              }}
            />
          )}

          <main
            ref={scrollContainerRef}
            onScroll={() => {
              revealFloatingBars();
              if (scrollRafRef.current !== null) return;
              scrollRafRef.current = requestAnimationFrame(() => {
                scrollRafRef.current = null;
                const container = scrollContainerRef.current;
                if (!container) return;
                const nextTop = container.scrollTop;
                setScrollTop((prev) => (Math.abs(prev - nextTop) < 4 ? prev : nextTop));

                const viewMid = nextTop + container.clientHeight * 0.4;
                const { tops, heights } = pageLayout;
                if (tops.length > 0) {
                  let lo = 0;
                  let hi = tops.length - 1;
                  while (lo < hi) {
                    const mid = (lo + hi) >> 1;
                    if (tops[mid] + heights[mid] < viewMid) {
                      lo = mid + 1;
                    } else {
                      hi = mid;
                    }
                  }
                  const nextPage = lo + 1;
                  setCurrentPage((prev) => (prev === nextPage ? prev : nextPage));
                }
              });
            }}
            aria-label="Tampilan halaman PDF"
            className="relative flex-1 overflow-auto bg-base"
          >
            {loadState.status === 'loading' && (
              <div
                role="status"
                className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 px-6 text-center"
              >
                <Loader2 className="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
                <p className="text-sm text-text-secondary">Menyiapkan halaman dokumen...</p>
              </div>
            )}

            {loadState.status === 'error' && (
              <div className="flex h-full min-h-[320px] items-center justify-center px-6">
                <div
                  role="alert"
                  className="w-full max-w-md space-y-4 rounded-lg border border-error/40 bg-surface p-6 text-center"
                >
                  <AlertCircle className="mx-auto h-6 w-6 text-error" aria-hidden="true" />
                  <div className="space-y-1.5">
                    <h2 className="text-base font-medium text-text">
                      Dokumen tidak dapat ditampilkan
                    </h2>
                    <p className="text-xs leading-relaxed text-text-secondary">
                      {loadState.message}
                    </p>
                  </div>
                  <Button variant="secondary" onClick={onClose}>
                    Tutup tab
                  </Button>
                </div>
              </div>
            )}

            {loadState.status === 'ready' && organizedPages.length === 0 && (
              <div className="flex h-full min-h-[320px] items-center justify-center px-6 text-center">
                <div className="space-y-3">
                  <p className="text-sm text-text-secondary">Dokumen ini tidak memiliki halaman.</p>
                  <Button variant="secondary" onClick={onClose}>
                    Tutup tab
                  </Button>
                </div>
              </div>
            )}

            {loadState.status === 'ready' && organizedPages.length > 0 && isOrganizeMode && (
              <div className="pt-14">
                <OrganizePagesGrid
                  pdfDoc={loadState.pdfDoc}
                  pages={organizedPages}
                  defaultPageSize={loadState.defaultPageSize}
                  pageDimensions={pageDimensions}
                  gridZoom={gridZoom}
                  onGridZoomChange={setGridZoom}
                  onRotatePage={handleRotatePage}
                  onDeletePage={handleDeletePage}
                  onMovePage={handleMovePage}
                  onReorderPages={handleReorderPages}
                  onOpenPageInReader={handleOpenPageFromGrid}
                />
              </div>
            )}

            {loadState.status === 'ready' && organizedPages.length > 0 && !isOrganizeMode && (
              <div
                style={{
                  height: `${pageLayout.totalHeight}px`,
                  minWidth: `${pageLayout.maxWidth + 80}px`,
                  position: 'relative',
                }}
                className={`mx-auto ${isSidebarOpen ? 'pl-6' : 'pl-10'} ${
                  isAnnotationPanelOpen ? 'pr-6' : 'pr-10'
                }`}
              >
                {Array.from(
                  { length: Math.max(0, visiblePageRange.end - visiblePageRange.start + 1) },
                  (_, offset) => {
                    const index = visiblePageRange.start + offset;
                    const spec = organizedPages[index];
                    return (
                      <div
                        key={spec.id}
                        style={{
                          position: 'absolute',
                          top: `${pageLayout.tops[index]}px`,
                          left: 0,
                          right: 0,
                        }}
                      >
                        <PdfPageCanvas
                          pdfDoc={loadState.pdfDoc}
                          pageId={spec.id}
                          displayPageNumber={index + 1}
                          sourcePageNumber={spec.sourcePageNumber}
                          rotationDelta={spec.rotationDelta}
                          scale={scale}
                          dimensions={
                            pageDimensions[spec.sourcePageNumber] ?? loadState.defaultPageSize
                          }
                          isInRenderWindow={true}
                          activeTool={activeFeature === 'edit' ? activeTool : 'select'}
                          toolSettings={toolSettings}
                          stagedImage={stagedImage}
                          stagedSignature={stagedSignature}
                          pageAnnotations={annotationsByPageId.get(spec.id) ?? EMPTY_ANNOTATIONS}
                          selectedAnnotationId={selectedAnnotationId}
                          pageWatermark={
                            watermarkTargetPageSet?.has(index + 1) ? watermark : null
                          }
                          pageMatches={matchesBySourcePage.get(spec.sourcePageNumber)}
                          activeMatchId={activeMatchId}
                          readingMode={readingMode}
                          onDimensionsResolved={handleDimensionsResolved}
                          registerElement={registerElement}
                          onOpenContextMenu={handleOpenPageContextMenu}
                          onSelectAnnotation={setSelectedAnnotationId}
                          onAddAnnotation={handleAddAnnotation}
                          onMoveAnnotation={handleMoveAnnotation}
                          onResizeAnnotation={handleResizeAnnotation}
                          onRequestSignatureModal={handleRequestSignatureModal}
                        />
                      </div>
                    );
                  },
                )}
              </div>
            )}
          </main>

          {/* Bottom-center floating zoom & page navigation pill */}
          {canUseDocumentTools && !isOrganizeMode && (
            <ViewerToolbar
              currentPage={clampedCurrentPage}
              numPages={totalPages}
              scale={scale}
              zoomMode={zoomMode}
              canZoomOut={scale > MIN_ZOOM + 0.001}
              canZoomIn={scale < MAX_ZOOM - 0.001}
              isVisible={areFloatingBarsVisible}
              onInteractionStart={handleFloatingBarInteractionStart}
              onInteractionEnd={handleFloatingBarInteractionEnd}
              onPrevPage={handlePrevPage}
              onNextPage={handleNextPage}
              onJumpToPage={scrollToPage}
              onZoomIn={handleZoomIn}
              onZoomOut={handleZoomOut}
              onFitWidth={handleFitWidth}
              onFitPage={handleFitPage}
            />
          )}
        </div>

        {/* Right contextual Settings Panel + floating center arrow toggle */}
        {canUseDocumentTools && !isOrganizeMode && (
          <>
            <button
              type="button"
              onClick={() => setIsAnnotationPanelOpen((open) => !open)}
              aria-expanded={isAnnotationPanelOpen}
              aria-controls="pdf-settings-panel"
              aria-label={
                isAnnotationPanelOpen ? 'Ciutkan panel pengaturan' : 'Tampilkan panel pengaturan'
              }
              title={
                isAnnotationPanelOpen ? 'Ciutkan panel pengaturan' : 'Tampilkan panel pengaturan'
              }
              className={`absolute top-1/2 z-20 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface-elevated text-text-secondary shadow-floating transition-colors duration-150 hover:text-text active:bg-base ${
                isAnnotationPanelOpen ? 'right-3 md:right-[272px]' : 'right-3'
              }`}
            >
              {isAnnotationPanelOpen ? (
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <AnnotationPanel
            isOpen={isAnnotationPanelOpen}
            activeFeature={activeFeature}
            documentInfo={{
              name: openedDoc.name,
              size: openedDoc.size,
              location: openedDoc.location,
              path: openedDoc.path,
              pageWidthPt: (
                pageDimensions[
                  organizedPages[Math.max(0, clampedCurrentPage - 1)]?.sourcePageNumber ?? 1
                ] ?? (loadState.status === 'ready' ? loadState.defaultPageSize : undefined)
              )?.width,
              pageHeightPt: (
                pageDimensions[
                  organizedPages[Math.max(0, clampedCurrentPage - 1)]?.sourcePageNumber ?? 1
                ] ?? (loadState.status === 'ready' ? loadState.defaultPageSize : undefined)
              )?.height,
              readingMode,
            }}
            currentPage={clampedCurrentPage}
            totalPages={totalPages}
            activeTool={activeTool}
            toolSettings={toolSettings}
            stagedImage={stagedImage}
            stagedSignature={stagedSignature}
            savedSignatures={savedSignatures}
            annotations={annotations}
            currentPageAnnotations={currentPageAnnotations}
            selectedAnnotation={selectedAnnotation}
            watermark={watermark}
            onClose={handleCloseAnnotationPanel}
            onSelectTool={handleSelectTool}
            onUpdateToolSettings={handleUpdateToolSettings}
            onPickImage={() => void handlePickImage()}
            onInsertStagedImageOnCurrentPage={handleInsertStagedImageOnCurrentPage}
            onOpenSignatureModal={() => setIsSignatureModalOpen(true)}
            onSelectSavedSignature={handleSelectSavedSignature}
            onDeleteSavedSignature={handleDeleteSavedSignature}
            onInsertStagedSignatureOnCurrentPage={handleInsertStagedSignatureOnCurrentPage}
            onSelectAnnotation={setSelectedAnnotationId}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onAddTextWatermark={handleAddTextWatermark}
            onPickWatermarkImage={() => void handlePickWatermarkImage()}
            onUpdateWatermark={handleUpdateWatermark}
            onRemoveWatermark={handleRemoveWatermark}
          />
          </>
        )}
      </div>

      {pageContextMenu &&
        !isOrganizeMode &&
        (() => {
          const idx = organizedPages.findIndex((spec) => spec.id === pageContextMenu.pageId);
          if (idx < 0) return null;
          const spec = organizedPages[idx];
          return (
            <PageContextMenu
              pageId={spec.id}
              displayPageNumber={idx + 1}
              rotationDelta={spec.rotationDelta}
              x={pageContextMenu.x}
              y={pageContextMenu.y}
              canMoveUp={idx > 0}
              canMoveDown={idx < organizedPages.length - 1}
              canDelete={organizedPages.length > 1}
              onRotate={handleRotatePage}
              onMove={handleMovePage}
              onDelete={handleDeletePage}
              onClose={handleClosePageContextMenu}
            />
          );
        })()}

      {isPaletteOpen && (
        <CommandPalette
          isOpen={isPaletteOpen}
          commands={commands}
          onClose={() => setIsPaletteOpen(false)}
        />
      )}

      {isSignatureModalOpen && (
        <SignatureModal
          isOpen={isSignatureModalOpen}
          onClose={() => setIsSignatureModalOpen(false)}
          onConfirm={handleConfirmCreatedSignature}
        />
      )}

      {isProtectModalOpen && (
        <ProtectPdfModal
          isOpen={isProtectModalOpen}
          sourceName={openedDoc.name}
          getSourceBytes={async () => {
            const snap = editorHistory.present;
            if (!isDirty) {
              return openedDoc.data;
            }
            const built = await exportAnnotatedPdf(
              { name: openedDoc.name, data: openedDoc.data },
              snap.pages,
              snap.annotations,
              undefined,
              snap.watermark,
            );
            return built.data;
          }}
          onClose={() => setIsProtectModalOpen(false)}
          onSuccess={({ fileName, byteLength }) => {
            setSaveSuccessMessage(
              `Dokumen terkunci berhasil disimpan ke "${fileName}" (${formatFileSize(byteLength)}).`,
            );
          }}
        />
      )}

      {isSaveDialogOpen && (
        <SavePdfDialog
          isOpen={isSaveDialogOpen}
          sourceName={openedDoc.name}
          defaultFileName={buildOrganizedPdfFileName(openedDoc.name)}
          pageCount={organizedPages.length}
          changeSummary={
            loadState.status === 'ready'
              ? buildEditChangeSummary(organizedPages, loadState.numPages, annotations, watermark)
              : undefined
          }
          confirmLabel={pendingNavigation ? 'Simpan & Keluar' : 'Simpan PDF Baru'}
          isSaving={isSaving}
          progress={exportProgress}
          errorMessage={saveErrorMessage}
          onClose={() => {
            setIsSaveDialogOpen(false);
            setPendingNavigation(null);
            setSaveErrorMessage(null);
          }}
          onConfirmSave={(name) => void handleConfirmSavePdf(name)}
        />
      )}

      <UnsavedChangesModal
        isOpen={isUnsavedModalOpen}
        title="Perubahan belum disimpan"
        description={
          pendingNavigation === 'open-another'
            ? 'Dokumen saat ini memiliki perubahan yang belum disimpan. Yakin ingin membuka file lain tanpa menyimpan?'
            : 'Dokumen ini memiliki perubahan yang belum disimpan. Yakin ingin kembali ke beranda tanpa menyimpan?'
        }
        summary={
          loadState.status === 'ready'
            ? buildEditChangeSummary(organizedPages, loadState.numPages, annotations, watermark)
            : undefined
        }
        canSave={organizedPages.length > 0}
        saveLabel="Simpan"
        discardLabel="Keluar"
        isSaving={isSaving}
        onCancel={() => {
          setIsUnsavedModalOpen(false);
          setPendingNavigation(null);
        }}
        onDiscard={handleConfirmDiscardAndLeave}
        onSave={handleSaveFromUnsavedModal}
      />
    </div>
  );
}
