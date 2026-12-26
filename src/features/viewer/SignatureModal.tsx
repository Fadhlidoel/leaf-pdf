import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent,
} from 'react';
import {
  AlertCircle,
  Eraser,
  Loader2,
  PenTool,
  Signature,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import {
  exportCanvasToSignaturePng,
  processUploadedSignatureImage,
  renderTypedSignatureToPng,
  SIGNATURE_INK_COLORS,
  SIGNATURE_STYLE_PRESETS,
  type RenderedSignaturePng,
  type SignatureSourceKind,
  type SignatureStyleId,
} from '../../services/signature';

export interface CreatedSignaturePayload extends RenderedSignaturePng {
  label: string;
  kind: SignatureSourceKind;
  saveLocally: boolean;
}

interface SignatureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (payload: CreatedSignaturePayload) => void;
}

interface DrawPoint {
  x: number;
  y: number;
}

interface DrawStroke {
  points: DrawPoint[];
  color: string;
  width: number;
}

const CANVAS_W = 1440;
const CANVAS_H = 540;

const STROKE_WIDTH_OPTIONS = [
  { value: 4.5, label: 'Tipis' },
  { value: 7, label: 'Sedang' },
  { value: 11, label: 'Tebal' },
] as const;

const MODE_TABS: Array<{
  id: SignatureSourceKind;
  label: string;
  icon: typeof PenTool;
}> = [
  { id: 'draw', label: 'Gambar', icon: PenTool },
  { id: 'upload', label: 'Unggah PNG', icon: Upload },
  { id: 'type', label: 'Ketik', icon: Type },
];

