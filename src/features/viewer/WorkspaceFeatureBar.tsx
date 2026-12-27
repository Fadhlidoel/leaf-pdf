import { useEffect, useState, type RefObject } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Layers,
  Loader2,
  Minimize2,
  PenTool,
  ScanLine,
  Search,
  X,
} from 'lucide-react';
import { Button } from '../../components';

export type WorkspaceFeatureMode = 'edit' | 'view';

interface WorkspaceFeatureBarProps {
  activeFeature: WorkspaceFeatureMode;
  canUseDocumentTools: boolean;
  isDirty: boolean;
  isSaving: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchFocusToken?: number;
  searchQuery: string;
  isSearching: boolean;
  totalMatches: number;
  activeMatchIndex: number;
  onSelectFeature: (mode: WorkspaceFeatureMode) => void;
  onOpenCompress: () => void;
  onOpenConvert: () => void;
  onOpenScan: () => void;
  onOpenMergeSplit: () => void;
  onSearchQueryChange: (value: string) => void;
  onPrevMatch: () => void;
  onNextMatch: () => void;
  onClearSearch: () => void;
  onSavePdf: () => void;
}

export function WorkspaceFeatureBar({
  activeFeature,
  canUseDocumentTools,
  isDirty,
  isSaving,
  searchInputRef,
  searchFocusToken = 0,
  searchQuery,
  isSearching,
  totalMatches,
  activeMatchIndex,
  onSelectFeature,
  onOpenCompress,
  onOpenConvert,
  onOpenScan,
  onOpenMergeSplit,
  onSearchQueryChange,
  onPrevMatch,
  onNextMatch,
  onClearSearch,
  onSavePdf,
}: WorkspaceFeatureBarProps) {
  const [isCompactSearchOpen, setIsCompactSearchOpen] = useState(false);
  const [dismissedFocusToken, setDismissedFocusToken] = useState(0);

  const trimmedQuery = searchQuery.trim();
  const hasMatches = totalMatches > 0;
  const isSearchExpanded =
    isCompactSearchOpen || Boolean(trimmedQuery) || searchFocusToken > dismissedFocusToken;
  const counterLabel = isSearching
    ? '...'
    : !trimmedQuery
      ? ''
      : hasMatches
        ? `${activeMatchIndex + 1}/${totalMatches}`
        : '0';

  useEffect(() => {
    if (searchFocusToken <= 0) return;
    const frameId = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frameId);
  }, [searchFocusToken, searchInputRef]);

  function handleOpenCompactSearch() {
    setIsCompactSearchOpen(true);
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }

  function handleCloseOrClearSearch() {
    onClearSearch();
    setIsCompactSearchOpen(false);
    setDismissedFocusToken(searchFocusToken);
  }

  const baseFeatureBtn =
    'inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-[13px] font-medium transition-colors duration-150 disabled:opacity-45 lg:px-2.5';

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5 sm:px-4">
      {/* 6 primary features: icon-only in split-screen (< lg), labeled on full width */}
      <nav
        aria-label="Fitur utama ruang kerja"
        className="flex min-w-0 flex-wrap items-center gap-1"
      >
        <button
          type="button"
          aria-pressed={activeFeature === 'edit'}
          aria-label="Edit"
          title="Edit"
          disabled={!canUseDocumentTools}
          onClick={() => onSelectFeature('edit')}
          className={`${baseFeatureBtn} ${
            activeFeature === 'edit'
              ? 'bg-surface-elevated text-accent'
              : 'text-text-secondary hover:bg-surface-elevated hover:text-text active:bg-base'
          }`}
        >
          <PenTool className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">Edit</span>
        </button>

        <button
          type="button"
          aria-pressed={activeFeature === 'view'}
          aria-label="Lihat"
          title="Lihat"
          disabled={!canUseDocumentTools}
          onClick={() => onSelectFeature('view')}
          className={`${baseFeatureBtn} ${
            activeFeature === 'view'
              ? 'bg-surface-elevated text-accent'
              : 'text-text-secondary hover:bg-surface-elevated hover:text-text active:bg-base'
          }`}
        >
          <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">Lihat</span>
        </button>

        <button
          type="button"
          aria-label="Kompres"
          title="Kompres"
          onClick={onOpenCompress}
          className={`${baseFeatureBtn} text-text-secondary hover:bg-surface-elevated hover:text-text active:bg-base`}
        >
          <Minimize2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">Kompres</span>
        </button>

        <button
          type="button"
          aria-label="Konversi"
          title="Konversi"
          onClick={onOpenConvert}
          className={`${baseFeatureBtn} text-text-secondary hover:bg-surface-elevated hover:text-text active:bg-base`}
        >
          <ArrowLeftRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">Konversi</span>
        </button>

        <button
          type="button"
          aria-label="Pindai"
          title="Pindai"
          onClick={onOpenScan}
          className={`${baseFeatureBtn} text-text-secondary hover:bg-surface-elevated hover:text-text active:bg-base`}
        >
          <ScanLine className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">Pindai</span>
        </button>

        <button
          type="button"
          aria-label="Gabung & Pisah"
          title="Gabung & Pisah"
          onClick={onOpenMergeSplit}
          className={`${baseFeatureBtn} text-text-secondary hover:bg-surface-elevated hover:text-text active:bg-base`}
        >
          <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">Gabung & Pisah</span>
        </button>
      </nav>

      {/* Inline Search + Primary Save button */}
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">
        {!isSearchExpanded && (
          <button
            type="button"
            disabled={!canUseDocumentTools}
            onClick={handleOpenCompactSearch}
            aria-label="Cari teks dalam dokumen"
            title="Cari (Ctrl+F)"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border-control bg-base text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text disabled:opacity-45 lg:hidden"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        <div
          role="search"
          aria-label="Cari teks dalam PDF"
          className={`${
            isSearchExpanded ? 'flex' : 'hidden lg:flex'
          } min-h-[36px] items-center gap-1 rounded-md border border-border-control bg-base px-2 transition-colors duration-150 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent`}
        >
          {isSearching ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" aria-hidden="true" />
          ) : (
            <Search className="h-3.5 w-3.5 shrink-0 text-text-secondary" aria-hidden="true" />
          )}

          <label htmlFor="workspace-inline-search" className="sr-only">
            Cari teks dalam dokumen
          </label>
          <input
            ref={searchInputRef}
            id="workspace-inline-search"
            type="text"
            disabled={!canUseDocumentTools}
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            onBlur={() => {
              if (!searchQuery.trim()) {
                setIsCompactSearchOpen(false);
                setDismissedFocusToken(searchFocusToken);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                handleCloseOrClearSearch();
                event.currentTarget.blur();
                return;
              }
              if (event.key === 'Enter' && hasMatches) {
                event.preventDefault();
                if (event.shiftKey) onPrevMatch();
                else onNextMatch();
              }
            }}
            placeholder="Cari..."
            className="w-28 rounded-sm bg-transparent px-1 py-1 text-[13px] text-text placeholder:text-text-secondary outline-none focus:outline-none focus-visible:outline-none disabled:opacity-50 lg:w-32 xl:w-40"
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

          {trimmedQuery ? (
            <>
              <button
                type="button"
                disabled={!hasMatches}
                onClick={onPrevMatch}
                aria-label="Kecocokan sebelumnya"
                title="Sebelumnya (Shift+Enter)"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text disabled:opacity-35"
              >
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={!hasMatches}
                onClick={onNextMatch}
                aria-label="Kecocokan berikutnya"
                title="Berikutnya (Enter)"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text disabled:opacity-35"
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleCloseOrClearSearch}
                aria-label="Bersihkan pencarian"
                title="Bersihkan (Esc)"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={handleCloseOrClearSearch}
              aria-label="Tutup kolom pencarian"
              title="Tutup pencarian (Esc)"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text lg:hidden"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <Button
          variant="primary"
          size="md"
          disabled={!canUseDocumentTools || isSaving}
          onClick={onSavePdf}
          title={isDirty ? 'Ada perubahan yang belum disimpan' : 'Simpan PDF (Ctrl+S)'}
          aria-label={isDirty ? 'Simpan (ada perubahan yang belum disimpan)' : 'Simpan PDF'}
          className="shrink-0 px-2.5 lg:px-3.5"
        >
          {isSaving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span className="hidden lg:inline">Menyimpan...</span>
            </>
          ) : (
            <>
              <Download className="h-4 w-4" aria-hidden="true" />
              {isDirty && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-accent-ink lg:hidden"
                />
              )}
              <span className="hidden lg:inline">{isDirty ? 'Simpan *' : 'Simpan'}</span>
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
