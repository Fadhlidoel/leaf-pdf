import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  Loader2,
  Maximize2,
  RotateCcw,
  RotateCw,
  ScanSearch,
} from 'lucide-react';
import { Button } from '../../components';
import { getImageMimeType } from '../../services/pdf';
import {
  clampNormalizedPoint,
  createDefaultScanQuad,
  detectDocumentQuad,
  isQuadConvexAndValid,
  warpScanImagePerspective,
  type NormalizedCornerPoint,
  type PerspectiveWarpResult,
  type QuadCornerKey,
  type ScanPageItem,
  type ScanQuadPoints,
} from '../../services/scan';
import { formatFileSize } from '../home';

interface PerspectiveCropEditorProps {
  pages: ScanPageItem[];
  activePageId: string;
  onSelectPage: (id: string) => void;
  onUpdateQuad: (id: string, quad: ScanQuadPoints) => void;
  onRotatePage: (id: string, delta: 90 | -90) => void;
  onApplyCrop: (id: string, quad: ScanQuadPoints, result: PerspectiveWarpResult) => void;
  onResetCrop: (id: string) => void;
  onBackToPages: () => void;
  onProceedToFilter: () => void;
}

const CORNER_META: { key: QuadCornerKey; label: string; shortLabel: string }[] = [
  { key: 'topLeft', label: 'Sudut kiri atas', shortLabel: 'KA' },
  { key: 'topRight', label: 'Sudut kanan atas', shortLabel: 'KB' },
  { key: 'bottomRight', label: 'Sudut kanan bawah', shortLabel: 'BB' },
  { key: 'bottomLeft', label: 'Sudut kiri bawah', shortLabel: 'BA' },
];

const STAGE_MAX_CANVAS_EDGE_PX = 1400;

function lerpPoint(
  a: NormalizedCornerPoint,
  b: NormalizedCornerPoint,
  t: number,
): NormalizedCornerPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

