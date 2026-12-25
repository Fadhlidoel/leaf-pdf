import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  FileOutput,
  FileText,
  FolderOpen,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Menu,
  Minimize2,
  PenTool,
  ScanLine,
  Scissors,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import {
  Button,
  CommandPalette,
  ProtectPdfModal,
  UnlockPdfModal,
  type CommandItem,
} from '../../components';
import { fileService, type OpenedFile } from '../../services/file';
import { inspectPdfBytes, isPdfPasswordError, validatePdfFile } from '../../services/pdf';
import {
  clearRecentFiles,
  getRecentFileData,
  listRecentFiles,
  removeRecentFile,
  type RecentFileEntry,
} from '../../services/recentFiles';
import type { AppSettings } from '../../services/settings';
import type { ConvertDirection } from '../convert';
import { HomeSidebar, type HomeNavSection } from './HomeSidebar.tsx';
import { RecentFilesTable } from './RecentFilesTable.tsx';
import { SettingsSection } from './SettingsSection.tsx';
import type { OpenedPdfDocument } from './types.ts';

export type ViewerLaunchMode = 'view' | 'edit';

interface HomeViewProps {
  settings: AppSettings;
  openTabsCount?: number;
  onReturnToWorkspace?: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onOpenDocument: (doc: OpenedPdfDocument, mode?: ViewerLaunchMode) => void;
  onOpenCompress: () => void;
  onOpenScan: () => void;
  onOpenMerge: () => void;
  onOpenSplit: () => void;
  onOpenConvert: (direction?: ConvertDirection) => void;
}

type OpenState =
  | { status: 'idle' }
  | { status: 'loading'; fileName: string }
  | { status: 'error'; message: string };

interface ToolCardItem {
  id: 'edit' | 'view' | 'compress' | 'convert' | 'scan' | 'merge-split';
  label: string;
  description: string;
  icon: typeof FileText;
  available: boolean;
}

const HOME_TOOLS: ToolCardItem[] = [
  {
    id: 'edit',
    label: 'Edit PDF',
    description: 'Tambah teks, gambar, sorot, dan atur halaman.',
    icon: PenTool,
    available: true,
  },
  {
    id: 'view',
    label: 'Lihat PDF',
    description: 'Buka dan baca dokumen PDF lokal.',
    icon: FileText,
    available: true,
  },
  {
    id: 'compress',
    label: 'Kompres PDF',
    description: 'Kecilkan ukuran file PDF dengan preset kualitas.',
    icon: Minimize2,
    available: true,
  },
  {
    id: 'convert',
    label: 'Konversi',
    description: 'Ubah gambar ke PDF atau PDF ke PNG/JPG.',
    icon: ArrowLeftRight,
    available: true,
  },
  {
    id: 'scan',
    label: 'Scan',
    description: 'Import foto atau tangkap kamera untuk dipindai ke PDF.',
    icon: ScanLine,
    available: true,
  },
  {
    id: 'merge-split',
    label: 'Gabung & Pisah',
    description: 'Satukan beberapa PDF atau ekstrak halaman.',
    icon: Layers,
    available: true,
  },
];

const SECTION_TITLES: Record<HomeNavSection, string> = {
  home: 'Beranda',
  recent: 'Terbaru',
  settings: 'Pengaturan',
};

