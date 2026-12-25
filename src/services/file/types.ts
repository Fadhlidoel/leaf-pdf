export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface OpenedFile {
  name: string;
  size: number;
  type: string;
  data: Uint8Array;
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
  mimeType?: string;
}

export interface FileAdapter {
  openFiles(options?: OpenFilesOptions): Promise<OpenedFile[]>;
  saveFile(data: ArrayBuffer | Uint8Array, options: SaveFileOptions): Promise<void>;
}
