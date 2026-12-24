import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Maximize2,
  Minus,
  MoveHorizontal,
  PanelLeft,
  PenTool,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  Button,
  CommandPalette,
  SavePdfDialog,
  UnsavedChangesModal,
  type CommandItem,
} from '../../components';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import { fileService } from '../../services/file';
import {
  buildOrganizedPdfFileName,
  createInitialPageOrder,
  exportAnnotatedPdf,
  getPdfDocumentPageMetrics,
  hasPageOrganizationChanges,
  normalizeRotation,
  openPdfDocument,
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
} from '../../services/pdf';
import { AnnotationPanel } from './AnnotationPanel.tsx';
import { OrganizePagesGrid } from './OrganizePagesGrid.tsx';
import type {
  AnnotationTool,
  AnnotationToolSettings,
  StagedImageAsset,
} from './PageAnnotationOverlay.tsx';
import { PdfPageCanvas } from './PdfPageCanvas.tsx';
import { PdfSearchBar } from './PdfSearchBar.tsx';
import { ThumbnailSidebar } from './ThumbnailSidebar.tsx';
import { ViewerToolbar, type ZoomMode } from './ViewerToolbar.tsx';

interface PdfViewerProps {
  document: OpenedPdfDocument;
  onClose: () => void;
  onOpenAnother: () => void;
  isOpeningAnother?: boolean;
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
}

interface EditorHistory {
  past: EditorSnapshot[];
  present: EditorSnapshot;
  future: EditorSnapshot[];
}

