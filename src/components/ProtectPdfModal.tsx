import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, Loader2, Lock, X } from 'lucide-react';
import {
  buildProtectedPdfFileName,
  protectPdfDocument,
  runPdfExportPipeline,
  type ExportProgress,
} from '../services/pdf';
import { Button } from './Button.tsx';

interface ProtectPdfModalProps {
  isOpen: boolean;
  sourceName: string;
  getSourceBytes: () => Promise<Uint8Array>;
  onClose: () => void;
  onSuccess?: (result: { fileName: string; byteLength: number }) => void;
}

export function ProtectPdfModal({
  isOpen,
  sourceName,
  getSourceBytes,
  onClose,
  onSuccess,
}: ProtectPdfModalProps) {
  const defaultFileName = buildProtectedPdfFileName(sourceName);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fileName, setFileName] = useState(defaultFileName);
  const [allowPrinting, setAllowPrinting] = useState(true);
  const [allowCopying, setAllowCopying] = useState(true);
  const [allowModifying, setAllowModifying] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    passwordInputRef.current?.focus();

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
      if (event.key === 'Escape' && !isProcessing) {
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
  }, [isOpen, isProcessing, onClose]);

  if (!isOpen) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isProcessing) return;

    if (!password) {
      setErrorMessage('Masukkan kata sandi untuk mengunci dokumen PDF.');
      return;
    }
    if (password.length < 4) {
      setErrorMessage('Kata sandi minimal 4 karakter.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    setIsProcessing(true);
    setErrorMessage(null);
    setProgress(null);

    try {
      const exported = await runPdfExportPipeline({
        fileName,
        fallbackFileName: defaultFileName,
        build: async (reportProgress) => {
          reportProgress(18, 'Menyiapkan dokumen sumber...');
          const plainBytes = await getSourceBytes();
          const protectedResult = await protectPdfDocument(
            { name: sourceName, data: plainBytes },
            {
              userPassword: password,
              ownerPassword: password,
              permissions: {
                allowPrinting,
                allowCopying,
                allowModifying,
              },
            },
            reportProgress,
          );
          return protectedResult.data;
        },
        onProgress: setProgress,
      });

      onSuccess?.({ fileName: exported.fileName, byteLength: exported.byteLength });
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Gagal mengunci dokumen PDF. Pastikan file sumber valid.',
      );
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={() => {
        if (!isProcessing) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="protect-pdf-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent"
            >
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="protect-pdf-modal-title"
                className="text-base font-semibold tracking-tight text-text"
              >
                Kunci PDF dengan Kata Sandi
              </h2>
              <p className="text-xs text-text-secondary">
                Enkripsi AES-256 lokal. File asli tidak akan diubah.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isProcessing}
            onClick={onClose}
            aria-label="Tutup dialog kunci PDF"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4 px-5 py-4">
          <div className="rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs">
            <span className="text-text-secondary">Dokumen sumber: </span>
            <span className="font-mono-tabular text-text">{sourceName}</span>
          </div>

          {/* Password */}
          <div className="space-y-1.5">
            <label
              htmlFor="protect-pdf-password"
              className="block text-xs font-medium text-text-secondary"
            >
              Kata sandi buka dokumen
            </label>
            <div className="relative">
              <input
                ref={passwordInputRef}
                id="protect-pdf-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                disabled={isProcessing}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setErrorMessage(null);
                }}
                placeholder="Minimal 4 karakter"
                autoComplete="new-password"
                className="h-9 w-full rounded-md border border-border-control bg-base pr-10 pl-3 text-sm text-text placeholder:text-text-muted focus:border-accent disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                className="absolute top-1/2 right-1.5 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-text-secondary hover:bg-surface-elevated hover:text-text"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Confirm Password */}
          <div className="space-y-1.5">
            <label
              htmlFor="protect-pdf-confirm"
              className="block text-xs font-medium text-text-secondary"
            >
              Konfirmasi kata sandi
            </label>
            <input
              id="protect-pdf-confirm"
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              disabled={isProcessing}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setErrorMessage(null);
              }}
              placeholder="Ulangi kata sandi"
              autoComplete="new-password"
              className="h-9 w-full rounded-md border border-border-control bg-base px-3 text-sm text-text placeholder:text-text-muted focus:border-accent disabled:opacity-60"
            />
          </div>

          {/* Permissions */}
          <fieldset className="space-y-2 rounded-lg border border-border bg-surface p-3">
            <legend className="px-1 text-xs font-medium text-text-secondary">
              Izin setelah dibuka
            </legend>
            <label className="flex items-center gap-2 text-xs text-text">
              <input
                type="checkbox"
                checked={allowPrinting}
                disabled={isProcessing}
                onChange={(event) => setAllowPrinting(event.target.checked)}
                className="h-4 w-4 rounded border-border-control accent-accent"
              />
              <span>Izinkan mencetak dokumen</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-text">
              <input
                type="checkbox"
                checked={allowCopying}
                disabled={isProcessing}
                onChange={(event) => setAllowCopying(event.target.checked)}
                className="h-4 w-4 rounded border-border-control accent-accent"
              />
              <span>Izinkan menyalin teks & gambar</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-text">
              <input
                type="checkbox"
                checked={allowModifying}
                disabled={isProcessing}
                onChange={(event) => setAllowModifying(event.target.checked)}
                className="h-4 w-4 rounded border-border-control accent-accent"
              />
              <span>Izinkan modifikasi dokumen</span>
            </label>
          </fieldset>

          {/* Output file name */}
          <div className="space-y-1.5">
            <label
              htmlFor="protect-pdf-filename"
              className="block text-xs font-medium text-text-secondary"
            >
              Nama file output
            </label>
            <input
              id="protect-pdf-filename"
              type="text"
              value={fileName}
              disabled={isProcessing}
              onChange={(event) => setFileName(event.target.value)}
              placeholder={defaultFileName}
              className="h-9 w-full rounded-md border border-border-control bg-base px-3 font-mono-tabular text-sm text-text placeholder:text-text-muted focus:border-accent disabled:opacity-60"
            />
          </div>

          {isProcessing && progress && (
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
              disabled={isProcessing}
              onClick={onClose}
              className="w-full sm:w-auto"
            >
              Batal
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={isProcessing}
              className="w-full sm:w-auto"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Mengunci...</span>
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  <span>Kunci & Simpan PDF</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
