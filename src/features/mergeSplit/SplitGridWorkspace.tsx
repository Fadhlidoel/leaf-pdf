import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';
import {
  Check,
  Eye,
  FileText,
  FolderOpen,
  Loader2,
  Scissors,
  SlidersHorizontal,
  ZoomIn,
} from 'lucide-react';
import {
  Button,
  RadioOptionCard,
  ToolInputDropzone,
  UnlockPdfModal,
  useToast,
  type TabProgress,
} from '../../components';
import {
  fileService,
  resolveBrowserFileLocation,
  type OpenedFile,
} from '../../services/file';
import {
  createStoreZip,
  formatPageNumbersAsRange,
  isPdfPasswordError,
  normalizePdfFileName,
  openPdfDocument,
  parseSplitRangeGroups,
  splitPdfByGroups,
  validatePdfFile,
  type PDFDocumentProxy,
  type PdfDocumentSession,
} from '../../services/pdf';
import { getSaveTerminology } from '../../utils/platform.ts';
import type { OpenedPdfDocument } from '../home';
import { PageThumbCanvas } from './PageThumbCanvas.tsx';
import { PageZoomModal } from './PageZoomModal.tsx';

type SplitMethod = 'custom' | 'range' | 'every-n' | 'extract';

interface LoadedSplitDoc {
  name: string;
  baseName: string;
  size: number;
  data: Uint8Array;
  numPages: number;
  session: PdfDocumentSession;
  pdfDoc: PDFDocumentProxy;
}

interface ComputedSplitPart {
  index: number;
  label: string;
  fileName: string;
  pages: number[];
  rangeText: string;
}

interface SplitGridWorkspaceProps {
  modeSwitcher: ReactNode;
  onOpenExtractedDocument: (doc: OpenedPdfDocument) => void;
  onDocumentSaved?: (doc: OpenedPdfDocument) => void;
  onProgressChange?: (progress: TabProgress) => void;
}

function stripPdfExt(name: string): string {
  return name.replace(/\.pdf$/i, '').trim() || 'document';
}

