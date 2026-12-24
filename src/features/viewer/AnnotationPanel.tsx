import { useEffect } from 'react';
import {
  Download,
  Highlighter,
  ImagePlus,
  Loader2,
  MousePointer2,
  PenTool,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import type { PdfAnnotation } from '../../services/pdf';
import type {
  AnnotationTool,
  AnnotationToolSettings,
  StagedImageAsset,
} from './PageAnnotationOverlay.tsx';

interface AnnotationPanelProps {
  isOpen: boolean;
  currentPage: number;
  activeTool: AnnotationTool;
  toolSettings: AnnotationToolSettings;
  stagedImage: StagedImageAsset | null;
  annotations: PdfAnnotation[];
  currentPageAnnotations: PdfAnnotation[];
  selectedAnnotation: PdfAnnotation | null;
  hasChanges: boolean;
  isSaving: boolean;
  onClose: () => void;
  onSelectTool: (tool: AnnotationTool) => void;
  onUpdateToolSettings: (patch: Partial<AnnotationToolSettings>) => void;
  onPickImage: () => void;
  onInsertStagedImageOnCurrentPage: () => void;
  onSelectAnnotation: (id: string | null) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onSavePdf: () => void;
}

const TEXT_DRAW_COLORS = [
  { hex: '#111315', label: 'Hitam' },
  { hex: '#DC2626', label: 'Merah' },
  { hex: '#2563EB', label: 'Biru' },
  { hex: '#15803D', label: 'Hijau' },
  { hex: '#FFFFFF', label: 'Putih' },
];

const HIGHLIGHT_COLORS = [
  { hex: '#FACC15', label: 'Kuning' },
  { hex: '#A3E635', label: 'Hijau' },
  { hex: '#38BDF8', label: 'Biru' },
  { hex: '#FB7185', label: 'Merah Muda' },
];

const TOOL_BUTTONS: Array<{
  id: AnnotationTool;
  label: string;
  icon: typeof MousePointer2;
}> = [
  { id: 'select', label: 'Pilih', icon: MousePointer2 },
  { id: 'text', label: 'Teks', icon: Type },
  { id: 'image', label: 'Gambar', icon: ImagePlus },
  { id: 'highlight', label: 'Highlight', icon: Highlighter },
  { id: 'draw', label: 'Coretan', icon: PenTool },
];

function getAnnotationLabel(ann: PdfAnnotation): string {
  switch (ann.type) {
    case 'text':
      return ann.text.trim() ? `Teks: ${ann.text.trim()}` : 'Teks kosong';
    case 'image':
      return `Gambar: ${ann.fileName}`;
    case 'highlight':
      return 'Highlight';
    case 'draw':
      return 'Coretan bebas';
  }
}

export function AnnotationPanel({
  isOpen,
  currentPage,
  activeTool,
  toolSettings,
  stagedImage,
  annotations,
  currentPageAnnotations,
  selectedAnnotation,
  hasChanges,
  isSaving,
  onClose,
  onSelectTool,
  onUpdateToolSettings,
  onPickImage,
  onInsertStagedImageOnCurrentPage,
  onSelectAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onSavePdf,
}: AnnotationPanelProps) {
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && window.innerWidth < 768) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const contextType =
    activeTool === 'select' && selectedAnnotation ? selectedAnnotation.type : activeTool;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-30 bg-black/60 md:hidden"
      />

      <aside
        id="pdf-annotation-panel"
        aria-label="Panel alat teks, gambar, dan anotasi"
        className="fixed inset-y-0 right-0 z-40 flex w-72 shrink-0 flex-col border-l border-border bg-surface md:static md:z-auto"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h2 className="text-xs font-semibold text-text">Alat Anotasi</h2>
            <p className="text-[11px] text-text-secondary">Halaman {currentPage}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel anotasi"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-elevated hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-4">
          {/* Tool Selector */}
          <section aria-label="Pilih alat anotasi" className="space-y-2">
            <span className="block text-[11px] font-medium text-text-secondary">Mode Alat</span>
            <div className="grid grid-cols-2 gap-1.5">
              {TOOL_BUTTONS.map((tool) => {
                const Icon = tool.icon;
                const isActive = activeTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onSelectTool(tool.id)}
                    className={`flex min-h-[42px] items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                      isActive
                        ? 'border-accent bg-accent/10 text-text'
                        : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                    }`}
                  >
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-accent' : ''}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{tool.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Contextual Properties */}
          <section
            aria-label="Pengaturan properti anotasi"
            className="space-y-3 rounded-xl border border-border bg-base/60 p-3.5"
          >
            {contextType === 'select' && (
              <p className="text-xs leading-relaxed text-text-secondary">
                Pilih alat di atas untuk menambahkan teks, gambar, highlight, atau coretan. Klik
                elemen di halaman untuk memilih atau menyeret posisinya.
              </p>
            )}

            {contextType === 'text' && (
              <div className="space-y-3">
                <p className="text-xs text-text-secondary">
                  {selectedAnnotation?.type === 'text'
                    ? 'Edit teks terpilih di bawah ini atau seret di halaman.'
                    : 'Klik di mana saja pada halaman untuk menempatkan teks baru.'}
                </p>

                {selectedAnnotation?.type === 'text' && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ann-text-content"
                      className="block text-[11px] font-medium text-text-secondary"
                    >
                      Isi Teks
                    </label>
                    <textarea
                      id="ann-text-content"
                      rows={3}
                      value={selectedAnnotation.text}
                      onChange={(event) =>
                        onUpdateAnnotation(selectedAnnotation.id, { text: event.target.value })
                      }
                      className="w-full rounded-lg border border-border bg-surface px-2.5 py-2 text-xs text-text focus:border-accent"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-text-secondary">
                    <label htmlFor="ann-text-size">Ukuran Font</label>
                    <span className="font-mono-tabular text-text">
                      {selectedAnnotation?.type === 'text'
                        ? selectedAnnotation.fontSize
                        : toolSettings.textSize}{' '}
                      pt
                    </span>
                  </div>
                  <input
                    id="ann-text-size"
                    type="range"
                    min={10}
                    max={48}
                    step={1}
                    value={
                      selectedAnnotation?.type === 'text'
                        ? selectedAnnotation.fontSize
                        : toolSettings.textSize
                    }
                    onChange={(event) => {
                      const nextSize = Number(event.target.value);
                      if (selectedAnnotation?.type === 'text') {
                        onUpdateAnnotation(selectedAnnotation.id, { fontSize: nextSize });
                      } else {
                        onUpdateToolSettings({ textSize: nextSize });
                      }
                    }}
                    className="w-full accent-accent"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-text-secondary">Warna</span>
                  <div className="flex flex-wrap gap-2">
                    {TEXT_DRAW_COLORS.map((swatch) => {
                      const currentColor =
                        selectedAnnotation?.type === 'text'
                          ? selectedAnnotation.color
                          : toolSettings.textColor;
                      const active = currentColor.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.hex}
                          type="button"
                          aria-label={`Warna teks ${swatch.label}`}
                          aria-pressed={active}
                          onClick={() => {
                            if (selectedAnnotation?.type === 'text') {
                              onUpdateAnnotation(selectedAnnotation.id, { color: swatch.hex });
                            } else {
                              onUpdateToolSettings({ textColor: swatch.hex });
                            }
                          }}
                          style={{ backgroundColor: swatch.hex }}
                          className={`h-7 w-7 rounded-full border transition-transform ${
                            active
                              ? 'scale-110 border-accent ring-2 ring-accent/50'
                              : 'border-border'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {contextType === 'image' && (
              <div className="space-y-3">
                <p className="text-xs text-text-secondary">
                  {selectedAnnotation?.type === 'image'
                    ? 'Atur ukuran gambar terpilih atau seret di halaman.'
                    : 'Pilih gambar PNG/JPG lokal lalu klik halaman atau sisipkan langsung.'}
                </p>

                {selectedAnnotation?.type === 'image' ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-text-secondary">
                      <label htmlFor="ann-img-width">Lebar Gambar</label>
                      <span className="font-mono-tabular text-text">
                        {Math.round(selectedAnnotation.width * 100)}%
                      </span>
                    </div>
                    <input
                      id="ann-img-width"
                      type="range"
                      min={10}
                      max={90}
                      step={2}
                      value={Math.round(selectedAnnotation.width * 100)}
                      onChange={(event) => {
                        const nextW = Number(event.target.value) / 100;
                        const scaleRatio = nextW / Math.max(0.01, selectedAnnotation.width);
                        const nextH = Math.min(0.9, selectedAnnotation.height * scaleRatio);
                        onUpdateAnnotation(selectedAnnotation.id, {
                          width: nextW,
                          height: nextH,
                          x: Math.min(1 - nextW, selectedAnnotation.x),
                          y: Math.min(1 - nextH, selectedAnnotation.y),
                        });
                      }}
                      className="w-full accent-accent"
                    />
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <Button
                      variant={stagedImage ? 'secondary' : 'primary'}
                      onClick={onPickImage}
                      className="w-full text-xs"
                    >
                      <ImagePlus className="h-4 w-4" aria-hidden="true" />
                      <span>{stagedImage ? 'Ganti Gambar' : 'Pilih PNG / JPG'}</span>
                    </Button>

                    {stagedImage && (
                      <div className="space-y-2 rounded-lg border border-border bg-surface p-2.5">
                        <img
                          src={stagedImage.previewUrl}
                          alt={stagedImage.fileName}
                          className="mx-auto max-h-24 rounded object-contain"
                        />
                        <p className="truncate text-[11px] text-text-secondary">
                          {stagedImage.fileName}
                        </p>
                        <Button
                          variant="primary"
                          onClick={onInsertStagedImageOnCurrentPage}
                          className="min-h-[38px] w-full text-xs"
                        >
                          Sisipkan ke Halaman {currentPage}
                        </Button>
                        <p className="text-[11px] text-text-secondary">
                          Atau klik langsung posisi mana saja pada halaman PDF.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {contextType === 'highlight' && (
              <div className="space-y-3">
                <p className="text-xs text-text-secondary">
                  {selectedAnnotation?.type === 'highlight'
                    ? 'Seret highlight di halaman untuk memindahkan atau tarik sudut kanan bawah untuk mengubah ukuran.'
                    : 'Seret di area halaman untuk menandai bagian dengan highlight. Gunakan mode Pilih untuk menggeser.'}
                </p>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-text-secondary">
                    Warna Highlight
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {HIGHLIGHT_COLORS.map((swatch) => {
                      const currentColor =
                        selectedAnnotation?.type === 'highlight'
                          ? selectedAnnotation.color
                          : toolSettings.highlightColor;
                      const active = currentColor.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.hex}
                          type="button"
                          aria-label={`Warna highlight ${swatch.label}`}
                          aria-pressed={active}
                          onClick={() => {
                            if (selectedAnnotation?.type === 'highlight') {
                              onUpdateAnnotation(selectedAnnotation.id, { color: swatch.hex });
                            } else {
                              onUpdateToolSettings({ highlightColor: swatch.hex });
                            }
                          }}
                          style={{ backgroundColor: swatch.hex }}
                          className={`h-7 w-7 rounded-full border transition-transform ${
                            active
                              ? 'scale-110 border-accent ring-2 ring-accent/50'
                              : 'border-border'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-text-secondary">
                    <label htmlFor="ann-hl-opacity">Opasitas</label>
                    <span className="font-mono-tabular text-text">
                      {Math.round(
                        (selectedAnnotation?.type === 'highlight'
                          ? selectedAnnotation.opacity
                          : toolSettings.highlightOpacity) * 100,
                      )}
                      %
                    </span>
                  </div>
                  <input
                    id="ann-hl-opacity"
                    type="range"
                    min={20}
                    max={60}
                    step={5}
                    value={Math.round(
                      (selectedAnnotation?.type === 'highlight'
                        ? selectedAnnotation.opacity
                        : toolSettings.highlightOpacity) * 100,
                    )}
                    onChange={(event) => {
                      const nextOpacity = Number(event.target.value) / 100;
                      if (selectedAnnotation?.type === 'highlight') {
                        onUpdateAnnotation(selectedAnnotation.id, { opacity: nextOpacity });
                      } else {
                        onUpdateToolSettings({ highlightOpacity: nextOpacity });
                      }
                    }}
                    className="w-full accent-accent"
                  />
                </div>
              </div>
            )}

            {contextType === 'draw' && (
              <div className="space-y-3">
                <p className="text-xs text-text-secondary">
                  {selectedAnnotation?.type === 'draw'
                    ? 'Seret coretan di halaman untuk memindahkan posisinya.'
                    : 'Seret di halaman untuk menggambar coretan bebas. Gunakan mode Pilih untuk menggeser.'}
                </p>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-text-secondary">
                    Warna Garis
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {TEXT_DRAW_COLORS.map((swatch) => {
                      const currentColor =
                        selectedAnnotation?.type === 'draw'
                          ? selectedAnnotation.color
                          : toolSettings.drawColor;
                      const active = currentColor.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.hex}
                          type="button"
                          aria-label={`Warna garis ${swatch.label}`}
                          aria-pressed={active}
                          onClick={() => {
                            if (selectedAnnotation?.type === 'draw') {
                              onUpdateAnnotation(selectedAnnotation.id, { color: swatch.hex });
                            } else {
                              onUpdateToolSettings({ drawColor: swatch.hex });
                            }
                          }}
                          style={{ backgroundColor: swatch.hex }}
                          className={`h-7 w-7 rounded-full border transition-transform ${
                            active
                              ? 'scale-110 border-accent ring-2 ring-accent/50'
                              : 'border-border'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-text-secondary">
                    <label htmlFor="ann-draw-width">Ketebalan</label>
                    <span className="font-mono-tabular text-text">
                      {selectedAnnotation?.type === 'draw'
                        ? selectedAnnotation.strokeWidth
                        : toolSettings.drawWidth}{' '}
                      pt
                    </span>
                  </div>
                  <input
                    id="ann-draw-width"
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={
                      selectedAnnotation?.type === 'draw'
                        ? selectedAnnotation.strokeWidth
                        : toolSettings.drawWidth
                    }
                    onChange={(event) => {
                      const nextWidth = Number(event.target.value);
                      if (selectedAnnotation?.type === 'draw') {
                        onUpdateAnnotation(selectedAnnotation.id, { strokeWidth: nextWidth });
                      } else {
                        onUpdateToolSettings({ drawWidth: nextWidth });
                      }
                    }}
                    className="w-full accent-accent"
                  />
                </div>
              </div>
            )}

            {selectedAnnotation && (
              <div className="border-t border-border pt-2.5">
                <button
                  type="button"
                  onClick={() => onDeleteAnnotation(selectedAnnotation.id)}
                  className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-error/40 bg-error/10 px-3 text-xs font-medium text-error transition-colors hover:bg-error/20"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Hapus Elemen Terpilih</span>
                </button>
              </div>
            )}
          </section>

          {/* Annotations on current page */}
          <section aria-label="Daftar anotasi halaman ini" className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-text-secondary">
              <span>Di Halaman {currentPage}</span>
              <span className="font-mono-tabular">
                {currentPageAnnotations.length} / {annotations.length} total
              </span>
            </div>

            {currentPageAnnotations.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-text-secondary">
                Belum ada anotasi di halaman ini.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {currentPageAnnotations.map((ann) => {
                  const isSelected = ann.id === selectedAnnotation?.id;
                  return (
                    <li
                      key={ann.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                        isSelected
                          ? 'border-accent bg-accent/10 text-text'
                          : 'border-border bg-base text-text-secondary'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTool('select');
                          onSelectAnnotation(ann.id);
                        }}
                        className="min-w-0 flex-1 truncate text-left hover:text-text"
                      >
                        {getAnnotationLabel(ann)}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteAnnotation(ann.id)}
                        aria-label={`Hapus ${getAnnotationLabel(ann)}`}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-error/15 hover:text-error"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* Footer Save Action */}
        <div className="border-t border-border p-3.5">
          <Button
            variant="primary"
            onClick={onSavePdf}
            disabled={!hasChanges || isSaving}
            className="w-full text-xs"
          >
            {isSaving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Menyimpan PDF...</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Simpan PDF</span>
              </>
            )}
          </Button>
        </div>
      </aside>
    </>
  );
}
