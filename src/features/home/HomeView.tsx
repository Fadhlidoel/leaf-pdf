import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  FileOutput,
  FolderOpen,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Menu,
  Minimize2,
  PenTool,
  Plus,
  ScanLine,
  ScanText,
  Scissors,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import {
  Button,
  CommandPalette,
  useToast,
  type CommandItem,
} from '../../components';
import {
  extractFolderName,
  fileService,
  resolveBrowserFileLocation,
  type OpenedFile,
} from '../../services/file';
import { validatePdfFile } from '../../services/pdf/validate.ts';

const ProtectPdfModal = lazy(() =>
  import('../../components/ProtectPdfModal.tsx').then((m) => ({ default: m.ProtectPdfModal })),
);
const UnlockPdfModal = lazy(() =>
  import('../../components/UnlockPdfModal.tsx').then((m) => ({ default: m.UnlockPdfModal })),
);
import {
  clearRecentFiles,
  listRecentFiles,
  openRecentFileBytes,
  removeRecentFile,
  type RecentFileEntry,
} from '../../services/recentFiles';
import type { AppSettings } from '../../services/settings';
import { formatShortcut, getShortcutKeys } from '../../utils/platform.ts';
import type { ConvertDirection } from '../convert';
import {
  HomeSidebar,
  type HomeNavSection,
  type RecentFolderItem,
} from './HomeSidebar.tsx';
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
  onOpenOcr: () => void;
}

type OpenState =
  | { status: 'idle' }
  | { status: 'loading'; fileName: string }
  | { status: 'error'; message: string };

interface QuickToolCardItem {
  id: 'compress' | 'convert' | 'scan' | 'merge-split' | 'ocr';
  label: string;
  description: string;
  icon: typeof Minimize2;
}

const QUICK_TOOLS: QuickToolCardItem[] = [
  {
    id: 'compress',
    label: 'Kompres',
    description: 'Kurangi ukuran file PDF',
    icon: Minimize2,
  },
  {
    id: 'convert',
    label: 'Konversi',
    description: 'Ubah PDF ke format lain',
    icon: ArrowLeftRight,
  },
  {
    id: 'scan',
    label: 'Scan',
    description: 'Pindai dokumen ke PDF',
    icon: ScanLine,
  },
  {
    id: 'merge-split',
    label: 'Gabung & Pisah',
    description: 'Satukan atau bagi halaman',
    icon: Layers,
  },
  {
    id: 'ocr',
    label: 'OCR',
    description: 'Kenali teks dari dokumen',
    icon: ScanText,
  },
];

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 11) return 'Selamat Pagi, Mari Mulai Hari Ini!';
  if (hour >= 11 && hour < 15) return 'Selamat Siang, Mari Mulai Hari Ini!';
  if (hour >= 15 && hour < 18) return 'Selamat Sore, Mari Mulai Hari Ini!';
  return 'Selamat Malam, Mari Mulai Hari Ini!';
}

