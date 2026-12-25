import { useEffect, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Button } from '../Button.tsx';

interface ConfirmCloseTabModalProps {
  isOpen: boolean;
  tabTitle: string;
  progressLabel?: string;
  onKeepRunning: () => void;
  onStopAndClose: () => void;
}

export function ConfirmCloseTabModal({
  isOpen,
  tabTitle,
  progressLabel,
  onKeepRunning,
  onStopAndClose,
}: ConfirmCloseTabModalProps) {
  const keepBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    keepBtnRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onKeepRunning();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onKeepRunning]);

  if (!isOpen) return null;

  const progressText = progressLabel ? ` (${progressLabel})` : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onKeepRunning();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-close-tab-title"
        className="w-full max-w-md rounded-lg border border-border bg-surface-elevated p-5 text-text shadow-floating"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--status-warning-bg)] text-warning">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="confirm-close-tab-title"
                className="text-sm font-semibold text-text"
              >
                Proses sedang berjalan{progressText}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
                Tab <span className="font-medium text-text">{tabTitle}</span> masih
                memproses dokumen di latar belakang. Hentikan proses dan tutup tab?
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onKeepRunning}
            aria-label="Tutup dialog"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-muted transition-colors duration-150 hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <Button
            ref={keepBtnRef}
            variant="secondary"
            size="md"
            onClick={onKeepRunning}
          >
            Keep Running
          </Button>
          <Button variant="danger" size="md" onClick={onStopAndClose}>
            Stop &amp; Close
          </Button>
        </div>
      </div>
    </div>
  );
}