function drawSmoothStroke(ctx: CanvasRenderingContext2D, stroke: DrawStroke) {
  const { points, color, width } = stroke;
  if (points.length === 0) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, width / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  if (points.length === 2) {
    ctx.lineTo(points[1].x, points[1].y);
  } else {
    for (let i = 1; i < points.length - 1; i += 1) {
      const midX = (points[i].x + points[i + 1].x) / 2;
      const midY = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
  }

  ctx.stroke();
  ctx.restore();
}

export function SignatureModal({ isOpen, onClose, onConfirm }: SignatureModalProps) {
  const [activeTab, setActiveTab] = useState<SignatureSourceKind>('draw');
  const [saveLocally, setSaveLocally] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Draw tab state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<DrawStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [drawColor, setDrawColor] = useState<string>(SIGNATURE_INK_COLORS[0].hex);
  const [drawWidth, setDrawWidth] = useState<number>(STROKE_WIDTH_OPTIONS[1].value);

  // Upload tab state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadRequestIdRef = useRef(0);
  const [uploadedRaw, setUploadedRaw] = useState<{
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
  } | null>(null);
  const [removeWhiteBg, setRemoveWhiteBg] = useState(false);
  const [uploadedResult, setUploadedResult] = useState<RenderedSignaturePng | null>(null);
  const [isProcessingUpload, setIsProcessingUpload] = useState(false);
  const [isDragOverUpload, setIsDragOverUpload] = useState(false);

  // Type tab state
  const [typedText, setTypedText] = useState('');
  const [typedStyleId, setTypedStyleId] = useState<SignatureStyleId>('classic-script');
  const [typedColor, setTypedColor] = useState<string>(SIGNATURE_INK_COLORS[0].hex);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Restore focus on close, trap Tab/Shift+Tab, and bind Escape key
  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    function getFocusableElements(): HTMLElement[] {
      const container = dialogRef.current;
      if (!container) return [];
      const selector =
        'a[href], button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';
      return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => el.offsetParent !== null || el.getClientRects().length > 0,
      );
    }

    const focusTimer = window.requestAnimationFrame(() => {
      const focusables = getFocusableElements();
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialogRef.current?.focus();
      }
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'Tab') {
        const focusables = getFocusableElements();
        const container = dialogRef.current;
        if (!container) return;

        if (focusables.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (!container.contains(active) || active === first || active === container) {
            event.preventDefault();
            last.focus();
          }
        } else if (!container.contains(active) || active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen, onClose]);

  const redrawCanvas = useCallback(
    (strokeList: DrawStroke[], liveStroke: DrawStroke | null = null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const stroke of strokeList) {
        drawSmoothStroke(ctx, stroke);
      }
      if (liveStroke) {
        drawSmoothStroke(ctx, liveStroke);
      }
    },
    [],
  );

  // Redraw canvas whenever strokes change or draw tab becomes active
  useEffect(() => {
    if (!isOpen || activeTab !== 'draw') return;
    redrawCanvas(strokes, activeStrokeRef.current);
  }, [isOpen, activeTab, strokes, redrawCanvas]);

  const runUploadProcessing = useCallback(
    async (
      raw: { fileName: string; mimeType: string; bytes: Uint8Array },
      shouldRemoveWhiteBg: boolean,
    ) => {
      const requestId = uploadRequestIdRef.current + 1;
      uploadRequestIdRef.current = requestId;
      setIsProcessingUpload(true);
      setErrorMessage(null);

      try {
        const rendered = await processUploadedSignatureImage(raw.bytes, raw.mimeType, {
          removeWhiteBg: shouldRemoveWhiteBg,
          trimTransparency: true,
        });
        if (uploadRequestIdRef.current === requestId) {
          setUploadedResult(rendered);
        }
      } catch (error) {
        if (uploadRequestIdRef.current === requestId) {
          setUploadedResult(null);
          setErrorMessage(
            error instanceof Error
              ? error.message
              : 'Gagal memproses gambar tanda tangan. Pastikan file PNG/JPG valid.',
          );
        }
      } finally {
        if (uploadRequestIdRef.current === requestId) {
          setIsProcessingUpload(false);
        }
      }
    },
    [],
  );

  if (!isOpen) {
    return null;
  }

  function getCanvasPoint(event: PointerEvent<HTMLCanvasElement>): DrawPoint | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function handlePadPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.preventDefault();
    const pt = getCanvasPoint(event);
    if (!pt) return;

    setErrorMessage(null);
    activePointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);

    const newStroke: DrawStroke = {
      points: [pt],
      color: drawColor,
      width: drawWidth,
    };
    activeStrokeRef.current = newStroke;
    redrawCanvas(strokes, newStroke);
  }

  function handlePadPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (activePointerIdRef.current !== event.pointerId) return;
    const live = activeStrokeRef.current;
    if (!live) return;

    const pt = getCanvasPoint(event);
    if (!pt) return;

    const last = live.points[live.points.length - 1];
    if (Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) return;

    live.points.push(pt);
    redrawCanvas(strokes, live);
  }

  function finishPadStroke(event: PointerEvent<HTMLCanvasElement>) {
    if (activePointerIdRef.current !== event.pointerId) return;
    const live = activeStrokeRef.current;
    activePointerIdRef.current = null;
    activeStrokeRef.current = null;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if already released
      }
    }

    if (live && live.points.length > 0) {
      setStrokes((prev) => [...prev, live]);
    }
  }

  function handleUndoStroke() {
    setStrokes((prev) => prev.slice(0, -1));
  }

  function handleClearPad() {
    activeStrokeRef.current = null;
    setStrokes([]);
  }

  async function handleSelectUploadFile(file: File | null | undefined) {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    const lowerType = file.type.toLowerCase();
    const isSupported =
      lowerType === 'image/png' ||
      lowerType === 'image/jpeg' ||
      lowerType === 'image/webp' ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.webp');

    if (!isSupported) {
      setErrorMessage('Format file tidak didukung. Gunakan file PNG transparan, JPG, atau WebP.');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (bytes.byteLength === 0) {
        setErrorMessage('File gambar kosong atau tidak dapat dibaca.');
        return;
      }
      const nextRaw = {
        fileName: file.name,
        mimeType: file.type || (lowerName.endsWith('.png') ? 'image/png' : 'image/jpeg'),
        bytes,
      };
      // Default white-background removal on for JPG (opaque), off for PNG (likely already transparent)
      const isPng = lowerType === 'image/png' || lowerName.endsWith('.png');
      const nextRemoveWhiteBg = !isPng;
      setUploadedRaw(nextRaw);
      setRemoveWhiteBg(nextRemoveWhiteBg);
      setErrorMessage(null);
      void runUploadProcessing(nextRaw, nextRemoveWhiteBg);
    } catch {
      setErrorMessage('Gagal membaca file yang dipilih.');
    }
  }

  function handleUploadDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragOverUpload(false);
    const file = event.dataTransfer.files?.[0];
    void handleSelectUploadFile(file);
  }

  function handleConfirmSignature() {
    setErrorMessage(null);

    if (activeTab === 'draw') {
      const canvas = canvasRef.current;
      if (!canvas || strokes.length === 0) {
        setErrorMessage('Gambar tanda tangan terlebih dahulu di area kanvas.');
        return;
      }
      redrawCanvas(strokes, null);
      const rendered = exportCanvasToSignaturePng(canvas, 20);
      if (!rendered) {
        setErrorMessage('Tanda tangan masih kosong. Silakan goreskan tanda tangan di kanvas.');
        return;
      }
      onConfirm({
        ...rendered,
        label: 'Tanda tangan gambar',
        kind: 'draw',
        saveLocally,
      });
      return;
    }

    if (activeTab === 'upload') {
      if (!uploadedResult || !uploadedRaw) {
        setErrorMessage('Pilih file PNG transparan terlebih dahulu.');
        return;
      }
      const cleanLabel = uploadedRaw.fileName.replace(/\.[^.]+$/, '') || 'Tanda tangan unggahan';
      onConfirm({
        ...uploadedResult,
        label: cleanLabel,
        kind: 'upload',
        saveLocally,
      });
      return;
    }

    const trimmed = typedText.trim();
    if (!trimmed) {
      setErrorMessage('Ketik nama atau inisial tanda tangan terlebih dahulu.');
      return;
    }

    const rendered = renderTypedSignatureToPng(trimmed, typedStyleId, typedColor);
    if (!rendered) {
      setErrorMessage('Gagal merender teks tanda tangan. Coba lagi.');
      return;
    }
    onConfirm({
      ...rendered,
      label: trimmed,
      kind: 'type',
      saveLocally,
    });
  }

  const activePreset =
    SIGNATURE_STYLE_PRESETS.find((preset) => preset.id === typedStyleId) ??
    SIGNATURE_STYLE_PRESETS[0];

  const canConfirm =
    activeTab === 'draw'
      ? strokes.length > 0
      : activeTab === 'upload'
        ? Boolean(uploadedResult) && !isProcessingUpload
        : typedText.trim().length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="signature-modal-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating focus:outline-none"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent"
            >
              <Signature className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="signature-modal-title"
                className="text-base font-semibold tracking-tight text-text"
              >
                Buat Tanda Tangan
              </h2>
              <p className="text-xs text-text-secondary">
                Gambar langsung, unggah PNG transparan, atau ketik nama secara lokal.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal tanda tangan"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="border-b border-border bg-surface px-5 py-2.5">
          <div role="tablist" aria-label="Metode pembuatan tanda tangan" className="grid grid-cols-3 gap-1.5">
            {MODE_TABS.map((tab) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  onClick={() => {
                    setActiveTab(tab.id);
                    setErrorMessage(null);
                  }}
                  className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-md border px-3 text-[13px] font-medium transition-colors duration-150 ${
                    isSelected
                      ? 'border-accent bg-surface-elevated text-accent'
                      : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* TAB 1: DRAW */}
          {activeTab === 'draw' && (
            <div className="space-y-3">
              <div className="relative overflow-hidden rounded-lg border border-border bg-white">
                <canvas
                  ref={canvasRef}
                  width={CANVAS_W}
                  height={CANVAS_H}
                  onPointerDown={handlePadPointerDown}
                  onPointerMove={handlePadPointerMove}
                  onPointerUp={finishPadStroke}
                  onPointerCancel={finishPadStroke}
                  aria-label="Kanvas gambar tanda tangan"
                  className="block h-48 w-full cursor-crosshair touch-none sm:h-52"
                />

                {/* Subtle baseline guide (not exported) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute right-6 bottom-10 left-6 border-b border-dashed border-neutral-300"
                />

                {strokes.length === 0 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-neutral-400"
                  >
                    Tanda tangani di sini menggunakan mouse, trackpad, atau layar sentuh
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Ink colors */}
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-text-secondary">Tinta</span>
                  <div className="flex items-center gap-1.5">
                    {SIGNATURE_INK_COLORS.map((swatch) => {
                      const active = drawColor.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.hex}
                          type="button"
                          aria-label={`Warna tinta ${swatch.label}`}
                          aria-pressed={active}
                          onClick={() => setDrawColor(swatch.hex)}
                          style={{ backgroundColor: swatch.hex }}
                          className={`h-7 w-7 rounded-md border transition-transform duration-150 ${
                            active
                              ? 'scale-110 border-accent ring-2 ring-accent/50'
                              : 'border-border'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Stroke width */}
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-text-secondary">Garis</span>
                  <div role="group" aria-label="Ketebalan goresan" className="flex gap-1">
                    {STROKE_WIDTH_OPTIONS.map((opt) => {
                      const active = drawWidth === opt.value;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setDrawWidth(opt.value)}
                          className={`min-h-[32px] rounded-md border px-2.5 text-xs font-medium transition-colors duration-150 ${
                            active
                              ? 'border-accent bg-surface text-accent'
                              : 'border-border bg-base text-text-secondary hover:bg-surface hover:text-text'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Undo & Clear */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={strokes.length === 0}
                    onClick={handleUndoStroke}
                    aria-label="Urungkan goresan terakhir"
                    title="Urungkan goresan"
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-border bg-base px-2.5 text-xs font-medium text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text disabled:opacity-40"
                  >
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Urungkan</span>
                  </button>
                  <button
                    type="button"
                    disabled={strokes.length === 0}
                    onClick={handleClearPad}
                    aria-label="Bersihkan kanvas tanda tangan"
                    title="Bersihkan kanvas"
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-border bg-base px-2.5 text-xs font-medium text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text disabled:opacity-40"
                  >
                    <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Bersihkan</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: UPLOAD PNG */}
          {activeTab === 'upload' && (
            <div className="space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  void handleSelectUploadFile(file);
                  event.currentTarget.value = '';
                }}
                className="sr-only"
                aria-label="Pilih file gambar tanda tangan"
              />

              {!uploadedRaw ? (
                <div
                  onDragOver={(event) => {
                    event.preventDefault();
                    setIsDragOverUpload(true);
                  }}
                  onDragLeave={() => setIsDragOverUpload(false)}
                  onDrop={handleUploadDrop}
                  className={`flex min-h-[192px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-6 text-center transition-colors duration-150 ${
                    isDragOverUpload
                      ? 'border-accent bg-accent/10'
                      : 'border-border bg-surface'
                  }`}
                >
                  <Upload className="h-6 w-6 text-text-secondary" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-text">
                      Seret file PNG transparan ke sini
                    </p>
                    <p className="text-xs text-text-secondary">
                      Mendukung PNG transparan (disarankan), JPG, atau WebP. Diproses lokal.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[36px] text-[13px]"
                  >
                    Pilih File Gambar
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex min-h-[168px] items-center justify-center rounded-lg border border-border bg-white p-5">
                    {isProcessingUpload ? (
                      <div className="flex items-center gap-2 text-xs text-neutral-600">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Memproses gambar tanda tangan...</span>
                      </div>
                    ) : uploadedResult ? (
                      <img
                        src={uploadedResult.dataUrl}
                        alt={`Pratinjau ${uploadedRaw.fileName}`}
                        width={uploadedResult.naturalWidth}
                        height={uploadedResult.naturalHeight}
                        className="max-h-36 w-auto max-w-full object-contain"
                      />
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-text">{uploadedRaw.fileName}</p>
                      {uploadedResult && (
                        <p className="font-mono-tabular text-text-secondary">
                          PNG Transparan · {uploadedResult.naturalWidth} ×{' '}
                          {uploadedResult.naturalHeight} px
                        </p>
                      )}
                    </div>
                    <Button
                      variant="secondary"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[32px] px-2.5 text-xs"
                    >
                      Ganti File
                    </Button>
                  </div>

                  <label className="flex items-center gap-2.5 rounded-lg border border-border bg-base px-3 py-2.5 text-xs text-text">
                    <input
                      type="checkbox"
                      checked={removeWhiteBg}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setRemoveWhiteBg(checked);
                        if (uploadedRaw) {
                          void runUploadProcessing(uploadedRaw, checked);
                        }
                      }}
                      className="h-4 w-4 rounded border-border-control accent-accent"
                    />
                    <span>Hapus latar belakang putih (berguna untuk foto atau hasil pindai di kertas putih)</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: TYPE */}
          {activeTab === 'type' && (
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <label
                  htmlFor="sig-type-input"
                  className="block text-xs font-medium text-text-secondary"
                >
                  Teks Tanda Tangan
                </label>
                <input
                  id="sig-type-input"
                  type="text"
                  maxLength={60}
                  value={typedText}
                  onChange={(event) => {
                    setTypedText(event.target.value);
                    setErrorMessage(null);
                  }}
                  placeholder="Ketik nama lengkap atau inisial..."
                  className="h-9 w-full rounded-md border border-border-control bg-base px-3 text-sm text-text placeholder:text-text-secondary focus:border-accent"
                />
              </div>

              {/* Live preview on paper */}
              <div className="relative flex min-h-[120px] items-center justify-center overflow-hidden rounded-lg border border-border bg-white px-6 py-5">
                <span
                  style={{
                    color: typedColor,
                    fontFamily: activePreset.fontFamily,
                    fontStyle: activePreset.fontStyle,
                    fontWeight: activePreset.fontWeight,
                    letterSpacing: activePreset.letterSpacing,
                  }}
                  className="max-w-full truncate text-center text-4xl leading-normal select-none sm:text-5xl"
                >
                  {typedText.trim() || 'Nama Anda'}
                </span>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute right-6 bottom-5 left-6 border-b border-dashed border-neutral-300"
                />
              </div>

              {/* Style presets */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-text-secondary">
                  Gaya Tanda Tangan
                </span>
                <div
                  role="group"
                  aria-label="Pilihan gaya tanda tangan"
                  className="grid grid-cols-2 gap-2"
                >
                  {SIGNATURE_STYLE_PRESETS.map((preset) => {
                    const isSelected = typedStyleId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setTypedStyleId(preset.id)}
                        className={`flex flex-col items-start gap-0.5 rounded-md border px-3 py-2 text-left transition-colors duration-150 ${
                          isSelected
                            ? 'border-accent bg-surface text-text'
                            : 'border-border bg-base text-text-secondary hover:bg-surface hover:text-text'
                        }`}
                      >
                        <span
                          style={{
                            fontFamily: preset.fontFamily,
                            fontStyle: preset.fontStyle,
                            fontWeight: preset.fontWeight,
                          }}
                          className="max-w-full truncate text-lg text-text"
                        >
                          {typedText.trim() || 'Tanda Tangan'}
                        </span>
                        <span className="text-[11px] text-text-secondary">{preset.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Ink colors */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-text-secondary">Warna Tinta</span>
                <div className="flex items-center gap-1.5">
                  {SIGNATURE_INK_COLORS.map((swatch) => {
                    const active = typedColor.toLowerCase() === swatch.hex.toLowerCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        aria-label={`Warna teks tanda tangan ${swatch.label}`}
                        aria-pressed={active}
                        onClick={() => setTypedColor(swatch.hex)}
                        style={{ backgroundColor: swatch.hex }}
                        className={`h-7 w-7 rounded-md border transition-transform duration-150 ${
                          active
                            ? 'scale-110 border-accent ring-2 ring-accent/50'
                            : 'border-border'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-error/40 bg-error/10 px-3 py-2.5 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col gap-3 border-t border-border bg-surface px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex items-center gap-2 text-xs text-text-secondary">
            <input
              type="checkbox"
              checked={saveLocally}
              onChange={(event) => setSaveLocally(event.target.checked)}
              className="h-4 w-4 rounded border-border-control accent-accent"
            />
            <span>Simpan sementara di perangkat ini</span>
          </label>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            <Button variant="secondary" onClick={onClose} className="w-full sm:w-auto">
              Batal
            </Button>
            <Button
              variant="primary"
              disabled={!canConfirm}
              onClick={handleConfirmSignature}
              className="w-full sm:w-auto"
            >
              <Signature className="h-4 w-4" aria-hidden="true" />
              <span>Gunakan Tanda Tangan</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
