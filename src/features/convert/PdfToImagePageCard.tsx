import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Check, Download, Loader2 } from 'lucide-react';
import {
  isRenderCancelledError,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PdfPageDimensions,
  type RenderTask,
} from '../../services/pdf';

interface PdfToImagePageCardProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  dimensions: PdfPageDimensions;
  isSelected: boolean;
  isInRenderWindow: boolean;
  isDownloadingSingle: boolean;
  disabled?: boolean;
  formatLabel: string;
  onToggle: (pageNumber: number) => void;
  onDownloadSingle: (pageNumber: number) => void;
  registerElement: (pageNumber: number, el: HTMLDivElement | null) => void;
}

const MAX_THUMB_WIDTH = 148;
const MAX_THUMB_HEIGHT = 176;
const THUMB_MAX_DPR = 1.5;

function releaseCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  if (canvas.width !== 0 || canvas.height !== 0) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function fitDimensions(dims: PdfPageDimensions): { width: number; height: number } {
  const safeW = Math.max(1, dims.width);
  const safeH = Math.max(1, dims.height);
  const ratio = Math.min(MAX_THUMB_WIDTH / safeW, MAX_THUMB_HEIGHT / safeH);
  return {
    width: Math.max(48, Math.round(safeW * ratio)),
    height: Math.max(48, Math.round(safeH * ratio)),
  };
}

export const PdfToImagePageCard = memo(function PdfToImagePageCard({
  pdfDoc,
  pageNumber,
  dimensions,
  isSelected,
  isInRenderWindow,
  isDownloadingSingle,
  disabled = false,
  formatLabel,
  onToggle,
  onDownloadSingle,
  registerElement,
}: PdfToImagePageCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const [isRendered, setIsRendered] = useState(false);

  const fitted = fitDimensions(dimensions);

  const handleContainerRef = useCallback(
    (el: HTMLDivElement | null) => {
      registerElement(pageNumber, el);
    },
    [pageNumber, registerElement],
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
        const thumbScale = Math.min(
          MAX_THUMB_WIDTH / Math.max(1, baseViewport.width),
          MAX_THUMB_HEIGHT / Math.max(1, baseViewport.height),
        );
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
    <div
      ref={handleContainerRef}
      data-convert-page={pageNumber}
      className={`flex flex-col rounded-lg border transition-colors duration-150 ${
        isSelected
          ? 'border-accent bg-accent/[0.06]'
          : 'border-border bg-surface hover:border-text-secondary/50'
      }`}
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={isSelected}
        aria-label={`${isSelected ? 'Batalkan pilihan' : 'Pilih'} halaman ${pageNumber}`}
        onClick={() => onToggle(pageNumber)}
        className="group flex flex-1 flex-col items-center gap-2.5 p-3 pb-2 text-center disabled:opacity-60"
      >
        <div className="flex w-full items-center justify-between gap-2">
          <span className="font-mono-tabular text-xs text-text-secondary">Hal. {pageNumber}</span>
          <span
            aria-hidden="true"
            className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
              isSelected
                ? 'border-accent bg-accent text-accent-ink'
                : 'border-border bg-base text-transparent group-hover:border-text-secondary/60'
            }`}
          >
            <Check className="h-3.5 w-3.5 stroke-[2.5]" />
          </span>
        </div>

        <div className="flex h-[184px] w-full items-center justify-center">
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
        </div>
      </button>

      <div className="border-t border-border/70 px-2.5 py-2">
        <button
          type="button"
          disabled={disabled || isDownloadingSingle}
          onClick={() => onDownloadSingle(pageNumber)}
          aria-label={`Unduh halaman ${pageNumber} sebagai ${formatLabel}`}
          className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-base px-2.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50"
        >
          {isDownloadingSingle ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
              <span>Merender...</span>
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Unduh {formatLabel}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
});