export function SplitGridWorkspace({
  modeSwitcher,
  onOpenExtractedDocument,
  onDocumentSaved,
  onProgressChange,
}: SplitGridWorkspaceProps) {
  const { showToast } = useToast();
  const { save, saveAll } = getSaveTerminology();

  const [source, setSource] = useState<LoadedSplitDoc | null>(null);
  const [method, setMethod] = useState<SplitMethod>('custom');

  /** Set of 1-based page numbers AFTER which a cut occurs */
  const [cutAfterPages, setCutAfterPages] = useState<Set<number>>(() => new Set());
  const [rangeInput, setRangeInput] = useState('');
  const [everyN, setEveryN] = useState<number>(2);
  const [selectedExtractPages, setSelectedExtractPages] = useState<Set<number>>(() => new Set());

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [exportingPartIdx, setExportingPartIdx] = useState<number | null>(null);
  const [isExportingAll, setIsExportingAll] = useState(false);
  const [pendingUnlockFile, setPendingUnlockFile] = useState<OpenedFile | null>(null);

  const [isDragActive, setIsDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [zoomPageNumber, setZoomPageNumber] = useState<number | null>(null);

  const sessionRef = useRef<PdfDocumentSession | null>(null);

  useEffect(() => {
    return () => {
      if (sessionRef.current) {
        void sessionRef.current.destroy();
        sessionRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const busy = isExportingAll || exportingPartIdx !== null;
    onProgressChange?.({
      isProcessing: busy,
      label: busy ? 'Splitting...' : undefined,
    });
  }, [exportingPartIdx, isExportingAll, onProgressChange]);

  const loadOpenedPdf = useCallback(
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

      setIsLoadingFile(true);
      try {
        const nextSession = await openPdfDocument(file.data);
        if (sessionRef.current) {
          void sessionRef.current.destroy();
        }
        sessionRef.current = nextSession;

        const numPages = nextSession.doc.numPages;
        const baseName = stripPdfExt(file.name);

        setSource({
          name: file.name,
          baseName,
          size: file.size,
          data: file.data,
          numPages,
          session: nextSession,
          pdfDoc: nextSession.doc,
        });

        setCutAfterPages(new Set());
        setRangeInput(
          numPages > 1
            ? `1-${Math.ceil(numPages / 2)}, ${Math.ceil(numPages / 2) + 1}-${numPages}`
            : '1',
        );
        setEveryN(Math.min(2, Math.max(1, numPages)));
        setSelectedExtractPages(new Set([1]));
      } catch (error) {
        if (isPdfPasswordError(error)) {
          setPendingUnlockFile(file);
        } else {
          showToast({
            variant: 'error',
            title: `Gagal memuat ${file.name}`,
            description: 'File mungkin rusak atau bukan PDF yang valid.',
          });
        }
      } finally {
        setIsLoadingFile(false);
      }
    },
    [showToast],
  );

  const handlePickPdf = useCallback(async () => {
    if (isLoadingFile || isExportingAll) return;
    try {
      const files = await fileService.openFiles({
        multiple: false,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      if (files[0]) {
        await loadOpenedPdf(files[0]);
      }
    } catch {
      showToast({ variant: 'error', title: 'Gagal membuka pemilih file' });
    }
  }, [isExportingAll, isLoadingFile, loadOpenedPdf, showToast]);

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (event.dataTransfer?.types.includes('Files')) {
      setIsDragActive(true);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    if (!isDragActive) setIsDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragActive(false);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragActive(false);

    if (isLoadingFile || isExportingAll) return;
    const raw = event.dataTransfer?.files?.[0];
    if (!raw) return;

    const item = event.dataTransfer?.items?.[0];
    const entryPath =
      item && typeof item.webkitGetAsEntry === 'function'
        ? item.webkitGetAsEntry()?.fullPath
        : undefined;
    const loc = resolveBrowserFileLocation(raw, entryPath);

    try {
      await loadOpenedPdf({
        name: raw.name,
        size: raw.size,
        type: raw.type || 'application/octet-stream',
        data: new Uint8Array(await raw.arrayBuffer()),
        path: loc.path,
        location: loc.location,
      });
    } catch {
      showToast({ variant: 'error', title: `Gagal membaca ${raw.name}` });
    }
  };

  const toggleExtractPage = useCallback((pageNum: number) => {
    setSelectedExtractPages((prev) => {
      const next = new Set(prev);
      if (next.has(pageNum)) next.delete(pageNum);
      else next.add(pageNum);
      return next;
    });
  }, []);

  // Compute output parts & active visual cut boundaries
  const { parts, activeCutSet, rangeError } = useMemo(() => {
    if (!source) {
      return {
        parts: [] as ComputedSplitPart[],
        activeCutSet: new Set<number>(),
        rangeError: null as string | null,
      };
    }

    const total = source.numPages;

    if (method === 'custom') {
      const sortedCuts = Array.from(cutAfterPages)
        .filter((p) => p >= 1 && p < total)
        .sort((a, b) => a - b);

      const groups: number[][] = [];
      let start = 1;
      for (const cut of sortedCuts) {
        const group: number[] = [];
        for (let p = start; p <= cut; p += 1) group.push(p);
        if (group.length > 0) groups.push(group);
        start = cut + 1;
      }
      const tail: number[] = [];
      for (let p = start; p <= total; p += 1) tail.push(p);
      if (tail.length > 0) groups.push(tail);

      const computed: ComputedSplitPart[] = groups.map((pages, idx) => ({
        index: idx,
        label: `Part ${idx + 1}`,
        fileName: normalizePdfFileName(`${source.baseName}_Part_${idx + 1}.pdf`),
        pages,
        rangeText: formatPageNumbersAsRange(pages),
      }));

      return { parts: computed, activeCutSet: new Set(sortedCuts), rangeError: null };
    }

    if (method === 'every-n') {
      const step = Math.max(1, Math.min(total, Math.floor(everyN) || 1));
      const groups: number[][] = [];
      const cuts = new Set<number>();

      for (let start = 1; start <= total; start += step) {
        const end = Math.min(total, start + step - 1);
        const group: number[] = [];
        for (let p = start; p <= end; p += 1) group.push(p);
        groups.push(group);
        if (end < total) cuts.add(end);
      }

      const computed: ComputedSplitPart[] = groups.map((pages, idx) => ({
        index: idx,
        label: `Part ${idx + 1}`,
        fileName: normalizePdfFileName(`${source.baseName}_Part_${idx + 1}.pdf`),
        pages,
        rangeText: formatPageNumbersAsRange(pages),
      }));

      return { parts: computed, activeCutSet: cuts, rangeError: null };
    }

    if (method === 'range') {
      const parsed = parseSplitRangeGroups(rangeInput, total);
      if (!parsed.ok) {
        return {
          parts: [] as ComputedSplitPart[],
          activeCutSet: new Set<number>(),
          rangeError: parsed.message,
        };
      }

      const cuts = new Set<number>();
      for (let i = 0; i < parsed.groups.length - 1; i += 1) {
        const lastPage = parsed.groups[i][parsed.groups[i].length - 1];
        if (lastPage < total) cuts.add(lastPage);
      }

      const computed: ComputedSplitPart[] = parsed.groups.map((pages, idx) => ({
        index: idx,
        label: `Part ${idx + 1}`,
        fileName: normalizePdfFileName(`${source.baseName}_Part_${idx + 1}.pdf`),
        pages,
        rangeText: formatPageNumbersAsRange(pages),
      }));

      return { parts: computed, activeCutSet: cuts, rangeError: null };
    }

    // method === 'extract'
    const sortedSelected = Array.from(selectedExtractPages)
      .filter((p) => p >= 1 && p <= total)
      .sort((a, b) => a - b);

    if (sortedSelected.length === 0) {
      return {
        parts: [] as ComputedSplitPart[],
        activeCutSet: new Set<number>(),
        rangeError: null,
      };
    }

    return {
      parts: [
        {
          index: 0,
          label: 'Extracted',
          fileName: normalizePdfFileName(`${source.baseName}_extracted.pdf`),
          pages: sortedSelected,
          rangeText: formatPageNumbersAsRange(sortedSelected),
        },
      ],
      activeCutSet: new Set<number>(),
      rangeError: null,
    };
  }, [cutAfterPages, everyN, method, rangeInput, selectedExtractPages, source]);

  // Clicking any gap toggles the cut point (seamlessly switches to custom mode preserving current cuts)
  const handleToggleCutAfterPage = useCallback(
    (pageNum: number) => {
      const baseSet = method === 'custom' ? cutAfterPages : activeCutSet;
      const next = new Set(baseSet);
      if (next.has(pageNum)) next.delete(pageNum);
      else next.add(pageNum);
      setMethod('custom');
      setCutAfterPages(next);
    },
    [activeCutSet, cutAfterPages, method],
  );

  const pagePartBadgeMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const part of parts) {
      for (const pageNum of part.pages) {
        if (!map.has(pageNum)) {
          map.set(pageNum, part.label);
        }
      }
    }
    return map;
  }, [parts]);

  const handleSaveSinglePart = useCallback(
    async (part: ComputedSplitPart, openInViewer = false) => {
      if (!source || exportingPartIdx !== null || isExportingAll) return;
      setExportingPartIdx(part.index);
      try {
        const [result] = await splitPdfByGroups(
          { name: source.name, data: source.data },
          [{ fileName: part.fileName, pages: part.pages }],
        );
        if (!result) return;

        if (openInViewer) {
          onOpenExtractedDocument({
            name: result.fileName,
            size: result.data.byteLength,
            numPages: result.pages.length,
            data: result.data,
          });
          return;
        }

        await fileService.saveFile(result.data, {
          defaultName: result.fileName,
          mimeType: 'application/pdf',
        });
        onDocumentSaved?.({
          name: result.fileName,
          size: result.data.byteLength,
          numPages: result.pages.length,
          data: result.data,
        });
        showToast({
          variant: 'success',
          title: `Disimpan: ${result.fileName}`,
        });
      } catch (error) {
        showToast({
          variant: 'error',
          title: `Gagal mengekspor ${part.fileName}`,
          description: error instanceof Error ? error.message : 'Terjadi kesalahan.',
        });
      } finally {
        setExportingPartIdx(null);
      }
    },
    [
      exportingPartIdx,
      isExportingAll,
      onDocumentSaved,
      onOpenExtractedDocument,
      showToast,
      source,
    ],
  );

  const handleSaveAllParts = useCallback(async () => {
    if (!source || parts.length === 0 || isExportingAll || exportingPartIdx !== null) return;

    if (parts.length === 1) {
      await handleSaveSinglePart(parts[0], false);
      return;
    }

    setIsExportingAll(true);
    try {
      const results = await splitPdfByGroups(
        { name: source.name, data: source.data },
        parts.map((p) => ({ fileName: p.fileName, pages: p.pages })),
      );
      const zipBytes = createStoreZip(
        results.map((r) => ({ name: r.fileName, data: r.data })),
      );
      const zipName = `${source.baseName}-split-${results.length}-parts.zip`;
      await fileService.saveFile(zipBytes, {
        defaultName: zipName,
        mimeType: 'application/zip',
      });
      showToast({
        variant: 'success',
        title: `${results.length} bagian PDF berhasil dikemas (.zip)`,
      });
    } catch (error) {
      showToast({
        variant: 'error',
        title: 'Gagal menyimpan semua bagian PDF',
        description: error instanceof Error ? error.message : 'Terjadi kesalahan.',
      });
    } finally {
      setIsExportingAll(false);
    }
  }, [exportingPartIdx, handleSaveSinglePart, isExportingAll, parts, showToast, source]);

  const totalOutputPages = useMemo(
    () => parts.reduce((sum, p) => sum + p.pages.length, 0),
    [parts],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text lg:flex-row">
      {/* Left/Main Visual Grid Stage (~70%, independent vertical scroll) */}
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-6 sm:px-7"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(e) => void handleDrop(e)}
      >
        {isDragActive && source && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-accent bg-base/88"
          >
            <div className="text-center">
              <p className="text-sm font-semibold text-text">Drop PDF to replace split source</p>
            </div>
          </div>
        )}

        {/* Header Row matching reference/05-split.jpeg */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
              Merge &amp; Split
            </h1>
            <p className="mt-0.5 text-[12px] text-text-secondary">
              {method === 'extract'
                ? 'Click page thumbnails to select pages to extract'
                : 'Click between pages to insert cut points'}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {modeSwitcher}
            {source && (
              <Button
                variant="secondary"
                size="md"
                disabled={isLoadingFile || isExportingAll}
                onClick={() => void handlePickPdf()}
              >
                {isLoadingFile ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Change PDF</span>
              </Button>
            )}
          </div>
        </div>

        {/* Empty State or Visual Split Grid */}
        {!source ? (
          <ToolInputDropzone
            title="Drop a PDF file here to split"
            description="Potong PDF secara visual dengan klik celah antar halaman, berdasarkan rentang, setiap N halaman, atau ekstrak halaman terpilih."
            browseLabel="Browse PDF File"
            isDragActive={isDragActive}
            showRecentFiles
            onBrowseFiles={() => void handlePickPdf()}
            onPickRecentFile={(file) => void loadOpenedPdf(file)}
            onRecentError={(msg) => showToast({ variant: 'error', title: msg })}
          />
        ) : (
          <div className="grid grid-cols-2 gap-x-7 gap-y-5 pr-8 pb-4 sm:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: source.numPages }, (_, idx) => {
              const pageNum = idx + 1;
              const partLabel = pagePartBadgeMap.get(pageNum);
              const hasCutAfter = activeCutSet.has(pageNum);
              const isLastPage = pageNum === source.numPages;
              const isExtractSelected =
                method === 'extract' && selectedExtractPages.has(pageNum);

              return (
                <div key={pageNum} className="relative">
                  {/* Page Card */}
                  <div
                    onClick={
                      method === 'extract' ? () => toggleExtractPage(pageNum) : undefined
                    }
                    className={`group relative flex flex-col overflow-hidden rounded-lg border bg-surface transition-colors duration-150 ${
                      method === 'extract' ? 'cursor-pointer' : ''
                    } ${
                      isExtractSelected
                        ? 'border-[1.5px] border-accent bg-[rgba(203,242,61,0.04)]'
                        : 'border-border hover:border-border-strong'
                    }`}
                  >
                    {/* Top Part Pill Badge matching reference/05-split.jpeg */}
                    <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-2">
                      {method === 'extract' ? (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            isExtractSelected
                              ? 'bg-[var(--accent-soft)] text-accent'
                              : 'border border-border bg-surface-elevated text-text-muted'
                          }`}
                        >
                          {isExtractSelected && <Check className="h-3 w-3" aria-hidden="true" />}
                          <span>{isExtractSelected ? 'Selected' : 'Skip'}</span>
                        </span>
                      ) : partLabel ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] font-medium text-text">
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full bg-accent"
                          />
                          <span>{partLabel}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-border bg-base px-2 py-0.5 text-[11px] text-text-muted">
                          Excluded
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setZoomPageNumber(pageNum);
                        }}
                        aria-label={`Zoom preview halaman ${pageNum}`}
                        title="Zoom Preview"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-text-muted opacity-0 transition-opacity duration-150 hover:bg-hover hover:text-accent group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Thumbnail */}
                    <div className="px-3">
                      <PageThumbCanvas pdfDoc={source.pdfDoc} pageNumber={pageNum} />
                    </div>

                    {/* Footer */}
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-[11px] text-text-secondary">
                      <span className="shrink-0 font-mono-tabular font-medium text-text">
                        Page {pageNum}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-right text-text-muted">
                        {source.name}
                      </span>
                    </div>
                  </div>

                  {/* Visual Scissor Cut-Line in the right gap (DESIGN.md 5E & 05-split.jpeg) */}
                  {!isLastPage && method !== 'extract' && (
                    <div className="group/cut absolute inset-y-0 -right-7 z-10 flex w-7 items-center justify-center">
                      {/* Dashed vertical line (#CBF23D) */}
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-y-1 left-1/2 -translate-x-1/2 border-l-[1.5px] border-dashed border-accent transition-opacity duration-150 ${
                          hasCutAfter
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/cut:opacity-85'
                        }`}
                      />

                      {/* 28px Circular Scissor Badge Button */}
                      <button
                        type="button"
                        onClick={() => handleToggleCutAfterPage(pageNum)}
                        aria-label={
                          hasCutAfter
                            ? `Hapus pemotongan setelah halaman ${pageNum}`
                            : `Potong di sini setelah halaman ${pageNum}`
                        }
                        title={hasCutAfter ? 'Click to remove split' : 'Click to split here'}
                        className={`relative z-10 inline-flex h-7 w-7 items-center justify-center rounded-full bg-accent text-accent-ink shadow-floating transition-all duration-150 hover:bg-accent-hover ${
                          hasCutAfter
                            ? 'scale-100 opacity-100'
                            : 'scale-90 opacity-0 group-hover/cut:scale-100 group-hover/cut:opacity-100 focus-visible:scale-100 focus-visible:opacity-100'
                        }`}
                      >
                        <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right Settings Inspector (320px, pinned footer matching reference/05-split.jpeg) */}
      <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-surface lg:w-[320px] lg:border-t-0 lg:border-l">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-4">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold text-text">Split Settings</h2>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {/* Split Method Radio Cards */}
          <div className="space-y-2.5" role="radiogroup" aria-label="Split method">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Split Method
            </p>
            <div className="space-y-2">
              <RadioOptionCard
                title="Custom Cut Points"
                description="Click between page thumbnails to create custom splits"
                selected={method === 'custom'}
                disabled={!source || isExportingAll}
                onSelect={() => setMethod('custom')}
              />
              <RadioOptionCard
                title="Split by Range"
                description="Define output parts via ranges (e.g. 1-3, 4-8)"
                selected={method === 'range'}
                disabled={!source || isExportingAll}
                onSelect={() => setMethod('range')}
              />
              <RadioOptionCard
                title="Every N Pages"
                description="Split document evenly into fixed-size parts"
                selected={method === 'every-n'}
                disabled={!source || isExportingAll}
                onSelect={() => setMethod('every-n')}
              />
              <RadioOptionCard
                title="Extract Selected"
                description="Pick individual pages to extract into 1 PDF"
                selected={method === 'extract'}
                disabled={!source || isExportingAll}
                onSelect={() => setMethod('extract')}
              />
            </div>
          </div>

          {/* Method-specific sub-controls */}
          {source && method === 'range' && (
            <div className="space-y-1.5">
              <label
                htmlFor="split-range-input"
                className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
              >
                Page Ranges
              </label>
              <input
                id="split-range-input"
                type="text"
                value={rangeInput}
                onChange={(e) => setRangeInput(e.target.value)}
                placeholder="1-3, 4-6, 7-10"
                className="h-9 w-full rounded-md border border-border bg-surface-elevated px-3 font-mono-tabular text-[12px] text-text placeholder:text-text-muted focus:border-accent"
              />
              {rangeError ? (
                <p className="text-[11px] text-error">{rangeError}</p>
              ) : (
                <p className="text-[11px] text-text-muted">
                  Setiap rentang yang dipisah koma menjadi 1 file PDF terpisah.
                </p>
              )}
            </div>
          )}

          {source && method === 'every-n' && (
            <div className="space-y-1.5">
              <label
                htmlFor="split-every-n-input"
                className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
              >
                Pages per Part
              </label>
              <input
                id="split-every-n-input"
                type="number"
                min={1}
                max={source.numPages}
                value={everyN}
                onChange={(e) => setEveryN(Math.max(1, Number.parseInt(e.target.value, 10) || 1))}
                className="h-9 w-full rounded-md border border-border bg-surface-elevated px-3 font-mono-tabular text-[12px] text-text focus:border-accent"
              />
            </div>
          )}

          {source && method === 'extract' && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-base px-3 py-2 text-xs">
              <span className="font-mono-tabular text-text-secondary">
                {selectedExtractPages.size} of {source.numPages} selected
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedExtractPages(
                      new Set(Array.from({ length: source.numPages }, (_, i) => i + 1)),
                    )
                  }
                  className="text-[11px] font-medium text-accent hover:underline"
                >
                  All
                </button>
                <span className="text-border-strong">·</span>
                <button
                  type="button"
                  onClick={() => setSelectedExtractPages(new Set())}
                  className="text-[11px] font-medium text-text-muted hover:text-text"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Output Files Preview List matching reference/05-split.jpeg */}
          {source && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                Output Files ({parts.length})
              </p>

              {parts.length === 0 ? (
                <p className="rounded-lg border border-border bg-base px-3 py-2.5 text-xs text-text-muted">
                  Belum ada grup output yang valid.
                </p>
              ) : (
                <ul className="space-y-2">
                  {parts.map((part) => {
                    const isPartBusy = exportingPartIdx === part.index;
                    return (
                      <li
                        key={`${part.index}-${part.rangeText}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-elevated px-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-start gap-2">
                          <FileText
                            className="mt-0.5 h-4 w-4 shrink-0 text-error/85"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p
                              title={part.fileName}
                              className="truncate text-[12px] font-medium text-text"
                            >
                              {part.fileName}
                            </p>
                            <p className="font-mono-tabular text-[11px] text-text-muted">
                              Pages {part.rangeText} ({part.pages.length}{' '}
                              {part.pages.length === 1 ? 'page' : 'pages'})
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={isExportingAll || exportingPartIdx !== null}
                            onClick={() => void handleSaveSinglePart(part, false)}
                          >
                            {isPartBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : (
                              save
                            )}
                          </Button>
                          <button
                            type="button"
                            disabled={isExportingAll || exportingPartIdx !== null}
                            onClick={() => void handleSaveSinglePart(part, true)}
                            aria-label={`Buka ${part.fileName} di Viewer`}
                            title="Open in Viewer"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface text-text-secondary transition-colors hover:border-border-strong hover:text-accent disabled:opacity-40"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Summary Card */}
          <div className="rounded-lg border border-border bg-base p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Summary
            </p>
            <p className="mt-1.5 font-mono-tabular text-[12px] text-text-secondary">
              Total:{' '}
              <span className="font-medium text-text">
                {parts.length} {parts.length === 1 ? 'part' : 'parts'}
              </span>{' '}
              · <span className="font-medium text-text">{totalOutputPages} pages</span> processed
            </p>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 border-t border-border p-4">
          <Button
            variant="primary"
            size="lg"
            disabled={!source || parts.length === 0 || isExportingAll || exportingPartIdx !== null}
            onClick={() => void handleSaveAllParts()}
            className="w-full"
          >
            {isExportingAll ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Splitting PDF...</span>
              </>
            ) : (
              <span>
                {parts.length <= 1
                  ? `${save} Part (${parts.length})`
                  : `${saveAll} (${parts.length})`}
              </span>
            )}
          </Button>
        </div>
      </aside>

      {/* Zoom Preview Modal */}
      <PageZoomModal
        isOpen={Boolean(source && zoomPageNumber !== null)}
        pdfDoc={source?.pdfDoc ?? null}
        pageNumber={zoomPageNumber ?? 1}
        title={source?.name ?? ''}
        subtitle={zoomPageNumber ? `Page ${zoomPageNumber} of ${source?.numPages ?? 0}` : undefined}
        onClose={() => setZoomPageNumber(null)}
      />

      {/* Unlock modal if user drops a password-protected PDF */}
      {pendingUnlockFile && (
        <UnlockPdfModal
          isOpen={Boolean(pendingUnlockFile)}
          fileName={pendingUnlockFile.name}
          fileData={pendingUnlockFile.data}
          onClose={() => setPendingUnlockFile(null)}
          onUnlocked={(unlocked) => {
            const orig = pendingUnlockFile;
            setPendingUnlockFile(null);
            void loadOpenedPdf({
              name: unlocked.name,
              size: unlocked.size,
              type: 'application/pdf',
              data: unlocked.data,
              path: orig.path,
              location: orig.location,
            });
          }}
        />
      )}
    </div>
  );
}
