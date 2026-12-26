import { AlertCircle, ImagePlus, Stamp, Trash2, Type } from 'lucide-react';
import { Button } from '../../components';
import {
  resolveWatermarkTargetPages,
  type PdfWatermarkConfig,
  type TextFontFamily,
  type WatermarkKind,
  type WatermarkPageMode,
  type WatermarkPosition,
} from '../../services/pdf';

interface WatermarkSettingsSectionProps {
  watermark: PdfWatermarkConfig | null;
  totalPages: number;
  onAddTextWatermark: () => void;
  onPickWatermarkImage: () => void;
  onUpdateWatermark: (patch: Partial<PdfWatermarkConfig>) => void;
  onRemoveWatermark: () => void;
}

const WATERMARK_COLORS = [
  { hex: '#6B7280', label: 'Abu-abu' },
  { hex: '#111315', label: 'Hitam' },
  { hex: '#DC2626', label: 'Merah' },
  { hex: '#2563EB', label: 'Biru' },
  { hex: '#15803D', label: 'Hijau' },
  { hex: '#FFFFFF', label: 'Putih' },
];

const FONT_FAMILIES: Array<{ value: TextFontFamily; label: string }> = [
  { value: 'sans', label: 'Sans' },
  { value: 'serif', label: 'Serif' },
  { value: 'mono', label: 'Mono' },
];

const ROTATION_PRESETS = [-45, 0, 45] as const;

const POSITION_OPTIONS: Array<{ value: WatermarkPosition; label: string }> = [
  { value: 'center', label: 'Tengah' },
  { value: 'tile', label: 'Berulang' },
];

const PAGE_MODE_OPTIONS: Array<{ value: WatermarkPageMode; label: string }> = [
  { value: 'all', label: 'Semua' },
  { value: 'odd', label: 'Ganjil' },
  { value: 'even', label: 'Genap' },
  { value: 'range', label: 'Rentang' },
];

