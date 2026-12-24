import { useState } from 'react';
import { AlertCircle, CheckCircle2, FolderOpen, Loader2 } from 'lucide-react';
import { Button } from '../../components';
import { fileService } from '../../services/file';
import {
  inspectPdfBytes,
  PDF_WORKER_SRC,
  runPdfSmokeTest,
  type PdfSmokeResult,
} from '../../services/pdf';

type SmokeState =
  | { status: 'idle' }
  | { status: 'loading'; label: string }
  | { status: 'success'; source: 'generated' | 'file'; result: PdfSmokeResult }
  | { status: 'error'; message: string };

export function PdfSmokePanel() {
  const [smoke, setSmoke] = useState<SmokeState>({ status: 'idle' });

  async function handleRunSmokeTest() {
    setSmoke({
      status: 'loading',
      label: 'Membuat sample PDF dan membaca via worker lokal...',
    });
    try {
      const result = await runPdfSmokeTest();
      setSmoke({ status: 'success', source: 'generated', result });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gagal menjalankan smoke test PDF.';
      setSmoke({ status: 'error', message });
    }
  }

  async function handleOpenLocalPdf() {
    setSmoke({ status: 'loading', label: 'Membaca file PDF lokal...' });
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      const file = files[0];
      if (!file) {
        setSmoke({ status: 'idle' });
        return;
      }
      const info = await inspectPdfBytes(file.data);
      setSmoke({
        status: 'success',
        source: 'file',
        result: {
          title: info.title ?? file.name,
          numPages: info.numPages,
          byteLength: file.size,
          workerSrc: PDF_WORKER_SRC,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gagal membaca file PDF lokal.';
      setSmoke({ status: 'error', message });
    }
  }

  return (
    <div className="pt-1 border-t border-border space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button onClick={handleRunSmokeTest} disabled={smoke.status === 'loading'}>
          {smoke.status === 'loading' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          )}
          Uji Smoke Loader PDF
        </Button>

        <Button
          variant="secondary"
          onClick={handleOpenLocalPdf}
          disabled={smoke.status === 'loading'}
        >
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
          Buka PDF Lokal
        </Button>
      </div>

      {smoke.status === 'idle' && (
        <p className="text-xs text-text-secondary">
          Belum dijalankan. Uji sample PDF internal atau buka file PDF dari perangkat.
        </p>
      )}

      {smoke.status === 'loading' && (
        <p className="text-xs text-info" role="status">
          {smoke.label}
        </p>
      )}

      {smoke.status === 'success' && (
        <dl className="rounded-lg border border-border bg-base p-3.5 text-xs space-y-1.5 font-mono-tabular">
          <div className="flex justify-between gap-4">
            <dt className="text-text-secondary">Sumber</dt>
            <dd className="text-text">
              {smoke.source === 'generated' ? 'Sample (pdf-lib)' : 'File lokal'}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-text-secondary">Judul</dt>
            <dd className="text-text truncate">{smoke.result.title ?? '-'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-text-secondary">Halaman</dt>
            <dd className="text-accent">{smoke.result.numPages}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-text-secondary">Ukuran</dt>
            <dd className="text-text">{smoke.result.byteLength} bytes</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-text-secondary">Worker</dt>
            <dd className="text-info truncate" title={smoke.result.workerSrc}>
              {smoke.result.workerSrc}
            </dd>
          </div>
        </dl>
      )}

      {smoke.status === 'error' && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-error/40 bg-error/10 p-3 text-xs text-error"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{smoke.message}</span>
        </div>
      )}
    </div>
  );
}
