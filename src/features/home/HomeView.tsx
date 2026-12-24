import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  FileOutput,
  FilePlus2,
  FileText,
  FolderOpen,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Minimize2,
  ScanLine,
  Scissors,
  X,
} from 'lucide-react';
import { Button, CommandPalette, type CommandItem } from '../../components';
import { fileService, type OpenedFile } from '../../services/file';
import { inspectPdfBytes, validatePdfFile } from '../../services/pdf';
import type { ConvertDirection } from '../convert';
import type { OpenedPdfDocument } from './types.ts';

interface HomeViewProps {
  onOpenDocument: (doc: OpenedPdfDocument) => void;
  onOpenMerge: () => void;
  onOpenSplit: () => void;
  onOpenConvert: (direction?: ConvertDirection) => void;
}

type OpenState =
  | { status: 'idle' }
  | { status: 'loading'; fileName: string }
  | { status: 'error'; message: string };

interface ToolItem {
  id: string;
  label: string;
  description: string;
  accentClass: string;
  icon: typeof FileText;
  available: boolean;
}

const TOOLS: ToolItem[] = [
  {
    id: 'view',
    label: 'Lihat PDF',
    description: 'Buka dan baca dokumen lokal.',
    accentClass: 'bg-accent',
    icon: FileText,
    available: true,
  },
  {
    id: 'merge',
    label: 'Gabung PDF',
    description: 'Satukan beberapa file berurutan.',
    accentClass: 'bg-info',
    icon: Layers,
    available: true,
  },
  {
    id: 'split',
    label: 'Pisah PDF',
    description: 'Ambil atau pisahkan halaman tertentu.',
    accentClass: 'bg-info',
    icon: Scissors,
    available: true,
  },
  {
    id: 'convert',
    label: 'Gambar ↔ PDF',
    description: 'Konversi gambar ke PDF atau PDF ke PNG/JPG.',
    accentClass: 'bg-accent',
    icon: ArrowLeftRight,
    available: true,
  },
  {
    id: 'compress',
    label: 'Kompres PDF',
    description: 'Kecilkan ukuran file untuk berbagi.',
    accentClass: 'bg-text-secondary',
    icon: Minimize2,
    available: false,
  },
  {
    id: 'scan',
    label: 'Pindai Dokumen',
    description: 'Ubah foto dokumen menjadi PDF.',
    accentClass: 'bg-text-secondary',
    icon: ScanLine,
    available: false,
  },
  {
    id: 'protect',
    label: 'Kunci PDF',
    description: 'Lindungi dokumen dengan kata sandi.',
    accentClass: 'bg-lavender',
    icon: Lock,
    available: false,
  },
];

