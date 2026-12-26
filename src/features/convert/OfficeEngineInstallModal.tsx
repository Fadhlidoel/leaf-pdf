import { useEffect, useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  WifiOff,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import type { OfficeEngineDownloadProgress } from '../../services/desktopBridge';

interface OfficeEngineInstallModalProps {
  isOpen: boolean;
  downloadSizeMb: number;
  extractedSizeMb: number;
  isDownloading: boolean;
  progress: OfficeEngineDownloadProgress | null;
  errorMessage: string | null;
  onStartDownload: () => void;
  onCancelDownload: () => void;
  onClose: () => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function OfficeEngineInstallModal({
  isOpen,
  downloadSizeMb,
  extractedSizeMb,
  isDownloading,
  progress,
  errorMessage,
  onStartDownload,
  onCancelDownload,
  onClose,
}: OfficeEngineInstallModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const primaryBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (primaryBtnRef.current) {
      primaryBtnRef.current.focus();
    } else {
      dialogRef.current?.focus();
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
      if (event.key === 'Escape' && !isDownloading) {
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
  }, [isOpen, isDownloading, onClose]);

  if (!isOpen) {
    return null;
  }

  const percent = Math.max(0, Math.min(100, progress?.percent ?? 0));
  const isExtracting = progress?.stage === 'extracting' || progress?.stage === 'verifying';
  const isDone = progress?.stage === 'done';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={() => {
        if (!isDownloading) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="office-engine-modal-title"
        aria-describedby="office-engine-modal-desc"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-start gap-3">
            <div
              aria-hidden="true"
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-accent"
            >
              {isDone ? (
                <CheckCircle2 className="h-4 w-4 text-success" />
              ) : (
                <Download className="h-4 w-4" />
              )}
            </div>
            <div>
              <h2
                id="office-engine-modal-title"
                className="text-base font-semibold tracking-tight text-text"
              >
                Unduh Mesin Konversi Office
              </h2>
              <p
                id="office-engine-modal-desc"
                className="mt-1 text-xs leading-relaxed text-text-secondary"
              >
                Microsoft Office maupun LibreOffice tidak terdeteksi di perangkat ini. Unduh
                komponen mesin tambahan agar konversi Word, Excel, dan PowerPoint ↔ PDF dapat
                berjalan langsung di Leaf PDF.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isDownloading}
            onClick={onClose}
            aria-label="Tutup dialog"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-hover hover:text-text disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-3.5 px-5 py-4">
          {/* Size & One-time Offline Guarantee */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-border bg-base p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-text-muted">
                <Download className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>Ukuran Unduhan</span>
              </div>
              <p className="mt-1 font-mono-tabular text-sm font-semibold text-text">
                ~{downloadSizeMb} MB
              </p>
            </div>

            <div className="rounded-lg border border-border bg-base p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-text-muted">
                <HardDrive className="h-3.5 w-3.5 text-text-secondary" aria-hidden="true" />
                <span>Ruang Disk</span>
              </div>
              <p className="mt-1 font-mono-tabular text-sm font-semibold text-text">
                ~{extractedSizeMb} MB
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg border border-accent/25 bg-[var(--accent-soft)] p-3 text-xs leading-relaxed text-text-secondary">
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <p>
              <strong className="font-semibold text-text">
                Instalasi hanya dilakukan satu kali.
              </strong>{' '}
              Setelah selesai, seluruh fitur konversi Office ↔ PDF akan berjalan{' '}
              <strong className="font-semibold text-text">100% offline</strong> selamanya tanpa
              memerlukan koneksi internet lagi dan tanpa hak administrator.
            </p>
          </div>

          {/* Progress Bar while downloading / extracting */}
          {isDownloading && (
            <div className="space-y-2 rounded-lg border border-border bg-base p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-text">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
                  <span>{progress?.message ?? 'Menyiapkan unduhan...'}</span>
                </span>
                <span className="font-mono-tabular font-semibold text-accent">{percent}%</span>
              </div>

              <div
                role="progressbar"
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 w-full overflow-hidden rounded-full bg-surface-elevated"
              >
                <div
                  className="h-full rounded-full bg-accent transition-all duration-200"
                  style={{ width: `${Math.max(percent, isExtracting ? 90 : 3)}%` }}
                />
              </div>

              {progress && progress.totalBytes > 0 && !isExtracting && (
                <p className="font-mono-tabular text-[11px] text-text-muted">
                  {formatMb(progress.downloadedBytes)} / {formatMb(progress.totalBytes)}
                </p>
              )}
              {isExtracting && (
                <p className="text-[11px] text-text-muted">
                  Proses ekstraksi lokal dapat memakan waktu 20–60 detik. Mohon jangan menutup
                  aplikasi.
                </p>
              )}
            </div>
          )}

          {/* Error message */}
          {errorMessage && !isDownloading && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-error/40 bg-[var(--status-error-bg)] p-3 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col-reverse gap-2 border-t border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-end">
          {isDownloading ? (
            <Button
              variant="secondary"
              size="md"
              disabled={isExtracting}
              onClick={onCancelDownload}
              className="w-full sm:w-auto"
            >
              {isExtracting ? 'Sedang Mengekstrak...' : 'Batalkan Unduhan'}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                size="md"
                onClick={onClose}
                className="w-full sm:w-auto"
              >
                Nanti Saja
              </Button>
              <Button
                ref={primaryBtnRef}
                variant="primary"
                size="md"
                onClick={onStartDownload}
                className="w-full sm:w-auto"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>
                  {errorMessage
                    ? `Coba Unduh Lagi (~${downloadSizeMb} MB)`
                    : `Unduh & Pasang (~${downloadSizeMb} MB)`}
                </span>
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
