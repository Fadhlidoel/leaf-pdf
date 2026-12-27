import { useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minus, MoveHorizontal, Plus } from 'lucide-react';

export type ZoomMode = 'fit-width' | 'fit-page' | 'custom';

interface ViewerToolbarProps {
  currentPage: number;
  numPages: number;
  scale: number;
  zoomMode: ZoomMode;
  canZoomOut: boolean;
  canZoomIn: boolean;
  isVisible?: boolean;
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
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
  isVisible = true,
  onInteractionStart,
  onInteractionEnd,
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
    'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text active:bg-base disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-text-secondary';

  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-4 z-20 flex justify-center">
      <nav
        data-floating-bar-surface
        aria-label="Kontrol zoom dan navigasi halaman PDF"
        onMouseEnter={onInteractionStart}
        onMouseLeave={onInteractionEnd}
        onFocusCapture={onInteractionStart}
        onBlurCapture={onInteractionEnd}
        className={`flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg border border-border bg-surface-elevated px-2 py-1 transition-opacity duration-150 ease-out ${
          isVisible
            ? 'pointer-events-auto opacity-100 shadow-floating'
            : 'pointer-events-none opacity-0 shadow-none'
        }`}
      >
        {/* Zoom controls: - 100% + */}
        <div className="flex shrink-0 items-center gap-0.5">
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
        </div>

        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />

        {/* Fit controls: icon-only fit-width + fit-page */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={onFitWidth}
            aria-label="Sesuaikan lebar halaman"
            aria-pressed={zoomMode === 'fit-width'}
            title="Sesuaikan lebar halaman (Ctrl+0)"
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors duration-150 ${
              zoomMode === 'fit-width'
                ? 'bg-surface text-accent'
                : 'text-text-secondary hover:bg-surface hover:text-text active:bg-base'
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
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors duration-150 ${
              zoomMode === 'fit-page'
                ? 'bg-surface text-accent'
                : 'text-text-secondary hover:bg-surface hover:text-text active:bg-base'
            }`}
          >
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />

        {/* Page navigation: < 2 / 6 > */}
        <div className="flex shrink-0 items-center gap-0.5">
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
              className="h-7 w-10 rounded-md border border-border-control bg-base px-1 text-center font-mono-tabular text-xs text-text focus:border-accent"
            />
            <span className="font-mono-tabular text-xs text-text-secondary">/ {numPages}</span>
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
      </nav>
    </div>
  );
}
