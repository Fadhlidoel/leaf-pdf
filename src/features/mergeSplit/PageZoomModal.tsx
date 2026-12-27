import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import {
  isRenderCancelledError,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from '../../services/pdf';

interface PageZoomModalProps {
  isOpen: boolean;
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
  rotationDelta?: 0 | 90 | 180 | 270;
  title: string;
  subtitle?: string;
  onRotate?: () => void;
  onClose: () => void;
}

const MODAL_MAX_DPR = 2;

export function PageZoomModal({
  isOpen,
  pdfDoc,
  pageNumber,
  rotationDelta = 0,
  title,
  onClose,
}: PageZoomModalProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [displaySize, setDisplaySize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    if (!isOpen || !pdfDoc) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlayRef.current?.focus();

    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen, pdfDoc]);

  useEffect(() => {
    if (!isOpen || !pdfDoc) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, pdfDoc, onClose]);

  useEffect(() => {
    if (!isOpen || !pdfDoc) return;

    let cancelled = false;

    function cleanup() {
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
      const canvas = canvasRef.current;
      if (canvas && (canvas.width !== 0 || canvas.height !== 0)) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }

    async function renderFullPage() {
      setStatus('loading');
      try {
        const page = await pdfDoc!.getPage(pageNumber);
        if (cancelled) {
          page.cleanup();
          return;
        }
        pageProxyRef.current = page;

        const totalRotation = (page.rotate + rotationDelta) % 360;
        const baseViewport = page.getViewport({ scale: 1, rotation: totalRotation });
        const maxW = Math.max(320, Math.floor(window.innerWidth * 0.92));
        const maxH = Math.max(320, Math.floor(window.innerHeight * 0.92));
        const cssScale = Math.min(
          maxW / Math.max(1, baseViewport.width),
          maxH / Math.max(1, baseViewport.height),
        );
        const cssW = Math.max(1, Math.round(baseViewport.width * cssScale));
        const cssH = Math.max(1, Math.round(baseViewport.height * cssScale));
        const dpr = Math.min(window.devicePixelRatio || 1, MODAL_MAX_DPR);

        const viewport = page.getViewport({ scale: cssScale * dpr, rotation: totalRotation });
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
          setDisplaySize({ width: cssW, height: cssH });
          setStatus('ready');
        }
      } catch (error) {
        renderTaskRef.current = null;
        if (!cancelled && !isRenderCancelledError(error)) {
          setStatus('error');
        }
      }
    }

    void renderFullPage();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [isOpen, pageNumber, pdfDoc, rotationDelta]);

  if (!isOpen || !pdfDoc) return null;

  return (
    <div
      ref={overlayRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau perbesar ${title}. Klik di luar halaman atau tekan Escape untuk menutup.`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex cursor-pointer items-center justify-center bg-black/75 p-4 backdrop-blur-sm sm:p-6"
    >
      {status === 'loading' && (
        <div
          role="status"
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-none absolute flex items-center gap-2 rounded-md bg-surface-elevated/90 px-3 py-2 text-xs text-text-secondary shadow-floating"
        >
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          <span>Memuat {title}...</span>
        </div>
      )}

      {status === 'error' && (
        <div
          role="alert"
          onClick={(e) => e.stopPropagation()}
          className="flex cursor-default items-center gap-2 rounded-md border border-error/40 bg-surface px-4 py-3 text-xs text-text shadow-floating"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-error" aria-hidden="true" />
          <span>Gagal memuat pratinjau {title}.</span>
        </div>
      )}

      <canvas
        ref={canvasRef}
        onClick={(e) => e.stopPropagation()}
        style={
          displaySize
            ? {
                width: `${displaySize.width}px`,
                height: `${displaySize.height}px`,
              }
            : undefined
        }
        className={`max-h-[92vh] max-w-[92vw] cursor-default rounded-[4px] bg-white shadow-[0_16px_48px_rgba(0,0,0,0.65)] transition-opacity duration-150 ${
          status === 'ready' ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}
