import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DesktopBridgeUnavailableError,
  getDesktopBridge,
  getDesktopToolStatus,
  setDesktopBridgeAdapter,
  webFallbackBridge,
} from '../desktopBridge/index.ts';
import { initDesktopRuntime } from '../desktopBridge/tauriBootstrap.ts';
import {
  buildSaveFilters,
  extractFileNameFromPath,
  extractFolderName,
  extractLocationFromPath,
  fileService,
  inferMimeTypeFromName,
  resetFileAdapter,
  setFileAdapter,
} from '../file/index.ts';
import {
  buildTrainedDataUrl,
  resetOcrAssetConfig,
  resolveOcrModelCodes,
  resolveTesseractWorkerOptions,
  setOcrAssetConfig,
} from '../ocr/ocrAssets.ts';
import { dataUrlToUint8Array } from '../signature/signatureService.ts';

describe('Desktop Tool Bridge contract', () => {
  afterEach(() => {
    setDesktopBridgeAdapter(webFallbackBridge);
  });

  it('reports web fallback unavailability cleanly and supports desktop adapter swap', async () => {
    expect(getDesktopBridge().runtime).toBe('web');
    const gsStatus = await getDesktopToolStatus('ghostscript');
    expect(gsStatus.available).toBe(false);

    await expect(
      getDesktopBridge().compressWithGhostscript({
        fileName: 'big.pdf',
        data: new Uint8Array([1, 2, 3]),
        preset: 'ebook',
      }),
    ).rejects.toBeInstanceOf(DesktopBridgeUnavailableError);

    setDesktopBridgeAdapter({
      ...webFallbackBridge,
      runtime: 'tauri',
      getToolStatus: async (tool) => ({
        tool,
        available: true,
        runtime: 'tauri',
        version: '10.0.0',
      }),
    });

    const tauriStatus = await getDesktopToolStatus('ghostscript');
    expect(tauriStatus.available).toBe(true);
    expect(tauriStatus.runtime).toBe('tauri');
  });
});

describe('Path-based FileAdapter contract', () => {
  afterEach(() => {
    resetFileAdapter();
  });

  it('extracts parent folder paths on Windows and POSIX', () => {
    expect(extractLocationFromPath('D:\\Docs\\Finance\\Q1.pdf')).toBe('D:\\Docs\\Finance');
    expect(extractFolderName('D:\\Docs\\Finance')).toBe('Finance');
    expect(extractLocationFromPath('/Users/alice/Documents/a.pdf')).toBe('Users/alice/Documents');
  });

  it('rejects native path read on web fallback and delegates on Tauri adapter', async () => {
    expect(fileService.supportsNativePaths).toBe(false);
    await expect(fileService.readFileByPath!('D:\\test.pdf')).rejects.toThrow();

    const readSpy = vi.fn(async (filePath: string) => ({
      name: 'test.pdf',
      size: 5,
      type: 'application/pdf',
      data: new Uint8Array([37, 80, 68, 70, 45]),
      filePath,
      path: filePath,
      location: 'D:',
    }));

    setFileAdapter({
      supportsNativePaths: true,
      openFiles: async () => [],
      saveFile: async () => 'D:\\saved.pdf',
      readFileByPath: readSpy,
    });

    expect(fileService.supportsNativePaths).toBe(true);
    const opened = await fileService.readFileByPath!('D:\\test.pdf');
    expect(opened.filePath).toBe('D:\\test.pdf');
    expect(readSpy).toHaveBeenCalledWith('D:\\test.pdf');
  });

  it('extracts filenames, infers MIME types, builds Save dialog filters, and skips Tauri bootstrap outside desktop', () => {
    expect(extractFileNameFromPath('D:\\Docs\\Laporan 2026.pdf')).toBe('Laporan 2026.pdf');
    expect(extractFileNameFromPath('/home/user/notes.txt')).toBe('notes.txt');
    expect(inferMimeTypeFromName('doc.PDF')).toBe('application/pdf');
    expect(inferMimeTypeFromName('archive.zip')).toBe('application/zip');
    expect(buildSaveFilters({ defaultName: 'out.pdf' })).toEqual([
      { name: 'PDF Document', extensions: ['pdf'] },
    ]);
    expect(initDesktopRuntime()).toBe(false);
  });
});

describe('Offline OCR asset resolver & Signature utilities', () => {
  afterEach(() => {
    resetOcrAssetConfig();
    vi.restoreAllMocks();
  });

  it('resolves model codes and local traineddata URLs', () => {
    expect(resolveOcrModelCodes('ind+eng')).toEqual(['ind', 'eng']);
    expect(resolveOcrModelCodes('ind')).toEqual(['ind']);
    expect(buildTrainedDataUrl('eng')).toBe('/ocr/tessdata/eng.traineddata.gz');
  });

  it('uses local worker/core/tessdata when local assets probe ok and blocks CDN in offlineOnly mode', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({ 'content-type': 'application/octet-stream' }),
      })),
    );

    const localRes = await resolveTesseractWorkerOptions('ind+eng');
    expect(localRes.usingLocalAssets).toBe(true);
    expect(localRes.workerOptions.workerBlobURL).toBe(false);
    expect(localRes.workerOptions.langPath).toBe('/ocr/tessdata');

    setOcrAssetConfig({ offlineOnly: true });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        headers: new Headers(),
      })),
    );

    await expect(resolveTesseractWorkerOptions('eng')).rejects.toThrow(/offline/i);
  });

  it('decodes base64 PNG signature data URLs into bytes', () => {
    const bytes = dataUrlToUint8Array('data:image/png;base64,iVBORw0KGgo=');
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50);
    expect(bytes[2]).toBe(0x4e);
    expect(bytes[3]).toBe(0x47);
  });
});
