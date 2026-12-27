import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  GripVertical,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2,
  ZoomIn,
} from 'lucide-react';
import {
  isRenderCancelledError,
  type OrganizedPageSpec,
  type PageRotationDelta,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PdfPageDimensions,
  type RenderTask,
} from '../../services/pdf';
import { PageZoomModal } from '../mergeSplit/PageZoomModal.tsx';

const MIN_GRID_ZOOM = 0.75;
const MAX_GRID_ZOOM = 2.0;
const GRID_ZOOM_STEP = 0.15;
const DEFAULT_GRID_ZOOM = 1.0;

const BASE_CARD_MIN_WIDTH = 240;
const MAX_DPR = 1.5;
const DRAG_THRESHOLD_PX = 6;
const AUTO_SCROLL_EDGE_PX = 64;
const AUTO_SCROLL_MAX_SPEED = 14;

function clampGridZoom(value: number): number {
  return Math.min(MAX_GRID_ZOOM, Math.max(MIN_GRID_ZOOM, Number(value.toFixed(2))));
}

interface OrganizePagesGridProps {
  pdfDoc: PDFDocumentProxy;
  pages: OrganizedPageSpec[];
  defaultPageSize: PdfPageDimensions;
  pageDimensions: Record<number, PdfPageDimensions>;
  gridZoom: number;
  onGridZoomChange: (zoom: number) => void;
  onRotatePage: (pageId: string, delta: 90 | -90 | 180) => void;
  onDeletePage: (pageId: string) => void;
  onMovePage: (pageId: string, direction: -1 | 1) => void;
  onReorderPages: (fromId: string, toId: string) => void;
  onOpenPageInReader: (displayPageNumber: number) => void;
}

interface OrganizeGridCardProps {
  pdfDoc: PDFDocumentProxy;
  pageId: string;
  displayPageNumber: number;
  sourcePageNumber: number;
  rotationDelta: PageRotationDelta;
  dimensions: PdfPageDimensions;
  renderTargetWidth: number;
  isInRenderWindow: boolean;
  canDelete: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  onRotate: (pageId: string, delta: 90 | -90 | 180) => void;
  onDelete: (pageId: string) => void;
  onMove: (pageId: string, direction: -1 | 1) => void;
  onOpenPage: (displayPageNumber: number) => void;
  onZoomPreview: (pageId: string) => void;
  onCardPointerDown: (event: ReactPointerEvent<HTMLDivElement>, pageId: string, displayPageNumber: number) => void;
  shouldSuppressClick: () => boolean;
  registerElement: (pageId: string, el: HTMLDivElement | null) => void;
}

function releaseCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  if (canvas.width !== 0 || canvas.height !== 0) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function computePageAspectRatio(
  dims: PdfPageDimensions,
  rotationDelta: PageRotationDelta,
): number {
  const isQuarterTurn = rotationDelta === 90 || rotationDelta === 270;
  const effW = Math.max(1, isQuarterTurn ? dims.height : dims.width);
  const effH = Math.max(1, isQuarterTurn ? dims.width : dims.height);
  return effW / effH;
}

function clampAspectRatio(aspect: number): number {
  return Math.min(2.1, Math.max(0.55, aspect));
}

