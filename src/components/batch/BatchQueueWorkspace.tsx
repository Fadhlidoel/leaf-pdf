import {
  Fragment,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '../Button.tsx';
import { ToolAppHeader } from '../shell/ToolAppHeader.tsx';
import { formatFileSize } from '../../features/home/types.ts';
import type { OpenedFile } from '../../services/file';
import { getSaveTerminology } from '../../utils/platform.ts';
import { ToolInputDropzone } from './ToolInputDropzone.tsx';
import { LARGE_FILE_WARNING_BYTES, type BatchQueueItem } from './types.ts';

interface BatchQueueWorkspaceProps<TMeta = unknown> {
  title: string;
  subtitle: string;
  settingsTitle: string;
  resultColumnHeader?: string;
  dropzoneTitle: string;
  dropzoneDescription: string;
  browseLabel?: string;
  showRecentFiles?: boolean;
  /** Optional top switcher bar rendered above the queue/dropzone (e.g., Convert modes) */
  topSlot?: ReactNode;
  items: BatchQueueItem<TMeta>[];
  isProcessing: boolean;
  settingsContent: ReactNode;
  /** Highlight text appended to summary line, e.g. "Saved 5.5 MB" */
  summaryHighlight?: string | null;
  /** Extra note under summary when needed */
  summaryNote?: string | null;
  onAddFilesClick: () => void;
  onDropFiles: (files: File[], entryPaths?: Array<string | undefined>) => void;
  onPickRecentFile?: (file: OpenedFile) => void;
  onRecentError?: (message: string) => void;
  onRemoveItem: (id: string) => void;
  onRetryItem: (id: string) => void;
  onCancelItem: (id: string) => void;
  onUnlockItem?: (id: string, password: string) => Promise<string | null>;
  onSaveItem: (item: BatchQueueItem<TMeta>) => void;
  onOpenItem?: (item: BatchQueueItem<TMeta>) => void;
  onProcessAll: () => void;
  onCancelRemaining: () => void;
  onSaveAll: () => void;
  onClearCompleted: () => void;
  processButtonLabel?: string;
  isSavingAll?: boolean;
}

/**
 * Pattern 1: Unified Queue-Based Batch Workspace (Split 70/30)
 * Aligned with reference/03-compress.jpeg, DESIGN.md, and UX_RULES.md Section 3C.
 */
export function BatchQueueWorkspace<TMeta = unknown>({
  title,
  subtitle,
  settingsTitle,
  resultColumnHeader = 'Hasil Ukuran',
  dropzoneTitle,
  dropzoneDescription,
  browseLabel = 'Pilih File',
  showRecentFiles = true,
  topSlot,
  items,
  isProcessing,
  settingsContent,
  summaryHighlight,
  summaryNote,
  onAddFilesClick,
  onDropFiles,
  onPickRecentFile,
  onRecentError,
  onRemoveItem,
  onRetryItem,
  onCancelItem,
  onUnlockItem,
  onSaveItem,
  onOpenItem,
  onProcessAll,
  onCancelRemaining,
  onSaveAll,
  onClearCompleted,
  processButtonLabel,
  isSavingAll = false,
}: BatchQueueWorkspaceProps<TMeta>) {
  const { save, saveAll } = getSaveTerminology();

  const [isDragActive, setIsDragActive] = useState(false);
  const dragDepthRef = useRef(0);

  // Inline password unlock state per locked row (no popup modal)
  const [unlockingRowId, setUnlockingRowId] = useState<string | null>(null);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [showUnlockPassword, setShowUnlockPassword] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [isUnlockSubmitting, setIsUnlockSubmitting] = useState(false);

  const completedItems = items.filter((item) => item.status === 'done');
  const runnableItems = items.filter(
    (item) =>
      item.status === 'queued' || item.status === 'failed' || item.status === 'canceled',
  );
  const failedCount = items.filter(
    (item) => item.status === 'failed' || item.status === 'locked',
  ).length;

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsDragActive(true);
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragActive) {
      setIsDragActive(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragActive(false);

    const fileList = event.dataTransfer?.files;
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    const entryPaths = files.map((_, idx) => {
      const item = event.dataTransfer?.items?.[idx];
      return item && typeof item.webkitGetAsEntry === 'function'
        ? item.webkitGetAsEntry()?.fullPath
        : undefined;
    });
    onDropFiles(files, entryPaths);
  }

  function openInlineUnlock(id: string) {
    if (unlockingRowId === id) {
      setUnlockingRowId(null);
      setUnlockPassword('');
      setUnlockError(null);
      return;
    }
    setUnlockingRowId(id);
    setUnlockPassword('');
    setShowUnlockPassword(false);
    setUnlockError(null);
  }

  async function handleUnlockSubmit(event: FormEvent, id: string) {
    event.preventDefault();
    if (!onUnlockItem || isUnlockSubmitting) return;
    if (!unlockPassword.trim()) {
      setUnlockError('Masukkan kata sandi PDF.');
      return;
    }

    setIsUnlockSubmitting(true);
    setUnlockError(null);
    try {
      const err = await onUnlockItem(id, unlockPassword);
      if (err) {
        setUnlockError(err);
      } else {
        setUnlockingRowId(null);
        setUnlockPassword('');
        setUnlockError(null);
      }
    } finally {
      setIsUnlockSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text">
      <ToolAppHeader />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      {/* Left/Main Stage (~70%) */}
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-6 sm:px-7"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Drag overlay when queue already has items */}
        {isDragActive && items.length > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-accent bg-base/88"
          >
            <div className="text-center">
              <p className="text-sm font-semibold text-text">
                Lepaskan file untuk masuk ke antrean
              </p>
              <p className="mt-1 text-xs text-text-secondary">
                File akan langsung masuk ke antrean.
              </p>
            </div>
          </div>
        )}

        {/* Header Row */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
              {title}
            </h1>
            <p className="mt-0.5 text-[12px] text-text-secondary">{subtitle}</p>
          </div>

          {items.length > 0 && (
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="secondary" size="md" onClick={onAddFilesClick}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tambah File</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={completedItems.length === 0}
                onClick={onClearCompleted}
                className="text-text-secondary hover:text-text"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Bersihkan yang Selesai</span>
              </Button>
            </div>
          )}
        </div>

        {/* Optional mode switcher slot */}
        {topSlot}

        {/* Empty State or Populated Queue Table */}
        {items.length === 0 ? (
          <ToolInputDropzone
            title={dropzoneTitle}
            description={dropzoneDescription}
            browseLabel={browseLabel}
            isDragActive={isDragActive}
            showRecentFiles={showRecentFiles}
            onBrowseFiles={onAddFilesClick}
            onPickRecentFile={onPickRecentFile}
            onRecentError={onRecentError}
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full min-w-[620px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border text-[12px] font-medium text-text-muted">
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Nama File
                  </th>
                  <th scope="col" className="w-44 px-4 py-2.5 font-medium">
                    Status
                  </th>
                  <th scope="col" className="w-52 px-4 py-2.5 font-medium">
                    {resultColumnHeader}
                  </th>
                  <th scope="col" className="w-44 px-4 py-2.5 text-right font-medium">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-[13px]">
                {items.map((item) => {
                  const isLargeFile = item.size > LARGE_FILE_WARNING_BYTES;
                  const isUnlockOpen = unlockingRowId === item.id && item.status === 'locked';

                  return (
                    <Fragment key={item.id}>
                      <tr className="h-[46px] transition-colors duration-150 hover:bg-hover">
                        {/* File Name */}
                        <td className="px-4 py-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <FileText
                              className="h-4 w-4 shrink-0 text-text-secondary"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span
                                  title={item.name}
                                  className="truncate font-medium text-text"
                                >
                                  {item.name}
                                </span>
                                {isLargeFile && (
                                  <span
                                    title="File berukuran besar, pemrosesan mungkin lebih lama"
                                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-warning-bg)] px-2 py-0.5 text-[10px] font-medium text-warning"
                                  >
                                    <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                                    File besar
                                  </span>
                                )}
                              </div>
                              {item.status === 'failed' && item.errorMessage && (
                                <p
                                  title={item.errorMessage}
                                  className="mt-0.5 truncate text-[11px] text-error"
                                >
                                  {item.errorMessage}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Status */}
                        <td className="px-4 py-2">
                          {item.status === 'queued' && (
                            <span className="inline-flex items-center rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] font-medium text-text-secondary">
                              Menunggu
                            </span>
                          )}

                          {item.status === 'processing' && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-text-secondary">
                                <span>Memproses</span>
                                <span className="font-mono-tabular text-text">
                                  {Math.round(item.progressPercent)}%
                                </span>
                              </div>
                              <div className="h-1 w-full overflow-hidden rounded-full bg-border">
                                <div
                                  className="h-full rounded-full bg-accent transition-all duration-150"
                                  style={{
                                    width: `${Math.max(5, Math.min(100, item.progressPercent))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          )}

                          {item.status === 'done' && (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-success-bg)] px-2.5 py-0.5 text-[11px] font-medium text-success">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Selesai
                            </span>
                          )}

                          {item.status === 'locked' && (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-error-bg)] px-2.5 py-0.5 text-[11px] font-medium text-error">
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              Butuh Kata Sandi
                            </span>
                          )}

                          {item.status === 'failed' && (
                            <span
                              title={item.errorMessage}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-error-bg)] px-2.5 py-0.5 text-[11px] font-medium text-error"
                            >
                              <AlertCircle className="h-3 w-3" aria-hidden="true" />
                              Gagal
                            </span>
                          )}

                          {item.status === 'canceled' && (
                            <span className="inline-flex items-center rounded-full bg-[var(--status-warning-bg)] px-2.5 py-0.5 text-[11px] font-medium text-warning">
                              Dibatalkan
                            </span>
                          )}
                        </td>

                        {/* Size / Output Result */}
                        <td className="whitespace-nowrap px-4 py-2 font-mono-tabular text-[12px] text-text-secondary">
                          {item.status === 'done' && item.resultSummary ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="text-text-secondary">{item.resultSummary}</span>
                              {item.resultHighlight && (
                                <span className="font-medium text-accent">
                                  {item.resultHighlight}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span>{formatFileSize(item.size)}</span>
                          )}
                        </td>

                        {/* Row Micro-Actions (28px height per DESIGN.md 5B) */}
                        <td className="whitespace-nowrap px-4 py-2 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {item.status === 'done' && item.output && (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => onSaveItem(item)}
                                >
                                  {save}
                                </Button>
                                {item.output.isPdf && onOpenItem && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => onOpenItem(item)}
                                  >
                                    Buka
                                  </Button>
                                )}
                              </>
                            )}

                            {item.status === 'processing' && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => onCancelItem(item.id)}
                              >
                                Batal
                              </Button>
                            )}

                            {item.status === 'locked' && (
                              <>
                                {onUnlockItem && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => openInlineUnlock(item.id)}
                                  >
                                    Buka Kunci
                                  </Button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onRemoveItem(item.id)}
                                  aria-label={`Hapus ${item.name}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-muted transition-colors duration-150 hover:bg-surface-elevated hover:text-error"
                                >
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </>
                            )}

                            {(item.status === 'failed' || item.status === 'canceled') && (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={isProcessing}
                                  onClick={() => onRetryItem(item.id)}
                                >
                                  <RotateCw className="h-3 w-3" aria-hidden="true" />
                                  <span>Coba Lagi</span>
                                </Button>
                                <button
                                  type="button"
                                  onClick={() => onRemoveItem(item.id)}
                                  aria-label={`Hapus ${item.name}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-muted transition-colors duration-150 hover:bg-surface-elevated hover:text-error"
                                >
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </>
                            )}

                            {item.status === 'queued' && (
                              <button
                                type="button"
                                onClick={() => onRemoveItem(item.id)}
                                aria-label={`Hapus ${item.name}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-muted transition-colors duration-150 hover:bg-surface-elevated hover:text-error"
                              >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Inline Password Unlock Row (UX_RULES.md Section 4 — no blocking modal) */}
                      {isUnlockOpen && (
                        <tr className="bg-surface-elevated/60">
                          <td colSpan={4} className="px-4 py-3">
                            <form
                              onSubmit={(e) => void handleUnlockSubmit(e, item.id)}
                              className="flex flex-wrap items-center gap-2.5"
                            >
                              <KeyRound
                                className="h-4 w-4 shrink-0 text-accent"
                                aria-hidden="true"
                              />
                              <span className="text-xs font-medium text-text">
                                Kata sandi untuk <span className="text-text-secondary">{item.name}</span>:
                              </span>
                              <div className="relative flex-1 min-w-[180px] max-w-xs">
                                <input
                                  type={showUnlockPassword ? 'text' : 'password'}
                                  autoFocus
                                  disabled={isUnlockSubmitting}
                                  value={unlockPassword}
                                  onChange={(e) => {
                                    setUnlockPassword(e.target.value);
                                    if (unlockError) setUnlockError(null);
                                  }}
                                  placeholder="Masukkan kata sandi PDF..."
                                  className="h-8 w-full rounded-md border border-border-control bg-base pr-8 pl-2.5 text-xs text-text placeholder:text-text-muted focus:border-accent"
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowUnlockPassword((prev) => !prev)}
                                  aria-label={
                                    showUnlockPassword
                                      ? 'Sembunyikan kata sandi'
                                      : 'Tampilkan kata sandi'
                                  }
                                  className="absolute top-1/2 right-1.5 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-text-muted hover:text-text"
                                >
                                  {showUnlockPassword ? (
                                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                  ) : (
                                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                  )}
                                </button>
                              </div>
                              <Button
                                type="submit"
                                variant="primary"
                                size="sm"
                                disabled={isUnlockSubmitting}
                              >
                                {isUnlockSubmitting ? (
                                  <>
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                    <span>Membuka kunci...</span>
                                  </>
                                ) : (
                                  <span>Buka Kunci</span>
                                )}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isUnlockSubmitting}
                                onClick={() => openInlineUnlock(item.id)}
                              >
                                Batal
                              </Button>
                              {unlockError && (
                                <span className="w-full text-xs text-error">{unlockError}</span>
                              )}
                            </form>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Right Settings Inspector (320px per DESIGN.md & reference/03-compress.jpeg) */}
      <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-surface lg:w-[320px] lg:border-t-0 lg:border-l">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-4">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold text-text">{settingsTitle}</h2>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {settingsContent}

          {/* In-Place Summary Card matching reference/03-compress.jpeg */}
          {items.length > 0 && (
            <div className="rounded-lg border border-border bg-base p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                Ringkasan
              </p>
              <p className="mt-1.5 font-mono-tabular text-[12px] text-text-secondary">
                <span className="text-text">
                  {completedItems.length} dari {items.length}
                </span>{' '}
                selesai
                {summaryHighlight && (
                  <>
                    {' · '}
                    <span className="font-semibold text-accent">{summaryHighlight}</span>
                  </>
                )}
              </p>
              {failedCount > 0 && (
                <p className="mt-1 text-[11px] text-error">
                  {failedCount} file perlu perhatian
                </p>
              )}
              {summaryNote && (
                <p className="mt-1 text-[11px] text-text-muted">{summaryNote}</p>
              )}
            </div>
          )}
        </div>

        {/* Sticky Inspector Footer */}
        <div className="shrink-0 border-t border-border p-4">
          {isProcessing ? (
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="lg"
                onClick={onCancelRemaining}
                className="flex-1 text-xs"
              >
                Batalkan Sisa
              </Button>
              {completedItems.length > 0 && (
                <Button
                  variant="primary"
                  size="lg"
                  disabled={isSavingAll}
                  onClick={onSaveAll}
                  className="flex-1 text-xs"
                >
                  {saveAll} ({completedItems.length})
                </Button>
              )}
            </div>
          ) : completedItems.length > 0 && runnableItems.length === 0 ? (
            <Button
              variant="primary"
              size="lg"
              disabled={isSavingAll}
              onClick={onSaveAll}
              className="w-full"
            >
              {isSavingAll ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Menyiapkan...</span>
                </>
              ) : (
                <span>
                  {completedItems.length === 1
                    ? `${save} File`
                    : `${saveAll} (${completedItems.length})`}
                </span>
              )}
            </Button>
          ) : (
            <div className="space-y-2">
              <Button
                variant="primary"
                size="lg"
                disabled={runnableItems.length === 0}
                onClick={onProcessAll}
                className="w-full"
              >
                <span>
                  {processButtonLabel ?? `Proses Semua (${runnableItems.length})`}
                </span>
              </Button>
              {completedItems.length > 0 && (
                <Button
                  variant="secondary"
                  size="md"
                  disabled={isSavingAll}
                  onClick={onSaveAll}
                  className="w-full text-xs"
                >
                  {completedItems.length === 1
                    ? `${save} Selesai (1)`
                    : `${saveAll} (${completedItems.length})`}
                </Button>
              )}
            </div>
          )}
        </div>
      </aside>
      </div>
    </div>
  );
}
