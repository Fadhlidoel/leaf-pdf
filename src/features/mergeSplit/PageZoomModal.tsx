import { useEffect, useRef } from 'react';
import { RotateCw, X } from 'lucide-react';
import { Button } from '../../components';
import type { PDFDocumentProxy } from '../../services/pdf';
import { PageThumbCanvas } from './PageThumbCanvas.tsx';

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

export function PageZoomModal({
  isOpen,
  pdfDoc,
  pageNumber,
  rotationDelta = 0,
  title,
  subtitle,
  onRotate,
  onClose,
}: PageZoomModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen || !pdfDoc) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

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
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, pdfDoc, onClose]);

  if (!isOpen || !pdfDoc) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Pratinjau perbesar ${title}`}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-floating"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-text">{title}</h3>
            {subtitle && (
              <p className="font-mono-tabular text-xs text-text-secondary">{subtitle}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onRotate && (
              <Button variant="secondary" size="sm" onClick={onRotate}>
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Putar 90°</span>
              </Button>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-hover hover:text-text"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-base p-6">
          <div className="w-full max-w-[480px]">
            <PageThumbCanvas
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              rotationDelta={rotationDelta}
              targetWidth={520}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
