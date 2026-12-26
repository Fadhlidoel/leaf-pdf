import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Download, FileCheck2, Loader2, X } from 'lucide-react';
import type { ExportProgress } from '../services/pdf';
import { Button } from './Button.tsx';

interface SavePdfDialogProps {
  isOpen: boolean;
  sourceName: string;
  defaultFileName: string;
  pageCount: number;
  changeSummary?: string;
  confirmLabel?: string;
  isSaving: boolean;
  progress: ExportProgress | null;
  errorMessage: string | null;
  onClose: () => void;
  onConfirmSave: (fileName: string) => void;
}

export function SavePdfDialog({
  isOpen,
  sourceName,
  defaultFileName,
  pageCount,
  changeSummary,
  confirmLabel = 'Simpan PDF Baru',
  isSaving,
  progress,
  errorMessage,
  onClose,
  onConfirmSave,
}: SavePdfDialogProps) {
  const [fileName, setFileName] = useState(defaultFileName);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const input = inputRef.current;
    if (input) {
      input.focus();
      const dotIndex = input.value.toLowerCase().lastIndexOf('.pdf');
      input.setSelectionRange(0, dotIndex > 0 ? dotIndex : input.value.length);
    }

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
        onClose();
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
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) {
    return null;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) return;
    onConfirmSave(fileName);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={() => {
        if (!isSaving) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-pdf-dialog-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent"
            >
              <FileCheck2 className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="save-pdf-dialog-title"
                className="text-base font-semibold tracking-tight text-text"
              >
                Simpan PDF Baru
              </h2>
              <p className="text-xs text-text-secondary">
                File sumber tidak akan ditimpa atau diubah.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Tutup dialog simpan"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-text disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          <div className="space-y-1.5 rounded-lg border border-border bg-surface p-3.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-text-secondary">Dokumen sumber</span>
              <span className="truncate font-mono-tabular text-text" title={sourceName}>
                {sourceName}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-text-secondary">Total halaman output</span>
              <span className="font-mono-tabular text-text">{pageCount} halaman</span>
            </div>
            {changeSummary && (
              <div className="border-t border-border pt-2 text-text-secondary">
                {changeSummary}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="save-pdf-filename"
              className="block text-xs font-medium text-text-secondary"
            >
              Nama file output
            </label>
            <input
              ref={inputRef}
              id="save-pdf-filename"
              type="text"
              value={fileName}
              disabled={isSaving}
              onChange={(event) => setFileName(event.target.value)}
              placeholder={defaultFileName}
              className="h-9 w-full rounded-md border border-border-control bg-base px-3 font-mono-tabular text-sm text-text placeholder:text-text-muted focus:border-accent disabled:opacity-60"
            />
          </div>

          {isSaving && progress && (
            <div className="space-y-1.5" role="status" aria-live="polite">
              <div className="flex items-center justify-between text-xs">
                <span className="text-text-secondary">{progress.label}</span>
                <span className="font-mono-tabular text-text">{progress.percent}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={progress.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 w-full overflow-hidden rounded-md bg-base"
              >
                <div
                  style={{ width: `${progress.percent}%` }}
                  className="h-full rounded-md bg-accent transition-[width] duration-150"
                />
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-error/40 bg-error/10 px-3 py-2.5 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center sm:justify-end">
            <Button
              variant="secondary"
              disabled={isSaving}
              onClick={onClose}
              className="w-full sm:w-auto"
            >
              Batal
            </Button>
            <Button type="submit" variant="primary" disabled={isSaving} className="w-full sm:w-auto">
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>{confirmLabel}</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
