import { BookOpen } from 'lucide-react';
import { getSaveTerminology } from '../../utils/platform.ts';
import type { ShellTabDescriptor, StatusBarViewerInfo } from './types.ts';

interface BottomStatusBarProps {
  tabs: ShellTabDescriptor[];
  viewerInfo?: StatusBarViewerInfo | null;
  version?: string;
}

export function BottomStatusBar({
  tabs,
  viewerInfo = null,
  version = 'v0.1.0',
}: BottomStatusBarProps) {
  const { engineLabel } = getSaveTerminology();
  const processingTabs = tabs.filter((tab) => tab.progress?.isProcessing);
  const activeJob = processingTabs[0];

  return (
    <footer
      aria-label="Status bar aplikasi"
      className="flex h-7 shrink-0 select-none items-center justify-between gap-4 border-t border-border bg-surface px-3 text-[11px] font-medium text-text-muted"
    >
      {/* Left: Engine indicator & background job status */}
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="inline-flex shrink-0 items-center gap-1.5 text-text-secondary">
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              activeJob ? 'bg-accent animate-pulse' : 'bg-success'
            }`}
          />
          <span>{engineLabel}</span>
        </span>

        {activeJob ? (
          <>
            <span aria-hidden="true" className="text-border-strong">
              |
            </span>
            <span className="truncate text-text">
              {activeJob.title}
              {activeJob.progress?.label ? (
                <span className="ml-1 font-mono-tabular text-accent">
                  ({activeJob.progress.label})
                </span>
              ) : (
                <span className="ml-1 text-text-secondary">sedang memproses...</span>
              )}
              {processingTabs.length > 1 && (
                <span className="ml-1.5 font-mono-tabular text-text-muted">
                  +{processingTabs.length - 1} lainnya
                </span>
              )}
            </span>
          </>
        ) : tabs.length > 0 ? (
          <>
            <span aria-hidden="true" className="text-border-strong">
              |
            </span>
            <span className="font-mono-tabular text-text-muted">
              {tabs.length} tab aktif
            </span>
          </>
        ) : null}
      </div>

      {/* Right: Viewer controls & app version */}
      <div className="flex shrink-0 items-center gap-3">
        {viewerInfo?.pageSummary && (
          <span className="font-mono-tabular text-text-secondary">
            {viewerInfo.pageSummary}
          </span>
        )}

        {viewerInfo?.onToggleReadingMode && (
          <button
            type="button"
            onClick={viewerInfo.onToggleReadingMode}
            aria-pressed={Boolean(viewerInfo.readingMode)}
            className={`inline-flex h-5 items-center gap-1 rounded-sm px-1.5 transition-colors duration-150 ${
              viewerInfo.readingMode
                ? 'bg-[var(--accent-soft)] text-accent'
                : 'text-text-muted hover:bg-hover hover:text-text'
            }`}
          >
            <BookOpen className="h-3 w-3" aria-hidden="true" />
            <span>Reading Mode</span>
          </button>
        )}

        {typeof viewerInfo?.zoomPercent === 'number' && (
          <span className="font-mono-tabular text-text-secondary">
            {Math.round(viewerInfo.zoomPercent)}%
          </span>
        )}

        <span className="font-mono-tabular text-text-muted">{version}</span>
      </div>
    </footer>
  );
}