const DEFAULT_TOOL_SETTINGS: AnnotationToolSettings = {
  textColor: '#111315',
  textSize: 16,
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

function areEditorSnapshotsEqual(a: EditorSnapshot, b: EditorSnapshot): boolean {
  if (a === b) return true;
  if (a.pages.length !== b.pages.length || a.annotations.length !== b.annotations.length) {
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
  if (annotations.length > 0) {
    parts.push(`${annotations.length} anotasi`);
  }
  return parts.length > 0 ? parts.join(', ') : 'Tidak ada perubahan baru';
}

const FALLBACK_PAGE_SIZE: PdfPageDimensions = { width: 595, height: 842 }; // A4 portrait
const MAX_FIT_WIDTH = 1040;
const HORIZONTAL_PADDING = 48;
const VERTICAL_FIT_PADDING = 112;
const RENDER_BUFFER_PX = 600;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
const SEARCH_DEBOUNCE_MS = 180;
const MAX_HISTORY_ENTRIES = 50;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(value.toFixed(3))));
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
  document: openedDoc,
  onClose,
  onOpenAnother,
  isOpeningAnother = false,
  externalError = null,
  onDismissExternalError,
}: PdfViewerProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const renderObserverRef = useRef<IntersectionObserver | null>(null);
  const activeObserverRef = useRef<IntersectionObserver | null>(null);
  const visibilityRatioRef = useRef<Map<string, number>>(new Map());
  const pageTextCacheRef = useRef<PdfPageTextCache>(new Map());

  const [loadState, setLoadState] = useState<ViewerLoadState>({ status: 'loading' });
  const [pageDimensions, setPageDimensions] = useState<Record<number, PdfPageDimensions>>({});
  const [editorHistory, setEditorHistory] = useState<EditorHistory>({
    past: [],
    present: { pages: [], annotations: [] },
    future: [],
  });
  const [renderWindowIds, setRenderWindowIds] = useState<Set<string>>(() => new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: MAX_FIT_WIDTH,
    height: 760,
  });
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit-width');
  const [customScale, setCustomScale] = useState<number>(1);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024,
  );
  const [isAnnotationPanelOpen, setIsAnnotationPanelOpen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 1280,
  );
  const [isOrganizeMode, setIsOrganizeMode] = useState(false);

  // Annotation tool state
  const [activeTool, setActiveTool] = useState<AnnotationTool>('select');
  const [toolSettings, setToolSettings] = useState<AnnotationToolSettings>(DEFAULT_TOOL_SETTINGS);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [stagedImage, setStagedImage] = useState<StagedImageAsset | null>(null);
  const createdObjectUrlsRef = useRef<string[]>([]);

  // Direct drag-and-drop state on main reading canvas
  const [draggingPageId, setDraggingPageId] = useState<string | null>(null);
  const [dragOverPageId, setDragOverPageId] = useState<string | null>(null);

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
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<PdfSearchMatch[]>([]);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);

  // Command palette state
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

  const organizedPages = editorHistory.present.pages;
  const annotations = editorHistory.present.annotations;
  const canUndo = editorHistory.past.length > 0;
  const canRedo = editorHistory.future.length > 0;
  const hasEditsFromOriginal =
    loadState.status === 'ready' &&
    (hasPageOrganizationChanges(organizedPages, loadState.numPages) || annotations.length > 0);
  const isDirty =
    loadState.status === 'ready' &&
    lastSavedSnapshot !== null &&
    !areEditorSnapshotsEqual(editorHistory.present, lastSavedSnapshot);
  const hasChanges = isDirty || hasEditsFromOriginal;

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
            ? await getPdfDocumentPageMetrics(openedSession.doc).catch(() => ({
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
        const initialSnapshot: EditorSnapshot = { pages: initialPages, annotations: [] };
        setPageDimensions(metrics.pageDimensions);
        setEditorHistory({
          past: [],
          present: initialSnapshot,
          future: [],
        });
        setLastSavedSnapshot(initialSnapshot);
        setRenderWindowIds(new Set(initialPages.slice(0, 3).map((p) => p.id)));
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
            message: `Gagal memuat "${openedDoc.name}" di viewer. Pastikan file PDF tidak rusak.`,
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
      setViewportSize({
        width: container.clientWidth,
        height: container.clientHeight,
      });
    };

    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
    };
  }, [loadState.status, isSidebarOpen, isAnnotationPanelOpen, isOrganizeMode]);

  // Setup IntersectionObservers for lazy render window + active page tracking in reading mode.
  useEffect(() => {
    if (loadState.status !== 'ready' || isOrganizeMode) return;
    const root = scrollContainerRef.current;
    if (!root) return;

    const ratios = visibilityRatioRef.current;
    ratios.clear();

    const renderObserver = new IntersectionObserver(
      (entries) => {
        setRenderWindowIds((prev) => {
          let changed = false;
          const next = new Set(prev);

          for (const entry of entries) {
            const pageId = (entry.target as HTMLElement).dataset.pageId;
            if (!pageId) continue;

            if (entry.isIntersecting) {
              if (!next.has(pageId)) {
                next.add(pageId);
                changed = true;
              }
            } else if (next.has(pageId)) {
              next.delete(pageId);
              changed = true;
            }
          }

          return changed ? next : prev;
        });
      },
      {
        root,
        rootMargin: `${RENDER_BUFFER_PX}px 0px ${RENDER_BUFFER_PX}px 0px`,
        threshold: 0,
      },
    );

    const activeObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageId = (entry.target as HTMLElement).dataset.pageId;
          if (!pageId) continue;

          if (entry.isIntersecting) {
            ratios.set(pageId, entry.intersectionRatio);
          } else {
            ratios.delete(pageId);
          }
        }

        let bestDisplayPage = -1;
        let bestRatio = -1;
        for (const [pageId, ratio] of ratios.entries()) {
          const el = pageElementsRef.current.get(pageId);
          const displayNum = el ? Number(el.dataset.displayPage) : NaN;
          if (!Number.isFinite(displayNum)) continue;

          if (
            ratio > bestRatio ||
            (ratio === bestRatio && (bestDisplayPage === -1 || displayNum < bestDisplayPage))
          ) {
            bestRatio = ratio;
            bestDisplayPage = displayNum;
          }
        }

        if (bestDisplayPage > 0) {
          setCurrentPage(bestDisplayPage);
        }
      },
      {
        root,
        threshold: [0.1, 0.25, 0.5, 0.75],
      },
    );

    renderObserverRef.current = renderObserver;
    activeObserverRef.current = activeObserver;

    for (const el of pageElementsRef.current.values()) {
      renderObserver.observe(el);
      activeObserver.observe(el);
    }

    return () => {
      renderObserver.disconnect();
      activeObserver.disconnect();
      renderObserverRef.current = null;
      activeObserverRef.current = null;
    };
  }, [loadState.status, isOrganizeMode]);

  const registerElement = useCallback((pageId: string, el: HTMLDivElement | null) => {
    const existing = pageElementsRef.current.get(pageId);

    if (existing && existing !== el) {
      renderObserverRef.current?.unobserve(existing);
      activeObserverRef.current?.unobserve(existing);
      visibilityRatioRef.current.delete(pageId);
      pageElementsRef.current.delete(pageId);
    }

    if (el) {
      pageElementsRef.current.set(pageId, el);
      renderObserverRef.current?.observe(el);
      activeObserverRef.current?.observe(el);
    }
  }, []);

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
      commitEditorMutation((snap) => {
        if (snap.pages.length <= 1) return snap;
        return {
          pages: snap.pages.filter((spec) => spec.id !== pageId),
          annotations: snap.annotations.filter((ann) => ann.pageId !== pageId),
        };
      });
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
      if (annotation.type === 'text' || annotation.type === 'image') {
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
          if (ann.id !== id || (ann.type !== 'image' && ann.type !== 'highlight')) {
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

  const handleSelectTool = useCallback((tool: AnnotationTool) => {
    setActiveTool(tool);
    if (tool !== 'select') {
      setSelectedAnnotationId(null);
    }
  }, []);

  const handlePickImage = useCallback(async () => {
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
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

  const handleUndo = useCallback(() => {
    setSaveSuccessMessage(null);
    setSaveErrorMessage(null);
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

  // Main-canvas drag-and-drop handlers
  const handleCanvasDragStart = useCallback((pageId: string) => {
    setDraggingPageId(pageId);
  }, []);

  const handleCanvasDragOver = useCallback((pageId: string) => {
    setDragOverPageId(pageId);
  }, []);

  const handleCanvasDrop = useCallback(
    (targetId: string) => {
      if (draggingPageId && draggingPageId !== targetId) {
        handleReorderPages(draggingPageId, targetId);
      }
      setDraggingPageId(null);
      setDragOverPageId(null);
    },
    [draggingPageId, handleReorderPages],
  );

  const handleCanvasDragEnd = useCallback(() => {
    setDraggingPageId(null);
    setDragOverPageId(null);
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

  const scrollToPage = useCallback(
    (targetDisplayPage: number, offsetWithinPagePx?: number) => {
      if (organizedPages.length <= 0) return;
      const clamped = Math.min(organizedPages.length, Math.max(1, targetDisplayPage));
      setCurrentPage(clamped);

      // Eagerly add destination page + immediate neighbors to render window for crisp jump.
      const targetSpec = organizedPages[clamped - 1];
      if (!targetSpec) return;

      setRenderWindowIds((prev) => {
        const next = new Set(prev);
        next.add(targetSpec.id);
        if (clamped > 1) next.add(organizedPages[clamped - 2].id);
        if (clamped < organizedPages.length) next.add(organizedPages[clamped].id);
        return next;
      });

      const el = pageElementsRef.current.get(targetSpec.id);
      const container = scrollContainerRef.current;
      if (el && container) {
        const targetTop =
          offsetWithinPagePx !== undefined
            ? Math.max(0, el.offsetTop + offsetWithinPagePx - container.clientHeight * 0.35)
            : Math.max(0, el.offsetTop - 24);
        container.scrollTo({ top: targetTop, behavior: 'auto' });
      }
    },
    [organizedPages],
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
    if (loadState.status !== 'ready' || !isSearchOpen) return;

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
  }, [loadState, isSearchOpen, searchQuery, scale, organizedPages, scrollToPage]);

  const handleSearchQueryChange = useCallback((value: string) => {
    setSearchQuery(value);
    if (!value.trim()) {
      setSearchMatches([]);
      setActiveMatchIndex(0);
      setIsSearching(false);
    }
  }, []);

  const handleCloseSearch = useCallback(() => {
    setIsSearchOpen(false);
    setSearchQuery('');
    setSearchMatches([]);
    setActiveMatchIndex(0);
    setIsSearching(false);
  }, []);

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
    const nextStep = Math.floor(scale / ZOOM_STEP + 0.001) * ZOOM_STEP + ZOOM_STEP;
    setCustomScale(clampZoom(nextStep));
    setZoomMode('custom');
  }, [scale]);

  const handleZoomOut = useCallback(() => {
    const prevStep = Math.ceil(scale / ZOOM_STEP - 0.001) * ZOOM_STEP - ZOOM_STEP;
    setCustomScale(clampZoom(prevStep));
    setZoomMode('custom');
  }, [scale]);

  const handleFitWidth = useCallback(() => {
    setZoomMode('fit-width');
  }, []);

  const handleFitPage = useCallback(() => {
    setZoomMode('fit-page');
  }, []);

  const canUseDocumentTools = loadState.status === 'ready' && organizedPages.length > 0;

  // Global keyboard shortcuts for Command Palette, search, undo/redo, save, open, navigation, zoom, sidebar.
  useEffect(() => {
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
        handleRequestOpenAnother();
        return;
      }

      if (hasModifier && lowerKey === 'f' && canUseDocumentTools) {
        event.preventDefault();
        setIsPaletteOpen(false);
        setIsSearchOpen(true);
        return;
      }

      if (hasModifier && lowerKey === 's' && hasChanges) {
        event.preventDefault();
        handleOpenSaveDialog();
        return;
      }

      if (isPaletteOpen || isSaveDialogOpen || isUnsavedModalOpen || !canUseDocumentTools) return;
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
    canUseDocumentTools,
    canUndo,
    canRedo,
    hasChanges,
    isOrganizeMode,
    isPaletteOpen,
    isSaveDialogOpen,
    isUnsavedModalOpen,
    totalPages,
    handleRequestOpenAnother,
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
        label: 'Urungkan perubahan halaman (Undo)',
        group: 'Riwayat',
        keywords: ['undo', 'urungkan', 'batal'],
        shortcut: ['Ctrl', 'Z'],
        icon: Undo2,
        disabled: !canUndo,
        onSelect: handleUndo,
      },
      {
        id: 'redo-organize',
        label: 'Ulangi perubahan halaman (Redo)',
        group: 'Riwayat',
        keywords: ['redo', 'ulangi'],
        shortcut: ['Ctrl', 'Y'],
        icon: Redo2,
        disabled: !canRedo,
        onSelect: handleRedo,
      },
      {
        id: 'save-organized',
        label: 'Simpan PDF hasil perubahan',
        group: 'Dokumen',
        keywords: ['save', 'simpan', 'export', 'ekspor'],
        shortcut: ['Ctrl', 'S'],
        icon: Download,
        disabled: !hasChanges || isSaving,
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
        onSelect: () => setIsSearchOpen(true),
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
        label: 'Kembali ke halaman Home',
        group: 'Dokumen',
        keywords: ['home', 'tutup', 'close'],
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
    hasChanges,
    isOrganizeMode,
    isSaving,
    isSidebarOpen,
    organizedPages.length,
    scale,
    totalPages,
  ]);

  const iconHeaderBtn =
    'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40';

  return (
    <div className="flex h-screen flex-col bg-base text-text">
      <header className="shrink-0 border-b border-border bg-surface">
        <div className="flex w-full flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="secondary"
              onClick={handleRequestClose}
              disabled={isOpeningAnother || isSaving}
              className="shrink-0 px-3"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Kembali</span>
            </Button>

            {canUseDocumentTools && (
              <button
                type="button"
                onClick={() => setIsSidebarOpen((open) => !open)}
                aria-expanded={isSidebarOpen}
                aria-controls="pdf-thumbnail-sidebar"
                aria-label={isSidebarOpen ? 'Tutup sidebar thumbnail' : 'Buka sidebar thumbnail'}
                title="Thumbnail halaman ([)"
                className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border transition-colors ${
                  isSidebarOpen
                    ? 'border-accent/50 bg-surface-elevated text-accent'
                    : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                }`}
              >
                <PanelLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <div className="min-w-0 pl-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-medium text-text">{openedDoc.name}</h1>
                {isDirty ? (
                  <span
                    role="status"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded bg-accent/15 px-1.5 py-0.5 text-[11px] font-medium text-accent"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
                    Belum disimpan
                  </span>
                ) : hasEditsFromOriginal ? (
                  <span className="shrink-0 rounded border border-border bg-base px-1.5 py-0.5 text-[11px] text-text-secondary">
                    Tersimpan
                  </span>
                ) : null}
              </div>
              <p className="font-mono-tabular text-xs text-text-secondary">
                Halaman {clampedCurrentPage} / {totalPages} &middot; {formatFileSize(openedDoc.size)}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {canUseDocumentTools && (
              <>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo || isSaving}
                  aria-label="Urungkan perubahan halaman"
                  title="Undo (Ctrl+Z)"
                  className={iconHeaderBtn}
                >
                  <Undo2 className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo || isSaving}
                  aria-label="Ulangi perubahan halaman"
                  title="Redo (Ctrl+Y)"
                  className={iconHeaderBtn}
                >
                  <Redo2 className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsOrganizeMode((v) => !v)}
                  aria-pressed={isOrganizeMode}
                  aria-label={isOrganizeMode ? 'Kembali ke mode baca' : 'Buka grid atur halaman'}
                  title="Mode grid atur halaman"
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    isOrganizeMode
                      ? 'border-accent/50 bg-surface-elevated text-accent'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden lg:inline">Atur Halaman</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsOrganizeMode(false);
                    setIsAnnotationPanelOpen((open) => !open);
                  }}
                  aria-expanded={isAnnotationPanelOpen && !isOrganizeMode}
                  aria-controls="pdf-annotation-panel"
                  aria-label={isAnnotationPanelOpen ? 'Tutup panel anotasi' : 'Buka panel anotasi'}
                  title="Panel teks, gambar & anotasi"
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    isAnnotationPanelOpen && !isOrganizeMode
                      ? 'border-accent/50 bg-surface-elevated text-accent'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  <PenTool className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden lg:inline">Anotasi</span>
                </button>

                {hasChanges && (
                  <Button
                    variant="primary"
                    onClick={handleOpenSaveDialog}
                    disabled={isSaving}
                    className="shrink-0 px-3"
                  >
                    {isSaving ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">
                      {isSaving ? 'Menyimpan...' : 'Simpan PDF'}
                    </span>
                  </Button>
                )}

                <button
                  type="button"
                  onClick={() => setIsSearchOpen((open) => !open)}
                  aria-expanded={isSearchOpen}
                  aria-label="Cari teks dalam PDF"
                  title="Cari teks (Ctrl+F)"
                  className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border transition-colors ${
                    isSearchOpen
                      ? 'border-accent/50 bg-surface-elevated text-accent'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setIsPaletteOpen(true)}
              aria-label="Buka Command Palette"
              title="Command Palette (Ctrl+K)"
              className="hidden min-h-[44px] items-center gap-2 rounded-lg border border-border bg-base px-3 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text xl:inline-flex"
            >
              <span>Perintah</span>
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono-tabular text-[11px] text-text-secondary">
                Ctrl K
              </kbd>
            </button>

            <Button
              variant="secondary"
              onClick={handleRequestOpenAnother}
              disabled={isOpeningAnother || isSaving}
              className="shrink-0"
            >
              {isOpeningAnother ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {isOpeningAnother ? 'Membuka...' : 'Buka PDF lain'}
              </span>
            </Button>
          </div>
        </div>
      </header>

      {(externalError || saveErrorMessage) && (
        <div className="shrink-0 border-b border-error/30 bg-error/10 px-4 py-2.5 sm:px-6">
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
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-error hover:bg-error/15"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {saveSuccessMessage && (
        <div className="shrink-0 border-b border-accent/30 bg-accent/10 px-4 py-2.5 sm:px-6">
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
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-elevated hover:text-text"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {canUseDocumentTools && (
        <PdfSearchBar
          isOpen={isSearchOpen}
          query={searchQuery}
          isSearching={isSearching}
          totalMatches={searchMatches.length}
          activeMatchIndex={activeMatchIndex}
          onQueryChange={handleSearchQueryChange}
          onPrevMatch={handlePrevMatch}
          onNextMatch={handleNextMatch}
          onClose={handleCloseSearch}
        />
      )}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {canUseDocumentTools && !isOrganizeMode && (
          <ThumbnailSidebar
            pdfDoc={loadState.pdfDoc}
            pages={organizedPages}
            currentPage={clampedCurrentPage}
            defaultPageSize={loadState.defaultPageSize}
            pageDimensions={pageDimensions}
            isOpen={isSidebarOpen}
            onCloseMobile={() => setIsSidebarOpen(false)}
            onSelectPage={scrollToPage}
            onRotatePage={handleRotatePage}
            onDeletePage={handleDeletePage}
            onReorderPages={handleReorderPages}
          />
        )}

        <main
          ref={scrollContainerRef}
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
                className="w-full max-w-md space-y-4 rounded-2xl border border-error/40 bg-surface p-6 text-center"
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
                  Kembali ke Home
                </Button>
              </div>
            </div>
          )}

          {loadState.status === 'ready' && organizedPages.length === 0 && (
            <div className="flex h-full min-h-[320px] items-center justify-center px-6 text-center">
              <div className="space-y-3">
                <p className="text-sm text-text-secondary">Dokumen ini tidak memiliki halaman.</p>
                <Button variant="secondary" onClick={onClose}>
                  Kembali ke Home
                </Button>
              </div>
            </div>
          )}

          {loadState.status === 'ready' && organizedPages.length > 0 && isOrganizeMode && (
            <OrganizePagesGrid
              pdfDoc={loadState.pdfDoc}
              pages={organizedPages}
              defaultPageSize={loadState.defaultPageSize}
              pageDimensions={pageDimensions}
              onRotatePage={handleRotatePage}
              onDeletePage={handleDeletePage}
              onMovePage={handleMovePage}
              onReorderPages={handleReorderPages}
              onOpenPageInReader={handleOpenPageFromGrid}
            />
          )}

          {loadState.status === 'ready' && organizedPages.length > 0 && !isOrganizeMode && (
            <div className="flex min-w-max flex-col items-center gap-6 px-4 pt-6 pb-24 sm:px-6 sm:pt-8">
              {organizedPages.map((spec, index) => (
                <PdfPageCanvas
                  key={spec.id}
                  pdfDoc={loadState.pdfDoc}
                  pageId={spec.id}
                  displayPageNumber={index + 1}
                  sourcePageNumber={spec.sourcePageNumber}
                  rotationDelta={spec.rotationDelta}
                  scale={scale}
                  dimensions={pageDimensions[spec.sourcePageNumber] ?? loadState.defaultPageSize}
                  isInRenderWindow={renderWindowIds.has(spec.id)}
                  canDelete={organizedPages.length > 1}
                  canMoveUp={index > 0}
                  canMoveDown={index < organizedPages.length - 1}
                  isDragging={draggingPageId === spec.id}
                  isDragOver={dragOverPageId === spec.id && draggingPageId !== spec.id}
                  activeTool={activeTool}
                  toolSettings={toolSettings}
                  stagedImage={stagedImage}
                  pageAnnotations={annotationsByPageId.get(spec.id) ?? []}
                  selectedAnnotationId={selectedAnnotationId}
                  pageMatches={matchesBySourcePage.get(spec.sourcePageNumber)}
                  activeMatchId={activeMatchId}
                  onDimensionsResolved={handleDimensionsResolved}
                  registerElement={registerElement}
                  onRotate={handleRotatePage}
                  onDelete={handleDeletePage}
                  onMove={handleMovePage}
                  onDragStart={handleCanvasDragStart}
                  onDragOver={handleCanvasDragOver}
                  onDrop={handleCanvasDrop}
                  onDragEnd={handleCanvasDragEnd}
                  onSelectAnnotation={setSelectedAnnotationId}
                  onAddAnnotation={handleAddAnnotation}
                  onMoveAnnotation={handleMoveAnnotation}
                  onResizeAnnotation={handleResizeAnnotation}
                />
              ))}
            </div>
          )}
        </main>

        {canUseDocumentTools && !isOrganizeMode && (
          <AnnotationPanel
            isOpen={isAnnotationPanelOpen}
            currentPage={clampedCurrentPage}
            activeTool={activeTool}
            toolSettings={toolSettings}
            stagedImage={stagedImage}
            annotations={annotations}
            currentPageAnnotations={currentPageAnnotations}
            selectedAnnotation={selectedAnnotation}
            hasChanges={hasChanges}
            isSaving={isSaving}
            onClose={() => setIsAnnotationPanelOpen(false)}
            onSelectTool={handleSelectTool}
            onUpdateToolSettings={handleUpdateToolSettings}
            onPickImage={() => void handlePickImage()}
            onInsertStagedImageOnCurrentPage={handleInsertStagedImageOnCurrentPage}
            onSelectAnnotation={setSelectedAnnotationId}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onSavePdf={handleOpenSaveDialog}
          />
        )}
      </div>

      {canUseDocumentTools && !isOrganizeMode && (
        <ViewerToolbar
          currentPage={clampedCurrentPage}
          numPages={totalPages}
          scale={scale}
          zoomMode={zoomMode}
          canZoomOut={scale > MIN_ZOOM + 0.001}
          canZoomIn={scale < MAX_ZOOM - 0.001}
          fileSize={openedDoc.size}
          onPrevPage={handlePrevPage}
          onNextPage={handleNextPage}
          onJumpToPage={scrollToPage}
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          onFitWidth={handleFitWidth}
          onFitPage={handleFitPage}
        />
      )}

      {isPaletteOpen && (
        <CommandPalette
          isOpen={isPaletteOpen}
          commands={commands}
          onClose={() => setIsPaletteOpen(false)}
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
              ? buildEditChangeSummary(organizedPages, loadState.numPages, annotations)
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
            ? buildEditChangeSummary(organizedPages, loadState.numPages, annotations)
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
