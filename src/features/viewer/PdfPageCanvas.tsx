import { memo, useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  GripVertical,
  RotateCcw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import {
  isRenderCancelledError,
  type PageRotationDelta,
  type PdfAnnotation,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PdfPageDimensions,
  type PdfSearchMatch,
  type PdfWatermarkConfig,
  type RenderTask,
} from '../../services/pdf';
import {
  PageAnnotationOverlay,
  type AnnotationTool,
  type AnnotationToolSettings,
  type StagedImageAsset,
  type StagedSignatureAsset,
} from './PageAnnotationOverlay.tsx';
import { PageWatermarkOverlay } from './PageWatermarkOverlay.tsx';

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageId: string;
  displayPageNumber: number;
  sourcePageNumber: number;
  rotationDelta: PageRotationDelta;
  scale: number;
  dimensions: PdfPageDimensions;
  isInRenderWindow: boolean;
  canDelete: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  activeTool: AnnotationTool;
  toolSettings: AnnotationToolSettings;
  stagedImage: StagedImageAsset | null;
  stagedSignature: StagedSignatureAsset | null;
  pageAnnotations: PdfAnnotation[];
  selectedAnnotationId: string | null;
  pageWatermark?: PdfWatermarkConfig | null;
  pageMatches?: PdfSearchMatch[];
  activeMatchId?: string | null;
  readingMode?: boolean;
  onDimensionsResolved: (sourcePageNumber: number, dimensions: PdfPageDimensions) => void;
  registerElement: (pageId: string, el: HTMLDivElement | null) => void;
  onRotate: (pageId: string, delta: 90 | -90 | 180) => void;
  onDelete: (pageId: string) => void;
  onMove: (pageId: string, direction: -1 | 1) => void;
  onDragStart: (pageId: string) => void;
  onDragOver: (pageId: string) => void;
  onDrop: (pageId: string) => void;
  onDragEnd: () => void;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (annotation: PdfAnnotation) => void;
  onMoveAnnotation: (id: string, dx: number, dy: number) => void;
  onResizeAnnotation: (id: string, width: number, height: number) => void;
  onRequestSignatureModal?: () => void;
}

type PageRenderState = 'idle' | 'rendering' | 'rendered' | 'error';

const MAX_DPR = 2.5;

