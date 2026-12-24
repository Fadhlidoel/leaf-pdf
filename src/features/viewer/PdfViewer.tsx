import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Loader2,
  Maximize2,
  Minus,
  MoveHorizontal,
  PanelLeft,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { Button, CommandPalette, type CommandItem } from '../../components';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import {
  getPdfPageDimensions,
  openPdfDocument,
  searchPdfDocument,
  type PDFDocumentProxy,
  type PdfDocumentSession,
  type PdfPageDimensions,
  type PdfPageTextCache,
  type PdfSearchMatch,
} from '../../services/pdf';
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
    }
  | { status: 'error'; message: string };

const FALLBACK_PAGE_SIZE: PdfPageDimensions = { width: 595, height: 842 }; // A4 portrait
const MAX_FIT_WIDTH = 1040;
const HORIZONTAL_PADDING = 48;
const VERTICAL_FIT_PADDING = 112;
const RENDER_BUFFER_PX = 600;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
const SEARCH_DEBOUNCE_MS = 180;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(value.toFixed(3))));
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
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
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const renderObserverRef = useRef<IntersectionObserver | null>(null);
  const activeObserverRef = useRef<IntersectionObserver | null>(null);
  const visibilityRatioRef = useRef<Map<number, number>>(new Map());
  const pageTextCacheRef = useRef<PdfPageTextCache>(new Map());

  const [loadState, setLoadState] = useState<ViewerLoadState>({ status: 'loading' });
  const [pageDimensions, setPageDimensions] = useState<Record<number, PdfPageDimensions>>({});
  const [renderWindowPages, setRenderWindowPages] = useState<Set<number>>(() => new Set([1, 2]));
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

  // Text search state
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<PdfSearchMatch[]>([]);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);

  // Command palette state
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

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

        const defaultPageSize =
          openedSession.doc.numPages > 0
            ? await getPdfPageDimensions(openedSession.doc, 1).catch(() => FALLBACK_PAGE_SIZE)
            : FALLBACK_PAGE_SIZE;

        if (isCancelled) {
          void openedSession.destroy();
          return;
        }

        setLoadState({
          status: 'ready',
          pdfDoc: openedSession.doc,
          numPages: openedSession.doc.numPages,
          defaultPageSize,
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
  }, [loadState.status, isSidebarOpen]);

  // Setup IntersectionObservers for lazy render window + active page tracking.
  useEffect(() => {
    if (loadState.status !== 'ready') return;
    const root = scrollContainerRef.current;
    if (!root) return;

    const renderObserver = new IntersectionObserver(
      (entries) => {
        setRenderWindowPages((prev) => {
          let changed = false;
          const next = new Set(prev);

          for (const entry of entries) {
            const pageNum = Number((entry.target as HTMLElement).dataset.pageNumber);
            if (!Number.isFinite(pageNum)) continue;

            if (entry.isIntersecting) {
              if (!next.has(pageNum)) {
                next.add(pageNum);
                changed = true;
              }
            } else if (next.has(pageNum)) {
              next.delete(pageNum);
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
        const ratios = visibilityRatioRef.current;
        for (const entry of entries) {
          const pageNum = Number((entry.target as HTMLElement).dataset.pageNumber);
          if (!Number.isFinite(pageNum)) continue;

          if (entry.isIntersecting) {
            ratios.set(pageNum, entry.intersectionRatio);
          } else {
            ratios.delete(pageNum);
          }
        }

        let bestPage = -1;
        let bestRatio = -1;
        for (const [pageNum, ratio] of ratios.entries()) {
          if (ratio > bestRatio || (ratio === bestRatio && pageNum < bestPage)) {
            bestRatio = ratio;
            bestPage = pageNum;
          }
        }

        if (bestPage > 0) {
          setCurrentPage(bestPage);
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
  }, [loadState.status]);

  const registerElement = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    const existing = pageElementsRef.current.get(pageNumber);

    if (existing && existing !== el) {
      renderObserverRef.current?.unobserve(existing);
      activeObserverRef.current?.unobserve(existing);
      pageElementsRef.current.delete(pageNumber);
    }

    if (el) {
      pageElementsRef.current.set(pageNumber, el);
      renderObserverRef.current?.observe(el);
      activeObserverRef.current?.observe(el);
    }
  }, []);

  const handleDimensionsResolved = useCallback(
    (pageNumber: number, dimensions: PdfPageDimensions) => {
      setPageDimensions((prev) => {
        const existing = prev[pageNumber];
        if (
          existing &&
          Math.abs(existing.width - dimensions.width) < 0.5 &&
          Math.abs(existing.height - dimensions.height) < 0.5
        ) {
          return prev;
        }
        return { ...prev, [pageNumber]: dimensions };
      });
    },
    [],
  );

  const totalPages = loadState.status === 'ready' ? loadState.numPages : openedDoc.numPages;

  const activePageDims = useMemo(() => {
    const fallback =
      loadState.status === 'ready' ? loadState.defaultPageSize : FALLBACK_PAGE_SIZE;
    return pageDimensions[currentPage] ?? fallback;
  }, [currentPage, loadState, pageDimensions]);

  const scale = useMemo(() => {
    const availableWidth = Math.max(240, viewportSize.width - HORIZONTAL_PADDING);

    if (zoomMode === 'custom') {
      return clampZoom(customScale);
    }

    if (zoomMode === 'fit-page') {
      const availableHeight = Math.max(240, viewportSize.height - VERTICAL_FIT_PADDING);
      const widthRatio = availableWidth / Math.max(1, activePageDims.width);
      const heightRatio = availableHeight / Math.max(1, activePageDims.height);
      return clampZoom(Math.min(widthRatio, heightRatio));
    }

    // fit-width
    const targetWidth = Math.min(availableWidth, MAX_FIT_WIDTH);
    return clampZoom(targetWidth / Math.max(1, activePageDims.width));
  }, [activePageDims, customScale, viewportSize, zoomMode]);

  const scrollToPage = useCallback(
    (targetPage: number, offsetWithinPagePx?: number) => {
      if (totalPages <= 0) return;
      const clamped = Math.min(totalPages, Math.max(1, targetPage));
      setCurrentPage(clamped);

      // Eagerly add destination page + immediate neighbors to render window for crisp jump.
      setRenderWindowPages((prev) => {
        const next = new Set(prev);
        next.add(clamped);
        if (clamped > 1) next.add(clamped - 1);
        if (clamped < totalPages) next.add(clamped + 1);
        return next;
      });

      const el = pageElementsRef.current.get(clamped);
      const container = scrollContainerRef.current;
      if (el && container) {
        const targetTop =
          offsetWithinPagePx !== undefined
            ? Math.max(0, el.offsetTop + offsetWithinPagePx - container.clientHeight * 0.35)
            : Math.max(0, el.offsetTop - 24);
        container.scrollTo({ top: targetTop, behavior: 'auto' });
      }
    },
    [totalPages],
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
          setSearchMatches(matches);
          setActiveMatchIndex(0);
          setIsSearching(false);
          if (matches.length > 0) {
            const first = matches[0];
            scrollToPage(first.pageNumber, first.rect.top * scale);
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
  }, [loadState, isSearchOpen, searchQuery, scale, scrollToPage]);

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
      scrollToPage(match.pageNumber, match.rect.top * scale);
    },
    [searchMatches, scale, scrollToPage],
  );

  const handleNextMatch = useCallback(() => {
    jumpToMatch(activeMatchIndex + 1);
  }, [activeMatchIndex, jumpToMatch]);

  const handlePrevMatch = useCallback(() => {
    jumpToMatch(activeMatchIndex - 1);
  }, [activeMatchIndex, jumpToMatch]);

  const matchesByPage = useMemo(() => {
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
    scrollToPage(currentPage - 1);
  }, [currentPage, scrollToPage]);

  const handleNextPage = useCallback(() => {
    scrollToPage(currentPage + 1);
  }, [currentPage, scrollToPage]);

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

  const canUseDocumentTools = loadState.status === 'ready' && loadState.numPages > 0;

  // Global keyboard shortcuts for Command Palette, search, open, navigation, zoom, and sidebar.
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
        onOpenAnother();
        return;
      }

      if (hasModifier && lowerKey === 'f' && canUseDocumentTools) {
        event.preventDefault();
        setIsPaletteOpen(false);
        setIsSearchOpen(true);
        return;
      }

      if (isPaletteOpen || !canUseDocumentTools) return;
      if (isEditableElement(event.target)) return;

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

      switch (event.key) {
        case 'ArrowLeft':
        case 'PageUp':
          event.preventDefault();
          handlePrevPage();
          break;
        case 'ArrowRight':
        case 'PageDown':
          event.preventDefault();
          handleNextPage();
          break;
        case 'Home':
          event.preventDefault();
          scrollToPage(1);
          break;
        case 'End':
          event.preventDefault();
          scrollToPage(totalPages);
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
    isPaletteOpen,
    totalPages,
    onOpenAnother,
    handlePrevPage,
    handleNextPage,
    handleZoomIn,
    handleZoomOut,
    handleFitWidth,
    scrollToPage,
  ]);

  const commands = useMemo<CommandItem[]>(() => {
    return [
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
        onSelect: onOpenAnother,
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
        disabled: !canUseDocumentTools || currentPage >= totalPages,
        onSelect: handleNextPage,
      },
      {
        id: 'prev-page',
        label: 'Halaman sebelumnya',
        group: 'Navigasi',
        keywords: ['prev', 'kembali', 'halaman'],
        shortcut: ['←'],
        icon: ChevronLeft,
        disabled: !canUseDocumentTools || currentPage <= 1,
        onSelect: handlePrevPage,
      },
      {
        id: 'back-home',
        label: 'Kembali ke halaman Home',
        group: 'Dokumen',
        keywords: ['home', 'tutup', 'close'],
        icon: ArrowLeft,
        onSelect: onClose,
      },
    ];
  }, [
    canUseDocumentTools,
    isSidebarOpen,
    onOpenAnother,
    scale,
    handleZoomIn,
    handleZoomOut,
    handleFitWidth,
    handleFitPage,
    currentPage,
    totalPages,
    handleNextPage,
    handlePrevPage,
    onClose,
  ]);

  const pageNumbers = useMemo(() => {
    if (loadState.status !== 'ready') return [];
    return Array.from({ length: loadState.numPages }, (_, index) => index + 1);
  }, [loadState]);

  return (
    <div className="flex h-screen flex-col bg-base text-text">
      <header className="shrink-0 border-b border-border bg-surface">
        <div className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Button
              variant="secondary"
              onClick={onClose}
              disabled={isOpeningAnother}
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
              <h1 className="truncate text-sm font-medium text-text">{openedDoc.name}</h1>
              <p className="font-mono-tabular text-xs text-text-secondary">
                Halaman {currentPage} / {totalPages} &middot; {formatFileSize(openedDoc.size)}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {canUseDocumentTools && (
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
            )}

            <button
              type="button"
              onClick={() => setIsPaletteOpen(true)}
              aria-label="Buka Command Palette"
              title="Command Palette (Ctrl+K)"
              className="hidden min-h-[44px] items-center gap-2 rounded-lg border border-border bg-base px-3 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text md:inline-flex"
            >
              <span>Perintah</span>
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono-tabular text-[11px] text-text-secondary">
                Ctrl K
              </kbd>
            </button>

            <Button
              variant="secondary"
              onClick={onOpenAnother}
              disabled={isOpeningAnother}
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

      {externalError && (
        <div className="shrink-0 border-b border-error/30 bg-error/10 px-4 py-2.5 sm:px-6">
          <div
            role="alert"
            className="mx-auto flex w-full max-w-6xl items-center gap-2.5 text-xs text-error"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">{externalError}</span>
            {onDismissExternalError && (
              <button
                type="button"
                onClick={onDismissExternalError}
                aria-label="Tutup pesan kesalahan"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-error hover:bg-error/15"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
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
        {canUseDocumentTools && (
          <ThumbnailSidebar
            pdfDoc={loadState.pdfDoc}
            numPages={loadState.numPages}
            currentPage={currentPage}
            defaultPageSize={loadState.defaultPageSize}
            pageDimensions={pageDimensions}
            isOpen={isSidebarOpen}
            onCloseMobile={() => setIsSidebarOpen(false)}
            onSelectPage={scrollToPage}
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

          {loadState.status === 'ready' && loadState.numPages === 0 && (
            <div className="flex h-full min-h-[320px] items-center justify-center px-6 text-center">
              <div className="space-y-3">
                <p className="text-sm text-text-secondary">Dokumen ini tidak memiliki halaman.</p>
                <Button variant="secondary" onClick={onClose}>
                  Kembali ke Home
                </Button>
              </div>
            </div>
          )}

          {loadState.status === 'ready' && loadState.numPages > 0 && (
            <div className="flex min-w-max flex-col items-center gap-5 px-4 pt-6 pb-24 sm:px-6 sm:pt-8">
              {pageNumbers.map((pageNumber) => (
                <PdfPageCanvas
                  key={pageNumber}
                  pdfDoc={loadState.pdfDoc}
                  pageNumber={pageNumber}
                  scale={scale}
                  dimensions={pageDimensions[pageNumber] ?? loadState.defaultPageSize}
                  isInRenderWindow={renderWindowPages.has(pageNumber)}
                  pageMatches={matchesByPage.get(pageNumber)}
                  activeMatchId={activeMatchId}
                  onDimensionsResolved={handleDimensionsResolved}
                  registerElement={registerElement}
                />
              ))}
            </div>
          )}
        </main>
      </div>

      {canUseDocumentTools && (
        <ViewerToolbar
          currentPage={currentPage}
          numPages={loadState.numPages}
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
    </div>
  );
}
