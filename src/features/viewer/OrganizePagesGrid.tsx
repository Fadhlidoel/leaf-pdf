import { memo, useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  GripVertical,
  RotateCcw,
  RotateCw,
  Trash2,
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

interface OrganizePagesGridProps {
  pdfDoc: PDFDocumentProxy;
  pages: OrganizedPageSpec[];
  defaultPageSize: PdfPageDimensions;
  pageDimensions: Record<number, PdfPageDimensions>;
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
  onDragStart: (pageId: string) => void;
  onDragOver: (pageId: string) => void;
  onDrop: (pageId: string) => void;
  onDragEnd: () => void;
  registerElement: (pageId: string, el: HTMLDivElement | null) => void;
}

const MAX_CARD_W = 152;
const MAX_CARD_H = 180;
const MAX_DPR = 1.5;

function releaseCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  if (canvas.width !== 0 || canvas.height !== 0) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function fitCardSize(dims: PdfPageDimensions, rotationDelta: PageRotationDelta) {
  const isQuarterTurn = rotationDelta === 90 || rotationDelta === 270;
  const effW = Math.max(1, isQuarterTurn ? dims.height : dims.width);
  const effH = Math.max(1, isQuarterTurn ? dims.width : dims.height);
  const ratio = Math.min(MAX_CARD_W / effW, MAX_CARD_H / effH);
  return {
    width: Math.max(48, Math.round(effW * ratio)),
    height: Math.max(48, Math.round(effH * ratio)),
  };
}

const OrganizeGridCard = memo(function OrganizeGridCard({
  pdfDoc,
  pageId,
  displayPageNumber,
  sourcePageNumber,
  rotationDelta,
  dimensions,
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
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  registerElement,
}: OrganizeGridCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const [isRendered, setIsRendered] = useState(false);

  const fitted = fitCardSize(dimensions, rotationDelta);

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
        const thumbScale = Math.min(
          MAX_CARD_W / Math.max(1, baseViewport.width),
          MAX_CARD_H / Math.max(1, baseViewport.height),
        );
        const viewport = page.getViewport({ scale: thumbScale, rotation: targetRotation });
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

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
  const btnClass =
    'inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-35';

  return (
    <div
      ref={handleRef}
      draggable
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onDragEnd={onDragEnd}
      data-organize-id={pageId}
      className={`flex flex-col gap-2.5 rounded-lg border border-border bg-surface p-3 transition-colors duration-150 ${
        isDragging ? 'opacity-45' : ''
      } ${isDragOver ? 'border-accent bg-accent/[0.06] ring-1 ring-accent' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <GripVertical
            aria-hidden="true"
            className="h-4 w-4 cursor-grab text-text-secondary active:cursor-grabbing"
          />
          <span className="font-mono-tabular text-xs font-medium text-text">
            Hal. {displayPageNumber}
          </span>
        </span>
        {rotationDelta !== 0 && (
          <span className="rounded-md bg-base px-1.5 py-0.5 font-mono-tabular text-xs text-accent">
            +{rotationDelta}°
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => onOpenPage(displayPageNumber)}
        aria-label={`Buka halaman ${displayPageNumber} di mode baca`}
        title="Klik untuk membuka halaman ini"
        className="flex h-[188px] w-full items-center justify-center rounded-lg bg-base/40"
      >
        <div
          style={{ width: `${fitted.width}px`, height: `${fitted.height}px` }}
          className="relative overflow-hidden rounded-md border border-border bg-base"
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

      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onRotate(pageId, -90)}
            aria-label={`Putar halaman ${displayPageNumber} ke kiri 90 derajat`}
            title="Putar kiri 90°"
            className={btnClass}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onRotate(pageId, 90)}
            aria-label={`Putar halaman ${displayPageNumber} ke kanan 90 derajat`}
            title="Putar kanan 90°"
            className={btnClass}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onRotate(pageId, 180)}
            aria-label={`Putar halaman ${displayPageNumber} 180 derajat`}
            title="Putar 180°"
            className="inline-flex h-8 items-center justify-center rounded-md border border-border bg-base px-1.5 font-mono-tabular text-xs text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text"
          >
            180°
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canMoveLeft}
            onClick={() => onMove(pageId, -1)}
            aria-label={`Geser halaman ${displayPageNumber} ke kiri`}
            title="Geser sebelumnya"
            className={btnClass}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canMoveRight}
            onClick={() => onMove(pageId, 1)}
            aria-label={`Geser halaman ${displayPageNumber} ke kanan`}
            title="Geser berikutnya"
            className={btnClass}
          >
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canDelete}
            onClick={() => onDelete(pageId)}
            aria-label={`Hapus halaman ${displayPageNumber}`}
            title="Hapus halaman"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-base text-text-secondary transition-colors hover:border-error/40 hover:bg-error/15 hover:text-error disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
});

export function OrganizePagesGrid({
  pdfDoc,
  pages,
  defaultPageSize,
  pageDimensions,
  onRotatePage,
  onDeletePage,
  onMovePage,
  onReorderPages,
  onOpenPageInReader,
}: OrganizePagesGridProps) {
  const elementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const [visibleIds, setVisibleIds] = useState<Set<string>>(
    () => new Set(pages.slice(0, 15).map((p) => p.id)),
  );
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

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
      { root: null, rootMargin: '320px 0px 320px 0px', threshold: 0 },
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

  const handleDragStart = useCallback((pageId: string) => setDraggingId(pageId), []);
  const handleDragOver = useCallback((pageId: string) => setDragOverId(pageId), []);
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

  const canDelete = pages.length > 1;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6 pb-20 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
        <span>
          Seret kartu halaman untuk mengubah urutan, putar 90°/180°/270°, atau hapus halaman.
        </span>
        <span className="font-mono-tabular">{pages.length} halaman</span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {pages.map((spec, index) => (
          <OrganizeGridCard
            key={spec.id}
            pdfDoc={pdfDoc}
            pageId={spec.id}
            displayPageNumber={index + 1}
            sourcePageNumber={spec.sourcePageNumber}
            rotationDelta={spec.rotationDelta}
            dimensions={pageDimensions[spec.sourcePageNumber] ?? defaultPageSize}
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
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onDragEnd={handleDragEnd}
            registerElement={registerElement}
          />
        ))}
      </div>
    </div>
  );
}