export function WatermarkSettingsSection({
  watermark,
  totalPages,
  onAddTextWatermark,
  onPickWatermarkImage,
  onUpdateWatermark,
  onRemoveWatermark,
}: WatermarkSettingsSectionProps) {
  if (!watermark) {
    return (
      <section aria-label="Pengaturan watermark" className="space-y-3">
        <div className="rounded-lg border border-border bg-base p-4">
          <div className="flex items-start gap-2.5">
            <Stamp className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-text">Belum ada watermark</p>
              <p className="text-xs leading-relaxed text-text-secondary">
                Tambahkan watermark teks atau gambar secara lokal. Watermark hanya diterapkan saat
                Anda mengaktifkannya di sini.
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <Button
            variant="primary"
            onClick={onAddTextWatermark}
            className="min-h-[38px] w-full text-[13px]"
          >
            <Type className="h-4 w-4" aria-hidden="true" />
            <span>Tambah Watermark Teks</span>
          </Button>
          <Button
            variant="secondary"
            onClick={onPickWatermarkImage}
            className="min-h-[38px] w-full text-[13px]"
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            <span>Tambah Watermark Gambar</span>
          </Button>
        </div>
      </section>
    );
  }

  const targetResolution = resolveWatermarkTargetPages(
    watermark.pageMode,
    watermark.pageRange,
    totalPages,
  );

  function handleKindChange(kind: WatermarkKind) {
    if (!watermark || watermark.kind === kind) return;
    onUpdateWatermark({ kind });
  }

  return (
    <section aria-label="Pengaturan watermark" className="space-y-4">
      {/* Kind toggle: Teks / Gambar */}
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-text-secondary">Jenis Watermark</span>
        <div role="group" aria-label="Jenis watermark" className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            aria-pressed={watermark.kind === 'text'}
            onClick={() => handleKindChange('text')}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-md border px-2 text-[13px] font-medium transition-colors duration-150 ${
              watermark.kind === 'text'
                ? 'border-accent bg-surface-elevated text-accent'
                : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
            }`}
          >
            <Type className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Teks</span>
          </button>
          <button
            type="button"
            aria-pressed={watermark.kind === 'image'}
            onClick={() => handleKindChange('image')}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-md border px-2 text-[13px] font-medium transition-colors duration-150 ${
              watermark.kind === 'image'
                ? 'border-accent bg-surface-elevated text-accent'
                : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
            }`}
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Gambar</span>
          </button>
        </div>
      </div>

      {/* Text-specific controls */}
      {watermark.kind === 'text' && (
        <>
          <div className="space-y-1.5">
            <label
              htmlFor="wm-text-content"
              className="block text-xs font-medium text-text-secondary"
            >
              Isi Teks
            </label>
            <textarea
              id="wm-text-content"
              rows={2}
              value={watermark.text}
              placeholder="Contoh: RAHASIA atau DRAF"
              onChange={(event) => onUpdateWatermark({ text: event.target.value })}
              className="w-full rounded-md border border-border-control bg-base px-2.5 py-2 text-sm text-text placeholder:text-text-secondary focus:border-accent"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-text-secondary">Font</span>
            <div role="group" aria-label="Jenis font watermark" className="grid grid-cols-3 gap-1.5">
              {FONT_FAMILIES.map((opt) => {
                const isActive = watermark.fontFamily === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onUpdateWatermark({ fontFamily: opt.value })}
                    className={`min-h-[36px] rounded-md border px-2 text-[13px] font-medium transition-colors duration-150 ${
                      isActive
                        ? 'border-accent bg-surface-elevated text-accent'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-text-secondary">Warna</span>
            <div className="flex flex-wrap gap-2">
              {WATERMARK_COLORS.map((swatch) => {
                const active = watermark.color.toLowerCase() === swatch.hex.toLowerCase();
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    aria-label={`Warna watermark ${swatch.label}`}
                    aria-pressed={active}
                    onClick={() => onUpdateWatermark({ color: swatch.hex })}
                    style={{ backgroundColor: swatch.hex }}
                    className={`h-7 w-7 rounded-md border transition-transform duration-150 ${
                      active
                        ? 'scale-110 border-accent ring-2 ring-accent/50'
                        : 'border-border'
                    }`}
                  />
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Image-specific controls */}
      {watermark.kind === 'image' && (
        <div className="space-y-2.5">
          <Button
            variant="secondary"
            onClick={onPickWatermarkImage}
            className="min-h-[38px] w-full text-[13px]"
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            <span>{watermark.image ? 'Ganti Gambar Watermark' : 'Pilih PNG / JPG'}</span>
          </Button>

          {watermark.image ? (
            <div className="space-y-1.5 rounded-lg border border-border bg-base p-2.5">
              <img
                src={watermark.image.previewUrl}
                alt={watermark.image.fileName}
                width={watermark.image.naturalWidth}
                height={watermark.image.naturalHeight}
                className="mx-auto max-h-20 w-auto rounded object-contain"
              />
              <p className="truncate text-center text-xs text-text-secondary">
                {watermark.image.fileName}
              </p>
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-text-secondary">
              Pilih file gambar PNG atau JPG untuk menampilkan watermark gambar.
            </p>
          )}
        </div>
      )}

      {/* Size */}
      {watermark.kind === 'text' ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-text-secondary">
            <label htmlFor="wm-text-size">Ukuran</label>
            <span className="font-mono-tabular text-text">{watermark.fontSize} pt</span>
          </div>
          <input
            id="wm-text-size"
            type="range"
            min={16}
            max={120}
            step={2}
            value={watermark.fontSize}
            onChange={(event) => onUpdateWatermark({ fontSize: Number(event.target.value) })}
            className="w-full accent-accent"
          />
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-text-secondary">
            <label htmlFor="wm-img-scale">Ukuran</label>
            <span className="font-mono-tabular text-text">
              {Math.round(watermark.imageScale * 100)}%
            </span>
          </div>
          <input
            id="wm-img-scale"
            type="range"
            min={10}
            max={90}
            step={5}
            value={Math.round(watermark.imageScale * 100)}
            onChange={(event) =>
              onUpdateWatermark({ imageScale: Number(event.target.value) / 100 })
            }
            className="w-full accent-accent"
          />
        </div>
      )}

      {/* Opacity */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-text-secondary">
          <label htmlFor="wm-opacity">Opasitas</label>
          <span className="font-mono-tabular text-text">
            {Math.round(watermark.opacity * 100)}%
          </span>
        </div>
        <input
          id="wm-opacity"
          type="range"
          min={5}
          max={100}
          step={5}
          value={Math.round(watermark.opacity * 100)}
          onChange={(event) => onUpdateWatermark({ opacity: Number(event.target.value) / 100 })}
          className="w-full accent-accent"
        />
      </div>

      {/* Rotation */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-text-secondary">
          <label htmlFor="wm-rotation">Rotasi</label>
          <span className="font-mono-tabular text-text">{watermark.rotation}°</span>
        </div>
        <input
          id="wm-rotation"
          type="range"
          min={-180}
          max={180}
          step={5}
          value={watermark.rotation}
          onChange={(event) => onUpdateWatermark({ rotation: Number(event.target.value) })}
          className="w-full accent-accent"
        />
        <div role="group" aria-label="Preset rotasi watermark" className="grid grid-cols-3 gap-1.5">
          {ROTATION_PRESETS.map((angle) => {
            const isActive = watermark.rotation === angle;
            return (
              <button
                key={angle}
                type="button"
                aria-pressed={isActive}
                onClick={() => onUpdateWatermark({ rotation: angle })}
                className={`min-h-[32px] rounded-md border font-mono-tabular text-xs font-medium transition-colors duration-150 ${
                  isActive
                    ? 'border-accent bg-surface-elevated text-accent'
                    : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                }`}
              >
                {angle}°
              </button>
            );
          })}
        </div>
      </div>

      {/* Position: Tengah / Tile */}
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-text-secondary">Posisi</span>
        <div role="group" aria-label="Posisi watermark" className="grid grid-cols-2 gap-1.5">
          {POSITION_OPTIONS.map((opt) => {
            const isActive = watermark.position === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => onUpdateWatermark({ position: opt.value })}
                className={`min-h-[36px] rounded-md border px-2 text-[13px] font-medium transition-colors duration-150 ${
                  isActive
                    ? 'border-accent bg-surface-elevated text-accent'
                    : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Target pages */}
      <div className="space-y-2 border-t border-border pt-3">
        <span className="block text-xs font-medium text-text-secondary">Halaman Target</span>
        <div role="group" aria-label="Pilihan halaman target" className="grid grid-cols-2 gap-1.5">
          {PAGE_MODE_OPTIONS.map((opt) => {
            const isActive = watermark.pageMode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => onUpdateWatermark({ pageMode: opt.value })}
                className={`min-h-[36px] rounded-md border px-2 text-[13px] font-medium transition-colors duration-150 ${
                  isActive
                    ? 'border-accent bg-surface-elevated text-accent'
                    : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {watermark.pageMode === 'range' && (
          <div className="space-y-1">
            <label htmlFor="wm-page-range" className="block text-xs text-text-secondary">
              Rentang halaman (1–{totalPages})
            </label>
            <input
              id="wm-page-range"
              type="text"
              value={watermark.pageRange}
              placeholder={`Contoh: 1-${Math.min(3, totalPages)}, ${totalPages}`}
              onChange={(event) => onUpdateWatermark({ pageRange: event.target.value })}
              className="w-full rounded-md border border-border-control bg-base px-2.5 py-2 font-mono-tabular text-xs text-text placeholder:font-sans placeholder:text-text-secondary focus:border-accent"
            />
          </div>
        )}

        {!targetResolution.ok ? (
          <div
            role="alert"
            className="flex items-start gap-1.5 rounded-md border border-error/30 bg-error/10 px-2.5 py-2 text-xs text-error"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{targetResolution.message}</span>
          </div>
        ) : targetResolution.notice ? (
          <p className="text-xs text-text-secondary">{targetResolution.notice}</p>
        ) : (
          <p className="font-mono-tabular text-xs text-text-secondary">
            Diterapkan ke {targetResolution.pages.length} dari {totalPages} halaman
          </p>
        )}
      </div>

      {/* Remove watermark */}
      <div className="border-t border-border pt-3">
        <button
          type="button"
          onClick={onRemoveWatermark}
          className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-md border border-error/40 bg-error/10 px-3 text-[13px] font-medium text-error transition-colors duration-150 hover:bg-error/20"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Hapus Watermark</span>
        </button>
      </div>
    </section>
  );
}
