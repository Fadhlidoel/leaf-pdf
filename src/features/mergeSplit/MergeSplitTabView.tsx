import { useCallback, useRef } from 'react';
import { ToolAppHeader, type TabProgress } from '../../components';
import type { OpenedPdfDocument } from '../home';
import { MergeGridWorkspace } from './MergeGridWorkspace.tsx';
import { SplitGridWorkspace } from './SplitGridWorkspace.tsx';

export type MergeSplitMode = 'merge' | 'split';

interface MergeSplitTabViewProps {
  mode: MergeSplitMode;
  onModeChange: (mode: MergeSplitMode) => void;
  onOpenDocument: (doc: OpenedPdfDocument) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

/**
 * Pattern 2: Unified Visual Grid for Merge & Split PDF inside 1 Dedicated Tool Tab.
 * Matches reference/04-merge.jpeg & reference/05-split.jpeg with 52px ToolAppHeader,
 * independent stage/inspector scrolling, and preserved state across mode switches.
 */
export function MergeSplitTabView({
  mode,
  onModeChange,
  onOpenDocument,
  onDocumentSaved,
  onProgressChange,
}: MergeSplitTabViewProps) {
  const mergeProgressRef = useRef<TabProgress>({ isProcessing: false });
  const splitProgressRef = useRef<TabProgress>({ isProcessing: false });

  const emitCombinedProgress = useCallback(() => {
    if (mergeProgressRef.current.isProcessing) {
      onProgressChange?.(mergeProgressRef.current);
    } else if (splitProgressRef.current.isProcessing) {
      onProgressChange?.(splitProgressRef.current);
    } else {
      onProgressChange?.({ isProcessing: false });
    }
  }, [onProgressChange]);

  const handleMergeProgress = useCallback(
    (progress: TabProgress) => {
      mergeProgressRef.current = progress;
      emitCombinedProgress();
    },
    [emitCombinedProgress],
  );

  const handleSplitProgress = useCallback(
    (progress: TabProgress) => {
      splitProgressRef.current = progress;
      emitCombinedProgress();
    },
    [emitCombinedProgress],
  );

  const modeSwitcher = (
    <div
      role="tablist"
      aria-label="Mode Gabung & Pisah PDF"
      className="inline-flex items-center rounded-md border border-border bg-surface p-0.5"
    >
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'merge'}
        onClick={() => onModeChange('merge')}
        className={`h-8 rounded-[5px] px-3.5 text-xs font-semibold transition-colors duration-150 ${
          mode === 'merge'
            ? 'bg-accent text-accent-ink'
            : 'text-text-secondary hover:bg-hover hover:text-text'
        }`}
      >
        Gabung
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'split'}
        onClick={() => onModeChange('split')}
        className={`h-8 rounded-[5px] px-3.5 text-xs font-semibold transition-colors duration-150 ${
          mode === 'split'
            ? 'bg-accent text-accent-ink'
            : 'text-text-secondary hover:bg-hover hover:text-text'
        }`}
      >
        Pisah
      </button>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text">
      <ToolAppHeader />

      <div
        className={
          mode === 'merge'
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
            : 'hidden'
        }
      >
        <MergeGridWorkspace
          modeSwitcher={modeSwitcher}
          onOpenMergedDocument={onOpenDocument}
          onDocumentSaved={onDocumentSaved}
          onProgressChange={handleMergeProgress}
        />
      </div>

      <div
        className={
          mode === 'split'
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
            : 'hidden'
        }
      >
        <SplitGridWorkspace
          modeSwitcher={modeSwitcher}
          onOpenExtractedDocument={onOpenDocument}
          onDocumentSaved={onDocumentSaved}
          onProgressChange={handleSplitProgress}
        />
      </div>
    </div>
  );
}
