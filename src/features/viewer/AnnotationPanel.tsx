import { useEffect } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ImagePlus,
  Italic,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import type {
  PdfAnnotation,
  PdfWatermarkConfig,
  SignatureAnnotation,
  TextAlign,
  TextFontFamily,
} from '../../services/pdf';
import type { SavedSignature } from '../../services/signature';
import { formatFileSize } from '../home';
import type {
  AnnotationTool,
  AnnotationToolSettings,
  StagedImageAsset,
  StagedSignatureAsset,
} from './PageAnnotationOverlay.tsx';
import { SignatureSettingsSection } from './SignatureSettingsSection.tsx';
import { WatermarkSettingsSection } from './WatermarkSettingsSection.tsx';
import type { WorkspaceFeatureMode } from './WorkspaceFeatureBar.tsx';

export interface InspectorDocumentInfo {
  name: string;
  size: number;
  location?: string;
  path?: string;
  pageWidthPt?: number;
  pageHeightPt?: number;
  readingMode?: boolean;
}

interface AnnotationPanelProps {
  isOpen: boolean;
  activeFeature: WorkspaceFeatureMode;
  documentInfo?: InspectorDocumentInfo;
  currentPage: number;
  totalPages: number;
  activeTool: AnnotationTool;
  toolSettings: AnnotationToolSettings;
  stagedImage: StagedImageAsset | null;
  stagedSignature: StagedSignatureAsset | null;
  savedSignatures: SavedSignature[];
  annotations: PdfAnnotation[];
  currentPageAnnotations: PdfAnnotation[];
  selectedAnnotation: PdfAnnotation | null;
  watermark: PdfWatermarkConfig | null;
  onClose: () => void;
  onSelectTool: (tool: AnnotationTool) => void;
  onUpdateToolSettings: (patch: Partial<AnnotationToolSettings>) => void;
  onPickImage: () => void;
  onInsertStagedImageOnCurrentPage: () => void;
  onOpenSignatureModal: () => void;
  onSelectSavedSignature: (saved: SavedSignature) => void;
  onDeleteSavedSignature: (id: string) => void;
  onInsertStagedSignatureOnCurrentPage: () => void;
  onSelectAnnotation: (id: string | null) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onAddTextWatermark: () => void;
  onPickWatermarkImage: () => void;
  onUpdateWatermark: (patch: Partial<PdfWatermarkConfig>) => void;
  onRemoveWatermark: () => void;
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

const FONT_FAMILIES: Array<{ value: TextFontFamily; label: string }> = [
  { value: 'sans', label: 'Sans' },
  { value: 'serif', label: 'Serif' },
  { value: 'mono', label: 'Mono' },
];

const TEXT_ALIGNMENTS: Array<{ value: TextAlign; label: string; icon: typeof AlignLeft }> = [
  { value: 'left', label: 'Rata kiri', icon: AlignLeft },
  { value: 'center', label: 'Rata tengah', icon: AlignCenter },
  { value: 'right', label: 'Rata kanan', icon: AlignRight },
];

const LINE_HEIGHT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1.0, label: '1.0' },
  { value: 1.25, label: '1.25' },
  { value: 1.5, label: '1.5' },
  { value: 1.75, label: '1.75' },
];

function getPanelTitle(contextType: AnnotationTool): string {
  switch (contextType) {
    case 'text':
      return 'Pengaturan Teks';
    case 'image':
      return 'Pengaturan Gambar';
    case 'signature':
      return 'Pengaturan Tanda Tangan';
    case 'highlight':
      return 'Pengaturan Sorot';
    case 'draw':
      return 'Pengaturan Gambar Bebas';
    case 'watermark':
      return 'Pengaturan Watermark';
    default:
      return 'Info Dokumen';
  }
}

function getAnnotationLabel(ann: PdfAnnotation): string {
  switch (ann.type) {
    case 'text':
      return ann.text.trim() ? `Teks: ${ann.text.trim()}` : 'Teks kosong';
    case 'image':
      return `Gambar: ${ann.fileName}`;
    case 'signature':
      return `Tanda tangan: ${ann.label}`;
    case 'highlight':
      return 'Sorot';
    case 'draw':
      return 'Gambar bebas';
  }
}

