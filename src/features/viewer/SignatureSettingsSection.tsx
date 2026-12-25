import { Plus, Signature, Trash2 } from 'lucide-react';
import { Button } from '../../components';
import type { SignatureAnnotation } from '../../services/pdf';
import type { SavedSignature } from '../../services/signature';
import type { StagedSignatureAsset } from './PageAnnotationOverlay.tsx';

interface SignatureSettingsSectionProps {
  currentPage: number;
  selectedSignature: SignatureAnnotation | null;
  stagedSignature: StagedSignatureAsset | null;
  savedSignatures: SavedSignature[];
  onOpenSignatureModal: () => void;
  onSelectSavedSignature: (saved: SavedSignature) => void;
  onDeleteSavedSignature: (id: string) => void;
  onInsertStagedSignatureOnCurrentPage: () => void;
  onUpdateSelectedSignature: (id: string, patch: Partial<SignatureAnnotation>) => void;
}

export function SignatureSettingsSection({
  currentPage,
  selectedSignature,
  stagedSignature,
  savedSignatures,
  onOpenSignatureModal,
  onSelectSavedSignature,
  onDeleteSavedSignature,
  onInsertStagedSignatureOnCurrentPage,
  onUpdateSelectedSignature,
}: SignatureSettingsSectionProps) {
  return (
    <section aria-label="Pengaturan tanda tangan" className="space-y-4">
      {selectedSignature ? (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-text-secondary">
            Seret tanda tangan di halaman untuk mengatur posisi, atau tarik sudut kanan bawah untuk
            mengubah ukuran.
          </p>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-text-secondary">
              <label htmlFor="ann-sig-width">Ukuran Tanda Tangan</label>
              <span className="font-mono-tabular text-text">
                {Math.round(selectedSignature.width * 100)}%
              </span>
            </div>
            <input
              id="ann-sig-width"
              type="range"
              min={8}
              max={80}
              step={1}
              value={Math.round(selectedSignature.width * 100)}
              onChange={(event) => {
                const nextW = Number(event.target.value) / 100;
                const scaleRatio = nextW / Math.max(0.01, selectedSignature.width);
                const nextH = Math.min(0.85, selectedSignature.height * scaleRatio);
                onUpdateSelectedSignature(selectedSignature.id, {
                  width: nextW,
                  height: nextH,
                  x: Math.min(Math.max(0, 1 - nextW), selectedSignature.x),
                  y: Math.min(Math.max(0, 1 - nextH), selectedSignature.y),
                });
              }}
              className="w-full accent-accent"
            />
          </div>

          <Button
            variant="secondary"
            onClick={onOpenSignatureModal}
            className="min-h-[36px] w-full text-[13px]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Buat Tanda Tangan Baru</span>
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Button
            variant="primary"
            onClick={onOpenSignatureModal}
            className="min-h-[38px] w-full text-[13px]"
          >
            <Signature className="h-4 w-4" aria-hidden="true" />
            <span>Buat Tanda Tangan Baru</span>
          </Button>

          {stagedSignature ? (
            <div className="space-y-2.5 rounded-lg border border-border bg-base p-3">
              <div className="flex min-h-[72px] items-center justify-center rounded-md border border-border bg-white p-2.5">
                <img
                  src={stagedSignature.previewUrl}
                  alt={stagedSignature.label}
                  width={stagedSignature.naturalWidth}
                  height={stagedSignature.naturalHeight}
                  className="max-h-16 w-auto max-w-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-text">{stagedSignature.label}</p>
                <p className="font-mono-tabular text-[11px] text-text-secondary">
                  {stagedSignature.naturalWidth} × {stagedSignature.naturalHeight} px
                </p>
              </div>
              <Button
                variant="secondary"
                onClick={onInsertStagedSignatureOnCurrentPage}
                className="min-h-[36px] w-full border-accent text-[13px] text-accent"
              >
                Sisipkan ke Halaman {currentPage}
              </Button>
              <p className="text-xs leading-relaxed text-text-secondary">
                Atau klik langsung posisi mana saja pada halaman PDF untuk menempatkan tanda tangan.
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-border bg-base p-3.5">
              <p className="text-xs leading-relaxed text-text-secondary">
                Buat tanda tangan dengan menggambar, unggah PNG transparan, atau mengetik nama, lalu
                klik halaman untuk menempatkannya.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Locally saved temporary signatures */}
      {savedSignatures.length > 0 && (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center justify-between text-xs text-text-secondary">
            <span>Tersimpan Lokal</span>
            <span className="font-mono-tabular">{savedSignatures.length}</span>
          </div>

          <ul className="space-y-2">
            {savedSignatures.map((item) => {
              const isStaged = stagedSignature?.savedId === item.id;
              return (
                <li
                  key={item.id}
                  className={`flex items-center gap-2 rounded-lg border p-2 transition-colors duration-150 ${
                    isStaged
                      ? 'border-accent bg-surface-elevated'
                      : 'border-border bg-base hover:bg-surface-elevated'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSavedSignature(item)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <div className="flex h-10 w-16 shrink-0 items-center justify-center rounded border border-border bg-white p-1">
                      <img
                        src={item.dataUrl}
                        alt={item.label}
                        width={item.naturalWidth}
                        height={item.naturalHeight}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-text">{item.label}</p>
                      <p className="text-[11px] text-text-secondary">
                        {isStaged ? 'Siap ditempatkan' : 'Klik untuk pakai'}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteSavedSignature(item.id)}
                    aria-label={`Hapus tanda tangan tersimpan ${item.label}`}
                    title="Hapus dari penyimpanan lokal"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-error/15 hover:text-error"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
