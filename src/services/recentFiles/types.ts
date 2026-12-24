export interface RecentFileEntry {
  id: string;
  name: string;
  size: number;
  numPages: number;
  lastOpenedAt: number;
  hasLocalCopy: boolean;
}

export interface RecordRecentFileInput {
  name: string;
  size: number;
  numPages: number;
  data?: Uint8Array;
}
