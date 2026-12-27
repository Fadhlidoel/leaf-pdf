import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { ArrowDown, ArrowUp, GripVertical, RotateCw, Trash2, X } from 'lucide-react';
import {
  isRenderCancelledError,
  type OrganizedPageSpec,
  type PageRotationDelta,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PdfPageDimensions,
  type RenderTask,
} from '../../services/pdf';

interface ThumbnailSidebarProps {
  pdfDoc: PDFDocumentProxy;
  pages: OrganizedPageSpec[];
  currentPage: number;
  defaultPageSize: PdfPageDimensions;
  pageDimensions: Record<number, PdfPageDimensions>;
  isOpen: boolean;
  onCloseMobile: () => void;
  onSelectPage: (displayPageNumber: number) => void;
  onRotatePage: (pageId: string, delta: 90 | -90 | 180) => void;
  onDeletePage: (pageId: string) => void;
  onMovePage: (pageId: string, direction: -1 | 1) => void;
  onReorderPages: (fromId: string, toId: string) => void;
}

interface ThumbnailItemProps {
  pdfDoc: PDFDocumentProxy;
  pageId: string;
  displayPageNumber: number;
  sourcePageNumber: number;
  rotationDelta: PageRotationDelta;
  dimensions: PdfPageDimensions;
  isActive: boolean;
  isInRenderWindow: boolean;
  canDelete: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  onSelect: (displayPageNumber: number) => void;
  onRotate: (pageId: string, delta: 90 | -90 | 180) => void;
  onDelete: (pageId: string) => void;
  onMove: (pageId: string, direction: -1 | 1) => void;
  onDragStart: (pageId: string) => void;
  onDragOver: (pageId: string) => void;
  onDrop: (pageId: string) => void;
  onDragEnd: () => void;
  registerElement: (pageId: string, el: HTMLDivElement | null) => void;
}

const THUMB_WIDTH = 128;
const THUMB_MAX_DPR = 1.5;
const THUMB_ITEM_CHROME_PX = 52;
const THUMB_GAP_PX = 8;
const THUMB_OVERSCAN = 4;

function releaseCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  if (canvas.width !== 0 || canvas.height !== 0) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

