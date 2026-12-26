export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface OpenedFile {
  name: string;
  size: number;
  type: string;
  data: Uint8Array;
  /** Canonical native OS file path when provided by desktop wrapper (Tauri v2) */
  filePath?: string;
  /** Full or relative file path when available from OS/webview/drop */
  path?: string;
  /** Parent directory path or folder label derived from path */
  location?: string;
}

export interface OpenFilesOptions {
  multiple?: boolean;
  filters?: FileFilter[];
}

export interface SaveFileOptions {
  defaultName: string;
  /** Optional preferred destination path on desktop (Tauri v2) */
  defaultPath?: string;
  mimeType?: string;
}

export interface FileAdapter {
  /** True when the active adapter can read/write directly from disk using native filePath */
  readonly supportsNativePaths?: boolean;
  openFiles(options?: OpenFilesOptions): Promise<OpenedFile[]>;
  saveFile(data: ArrayBuffer | Uint8Array, options: SaveFileOptions): Promise<string | void>;
  /** Reads a file directly from disk by native filePath (desktop / Tauri v2 adapter) */
  readFileByPath?(filePath: string): Promise<OpenedFile>;
  /** Writes bytes directly to disk at native filePath (desktop / Tauri v2 adapter) */
  writeFileByPath?(filePath: string, data: ArrayBuffer | Uint8Array): Promise<void>;
}
