import { useCallback, useRef, useState } from 'react';
import { UnlockPdfModal } from './components';
import { fileService, type OpenedFile } from './services/file';
import { inspectPdfBytes, isPdfPasswordError, validatePdfFile } from './services/pdf';
import { recordRecentFile } from './services/recentFiles';
import { loadAppSettings, saveAppSettings, type AppSettings } from './services/settings';
import { HomeView, type OpenedPdfDocument, type ViewerLaunchMode } from './features/home';
import { CompressView } from './features/compress';
import { ConvertView, type ConvertDirection } from './features/convert';
import { MergeView } from './features/merge';
import { ScanView } from './features/scan';
import { SplitView } from './features/split';
import {
  PdfViewer,
  WorkspaceTabBar,
  type PdfViewerHandle,
  type WorkspaceTabDescriptor,
} from './features/viewer';

interface WorkspaceTab {
  id: string;
  document: OpenedPdfDocument;
  initialMode: ViewerLaunchMode;
  isDirty: boolean;
}

type ActiveRoute =
  | { type: 'home' }
  | { type: 'workspace' }
  | { type: 'compress'; initialDocument?: OpenedPdfDocument | null }
  | { type: 'scan' }
  | { type: 'merge' }
  | { type: 'split' }
  | { type: 'convert'; direction: ConvertDirection };

