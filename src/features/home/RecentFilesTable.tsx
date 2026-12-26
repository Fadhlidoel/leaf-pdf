import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  FileText,
  Folder,
  Loader2,
  Plus,
  RotateCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import { extractFolderName } from '../../services/file';
import type { RecentFileEntry } from '../../services/recentFiles';
import { formatFileSize } from './types.ts';

interface RecentFilesTableProps {
  title: string;
  entries: RecentFileEntry[];
  totalCount?: number;
  activeFolderFilter?: string | null;
  onClearFolderFilter?: () => void;
  isLoading: boolean;
  loadError: string | null;
  openingFileId: string | null;
  failedFileErrors: Record<string, string>;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  onOpenPdf?: () => void;
  onRetryLoad: () => void;
  onOpenEntry: (entry: RecentFileEntry) => void;
  onRemoveEntry: (id: string) => void;
  onClearAll: () => void;
}

const timeFormatter = new Intl.DateTimeFormat('id-ID', {
  hour: '2-digit',
  minute: '2-digit',
});

const dateFormatter = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function formatRelativeDate(timestamp: number): string {
  try {
    const date = new Date(timestamp);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate()
    ) {
      return `Hari ini, ${timeFormatter.format(date)}`;
    }
    if (diffDays === 1) return 'Kemarin';
    if (diffDays > 1 && diffDays < 7) return `${diffDays} hari lalu`;
    if (diffDays >= 7 && diffDays < 14) return 'Minggu lalu';
    return dateFormatter.format(date);
  } catch {
    return '-';
  }
}

