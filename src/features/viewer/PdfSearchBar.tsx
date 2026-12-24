import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, Loader2, Search, X } from 'lucide-react';

interface PdfSearchBarProps {
  isOpen: boolean;
  query: string;
  isSearching: boolean;
  totalMatches: number;
  activeMatchIndex: number;
  onQueryChange: (value: string) => void;
  onPrevMatch: () => void;
  onNextMatch: () => void;
  onClose: () => void;
}

export function PdfSearchBar({
  isOpen,
  query,
  isSearching,
  totalMatches,
  activeMatchIndex,
  onQueryChange,
  onPrevMatch,
  onNextMatch,
  onClose,
}: PdfSearchBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    inputRef.current?.select();

    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const trimmedQuery = query.trim();
  const hasMatches = totalMatches > 0;
  const counterLabel = isSearching
    ? '...'
    : !trimmedQuery
      ? ''
      : hasMatches
        ? `${activeMatchIndex + 1} / ${totalMatches}`
        : '0 hasil';

  const navBtnClass =
    'inline-flex h-9 w-9 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text active:bg-base disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-text-secondary';

  return (
    <div
      role="search"
      aria-label="Pencarian teks dalam PDF"
      className="fixed top-[68px] right-4 z-30 flex w-[calc(100%-2rem)] max-w-sm items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 shadow-floating sm:right-6"
    >
      {isSearching ? (
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
      ) : (
        <Search className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
      )}

      <label htmlFor="pdf-search-input" className="sr-only">
        Cari teks di dokumen
      </label>
      <input
        ref={inputRef}
        id="pdf-search-input"
        type="text"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
            return;
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            if (event.shiftKey) {
              onPrevMatch();
            } else {
              onNextMatch();
            }
          }
        }}
        placeholder="Cari teks di dokumen..."
        className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-1.5 text-sm text-text placeholder:text-text-secondary"
      />

      {counterLabel && (
        <span
          aria-live="polite"
          className={`shrink-0 font-mono-tabular text-xs ${
            !isSearching && trimmedQuery && !hasMatches ? 'text-error' : 'text-text-secondary'
          }`}
        >
          {counterLabel}
        </span>
      )}

      <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />

      <button
        type="button"
        onClick={onPrevMatch}
        disabled={!hasMatches}
        aria-label="Kecocokan sebelumnya"
        title="Sebelumnya (Shift+Enter)"
        className={navBtnClass}
      >
        <ChevronUp className="h-4 w-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={onNextMatch}
        disabled={!hasMatches}
        aria-label="Kecocokan berikutnya"
        title="Berikutnya (Enter)"
        className={navBtnClass}
      >
        <ChevronDown className="h-4 w-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={onClose}
        aria-label="Tutup pencarian"
        title="Tutup (Esc)"
        className={navBtnClass}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
