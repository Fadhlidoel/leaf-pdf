import { useState } from 'react';
import { fileService } from './services/file';
import { inspectPdfBytes, validatePdfFile } from './services/pdf';
import { HomeView, type OpenedPdfDocument } from './features/home';
import { ConvertView, type ConvertDirection } from './features/convert';
import { MergeView } from './features/merge';
import { SplitView } from './features/split';
import { PdfViewer } from './features/viewer';

type ActiveView =
  | { type: 'home' }
  | { type: 'merge' }
  | { type: 'split' }
  | { type: 'convert'; direction: ConvertDirection }
  | { type: 'viewer'; document: OpenedPdfDocument };

function App() {
  const [activeView, setActiveView] = useState<ActiveView>({ type: 'home' });
  const [documentSessionId, setDocumentSessionId] = useState(0);
  const [isOpeningAnother, setIsOpeningAnother] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);

  function openDocumentSession(doc: OpenedPdfDocument) {
    setViewerError(null);
    setActiveView({ type: 'viewer', document: doc });
    setDocumentSessionId((id) => id + 1);
  }

  async function handleOpenAnother() {
    if (isOpeningAnother) return;
    setViewerError(null);
    setIsOpeningAnother(true);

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

      const info = await inspectPdfBytes(file.data);
      openDocumentSession({
        name: file.name,
        size: file.size,
        numPages: info.numPages,
        title: info.title,
        data: file.data,
      });
    } catch {
      setViewerError('Dokumen yang dipilih tidak dapat dibaca. File mungkin rusak atau dilindungi kata sandi.');
    } finally {
      setIsOpeningAnother(false);
    }
  }

  if (activeView.type === 'viewer') {
    return (
      <PdfViewer
        key={documentSessionId}
        document={activeView.document}
        onClose={() => {
          setViewerError(null);
          setActiveView({ type: 'home' });
        }}
        onOpenAnother={handleOpenAnother}
        isOpeningAnother={isOpeningAnother}
        externalError={viewerError}
        onDismissExternalError={() => setViewerError(null)}
      />
    );
  }

  if (activeView.type === 'merge') {
    return (
      <MergeView
        onBack={() => setActiveView({ type: 'home' })}
        onOpenMergedDocument={openDocumentSession}
      />
    );
  }

  if (activeView.type === 'split') {
    return (
      <SplitView
        onBack={() => setActiveView({ type: 'home' })}
        onOpenExtractedDocument={openDocumentSession}
      />
    );
  }

  if (activeView.type === 'convert') {
    return (
      <ConvertView
        initialDirection={activeView.direction}
        onBack={() => setActiveView({ type: 'home' })}
        onOpenConvertedDocument={openDocumentSession}
      />
    );
  }

  return (
    <HomeView
      onOpenDocument={openDocumentSession}
      onOpenMerge={() => setActiveView({ type: 'merge' })}
      onOpenSplit={() => setActiveView({ type: 'split' })}
      onOpenConvert={(direction = 'image-to-pdf') =>
        setActiveView({ type: 'convert', direction })
      }
    />
  );
}

export default App;