const ThumbnailItem = memo(function ThumbnailItem({
  pdfDoc,
  pageId,
  displayPageNumber,
  sourcePageNumber,
  rotationDelta,
  dimensions,
  isActive,
  isInRenderWindow,
  canDelete,
  canMoveUp,
  canMoveDown,
  isDragging,
  isDragOver,
  onSelect,
  onRotate,
  onDelete,
  onMove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  registerElement,
}: ThumbnailItemProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const [isRendered, setIsRendered] = useState(false);

  const isQuarterTurn = rotationDelta === 90 || rotationDelta === 270;
  const effW = isQuarterTurn ? dimensions.height : dimensions.width;
  const effH = isQuarterTurn ? dimensions.width : dimensions.height;
  const aspectRatio = effW > 0 ? effH / effW : 1.414;
  const thumbHeight = Math.max(48, Math.round(THUMB_WIDTH * aspectRatio));

  useEffect(() => {
    let isDisposed = false;

    function cancelAndRelease() {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancellation race
        }
        renderTaskRef.current = null;
      }

      if (pageProxyRef.current) {
        try {
          pageProxyRef.current.cleanup();
        } catch {
          // Ignore cleanup errors if document destroyed
        }
        pageProxyRef.current = null;
      }

      releaseCanvas(canvasRef.current);
    }

    if (!isInRenderWindow) {
      cancelAndRelease();
      return;
    }

    async function renderThumb() {
      try {
        const page = await pdfDoc.getPage(sourcePageNumber);
        if (isDisposed) {
          page.cleanup();
          return;
        }
        pageProxyRef.current = page;

        const canvas = canvasRef.current;
        if (!canvas || isDisposed) return;

        const targetRotation = (page.rotate + rotationDelta) % 360;
        const baseViewport = page.getViewport({ scale: 1, rotation: targetRotation });
        const thumbScale = THUMB_WIDTH / Math.max(1, baseViewport.width);
        const viewport = page.getViewport({ scale: thumbScale, rotation: targetRotation });
        const dpr = Math.min(window.devicePixelRatio || 1, THUMB_MAX_DPR);

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.round(viewport.width)}px`;
        canvas.style.height = `${Math.round(viewport.height)}px`;

        const renderTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTaskRef.current = renderTask;

        await renderTask.promise;

        if (!isDisposed) {
          renderTaskRef.current = null;
          setIsRendered(true);
        }
      } catch (error) {
        if (isDisposed || isRenderCancelledError(error)) {
          return;
        }
        renderTaskRef.current = null;
      }
    }

    void renderThumb();

    return () => {
      isDisposed = true;
      cancelAndRelease();
    };
  }, [pdfDoc, sourcePageNumber, rotationDelta, isInRenderWindow]);

  const handleContainerRef = useCallback(
    (el: HTMLDivElement | null) => {
      registerElement(pageId, el);
    },
    [pageId, registerElement],
  );

  function handleDragStart(event: DragEvent<HTMLDivElement>) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', pageId);
    onDragStart(pageId);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    onDragOver(pageId);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    onDrop(pageId);
  }

  const showCanvas = isInRenderWindow && isRendered;

  return (
    <div
      ref={handleContainerRef}
      draggable
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onDragEnd={onDragEnd}
      data-thumb-id={pageId}
      className={`group flex w-full flex-col items-center gap-1.5 rounded-lg p-2 transition-colors duration-150 ${
        isActive ? 'bg-surface-elevated' : 'hover:bg-surface-elevated/60'
      } ${isDragging ? 'opacity-45' : ''} ${isDragOver ? 'ring-2 ring-accent' : ''}`}
    >
      <button
        type="button"
        aria-current={isActive ? 'page' : undefined}
        aria-label={`Buka halaman ${displayPageNumber}`}
        onClick={() => onSelect(displayPageNumber)}
        className="flex w-full flex-col items-center rounded-md"
      >
        <div
          style={{ width: `${THUMB_WIDTH}px`, height: `${thumbHeight}px` }}
          className={`relative overflow-hidden rounded-md border transition-colors ${
            isActive
              ? 'border-accent ring-1 ring-accent'
              : 'border-border group-hover:border-text-secondary/50'
          } bg-base`}
        >
          {isInRenderWindow && (
            <canvas
              ref={canvasRef}
              className={`block bg-white transition-opacity duration-150 ${
                showCanvas ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {!showCanvas && (
            <div aria-hidden="true" className="absolute inset-0 flex flex-col gap-1.5 p-2.5">
              <div className="h-1.5 w-1/2 rounded bg-surface-elevated" />
              <div className="h-1 w-full rounded bg-surface-elevated/70" />
              <div className="h-1 w-4/5 rounded bg-surface-elevated/60" />
            </div>
          )}
        </div>
      </button>

      <div className="flex w-full items-center justify-between gap-1 px-0.5">
        <span className="flex items-center gap-1">
          <GripVertical
            aria-hidden="true"
            className="h-3.5 w-3.5 cursor-grab text-text-secondary active:cursor-grabbing"
          />
          <span
            className={`font-mono-tabular text-xs ${
              isActive ? 'font-medium text-accent' : 'text-text-secondary'
            }`}
          >
            {displayPageNumber}
          </span>
          {rotationDelta !== 0 && (
            <span className="font-mono-tabular text-xs text-accent">+{rotationDelta}°</span>
          )}
        </span>

        <span className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={!canMoveUp}
            onClick={() => onMove(pageId, -1)}
            aria-label={`Pindahkan halaman ${displayPageNumber} ke atas`}
            title="Pindah ke atas"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-base hover:text-text active:bg-border/60 disabled:opacity-35"
          >
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canMoveDown}
            onClick={() => onMove(pageId, 1)}
            aria-label={`Pindahkan halaman ${displayPageNumber} ke bawah`}
            title="Pindah ke bawah"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-base hover:text-text active:bg-border/60 disabled:opacity-35"
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onRotate(pageId, 90)}
            aria-label={`Putar halaman ${displayPageNumber} 90 derajat`}
            title="Putar 90°"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-base hover:text-text active:bg-border/60"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canDelete}
            onClick={() => onDelete(pageId)}
            aria-label={`Hapus halaman ${displayPageNumber}`}
            title="Hapus halaman"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-error/15 hover:text-error active:bg-error/25 disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </span>
      </div>
    </div>
  );
});

