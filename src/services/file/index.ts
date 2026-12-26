import type { FileAdapter } from './types.ts';
import { webFileAdapter } from './webFileAdapter.ts';

let activeAdapter: FileAdapter = webFileAdapter;

export function getFileService(): FileAdapter {
  return activeAdapter;
}

/**
 * Allows replacing the browser adapter (for example with a Tauri v2 adapter) at app startup.
 */
export function setFileAdapter(adapter: FileAdapter): void {
  activeAdapter = adapter;
}

/**
 * Resets the active FileAdapter back to the browser fallback (useful for tests).
 */
export function resetFileAdapter(): void {
  activeAdapter = webFileAdapter;
}

export const fileService: FileAdapter = {
  get supportsNativePaths(): boolean {
    return Boolean(activeAdapter.supportsNativePaths);
  },
  openFiles: (options) => activeAdapter.openFiles(options),
  saveFile: (data, options) => activeAdapter.saveFile(data, options),
  readFileByPath: (filePath) => {
    if (!activeAdapter.readFileByPath) {
      return Promise.reject(
        new Error('Adapter file saat ini tidak mendukung pembacaan langsung dari path disk.'),
      );
    }
    return activeAdapter.readFileByPath(filePath);
  },
  writeFileByPath: (filePath, data) => {
    if (!activeAdapter.writeFileByPath) {
      return Promise.reject(
        new Error('Adapter file saat ini tidak mendukung penulisan langsung ke path disk.'),
      );
    }
    return activeAdapter.writeFileByPath(filePath, data);
  },
};

export {
  buildSaveFilters,
  extractFileNameFromPath,
  inferMimeTypeFromName,
  tauriFileAdapter,
} from './tauriFileAdapter.ts';
export {
  extractFolderName,
  extractLocationFromPath,
  resolveBrowserFileLocation,
  webFileAdapter,
} from './webFileAdapter.ts';

export type {
  FileAdapter,
  FileFilter,
  OpenedFile,
  OpenFilesOptions,
  SaveFileOptions,
} from './types.ts';
