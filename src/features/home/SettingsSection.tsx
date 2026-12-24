import { Trash2 } from 'lucide-react';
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
  return (
    <div className="max-w-2xl space-y-6">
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
            Preferensi ini tersimpan lokal di browser perangkat kamu.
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
            <label htmlFor="setting-open-annotation" className="block text-sm font-medium text-text">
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
            aria-checked={settings.openAnnotationPanelOnEdit}
            onClick={() =>
              onUpdateSettings({ openAnnotationPanelOnEdit: !settings.openAnnotationPanelOnEdit })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-md border transition-colors duration-150 ${
              settings.openAnnotationPanelOnEdit
                ? 'border-accent bg-accent'
                : 'border-border bg-base'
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
            <label htmlFor="setting-store-copies" className="block text-sm font-medium text-text">
              Simpan salinan lokal untuk buka cepat
            </label>
            <p className="text-xs text-text-secondary">
              Menyimpan salinan PDF hingga 25 MB di IndexedDB agar baris di File terakhir bisa
              dibuka langsung.
            </p>
          </div>
          <button
            id="setting-store-copies"
            type="button"
            role="switch"
            aria-checked={settings.storeRecentCopies}
            onClick={() => onUpdateSettings({ storeRecentCopies: !settings.storeRecentCopies })}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-md border transition-colors duration-150 ${
              settings.storeRecentCopies ? 'border-accent bg-accent' : 'border-border bg-base'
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
            <p className="text-sm font-medium text-text">Daftar file terakhir</p>
            <p className="font-mono-tabular text-xs text-text-secondary">
              {recentCount} file tersimpan di riwayat lokal
            </p>
          </div>

          <button
            type="button"
            disabled={recentCount === 0}
            onClick={onClearHistory}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-error/40 bg-error/10 px-3 text-[13px] font-medium text-error transition-colors duration-150 hover:bg-error/20 disabled:opacity-45"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Hapus semua riwayat</span>
          </button>
        </div>
      </section>
    </div>
  );
}
