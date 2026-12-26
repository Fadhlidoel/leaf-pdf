import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import type {
  FileAdapter,
  FileFilter,
  OpenedFile,
  OpenFilesOptions,
  SaveFileOptions,
} from './types.ts';
import { extractLocationFromPath } from './webFileAdapter.ts';

function toUint8Array(data: ArrayBuffer | Uint8Array): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/**
 * Extracts the file name from either a Windows (`\\`) or POSIX (`/`) path.
 */
export function extractFileNameFromPath(filePath: string): string {
  const trimmed = filePath.trim().replace(/[\\/]+$/, '');
  const sepIdx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return sepIdx >= 0 ? trimmed.slice(sepIdx + 1) : trimmed;
}

/**
 * Infers a MIME type from a file name extension for disk-read files in Tauri v2.
 */
export function inferMimeTypeFromName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lower.endsWith('.pptx')) {
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  }
  return 'application/octet-stream';
}

/**
 * Builds native OS Save dialog file filters based on the default file name or MIME type.
 */
export function buildSaveFilters(options: SaveFileOptions): FileFilter[] {
  const lower = options.defaultName.toLowerCase();
  const mime = (options.mimeType ?? '').toLowerCase();

  if (lower.endsWith('.pdf') || mime.includes('pdf')) {
    return [{ name: 'PDF Document', extensions: ['pdf'] }];
  }
  if (lower.endsWith('.zip') || mime.includes('zip')) {
    return [{ name: 'ZIP Archive', extensions: ['zip'] }];
  }
  if (lower.endsWith('.png') || mime === 'image/png') {
    return [{ name: 'PNG Image', extensions: ['png'] }];
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || mime === 'image/jpeg') {
    return [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }];
  }
  if (lower.endsWith('.txt') || mime.startsWith('text/plain')) {
    return [{ name: 'Text Document', extensions: ['txt'] }];
  }
  return [];
}

/**
 * Native Tauri v2 FileAdapter powered by `@tauri-apps/plugin-dialog` and `@tauri-apps/plugin-fs`.
 * Enables direct disk open/save and path-based Recent Files without duplicating bytes into IndexedDB.
 */
export const tauriFileAdapter: FileAdapter = {
  supportsNativePaths: true,

  async openFiles(options?: OpenFilesOptions): Promise<OpenedFile[]> {
    const selected = await open({
      multiple: Boolean(options?.multiple),
      directory: false,
      filters: options?.filters?.map((filter) => ({
        name: filter.name,
        extensions: filter.extensions.map((ext) => ext.replace(/^\./, '')),
      })),
    });

    if (!selected) {
      return [];
    }

    const paths = Array.isArray(selected) ? selected : [selected];
    const results = await Promise.all(
      paths.map((filePath) => tauriFileAdapter.readFileByPath!(filePath)),
    );
    return results;
  },

  async readFileByPath(filePath: string): Promise<OpenedFile> {
    const data = await readFile(filePath);
    const name = extractFileNameFromPath(filePath);
    const location = extractLocationFromPath(filePath);

    return {
      name,
      size: data.byteLength,
      type: inferMimeTypeFromName(name),
      data,
      filePath,
      path: filePath,
      location,
    };
  },

  async saveFile(data: ArrayBuffer | Uint8Array, options: SaveFileOptions): Promise<string | void> {
    const filters = buildSaveFilters(options);
    const targetPath = await save({
      defaultPath: options.defaultPath ?? options.defaultName,
      filters: filters.length > 0 ? filters : undefined,
    });

    if (!targetPath) {
      return undefined;
    }

    await writeFile(targetPath, toUint8Array(data));
    return targetPath;
  },

  async writeFileByPath(filePath: string, data: ArrayBuffer | Uint8Array): Promise<void> {
    await writeFile(filePath, toUint8Array(data));
  },
};
