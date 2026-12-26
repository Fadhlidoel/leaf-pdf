import { useEffect, useRef } from 'react';
import { AlertTriangle, Download, Loader2, LogOut, X } from 'lucide-react';
import { Button } from './Button.tsx';

interface UnsavedChangesModalProps {
  isOpen: boolean;
  title?: string;
  description?: string;
  summary?: string;
  canSave?: boolean;
  saveLabel?: string;
  discardLabel?: string;
  isSaving?: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  onSave?: () => void;
}

export function UnsavedChangesModal({
  isOpen,
  title = 'Perubahan belum disimpan',
  description = 'Anda memiliki perubahan yang belum disimpan. Yakin ingin keluar ke beranda tanpa menyimpan?',
  summary,
  canSave = true,
  saveLabel = 'Simpan',
  discardLabel = 'Keluar tanpa simpan',
  isSaving = false,
  onCancel,
  onDiscard,
  onSave,
}: UnsavedChangesModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelBtnRef.current?.focus();

    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !isSaving) {
        event.preventDefault();
        onCancel();
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !dialogRef.current.contains(document.activeElement)) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, onCancel]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={() => {
        if (!isSaving) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="unsaved-modal-title"
        aria-describedby="unsaved-modal-desc"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-start gap-3">
            <div
              aria-hidden="true"
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-error/15 text-error"
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="unsaved-modal-title"
                className="text-base font-semibold tracking-tight text-text"
              >
                {title}
              </h2>
              <p
                id="unsaved-modal-desc"
                className="mt-1 text-xs leading-relaxed text-text-secondary"
              >
                {description}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            aria-label="Tutup dialog konfirmasi"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-text disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {summary && (
          <div className="border-b border-border bg-base/50 px-5 py-3 text-xs text-text-secondary">
            <span className="font-medium text-text">Ringkasan progres:</span> {summary}
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-end">
          <Button
            ref={cancelBtnRef}
            variant="secondary"
            size="md"
            disabled={isSaving}
            onClick={onCancel}
            className="w-full sm:w-auto"
          >
            Batal
          </Button>

          <Button
            variant="danger"
            size="md"
            disabled={isSaving}
            onClick={onDiscard}
            className="w-full sm:w-auto"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{discardLabel}</span>
          </Button>

          {canSave && onSave && (
            <Button
              variant="primary"
              disabled={isSaving}
              onClick={onSave}
              className="w-full sm:w-auto"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>{saveLabel}</span>
                </>
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