export const ThumbnailSidebar = memo(function ThumbnailSidebar({
  pdfDoc,
  pages,
  currentPage,
  defaultPageSize,
  pageDimensions,
  isOpen,
  onCloseMobile,
  onSelectPage,
  onRotatePage,
  onDeletePage,
  onMovePage,
  onReorderPages,
}: ThumbnailSidebarProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const layout = useMemo(() => {
    const tops: number[] = new Array(pages.length);
    const heights: number[] = new Array(pages.length);
    let y = 0;
    for (let i = 0; i < pages.length; i += 1) {
      const spec = pages[i];
      const dims = pageDimensions[spec.sourcePageNumber] ?? defaultPageSize;
      const isQuarter = spec.rotationDelta === 90 || spec.rotationDelta === 270;
      const effW = isQuarter ? dims.height : dims.width;
      const effH = isQuarter ? dims.width : dims.height;
      const aspectRatio = effW > 0 ? effH / effW : 1.414;
      const thumbH = Math.max(48, Math.round(THUMB_WIDTH * aspectRatio));
      const itemH = thumbH + THUMB_ITEM_CHROME_PX;
      tops[i] = y;
      heights[i] = itemH;
      y += itemH + THUMB_GAP_PX;
    }
    return { tops, heights, totalHeight: Math.max(0, y - THUMB_GAP_PX) };
  }, [defaultPageSize, pageDimensions, pages]);

  // Measure sidebar scroll container height while open.
  useEffect(() => {
    if (!isOpen) return;
    const root = listRef.current;
    if (!root) return;
    const update = () => {
      const h = root.clientHeight || 640;
      setViewportHeight((prev) => (prev === h ? prev : h));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(root);
    return () => {
      ro.disconnect();
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [isOpen]);

  const handleScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const root = listRef.current;
      if (!root) return;
      const nextTop = root.scrollTop;
      setScrollTop((prev) => (Math.abs(prev - nextTop) < 4 ? prev : nextTop));
    });
  }, []);

  // Keep active thumbnail visible in the sidebar when currentPage changes.
  useEffect(() => {
    if (!isOpen) return;
    const root = listRef.current;
    if (!root) return;
    const idx = currentPage - 1;
    if (idx < 0 || idx >= layout.tops.length) return;
    const itemTop = layout.tops[idx];
    const itemBottom = itemTop + layout.heights[idx];
    const viewTop = root.scrollTop;
    const viewBottom = viewTop + root.clientHeight;
    if (itemTop < viewTop) {
      root.scrollTo({ top: Math.max(0, itemTop - 12), behavior: 'auto' });
    } else if (itemBottom > viewBottom) {
      root.scrollTo({ top: Math.max(0, itemBottom - root.clientHeight + 12), behavior: 'auto' });
    }
  }, [currentPage, isOpen, layout]);

  // Close mobile drawer on Escape.
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && window.innerWidth < 768) {
        onCloseMobile();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onCloseMobile]);

  const noopRegisterElement = useCallback(() => {}, []);

  const handleSelect = useCallback(
    (displayPageNumber: number) => {
      onSelectPage(displayPageNumber);
      if (window.innerWidth < 768) {
        onCloseMobile();
      }
    },
    [onSelectPage, onCloseMobile],
  );

  const handleDragStart = useCallback((pageId: string) => {
    setDraggingId(pageId);
  }, []);

  const handleDragOver = useCallback((pageId: string) => {
    setDragOverId(pageId);
  }, []);

  const handleDrop = useCallback(
    (targetId: string) => {
      if (draggingId && draggingId !== targetId) {
        onReorderPages(draggingId, targetId);
      }
      setDraggingId(null);
      setDragOverId(null);
    },
    [draggingId, onReorderPages],
  );

  const handleDragEnd = useCallback(() => {
    setDraggingId(null);
    setDragOverId(null);
  }, []);

  const visibleRange = useMemo(() => {
    const count = pages.length;
    if (count === 0) return { start: 0, end: -1 };
    const { tops, heights } = layout;

    // Binary search first item whose bottom >= scrollTop
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tops[mid] + heights[mid] < scrollTop) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const start = Math.max(0, lo - THUMB_OVERSCAN);

    const viewBottom = scrollTop + viewportHeight;
    let endIdx = lo;
    while (endIdx < count - 1 && tops[endIdx] <= viewBottom) {
      endIdx += 1;
    }
    const end = Math.min(count - 1, endIdx + THUMB_OVERSCAN);
    return { start, end };
  }, [layout, pages.length, scrollTop, viewportHeight]);

  if (!isOpen) {
    return null;
  }

  const canDelete = pages.length > 1;
  const visibleItems: Array<{ spec: OrganizedPageSpec; index: number }> = [];
  for (let i = visibleRange.start; i <= visibleRange.end; i += 1) {
    visibleItems.push({ spec: pages[i], index: i });
  }

  return (
    <>
      {/* Mobile backdrop */}
      <div
        aria-hidden="true"
        onClick={onCloseMobile}
        className="fixed inset-0 z-30 bg-black/60 md:hidden"
      />

      <aside
        id="pdf-thumbnail-sidebar"
        aria-label="Daftar thumbnail halaman"
        className="fixed inset-y-0 left-0 z-40 flex w-56 shrink-0 flex-col border-r border-border bg-surface md:static md:z-auto md:w-52"
      >
        <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
          <span className="text-xs font-medium text-text-secondary">
            Halaman ({pages.length})
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup panel halaman"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-elevated hover:text-text md:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div
          ref={listRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto px-3 py-3"
        >
          <div style={{ height: `${layout.totalHeight}px`, position: 'relative' }}>
            {visibleItems.map(({ spec, index }) => (
              <div
                key={spec.id}
                style={{
                  position: 'absolute',
                  top: `${layout.tops[index]}px`,
                  left: 0,
                  right: 0,
                }}
              >
                <ThumbnailItem
                  pdfDoc={pdfDoc}
                  pageId={spec.id}
                  displayPageNumber={index + 1}
                  sourcePageNumber={spec.sourcePageNumber}
                  rotationDelta={spec.rotationDelta}
                  dimensions={pageDimensions[spec.sourcePageNumber] ?? defaultPageSize}
                  isActive={index + 1 === currentPage}
                  isInRenderWindow={true}
                  canDelete={canDelete}
                  canMoveUp={index > 0}
                  canMoveDown={index < pages.length - 1}
                  isDragging={draggingId === spec.id}
                  isDragOver={dragOverId === spec.id && draggingId !== spec.id}
                  onSelect={handleSelect}
                  onRotate={onRotatePage}
                  onDelete={onDeletePage}
                  onMove={onMovePage}
                  onDragStart={handleDragStart}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                  onDragEnd={handleDragEnd}
                  registerElement={noopRegisterElement}
                />
              </div>
            ))}
          </div>
        </div>
      </aside>
    </>
  );
});
