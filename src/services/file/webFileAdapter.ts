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
 * Browser-based FileAdapter implementation.
 * Swap with a Tauri v2 adapter in Fase 6 without changing UI code.
 */
export const webFileAdapter: FileAdapter = {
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
          selected.map(async (file): Promise<OpenedFile> => ({
            name: file.name,
            size: file.size,
            type: file.type || 'application/octet-stream',
            data: new Uint8Array(await file.arrayBuffer()),
          })),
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