export function HomeView({
  settings,
  openTabsCount = 0,
  onUpdateSettings,
  onOpenDocument,
  onOpenCompress,
  onOpenScan,
  onOpenMerge,
  onOpenSplit,
  onOpenConvert,
  onOpenOcr,
}: HomeViewProps) {
  const { showToast } = useToast();

  const [activeSection, setActiveSection] = useState<HomeNavSection>('home');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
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

  // Recent files state
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);
  const [isLoadingRecent, setIsLoadingRecent] = useState(true);
  const [recentLoadError, setRecentLoadError] = useState<string | null>(null);
  const [openingRecentId, setOpeningRecentId] = useState<string | null>(null);
  const [failedRecentErrors, setFailedRecentErrors] = useState<Record<string, string>>({});
  const [recentSearchQuery, setRecentSearchQuery] = useState('');
  const [recentReloadToken, setRecentReloadToken] = useState(0);

  const shortcutKLabel = formatShortcut('K');
  const greeting = useMemo(() => getTimeGreeting(), []);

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
  }, [recentReloadToken, openTabsCount]);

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
        setOpenState({ status: 'idle' });
        showToast({
          variant: 'error',
          title: `File ditolak: ${file.name}`,
          description: validation.message,
        });
        return;
      }

      try {
        const { inspectPdfBytes } = await import('../../services/pdf/inspect.ts');
        const info = await inspectPdfBytes(file.data);
        setOpenState({ status: 'idle' });
        onOpenDocument(
          {
            name: file.name,
            size: file.size,
            numPages: info.numPages,
            title: info.title,
            filePath: file.filePath ?? file.path,
            path: file.path ?? file.filePath,
            location: file.location,
            data: file.data,
          },
          launchMode,
        );
      } catch (error) {
        const { isPdfPasswordError } = await import('../../services/pdf/inspect.ts');
        if (isPdfPasswordError(error)) {
          setOpenState({ status: 'idle' });
          setPendingUnlockFile({ file, launchMode });
          return;
        }
        setOpenState({ status: 'idle' });
        showToast({
          variant: 'error',
          title: `Gagal membuka ${file.name}`,
          description: 'File mungkin rusak atau bukan PDF yang valid.',
        });
      }
    },
    [onOpenDocument, showToast],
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
        showToast({
          variant: 'error',
          title: 'Gagal membuka pemilih file',
          description: 'Silakan coba lagi.',
        });
      }
    },
    [openState.status, processFile, showToast],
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
        const data = await openRecentFileBytes(entry);
        if (!data) {
          setFailedRecentErrors((prev) => ({
            ...prev,
            [entry.id]: 'Salinan lokal tidak tersedia. Buka ulang dari perangkat.',
          }));
          return;
        }

        const { inspectPdfBytes } = await import('../../services/pdf/inspect.ts');
        const info = await inspectPdfBytes(data);
        onOpenDocument(
          {
            name: entry.name,
            size: data.byteLength,
            numPages: info.numPages,
            title: info.title,
            filePath: entry.filePath ?? entry.path,
            path: entry.path ?? entry.filePath,
            location: entry.location,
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

  const handleRemoveRecentEntry = useCallback(
    async (id: string) => {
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
        showToast({
          variant: 'error',
          title: 'Gagal menghapus riwayat',
          description: 'Silakan coba lagi.',
        });
      }
    },
    [showToast],
  );

  const handleClearHistory = useCallback(async () => {
    try {
      await clearRecentFiles();
      setRecentFiles([]);
      setFailedRecentErrors({});
      showToast({
        variant: 'success',
        title: 'Riwayat file dibersihkan',
      });
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal menghapus riwayat',
        description: 'Silakan coba lagi.',
      });
    }
  }, [showToast]);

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
        showToast({
          variant: 'error',
          title: `File ditolak: ${file.name}`,
          description: validation.message,
        });
        return;
      }

      setPendingProtectFile(file);
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal memilih file PDF',
      });
    }
  }, [showToast]);

  const homeCommands = useMemo<CommandItem[]>(
    () => [
      {
        id: 'home-open-pdf',
        label: 'Open PDF',
        group: 'Dokumen',
        keywords: ['open', 'buka', 'file', 'view', 'lihat'],
        shortcut: getShortcutKeys('O'),
        icon: FolderOpen,
        onSelect: () => {
          void handlePickFile('view');
        },
      },
      {
        id: 'home-edit-pdf',
        label: 'Edit PDF',
        group: 'Dokumen',
        keywords: ['edit', 'anotasi', 'teks', 'gambar', 'sorot'],
        icon: PenTool,
        onSelect: () => {
          void handlePickFile('edit');
        },
      },
      {
        id: 'home-compress-pdf',
        label: 'Kompres PDF',
        group: 'Quick Tools',
        keywords: ['compress', 'kompres', 'kecilkan', 'ukuran', 'optimasi'],
        icon: Minimize2,
        onSelect: onOpenCompress,
      },
      {
        id: 'home-scan-document',
        label: 'Scan Dokumen ke PDF',
        group: 'Quick Tools',
        keywords: ['scan', 'foto', 'kamera', 'camera', 'pindai'],
        icon: ScanLine,
        onSelect: onOpenScan,
      },
      {
        id: 'home-ocr-document',
        label: 'OCR — Kenali Teks Dokumen',
        group: 'Quick Tools',
        keywords: ['ocr', 'teks', 'text', 'tesseract', 'kenali'],
        icon: ScanText,
        onSelect: onOpenOcr,
      },
      {
        id: 'home-merge-pdf',
        label: 'Gabung PDF (Merge)',
        group: 'Quick Tools',
        keywords: ['merge', 'gabung', 'combine', 'satukan'],
        icon: Layers,
        onSelect: onOpenMerge,
      },
      {
        id: 'home-split-pdf',
        label: 'Pisah PDF (Split)',
        group: 'Quick Tools',
        keywords: ['split', 'pisah', 'extract', 'ekstrak', 'halaman'],
        icon: Scissors,
        onSelect: onOpenSplit,
      },
      {
        id: 'home-image-to-pdf',
        label: 'Konversi Gambar ke PDF',
        group: 'Quick Tools',
        keywords: ['convert', 'konversi', 'image', 'gambar', 'png', 'jpg', 'webp'],
        icon: ImagePlus,
        onSelect: () => onOpenConvert('image-to-pdf'),
      },
      {
        id: 'home-pdf-to-image',
        label: 'Konversi PDF ke Gambar',
        group: 'Quick Tools',
        keywords: ['convert', 'konversi', 'export', 'pdf', 'gambar', 'png', 'jpg'],
        icon: FileOutput,
        onSelect: () => onOpenConvert('pdf-to-image'),
      },
      {
        id: 'home-protect-pdf',
        label: 'Kunci PDF dengan Password (AES-256)',
        group: 'Keamanan',
        keywords: ['lock', 'kunci', 'password', 'encrypt', 'proteksi'],
        icon: Lock,
        onSelect: () => {
          void handlePickFileForProtect();
        },
      },
      {
        id: 'home-unlock-pdf',
        label: 'Unlock PDF Berpassword',
        group: 'Keamanan',
        keywords: ['unlock', 'buka kunci', 'decrypt', 'password'],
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
      onOpenOcr,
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
    const droppedItem = event.dataTransfer?.items?.[0];
    const entryFullPath =
      droppedItem && typeof droppedItem.webkitGetAsEntry === 'function'
        ? droppedItem.webkitGetAsEntry()?.fullPath
        : undefined;
    const loc = resolveBrowserFileLocation(rawFile, entryFullPath);

    try {
      const buffer = await rawFile.arrayBuffer();
      await processFile(
        {
          name: rawFile.name,
          size: rawFile.size,
          type: rawFile.type || 'application/octet-stream',
          data: new Uint8Array(buffer),
          path: loc.path,
          location: loc.location,
        },
        'view',
      );
    } catch {
      showToast({
        variant: 'error',
        title: `Gagal membaca ${rawFile.name}`,
      });
    }
  }

  function handleQuickToolClick(toolId: QuickToolCardItem['id']) {
    switch (toolId) {
      case 'compress':
        onOpenCompress();
        break;
      case 'convert':
        onOpenConvert('pdf-to-image');
        break;
      case 'scan':
        onOpenScan();
        break;
      case 'merge-split':
        onOpenMerge();
        break;
      case 'ocr':
        onOpenOcr();
        break;
    }
  }

  const isLoading = openState.status === 'loading';
  const recentFolders = useMemo<RecentFolderItem[]>(() => {
    const map = new Map<string, RecentFolderItem>();
    for (const entry of recentFiles) {
      const locationKey = entry.location || 'Local Device';
      const existing = map.get(locationKey);
      if (existing) {
        existing.fileCount += 1;
      } else {
        map.set(locationKey, {
          location: locationKey,
          label: extractFolderName(locationKey),
          fileCount: 1,
        });
      }
    }
    return Array.from(map.values());
  }, [recentFiles]);

  const homeRecentEntries = useMemo(() => {
    const filtered = selectedFolder
      ? recentFiles.filter((item) => (item.location || 'Local Device') === selectedFolder)
      : recentFiles;
    return filtered.slice(0, 10);
  }, [recentFiles, selectedFolder]);

  const homeRecentTotalCount = useMemo(() => {
    if (!selectedFolder) return recentFiles.length;
    return recentFiles.filter((item) => (item.location || 'Local Device') === selectedFolder)
      .length;
  }, [recentFiles, selectedFolder]);

  const filteredRecentFiles = useMemo(() => {
    const q = recentSearchQuery.trim().toLowerCase();
    if (!q) return recentFiles;
    return recentFiles.filter((item) => item.name.toLowerCase().includes(q));
  }, [recentFiles, recentSearchQuery]);

  return (
    <div
      className="relative flex min-h-0 flex-1 overflow-hidden bg-base text-text"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* Global Drag & Drop Overlay (#CBF23D dashed border per UX_RULES.md 3A) */}
      {isDragActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-base/85 p-6"
        >
          <div className="rounded-[10px] border-[1.5px] border-dashed border-accent bg-[rgba(203,242,61,0.06)] px-10 py-8 text-center">
            <p className="text-base font-semibold text-text">Drop PDF to open instantly</p>
            <p className="mt-1 text-xs text-text-secondary">
              Dokumen dibuka secara lokal di perangkat Anda.
            </p>
          </div>
        </div>
      )}

      {/* Left Sidebar (240px) */}
      <HomeSidebar
        activeSection={activeSection}
        recentCount={recentFiles.length}
        recentFolders={recentFolders}
        selectedFolder={selectedFolder}
        isMobileOpen={isMobileSidebarOpen}
        onSelectSection={setActiveSection}
        onSelectFolder={setSelectedFolder}
        onOpenHelp={() => setIsPaletteOpen(true)}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      {/* Right Column: App Header + Main Canvas */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* App Header / Sub-Toolbar (52px per DESIGN.md & 01-home.jpeg) */}
        <header className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-border bg-surface px-4 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-expanded={isMobileSidebarOpen}
              aria-controls="home-sidebar-drawer"
              aria-label="Buka menu navigasi"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            {/* Search / Command Bar */}
            <button
              type="button"
              onClick={() => setIsPaletteOpen(true)}
              aria-label={`Search files, folders, or tools (${shortcutKLabel})`}
              className="flex h-9 w-full max-w-[380px] items-center justify-between gap-3 rounded-md border border-border bg-surface-elevated px-3 text-[13px] text-text-muted transition-colors duration-150 hover:border-border-strong hover:text-text-secondary"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
                <span className="truncate">Search files, folders, or tools...</span>
              </span>
              <kbd className="shrink-0 rounded-[4px] border border-border bg-surface px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-text-muted">
                {shortcutKLabel}
              </kbd>
            </button>
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={() => void handlePickFile('view')}
            disabled={isLoading}
            className="shrink-0"
          >
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Opening...</span>
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Open PDF</span>
              </>
            )}
          </Button>
        </header>

        {/* Scrollable Workspace Canvas */}
        <main className="flex-1 overflow-y-auto bg-base px-5 py-6 sm:px-8">
          <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-6">
            {/* Loading / Error Banners */}
            {openState.status === 'loading' && (
              <div
                role="status"
                className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-3 text-[13px] text-text-secondary"
              >
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
                <span>
                  Memvalidasi{' '}
                  <span className="font-mono-tabular text-text">{openState.fileName}</span>...
                </span>
              </div>
            )}

            {openState.status === 'error' && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-error/40 bg-[var(--status-error-bg)] px-4 py-3 text-[13px] text-error"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="flex-1">{openState.message}</span>
                <button
                  type="button"
                  onClick={() => setOpenState({ status: 'idle' })}
                  aria-label="Tutup pesan kesalahan"
                  className="-mr-1 -mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-error hover:bg-error/15"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* HOME SECTION (matching reference/01-home.jpeg) */}
            {activeSection === 'home' && (
              <>
                {/* Greeting Header */}
                <div>
                  <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
                    {greeting}
                  </h1>
                  <p className="mt-1 text-[12px] text-text-secondary">
                    Drag and drop any PDF here to open instantly
                  </p>
                </div>

                {/* Quick Tools (5 compact horizontal cards) */}
                <section aria-labelledby="quick-tools-heading" className="space-y-3">
                  <h2 id="quick-tools-heading" className="text-[14px] font-semibold text-text">
                    Quick Tools
                  </h2>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                    {QUICK_TOOLS.map((tool) => {
                      const Icon = tool.icon;
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          disabled={isLoading}
                          onClick={() => handleQuickToolClick(tool.id)}
                          className="group flex items-center gap-3 rounded-lg border border-border bg-surface-elevated p-3.5 text-left transition-colors duration-150 hover:border-border-strong hover:bg-hover active:bg-surface"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-text-secondary transition-colors duration-150 group-hover:border-border-strong group-hover:text-accent">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-semibold text-text">
                              {tool.label}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-text-secondary">
                              {tool.description}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Recent Files Table */}
                <RecentFilesTable
                  title="Recent Files"
                  entries={homeRecentEntries}
                  totalCount={homeRecentTotalCount}
                  activeFolderFilter={selectedFolder}
                  onClearFolderFilter={() => setSelectedFolder(null)}
                  isLoading={isLoadingRecent}
                  loadError={recentLoadError}
                  openingFileId={openingRecentId}
                  failedFileErrors={failedRecentErrors}
                  emptyMessage={
                    selectedFolder
                      ? `Tidak ada file terbaru di folder "${extractFolderName(selectedFolder)}".`
                      : undefined
                  }
                  emptyActionLabel={selectedFolder ? 'Tampilkan semua file' : undefined}
                  onEmptyAction={selectedFolder ? () => setSelectedFolder(null) : undefined}
                  onOpenPdf={() => void handlePickFile('view')}
                  onRetryLoad={handleRetryRecentFiles}
                  onOpenEntry={(entry) => void handleOpenRecentEntry(entry)}
                  onRemoveEntry={(id) => void handleRemoveRecentEntry(id)}
                  onClearAll={() => void handleClearHistory()}
                />
              </>
            )}

            {/* ALL DOCUMENTS SECTION */}
            {activeSection === 'recent' && (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-text">
                      All Documents
                    </h1>
                    <p className="mt-0.5 text-xs text-text-secondary">
                      Semua dokumen PDF lokal yang pernah dibuka di perangkat ini.
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="relative w-full sm:w-64">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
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
                        placeholder="Filter by file name..."
                        className="h-9 w-full rounded-md border border-border bg-surface-elevated py-1.5 pr-8 pl-8 text-[13px] text-text placeholder:text-text-muted focus:border-accent"
                      />
                      {recentSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setRecentSearchQuery('')}
                          aria-label="Bersihkan pencarian"
                          className="absolute top-1/2 right-1.5 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-text-muted hover:bg-hover hover:text-text"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <RecentFilesTable
                  title="Local History"
                  entries={filteredRecentFiles}
                  totalCount={filteredRecentFiles.length}
                  isLoading={isLoadingRecent}
                  loadError={recentLoadError}
                  openingFileId={openingRecentId}
                  failedFileErrors={failedRecentErrors}
                  emptyMessage={
                    recentSearchQuery.trim()
                      ? `Tidak ada file yang cocok dengan "${recentSearchQuery.trim()}".`
                      : 'Belum ada file. File yang Anda buka akan muncul di sini.'
                  }
                  emptyActionLabel={recentSearchQuery.trim() ? 'Reset filter' : undefined}
                  onEmptyAction={
                    recentSearchQuery.trim() ? () => setRecentSearchQuery('') : undefined
                  }
                  onOpenPdf={() => void handlePickFile('view')}
                  onRetryLoad={handleRetryRecentFiles}
                  onOpenEntry={(entry) => void handleOpenRecentEntry(entry)}
                  onRemoveEntry={(id) => void handleRemoveRecentEntry(id)}
                  onClearAll={() => void handleClearHistory()}
                />
              </div>
            )}

            {/* SETTINGS SECTION */}
            {activeSection === 'settings' && (
              <SettingsSection
                settings={settings}
                recentCount={recentFiles.length}
                onUpdateSettings={onUpdateSettings}
                onClearHistory={() => void handleClearHistory()}
              />
            )}
          </div>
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
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {pendingProtectFile && (
        <Suspense fallback={null}>
          <ProtectPdfModal
            isOpen={Boolean(pendingProtectFile)}
            sourceName={pendingProtectFile.name}
            getSourceBytes={async () => pendingProtectFile.data}
            onClose={() => setPendingProtectFile(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