export function HomeView({
  settings,
  openTabsCount = 0,
  onReturnToWorkspace,
  onUpdateSettings,
  onOpenDocument,
  onOpenCompress,
  onOpenScan,
  onOpenMerge,
  onOpenSplit,
  onOpenConvert,
}: HomeViewProps) {
  const [activeSection, setActiveSection] = useState<HomeNavSection>('home');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [openState, setOpenState] = useState<OpenState>({ status: 'idle' });
  const [isDragActive, setIsDragActive] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [pendingUnlockFile, setPendingUnlockFile] = useState<{
    file: OpenedFile;
    launchMode: ViewerLaunchMode;
  } | null>(null);
  const [pendingProtectFile, setPendingProtectFile] = useState<OpenedFile | null>(null);
  const dragDepthRef = useRef(0);

  // Recent files state (loading, populated/empty, error, per-row error)
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);
  const [isLoadingRecent, setIsLoadingRecent] = useState(true);
  const [recentLoadError, setRecentLoadError] = useState<string | null>(null);
  const [openingRecentId, setOpeningRecentId] = useState<string | null>(null);
  const [failedRecentErrors, setFailedRecentErrors] = useState<Record<string, string>>({});
  const [recentSearchQuery, setRecentSearchQuery] = useState('');

  const [recentReloadToken, setRecentReloadToken] = useState(0);

  useEffect(() => {
    let isCancelled = false;

    async function loadRecent() {
      try {
        const items = await listRecentFiles();
        if (!isCancelled) {
          setRecentFiles(items);
          setRecentLoadError(null);
        }
      } catch (error) {
        if (!isCancelled) {
          setRecentLoadError(
            error instanceof Error
              ? error.message
              : 'Tidak dapat membaca daftar riwayat lokal dari browser.',
          );
        }
      } finally {
        if (!isCancelled) {
          setIsLoadingRecent(false);
        }
      }
    }

    void loadRecent();
    return () => {
      isCancelled = true;
    };
  }, [recentReloadToken]);

  const handleRetryRecentFiles = useCallback(() => {
    setIsLoadingRecent(true);
    setRecentLoadError(null);
    setRecentReloadToken((token) => token + 1);
  }, []);

  const processFile = useCallback(
    async (file: OpenedFile, launchMode: ViewerLaunchMode = 'view') => {
      setOpenState({ status: 'loading', fileName: file.name });

      const validation = validatePdfFile(file);
      if (!validation.ok) {
        setOpenState({ status: 'error', message: validation.message });
        return;
      }

      try {
        const info = await inspectPdfBytes(file.data);
        setOpenState({ status: 'idle' });
        onOpenDocument(
          {
            name: file.name,
            size: file.size,
            numPages: info.numPages,
            title: info.title,
            data: file.data,
          },
          launchMode,
        );
      } catch (error) {
        if (isPdfPasswordError(error)) {
          setOpenState({ status: 'idle' });
          setPendingUnlockFile({ file, launchMode });
          return;
        }
        setOpenState({
          status: 'error',
          message: `Dokumen "${file.name}" tidak dapat dibaca. File mungkin rusak atau bukan PDF yang valid.`,
        });
      }
    },
    [onOpenDocument],
  );

  const handlePickFile = useCallback(
    async (launchMode: ViewerLaunchMode = 'view') => {
      if (openState.status === 'loading') return;
      try {
        const files = await fileService.openFiles({
          multiple: false,
          filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
        });
        const file = files[0];
        if (!file) return;
        await processFile(file, launchMode);
      } catch {
        setOpenState({
          status: 'error',
          message: 'Gagal membuka pemilih file perangkat. Silakan coba lagi.',
        });
      }
    },
    [openState.status, processFile],
  );

  const handleOpenRecentEntry = useCallback(
    async (entry: RecentFileEntry) => {
      if (openingRecentId) return;
      setOpeningRecentId(entry.id);
      setFailedRecentErrors((prev) => {
        if (!prev[entry.id]) return prev;
        const next = { ...prev };
        delete next[entry.id];
        return next;
      });

      try {
        const data = await getRecentFileData(entry.id);
        if (!data) {
          setFailedRecentErrors((prev) => ({
            ...prev,
            [entry.id]: 'File hilang atau salinan lokal tidak tersedia.',
          }));
          return;
        }

        const info = await inspectPdfBytes(data);
        onOpenDocument(
          {
            name: entry.name,
            size: data.byteLength,
            numPages: info.numPages,
            title: info.title,
            data,
          },
          'view',
        );
      } catch {
        setFailedRecentErrors((prev) => ({
          ...prev,
          [entry.id]: 'File tidak terbaca atau rusak.',
        }));
      } finally {
        setOpeningRecentId(null);
      }
    },
    [onOpenDocument, openingRecentId],
  );

  const handleRemoveRecentEntry = useCallback(async (id: string) => {
    try {
      await removeRecentFile(id);
      setRecentFiles((prev) => prev.filter((item) => item.id !== id));
      setFailedRecentErrors((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } catch {
      setOpenState({
        status: 'error',
        message: 'Gagal menghapus item dari riwayat lokal. Coba lagi.',
      });
    }
  }, []);

  const handleClearHistory = useCallback(async () => {
    try {
      await clearRecentFiles();
      setRecentFiles([]);
      setFailedRecentErrors({});
    } catch {
      setOpenState({
        status: 'error',
        message: 'Gagal menghapus riwayat file lokal. Coba lagi.',
      });
    }
  }, []);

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
        void handlePickFile('view');
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlePickFile]);

  const handlePickFileForProtect = useCallback(async () => {
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      const file = files[0];
      if (!file) return;

      const validation = validatePdfFile(file);
      if (!validation.ok) {
        setOpenState({ status: 'error', message: validation.message });
        return;
      }

      setPendingProtectFile(file);
    } catch {
      setOpenState({
        status: 'error',
        message: 'Gagal memilih file PDF untuk dikunci.',
      });
    }
  }, []);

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
          void handlePickFile('view');
        },
      },
      {
        id: 'home-edit-pdf',
        label: 'Edit file PDF',
        group: 'Dokumen',
        keywords: ['edit', 'anotasi', 'teks', 'gambar', 'sorot'],
        icon: PenTool,
        onSelect: () => {
          void handlePickFile('edit');
        },
      },
      {
        id: 'home-compress-pdf',
        label: 'Kompres ukuran file PDF',
        group: 'Alat PDF',
        keywords: ['compress', 'kompres', 'kecilkan', 'ukuran', 'optimasi', 'ringan', 'seimbang', 'kuat'],
        icon: Minimize2,
        onSelect: () => {
          onOpenCompress();
        },
      },
      {
        id: 'home-scan-document',
        label: 'Scan dokumen dari foto atau kamera',
        group: 'Alat PDF',
        keywords: ['scan', 'foto', 'kamera', 'camera', 'ocr', 'dokumen', 'pindai'],
        icon: ScanLine,
        onSelect: () => {
          onOpenScan();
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
      {
        id: 'home-protect-pdf',
        label: 'Kunci PDF dengan kata sandi (AES-256)',
        group: 'Keamanan',
        keywords: ['lock', 'kunci', 'password', 'encrypt', 'enkripsi', 'proteksi', 'sandi'],
        icon: Lock,
        onSelect: () => {
          void handlePickFileForProtect();
        },
      },
      {
        id: 'home-unlock-pdf',
        label: 'Buka kunci (Unlock) PDF berpassword',
        group: 'Keamanan',
        keywords: ['unlock', 'buka kunci', 'decrypt', 'password', 'sandi', 'hapus password'],
        icon: Unlock,
        onSelect: () => {
          void handlePickFile('view');
        },
      },
    ],
    [
      handlePickFile,
      handlePickFileForProtect,
      onOpenCompress,
      onOpenConvert,
      onOpenMerge,
      onOpenScan,
      onOpenSplit,
    ],
  );

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsDragActive(true);
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragActive) {
      setIsDragActive(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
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
      await processFile(
        {
          name: rawFile.name,
          size: rawFile.size,
          type: rawFile.type || 'application/octet-stream',
          data: new Uint8Array(buffer),
        },
        'view',
      );
    } catch {
      setOpenState({
        status: 'error',
        message: `Gagal membaca "${rawFile.name}" dari perangkat.`,
      });
    }
  }

  function handleToolClick(toolId: ToolCardItem['id']) {
    switch (toolId) {
      case 'edit':
        void handlePickFile('edit');
        break;
      case 'view':
        void handlePickFile('view');
        break;
      case 'convert':
        onOpenConvert('image-to-pdf');
        break;
      case 'merge-split':
        onOpenMerge();
        break;
      case 'compress':
        onOpenCompress();
        break;
      case 'scan':
        onOpenScan();
        break;
    }
  }

  const isLoading = openState.status === 'loading';
  const topTenRecent = useMemo(() => recentFiles.slice(0, 10), [recentFiles]);
  const filteredRecentFiles = useMemo(() => {
    const q = recentSearchQuery.trim().toLowerCase();
    if (!q) return recentFiles;
    return recentFiles.filter((item) => item.name.toLowerCase().includes(q));
  }, [recentFiles, recentSearchQuery]);

  return (
    <div
      className="relative flex min-h-screen bg-base text-text"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Full-window drop feedback overlay */}
      {isDragActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-base/85 p-6"
        >
          <div className="rounded-lg border-2 border-dashed border-accent bg-surface-elevated px-8 py-6 text-center shadow-floating">
            <p className="text-base font-semibold text-text">Lepaskan file PDF untuk membuka</p>
            <p className="mt-1 text-xs text-text-secondary">
              Dokumen dibuka secara lokal di perangkat kamu.
            </p>
          </div>
        </div>
      )}

      <HomeSidebar
        activeSection={activeSection}
        recentCount={recentFiles.length}
        openTabsCount={openTabsCount}
        isMobileOpen={isMobileSidebarOpen}
        onSelectSection={setActiveSection}
        onReturnToWorkspace={onReturnToWorkspace}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-expanded={isMobileSidebarOpen}
              aria-controls="home-sidebar-drawer"
              aria-label="Buka menu navigasi"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <h1 className="truncate text-xl font-semibold tracking-tight text-text">
              {SECTION_TITLES[activeSection]}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setIsPaletteOpen(true)}
              aria-label="Buka Command Palette"
              title="Command Palette (Ctrl+K)"
              className="hidden min-h-[36px] items-center gap-2 rounded-md border border-border bg-base px-2.5 text-[13px] text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text sm:inline-flex"
            >
              <span>Perintah</span>
              <kbd className="rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono-tabular text-xs text-text-secondary">
                Ctrl K
              </kbd>
            </button>

            <Button
              variant="primary"
              onClick={() => void handlePickFile('view')}
              disabled={isLoading}
              className="min-h-[36px] px-3.5 text-[13px] sm:min-h-[36px]"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Membuka...</span>
                </>
              ) : (
                <>
                  <FolderOpen className="h-4 w-4" aria-hidden="true" />
                  <span>Buka PDF</span>
                </>
              )}
            </Button>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-4 py-6 sm:px-8 sm:py-8">
          {/* Open status banners */}
          {openState.status === 'loading' && (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary"
            >
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
              <span>
                Memvalidasi <span className="font-mono-tabular text-text">{openState.fileName}</span>
                ...
              </span>
            </div>
          )}

          {openState.status === 'error' && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-error/40 bg-error/10 px-4 py-3 text-sm text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="flex-1">{openState.message}</span>
              <button
                type="button"
                onClick={() => setOpenState({ status: 'idle' })}
                aria-label="Tutup pesan kesalahan"
                className="-mr-1 -mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-error hover:bg-error/15"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Beranda view: 6 equal tool cards (3x2) + 10 recent files */}
          {activeSection === 'home' && (
            <>
              <section aria-labelledby="tools-heading" className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 id="tools-heading" className="text-base font-semibold text-text">
                    Alat
                  </h2>
                  <span className="hidden text-xs text-text-secondary sm:inline">
                    Tarik file PDF ke mana saja di jendela ini untuk membuka
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {HOME_TOOLS.map((tool) => {
                    const Icon = tool.icon;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        disabled={!tool.available || isLoading}
                        onClick={tool.available ? () => handleToolClick(tool.id) : undefined}
                        className={`group flex min-h-[100px] flex-col justify-between rounded-lg border border-border bg-surface p-4 text-left transition-colors duration-150 ${
                          tool.available
                            ? 'hover:bg-surface-elevated active:bg-base'
                            : 'opacity-70'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <Icon
                            className={`h-5 w-5 shrink-0 transition-colors duration-150 ${
                              tool.available
                                ? 'text-text-secondary group-hover:text-text'
                                : 'text-text-secondary'
                            }`}
                            aria-hidden="true"
                          />
                          {!tool.available && (
                            <span className="rounded-md border border-border bg-base px-1.5 py-0.5 text-xs text-text-secondary">
                              Segera
                            </span>
                          )}
                        </div>

                        <div className="mt-3 space-y-1">
                          <span
                            className={`block text-sm font-medium ${
                              tool.available ? 'text-text' : 'text-text-secondary'
                            }`}
                          >
                            {tool.label}
                          </span>
                          <span className="block truncate text-xs text-text-secondary">
                            {tool.description}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <RecentFilesTable
                title="File terakhir"
                entries={topTenRecent}
                isLoading={isLoadingRecent}
                loadError={recentLoadError}
                openingFileId={openingRecentId}
                failedFileErrors={failedRecentErrors}
                onRetryLoad={handleRetryRecentFiles}
                onOpenEntry={(entry) => void handleOpenRecentEntry(entry)}
                onRemoveEntry={(id) => void handleRemoveRecentEntry(id)}
                onClearAll={() => void handleClearHistory()}
              />
            </>
          )}

          {/* Terbaru view: searchable full history */}
          {activeSection === 'recent' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1 sm:max-w-sm">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-text-secondary"
                    aria-hidden="true"
                  />
                  <label htmlFor="recent-search-input" className="sr-only">
                    Cari file terakhir
                  </label>
                  <input
                    id="recent-search-input"
                    type="text"
                    value={recentSearchQuery}
                    onChange={(event) => setRecentSearchQuery(event.target.value)}
                    placeholder="Cari nama file..."
                    className="min-h-[40px] w-full rounded-md border border-border bg-surface py-2 pr-8 pl-9 text-sm text-text placeholder:text-text-secondary focus:border-accent"
                  />
                  {recentSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setRecentSearchQuery('')}
                      aria-label="Bersihkan pencarian"
                      className="absolute top-1/2 right-1.5 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-text-secondary hover:bg-surface-elevated hover:text-text"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <span className="font-mono-tabular text-xs text-text-secondary">
                  {filteredRecentFiles.length} dari {recentFiles.length} file
                </span>
              </div>

              <RecentFilesTable
                title="Semua file terakhir"
                entries={filteredRecentFiles}
                isLoading={isLoadingRecent}
                loadError={recentLoadError}
                openingFileId={openingRecentId}
                failedFileErrors={failedRecentErrors}
                emptyMessage={
                  recentSearchQuery.trim()
                    ? `Tidak ada file yang cocok dengan "${recentSearchQuery.trim()}".`
                    : 'Belum ada file. File yang kamu buka akan muncul di sini.'
                }
                emptyActionLabel={recentSearchQuery.trim() ? 'Reset pencarian' : undefined}
                onEmptyAction={
                  recentSearchQuery.trim() ? () => setRecentSearchQuery('') : undefined
                }
                onRetryLoad={handleRetryRecentFiles}
                onOpenEntry={(entry) => void handleOpenRecentEntry(entry)}
                onRemoveEntry={(id) => void handleRemoveRecentEntry(id)}
                onClearAll={() => void handleClearHistory()}
              />
            </div>
          )}

          {/* Pengaturan view */}
          {activeSection === 'settings' && (
            <SettingsSection
              settings={settings}
              recentCount={recentFiles.length}
              onUpdateSettings={onUpdateSettings}
              onClearHistory={() => void handleClearHistory()}
            />
          )}
        </main>
      </div>

      {isPaletteOpen && (
        <CommandPalette
          isOpen={isPaletteOpen}
          commands={homeCommands}
          onClose={() => setIsPaletteOpen(false)}
        />
      )}

      {pendingUnlockFile && (
        <UnlockPdfModal
          isOpen={Boolean(pendingUnlockFile)}
          fileName={pendingUnlockFile.file.name}
          fileData={pendingUnlockFile.file.data}
          onClose={() => setPendingUnlockFile(null)}
          onUnlocked={(doc) => {
            const mode = pendingUnlockFile.launchMode;
            setPendingUnlockFile(null);
            onOpenDocument(
              {
                name: doc.name,
                size: doc.size,
                numPages: doc.numPages,
                title: doc.title,
                data: doc.data,
              },
              mode,
            );
          }}
        />
      )}

      {pendingProtectFile && (
        <ProtectPdfModal
          isOpen={Boolean(pendingProtectFile)}
          sourceName={pendingProtectFile.name}
          getSourceBytes={async () => pendingProtectFile.data}
          onClose={() => setPendingProtectFile(null)}
        />
      )}
    </div>
  );
}