function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab-${crypto.randomUUID()}`;
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [route, setRoute] = useState<ActiveRoute>({ type: 'home' });
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [isOpeningTab, setIsOpeningTab] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [pendingUnlockTabFile, setPendingUnlockTabFile] = useState<OpenedFile | null>(null);

  const viewerHandlesRef = useRef<Map<string, PdfViewerHandle>>(new Map());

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
      const newTabId = createTabId();

      setTabs((prev) => [
        ...prev,
        {
          id: newTabId,
          document: doc,
          initialMode: resolvedMode,
          isDirty: false,
        },
      ]);
      setActiveTabId(newTabId);
      setRoute({ type: 'workspace' });
    },
    [persistRecentDocument, settings.openAnnotationPanelOnEdit],
  );

  const handleOpenNewTab = useCallback(async () => {
    if (isOpeningTab) return;
    setViewerError(null);
    setIsOpeningTab(true);

    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      const file = files[0];
      if (!file) return;

      const validation = validatePdfFile(file);
      if (!validation.ok) {
        setViewerError(validation.message);
        return;
      }

      try {
        const info = await inspectPdfBytes(file.data);
        openDocumentInTab(
          {
            name: file.name,
            size: file.size,
            numPages: info.numPages,
            title: info.title,
            data: file.data,
          },
          'view',
        );
      } catch (error) {
        if (isPdfPasswordError(error)) {
          setPendingUnlockTabFile(file);
          return;
        }
        setViewerError(
          'Dokumen yang dipilih tidak dapat dibaca. File mungkin rusak atau bukan PDF yang valid.',
        );
      }
    } catch {
      setViewerError(
        'Gagal membuka pemilih file perangkat. Silakan coba lagi.',
      );
    } finally {
      setIsOpeningTab(false);
    }
  }, [isOpeningTab, openDocumentInTab]);

  const forceCloseTab = useCallback((tabId: string) => {
    viewerHandlesRef.current.delete(tabId);
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);

      if (next.length === 0) {
        setActiveTabId(null);
        setRoute({ type: 'home' });
      } else {
        setActiveTabId((curr) => {
          if (curr !== tabId) return curr;
          const fallback = next[Math.min(idx, next.length - 1)] ?? next[0];
          return fallback.id;
        });
      }

      return next;
    });
  }, []);

  const handleRequestCloseTab = useCallback(
    (tabId: string) => {
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab) return;

      if (tab.isDirty) {
        setActiveTabId(tabId);
        setRoute({ type: 'workspace' });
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
    setTabs((prev) =>
      prev.map((tab) => (tab.id === tabId && tab.isDirty !== isDirty ? { ...tab, isDirty } : tab)),
    );
  }, []);

  const tabDescriptors: WorkspaceTabDescriptor[] = tabs.map((tab) => ({
    id: tab.id,
    name: tab.document.name,
    isDirty: tab.isDirty,
  }));

  const isWorkspaceVisible = route.type === 'workspace' && tabs.length > 0;
  const resolvedActiveTabId =
    activeTabId && tabs.some((t) => t.id === activeTabId)
      ? activeTabId
      : (tabs[tabs.length - 1]?.id ?? null);

  return (
    <>
      {/* Keep open workspace tabs mounted so switching tabs or tools preserves unsaved edits */}
      {tabs.length > 0 && resolvedActiveTabId && (
        <div className={isWorkspaceVisible ? 'flex h-screen flex-col bg-base text-text' : 'hidden'}>
          <WorkspaceTabBar
            tabs={tabDescriptors}
            activeTabId={resolvedActiveTabId}
            isOpeningTab={isOpeningTab}
            onGoHome={() => setRoute({ type: 'home' })}
            onSelectTab={(id) => {
              setViewerError(null);
              setActiveTabId(id);
            }}
            onCloseTab={handleRequestCloseTab}
            onOpenNewTab={() => void handleOpenNewTab()}
          />

          {tabs.map((tab) => {
            const isTabActive = isWorkspaceVisible && tab.id === resolvedActiveTabId;
            return (
              <div
                key={tab.id}
                className={isTabActive ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
              >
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
                    setRoute({ type: 'compress', initialDocument: tab.document })
                  }
                  onOpenConvert={() => setRoute({ type: 'convert', direction: 'image-to-pdf' })}
                  onOpenScan={() => setRoute({ type: 'scan' })}
                  onOpenMergeSplit={() => setRoute({ type: 'merge' })}
                  onDirtyChange={(dirty) => handleTabDirtyChange(tab.id, dirty)}
                  onDocumentSaved={persistRecentDocument}
                  externalError={isTabActive ? viewerError : null}
                  onDismissExternalError={() => setViewerError(null)}
                />
              </div>
            );
          })}
        </div>
      )}

      {route.type === 'compress' && (
        <CompressView
          initialDocument={route.initialDocument ?? null}
          onBack={() =>
            setRoute(tabs.length > 0 ? { type: 'workspace' } : { type: 'home' })
          }
          onOpenCompressedDocument={(doc) => openDocumentInTab(doc, 'view')}
          onDocumentSaved={persistRecentDocument}
        />
      )}

      {route.type === 'scan' && (
        <ScanView
          onBack={() =>
            setRoute(tabs.length > 0 ? { type: 'workspace' } : { type: 'home' })
          }
          onOpenScannedDocument={(doc) => openDocumentInTab(doc, 'view')}
          onDocumentSaved={persistRecentDocument}
        />
      )}

      {route.type === 'merge' && (
        <MergeView
          onBack={() =>
            setRoute(tabs.length > 0 ? { type: 'workspace' } : { type: 'home' })
          }
          onSwitchToSplit={() => setRoute({ type: 'split' })}
          onOpenMergedDocument={(doc) => openDocumentInTab(doc, 'view')}
        />
      )}

      {route.type === 'split' && (
        <SplitView
          onBack={() =>
            setRoute(tabs.length > 0 ? { type: 'workspace' } : { type: 'home' })
          }
          onSwitchToMerge={() => setRoute({ type: 'merge' })}
          onOpenExtractedDocument={(doc) => openDocumentInTab(doc, 'view')}
        />
      )}

      {route.type === 'convert' && (
        <ConvertView
          initialDirection={route.direction}
          onBack={() =>
            setRoute(tabs.length > 0 ? { type: 'workspace' } : { type: 'home' })
          }
          onOpenConvertedDocument={(doc) => openDocumentInTab(doc, 'view')}
        />
      )}

      {route.type === 'home' && (
        <HomeView
          settings={settings}
          openTabsCount={tabs.length}
          onReturnToWorkspace={
            tabs.length > 0 ? () => setRoute({ type: 'workspace' }) : undefined
          }
          onUpdateSettings={handleUpdateSettings}
          onOpenDocument={openDocumentInTab}
          onOpenCompress={() => setRoute({ type: 'compress' })}
          onOpenScan={() => setRoute({ type: 'scan' })}
          onOpenMerge={() => setRoute({ type: 'merge' })}
          onOpenSplit={() => setRoute({ type: 'split' })}
          onOpenConvert={(direction = 'image-to-pdf') =>
            setRoute({ type: 'convert', direction })
          }
        />
      )}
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
    </>
  );
}

export default App;
