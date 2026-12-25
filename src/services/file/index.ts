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

export const fileService: FileAdapter = {
  openFiles: (options) => activeAdapter.openFiles(options),
  saveFile: (data, options) => activeAdapter.saveFile(data, options),
};

export {
  extractFolderName,
  extractLocationFromPath,
  resolveBrowserFileLocation,
} from './webFileAdapter.ts';

export type {
  FileAdapter,
  FileFilter,
  OpenedFile,
  OpenFilesOptions,
  SaveFileOptions,
} from './types.ts';
