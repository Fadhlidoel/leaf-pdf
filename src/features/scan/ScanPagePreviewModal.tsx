import { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import type { ScanPageItem } from '../../services/scan';
import { formatFileSize } from '../home';

interface ScanPagePreviewModalProps {
  page: ScanPageItem | null;
  pageNumber: number;
  onRotate: (id: string, delta: 90 | -90) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}

export function ScanPagePreviewModal({
  page,
  pageNumber,
  onRotate,
  onRemove,
  onClose,
}: ScanPagePreviewModalProps) {
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!page) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) prev.focus();
    };
  }, [onClose, page]);

  if (!page) return null;

  const isQuarterTurn = page.rotation === 90 || page.rotation === 270;
  const displayWidth = isQuarterTurn ? page.height : page.width;
  const displayHeight = isQuarterTurn ? page.width : page.height;
  const { quality } = page;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="scan-preview-title"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id="scan-preview-title"
              className="truncate text-base font-semibold tracking-tight text-text"
            >
              Halaman {pageNumber} · {page.name}
            </h2>
            <p className="font-mono-tabular text-xs text-text-secondary">
              {displayWidth}×{displayHeight} px ({quality.megapixels} MP) ·{' '}
              {formatFileSize(page.size)} · Rotasi {page.rotation}°
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau halaman"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[1.35fr_0.65fr]">
          {/* Image Canvas Area */}
          <div className="flex min-h-[280px] items-center justify-center overflow-hidden bg-base p-6">
            <img
              src={page.previewUrl}
              alt={`Pratinjau penuh halaman ${pageNumber}: ${page.name}`}
              style={{
                transform: `rotate(${page.rotation}deg)${isQuarterTurn ? ' scale(0.76)' : ''}`,
              }}
              className="max-h-[58vh] max-w-full rounded-sm object-contain transition-transform duration-150"
            />
          </div>

          {/* Quality Diagnostics Sidebar */}
          <div className="flex flex-col justify-between gap-4 border-t border-border bg-surface p-4 lg:border-t-0 lg:border-l">
            <div className="space-y-4">
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-text">
                  Pemeriksaan Kesiapan Scan & OCR
                </h3>
                {quality.status === 'ready' ? (
                  <div className="flex items-start gap-2 rounded-md border border-accent/40 bg-accent/10 p-3 text-xs text-text">
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                      aria-hidden="true"
                    />
                    <span>
                      Foto memenuhi standar resolusi, pencahayaan, dan ketajaman untuk diproses ke
                      crop perspektif, filter, dan OCR.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {quality.warnings.map((warning) => (
                      <div
                        key={warning.code}
                        className="flex items-start gap-2 rounded-md border border-error/40 bg-error/10 p-3 text-xs text-error"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <div>
                          <p className="font-medium">{warning.label}</p>
                          <p className="mt-0.5 text-text-secondary">{warning.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-md border border-border bg-base p-2.5">
                  <dt className="text-text-secondary">Resolusi</dt>
                  <dd className="mt-0.5 font-mono-tabular font-medium text-text">
                    {displayWidth}×{displayHeight}
                  </dd>
                </div>
                <div className="rounded-md border border-border bg-base p-2.5">
                  <dt className="text-text-secondary">Kecerahan</dt>
                  <dd className="mt-0.5 font-mono-tabular font-medium text-text">
                    {quality.meanBrightness} / 255
                  </dd>
                </div>
                <div className="rounded-md border border-border bg-base p-2.5">
                  <dt className="text-text-secondary">Kontras (SD)</dt>
                  <dd className="mt-0.5 font-mono-tabular font-medium text-text">
                    {quality.contrastStdDev}
                  </dd>
                </div>
                <div className="rounded-md border border-border bg-base p-2.5">
                  <dt className="text-text-secondary">Ketajaman tepi</dt>
                  <dd className="mt-0.5 font-mono-tabular font-medium text-text">
                    {quality.sharpnessScore}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2 border-t border-border pt-3">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  onClick={() => onRotate(page.id, -90)}
                  className="text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Putar Kiri</span>
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => onRotate(page.id, 90)}
                  className="text-xs"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Putar Kanan</span>
                </Button>
              </div>
              <Button
                variant="secondary"
                onClick={() => {
                  onRemove(page.id);
                  onClose();
                }}
                className="w-full text-xs text-error hover:text-error"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hapus Halaman Ini</span>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
