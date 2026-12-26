import type {
  FileAdapter,
  FileFilter,
  OpenedFile,
  OpenFilesOptions,
  SaveFileOptions,
} from './types.ts';

function buildAcceptAttr(filters?: FileFilter[]): string {
  if (!filters?.length) return '';
  return filters
    .flatMap((filter) => filter.extensions.map((ext) => (ext.startsWith('.') ? ext : `.${ext}`)))
    .join(',');
}

function toBlobPart(data: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (data instanceof ArrayBuffer) {
    return data.slice(0);
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

/**
 * Extracts a normalized parent directory path from a full/relative file path.
 * Returns undefined if no directory segment is present.
 */
export function extractLocationFromPath(rawPath?: string | null): string | undefined {
  if (!rawPath) return undefined;
  const cleaned = rawPath.trim().replace(/^\/+/, '');
  if (!cleaned) return undefined;

  const sepIdx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  if (sepIdx <= 0) return undefined;

  const dir = cleaned.slice(0, sepIdx).replace(/[\\/]+$/, '');
  return dir || undefined;
}

/**
 * Extracts the leaf folder name from a directory path (e.g. "D:\\Docs\\Financials" -> "Financials").
 */
export function extractFolderName(locationPath?: string | null): string {
  if (!locationPath) return 'Perangkat Lokal';
  const cleaned = locationPath.trim().replace(/[\\/]+$/, '');
  if (!cleaned) return 'Perangkat Lokal';

  const sepIdx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  if (sepIdx < 0) return cleaned;
  const leaf = cleaned.slice(sepIdx + 1);
  return leaf || cleaned;
}

/**
 * Resolves the best available path and parent location from a browser File object.
 */
export function resolveBrowserFileLocation(
  file: File,
  entryFullPath?: string,
): { path?: string; location?: string } {
  const fileWithPath = file as File & { path?: string };
  const rawPath =
    (typeof fileWithPath.path === 'string' && fileWithPath.path.trim()) ||
    (typeof entryFullPath === 'string' && entryFullPath.trim()) ||
    (typeof file.webkitRelativePath === 'string' && file.webkitRelativePath.trim()) ||
    undefined;

  if (!rawPath) {
    return {};
  }

  const location = extractLocationFromPath(rawPath);
  return {
    path: rawPath,
    location,
  };
}

/**
 * Browser-based FileAdapter implementation.
 * Swap with a Tauri v2 adapter in Fase 6 without changing UI code.
 */
export const webFileAdapter: FileAdapter = {
  supportsNativePaths: false,

  async openFiles(options?: OpenFilesOptions): Promise<OpenedFile[]> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = Boolean(options?.multiple);
      const accept = buildAcceptAttr(options?.filters);
      if (accept) {
        input.accept = accept;
      }

      input.addEventListener('change', async () => {
        const selected = Array.from(input.files ?? []);
        const files = await Promise.all(
          selected.map(async (file): Promise<OpenedFile> => {
            const loc = resolveBrowserFileLocation(file);
            return {
              name: file.name,
              size: file.size,
              type: file.type || 'application/octet-stream',
              data: new Uint8Array(await file.arrayBuffer()),
              filePath: loc.path,
              path: loc.path,
              location: loc.location,
            };
          }),
        );
        resolve(files);
      });

      input.addEventListener('cancel', () => resolve([]));
      input.click();
    });
  },

  async saveFile(data: ArrayBuffer | Uint8Array, options: SaveFileOptions): Promise<void> {
    const blob = new Blob([toBlobPart(data)], {
      type: options.mimeType ?? 'application/pdf',
    });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = options.defaultName;
      link.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  },
};
