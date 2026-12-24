import { useState } from 'react';
import { fileService } from './services/file';
import { inspectPdfBytes, validatePdfFile } from './services/pdf';
import { HomeView, type OpenedPdfDocument } from './features/home';
import { PdfViewer } from './features/viewer';

function App() {
  const [activeDocument, setActiveDocument] = useState<OpenedPdfDocument | null>(null);
  const [documentSessionId, setDocumentSessionId] = useState(0);
  const [isOpeningAnother, setIsOpeningAnother] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);

  function openDocumentSession(doc: OpenedPdfDocument) {
    setViewerError(null);
    setActiveDocument(doc);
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

  if (activeDocument) {
    return (
      <PdfViewer
        key={documentSessionId}
        document={activeDocument}
        onClose={() => {
          setViewerError(null);
          setActiveDocument(null);
        }}
        onOpenAnother={handleOpenAnother}
        isOpeningAnother={isOpeningAnother}
        externalError={viewerError}
        onDismissExternalError={() => setViewerError(null)}
      />
    );
  }

  return <HomeView onOpenDocument={openDocumentSession} />;
}

export default App;
