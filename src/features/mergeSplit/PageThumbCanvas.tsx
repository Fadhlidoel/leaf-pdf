import { memo, useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import {
  isRenderCancelledError,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from '../../services/pdf';

interface PageThumbCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  rotationDelta?: 0 | 90 | 180 | 270;
  targetWidth?: number;
}

const THUMB_MAX_DPR = 1.5;

function releaseCanvasMemory(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  if (canvas.width !== 0 || canvas.height !== 0) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Windowed lazy-rendered PDF page thumbnail using IntersectionObserver and pdfjs-dist.
 * Actively releases GPU/RAM canvas backing stores whenever scrolled outside the render window
 * so 100-500+ page grids stay bounded in memory.
 */
export const PageThumbCanvas = memo(function PageThumbCanvas({
  pdfDoc,
  pageNumber,
  rotationDelta = 0,
  targetWidth = 220,
}: PageThumbCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [status, setStatus] = useState<'idle' | 'rendering' | 'ready' | 'error'>('idle');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        setIsVisible(entry.isIntersecting);
      },
      { rootMargin: '400px 0px 400px 0px', threshold: 0 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;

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
      releaseCanvasMemory(canvasRef.current);
    }

    if (!isVisible) {
      cancelAndRelease();
      return;
    }

    async function renderThumbnail() {
      setStatus('rendering');
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) {
          page.cleanup();
          return;
        }
        pageProxyRef.current = page;

        const totalRotation = (page.rotate + rotationDelta) % 360;
        const baseViewport = page.getViewport({ scale: 1, rotation: totalRotation });
        const dpr = Math.min(window.devicePixelRatio || 1, THUMB_MAX_DPR);
        const scale = (targetWidth / Math.max(baseViewport.width, 1)) * dpr;
        const viewport = page.getViewport({ scale, rotation: totalRotation });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) {
          page.cleanup();
          pageProxyRef.current = null;
          return;
        }

        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          page.cleanup();
          pageProxyRef.current = null;
          setStatus('error');
          return;
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const renderTask = page.render({ canvas, viewport });
        renderTaskRef.current = renderTask;
        await renderTask.promise;

        page.cleanup();
        pageProxyRef.current = null;
        renderTaskRef.current = null;

        if (!cancelled) {
          setStatus('ready');
        }
      } catch (error) {
        renderTaskRef.current = null;
        if (!cancelled && !isRenderCancelledError(error)) {
          setStatus('error');
        }
      }
    }

    void renderThumbnail();

    return () => {
      cancelled = true;
      cancelAndRelease();
    };
  }, [isVisible, pageNumber, pdfDoc, rotationDelta, targetWidth]);

  const showCanvas = isVisible && status === 'ready';

  return (
    <div
      ref={containerRef}
      className="relative flex aspect-[1/1.36] w-full items-center justify-center overflow-hidden rounded-[4px] bg-base"
    >
      {isVisible && (
        <canvas
          ref={canvasRef}
          className={`max-h-full max-w-full object-contain shadow-[0_2px_8px_rgba(0,0,0,0.45)] transition-opacity duration-150 ${
            showCanvas ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {!showCanvas && status !== 'error' && (
        <div
          aria-hidden="true"
          className="absolute inset-3 flex flex-col justify-between rounded-[3px] border border-border/60 bg-surface-elevated/60 p-3"
        >
          <div className="space-y-2">
            <div className="h-2 w-1/2 rounded bg-border" />
            <div className="h-1.5 w-full rounded bg-border/70" />
            <div className="h-1.5 w-4/5 rounded bg-border/60" />
          </div>
          <span className="font-mono-tabular text-[10px] text-text-muted">Hlm. {pageNumber}</span>
        </div>
      )}

      {isVisible && status === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-surface-elevated/70 p-2 text-center">
          <AlertCircle className="h-4 w-4 text-error" aria-hidden="true" />
          <span className="text-[11px] text-text-secondary">Gagal memuat pratinjau</span>
        </div>
      )}
    </div>
  );
});
