import { useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minus,
  MoveHorizontal,
  Plus,
} from 'lucide-react';
import { formatFileSize } from '../home';

export type ZoomMode = 'fit-width' | 'fit-page' | 'custom';

interface ViewerToolbarProps {
  currentPage: number;
  numPages: number;
  scale: number;
  zoomMode: ZoomMode;
  canZoomOut: boolean;
  canZoomIn: boolean;
  fileSize: number;
  onPrevPage: () => void;
  onNextPage: () => void;
  onJumpToPage: (pageNumber: number) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitWidth: () => void;
  onFitPage: () => void;
}

export function ViewerToolbar({
  currentPage,
  numPages,
  scale,
  zoomMode,
  canZoomOut,
  canZoomIn,
  fileSize,
  onPrevPage,
  onNextPage,
  onJumpToPage,
  onZoomIn,
  onZoomOut,
  onFitWidth,
  onFitPage,
}: ViewerToolbarProps) {
  const [draftPageInput, setDraftPageInput] = useState<string | null>(null);
  const displayedPageInput = draftPageInput ?? String(currentPage);

  function commitPageInput() {
    if (draftPageInput === null) return;
    const parsed = Number.parseInt(draftPageInput.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= numPages) {
      onJumpToPage(parsed);
    }
    setDraftPageInput(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    commitPageInput();
  }

  const zoomPercent = Math.round(scale * 100);
  const iconButtonClass =
    'inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-text-secondary';

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex justify-center px-3">
      <nav
        aria-label="Kontrol navigasi dan zoom PDF"
        className="pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-border bg-surface/95 px-2 py-1 shadow-lg backdrop-blur-sm"
      >
        {/* Page navigation */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onPrevPage}
            disabled={currentPage <= 1}
            aria-label="Halaman sebelumnya"
            title="Halaman sebelumnya (Panah Kiri)"
            className={iconButtonClass}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>

          <form onSubmit={handleSubmit} className="flex items-center gap-1.5 px-1">
            <label htmlFor="pdf-page-jump" className="sr-only">
              Loncat ke halaman
            </label>
            <input
              id="pdf-page-jump"
              type="text"
              inputMode="numeric"
              value={displayedPageInput}
              onChange={(event) => setDraftPageInput(event.target.value.replace(/[^\d]/g, ''))}
              onBlur={commitPageInput}
              onFocus={(event) => {
                setDraftPageInput(String(currentPage));
                event.currentTarget.select();
              }}
              aria-label="Nomor halaman saat ini"
              className="h-8 w-11 rounded-md border border-border bg-base px-1.5 text-center font-mono-tabular text-xs text-text focus:border-accent"
            />
            <span className="font-mono-tabular text-xs text-text-secondary">
              / {numPages}
            </span>
          </form>

          <button
            type="button"
            onClick={onNextPage}
            disabled={currentPage >= numPages}
            aria-label="Halaman berikutnya"
            title="Halaman berikutnya (Panah Kanan)"
            className={iconButtonClass}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />

        {/* Zoom controls */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onZoomOut}
            disabled={!canZoomOut}
            aria-label="Perkecil tampilan"
            title="Perkecil (-)"
            className={iconButtonClass}
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>

          <span
            aria-live="polite"
            className="min-w-[46px] text-center font-mono-tabular text-xs text-text"
          >
            {zoomPercent}%
          </span>

          <button
            type="button"
            onClick={onZoomIn}
            disabled={!canZoomIn}
            aria-label="Perbesar tampilan"
            title="Perbesar (+)"
            className={iconButtonClass}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onFitWidth}
            aria-label="Sesuaikan lebar halaman"
            aria-pressed={zoomMode === 'fit-width'}
            title="Sesuaikan lebar (Ctrl+0)"
            className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors sm:h-9 sm:w-9 ${
              zoomMode === 'fit-width'
                ? 'bg-surface-elevated text-accent'
                : 'text-text-secondary hover:bg-surface-elevated hover:text-text'
            }`}
          >
            <MoveHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onFitPage}
            aria-label="Sesuaikan satu halaman penuh"
            aria-pressed={zoomMode === 'fit-page'}
            title="Sesuaikan satu halaman penuh"
            className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors sm:h-9 sm:w-9 ${
              zoomMode === 'fit-page'
                ? 'bg-surface-elevated text-accent'
                : 'text-text-secondary hover:bg-surface-elevated hover:text-text'
            }`}
          >
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* File size metadata (desktop/tablet) */}
        <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px shrink-0 bg-border sm:block" />
        <span className="hidden px-2 font-mono-tabular text-xs text-text-secondary sm:inline">
          {formatFileSize(fileSize)}
        </span>
      </nav>
    </div>
  );
}
