export type ToolTabKind = 'compress' | 'convert' | 'ocr' | 'merge-split' | 'scan';

export type ShellTabKind = 'document' | ToolTabKind;

export interface TabProgress {
  isProcessing: boolean;
  /** Optional compact progress text shown in tab title, e.g. "2/5" or "45%" */
  label?: string;
}

export interface ShellTabDescriptor {
  id: string;
  kind: ShellTabKind;
  title: string;
  isDirty?: boolean;
  progress?: TabProgress;
}

export interface StatusBarViewerInfo {
  pageSummary?: string;
  zoomPercent?: number;
  readingMode?: boolean;
  onToggleReadingMode?: () => void;
}
