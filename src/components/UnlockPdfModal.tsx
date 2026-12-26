import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Download, Eye, EyeOff, KeyRound, Loader2, Unlock, X } from 'lucide-react';
import {
  buildUnlockedPdfFileName,
  inspectPdfBytes,
  runPdfExportPipeline,
  unlockPdfDocument,
} from '../services/pdf';
import { Button } from './Button.tsx';

export interface UnlockedPdfPayload {
  name: string;
  size: number;
  numPages: number;
  title?: string;
  data: Uint8Array;
  savedUnlockedCopyName?: string;
}

interface UnlockPdfModalProps {
  isOpen: boolean;
  fileName: string;
  fileData: Uint8Array;
  onClose: () => void;
  onUnlocked: (doc: UnlockedPdfPayload) => void;
}

export function UnlockPdfModal({
  isOpen,
  fileName,
  fileData,
  onClose,
  onUnlocked,
}: UnlockPdfModalProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [activeAction, setActiveAction] = useState<'open' | 'save' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();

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
      if (event.key === 'Escape' && !isUnlocking) {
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
  }, [isOpen, isUnlocking, onClose]);

  if (!isOpen) {
    return null;
  }

  async function executeUnlock(saveCopy: boolean) {
    if (isUnlocking) return;
    if (!password) {
      setErrorMessage('Masukkan kata sandi dokumen PDF terlebih dahulu.');
      return;
    }

    setIsUnlocking(true);
    setActiveAction(saveCopy ? 'save' : 'open');
    setErrorMessage(null);

    try {
      const unlocked = await unlockPdfDocument({ name: fileName, data: fileData }, password);
      const info = await inspectPdfBytes(unlocked.data);

      let savedUnlockedCopyName: string | undefined;
      if (saveCopy) {
        const defaultUnlockedName = buildUnlockedPdfFileName(fileName);
        const exported = await runPdfExportPipeline({
          fileName: defaultUnlockedName,
          fallbackFileName: defaultUnlockedName,
          build: async () => unlocked.data,
        });
        savedUnlockedCopyName = exported.fileName;
      }

      onUnlocked({
        name: savedUnlockedCopyName ?? fileName,
        size: unlocked.data.byteLength,
        numPages: info.numPages,
        title: info.title,
        data: unlocked.data,
        savedUnlockedCopyName,
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Kata sandi salah atau dokumen tidak dapat dibuka.',
      );
    } finally {
      setIsUnlocking(false);
      setActiveAction(null);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeUnlock(false);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={() => {
        if (!isUnlocking) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="unlock-pdf-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent"
            >
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="unlock-pdf-modal-title"
                className="text-base font-semibold tracking-tight text-text"
              >
                PDF Dilindungi Kata Sandi
              </h2>
              <p className="text-xs text-text-secondary">
                Masukkan kata sandi untuk membuka atau menghilangkan kunci secara lokal.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isUnlocking}
            onClick={onClose}
            aria-label="Tutup dialog buka kunci PDF"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          <div className="rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs">
            <span className="text-text-secondary">File: </span>
            <span className="font-mono-tabular text-text">{fileName}</span>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="unlock-pdf-password"
              className="block text-xs font-medium text-text-secondary"
            >
              Kata sandi
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                id="unlock-pdf-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                disabled={isUnlocking}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setErrorMessage(null);
                }}
                placeholder="Masukkan kata sandi PDF..."
                autoComplete="current-password"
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

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-error/40 bg-error/10 px-3 py-2.5 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            <Button
              type="submit"
              variant="primary"
              disabled={isUnlocking}
              className="w-full"
            >
              {isUnlocking && activeAction === 'open' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Membuka kunci...</span>
                </>
              ) : (
                <>
                  <Unlock className="h-4 w-4" aria-hidden="true" />
                  <span>Buka Dokumen</span>
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="secondary"
              disabled={isUnlocking}
              onClick={() => void executeUnlock(true)}
              className="w-full"
            >
              {isUnlocking && activeAction === 'save' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Menyimpan salinan tanpa kunci...</span>
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Buka & Simpan Salinan Tanpa Kata Sandi</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
