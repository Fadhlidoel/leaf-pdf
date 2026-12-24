import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  isRenderCancelledError,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PdfPageDimensions,
  type RenderTask,
} from '../../services/pdf';

interface ThumbnailSidebarProps {
  pdfDoc: PDFDocumentProxy;
  numPages: number;
  currentPage: number;
  defaultPageSize: PdfPageDimensions;
  pageDimensions: Record<number, PdfPageDimensions>;
  isOpen: boolean;
  onCloseMobile: () => void;
  onSelectPage: (pageNumber: number) => void;
}

interface ThumbnailItemProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  dimensions: PdfPageDimensions;
  isActive: boolean;
  isInRenderWindow: boolean;
  onSelect: (pageNumber: number) => void;
  registerElement: (pageNumber: number, el: HTMLButtonElement | null) => void;
}

const THUMB_WIDTH = 128;
const THUMB_MAX_DPR = 1.5;
const THUMB_BUFFER_PX = 260;

function releaseCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  if (canvas.width !== 0 || canvas.height !== 0) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

const ThumbnailItem = memo(function ThumbnailItem({
  pdfDoc,
  pageNumber,
  dimensions,
  isActive,
  isInRenderWindow,
  onSelect,
  registerElement,
}: ThumbnailItemProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const [isRendered, setIsRendered] = useState(false);

  const aspectRatio = dimensions.width > 0 ? dimensions.height / dimensions.width : 1.414;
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
        const page = await pdfDoc.getPage(pageNumber);
        if (isDisposed) {
          page.cleanup();
          return;
        }
        pageProxyRef.current = page;

        const canvas = canvasRef.current;
        if (!canvas || isDisposed) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const thumbScale = THUMB_WIDTH / Math.max(1, baseViewport.width);
        const viewport = page.getViewport({ scale: thumbScale });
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
  }, [pdfDoc, pageNumber, isInRenderWindow]);

  const showCanvas = isInRenderWindow && isRendered;

  return (
    <button
      ref={(el) => registerElement(pageNumber, el)}
      type="button"
      data-thumb-page={pageNumber}
      aria-current={isActive ? 'page' : undefined}
      aria-label={`Buka halaman ${pageNumber}`}
      onClick={() => onSelect(pageNumber)}
      className={`group flex w-full flex-col items-center gap-2 rounded-xl p-2 text-center transition-colors ${
        isActive ? 'bg-surface-elevated' : 'hover:bg-surface-elevated/60'
      }`}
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

      <span
        className={`font-mono-tabular text-xs ${
          isActive ? 'font-medium text-accent' : 'text-text-secondary group-hover:text-text'
        }`}
      >
        {pageNumber}
      </span>
    </button>
  );
});

export function ThumbnailSidebar({
  pdfDoc,
  numPages,
  currentPage,
  defaultPageSize,
  pageDimensions,
  isOpen,
  onCloseMobile,
  onSelectPage,
}: ThumbnailSidebarProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemElementsRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);

  const [visibleThumbs, setVisibleThumbs] = useState<Set<number>>(
    () => new Set([1, 2, 3, 4, 5, 6]),
  );

  // Setup lazy IntersectionObserver scoped to the sidebar scroll container while open.
  useEffect(() => {
    if (!isOpen) return;
    const root = listRef.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleThumbs((prev) => {
          let changed = false;
          const next = new Set(prev);

          for (const entry of entries) {
            const pageNum = Number((entry.target as HTMLElement).dataset.thumbPage);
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
        rootMargin: `${THUMB_BUFFER_PX}px 0px ${THUMB_BUFFER_PX}px 0px`,
        threshold: 0,
      },
    );

    observerRef.current = observer;

    for (const el of itemElementsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [isOpen, numPages]);

  // Keep active thumbnail visible in the sidebar when currentPage changes.
  useEffect(() => {
    if (!isOpen) return;
    const el = itemElementsRef.current.get(currentPage);
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [currentPage, isOpen]);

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

  const registerElement = useCallback((pageNumber: number, el: HTMLButtonElement | null) => {
    const existing = itemElementsRef.current.get(pageNumber);
    if (existing && existing !== el) {
      observerRef.current?.unobserve(existing);
      itemElementsRef.current.delete(pageNumber);
    }
    if (el) {
      itemElementsRef.current.set(pageNumber, el);
      observerRef.current?.observe(el);
    }
  }, []);

  const handleSelect = useCallback(
    (pageNumber: number) => {
      onSelectPage(pageNumber);
      if (window.innerWidth < 768) {
        onCloseMobile();
      }
    },
    [onSelectPage, onCloseMobile],
  );

  if (!isOpen) {
    return null;
  }

  const pageNumbers = Array.from({ length: numPages }, (_, index) => index + 1);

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
            Halaman ({numPages})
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
          className="flex-1 space-y-2 overflow-y-auto px-3 py-3"
        >
          {pageNumbers.map((pageNumber) => (
            <ThumbnailItem
              key={pageNumber}
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              dimensions={pageDimensions[pageNumber] ?? defaultPageSize}
              isActive={pageNumber === currentPage}
              isInRenderWindow={visibleThumbs.has(pageNumber)}
              onSelect={handleSelect}
              registerElement={registerElement}
            />
          ))}
        </div>
      </aside>
    </>
  );
}
