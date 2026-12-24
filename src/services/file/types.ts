export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface OpenedFile {
  name: string;
  size: number;
  type: string;
  data: Uint8Array;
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