export function RecentFilesTable({
  title,
  entries,
  totalCount,
  activeFolderFilter = null,
  onClearFolderFilter,
  isLoading,
  loadError,
  openingFileId,
  failedFileErrors,
  emptyMessage = 'Belum ada riwayat file PDF. Tarik file ke sini atau klik Buka PDF.',
  emptyActionLabel,
  onEmptyAction,
  onOpenPdf,
  onRetryLoad,
  onOpenEntry,
  onRemoveEntry,
  onClearAll,
}: RecentFilesTableProps) {
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [isConfirmClearOpen, setIsConfirmClearOpen] = useState(false);
  const confirmDialogRef = useRef<HTMLDivElement | null>(null);
  const confirmCancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isConfirmClearOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    confirmCancelBtnRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsConfirmClearOpen(false);
        return;
      }

      if (event.key === 'Tab' && confirmDialogRef.current) {
        const focusable = Array.from(
          confirmDialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey) {
          if (
            document.activeElement === first ||
            !confirmDialogRef.current.contains(document.activeElement)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (
            document.activeElement === last ||
            !confirmDialogRef.current.contains(document.activeElement)
          ) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isConfirmClearOpen]);

  const badgeCount = typeof totalCount === 'number' ? totalCount : entries.length;

  return (
    <section aria-labelledby="recent-files-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 id="recent-files-heading" className="text-[14px] font-semibold text-text">
            {title}
          </h2>
          {!isLoading && !loadError && badgeCount > 0 && (
            <span className="rounded-full border border-border bg-surface-elevated px-2 py-0.5 font-mono-tabular text-[11px] font-medium text-text-secondary">
              {badgeCount}
            </span>
          )}
          {activeFolderFilter && onClearFolderFilter && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-text">
              <Folder className="h-3 w-3 text-accent" aria-hidden="true" />
              <span className="max-w-[180px] truncate" title={activeFolderFilter}>
                {extractFolderName(activeFolderFilter)}
              </span>
              <button
                type="button"
                onClick={onClearFolderFilter}
                aria-label="Hapus filter folder"
                className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-text-secondary hover:bg-hover hover:text-text"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          )}
        </div>

        {!isLoading && !loadError && entries.length > 0 && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setIsConfirmClearOpen(true)}
            className="h-8 px-3 text-xs text-text-secondary hover:text-error"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Hapus Riwayat</span>
          </Button>
        )}
      </div>

      {/* Loading state */}
      {isLoading && (
        <div
          role="status"
          className="flex items-center justify-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-10 text-[13px] text-text-secondary"
        >
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          <span>Memuat riwayat file terakhir...</span>
        </div>
      )}

      {/* Load error state */}
      {!isLoading && loadError && (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-lg border border-error/40 bg-[var(--status-error-bg)] px-4 py-3.5 sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-2.5 text-[13px] text-error">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-medium">Gagal memuat riwayat file</p>
              <p className="mt-0.5 text-xs text-text-secondary">{loadError}</p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={onRetryLoad}>
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Coba lagi</span>
          </Button>
        </div>
      )}

      {/* Empty state — Dropzone with Open PDF CTA */}
      {!isLoading && !loadError && entries.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-border-strong bg-surface-elevated/40 px-6 py-12 text-center">
          <Upload className="h-8 w-8 text-text-muted" aria-hidden="true" />
          <p className="mt-3 text-[13px] font-medium text-text">{emptyMessage}</p>
          <div className="mt-4 flex items-center gap-2">
            {emptyActionLabel && onEmptyAction ? (
              <Button variant="secondary" size="md" onClick={onEmptyAction}>
                {emptyActionLabel}
              </Button>
            ) : (
              onOpenPdf && (
                <Button variant="primary" size="md" onClick={onOpenPdf}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Buka PDF</span>
                </Button>
              )
            )}
          </div>
        </div>
      )}

      {/* Dense Populated Table (42px rows, no 3-dot column, plain numeric Pages, real path Location) */}
      {!isLoading && !loadError && entries.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-[600px] border-collapse text-left">
            <thead>
              <tr className="border-b border-border text-[12px] font-medium text-text-muted">
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Nama File
                </th>
                <th scope="col" className="w-56 px-4 py-2.5 font-medium">
                  Lokasi
                </th>
                <th scope="col" className="w-20 px-4 py-2.5 text-right font-medium">
                  Halaman
                </th>
                <th scope="col" className="w-40 px-4 py-2.5 font-medium">
                  <span className="inline-flex items-center gap-1">
                    <span>Terakhir Diubah</span>
                    <ArrowDown className="h-3 w-3 text-text-muted" aria-hidden="true" />
                  </span>
                </th>
                <th scope="col" className="w-24 px-4 py-2.5 text-right font-medium">
                  Ukuran
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-[13px]">
              {entries.map((entry) => {
                const rowError = failedFileErrors[entry.id];
                const isRowOpening = openingFileId === entry.id;
                const isSelected = selectedRowId === entry.id || isRowOpening;
                const displayLocation = entry.location || 'Perangkat Lokal';
                const fullPathTooltip = entry.path || entry.location || entry.name;

                return (
                  <tr
                    key={entry.id}
                    onClick={() => setSelectedRowId(entry.id)}
                    onDoubleClick={() => onOpenEntry(entry)}
                    className={`group h-[42px] transition-colors duration-150 ${
                      isSelected ? 'bg-[var(--accent-row-bg)]' : 'hover:bg-hover'
                    }`}
                  >
                    <td className="px-4 py-1.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <button
                          type="button"
                          disabled={isRowOpening}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedRowId(entry.id);
                            onOpenEntry(entry);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-0.5 text-left disabled:opacity-60"
                        >
                          {isRowOpening ? (
                            <Loader2
                              className="h-4 w-4 shrink-0 animate-spin text-accent"
                              aria-hidden="true"
                            />
                          ) : rowError ? (
                            <AlertCircle
                              className="h-4 w-4 shrink-0 text-error"
                              aria-hidden="true"
                            />
                          ) : (
                            <FileText
                              className={`h-4 w-4 shrink-0 transition-colors duration-150 ${
                                isSelected
                                  ? 'text-accent'
                                  : 'text-text-secondary group-hover:text-text'
                              }`}
                              aria-hidden="true"
                            />
                          )}
                          <span className="min-w-0 flex-1">
                            <span
                              title={entry.name}
                              className={`block truncate text-[13px] font-medium ${
                                rowError ? 'text-text-secondary line-through' : 'text-text'
                              }`}
                            >
                              {entry.name}
                            </span>
                            {rowError && (
                              <span className="block text-[11px] text-error">{rowError}</span>
                            )}
                          </span>
                        </button>

                        {rowError && (
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveEntry(entry.id);
                            }}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>Hapus</span>
                          </Button>
                        )}
                      </div>
                    </td>

                    <td className="max-w-[220px] px-4 py-1.5">
                      <span
                        title={fullPathTooltip}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-[11px] font-medium text-text-secondary"
                      >
                        <Folder className="h-3 w-3 shrink-0 text-text-muted" aria-hidden="true" />
                        <span className="truncate font-mono-tabular">{displayLocation}</span>
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-4 py-1.5 text-right font-mono-tabular text-[12px] text-text-secondary">
                      {entry.numPages > 0 ? entry.numPages : '-'}
                    </td>

                    <td className="whitespace-nowrap px-4 py-1.5 text-[12px] text-text-secondary">
                      {formatRelativeDate(entry.lastOpenedAt)}
                    </td>

                    <td className="whitespace-nowrap px-4 py-1.5 text-right font-mono-tabular text-[12px] text-text-secondary">
                      {formatFileSize(entry.size)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Confirmation dialog for destructive Clear History action (UX_RULES.md Section 3A) */}
      {isConfirmClearOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setIsConfirmClearOpen(false);
          }}
        >
          <div
            ref={confirmDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-history-dialog-title"
            className="w-full max-w-sm rounded-lg border border-border bg-surface-elevated p-5 shadow-floating"
          >
            <h3 id="clear-history-dialog-title" className="text-sm font-semibold text-text">
              Hapus semua riwayat file?
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
              Daftar file terbaru dan salinan lokal akan dihapus. File asli di perangkat Anda tidak
              akan terpengaruh.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                ref={confirmCancelBtnRef}
                variant="secondary"
                size="md"
                onClick={() => setIsConfirmClearOpen(false)}
              >
                Batal
              </Button>
              <Button
                variant="danger"
                size="md"
                onClick={() => {
                  setIsConfirmClearOpen(false);
                  onClearAll();
                }}
              >
                Hapus Riwayat
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
