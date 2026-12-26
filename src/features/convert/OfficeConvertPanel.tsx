import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileOutput,
  FileSpreadsheet,
  FolderOpen,
  ImagePlus,
  Loader2,
  Monitor,
  RefreshCw,
  SlidersHorizontal,
  WifiOff,
} from 'lucide-react';
import { Button, ToolAppHeader, useToast } from '../../components';
import {
  DESKTOP_TOOL_METADATA,
  getDesktopBridge,
  getDesktopToolStatus,
  type DesktopToolStatus,
  type OfficeConvertResult,
  type OfficeDocumentFormat,
  type OfficeEngineDownloadProgress,
  type PdfToOfficeTargetFormat,
} from '../../services/desktopBridge';
import { fileService, type OpenedFile } from '../../services/file';
import { inspectPdfBytes } from '../../services/pdf';
import { isDesktopRuntime } from '../../utils/platform.ts';
import { formatFileSize, type OpenedPdfDocument } from '../home';
import { OfficeEngineInstallModal } from './OfficeEngineInstallModal.tsx';

interface OfficeConvertPanelProps {
  topSlot?: ReactNode;
  onOpenConvertedDocument?: (doc: OpenedPdfDocument) => void;
  onSwitchToImageToPdf: () => void;
  onSwitchToPdfToImage: () => void;
}

type OfficeDirection = 'office-to-pdf' | 'pdf-to-office';

const SUPPORTED_OFFICE_PAIRS = [
  {
    category: 'Dokumen Word',
    formats: 'DOCX, ODT ↔ PDF',
    note: 'Menjaga struktur judul, paragraf, dan gambar tertanam',
  },
  {
    category: 'Spreadsheet',
    formats: 'XLSX, ODS → PDF',
    note: 'Mengekspor tabel multi-sheet dengan rapi secara offline',
  },
  {
    category: 'Presentasi',
    formats: 'PPTX, ODP ↔ PDF',
    note: 'Mengonversi slide dengan rasio aspek tetap terjaga',
  },
];

const OFFICE_EXTENSIONS: OfficeDocumentFormat[] = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'];

function detectOfficeFormat(fileName: string): OfficeDocumentFormat | null {
  const lower = fileName.toLowerCase();
  for (const ext of OFFICE_EXTENSIONS) {
    if (lower.endsWith(`.${ext}`)) return ext;
  }
  return null;
}