export function PerspectiveCropEditor({
  pages,
  activePageId,
  onSelectPage,
  onUpdateQuad,
  onRotatePage,
  onApplyCrop,
  onResetCrop,
  onBackToPages,
  onProceedToFilter,
}: PerspectiveCropEditorProps) {
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [viewMode, setViewMode] = useState<'edit' | 'result'>('edit');
  const [draggingCorner, setDraggingCorner] = useState<QuadCornerKey | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isWarping, setIsWarping] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const activeIndex = Math.max(
    0,
    pages.findIndex((p) => p.id === activePageId),
  );
  const activePage = pages[activeIndex] ?? pages[0];

  // Draw the active page (with its current rotation) onto the stage canvas so SVG quad coordinates match 1:1
  useEffect(() => {
    if (!activePage || viewMode !== 'edit') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let isCancelled = false;
    const copy = new Uint8Array(activePage.data.byteLength);
    copy.set(activePage.data);
    const blob = new Blob([copy.buffer], { type: getImageMimeType(activePage.format) });

    async function drawOrientedPage() {
      const renderToCanvas = (source: CanvasImageSource, natW: number, natH: number) => {
        if (isCancelled || !canvas) return;
        const isQuarter = activePage.rotation === 90 || activePage.rotation === 270;
        const orientedW = isQuarter ? natH : natW;
        const orientedH = isQuarter ? natW : natH;
        const scale = Math.min(1, STAGE_MAX_CANVAS_EDGE_PX / Math.max(orientedW, orientedH, 1));
        const outW = Math.max(1, Math.round(orientedW * scale));
        const outH = Math.max(1, Math.round(orientedH * scale));
        const drawW = Math.max(1, Math.round(natW * scale));
        const drawH = Math.max(1, Math.round(natH * scale));

        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.clearRect(0, 0, outW, outH);
        ctx.save();
        ctx.translate(outW / 2, outH / 2);
        ctx.rotate((activePage.rotation * Math.PI) / 180);
        ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      };

      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob);
        try {
          renderToCanvas(bitmap, bitmap.width, bitmap.height);
        } finally {
          bitmap.close();
        }
        return;
      }

      const url = URL.createObjectURL(blob);
      try {
        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            renderToCanvas(img, img.naturalWidth, img.naturalHeight);
            resolve();
          };
          img.onerror = () => reject(new Error('Gagal merender halaman pada kanvas potong.'));
          img.src = url;
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    void drawOrientedPage();
    return () => {
      isCancelled = true;
    };
  }, [activePage, viewMode]);

  const quad = activePage.quad;
  const isQuadValid = useMemo(() => isQuadConvexAndValid(quad), [quad]);

  const updateCornerFromPointer = useCallback(
    (corner: QuadCornerKey, clientX: number, clientY: number) => {
      const box = stageBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nextPoint = clampNormalizedPoint({
        x: (clientX - rect.left) / rect.width,
        y: (clientY - rect.top) / rect.height,
      });

      onUpdateQuad(activePage.id, {
        ...activePage.quad,
        [corner]: nextPoint,
      });
    },
    [activePage.id, activePage.quad, onUpdateQuad],
  );

  function handleHandlePointerDown(event: PointerEvent<HTMLButtonElement>, corner: QuadCornerKey) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingCorner(corner);
    setErrorMessage(null);
    updateCornerFromPointer(corner, event.clientX, event.clientY);
  }

  function handleHandlePointerMove(event: PointerEvent<HTMLButtonElement>, corner: QuadCornerKey) {
    if (draggingCorner !== corner) return;
    event.preventDefault();
    updateCornerFromPointer(corner, event.clientX, event.clientY);
  }

  function handleHandlePointerUp(event: PointerEvent<HTMLButtonElement>, corner: QuadCornerKey) {
    if (draggingCorner !== corner) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDraggingCorner(null);
  }

  function handleHandleKeyDown(event: KeyboardEvent<HTMLButtonElement>, corner: QuadCornerKey) {
    const step = event.shiftKey ? 0.002 : 0.01;
    let dx = 0;
    let dy = 0;

    switch (event.key) {
      case 'ArrowLeft':
        dx = -step;
        break;
      case 'ArrowRight':
        dx = step;
        break;
      case 'ArrowUp':
        dy = -step;
        break;
      case 'ArrowDown':
        dy = step;
        break;
      default:
        return;
    }

    event.preventDefault();
    setErrorMessage(null);
    const current = activePage.quad[corner];
    onUpdateQuad(activePage.id, {
      ...activePage.quad,
      [corner]: clampNormalizedPoint({ x: current.x + dx, y: current.y + dy }),
    });
  }

  const handleAutoDetect = useCallback(async () => {
    if (isDetecting || isWarping) return;
    setErrorMessage(null);
    setIsDetecting(true);
    try {
      const detected = await detectDocumentQuad(
        activePage.data,
        activePage.format,
        activePage.rotation,
      );
      onUpdateQuad(activePage.id, detected);
      setViewMode('edit');
    } catch {
      setErrorMessage('Gagal mendeteksi tepi dokumen secara otomatis. Sesuaikan 4 sudut manual.');
    } finally {
      setIsDetecting(false);
    }
  }, [activePage.data, activePage.format, activePage.id, activePage.rotation, isDetecting, isWarping, onUpdateQuad]);

  const handleApplyPerspective = useCallback(async () => {
    if (isWarping || isDetecting) return;
    if (!isQuadValid) {
      setErrorMessage(
        'Posisi 4 sudut tidak membentuk segi empat cembung yang valid. Pastikan garis tidak bersilangan.',
      );
      return;
    }

    setErrorMessage(null);
    setIsWarping(true);
    try {
      const warped = await warpScanImagePerspective(
        activePage.data,
        activePage.format,
        activePage.rotation,
        activePage.quad,
        0.92,
      );
      onApplyCrop(activePage.id, activePage.quad, warped);
      setViewMode('result');
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Gagal menerapkan transformasi perspektif pada halaman ini.',
      );
    } finally {
      setIsWarping(false);
    }
  }, [
    activePage.data,
    activePage.format,
    activePage.id,
    activePage.quad,
    activePage.rotation,
    isDetecting,
    isQuadValid,
    isWarping,
    onApplyCrop,
  ]);

  const handleSwitchPage = useCallback(
    (nextId: string) => {
      setErrorMessage(null);
      setViewMode('edit');
      onSelectPage(nextId);
    },
    [onSelectPage],
  );

  // Compute SVG polygon & 3x3 perspective grid lines in 0..1000 SVG coordinate space
  const svgPoints = useMemo(() => {
    const toSvg = (p: NormalizedCornerPoint) => ({
      x: p.x * 1000,
      y: p.y * 1000,
    });
    const tl = toSvg(quad.topLeft);
    const tr = toSvg(quad.topRight);
    const br = toSvg(quad.bottomRight);
    const bl = toSvg(quad.bottomLeft);

    const polygonStr = `${tl.x},${tl.y} ${tr.x},${tr.y} ${br.x},${br.y} ${bl.x},${bl.y}`;
    const maskPath = `M0,0 H1000 V1000 H0 Z M${tl.x},${tl.y} L${tr.x},${tr.y} L${br.x},${br.y} L${bl.x},${bl.y} Z`;

    const gridLines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    for (const t of [1 / 3, 2 / 3]) {
      const top = toSvg(lerpPoint(quad.topLeft, quad.topRight, t));
      const bottom = toSvg(lerpPoint(quad.bottomLeft, quad.bottomRight, t));
      gridLines.push({ x1: top.x, y1: top.y, x2: bottom.x, y2: bottom.y });

      const left = toSvg(lerpPoint(quad.topLeft, quad.bottomLeft, t));
      const right = toSvg(lerpPoint(quad.topRight, quad.bottomRight, t));
      gridLines.push({ x1: left.x, y1: left.y, x2: right.x, y2: right.y });
    }

    return { polygonStr, maskPath, gridLines };
  }, [quad]);

  const croppedCount = useMemo(() => pages.filter((p) => p.isCropped).length, [pages]);
  const isBusy = isDetecting || isWarping;
  const showingResult = viewMode === 'result' && activePage.isCropped && activePage.croppedPreviewUrl;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-base text-text lg:flex-row">
      {/* Left/Center Full Interactive Crop Canvas Stage (no vertical scroll needed) */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-hidden px-6 py-5 sm:px-7">
        {/* Top Stage Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-text">
              Potong &amp; Koreksi Perspektif
            </h1>
            <p className="mt-0.5 truncate text-[12px] text-text-secondary" title={activePage.name}>
              Halaman {activeIndex + 1} dari {pages.length} · {activePage.name}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {activePage.isCropped && (
              <div
                role="tablist"
                aria-label="Mode tampilan potong"
                className="inline-flex items-center rounded-md border border-border bg-surface p-0.5 text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!showingResult}
                  onClick={() => setViewMode('edit')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[5px] px-3 font-semibold transition-colors ${
                    !showingResult
                      ? 'bg-accent text-accent-ink'
                      : 'text-text-secondary hover:bg-hover hover:text-text'
                  }`}
                >
                  <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>4 Sudut</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={Boolean(showingResult)}
                  onClick={() => setViewMode('result')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[5px] px-3 font-semibold transition-colors ${
                    showingResult
                      ? 'bg-accent text-accent-ink'
                      : 'text-text-secondary hover:bg-hover hover:text-text'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Hasil Lurus</span>
                </button>
              </div>
            )}

            <Button
              variant="secondary"
              size="md"
              disabled={isBusy}
              onClick={onBackToPages}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Kembali ke Pindai</span>
            </Button>
          </div>
        </div>

        {/* Dedicated Full-Height Image Canvas Stage (separated completely from settings) */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-border bg-surface/55 p-5">
          {showingResult ? (
            <img
              src={activePage.croppedPreviewUrl}
              alt={`Hasil koreksi perspektif halaman ${activeIndex + 1}`}
              className="max-h-full max-w-full rounded-[2px] border border-border bg-white object-contain shadow-[var(--shadow-paper)]"
            />
          ) : (
            <div
              ref={stageBoxRef}
              className="relative inline-flex max-h-full max-w-full select-none items-center justify-center"
            >
              <canvas
                ref={canvasRef}
                className="block max-h-[calc(100vh-250px)] max-w-full rounded-[2px] shadow-[var(--shadow-paper)]"
              />

              {/* SVG Quad Mask & Grid Overlay */}
              <svg
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                <path
                  d={svgPoints.maskPath}
                  fill="rgba(14, 15, 17, 0.65)"
                  fillRule="evenodd"
                />

                {svgPoints.gridLines.map((line, index) => (
                  <line
                    key={index}
                    x1={line.x1}
                    y1={line.y1}
                    x2={line.x2}
                    y2={line.y2}
                    stroke={isQuadValid ? 'rgba(203, 242, 61, 0.35)' : 'rgba(248, 113, 113, 0.35)'}
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}

                <polygon
                  points={svgPoints.polygonStr}
                  fill="none"
                  stroke={isQuadValid ? '#CBF23D' : '#F87171'}
                  strokeWidth="2.5"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>

              {/* 4 Draggable & Keyboard-Accessible Corner Handles */}
              {CORNER_META.map(({ key, label }) => {
                const pt = quad[key];
                const isDraggingThis = draggingCorner === key;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={isBusy}
                    aria-label={`${label} (${Math.round(pt.x * 100)}%, ${Math.round(pt.y * 100)}%)`}
                    title={`${label}: seret atau gunakan tombol panah`}
                    onPointerDown={(e) => handleHandlePointerDown(e, key)}
                    onPointerMove={(e) => handleHandlePointerMove(e, key)}
                    onPointerUp={(e) => handleHandlePointerUp(e, key)}
                    onPointerCancel={(e) => handleHandlePointerUp(e, key)}
                    onKeyDown={(e) => handleHandleKeyDown(e, key)}
                    style={{
                      left: `${pt.x * 100}%`,
                      top: `${pt.y * 100}%`,
                    }}
                    className={`absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border-2 shadow-floating transition-transform duration-100 ${
                      isQuadValid
                        ? isDraggingThis
                          ? 'scale-115 border-accent-ink bg-accent'
                          : 'border-accent bg-base/90 hover:scale-110'
                        : 'border-error bg-base/90'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${
                        isQuadValid
                          ? isDraggingThis
                            ? 'bg-accent-ink'
                            : 'bg-accent'
                          : 'bg-error'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Compact Page Strip when multiple pages are captured */}
        {pages.length > 1 && (
          <div className="flex shrink-0 items-center justify-between gap-2">
            <button
              type="button"
              disabled={isBusy || activeIndex === 0}
              onClick={() => handleSwitchPage(pages[activeIndex - 1].id)}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface-elevated px-2.5 text-xs text-text-secondary transition-colors hover:bg-hover hover:text-text disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sebelumnya</span>
            </button>

            <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
              {pages.map((page, index) => {
                const isActive = page.id === activePage.id;
                return (
                  <button
                    key={page.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleSwitchPage(page.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`inline-flex h-8 min-w-[36px] items-center justify-center gap-1 rounded-md border px-2 font-mono-tabular text-xs font-medium transition-colors ${
                      isActive
                        ? 'border-[1.5px] border-accent bg-[var(--accent-soft)] text-accent'
                        : 'border-border bg-surface-elevated text-text-secondary hover:bg-hover hover:text-text'
                    }`}
                  >
                    <span>{index + 1}</span>
                    {page.isCropped && (
                      <CheckCircle2 className="h-3 w-3 text-accent" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={isBusy || activeIndex === pages.length - 1}
              onClick={() => handleSwitchPage(pages[activeIndex + 1].id)}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface-elevated px-2.5 text-xs text-text-secondary transition-colors hover:bg-hover hover:text-text disabled:opacity-40"
            >
              <span>Berikutnya</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </section>

      {/* Right Full-Height Crop Settings Inspector (320px matching Scanner Settings panel) */}
      <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-surface lg:w-[320px] lg:border-t-0 lg:border-l">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Crop className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
            <h2 className="text-[14px] font-semibold text-text">Pengaturan Potong</h2>
          </div>
          <span className="font-mono-tabular text-[11px] text-text-muted">
            {croppedCount}/{pages.length} dipotong
          </span>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {!isQuadValid && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-error/40 bg-[var(--status-error-bg)] p-3 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Bentuk sudut tidak valid (cekung atau saling menyilang). Geser titik sudut hingga
                garis berwarna lime.
              </span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-error/40 bg-[var(--status-error-bg)] p-3 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Quick Corner Detection */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Deteksi Sudut
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={() => void handleAutoDetect()}
                className="px-2.5 text-xs"
              >
                {isDetecting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
                    <span>Mendeteksi...</span>
                  </>
                ) : (
                  <>
                    <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Deteksi Otomatis</span>
                  </>
                )}
              </Button>

              <Button
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={() => {
                  setErrorMessage(null);
                  onUpdateQuad(activePage.id, createDefaultScanQuad());
                  setViewMode('edit');
                }}
                className="px-2.5 text-xs"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Bingkai Penuh</span>
              </Button>
            </div>
          </div>

          {/* Orientation */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              Orientasi
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={() => {
                  onRotatePage(activePage.id, -90);
                  setViewMode('edit');
                }}
                className="px-2.5 text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Putar Kiri</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={() => {
                  onRotatePage(activePage.id, 90);
                  setViewMode('edit');
                }}
                className="px-2.5 text-xs"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Putar Kanan</span>
              </Button>
            </div>
          </div>

          {/* Rectified Output Info */}
          {activePage.isCropped && activePage.croppedWidth && activePage.croppedHeight && (
            <div className="space-y-2.5">
              <div
                role="status"
                className="space-y-1 rounded-lg border border-success/40 bg-[var(--status-success-bg)] p-3 text-xs"
              >
                <div className="flex items-center gap-1.5 font-medium text-success">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Perspektif Diterapkan</span>
                </div>
                <p className="font-mono-tabular text-[11px] text-text-secondary">
                  {activePage.croppedWidth} × {activePage.croppedHeight} px ·{' '}
                  {formatFileSize(activePage.croppedSize ?? 0)}
                </p>
              </div>

              <Button
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={() => {
                  onResetCrop(activePage.id);
                  setViewMode('edit');
                }}
                className="w-full text-xs"
              >
                Kembalikan ke Foto Asli
              </Button>
            </div>
          )}

          {/* Subtle Keyboard Hint Card */}
          <div className="rounded-lg border border-border bg-base p-3.5 text-[11px] leading-relaxed text-text-secondary">
            <p className="font-semibold uppercase tracking-[0.06em] text-text-muted">Petunjuk</p>
            <p className="mt-1.5">
              Seret 4 titik sudut lime ke ujung dokumen. Gunakan tombol panah keyboard untuk
              menggeser presisi (±0.5%), atau tahan <kbd className="font-mono-tabular text-text">Shift</kbd> untuk langkah lebih cepat (±2%).
            </p>
          </div>
        </div>

        {/* Sticky Full-Height Footer matching Scanner Settings */}
        <div className="flex shrink-0 items-center gap-2 border-t border-border p-4">
          <Button
            variant="secondary"
            size="lg"
            disabled={isBusy}
            onClick={onProceedToFilter}
            className="flex-1 px-3 text-xs"
          >
            Batal
          </Button>
          <Button
            variant="primary"
            size="lg"
            disabled={isBusy || !isQuadValid}
            onClick={() => void handleApplyPerspective()}
            className="flex-[1.35] px-3 text-xs"
          >
            {isWarping ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Menerapkan...</span>
              </>
            ) : (
              <>
                <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{activePage.isCropped ? 'Terapkan Ulang' : 'Terapkan Potong'}</span>
              </>
            )}
          </Button>
        </div>
      </aside>
    </div>
  );
}
