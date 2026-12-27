import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  BottomStatusBar,
  ConfirmCloseTabModal,
  ToastProvider,
  TopTabBar,
  UnlockPdfModal,
  useToast,
  type ShellTabDescriptor,
  type StatusBarViewerInfo,
  type TabProgress,
  type ToolTabKind,
} from './components';
import {
  closeDesktopWindow,
  getStartupFilePaths,
  minimizeDesktopWindow,
  subscribeDesktopWindowMaximized,
  toggleMaximizeDesktopWindow,
} from './services/desktopBridge/tauriBootstrap.ts';
import { fileService, type OpenedFile } from './services/file';
import { inspectPdfForViewer, isPdfPasswordError, validatePdfFile } from './services/pdf';
import { recordRecentFile } from './services/recentFiles';
import { loadAppSettings, saveAppSettings, type AppSettings } from './services/settings';
import { HomeView, type OpenedPdfDocument, type ViewerLaunchMode } from './features/home';
import type { ConvertDirection } from './features/convert';
import type { PdfViewerHandle } from './features/viewer';

const PdfViewer = lazy(() =>
  import('./features/viewer').then((m) => ({ default: m.PdfViewer })),
);
const CompressView = lazy(() =>
  import('./features/compress').then((m) => ({ default: m.CompressView })),
);
const ConvertView = lazy(() =>
  import('./features/convert').then((m) => ({ default: m.ConvertView })),
);
const MergeSplitTabView = lazy(() =>
  import('./features/mergeSplit').then((m) => ({ default: m.MergeSplitTabView })),
);
const OcrTabView = lazy(() =>
  import('./features/ocr').then((m) => ({ default: m.OcrTabView })),
);
const ScanView = lazy(() =>
  import('./features/scan').then((m) => ({ default: m.ScanView })),
);

function TabLoadingFallback({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center bg-base text-[13px] text-text-secondary">
      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-3">
        <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
        <span>Memuat {label}...</span>
      </div>
    </div>
  );
}

type UnifiedTab =
  | {
      id: string;
      kind: 'document';
      title: string;
      document: OpenedPdfDocument;
      initialMode: ViewerLaunchMode;
      isDirty: boolean;
      progress?: TabProgress;
    }
  | {
      id: string;
      kind: 'compress';
      title: string;
      initialDocument?: OpenedPdfDocument | null;
      progress?: TabProgress;
    }
  | {
      id: string;
      kind: 'convert';
      title: string;
      initialDirection: ConvertDirection;
      progress?: TabProgress;
    }
  | {
      id: string;
      kind: 'ocr';
      title: string;
      progress?: TabProgress;
    }
  | {
      id: string;
      kind: 'merge-split';
      title: string;
      mode: 'merge' | 'split';
      progress?: TabProgress;
    }
  | {
      id: string;
      kind: 'scan';
      title: string;
      progress?: TabProgress;
    };

const TOOL_TAB_TITLES: Record<ToolTabKind, string> = {
  compress: 'Kompres PDF',
  convert: 'Konversi',
  ocr: 'OCR',
  'merge-split': 'Gabung & Pisah',
  scan: 'Pindai',
};