export function AnnotationPanel({
  isOpen,
  activeFeature,
  documentInfo,
  currentPage,
  totalPages,
  activeTool,
  toolSettings,
  stagedImage,
  stagedSignature,
  savedSignatures,
  annotations,
  currentPageAnnotations,
  selectedAnnotation,
  watermark,
  onClose,
  onSelectTool,
  onUpdateToolSettings,
  onPickImage,
  onInsertStagedImageOnCurrentPage,
  onOpenSignatureModal,
  onSelectSavedSignature,
  onDeleteSavedSignature,
  onInsertStagedSignatureOnCurrentPage,
  onSelectAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onAddTextWatermark,
  onPickWatermarkImage,
  onUpdateWatermark,
  onRemoveWatermark,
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

  const contextType: AnnotationTool =
    activeFeature === 'view'
      ? 'select'
      : activeTool === 'select' && selectedAnnotation
        ? selectedAnnotation.type
        : activeTool;

  const selectedText = selectedAnnotation?.type === 'text' ? selectedAnnotation : null;
  const activeFontFamily = selectedText?.fontFamily ?? toolSettings.textFontFamily;
  const activeFontWeight = selectedText?.fontWeight ?? toolSettings.textFontWeight;
  const activeFontStyle = selectedText?.fontStyle ?? toolSettings.textFontStyle;
  const activeTextAlign = selectedText?.textAlign ?? toolSettings.textAlign;
  const activeLineHeight = selectedText?.lineHeight ?? toolSettings.textLineHeight;
  const activeTextSize = selectedText?.fontSize ?? toolSettings.textSize;
  const activeTextColor = selectedText?.color ?? toolSettings.textColor;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-30 bg-black/60 md:hidden"
      />

      <aside
        id="pdf-settings-panel"
        aria-label="Panel pengaturan alat aktif"
        className="fixed inset-y-0 right-0 z-40 flex w-72 shrink-0 flex-col border-l border-border bg-surface md:static md:z-auto"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-text">
              {getPanelTitle(contextType)}
            </h2>
            <p className="font-mono-tabular text-xs text-text-secondary">Halaman {currentPage}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel pengaturan"
            title="Tutup panel pengaturan"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text md:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-4">
          {/* Document Info when no tool or object is selected (UX_RULES.md Section 3B) */}
          {contextType === 'select' && (
            <div className="space-y-4">
              {documentInfo && (
                <section aria-label="Informasi dokumen" className="space-y-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                    Properti
                  </p>
                  <dl className="divide-y divide-border rounded-lg border border-border bg-base text-xs">
                    <div className="px-3 py-2.5">
                      <dt className="text-[11px] text-text-muted">Nama File</dt>
                      <dd
                        title={documentInfo.name}
                        className="mt-0.5 truncate font-medium text-text"
                      >
                        {documentInfo.name}
                      </dd>
                    </div>
                    <div className="px-3 py-2.5">
                      <dt className="text-[11px] text-text-muted">Lokasi</dt>
                      <dd
                        title={documentInfo.path || documentInfo.location || 'Perangkat Lokal'}
                        className="mt-0.5 truncate font-mono-tabular text-text-secondary"
                      >
                        {documentInfo.location || 'Perangkat Lokal'}
                      </dd>
                    </div>
                    <div className="grid grid-cols-2 divide-x divide-border">
                      <div className="px-3 py-2.5">
                        <dt className="text-[11px] text-text-muted">Halaman</dt>
                        <dd className="mt-0.5 font-mono-tabular font-medium text-text">
                          {totalPages}
                        </dd>
                      </div>
                      <div className="px-3 py-2.5">
                        <dt className="text-[11px] text-text-muted">Ukuran File</dt>
                        <dd className="mt-0.5 font-mono-tabular font-medium text-text">
                          {formatFileSize(documentInfo.size)}
                        </dd>
                      </div>
                    </div>
                    {documentInfo.pageWidthPt && documentInfo.pageHeightPt && (
                      <div className="px-3 py-2.5">
                        <dt className="text-[11px] text-text-muted">Dimensi Halaman</dt>
                        <dd className="mt-0.5 font-mono-tabular text-text-secondary">
                          {Math.round(documentInfo.pageWidthPt)} ×{' '}
                          {Math.round(documentInfo.pageHeightPt)} pt
                        </dd>
                      </div>
                    )}
                    <div className="grid grid-cols-2 divide-x divide-border">
                      <div className="px-3 py-2.5">
                        <dt className="text-[11px] text-text-muted">Anotasi</dt>
                        <dd className="mt-0.5 font-mono-tabular font-medium text-text">
                          {annotations.length}
                        </dd>
                      </div>
                      <div className="px-3 py-2.5">
                        <dt className="text-[11px] text-text-muted">Mode Baca</dt>
                        <dd
                          className={`mt-0.5 font-medium ${
                            documentInfo.readingMode ? 'text-accent' : 'text-text-secondary'
                          }`}
                        >
                          {documentInfo.readingMode ? 'Aktif' : 'Nonaktif'}
                        </dd>
                      </div>
                    </div>
                  </dl>
                </section>
              )}

              <div className="rounded-lg border border-border bg-surface-elevated/60 p-3.5">
                <p className="text-xs leading-relaxed text-text-secondary">
                  {activeFeature === 'edit'
                    ? 'Pilih alat di bilah atas kanvas untuk menambah teks, gambar, tanda tangan, atau sorotan, lalu klik elemen untuk mengubah propertinya.'
                    : 'Beralih ke mode Edit untuk menambah atau mengubah anotasi dokumen.'}
                </p>
              </div>
            </div>
          )}

          {/* TEXT TOOL SETTINGS: Isi, Font, Ukuran, Warna, Perataan, Gaya, Spasi */}
          {contextType === 'text' && (
            <section aria-label="Pengaturan alat teks" className="space-y-4">
              <p className="text-xs leading-relaxed text-text-secondary">
                {selectedText
                  ? 'Ubah isi atau gaya teks terpilih di bawah, atau seret posisinya di halaman.'
                  : 'Klik area mana saja di halaman PDF untuk menempatkan teks baru.'}
              </p>

              {selectedText && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="ann-text-content"
                    className="block text-xs font-medium text-text-secondary"
                  >
                    Isi Teks
                  </label>
                  <textarea
                    id="ann-text-content"
                    rows={3}
                    value={selectedText.text}
                    onChange={(event) =>
                      onUpdateAnnotation(selectedText.id, { text: event.target.value })
                    }
                    className="w-full rounded-md border border-border-control bg-base px-2.5 py-2 text-sm text-text focus:border-accent"
                  />
                </div>
              )}

              {/* Font */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-text-secondary">Font</span>
                <div role="group" aria-label="Pilihan jenis font" className="grid grid-cols-3 gap-1.5">
                  {FONT_FAMILIES.map((opt) => {
                    const isActive = activeFontFamily === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => {
                          if (selectedText) {
                            onUpdateAnnotation(selectedText.id, { fontFamily: opt.value });
                          } else {
                            onUpdateToolSettings({ textFontFamily: opt.value });
                          }
                        }}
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

              {/* Ukuran */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-text-secondary">
                  <label htmlFor="ann-text-size">Ukuran</label>
                  <span className="font-mono-tabular text-text">{activeTextSize} pt</span>
                </div>
                <input
                  id="ann-text-size"
                  type="range"
                  min={10}
                  max={48}
                  step={1}
                  value={activeTextSize}
                  onChange={(event) => {
                    const nextSize = Number(event.target.value);
                    if (selectedText) {
                      onUpdateAnnotation(selectedText.id, { fontSize: nextSize });
                    } else {
                      onUpdateToolSettings({ textSize: nextSize });
                    }
                  }}
                  className="w-full accent-accent"
                />
              </div>

              {/* Warna */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-text-secondary">Warna</span>
                <div className="flex flex-wrap gap-2">
                  {TEXT_DRAW_COLORS.map((swatch) => {
                    const active = activeTextColor.toLowerCase() === swatch.hex.toLowerCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        aria-label={`Warna teks ${swatch.label}`}
                        aria-pressed={active}
                        onClick={() => {
                          if (selectedText) {
                            onUpdateAnnotation(selectedText.id, { color: swatch.hex });
                          } else {
                            onUpdateToolSettings({ textColor: swatch.hex });
                          }
                        }}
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

              {/* Perataan & Gaya */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-text-secondary">Perataan</span>
                  <div role="group" aria-label="Perataan teks" className="grid grid-cols-3 gap-1">
                    {TEXT_ALIGNMENTS.map((opt) => {
                      const Icon = opt.icon;
                      const isActive = activeTextAlign === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-label={opt.label}
                          aria-pressed={isActive}
                          title={opt.label}
                          onClick={() => {
                            if (selectedText) {
                              onUpdateAnnotation(selectedText.id, { textAlign: opt.value });
                            } else {
                              onUpdateToolSettings({ textAlign: opt.value });
                            }
                          }}
                          className={`inline-flex h-9 items-center justify-center rounded-md border transition-colors duration-150 ${
                            isActive
                              ? 'border-accent bg-surface-elevated text-accent'
                              : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                          }`}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-text-secondary">Gaya</span>
                  <div role="group" aria-label="Gaya huruf" className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      aria-label="Tebal"
                      aria-pressed={activeFontWeight === 'bold'}
                      title="Tebal"
                      onClick={() => {
                        const nextWeight = activeFontWeight === 'bold' ? 'normal' : 'bold';
                        if (selectedText) {
                          onUpdateAnnotation(selectedText.id, { fontWeight: nextWeight });
                        } else {
                          onUpdateToolSettings({ textFontWeight: nextWeight });
                        }
                      }}
                      className={`inline-flex h-9 items-center justify-center rounded-md border transition-colors duration-150 ${
                        activeFontWeight === 'bold'
                          ? 'border-accent bg-surface-elevated text-accent'
                          : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                      }`}
                    >
                      <Bold className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Miring"
                      aria-pressed={activeFontStyle === 'italic'}
                      title="Miring"
                      onClick={() => {
                        const nextStyle = activeFontStyle === 'italic' ? 'normal' : 'italic';
                        if (selectedText) {
                          onUpdateAnnotation(selectedText.id, { fontStyle: nextStyle });
                        } else {
                          onUpdateToolSettings({ textFontStyle: nextStyle });
                        }
                      }}
                      className={`inline-flex h-9 items-center justify-center rounded-md border transition-colors duration-150 ${
                        activeFontStyle === 'italic'
                          ? 'border-accent bg-surface-elevated text-accent'
                          : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                      }`}
                    >
                      <Italic className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Spasi baris */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-text-secondary">Spasi baris</span>
                <div role="group" aria-label="Spasi antar baris" className="grid grid-cols-4 gap-1">
                  {LINE_HEIGHT_OPTIONS.map((opt) => {
                    const isActive = Math.abs(activeLineHeight - opt.value) < 0.01;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => {
                          if (selectedText) {
                            onUpdateAnnotation(selectedText.id, { lineHeight: opt.value });
                          } else {
                            onUpdateToolSettings({ textLineHeight: opt.value });
                          }
                        }}
                        className={`min-h-[36px] rounded-md border font-mono-tabular text-xs font-medium transition-colors duration-150 ${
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
            </section>
          )}

          {/* IMAGE TOOL SETTINGS */}
          {contextType === 'image' && (
            <section aria-label="Pengaturan alat gambar" className="space-y-3">
              <p className="text-xs leading-relaxed text-text-secondary">
                {selectedAnnotation?.type === 'image'
                  ? 'Atur ukuran gambar terpilih atau seret di halaman.'
                  : 'Pilih gambar PNG/JPG lokal lalu klik halaman atau sisipkan langsung.'}
              </p>

              {selectedAnnotation?.type === 'image' ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-text-secondary">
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
                    variant="secondary"
                    onClick={onPickImage}
                    className="min-h-[38px] w-full text-[13px]"
                  >
                    <ImagePlus className="h-4 w-4" aria-hidden="true" />
                    <span>{stagedImage ? 'Ganti Gambar' : 'Pilih PNG / JPG'}</span>
                  </Button>

                  {stagedImage && (
                    <div className="space-y-2 rounded-lg border border-border bg-base p-2.5">
                      <img
                        src={stagedImage.previewUrl}
                        alt={stagedImage.fileName}
                        width={stagedImage.naturalWidth}
                        height={stagedImage.naturalHeight}
                        className="mx-auto max-h-24 w-auto rounded object-contain"
                      />
                      <p className="truncate text-xs text-text-secondary">
                        {stagedImage.fileName}
                      </p>
                      <Button
                        variant="secondary"
                        onClick={onInsertStagedImageOnCurrentPage}
                        className="min-h-[36px] w-full border-accent text-[13px] text-accent"
                      >
                        Sisipkan ke Halaman {currentPage}
                      </Button>
                      <p className="text-xs text-text-secondary">
                        Atau klik langsung posisi mana saja pada halaman PDF.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* SIGNATURE TOOL SETTINGS */}
          {contextType === 'signature' && (
            <SignatureSettingsSection
              currentPage={currentPage}
              selectedSignature={
                selectedAnnotation?.type === 'signature'
                  ? (selectedAnnotation as SignatureAnnotation)
                  : null
              }
              stagedSignature={stagedSignature}
              savedSignatures={savedSignatures}
              onOpenSignatureModal={onOpenSignatureModal}
              onSelectSavedSignature={onSelectSavedSignature}
              onDeleteSavedSignature={onDeleteSavedSignature}
              onInsertStagedSignatureOnCurrentPage={onInsertStagedSignatureOnCurrentPage}
              onUpdateSelectedSignature={(id, patch) => onUpdateAnnotation(id, patch)}
            />
          )}

          {/* HIGHLIGHT TOOL SETTINGS */}
          {contextType === 'highlight' && (
            <section aria-label="Pengaturan alat sorot" className="space-y-4">
              <p className="text-xs leading-relaxed text-text-secondary">
                {selectedAnnotation?.type === 'highlight'
                  ? 'Seret sorot di halaman untuk memindahkan atau tarik sudut kanan bawah untuk mengubah ukuran.'
                  : 'Seret di area halaman untuk menandai bagian dengan sorot. Gunakan Pilih untuk menggeser.'}
              </p>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-text-secondary">Warna Sorot</span>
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
                        aria-label={`Warna sorot ${swatch.label}`}
                        aria-pressed={active}
                        onClick={() => {
                          if (selectedAnnotation?.type === 'highlight') {
                            onUpdateAnnotation(selectedAnnotation.id, { color: swatch.hex });
                          } else {
                            onUpdateToolSettings({ highlightColor: swatch.hex });
                          }
                        }}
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

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-text-secondary">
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
            </section>
          )}

          {/* DRAW TOOL SETTINGS */}
          {contextType === 'draw' && (
            <section aria-label="Pengaturan gambar bebas" className="space-y-4">
              <p className="text-xs leading-relaxed text-text-secondary">
                {selectedAnnotation?.type === 'draw'
                  ? 'Seret coretan di halaman untuk memindahkan posisinya.'
                  : 'Seret di halaman untuk menggambar bebas. Gunakan Pilih untuk menggeser.'}
              </p>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-text-secondary">Warna Garis</span>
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

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-text-secondary">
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
            </section>
          )}

          {/* WATERMARK TOOL SETTINGS */}
          {contextType === 'watermark' && (
            <WatermarkSettingsSection
              watermark={watermark}
              totalPages={totalPages}
              onAddTextWatermark={onAddTextWatermark}
              onPickWatermarkImage={onPickWatermarkImage}
              onUpdateWatermark={onUpdateWatermark}
              onRemoveWatermark={onRemoveWatermark}
            />
          )}

          {selectedAnnotation && (
            <div className="border-t border-border pt-3">
              <button
                type="button"
                onClick={() => onDeleteAnnotation(selectedAnnotation.id)}
                className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-md border border-error/40 bg-error/10 px-3 text-[13px] font-medium text-error transition-colors duration-150 hover:bg-error/20"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hapus Elemen Terpilih</span>
              </button>
            </div>
          )}

          {/* Annotations on current page */}
          <section
            aria-label="Daftar anotasi halaman ini"
            className="space-y-2 border-t border-border pt-4"
          >
            <div className="flex items-center justify-between text-xs text-text-secondary">
              <span>Di Halaman {currentPage}</span>
              <span className="font-mono-tabular">
                {currentPageAnnotations.length} / {annotations.length} total
              </span>
            </div>

            {currentPageAnnotations.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-xs text-text-secondary">
                Belum ada anotasi di halaman ini.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {currentPageAnnotations.map((ann) => {
                  const isSelected = ann.id === selectedAnnotation?.id;
                  return (
                    <li
                      key={ann.id}
                      className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
                        isSelected
                          ? 'border-accent bg-surface-elevated text-text'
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
      </aside>
    </>
  );
}
