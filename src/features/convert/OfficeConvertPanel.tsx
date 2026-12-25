import { useEffect, useState, type ReactNode } from 'react';
import {
  CheckCircle2,
  FileOutput,
  FileSpreadsheet,
  ImagePlus,
  Monitor,
  SlidersHorizontal,
} from 'lucide-react';
import { Button, ToolAppHeader } from '../../components';
import {
  DESKTOP_TOOL_METADATA,
  getDesktopToolStatus,
  type DesktopToolStatus,
} from '../../services/desktopBridge';

interface OfficeConvertPanelProps {
  topSlot?: ReactNode;
  onSwitchToImageToPdf: () => void;
  onSwitchToPdfToImage: () => void;
}

const SUPPORTED_OFFICE_PAIRS = [
  {
    category: 'Word Documents',
    formats: 'DOCX, ODT ↔ PDF',
    note: 'Preserves headings, paragraphs, and embedded images',
  },
  {
    category: 'Spreadsheets',
    formats: 'XLSX, ODS → PDF',
    note: 'Exports multi-sheet tables cleanly without cloud upload',
  },
  {
    category: 'Presentations',
    formats: 'PPTX, ODP ↔ PDF',
    note: 'Converts slide decks preserving exact aspect ratio',
  },
];

export function OfficeConvertPanel({
  topSlot,
  onSwitchToImageToPdf,
  onSwitchToPdfToImage,
}: OfficeConvertPanelProps) {
  const [status, setStatus] = useState<DesktopToolStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getDesktopToolStatus('libreoffice').then((result) => {
      if (!cancelled) {
        setStatus(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const meta = DESKTOP_TOOL_METADATA.libreoffice;
  const isAvailable = status?.available ?? false;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text">
      <ToolAppHeader />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      {/* Left/Main Stage (~70%) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-6 sm:px-7">
        <div>
          <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
            Convert PDF
          </h1>
          <p className="mt-0.5 text-[12px] text-text-secondary">
            Desktop LibreOffice bridge for Word, Excel, and PowerPoint conversions
          </p>
        </div>

        {topSlot}

        {/* Honest Desktop Runtime Notice */}
        <section
          aria-labelledby="office-convert-heading"
          className="rounded-lg border border-border bg-surface p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface-elevated text-text-secondary"
              >
                <FileSpreadsheet className="h-4 w-4" />
              </div>
              <div>
                <h2 id="office-convert-heading" className="text-sm font-semibold text-text">
                  PDF ↔ Office (LibreOffice Local Engine)
                </h2>
                <p className="mt-0.5 text-xs text-text-secondary">{meta.purpose}</p>
              </div>
            </div>

            {isAvailable ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-success-bg)] px-2.5 py-0.5 text-[11px] font-medium text-success">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                <span>Connected · {status?.version ?? 'Desktop'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-warning-bg)] px-2.5 py-0.5 text-[11px] font-medium text-warning">
                <Monitor className="h-3 w-3" aria-hidden="true" />
                <span>Desktop Runtime Required</span>
              </span>
            )}
          </div>

          {!isAvailable && (
            <div
              role="status"
              className="mt-4 rounded-lg border border-border bg-base p-4 text-xs leading-relaxed text-text-secondary"
            >
              <p className="font-medium text-text">
                Mode Web tidak dapat menjalankan biner LibreOffice lokal secara langsung.
              </p>
              <p className="mt-1">{status?.reason ?? meta.webFallbackSummary}</p>
              <p className="mt-1.5 text-text-muted">{meta.desktopInstallHint}</p>
            </div>
          )}

          {/* Supported Format Pairs Table */}
          <div className="mt-5 overflow-hidden rounded-lg border border-border bg-base">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                  <th className="px-4 py-2.5">Document Type</th>
                  <th className="px-4 py-2.5">Supported Conversion</th>
                  <th className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-xs">
                {SUPPORTED_OFFICE_PAIRS.map((pair) => (
                  <tr key={pair.category} className="h-[42px]">
                    <td className="whitespace-nowrap px-4 py-2 font-medium text-text">
                      {pair.category}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 font-mono-tabular text-accent">
                      {pair.formats}
                    </td>
                    <td className="px-4 py-2 text-text-secondary">{pair.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Right Settings Inspector (320px matching BatchQueueWorkspace) */}
      <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-surface lg:w-[320px] lg:border-t-0 lg:border-l">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-4">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold text-text">Office Bridge Status</h2>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Engine Diagnostics
            </p>
            <dl className="divide-y divide-border rounded-lg border border-border bg-base text-xs">
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <dt className="text-text-muted">Runtime</dt>
                <dd className="font-mono-tabular font-medium text-text">
                  {status?.runtime === 'tauri' ? 'Tauri v2 Desktop' : 'Web Browser'}
                </dd>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <dt className="text-text-muted">Adapter</dt>
                <dd className="font-mono-tabular text-text-secondary">LibreOffice CLI</dd>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <dt className="text-text-muted">Availability</dt>
                <dd
                  className={`font-medium ${
                    isAvailable ? 'text-success' : 'text-warning'
                  }`}
                >
                  {isAvailable ? 'Ready' : 'Desktop Only'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-border bg-base p-3.5 text-xs leading-relaxed text-text-secondary">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Available Offline Now
            </p>
            <p className="mt-1.5">
              Konversi <strong>PDF → PNG / JPG / TXT</strong> dan <strong>Image → PDF</strong>{' '}
              berjalan 100% lokal di browser tanpa instalasi tambahan.
            </p>
          </div>
        </div>

        <div className="shrink-0 space-y-2 border-t border-border p-4">
          <Button
            variant="primary"
            size="lg"
            onClick={onSwitchToPdfToImage}
            className="w-full"
          >
            <FileOutput className="h-4 w-4" aria-hidden="true" />
            <span>PDF → PNG / JPG / TXT</span>
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={onSwitchToImageToPdf}
            className="w-full text-xs"
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Image → PDF</span>
          </Button>
        </div>
      </aside>
      </div>
    </div>
  );
}