export function HomeView({
  onOpenDocument,
  onOpenMerge,
  onOpenSplit,
  onOpenConvert,
}: HomeViewProps) {
  const [openState, setOpenState] = useState<OpenState>({ status: 'idle' });
  const [isDragActive, setIsDragActive] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const dragDepthRef = useRef(0);

  const processFile = useCallback(
    async (file: OpenedFile) => {
      setOpenState({ status: 'loading', fileName: file.name });

      const validation = validatePdfFile(file);
      if (!validation.ok) {
        setOpenState({ status: 'error', message: validation.message });
        return;
      }

      try {
        const info = await inspectPdfBytes(file.data);
        setOpenState({ status: 'idle' });
        onOpenDocument({
          name: file.name,
          size: file.size,
          numPages: info.numPages,
          title: info.title,
          data: file.data,
        });
      } catch {
        setOpenState({
          status: 'error',
          message: `Dokumen "${file.name}" tidak dapat dibaca. File mungkin rusak atau dilindungi kata sandi.`,
        });
      }
    },
    [onOpenDocument],
  );

  const handlePickFile = useCallback(async () => {
    if (openState.status === 'loading') return;
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      const file = files[0];
      if (!file) return;
      await processFile(file);
    } catch {
      setOpenState({
        status: 'error',
        message: 'Gagal membuka pemilih file perangkat. Silakan coba lagi.',
      });
    }
  }, [openState.status, processFile]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const hasModifier = event.ctrlKey || event.metaKey;
      if (!hasModifier) return;

      const lowerKey = event.key.toLowerCase();
      if (lowerKey === 'k') {
        event.preventDefault();
        setIsPaletteOpen((open) => !open);
      } else if (lowerKey === 'o') {
        event.preventDefault();
        void handlePickFile();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlePickFile]);

  const homeCommands = useMemo<CommandItem[]>(
    () => [
      {
        id: 'home-open-pdf',
        label: 'Buka file PDF',
        group: 'Dokumen',
        keywords: ['open', 'buka', 'file', 'view', 'lihat'],
        shortcut: ['Ctrl', 'O'],
        icon: FolderOpen,
        onSelect: () => {
          void handlePickFile();
        },
      },
      {
        id: 'home-merge-pdf',
        label: 'Gabung beberapa file PDF',
        group: 'Alat PDF',
        keywords: ['merge', 'gabung', 'combine', 'satukan', 'multi'],
        icon: Layers,
        onSelect: () => {
          onOpenMerge();
        },
      },
      {
        id: 'home-split-pdf',
        label: 'Pisah atau ekstrak halaman PDF',
        group: 'Alat PDF',
        keywords: ['split', 'pisah', 'extract', 'ekstrak', 'halaman', 'rentang'],
        icon: Scissors,
        onSelect: () => {
          onOpenSplit();
        },
      },
      {
        id: 'home-image-to-pdf',
        label: 'Konversi gambar (PNG/JPG/WebP) ke PDF',
        group: 'Alat PDF',
        keywords: ['convert', 'konversi', 'image', 'gambar', 'png', 'jpg', 'jpeg', 'webp', 'pdf'],
        icon: ImagePlus,
        onSelect: () => {
          onOpenConvert('image-to-pdf');
        },
      },
      {
        id: 'home-pdf-to-image',
        label: 'Konversi PDF ke gambar (PNG/JPEG)',
        group: 'Alat PDF',
        keywords: ['convert', 'konversi', 'export', 'ekspor', 'pdf', 'gambar', 'image', 'png', 'jpg'],
        icon: FileOutput,
        onSelect: () => {
          onOpenConvert('pdf-to-image');
        },
      },
    ],
    [handlePickFile, onOpenConvert, onOpenMerge, onOpenSplit],
  );

  function handleDragEnter(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsDragActive(true);
    }
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragActive) {
      setIsDragActive(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  }

  async function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragActive(false);

    if (openState.status === 'loading') return;

    const droppedFiles = event.dataTransfer?.files;
    if (!droppedFiles || droppedFiles.length === 0) return;

    const rawFile = droppedFiles[0];
    try {
      const buffer = await rawFile.arrayBuffer();
      await processFile({
        name: rawFile.name,
        size: rawFile.size,
        type: rawFile.type || 'application/octet-stream',
        data: new Uint8Array(buffer),
      });
    } catch {
      setOpenState({
        status: 'error',
        message: `Gagal membaca "${rawFile.name}" dari perangkat.`,
      });
    }
  }

  const isLoading = openState.status === 'loading';

  return (
    <div className="min-h-screen bg-base text-text">
      <div className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-5 py-8 sm:px-8 sm:py-12">
        <header className="flex items-center justify-between pb-10 sm:pb-14">
          <div className="flex items-center gap-2.5">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0 text-accent"
            >
              <path
                d="M7 3.5h6.5L19 9v10.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 6 19.5V5A1.5 1.5 0 0 1 7.5 3.5Z"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinejoin="round"
              />
              <path
                d="M13 3.5V9h5.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinejoin="round"
              />
            </svg>
            <span className="text-base font-semibold tracking-tight text-text">Leaf PDF</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-text-secondary sm:inline">Pemrosesan lokal</span>
            <button
              type="button"
              onClick={() => setIsPaletteOpen(true)}
              aria-label="Buka Command Palette"
              title="Command Palette (Ctrl+K)"
              className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-border bg-surface px-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text"
            >
              <span>Perintah</span>
              <kbd className="rounded border border-border bg-base px-1.5 py-0.5 font-mono-tabular text-[11px] text-text-secondary">
                Ctrl K
              </kbd>
            </button>
          </div>
        </header>

        <main className="flex flex-1 flex-col justify-center space-y-6">
          {/* Interactive PDF Dropzone */}
          <section
            aria-label="Area unggah PDF"
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`rounded-2xl border transition-colors ${
              isDragActive
                ? 'border-accent bg-accent/[0.06]'
                : 'border-dashed border-border bg-surface'
            } px-6 py-12 text-center sm:px-10 sm:py-16`}
          >
            <div className="mx-auto flex max-w-md flex-col items-center space-y-5">
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                  isDragActive ? 'bg-accent/15 text-accent' : 'bg-surface-elevated text-text-secondary'
                }`}
                aria-hidden="true"
              >
                {isLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin text-accent" />
                ) : (
                  <FilePlus2 className="h-5 w-5" />
                )}
              </div>

              <div className="space-y-2">
                <h1 className="text-2xl font-semibold tracking-tight text-text sm:text-3xl">
                  {isDragActive ? 'Lepaskan file untuk membuka' : 'Buka dokumen PDF'}
                </h1>
                <p className="text-sm leading-relaxed text-text-secondary">
                  {isDragActive
                    ? 'Lepaskan dokumen PDF Anda di sini.'
                    : 'Tarik file PDF ke area ini atau pilih dari perangkat. Dokumen tidak diunggah ke server.'}
                </p>
              </div>

              <div className="pt-1">
                <Button onClick={handlePickFile} disabled={isLoading}>
                  {isLoading ? 'Memeriksa file...' : 'Pilih file PDF'}
                </Button>
              </div>

              {openState.status === 'loading' && (
                <p role="status" className="text-xs text-text-secondary">
                  Memvalidasi <span className="font-mono-tabular text-text">{openState.fileName}</span>
                </p>
              )}

              {openState.status === 'error' && (
                <div
                  role="alert"
                  className="flex w-full items-start gap-2.5 rounded-xl border border-error/40 bg-error/10 px-4 py-3 text-left text-xs leading-relaxed text-error"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="flex-1">{openState.message}</span>
                  <button
                    type="button"
                    onClick={() => setOpenState({ status: 'idle' })}
                    aria-label="Tutup pesan kesalahan"
                    className="-mr-1 -mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-error hover:bg-error/15"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Hairline-divided Bento tool index */}
          <section aria-labelledby="tools-heading" className="space-y-3">
            <div className="flex items-baseline justify-between px-1">
              <h2 id="tools-heading" className="text-xs font-medium text-text-secondary">
                Alat PDF
              </h2>
            </div>

            <div className="overflow-hidden rounded-2xl border border-border bg-border">
              <div className="grid grid-cols-1 gap-px sm:grid-cols-2 lg:grid-cols-3">
                {TOOLS.map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      disabled={!tool.available || isLoading}
                      onClick={
                        tool.available
                          ? tool.id === 'merge'
                            ? onOpenMerge
                            : tool.id === 'split'
                              ? onOpenSplit
                              : tool.id === 'convert'
                                ? () => onOpenConvert('image-to-pdf')
                                : handlePickFile
                          : undefined
                      }
                      className={`group flex min-h-[104px] flex-col justify-between bg-surface p-5 text-left transition-colors ${
                        tool.available
                          ? 'hover:bg-surface-elevated focus-visible:relative focus-visible:z-10'
                          : 'opacity-80'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${tool.accentClass}`}
                            aria-hidden="true"
                          />
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              tool.available ? 'text-text' : 'text-text-secondary'
                            }`}
                            aria-hidden="true"
                          />
                        </div>
                        {!tool.available && (
                          <span className="text-[11px] text-text-secondary">Segera</span>
                        )}
                      </div>

                      <div className="mt-4 space-y-1">
                        <span
                          className={`block text-sm font-medium ${
                            tool.available ? 'text-text' : 'text-text-secondary'
                          }`}
                        >
                          {tool.label}
                        </span>
                        <span className="block text-xs text-text-secondary">
                          {tool.description}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </main>

        <footer className="flex items-center justify-between pt-10 text-xs text-text-secondary">
          <span>Bekerja sepenuhnya di perangkat Anda.</span>
          <span className="font-mono-tabular">v0.1.0</span>
        </footer>
      </div>

      {isPaletteOpen && (
        <CommandPalette
          isOpen={isPaletteOpen}
          commands={homeCommands}
          onClose={() => setIsPaletteOpen(false)}
        />
      )}
    </div>
  );
}