function createTabId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function LeafPdfShell() {
  const { showToast } = useToast();

  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [tabs, setTabs] = useState<UnifiedTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('home');
  const [isOpeningTab, setIsOpeningTab] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [pendingUnlockTabFile, setPendingUnlockTabFile] = useState<OpenedFile | null>(null);
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null);
  const [viewerStatusByTab, setViewerStatusByTab] = useState<
    Record<string, StatusBarViewerInfo | null>
  >({});
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);

  const viewerHandlesRef = useRef<Map<string, PdfViewerHandle>>(new Map());
  const startupFilesLoadedRef = useRef(false);

  useEffect(() => {
    let active = true;
    let cleanup: (() => void) | null = null;
    void subscribeDesktopWindowMaximized((maximized) => {
      if (active) setIsWindowMaximized(maximized);
    }).then((unlisten) => {
      if (!active) {
        unlisten();
      } else {
        cleanup = unlisten;
      }
    });
    return () => {
      active = false;
      cleanup?.();
    };
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveAppSettings(next);
      return next;
    });
  }, []);

  const persistRecentDocument = useCallback(
    (doc: OpenedPdfDocument) => {
      void recordRecentFile(
        {
          name: doc.name,
          size: doc.size,
          numPages: doc.numPages,
          filePath: doc.filePath ?? doc.path,
          path: doc.path ?? doc.filePath,
          location: doc.location,
          data: doc.data,
        },
        settings.storeRecentCopies,
      ).catch(() => {
        // Storage failures should never interrupt opening or saving a document.
      });
    },
    [settings.storeRecentCopies],
  );

  const openDocumentInTab = useCallback(
    (doc: OpenedPdfDocument, mode: ViewerLaunchMode = 'view') => {
      setViewerError(null);
      persistRecentDocument(doc);
      const resolvedMode: ViewerLaunchMode =
        mode === 'edit' && settings.openAnnotationPanelOnEdit ? 'edit' : mode;
      const newTabId = createTabId('doc');

      setTabs((prev) => [
        ...prev,
        {
          id: newTabId,
          kind: 'document',
          title: doc.name,
          document: doc,
          initialMode: resolvedMode,
          isDirty: false,
        },
      ]);
      setActiveTabId(newTabId);
    },
    [persistRecentDocument, settings.openAnnotationPanelOnEdit],
  );

  const openToolTab = useCallback(
    (
      kind: ToolTabKind,
      options?: {
        initialDocument?: OpenedPdfDocument | null;
        direction?: ConvertDirection;
        mergeSplitMode?: 'merge' | 'split';
      },
    ) => {
      setTabs((prev) => {
        // Reuse existing dedicated tool tab if already open (unless opening compress with a specific doc)
        const existing = prev.find((t) => t.kind === kind);
        if (existing && !(kind === 'compress' && options?.initialDocument)) {
          if (existing.kind === 'merge-split' && options?.mergeSplitMode) {
            setActiveTabId(existing.id);
            return prev.map((t) =>
              t.id === existing.id && t.kind === 'merge-split'
                ? { ...t, mode: options.mergeSplitMode! }
                : t,
            );
          }
          setActiveTabId(existing.id);
          return prev;
        }

        const id = createTabId(kind);
        let newTab: UnifiedTab;

        switch (kind) {
          case 'compress':
            newTab = {
              id,
              kind: 'compress',
              title: TOOL_TAB_TITLES.compress,
              initialDocument: options?.initialDocument ?? null,
            };
            break;
          case 'convert':
            newTab = {
              id,
              kind: 'convert',
              title: TOOL_TAB_TITLES.convert,
              initialDirection: options?.direction ?? 'pdf-to-image',
            };
            break;
          case 'ocr':
            newTab = {
              id,
              kind: 'ocr',
              title: TOOL_TAB_TITLES.ocr,
            };
            break;
          case 'merge-split':
            newTab = {
              id,
              kind: 'merge-split',
              title: TOOL_TAB_TITLES['merge-split'],
              mode: options?.mergeSplitMode ?? 'merge',
            };
            break;
          case 'scan':
            newTab = {
              id,
              kind: 'scan',
              title: TOOL_TAB_TITLES.scan,
            };
            break;
        }

        setActiveTabId(id);
        return [...prev, newTab];
      });
    },
    [],
  );

  const openOpenedFileInTab = useCallback(
    async (file: OpenedFile) => {
      const validation = validatePdfFile(file);
      if (!validation.ok) {
        showToast({
          variant: 'error',
          title: `File ditolak: ${file.name}`,
          description: validation.message,
        });
        return;
      }

      try {
        const info = await inspectPdfForViewer(file.data);
        openDocumentInTab(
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
          'view',
        );
      } catch (error) {
        if (isPdfPasswordError(error)) {
          setPendingUnlockTabFile(file);
          return;
        }
        showToast({
          variant: 'error',
          title: `Gagal membuka ${file.name}`,
          description: 'Dokumen mungkin rusak atau bukan PDF yang valid.',
        });
      }
    },
    [openDocumentInTab, showToast],
  );

  const handleOpenNewTab = useCallback(async () => {
    if (isOpeningTab) return;
    setViewerError(null);
    setIsOpeningTab(true);

    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'Dokumen PDF', extensions: ['pdf'] }],
      });
      const file = files[0];
      if (!file) return;

      await openOpenedFileInTab(file);
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal membuka pemilih file',
        description: 'Silakan coba lagi.',
      });
    } finally {
      setIsOpeningTab(false);
    }
  }, [isOpeningTab, openOpenedFileInTab, showToast]);

  useEffect(() => {
    if (startupFilesLoadedRef.current) return;
    startupFilesLoadedRef.current = true;

    let cancelled = false;
    void getStartupFilePaths().then(async (paths) => {
      if (cancelled || paths.length === 0 || !fileService.readFileByPath) return;
      for (const filePath of paths) {
        if (cancelled) break;
        try {
          const opened = await fileService.readFileByPath(filePath);
          if (!cancelled) {
            await openOpenedFileInTab(opened);
          }
        } catch {
          // Ignore unreadable CLI startup arguments so the workspace still opens cleanly.
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [openOpenedFileInTab]);

  const forceCloseTab = useCallback((tabId: string) => {
    viewerHandlesRef.current.delete(tabId);
    setViewerStatusByTab((prev) => {
      if (!(tabId in prev)) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);

      setActiveTabId((curr) => {
        if (curr !== tabId) return curr;
        if (next.length === 0) return 'home';
        const fallback = next[Math.min(idx, next.length - 1)] ?? next[0];
        return fallback ? fallback.id : 'home';
      });

      return next;
    });
  }, []);

  const handleRequestCloseTab = useCallback(
    (tabId: string) => {
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab) return;

      // Guard closing a tab that is actively processing in background
      if (tab.progress?.isProcessing) {
        setPendingCloseTabId(tabId);
        return;
      }

      // Guard closing a document tab with unsaved changes
      if (tab.kind === 'document' && tab.isDirty) {
        setActiveTabId(tabId);
        const handle = viewerHandlesRef.current.get(tabId);
        if (handle) {
          handle.requestClose();
          return;
        }
      }

      forceCloseTab(tabId);
    },
    [forceCloseTab, tabs],
  );

  const handleTabDirtyChange = useCallback((tabId: string, isDirty: boolean) => {
    setTabs((prev) => {
      const target = prev.find((tab) => tab.id === tabId && tab.kind === 'document');
      if (!target || target.kind !== 'document' || target.isDirty === isDirty) {
        return prev;
      }
      return prev.map((tab) =>
        tab.id === tabId && tab.kind === 'document' ? { ...tab, isDirty } : tab,
      );
    });
  }, []);

  const handleTabProgressChange = useCallback((tabId: string, progress: TabProgress) => {
    setTabs((prev) => {
      const target = prev.find((tab) => tab.id === tabId);
      if (
        !target ||
        (target.progress?.isProcessing === progress.isProcessing &&
          target.progress?.label === progress.label)
      ) {
        return prev;
      }
      return prev.map((tab) => (tab.id === tabId ? { ...tab, progress } : tab));
    });
  }, []);

  const handleMergeSplitModeChange = useCallback((tabId: string, mode: 'merge' | 'split') => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId && tab.kind === 'merge-split' ? { ...tab, mode } : tab,
      ),
    );
  }, []);

  const handleViewerStatusChange = useCallback(
    (tabId: string, info: StatusBarViewerInfo | null) => {
      setViewerStatusByTab((prev) => {
        const curr = prev[tabId] ?? null;
        if (
          curr?.pageSummary === info?.pageSummary &&
          curr?.zoomPercent === info?.zoomPercent &&
          curr?.readingMode === info?.readingMode &&
          curr?.onToggleReadingMode === info?.onToggleReadingMode
        ) {
          return prev;
        }
        return { ...prev, [tabId]: info };
      });
    },
    [],
  );

  const tabDescriptors: ShellTabDescriptor[] = tabs.map((tab) => ({
    id: tab.id,
    kind: tab.kind,
    title: tab.title,
    isDirty: tab.kind === 'document' ? tab.isDirty : false,
    progress: tab.progress,
  }));

  const resolvedActiveTabId =
    activeTabId === 'home' || tabs.some((t) => t.id === activeTabId) ? activeTabId : 'home';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'w') {
        if (resolvedActiveTabId !== 'home') {
          event.preventDefault();
          handleRequestCloseTab(resolvedActiveTabId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRequestCloseTab, resolvedActiveTabId]);

  const handleOpenCompress = useCallback(() => openToolTab('compress'), [openToolTab]);
  const handleOpenScan = useCallback(() => openToolTab('scan'), [openToolTab]);
  const handleOpenMerge = useCallback(
    () => openToolTab('merge-split', { mergeSplitMode: 'merge' }),
    [openToolTab],
  );
  const handleOpenSplit = useCallback(
    () => openToolTab('merge-split', { mergeSplitMode: 'split' }),
    [openToolTab],
  );
  const handleOpenConvert = useCallback(
    (direction: ConvertDirection = 'pdf-to-image') => openToolTab('convert', { direction }),
    [openToolTab],
  );
  const handleOpenOcr = useCallback(() => openToolTab('ocr'), [openToolTab]);
  const handleReturnToWorkspace = useCallback(() => {
    setTabs((curr) => {
      if (curr.length > 0) {
        setActiveTabId(curr[curr.length - 1].id);
      }
      return curr;
    });
  }, []);

  const pendingCloseTab = pendingCloseTabId
    ? (tabs.find((t) => t.id === pendingCloseTabId) ?? null)
    : null;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-base text-text">
      {/* Global Top Tab Bar (38px) */}
      <TopTabBar
        tabs={tabDescriptors}
        activeTabId={resolvedActiveTabId}
        isOpeningTab={isOpeningTab}
        onSelectHome={() => setActiveTabId('home')}
        onSelectTab={(id) => {
          setViewerError(null);
          setActiveTabId(id);
        }}
        onCloseTab={handleRequestCloseTab}
        onOpenNewTab={() => void handleOpenNewTab()}
        onWindowMinimize={() => void minimizeDesktopWindow()}
        onWindowMaximize={() => {
          void toggleMaximizeDesktopWindow().then(setIsWindowMaximized);
        }}
        onWindowClose={() => void closeDesktopWindow()}
        isWindowMaximized={isWindowMaximized}
      />

      {/* Persistent Workspace Body — all open tabs remain mounted */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Pinned Home Tab */}
        <div
          className={
            resolvedActiveTabId === 'home'
              ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <HomeView
            settings={settings}
            openTabsCount={tabs.length}
            onReturnToWorkspace={tabs.length > 0 ? handleReturnToWorkspace : undefined}
            onUpdateSettings={handleUpdateSettings}
            onOpenDocument={openDocumentInTab}
            onOpenCompress={handleOpenCompress}
            onOpenScan={handleOpenScan}
            onOpenMerge={handleOpenMerge}
            onOpenSplit={handleOpenSplit}
            onOpenConvert={handleOpenConvert}
            onOpenOcr={handleOpenOcr}
          />
        </div>

        {/* Open Document & Dedicated Tool Tabs */}
        {tabs.map((tab) => {
          const isTabActive = resolvedActiveTabId === tab.id;

          if (tab.kind === 'document') {
            return (
              <div
                key={tab.id}
                className={
                  isTabActive ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'
                }
              >
                <Suspense fallback={<TabLoadingFallback label={tab.title} />}>
                  <PdfViewer
                    ref={(handle) => {
                      if (handle) viewerHandlesRef.current.set(tab.id, handle);
                      else viewerHandlesRef.current.delete(tab.id);
                    }}
                    document={tab.document}
                    isActive={isTabActive}
                    initialMode={tab.initialMode}
                    initialZoomMode={settings.defaultZoomMode}
                    onClose={() => forceCloseTab(tab.id)}
                    onOpenAnother={() => void handleOpenNewTab()}
                    onOpenCompress={() =>
                      openToolTab('compress', { initialDocument: tab.document })
                    }
                    onOpenConvert={() => openToolTab('convert', { direction: 'pdf-to-image' })}
                    onOpenScan={() => openToolTab('scan')}
                    onOpenMergeSplit={() =>
                      openToolTab('merge-split', { mergeSplitMode: 'merge' })
                    }
                    onDirtyChange={(dirty) => handleTabDirtyChange(tab.id, dirty)}
                    onDocumentSaved={persistRecentDocument}
                    onStatusBarInfoChange={(info) => handleViewerStatusChange(tab.id, info)}
                    externalError={isTabActive ? viewerError : null}
                    onDismissExternalError={() => setViewerError(null)}
                  />
                </Suspense>
              </div>
            );
          }

          if (tab.kind === 'compress') {
            return (
              <div
                key={tab.id}
                className={
                  isTabActive ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'
                }
              >
                <Suspense fallback={<TabLoadingFallback label="Kompres PDF" />}>
                  <CompressView
                    initialDocument={tab.initialDocument ?? null}
                    onBack={() => setActiveTabId('home')}
                    onOpenCompressedDocument={(doc) => openDocumentInTab(doc, 'view')}
                    onDocumentSaved={persistRecentDocument}
                    onProgressChange={(progress) => handleTabProgressChange(tab.id, progress)}
                  />
                </Suspense>
              </div>
            );
          }

          if (tab.kind === 'convert') {
            return (
              <div
                key={tab.id}
                className={
                  isTabActive ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'
                }
              >
                <Suspense fallback={<TabLoadingFallback label="Konversi" />}>
                  <ConvertView
                    initialDirection={tab.initialDirection}
                    onBack={() => setActiveTabId('home')}
                    onOpenConvertedDocument={(doc) => openDocumentInTab(doc, 'view')}
                    onProgressChange={(progress) => handleTabProgressChange(tab.id, progress)}
                  />
                </Suspense>
              </div>
            );
          }

          if (tab.kind === 'ocr') {
            return (
              <div
                key={tab.id}
                className={
                  isTabActive ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'
                }
              >
                <Suspense fallback={<TabLoadingFallback label="OCR" />}>
                  <OcrTabView
                    onOpenDocument={(doc) => openDocumentInTab(doc, 'view')}
                    onDocumentSaved={persistRecentDocument}
                    onProgressChange={(progress) => handleTabProgressChange(tab.id, progress)}
                  />
                </Suspense>
              </div>
            );
          }

          if (tab.kind === 'merge-split') {
            return (
              <div
                key={tab.id}
                className={
                  isTabActive ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'
                }
              >
                <Suspense fallback={<TabLoadingFallback label="Gabung & Pisah" />}>
                  <MergeSplitTabView
                    mode={tab.mode}
                    onModeChange={(nextMode) => handleMergeSplitModeChange(tab.id, nextMode)}
                    onOpenDocument={(doc) => openDocumentInTab(doc, 'view')}
                    onDocumentSaved={persistRecentDocument}
                    onProgressChange={(progress) => handleTabProgressChange(tab.id, progress)}
                  />
                </Suspense>
              </div>
            );
          }

          if (tab.kind === 'scan') {
            return (
              <div
                key={tab.id}
                className={
                  isTabActive ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'
                }
              >
                <Suspense fallback={<TabLoadingFallback label="Pindai" />}>
                  <ScanView
                    onBack={() => setActiveTabId('home')}
                    onOpenScannedDocument={(doc) => openDocumentInTab(doc, 'view')}
                    onDocumentSaved={persistRecentDocument}
                    onProgressChange={(progress) => handleTabProgressChange(tab.id, progress)}
                  />
                </Suspense>
              </div>
            );
          }

          return null;
        })}
      </div>

      {/* Global Bottom Status Bar (28px) */}
      <BottomStatusBar
        tabs={tabDescriptors}
        viewerInfo={
          resolvedActiveTabId !== 'home'
            ? (viewerStatusByTab[resolvedActiveTabId] ?? null)
            : null
        }
      />

      {/* Guard modal when closing a tab that is still processing */}
      <ConfirmCloseTabModal
        isOpen={Boolean(pendingCloseTab)}
        tabTitle={pendingCloseTab?.title ?? ''}
        progressLabel={pendingCloseTab?.progress?.label}
        onKeepRunning={() => setPendingCloseTabId(null)}
        onStopAndClose={() => {
          if (pendingCloseTab) {
            const idToClose = pendingCloseTab.id;
            setPendingCloseTabId(null);
            forceCloseTab(idToClose);
          }
        }}
      />

      {/* Unlock modal for password-protected PDFs opened from TopTabBar '+' */}
      {pendingUnlockTabFile && (
        <UnlockPdfModal
          isOpen={Boolean(pendingUnlockTabFile)}
          fileName={pendingUnlockTabFile.name}
          fileData={pendingUnlockTabFile.data}
          onClose={() => setPendingUnlockTabFile(null)}
          onUnlocked={(doc) => {
            setPendingUnlockTabFile(null);
            openDocumentInTab(
              {
                name: doc.name,
                size: doc.size,
                numPages: doc.numPages,
                title: doc.title,
                data: doc.data,
              },
              'view',
            );
          }}
        />
      )}
    </div>
  );
}

function App() {
  return (
    <ToastProvider>
      <LeafPdfShell />
    </ToastProvider>
  );
}

export default App;
