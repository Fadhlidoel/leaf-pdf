import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  FileText,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { RecentFileEntry } from '../../services/recentFiles';
import { formatFileSize } from './types.ts';

interface RecentFilesTableProps {
  title: string;
  entries: RecentFileEntry[];
  isLoading: boolean;
  loadError: string | null;
  openingFileId: string | null;
  failedFileErrors: Record<string, string>;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  onRetryLoad: () => void;
  onOpenEntry: (entry: RecentFileEntry) => void;
  onRemoveEntry: (id: string) => void;
  onClearAll: () => void;
}

const dateFormatter = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatLastEdited(timestamp: number): string {
  try {
    return dateFormatter.format(new Date(timestamp));
  } catch {
    return '-';
  }
}

export function RecentFilesTable({
  title,
  entries,
  isLoading,
  loadError,
  openingFileId,
  failedFileErrors,
  emptyMessage = 'Belum ada file. File yang kamu buka akan muncul di sini.',
  emptyActionLabel,
  onEmptyAction,
  onRetryLoad,
  onOpenEntry,
  onRemoveEntry,
  onClearAll,
}: RecentFilesTableProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  useEffect(() => {
    if (!openMenuId) return;

    function closeAndRestoreFocus(restoreFocus: boolean) {
      const trigger = triggerRefs.current.get(openMenuId!);
      setOpenMenuId(null);
      if (restoreFocus && trigger && trigger.isConnected) {
        trigger.focus();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAndRestoreFocus(true);
      }
    }

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (menuContainerRef.current && target && !menuContainerRef.current.contains(target)) {
        closeAndRestoreFocus(false);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [openMenuId]);

  return (
    <section aria-labelledby="recent-files-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="recent-files-heading" className="text-base font-semibold text-text">
          {title}
        </h2>

        {!isLoading && !loadError && entries.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex min-h-[36px] items-center rounded-md px-2.5 text-[13px] font-medium text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-error active:bg-base"
          >
            Hapus riwayat
          </button>
        )}
      </div>

      {/* Loading state */}
      {isLoading && (
        <div
          role="status"
          className="flex items-center justify-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-10 text-sm text-text-secondary"
        >
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          <span>Memuat riwayat file terakhir...</span>
        </div>
      )}

      {/* Load error state */}
      {!isLoading && loadError && (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-lg border border-error/40 bg-error/10 px-4 py-4 sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-2.5 text-sm text-error">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-medium">Gagal memuat riwayat file</p>
              <p className="mt-0.5 text-xs text-text-secondary">{loadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRetryLoad}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-text transition-colors duration-150 hover:bg-surface-elevated"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Coba lagi</span>
          </button>
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !loadError && entries.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-surface px-6 py-12 text-center">
          <p className="text-sm text-text-secondary">{emptyMessage}</p>
          {emptyActionLabel && onEmptyAction && (
            <button
              type="button"
              onClick={onEmptyAction}
              className="inline-flex min-h-[36px] items-center rounded-md border border-border bg-base px-3 text-[13px] font-medium text-text transition-colors duration-150 hover:bg-surface-elevated"
            >
              {emptyActionLabel}
            </button>
          )}
        </div>
      )}

      {/* Populated table */}
      {!isLoading && !loadError && entries.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-[540px] border-collapse text-left">
            <thead>
              <tr className="border-b border-border text-xs font-medium text-text-secondary">
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Nama file
                </th>
                <th scope="col" className="w-44 px-4 py-2.5 font-medium">
                  Terakhir diedit
                </th>
                <th scope="col" className="w-28 px-4 py-2.5 text-right font-medium">
                  Ukuran
                </th>
                <th scope="col" className="w-14 px-3 py-2.5 text-right font-medium">
                  <span className="sr-only">Aksi</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {entries.map((entry) => {
                const rowError = failedFileErrors[entry.id];
                const isRowOpening = openingFileId === entry.id;
                const isMenuOpen = openMenuId === entry.id;

                return (
                  <tr
                    key={entry.id}
                    className="group transition-colors duration-150 hover:bg-surface-elevated"
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <button
                          type="button"
                          disabled={isRowOpening}
                          onClick={() => onOpenEntry(entry)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 text-left disabled:opacity-60"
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
                              className="h-4 w-4 shrink-0 text-text-secondary transition-colors duration-150 group-hover:text-accent"
                              aria-hidden="true"
                            />
                          )}
                          <span className="min-w-0 flex-1">
                            <span
                              title={entry.name}
                              className={`block truncate text-sm font-medium ${
                                rowError ? 'text-text-secondary line-through' : 'text-text'
                              }`}
                            >
                              {entry.name}
                            </span>
                            {rowError ? (
                              <span className="mt-0.5 block text-xs text-error">{rowError}</span>
                            ) : !entry.hasLocalCopy ? (
                              <span className="mt-0.5 block text-xs text-text-secondary">
                                Salinan lokal tidak tersimpan (buka ulang dari perangkat)
                              </span>
                            ) : null}
                          </span>
                        </button>

                        {rowError && (
                          <button
                            type="button"
                            onClick={() => onRemoveEntry(entry.id)}
                            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md border border-error/40 bg-error/10 px-2.5 text-xs font-medium text-error transition-colors duration-150 hover:bg-error/20"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Hapus dari riwayat</span>
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-text-secondary">
                      {formatLastEdited(entry.lastOpenedAt)}
                    </td>

                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono-tabular text-xs text-text-secondary">
                      {formatFileSize(entry.size)}
                    </td>

                    <td className="relative px-3 py-2.5 text-right">
                      <div
                        ref={isMenuOpen ? menuContainerRef : undefined}
                        className="relative inline-block text-left"
                      >
                        <button
                          ref={(el) => {
                            if (el) triggerRefs.current.set(entry.id, el);
                            else triggerRefs.current.delete(entry.id);
                          }}
                          type="button"
                          aria-label={`Menu aksi untuk ${entry.name}`}
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          onClick={() =>
                            setOpenMenuId((curr) => (curr === entry.id ? null : entry.id))
                          }
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors duration-150 ${
                            isMenuOpen
                              ? 'bg-base text-accent'
                              : 'text-text-secondary hover:bg-base hover:text-text'
                          }`}
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>

                        {isMenuOpen && (
                          <div
                            role="menu"
                            aria-label={`Aksi untuk ${entry.name}`}
                            className="absolute right-0 z-20 mt-1 w-48 rounded-lg border border-border bg-surface-elevated p-1 shadow-floating"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                onOpenEntry(entry);
                              }}
                              className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] text-text transition-colors duration-150 hover:bg-surface"
                            >
                              <FolderOpen
                                className="h-3.5 w-3.5 shrink-0 text-text-secondary"
                                aria-hidden="true"
                              />
                              <span>Buka PDF</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                onRemoveEntry(entry.id);
                              }}
                              className="flex min-h-[36px] w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] text-error transition-colors duration-150 hover:bg-error/15"
                            >
                              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Hapus dari riwayat</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
