export interface RecentFileEntry {
  id: string;
  name: string;
  size: number;
  numPages: number;
  lastOpenedAt: number;
  hasLocalCopy: boolean;
  /** Canonical native OS file path for direct disk opening in Tauri v2 */
  filePath?: string;
  /** Full or relative path of the file when available */
  path?: string;
  /** Parent folder path of the file */
  location?: string;
}

export interface RecordRecentFileInput {
  name: string;
  size: number;
  numPages: number;
  filePath?: string;
  path?: string;
  location?: string;
  data?: Uint8Array;
}
