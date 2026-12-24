import { useEffect, useState } from 'react';
import { ArrowLeft, FileOutput, ImagePlus } from 'lucide-react';
import { UnsavedChangesModal } from '../../components';
import type { OpenedPdfDocument } from '../home';
import { ImageToPdfPanel } from './ImageToPdfPanel.tsx';
import { PdfToImagePanel } from './PdfToImagePanel.tsx';
import type { ConvertDirection } from './types.ts';

interface ConvertViewProps {
  initialDirection?: ConvertDirection;
  onBack: () => void;
  onOpenConvertedDocument: (doc: OpenedPdfDocument) => void;
}

export function ConvertView({
  initialDirection = 'image-to-pdf',
  onBack,
  onOpenConvertedDocument,
}: ConvertViewProps) {
  const [direction, setDirection] = useState<ConvertDirection>(initialDirection);
  const [isDirty, setIsDirty] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  function runWithDirtyGuard(action: () => void) {
    if (isBusy) return;
    if (isDirty) {
      setPendingAction(() => action);
      return;
    }
    action();
  }

  function handleSwitchDirection(next: ConvertDirection) {
    if (next === direction || isBusy) return;
    runWithDirtyGuard(() => {
      setIsDirty(false);
      setDirection(next);
    });
  }

  return (
    <div className="flex min-h-screen flex-col bg-base text-text">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-base/95 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => runWithDirtyGuard(onBack)}
              disabled={isBusy}
              aria-label="Kembali ke beranda"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-50 sm:h-9 sm:w-9"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-semibold tracking-tight text-text">
                  Konversi Gambar ↔ PDF
                </h1>
                {isDirty && (
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded bg-accent/15 px-1.5 py-0.5 text-[11px] font-medium text-accent">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
                    Belum disimpan
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-text-secondary">
                {direction === 'image-to-pdf'
                  ? 'Gabungkan gambar PNG, JPG, atau WebP menjadi file PDF offline'
                  : 'Ekspor halaman PDF menjadi gambar PNG atau JPEG satuan maupun batch'}
              </p>
            </div>
          </div>

          {/* Mode Switcher */}
          <div
            role="tablist"
            aria-label="Arah konversi"
            className="grid shrink-0 grid-cols-2 rounded-xl border border-border bg-surface p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={direction === 'image-to-pdf'}
              disabled={isBusy}
              onClick={() => handleSwitchDirection('image-to-pdf')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors ${
                direction === 'image-to-pdf'
                  ? 'bg-accent text-accent-ink'
                  : 'text-text-secondary hover:text-text'
              }`}
            >
              <ImagePlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Gambar ke PDF</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={direction === 'pdf-to-image'}
              disabled={isBusy}
              onClick={() => handleSwitchDirection('pdf-to-image')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors ${
                direction === 'pdf-to-image'
                  ? 'bg-accent text-accent-ink'
                  : 'text-text-secondary hover:text-text'
              }`}
            >
              <FileOutput className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>PDF ke Gambar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-6 sm:px-8 sm:py-8">
        {direction === 'image-to-pdf' ? (
          <ImageToPdfPanel
            onOpenConvertedDocument={onOpenConvertedDocument}
            onDirtyChange={setIsDirty}
            onBusyChange={setIsBusy}
          />
        ) : (
          <PdfToImagePanel
            onDirtyChange={setIsDirty}
            onBusyChange={setIsBusy}
          />
        )}
      </main>

      <UnsavedChangesModal
        isOpen={pendingAction !== null}
        title="Konversi belum disimpan"
        description="Daftar gambar yang dipilih belum dikonversi dan disimpan ke PDF. Yakin ingin melanjutkan?"
        summary="Perubahan antrean gambar akan dibersihkan"
        canSave={false}
        onCancel={() => setPendingAction(null)}
        onDiscard={() => {
          const action = pendingAction;
          setPendingAction(null);
          setIsDirty(false);
          action?.();
        }}
      />
    </div>
  );
}
