import { useEffect, useState } from 'react';
import { FileText, FolderOpen, Upload } from 'lucide-react';
import { Button } from '../Button.tsx';
import {
  getRecentFileData,
  listRecentFiles,
  type RecentFileEntry,
} from '../../services/recentFiles';
import { formatFileSize } from '../../features/home/types.ts';
import type { OpenedFile } from '../../services/file';

interface ToolInputDropzoneProps {
  title: string;
  description: string;
  browseLabel?: string;
  isDragActive: boolean;
  showRecentFiles?: boolean;
  onBrowseFiles: () => void;
  onPickRecentFile?: (file: OpenedFile) => void;
  onRecentError?: (message: string) => void;
}

/**
 * Shared 3-way input empty state (Drag & Drop + Browse Files + Pick from Recent 3-5 files)
 * per UX_RULES.md Section 1.2 & Section 3C.
 */
export function ToolInputDropzone({
  title,
  description,
  browseLabel = 'Browse Files',
  isDragActive,
  showRecentFiles = true,
  onBrowseFiles,
  onPickRecentFile,
  onRecentError,
}: ToolInputDropzoneProps) {
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);
  const [loadingRecentId, setLoadingRecentId] = useState<string | null>(null);

  useEffect(() => {
    if (!showRecentFiles) return;
    let cancelled = false;
    void listRecentFiles(8)
      .then((entries) => {
        if (!cancelled) {
          setRecentFiles(entries.filter((entry) => entry.hasLocalCopy).slice(0, 5));
        }
      })
      .catch(() => {
        if (!cancelled) setRecentFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [showRecentFiles]);

  async function handleSelectRecent(entry: RecentFileEntry) {
    if (!onPickRecentFile || loadingRecentId) return;
    setLoadingRecentId(entry.id);
    try {
      const data = await getRecentFileData(entry.id);
      if (!data) {
        onRecentError?.(`Salinan lokal untuk "${entry.name}" tidak tersedia.`);
        return;
      }
      onPickRecentFile({
        name: entry.name,
        size: data.byteLength,
        type: 'application/pdf',
        data,
        path: entry.path,
        location: entry.location,
      });
    } catch {
      onRecentError?.(`Gagal memuat "${entry.name}" dari riwayat lokal.`);
    } finally {
      setLoadingRecentId(null);
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div
        className={`flex min-h-[260px] flex-1 flex-col items-center justify-center rounded-[10px] border-[1.5px] border-dashed px-6 py-12 text-center transition-colors duration-150 ${
          isDragActive
            ? 'border-accent bg-[rgba(203,242,61,0.06)]'
            : 'border-border-strong bg-surface-elevated/40'
        }`}
      >
        <Upload
          className={`h-9 w-9 transition-colors duration-150 ${
            isDragActive ? 'text-accent' : 'text-text-muted'
          }`}
          aria-hidden="true"
        />
        <p className="mt-3 text-sm font-semibold text-text">{title}</p>
        <p className="mt-1 max-w-md text-xs text-text-secondary">{description}</p>
        <div className="mt-5">
          <Button variant="secondary" size="md" onClick={onBrowseFiles}>
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            <span>{browseLabel}</span>
          </Button>
        </div>
      </div>

      {showRecentFiles && onPickRecentFile && recentFiles.length > 0 && (
        <section aria-label="Pilih dari file terbaru" className="space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
            Pick from Recent Files
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {recentFiles.map((entry) => {
              const isLoading = loadingRecentId === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  disabled={Boolean(loadingRecentId)}
                  onClick={() => void handleSelectRecent(entry)}
                  className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-elevated px-3 py-2.5 text-left transition-colors duration-150 hover:border-border-strong hover:bg-hover disabled:opacity-50"
                >
                  <FileText
                    className="h-4 w-4 shrink-0 text-text-secondary"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-text">{entry.name}</p>
                    <p className="font-mono-tabular text-[11px] text-text-muted">
                      {entry.numPages > 0 ? `${entry.numPages} pages · ` : ''}
                      {formatFileSize(entry.size)}
                      {isLoading ? ' · Loading...' : ''}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
