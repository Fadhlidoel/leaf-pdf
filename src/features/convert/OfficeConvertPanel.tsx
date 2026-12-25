import { useEffect, useState } from 'react';
import { FileOutput, FileSpreadsheet, ImagePlus, Info, Monitor } from 'lucide-react';
import { Button } from '../../components';
import {
  DESKTOP_TOOL_METADATA,
  getDesktopToolStatus,
  type DesktopToolStatus,
} from '../../services/desktopBridge';

interface OfficeConvertPanelProps {
  onSwitchToImageToPdf: () => void;
  onSwitchToPdfToImage: () => void;
}

const SUPPORTED_OFFICE_PAIRS = [
  { label: 'Word ↔ PDF', formats: 'DOCX, ODT → PDF dan PDF → DOCX / ODT' },
  { label: 'Spreadsheet → PDF', formats: 'XLSX, ODS → PDF dengan layout tabel terjaga' },
  { label: 'Presentasi ↔ PDF', formats: 'PPTX, ODP → PDF dan PDF → PPTX' },
];

export function OfficeConvertPanel({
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
    <section
      aria-labelledby="office-convert-heading"
      className="mx-auto flex w-full max-w-2xl flex-col gap-5"
    >
      <div className="rounded-lg border border-border bg-surface p-6">
        <div className="flex items-start gap-3">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-base text-text-secondary"
          >
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="office-convert-heading" className="text-base font-semibold text-text">
                Konversi PDF ↔ Office (LibreOffice)
              </h2>
              <span className="rounded-md border border-border bg-base px-2 py-0.5 text-xs text-text-secondary">
                {isAvailable ? `Aktif · ${status?.version ?? 'Desktop'}` : 'Mode Desktop (Tauri v2)'}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-text-secondary">{meta.purpose}</p>
          </div>
        </div>

        {/* Informative Web Fallback Notice */}
        {!isAvailable && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-border bg-base p-4 text-xs text-text-secondary"
          >
            <Monitor className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
            <div className="space-y-1.5">
              <p className="font-medium text-text">
                Belum tersedia di mode web (membutuhkan Leaf PDF Desktop)
              </p>
              <p className="leading-relaxed">
                {status?.reason ?? meta.webFallbackSummary}
              </p>
              <p className="leading-relaxed text-text-secondary">{meta.desktopInstallHint}</p>
            </div>
          </div>
        )}

        {/* Supported conversion pairs ready for Fase 6 bridge */}
        <div className="mt-5 space-y-2">
          <p className="text-xs font-medium text-text-secondary">
            Konversi yang disiapkan melalui kontrak Desktop Bridge
          </p>
          <ul className="space-y-2">
            {SUPPORTED_OFFICE_PAIRS.map((pair) => (
              <li
                key={pair.label}
                className="flex flex-col gap-0.5 rounded-md border border-border bg-base px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="text-xs font-medium text-text">{pair.label}</span>
                <span className="font-mono-tabular text-xs text-text-secondary">
                  {pair.formats}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* Honest alternative actions available right now offline in web mode */}
        <div className="mt-5 flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-1.5 text-xs text-text-secondary">
            <Info className="h-3.5 w-3.5 shrink-0 text-info" aria-hidden="true" />
            <span>Konversi Gambar ↔ PDF sudah tersedia penuh secara offline.</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={onSwitchToImageToPdf}
              className="min-h-[36px] text-xs"
            >
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Gambar ke PDF</span>
            </Button>
            <Button
              variant="secondary"
              onClick={onSwitchToPdfToImage}
              className="min-h-[36px] text-xs"
            >
              <FileOutput className="h-3.5 w-3.5" aria-hidden="true" />
              <span>PDF ke Gambar</span>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