function releaseCanvasMemory(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  if (canvas.width !== 0 || canvas.height !== 0) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export const PdfPageCanvas = memo(function PdfPageCanvas({
  pdfDoc,
  pageId,
  displayPageNumber,
  sourcePageNumber,
  rotationDelta,
  scale,
  dimensions,
  isInRenderWindow,
  canDelete,
  canMoveUp,
  canMoveDown,
  isDragging,
  isDragOver,
  activeTool,
  toolSettings,
  stagedImage,
  stagedSignature,
  pageAnnotations,
  selectedAnnotationId,
  pageWatermark = null,
  pageMatches,
  activeMatchId = null,
  readingMode = false,
  onDimensionsResolved,
  registerElement,
  onRotate,
  onDelete,
  onMove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onSelectAnnotation,
  onAddAnnotation,
  onMoveAnnotation,
  onResizeAnnotation,
  onRequestSignatureModal,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const dimensionsRef = useRef(dimensions);

  const [renderState, setRenderState] = useState<PageRenderState>('idle');
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    dimensionsRef.current = dimensions;
  }, [dimensions]);

  const isQuarterTurn = rotationDelta === 90 || rotationDelta === 270;
  const effectiveWidth = isQuarterTurn ? dimensions.height : dimensions.width;
  const effectiveHeight = isQuarterTurn ? dimensions.width : dimensions.height;

  const displayWidth = Math.max(1, Math.round(effectiveWidth * scale));
  const displayHeight = Math.max(1, Math.round(effectiveHeight * scale));

  useEffect(() => {
    let isDisposed = false;

    function cancelAndRelease() {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancellation races when task already finished.
        }
        renderTaskRef.current = null;
      }

      if (pageProxyRef.current) {
        try {
          pageProxyRef.current.cleanup();
        } catch {
          // Ignore cleanup errors if document was already destroyed.
        }
        pageProxyRef.current = null;
      }

      releaseCanvasMemory(canvasRef.current);
    }

    if (!isInRenderWindow) {
      cancelAndRelease();
      return;
    }

    async function renderPage() {
      setRenderState('rendering');

      try {
        const page = await pdfDoc.getPage(sourcePageNumber);
        if (isDisposed) {
          page.cleanup();
          return;
        }
        pageProxyRef.current = page;

        const baseViewport = page.getViewport({ scale: 1 });
        const currentDims = dimensionsRef.current;
        if (
          Math.abs(baseViewport.width - currentDims.width) > 0.5 ||
          Math.abs(baseViewport.height - currentDims.height) > 0.5
        ) {
          onDimensionsResolved(sourcePageNumber, {
            width: baseViewport.width,
            height: baseViewport.height,
          });
        }

        const canvas = canvasRef.current;
        if (!canvas || isDisposed) return;

        const targetRotation = (page.rotate + rotationDelta) % 360;
        const viewport = page.getViewport({ scale, rotation: targetRotation });
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

        const targetPixelWidth = Math.max(1, Math.floor(viewport.width * dpr));
        const targetPixelHeight = Math.max(1, Math.floor(viewport.height * dpr));

        canvas.width = targetPixelWidth;
        canvas.height = targetPixelHeight;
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
          setRenderState('rendered');
        }
      } catch (error) {
        if (isDisposed || isRenderCancelledError(error)) {
          return;
        }
        renderTaskRef.current = null;
        setRenderState('error');
      }
    }

    void renderPage();

    return () => {
      isDisposed = true;
      cancelAndRelease();
    };
  }, [
    pdfDoc,
    sourcePageNumber,
    rotationDelta,
    scale,
    isInRenderWindow,
    retryCount,
    onDimensionsResolved,
  ]);

  const handleElementRef = useCallback(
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

  const showRenderedCanvas = isInRenderWindow && renderState === 'rendered';
  const showError = isInRenderWindow && renderState === 'error';
  const actionBtnClass =
    'inline-flex h-8 w-8 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-35';

  return (
    <div
      ref={handleElementRef}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      data-page-id={pageId}
      data-display-page={displayPageNumber}
      aria-label={`Halaman ${displayPageNumber}`}
      className={`group mx-auto flex shrink-0 flex-col items-center gap-1.5 rounded-md transition-opacity ${
        isDragging ? 'opacity-45' : ''
      } ${isDragOver ? 'ring-2 ring-accent ring-offset-4 ring-offset-base' : ''}`}
    >
      {/* Direct page action bar (only this bar is draggable so annotations on canvas drag freely) */}
      <div
        draggable
        onDragStart={handleDragStart}
        onDragEnd={onDragEnd}
        style={{ width: `${Math.max(260, displayWidth)}px` }}
        className="flex max-w-full cursor-grab items-center justify-between gap-2 rounded-lg border border-border bg-surface/95 px-2.5 py-1 text-xs active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            title="Seret halaman untuk mengubah urutan"
            className="inline-flex cursor-grab items-center text-text-secondary active:cursor-grabbing"
          >
            <GripVertical className="h-4 w-4" />
          </span>
          <span className="font-mono-tabular font-medium text-text">
            Hal. {displayPageNumber}
          </span>
          {rotationDelta !== 0 && (
            <span className="rounded-md bg-base px-1.5 py-0.5 font-mono-tabular text-xs text-accent">
              +{rotationDelta}°
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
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
            onClick={() => onRotate(pageId, 180)}
            aria-label={`Putar halaman ${displayPageNumber} 180 derajat`}
            title="Putar 180°"
            className="inline-flex h-8 items-center justify-center rounded-md px-1.5 font-mono-tabular text-xs text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text"
          >
            180°
          </button>

          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />

          <button
            type="button"
            disabled={!canMoveUp}
            onClick={() => onMove(pageId, -1)}
            aria-label={`Pindahkan halaman ${displayPageNumber} ke atas`}
            title="Pindah ke atas"
            className={actionBtnClass}
          >
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canMoveDown}
            onClick={() => onMove(pageId, 1)}
            aria-label={`Pindahkan halaman ${displayPageNumber} ke bawah`}
            title="Pindah ke bawah"
            className={actionBtnClass}
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />

          <button
            type="button"
            disabled={!canDelete}
            onClick={() => onDelete(pageId)}
            aria-label={`Hapus halaman ${displayPageNumber}`}
            title={canDelete ? 'Hapus halaman' : 'Minimal 1 halaman harus tersisa'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-error/15 hover:text-error disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Rendered page surface (isolated with 1px border & ambient paper shadow per DESIGN.md) */}
      <div
        style={{
          width: `${displayWidth}px`,
          height: `${displayHeight}px`,
        }}
        className="relative overflow-hidden rounded-[2px] border border-border bg-surface shadow-[var(--shadow-paper)]"
      >
        {isInRenderWindow && (
          <canvas
            ref={canvasRef}
            className={`block bg-white transition-[opacity,filter] duration-150 ${
              showRenderedCanvas ? 'opacity-100' : 'opacity-0'
            } ${readingMode ? 'brightness-[0.86] sepia-[0.08] contrast-[0.96]' : ''}`}
          />
        )}

        {/* Watermark preview overlay (only rendered when user triggers watermark & page is targeted) */}
        {showRenderedCanvas && pageWatermark && (
          <PageWatermarkOverlay
            watermark={pageWatermark}
            displayWidth={displayWidth}
            scale={scale}
          />
        )}

        {/* Interactive text, image, signature, highlight, and freehand annotation overlay */}
        {showRenderedCanvas && (
          <PageAnnotationOverlay
            pageId={pageId}
            displayWidth={displayWidth}
            displayHeight={displayHeight}
            scale={scale}
            activeTool={activeTool}
            annotations={pageAnnotations}
            selectedAnnotationId={selectedAnnotationId}
            toolSettings={toolSettings}
            stagedImage={stagedImage}
            stagedSignature={stagedSignature}
            onSelectAnnotation={onSelectAnnotation}
            onAddAnnotation={onAddAnnotation}
            onMoveAnnotation={onMoveAnnotation}
            onResizeAnnotation={onResizeAnnotation}
            onRequestSignatureModal={onRequestSignatureModal}
          />
        )}

        {/* Search match highlight overlay (only when unrotated so rects align) */}
        {showRenderedCanvas && rotationDelta === 0 && pageMatches && pageMatches.length > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            {pageMatches.map((match) => {
              const isActiveMatch = match.id === activeMatchId;
              return (
                <span
                  key={match.id}
                  style={{
                    left: `${match.rect.left * scale}px`,
                    top: `${match.rect.top * scale}px`,
                    width: `${match.rect.width * scale}px`,
                    height: `${match.rect.height * scale}px`,
                  }}
                  className={`absolute rounded-[2px] ${
                    isActiveMatch
                      ? 'bg-accent/45 ring-2 ring-accent'
                      : 'bg-info/30 ring-1 ring-info/50'
                  }`}
                />
              );
            })}
          </div>
        )}

        {/* Calm aspect-ratio skeleton placeholder while outside viewport or rendering */}
        {!showRenderedCanvas && !showError && (
          <div
            aria-hidden="true"
            className="absolute inset-0 flex flex-col justify-between bg-surface p-6 sm:p-8"
          >
            <div className="space-y-3">
              <div className="h-3 w-1/3 rounded bg-surface-elevated" />
              <div className="h-2.5 w-full rounded bg-surface-elevated/80" />
              <div className="h-2.5 w-11/12 rounded bg-surface-elevated/70" />
              <div className="h-2.5 w-4/5 rounded bg-surface-elevated/60" />
            </div>
            <div className="flex items-center justify-between text-xs font-mono-tabular text-text-secondary">
              <span>Halaman {displayPageNumber}</span>
              <span>{isInRenderWindow ? 'Merender...' : 'Menunggu viewport'}</span>
            </div>
          </div>
        )}

        {/* Per-page error state */}
        {showError && (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface p-6 text-center"
          >
            <AlertCircle className="h-5 w-5 text-error" aria-hidden="true" />
            <p className="text-xs text-text-secondary">
              Halaman {displayPageNumber} gagal dirender.
            </p>
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border bg-base px-3.5 py-2 text-xs font-medium text-text hover:bg-surface-elevated"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              Coba lagi
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
