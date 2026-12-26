import { afterEach, describe, expect, it } from 'vitest';
import { getSaveTerminology } from '../../utils/platform.ts';
import { setDesktopBridgeAdapter, webFallbackBridge } from '../desktopBridge/index.ts';
import { buildSaveFilters, extractFolderName } from '../file/index.ts';

async function readCssSource(relativePath: string): Promise<string> {
  const fsModule = 'node:fs/promises';
  const { readFile } = (await import(/* @vite-ignore */ fsModule)) as {
    readFile: (path: URL, encoding: 'utf8') => Promise<string>;
  };
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

const srcFiles = import.meta.glob(['/src/**/*.ts', '/src/**/*.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const productSourceEntries = Object.entries(srcFiles).filter(
  ([filePath]) => !filePath.includes('/__tests__/'),
);

function stripCommentLines(source: string): string {
  return source
    .split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n');
}

describe('UI localization, terminology & contrast token regressions', () => {
  afterEach(() => {
    setDesktopBridgeAdapter(webFallbackBridge);
  });

  it('returns 100% Indonesian terminology from getSaveTerminology for web and desktop runtimes', () => {
    setDesktopBridgeAdapter(webFallbackBridge);
    expect(getSaveTerminology()).toEqual({
      save: 'Unduh',
      saveAll: 'Unduh Semua (.zip)',
      saveAsPdf: 'Unduh PDF',
      engineLabel: 'Mesin Lokal Offline',
    });

    setDesktopBridgeAdapter({
      ...webFallbackBridge,
      runtime: 'tauri',
    });
    expect(getSaveTerminology()).toEqual({
      save: 'Simpan',
      saveAll: 'Simpan Semua ke Folder',
      saveAsPdf: 'Simpan sebagai PDF',
      engineLabel: 'Mesin Desktop Offline',
    });
  });

  it.each([
    { defaultName: 'hasil.pdf', mimeType: undefined, expected: [{ name: 'Dokumen PDF', extensions: ['pdf'] }] },
    { defaultName: 'arsip.zip', mimeType: undefined, expected: [{ name: 'Arsip ZIP', extensions: ['zip'] }] },
    { defaultName: 'halaman.png', mimeType: undefined, expected: [{ name: 'Gambar PNG', extensions: ['png'] }] },
    { defaultName: 'foto.jpg', mimeType: undefined, expected: [{ name: 'Gambar JPEG', extensions: ['jpg', 'jpeg'] }] },
    { defaultName: 'catatan.txt', mimeType: undefined, expected: [{ name: 'Dokumen Teks', extensions: ['txt'] }] },
    { defaultName: 'file.bin', mimeType: 'application/pdf', expected: [{ name: 'Dokumen PDF', extensions: ['pdf'] }] },
  ])('builds localized Indonesian OS save filters for $defaultName', ({ defaultName, mimeType, expected }) => {
    expect(buildSaveFilters({ defaultName, mimeType })).toEqual(expected);
  });

  it('uses "Perangkat Lokal" fallback for empty folder paths while preserving real folder names', () => {
    expect(extractFolderName('')).toBe('Perangkat Lokal');
    expect(extractFolderName('   ')).toBe('Perangkat Lokal');
    expect(extractFolderName(null)).toBe('Perangkat Lokal');
    expect(extractFolderName(undefined)).toBe('Perangkat Lokal');
    expect(extractFolderName('D:\\Docs\\Finance')).toBe('Finance');
    expect(extractFolderName('/Users/alice/Laporan')).toBe('Laporan');
  });

  it('preserves WCAG contrast tokens in src/index.css', async () => {
    const indexCss = await readCssSource('../../index.css');
    expect(indexCss).toMatch(/--text-muted:\s*#8E96A3\b/i);
    expect(indexCss).toMatch(/--color-text-muted:\s*#8E96A3\b/i);
    expect(indexCss).toMatch(/--border-control:\s*#656E7B\b/i);
    expect(indexCss).toMatch(/--color-border-control:\s*#656E7B\b/i);
  });

  it('keeps dead UI files removed and prevents reintroduction of deprecated fallback strings', () => {
    const removedFiles = [
      'PdfToImagePanel.tsx',
      'PdfToImagePageCard.tsx',
      'PdfSearchBar.tsx',
      'WorkspaceTabBar.tsx',
    ];

    const allPaths = Object.keys(srcFiles);
    for (const deadFile of removedFiles) {
      expect(allPaths.some((p) => p.endsWith(`/${deadFile}`))).toBe(false);
    }

    const forbiddenCopy = [
      'Selamat Pagi, Mari Mulai Hari Ini!',
      'Local Device',
      'kanvas crop',
      'di viewer',
      'Tauri v2',
      'WIA/TWAIN/eSCL',
    ];

    expect(productSourceEntries.length).toBeGreaterThan(0);
    for (const [filePath, content] of productSourceEntries) {
      const codeAndUiText = stripCommentLines(content);
      for (const phrase of forbiddenCopy) {
        expect(codeAndUiText, `${filePath} reintroduced deprecated text: ${phrase}`).not.toContain(
          phrase,
        );
      }
    }
  });
});