const OrganizeGridCard = memo(function OrganizeGridCard({
  pdfDoc,
  pageId,
  displayPageNumber,
  sourcePageNumber,
  rotationDelta,
  dimensions,
  renderTargetWidth,
  isInRenderWindow,
  canDelete,
  canMoveLeft,
  canMoveRight,
  isDragging,
  isDragOver,
  onRotate,
  onDelete,
  onMove,
  onOpenPage,
  onZoomPreview,
  onCardPointerDown,
  shouldSuppressClick,
  registerElement,
}: OrganizeGridCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const [isRendered, setIsRendered] = useState(false);
  const [resolvedAspect, setResolvedAspect] = useState<number | null>(null);

  const pageAspect = clampAspectRatio(
    resolvedAspect ?? computePageAspectRatio(dimensions, rotationDelta),
  );

  const handleRef = useCallback(
    (el: HTMLDivElement | null) => {
      registerElement(pageId, el);
    },
    [pageId, registerElement],
  );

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
          // Ignore cleanup errors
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
        const actualAspect = baseViewport.width / Math.max(1, baseViewport.height);
        if (!isDisposed) {
          setResolvedAspect((prev) =>
            prev !== null && Math.abs(prev - actualAspect) < 0.01 ? prev : actualAspect,
          );
        }

        const maxBoxW = renderTargetWidth;
        const maxBoxH = Math.round(renderTargetWidth * 1.6);
        const thumbScale = Math.min(
          maxBoxW / Math.max(1, baseViewport.width),
          maxBoxH / Math.max(1, baseViewport.height),
        );
        const viewport = page.getViewport({ scale: thumbScale, rotation: targetRotation });
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));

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
  }, [pdfDoc, sourcePageNumber, rotationDelta, renderTargetWidth, isInRenderWindow]);

  const showCanvas = isInRenderWindow && isRendered;
  const actionBtnClass =
    'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text active:bg-base disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-text-secondary';

  return (
    <div
      ref={handleRef}
      data-organize-id={pageId}
      onPointerDown={(event) => onCardPointerDown(event, pageId, displayPageNumber)}
      className={`group flex min-w-0 select-none flex-col overflow-hidden rounded-lg border bg-surface transition-colors duration-150 ${
        isDragging
          ? 'border-border-strong opacity-35'
          : isDragOver
            ? 'border-accent bg-accent/[0.06] ring-1 ring-accent'
            : 'border-border hover:border-border-strong'
      }`}
    >
      {/* Slim Top Header: drag handle + page number + rotation indicator */}
      <div className="flex h-8 shrink-0 cursor-grab items-center justify-between gap-1.5 border-b border-border/70 px-2.5 active:cursor-grabbing">
        <span className="flex min-w-0 items-center gap-1.5">
          <GripVertical
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 text-text-muted transition-colors group-hover:text-text-secondary"
          />
          <span className="truncate font-mono-tabular text-xs font-medium text-text">
            Hal. {displayPageNumber}
          </span>
        </span>
        {rotationDelta !== 0 && (
          <span className="shrink-0 rounded bg-surface-elevated px-1.5 py-0.5 font-mono-tabular text-[11px] text-accent">
            +{rotationDelta}°
          </span>
        )}
      </div>

      {/* Dominant Page Preview Area (adapts to portrait or landscape page orientation) */}
      <div className="relative flex w-full cursor-grab items-center justify-center bg-base/60 p-2 active:cursor-grabbing">
        <button
          type="button"
          onClick={() => {
            if (shouldSuppressClick()) return;
            onOpenPage(displayPageNumber);
          }}
          aria-label={`Buka halaman ${displayPageNumber} di mode baca`}
          title="Klik untuk membuka halaman ini, atau seret untuk memindahkan urutan"
          style={{ aspectRatio: `${pageAspect}` }}
          className="relative flex w-full items-center justify-center overflow-hidden rounded-[4px] border border-border/80 bg-white shadow-[0_4px_14px_rgba(0,0,0,0.45)] focus-visible:outline-2 focus-visible:outline-accent"
        >
          {isInRenderWindow && (
            <canvas
              ref={canvasRef}
              className={`h-full w-full object-contain transition-opacity duration-150 ${
                showCanvas ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {!showCanvas && (
            <div
              aria-hidden="true"
              className="absolute inset-0 flex flex-col gap-2 bg-surface-elevated p-3"
            >
              <div className="h-2 w-1/2 rounded bg-border" />
              <div className="h-1.5 w-full rounded bg-border/70" />
              <div className="h-1.5 w-4/5 rounded bg-border/60" />
            </div>
          )}
        </button>
      </div>

      {/* Compact Single-Row Action Bar (never overflows or clips) */}
      <div
        data-no-drag="true"
        className="flex shrink-0 items-center justify-between gap-0.5 border-t border-border/70 bg-surface px-1.5 py-1"
      >
        <div className="flex min-w-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => onRotate(pageId, -90)}
            aria-label={`Putar halaman ${displayPageNumber} ke kiri 90 derajat`}
            title="Putar kiri 90°"
            className={actionBtnClass}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onRotate(pageId, 90)}
            aria-label={`Putar halaman ${displayPageNumber} ke kanan 90 derajat`}
            title="Putar kanan 90°"
            className={actionBtnClass}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onZoomPreview(pageId)}
            aria-label={`Perbesar pratinjau halaman ${displayPageNumber}`}
            title="Perbesar pratinjau halaman"
            className={actionBtnClass}
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-w-0 items-center gap-0.5">
          <button
            type="button"
            disabled={!canMoveLeft}
            onClick={() => onMove(pageId, -1)}
            aria-label={`Geser halaman ${displayPageNumber} ke kiri`}
            title="Geser sebelumnya"
            className={actionBtnClass}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canMoveRight}
            onClick={() => onMove(pageId, 1)}
            aria-label={`Geser halaman ${displayPageNumber} ke kanan`}
            title="Geser berikutnya"
            className={actionBtnClass}
          >
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canDelete}
            onClick={() => onDelete(pageId)}
            aria-label={`Hapus halaman ${displayPageNumber}`}
            title="Hapus halaman"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-error/15 hover:text-error disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-text-secondary"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
});

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

export function OrganizePagesGrid({
  pdfDoc,
  pages,
  defaultPageSize,
  pageDimensions,
  gridZoom,
  onGridZoomChange,
  onRotatePage,
  onDeletePage,
  onMovePage,
  onReorderPages,
  onOpenPageInReader,
}: OrganizePagesGridProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const elementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const [visibleIds, setVisibleIds] = useState<Set<string>>(
    () => new Set(pages.slice(0, 20).map((p) => p.id)),
  );

  // Pointer-based drag-and-drop state (works reliably in Tauri WebView2 & all browsers)
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draggingPageNum, setDraggingPageNum] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragPointer, setDragPointer] = useState<{ x: number; y: number } | null>(null);

  const dragSessionRef = useRef<{
    pageId: string;
    displayPageNumber: number;
    startX: number;
    startY: number;
    active: boolean;
    overId: string | null;
    lastClientY: number;
    scrollParent: HTMLElement | null;
  } | null>(null);
  const justDraggedRef = useRef(false);
  const autoScrollRafRef = useRef<number | null>(null);

  // Per-page zoom modal state
  const [zoomPageId, setZoomPageId] = useState<string | null>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleIds((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset.organizeId;
            if (!id) continue;
            if (entry.isIntersecting) {
              if (!next.has(id)) {
                next.add(id);
                changed = true;
              }
            } else if (next.has(id)) {
              next.delete(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { root: null, rootMargin: '400px 0px 400px 0px', threshold: 0 },
    );

    observerRef.current = observer;
    for (const el of elementsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [pages.length]);

  const registerElement = useCallback((pageId: string, el: HTMLDivElement | null) => {
    const existing = elementsRef.current.get(pageId);
    if (existing && existing !== el) {
      observerRef.current?.unobserve(existing);
      elementsRef.current.delete(pageId);
    }
    if (el) {
      elementsRef.current.set(pageId, el);
      observerRef.current?.observe(el);
    }
  }, []);

  const hitTestPageId = useCallback((clientX: number, clientY: number): string | null => {
    let closestId: string | null = null;
    let closestDistSq = Infinity;

    for (const [id, el] of elementsRef.current.entries()) {
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return id;
      }
      // Also allow dropping near a card within a small margin (gaps between cards)
      const clampedX = Math.max(rect.left, Math.min(clientX, rect.right));
      const clampedY = Math.max(rect.top, Math.min(clientY, rect.bottom));
      const dx = clientX - clampedX;
      const dy = clientY - clampedY;
      const distSq = dx * dx + dy * dy;
      if (distSq < closestDistSq && distSq <= 48 * 48) {
        closestDistSq = distSq;
        closestId = id;
      }
    }
    return closestId;
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const startAutoScrollLoop = useCallback(() => {
    if (autoScrollRafRef.current !== null) return;

    const tick = () => {
      const session = dragSessionRef.current;
      if (!session || !session.active || !session.scrollParent) {
        autoScrollRafRef.current = null;
        return;
      }

      const rect = session.scrollParent.getBoundingClientRect();
      const y = session.lastClientY;
      let delta = 0;

      if (y < rect.top + AUTO_SCROLL_EDGE_PX) {
        const ratio = Math.max(0, 1 - (y - rect.top) / AUTO_SCROLL_EDGE_PX);
        delta = -Math.ceil(ratio * AUTO_SCROLL_MAX_SPEED);
      } else if (y > rect.bottom - AUTO_SCROLL_EDGE_PX) {
        const ratio = Math.max(0, 1 - (rect.bottom - y) / AUTO_SCROLL_EDGE_PX);
        delta = Math.ceil(ratio * AUTO_SCROLL_MAX_SPEED);
      }

      if (delta !== 0) {
        session.scrollParent.scrollTop += delta;
      }

      autoScrollRafRef.current = requestAnimationFrame(tick);
    };

    autoScrollRafRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    function handleWindowPointerMove(event: PointerEvent) {
      const session = dragSessionRef.current;
      if (!session) return;

      session.lastClientY = event.clientY;

      if (!session.active) {
        const dist = Math.hypot(event.clientX - session.startX, event.clientY - session.startY);
        if (dist < DRAG_THRESHOLD_PX) return;
        session.active = true;
        setDraggingId(session.pageId);
        setDraggingPageNum(session.displayPageNumber);
        startAutoScrollLoop();
      }

      setDragPointer({ x: event.clientX, y: event.clientY });
      const targetId = hitTestPageId(event.clientX, event.clientY);
      session.overId = targetId;
      setDragOverId(targetId);
    }

    function finishDrag(cancelled: boolean) {
      const session = dragSessionRef.current;
      if (!session) return;
      dragSessionRef.current = null;
      stopAutoScroll();

      if (session.active) {
        justDraggedRef.current = true;
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 120);

        if (!cancelled && session.overId && session.overId !== session.pageId) {
          onReorderPages(session.pageId, session.overId);
        }
      }

      setDraggingId(null);
      setDraggingPageNum(null);
      setDragOverId(null);
      setDragPointer(null);
    }

    function handleWindowPointerUp() {
      finishDrag(false);
    }

    function handleWindowPointerCancel() {
      finishDrag(true);
    }

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
      stopAutoScroll();
    };
  }, [hitTestPageId, onReorderPages, startAutoScrollLoop, stopAutoScroll]);

  const handleCardPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, pageId: string, displayPageNumber: number) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-no-drag="true"]')) return;

      dragSessionRef.current = {
        pageId,
        displayPageNumber,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
        overId: null,
        lastClientY: event.clientY,
        scrollParent: findScrollParent(containerRef.current),
      };
    },
    [],
  );

  const shouldSuppressClick = useCallback(() => justDraggedRef.current, []);
  const handleZoomPreview = useCallback((pageId: string) => setZoomPageId(pageId), []);

  // Compute responsive card width and crisp canvas render width from gridZoom
  const cardMinWidth = Math.round(BASE_CARD_MIN_WIDTH * gridZoom);
  const renderTargetWidth = Math.min(640, Math.max(220, Math.round(cardMinWidth * 1.25)));
  const zoomPercent = Math.round(gridZoom * 100);
  const canDelete = pages.length > 1;

  const zoomPageSpec = zoomPageId ? (pages.find((p) => p.id === zoomPageId) ?? null) : null;
  const zoomDisplayNum = zoomPageSpec ? pages.findIndex((p) => p.id === zoomPageSpec.id) + 1 : 0;

  const zoomBtnClass =
    'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text active:bg-base disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-text-secondary';

  return (
    <>
      <div ref={containerRef} className="w-full space-y-4 px-4 py-4 pb-24 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
          <span>
            Seret kartu halaman untuk mengubah urutan, klik halaman untuk membuka di mode baca, atau gunakan kontrol zoom di bawah.
          </span>
          <span className="font-mono-tabular text-text-muted">{pages.length} halaman</span>
        </div>

        <div
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(min(${cardMinWidth}px, 100%), 1fr))`,
          }}
          className="grid items-start gap-4"
        >
          {pages.map((spec, index) => (
            <OrganizeGridCard
              key={spec.id}
              pdfDoc={pdfDoc}
              pageId={spec.id}
              displayPageNumber={index + 1}
              sourcePageNumber={spec.sourcePageNumber}
              rotationDelta={spec.rotationDelta}
              dimensions={pageDimensions[spec.sourcePageNumber] ?? defaultPageSize}
              renderTargetWidth={renderTargetWidth}
              isInRenderWindow={visibleIds.has(spec.id)}
              canDelete={canDelete}
              canMoveLeft={index > 0}
              canMoveRight={index < pages.length - 1}
              isDragging={draggingId === spec.id}
              isDragOver={dragOverId === spec.id && draggingId !== spec.id}
              onRotate={onRotatePage}
              onDelete={onDeletePage}
              onMove={onMovePage}
              onOpenPage={onOpenPageInReader}
              onZoomPreview={handleZoomPreview}
              onCardPointerDown={handleCardPointerDown}
              shouldSuppressClick={shouldSuppressClick}
              registerElement={registerElement}
            />
          ))}
        </div>
      </div>

      {/* Floating Drag Ghost Chip */}
      {draggingId && dragPointer && (
        <div
          aria-hidden="true"
          style={{
            transform: `translate3d(${dragPointer.x + 14}px, ${dragPointer.y + 14}px, 0)`,
          }}
          className="pointer-events-none fixed top-0 left-0 z-50 flex items-center gap-1.5 rounded-md border border-accent bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-text shadow-floating"
        >
          <GripVertical className="h-3.5 w-3.5 text-accent" />
          <span className="font-mono-tabular">Memindahkan Hal. {draggingPageNum}</span>
        </div>
      )}

      {/* Bottom-center Floating Grid Zoom Pill (consistent with ViewerToolbar) */}
      <div className="pointer-events-none fixed inset-x-3 bottom-10 z-20 flex justify-center">
        <nav
          aria-label="Kontrol zoom tampilan grid halaman"
          className="pointer-events-auto flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-surface-elevated/95 px-2.5 py-1 shadow-floating backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => onGridZoomChange(clampGridZoom(gridZoom - GRID_ZOOM_STEP))}
            disabled={gridZoom <= MIN_GRID_ZOOM + 0.001}
            aria-label="Perkecil ukuran kartu grid"
            title="Perkecil (-)"
            className={zoomBtnClass}
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>

          <label htmlFor="organize-grid-zoom-slider" className="sr-only">
            Tingkat zoom grid halaman
          </label>
          <input
            id="organize-grid-zoom-slider"
            type="range"
            min={Math.round(MIN_GRID_ZOOM * 100)}
            max={Math.round(MAX_GRID_ZOOM * 100)}
            step={5}
            value={zoomPercent}
            onChange={(event) =>
              onGridZoomChange(clampGridZoom(Number(event.target.value) / 100))
            }
            aria-label="Skala zoom grid halaman"
            className="h-1.5 w-28 cursor-pointer accent-accent sm:w-36"
          />

          <button
            type="button"
            onClick={() => onGridZoomChange(clampGridZoom(gridZoom + GRID_ZOOM_STEP))}
            disabled={gridZoom >= MAX_GRID_ZOOM - 0.001}
            aria-label="Perbesar ukuran kartu grid"
            title="Perbesar (+)"
            className={zoomBtnClass}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onGridZoomChange(DEFAULT_GRID_ZOOM)}
            aria-label={`Reset zoom grid ke 100 persen, saat ini ${zoomPercent} persen`}
            title="Klik untuk reset zoom ke 100% (Ctrl+0)"
            className="min-w-[48px] rounded-md px-1.5 py-1 text-center font-mono-tabular text-xs text-text transition-colors hover:bg-surface hover:text-accent"
          >
            {zoomPercent}%
          </button>

          <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />

          <span className="shrink-0 pr-1 font-mono-tabular text-xs text-text-secondary">
            {pages.length} hal.
          </span>
        </nav>
      </div>

      {/* Per-page Large Zoom Preview Modal */}
      <PageZoomModal
        isOpen={Boolean(zoomPageSpec)}
        pdfDoc={pdfDoc}
        pageNumber={zoomPageSpec?.sourcePageNumber ?? 1}
        rotationDelta={zoomPageSpec?.rotationDelta ?? 0}
        title={`Halaman ${zoomDisplayNum}`}
        subtitle={
          zoomPageSpec && zoomPageSpec.rotationDelta !== 0
            ? `Rotasi +${zoomPageSpec.rotationDelta}°`
            : undefined
        }
        onRotate={
          zoomPageSpec ? () => onRotatePage(zoomPageSpec.id, 90) : undefined
        }
        onClose={() => setZoomPageId(null)}
      />
    </>
  );
}