export function OfficeConvertPanel({
  topSlot,
  onOpenConvertedDocument,
  onSwitchToImageToPdf,
  onSwitchToPdfToImage,
}: OfficeConvertPanelProps) {
  const { showToast } = useToast();
  const isDesktop = isDesktopRuntime();

  const [status, setStatus] = useState<DesktopToolStatus | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState(true);

  const [officeDirection, setOfficeDirection] = useState<OfficeDirection>('office-to-pdf');
  const [pdfTargetFormat, setPdfTargetFormat] = useState<PdfToOfficeTargetFormat>('docx');
  const [selectedFile, setSelectedFile] = useState<OpenedFile | null>(null);
  const [isConverting, setIsConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [convertResult, setConvertResult] = useState<OfficeConvertResult | null>(null);

  // One-time offline engine installer modal state
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [isDownloadingEngine, setIsDownloadingEngine] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<OfficeEngineDownloadProgress | null>(
    null,
  );
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const hasAutoPromptedRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    setIsCheckingStatus(true);
    try {
      const result = await getDesktopToolStatus('libreoffice');
      setStatus(result);
    } finally {
      setIsCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getDesktopToolStatus('libreoffice')
      .then((result) => {
        if (cancelled) return;
        setStatus(result);
        // Auto-offer one-time offline engine download modal when on Desktop and no engine is found
        if (
          result.runtime === 'tauri' &&
          !result.available &&
          result.downloadable &&
          !hasAutoPromptedRef.current
        ) {
          hasAutoPromptedRef.current = true;
          setIsInstallModalOpen(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsCheckingStatus(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const meta = DESKTOP_TOOL_METADATA.libreoffice;
  const isAvailable = status?.available ?? false;
  const effectiveRuntime = status?.runtime ?? (isDesktop ? 'tauri' : 'web');
  const isMsOffice = status?.engineKind === 'ms-office';
  const canDownloadOfflineEngine = effectiveRuntime === 'tauri' && (status?.downloadable ?? false);
  const downloadSizeMb = status?.downloadSizeMb ?? 347;
  const extractedSizeMb = status?.extractedSizeMb ?? 700;

  const activeEngineLabel =
    status?.engineLabel ??
    status?.version ??
    (isAvailable ? 'Mesin Office Lokal' : effectiveRuntime === 'tauri' ? 'Belum Terpasang' : 'Khusus Desktop');

  const handleStartDownloadEngine = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (!bridge.downloadOfficeEngine || isDownloadingEngine) return;

    setIsDownloadingEngine(true);
    setDownloadError(null);
    setDownloadProgress({
      stage: 'downloading',
      downloadedBytes: 0,
      totalBytes: downloadSizeMb * 1024 * 1024,
      percent: 0,
      message: 'Menghubungkan ke server paket mesin offline...',
    });

    try {
      const updatedStatus = await bridge.downloadOfficeEngine((prog) => {
        setDownloadProgress(prog);
      });
      setStatus(updatedStatus);
      setIsInstallModalOpen(false);
      showToast({
        variant: 'success',
        title: 'Mesin Office Offline siap digunakan',
        description: 'Instalasi satu kali selesai. Fitur kini berjalan 100% offline.',
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Gagal mengunduh mesin offline. Periksa koneksi internet Anda dan coba lagi.';
      setDownloadError(message);
    } finally {
      setIsDownloadingEngine(false);
    }
  }, [downloadSizeMb, isDownloadingEngine, showToast]);

  const handleCancelDownloadEngine = useCallback(() => {
    const bridge = getDesktopBridge();
    if (bridge.cancelOfficeEngineDownload) {
      void bridge.cancelOfficeEngineDownload();
    }
  }, []);

  const handlePickFile = useCallback(async () => {
    setConvertError(null);
    setConvertResult(null);
    try {
      const filters =
        officeDirection === 'office-to-pdf'
          ? [{ name: 'Dokumen Office', extensions: OFFICE_EXTENSIONS }]
          : [{ name: 'Dokumen PDF', extensions: ['pdf'] }];

      const files = await fileService.openFiles({ multiple: false, filters });
      const file = files[0];
      if (!file) return;
      setSelectedFile(file);
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal membuka pemilih file',
      });
    }
  }, [officeDirection, showToast]);

  const handleConvert = useCallback(async () => {
    if (!selectedFile || !isAvailable || isConverting) return;
    setIsConverting(true);
    setConvertError(null);
    setConvertResult(null);

    try {
      const bridge = getDesktopBridge();
      let result: OfficeConvertResult;

      if (officeDirection === 'office-to-pdf') {
        const format = detectOfficeFormat(selectedFile.name);
        if (!format) {
          throw new Error(
            'Format file tidak didukung. Pilih file DOCX, XLSX, PPTX, ODT, ODS, atau ODP.',
          );
        }
        result = await bridge.convertOfficeToPdf({
          fileName: selectedFile.name,
          sourceFormat: format,
          data: selectedFile.data,
        });
      } else {
        result = await bridge.convertPdfToOffice({
          fileName: selectedFile.name,
          targetFormat: pdfTargetFormat,
          data: selectedFile.data,
        });
      }

      setConvertResult(result);
      showToast({
        variant: 'success',
        title: 'Konversi offline selesai',
        description: result.suggestedFileName,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Konversi Office gagal. Gunakan konversi PDF ↔ Gambar/Teks sebagai alternatif.';
      setConvertError(message);
      showToast({
        variant: 'error',
        title: 'Konversi gagal',
        description: message,
      });
    } finally {
      setIsConverting(false);
    }
  }, [isAvailable, isConverting, officeDirection, pdfTargetFormat, selectedFile, showToast]);

  const handleSaveResult = useCallback(async () => {
    if (!convertResult) return;
    try {
      await fileService.saveFile(convertResult.data, {
        defaultName: convertResult.suggestedFileName,
        mimeType: convertResult.mimeType,
      });
      showToast({
        variant: 'success',
        title: 'File berhasil disimpan',
        description: convertResult.suggestedFileName,
      });
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal menyimpan hasil konversi',
      });
    }
  }, [convertResult, showToast]);

  const handleOpenResultPdf = useCallback(async () => {
    if (!convertResult || !onOpenConvertedDocument || convertResult.mimeType !== 'application/pdf') {
      return;
    }
    try {
      const info = await inspectPdfBytes(convertResult.data);
      onOpenConvertedDocument({
        name: convertResult.suggestedFileName,
        size: convertResult.data.byteLength,
        numPages: info.numPages,
        title: info.title,
        data: convertResult.data,
      });
    } catch {
      showToast({
        variant: 'error',
        title: 'Gagal membuka PDF hasil konversi',
      });
    }
  }, [convertResult, onOpenConvertedDocument, showToast]);

  const msOfficeNeedsOfflineEngineForTarget =
    isMsOffice && officeDirection === 'pdf-to-office' && pdfTargetFormat !== 'docx';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text">
      <ToolAppHeader />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Left/Main Stage (~70%) */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-6 sm:px-7">
          <div>
            <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
              Konversi Office ↔ PDF
            </h1>
            <p className="mt-0.5 text-[12px] text-text-secondary">
              Konversi lokal dokumen Word, Excel, dan PowerPoint ↔ PDF via Microsoft Office atau
              Mesin Offline
            </p>
          </div>

          {topSlot}

          {/* Native Office Workspace or One-Time Engine Download Prompt */}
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
                    PDF ↔ Office (Mesin Offline Lokal)
                  </h2>
                  <p className="mt-0.5 text-xs text-text-secondary">{meta.purpose}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {isCheckingStatus && status === null ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-elevated px-2.5 py-0.5 text-[11px] font-medium text-text-secondary">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    <span>Memeriksa Mesin...</span>
                  </span>
                ) : isAvailable ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-success-bg)] px-2.5 py-0.5 text-[11px] font-medium text-success">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    <span>Siap · {activeEngineLabel}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-warning-bg)] px-2.5 py-0.5 text-[11px] font-medium text-warning">
                    <Monitor className="h-3 w-3" aria-hidden="true" />
                    <span>
                      {effectiveRuntime === 'tauri'
                        ? 'Mesin Belum Terpasang'
                        : 'Membutuhkan Aplikasi Desktop'}
                    </span>
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => void refreshStatus()}
                  disabled={isCheckingStatus}
                  aria-label="Periksa ulang ketersediaan mesin Office"
                  title="Periksa ulang ketersediaan mesin Office"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-control bg-surface-elevated text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text disabled:opacity-45"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>

            {isCheckingStatus && status === null ? (
              <div className="mt-4 flex items-center gap-2.5 rounded-lg border border-border bg-base p-4 text-xs text-text-secondary">
                <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                <span>
                  Memeriksa Microsoft Office dan Mesin Office Offline di perangkat ini...
                </span>
              </div>
            ) : isAvailable ? (
              <div className="mt-4 space-y-4">
                {/* Direction Tabs */}
                <div className="inline-flex rounded-md border border-border bg-base p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOfficeDirection('office-to-pdf');
                      setSelectedFile(null);
                      setConvertResult(null);
                      setConvertError(null);
                    }}
                    className={`rounded-[4px] px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                      officeDirection === 'office-to-pdf'
                        ? 'bg-accent text-accent-ink'
                        : 'text-text-secondary hover:text-text'
                    }`}
                  >
                    Office → PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOfficeDirection('pdf-to-office');
                      setSelectedFile(null);
                      setConvertResult(null);
                      setConvertError(null);
                    }}
                    className={`rounded-[4px] px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                      officeDirection === 'pdf-to-office'
                        ? 'bg-accent text-accent-ink'
                        : 'text-text-secondary hover:text-text'
                    }`}
                  >
                    PDF → Office
                  </button>
                </div>

                {/* Target Format Selector for PDF -> Office */}
                {officeDirection === 'pdf-to-office' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-text-secondary">Format tujuan:</span>
                      {(['docx', 'pptx', 'odt'] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setPdfTargetFormat(fmt)}
                          className={`rounded-md border px-2.5 py-1 font-mono-tabular text-xs uppercase transition-colors duration-150 ${
                            pdfTargetFormat === fmt
                              ? 'border-accent bg-[var(--accent-soft)] text-accent'
                              : 'border-border-control bg-base text-text-secondary hover:text-text'
                          }`}
                        >
                          .{fmt}
                        </button>
                      ))}
                    </div>

                    {msOfficeNeedsOfflineEngineForTarget && canDownloadOfflineEngine && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-base p-3 text-xs text-text-secondary">
                        <span>
                          Microsoft Office mendukung <strong>PDF → DOCX</strong> secara langsung.
                          Untuk <strong>PDF → .{pdfTargetFormat.toUpperCase()}</strong>, unduh
                          Mesin Office Offline (~{downloadSizeMb} MB, satu kali).
                        </span>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setDownloadError(null);
                            setIsInstallModalOpen(true);
                          }}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Unduh Mesin (~{downloadSizeMb} MB)</span>
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {/* File Picker & Action Row */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border-strong bg-base p-4">
                  <div className="min-w-0 flex-1">
                    {selectedFile ? (
                      <>
                        <p className="truncate text-[13px] font-medium text-text">
                          {selectedFile.name}
                        </p>
                        <p className="mt-0.5 font-mono-tabular text-xs text-text-secondary">
                          {formatFileSize(selectedFile.size)}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-text-secondary">
                        {officeDirection === 'office-to-pdf'
                          ? 'Pilih file DOCX, XLSX, PPTX, ODT, ODS, atau ODP untuk dikonversi ke PDF.'
                          : `Pilih file PDF untuk dikonversi ke .${pdfTargetFormat.toUpperCase()}.`}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="md"
                      disabled={isConverting}
                      onClick={() => void handlePickFile()}
                    >
                      <FolderOpen className="h-4 w-4" aria-hidden="true" />
                      <span>{selectedFile ? 'Ganti File' : 'Pilih File'}</span>
                    </Button>
                    <Button
                      variant="primary"
                      size="md"
                      disabled={!selectedFile || isConverting}
                      onClick={() => void handleConvert()}
                    >
                      {isConverting ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>Mengonversi...</span>
                        </>
                      ) : (
                        <span>
                          {officeDirection === 'office-to-pdf'
                            ? 'Konversi ke PDF'
                            : 'Konversi PDF'}
                        </span>
                      )}
                    </Button>
                  </div>
                </div>

                {convertError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-error/40 bg-[var(--status-error-bg)] p-3 text-xs text-error"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{convertError}</span>
                  </div>
                )}

                {convertResult && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/40 bg-[var(--status-success-bg)] p-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-text">
                        {convertResult.suggestedFileName}
                      </p>
                      <p className="font-mono-tabular text-xs text-text-secondary">
                        {formatFileSize(convertResult.data.byteLength)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {convertResult.mimeType === 'application/pdf' && onOpenConvertedDocument && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleOpenResultPdf()}
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Buka PDF</span>
                        </Button>
                      )}
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void handleSaveResult()}
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Simpan</span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div
                role="status"
                className="mt-4 space-y-3 rounded-lg border border-border bg-base p-4 text-xs leading-relaxed text-text-secondary"
              >
                <div>
                  <p className="font-medium text-text">
                    {effectiveRuntime === 'tauri'
                      ? 'Microsoft Office maupun LibreOffice tidak terdeteksi di perangkat ini.'
                      : 'Mode Web tidak dapat menjalankan mesin Office lokal secara langsung.'}
                  </p>
                  <p className="mt-1">{status?.reason ?? meta.webFallbackSummary}</p>
                </div>

                {canDownloadOfflineEngine && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-accent/25 bg-[var(--accent-soft)] p-3">
                    <div className="flex items-start gap-2">
                      <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                      <p className="text-xs text-text-secondary">
                        Unduh sekali saja (<strong>~{downloadSizeMb} MB</strong>), setelah
                        terpasang fitur ini akan berjalan <strong>100% offline</strong>.
                      </p>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setDownloadError(null);
                        setIsInstallModalOpen(true);
                      }}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Unduh Mesin Offline (~{downloadSizeMb} MB)</span>
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Supported Format Pairs Table */}
            <div className="mt-5 overflow-hidden rounded-lg border border-border bg-base">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                    <th className="px-4 py-2.5">Jenis Dokumen</th>
                    <th className="px-4 py-2.5">Konversi Didukung</th>
                    <th className="px-4 py-2.5">Keterangan</th>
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
            <h2 className="text-[14px] font-semibold text-text">Status Mesin Office</h2>
          </div>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                Diagnostik Mesin
              </p>
              <dl className="divide-y divide-border rounded-lg border border-border bg-base text-xs">
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <dt className="text-text-muted">Lingkungan</dt>
                  <dd className="font-mono-tabular font-medium text-text">
                    {effectiveRuntime === 'tauri' ? 'Aplikasi Desktop' : 'Peramban Web'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  <dt className="shrink-0 text-text-muted">Mesin Aktif</dt>
                  <dd className="truncate font-mono-tabular text-text-secondary">
                    {isCheckingStatus && status === null ? 'Memeriksa...' : activeEngineLabel}
                  </dd>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <dt className="text-text-muted">Ketersediaan</dt>
                  <dd
                    className={`font-medium ${isAvailable ? 'text-success' : 'text-warning'}`}
                  >
                    {isCheckingStatus && status === null
                      ? 'Memeriksa...'
                      : isAvailable
                        ? 'Siap Offline'
                        : effectiveRuntime === 'tauri'
                          ? 'Belum Terpasang'
                          : 'Khusus Desktop'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-lg border border-border bg-base p-3.5 text-xs leading-relaxed text-text-secondary">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                Tersedia Offline Saat Ini
              </p>
              <p className="mt-1.5">
                Konversi <strong>PDF → PNG / JPG / TXT</strong> dan <strong>Gambar → PDF</strong>{' '}
                berjalan 100% lokal tanpa mesin Office tambahan.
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
              <span>Gambar → PDF</span>
            </Button>
          </div>
        </aside>
      </div>

      {/* One-time Offline Engine Download Modal */}
      <OfficeEngineInstallModal
        isOpen={isInstallModalOpen}
        downloadSizeMb={downloadSizeMb}
        extractedSizeMb={extractedSizeMb}
        isDownloading={isDownloadingEngine}
        progress={downloadProgress}
        errorMessage={downloadError}
        onStartDownload={() => void handleStartDownloadEngine()}
        onCancelDownload={handleCancelDownloadEngine}
        onClose={() => {
          if (!isDownloadingEngine) {
            setIsInstallModalOpen(false);
          }
        }}
      />
    </div>
  );
}
