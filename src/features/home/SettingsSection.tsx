import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '../../components';
import type { AppSettings, DefaultZoomPreference } from '../../services/settings';

interface SettingsSectionProps {
  settings: AppSettings;
  recentCount: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClearHistory: () => void;
}

const ZOOM_OPTIONS: Array<{ value: DefaultZoomPreference; label: string; description: string }> = [
  {
    value: 'fit-width',
    label: 'Muat lebar',
    description: 'Menyesuaikan halaman dengan lebar area kerja.',
  },
  {
    value: 'fit-page',
    label: 'Muat satu halaman',
    description: 'Menampilkan seluruh halaman sekaligus dalam tampilan.',
  },
];

export function SettingsSection({
  settings,
  recentCount,
  onUpdateSettings,
  onClearHistory,
}: SettingsSectionProps) {
  const [isConfirmClearOpen, setIsConfirmClearOpen] = useState(false);
  const confirmDialogRef = useRef<HTMLDivElement | null>(null);
  const confirmCancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isConfirmClearOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    confirmCancelBtnRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsConfirmClearOpen(false);
        return;
      }

      if (event.key === 'Tab' && confirmDialogRef.current) {
        const focusable = Array.from(
          confirmDialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey) {
          if (
            document.activeElement === first ||
            !confirmDialogRef.current.contains(document.activeElement)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (
            document.activeElement === last ||
            !confirmDialogRef.current.contains(document.activeElement)
          ) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isConfirmClearOpen]);

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
          Pengaturan
        </h1>
        <p className="mt-1 text-[12px] text-text-secondary">
          Atur preferensi tampilan dokumen dan penyimpanan riwayat lokal di perangkat Anda.
        </p>
      </div>

      {/* Viewer display preferences */}
      <section
        aria-labelledby="settings-viewer-heading"
        className="space-y-4 rounded-lg border border-border bg-surface p-5"
      >
        <div className="space-y-1">
          <h2 id="settings-viewer-heading" className="text-base font-semibold text-text">
            Tampilan dokumen
          </h2>
          <p className="text-xs text-text-secondary">
            Preferensi ini tersimpan lokal di perangkat Anda.
          </p>
        </div>

        <div className="space-y-2">
          <span className="block text-[13px] font-medium text-text">Zoom bawaan saat membuka PDF</span>
          <div role="group" aria-label="Zoom bawaan" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {ZOOM_OPTIONS.map((opt) => {
              const isSelected = settings.defaultZoomMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onUpdateSettings({ defaultZoomMode: opt.value })}
                  className={`flex min-h-[44px] flex-col items-start gap-0.5 rounded-md border p-3 text-left transition-colors duration-150 ${
                    isSelected
                      ? 'border-accent bg-surface-elevated text-text'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  <span className="text-[13px] font-medium text-text">{opt.label}</span>
                  <span className="text-xs text-text-secondary">{opt.description}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
          <div className="space-y-0.5">
            <label
              id="label-setting-open-annotation"
              htmlFor="setting-open-annotation"
              className="block text-sm font-medium text-text"
            >
              Buka panel anotasi saat memilih Edit PDF
            </label>
            <p className="text-xs text-text-secondary">
              Langsung menampilkan panel alat teks, gambar, sorot, dan coretan.
            </p>
          </div>
          <button
            id="setting-open-annotation"
            type="button"
            role="switch"
            aria-labelledby="label-setting-open-annotation"
            aria-checked={settings.openAnnotationPanelOnEdit}
            onClick={() =>
              onUpdateSettings({ openAnnotationPanelOnEdit: !settings.openAnnotationPanelOnEdit })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-md border transition-colors duration-150 ${
              settings.openAnnotationPanelOnEdit
                ? 'border-accent bg-accent'
                : 'border-border-control bg-base'
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-4 w-4 rounded-sm transition-transform duration-150 ${
                settings.openAnnotationPanelOnEdit
                  ? 'translate-x-5 bg-accent-ink'
                  : 'translate-x-1 bg-text-secondary'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Local history preferences */}
      <section
        aria-labelledby="settings-storage-heading"
        className="space-y-4 rounded-lg border border-border bg-surface p-5"
      >
        <div className="space-y-1">
          <h2 id="settings-storage-heading" className="text-base font-semibold text-text">
            Riwayat & penyimpanan lokal
          </h2>
          <p className="text-xs text-text-secondary">
            Semua file diproses di perangkat tanpa dikirim ke server.
          </p>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <label
              id="label-setting-store-copies"
              htmlFor="setting-store-copies"
              className="block text-sm font-medium text-text"
            >
              Simpan salinan lokal untuk buka cepat
            </label>
            <p className="text-xs text-text-secondary">
              Menyimpan salinan PDF hingga 25 MB di penyimpanan lokal agar baris di File Terbaru
              bisa dibuka langsung.
            </p>
          </div>
          <button
            id="setting-store-copies"
            type="button"
            role="switch"
            aria-labelledby="label-setting-store-copies"
            aria-checked={settings.storeRecentCopies}
            onClick={() => onUpdateSettings({ storeRecentCopies: !settings.storeRecentCopies })}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-md border transition-colors duration-150 ${
              settings.storeRecentCopies
                ? 'border-accent bg-accent'
                : 'border-border-control bg-base'
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-4 w-4 rounded-sm transition-transform duration-150 ${
                settings.storeRecentCopies
                  ? 'translate-x-5 bg-accent-ink'
                  : 'translate-x-1 bg-text-secondary'
              }`}
            />
          </button>
        </div>

        <div className="flex flex-col items-start justify-between gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-text">Daftar file terbaru</p>
            <p className="font-mono-tabular text-xs text-text-secondary">
              {recentCount} file tersimpan di riwayat lokal
            </p>
          </div>

          <Button
            variant="danger"
            size="md"
            disabled={recentCount === 0}
            onClick={() => setIsConfirmClearOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Hapus Semua Riwayat</span>
          </Button>
        </div>
      </section>

      {isConfirmClearOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setIsConfirmClearOpen(false);
          }}
        >
          <div
            ref={confirmDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-clear-history-title"
            className="w-full max-w-sm rounded-lg border border-border bg-surface-elevated p-5 shadow-floating"
          >
            <h3 id="settings-clear-history-title" className="text-sm font-semibold text-text">
              Hapus semua riwayat file?
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
              Daftar file terbaru dan salinan lokal akan dihapus. File asli di perangkat Anda tidak
              akan terpengaruh.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                ref={confirmCancelBtnRef}
                variant="secondary"
                size="md"
                onClick={() => setIsConfirmClearOpen(false)}
              >
                Batal
              </Button>
              <Button
                variant="danger"
                size="md"
                onClick={() => {
                  setIsConfirmClearOpen(false);
                  onClearHistory();
                }}
              >
                Hapus Riwayat
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
