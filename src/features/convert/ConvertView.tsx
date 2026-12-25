import { useEffect, useState } from 'react';
import { ArrowLeft, FileOutput, FileSpreadsheet, ImagePlus } from 'lucide-react';
import { UnsavedChangesModal } from '../../components';
import type { OpenedPdfDocument } from '../home';
import { ImageToPdfPanel } from './ImageToPdfPanel.tsx';
import { OfficeConvertPanel } from './OfficeConvertPanel.tsx';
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
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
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
                  Konversi Dokumen
                </h1>
                {isDirty && (
                  <span className="inline-flex shrink-0 items-center rounded-md border border-accent/40 bg-accent/15 px-1.5 py-0.5 text-xs font-medium text-accent">
                    Belum disimpan
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-text-secondary">
                {direction === 'image-to-pdf'
                  ? 'Gabungkan gambar PNG, JPG, atau WebP menjadi file PDF offline'
                  : direction === 'pdf-to-image'
                    ? 'Ekspor halaman PDF menjadi gambar PNG atau JPEG satuan maupun batch'
                    : 'Bridge konversi dua arah PDF ↔ Office (DOCX, XLSX, PPTX) untuk mode desktop'}
              </p>
            </div>
          </div>

          {/* Mode Switcher */}
          <div
            role="tablist"
            aria-label="Arah konversi"
            className="grid shrink-0 grid-cols-3 rounded-lg border border-border bg-base p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={direction === 'image-to-pdf'}
              disabled={isBusy}
              onClick={() => handleSwitchDirection('image-to-pdf')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 ${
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
              className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 ${
                direction === 'pdf-to-image'
                  ? 'bg-accent text-accent-ink'
                  : 'text-text-secondary hover:text-text'
              }`}
            >
              <FileOutput className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>PDF ke Gambar</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={direction === 'pdf-office'}
              disabled={isBusy}
              onClick={() => handleSwitchDirection('pdf-office')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 ${
                direction === 'pdf-office'
                  ? 'bg-accent text-accent-ink'
                  : 'text-text-secondary hover:text-text'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>PDF ↔ Office</span>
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
        ) : direction === 'pdf-to-image' ? (
          <PdfToImagePanel
            onDirtyChange={setIsDirty}
            onBusyChange={setIsBusy}
          />
        ) : (
          <OfficeConvertPanel
            onSwitchToImageToPdf={() => handleSwitchDirection('image-to-pdf')}
            onSwitchToPdfToImage={() => handleSwitchDirection('pdf-to-image')}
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
