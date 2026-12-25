import { useRef, useState, type PointerEvent } from 'react';
import type {
  DrawAnnotation,
  HighlightAnnotation,
  ImageAnnotation,
  NormalizedPoint,
  PdfAnnotation,
  SignatureAnnotation,
  TextAlign,
  TextAnnotation,
  TextFontFamily,
} from '../../services/pdf';

export type AnnotationTool =
  | 'select'
  | 'text'
  | 'image'
  | 'signature'
  | 'highlight'
  | 'draw'
  | 'watermark';

export interface AnnotationToolSettings {
  textColor: string;
  textSize: number;
  textFontFamily: TextFontFamily;
  textFontWeight: 'normal' | 'bold';
  textFontStyle: 'normal' | 'italic';
  textAlign: TextAlign;
  textLineHeight: number;
  highlightColor: string;
  highlightOpacity: number;
  drawColor: string;
  drawWidth: number;
}

function getCssFontFamily(family: TextFontFamily = 'sans'): string {
  switch (family) {
    case 'serif':
      return 'Georgia, "Times New Roman", Times, serif';
    case 'mono':
      return '"Courier New", Courier, ui-monospace, monospace';
    default:
      return 'Helvetica, Arial, sans-serif';
  }
}

export interface StagedImageAsset {
  fileName: string;
  mimeType: 'image/png' | 'image/jpeg';
  data: Uint8Array;
  previewUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

export interface StagedSignatureAsset {
  savedId?: string;
  label: string;
  data: Uint8Array;
  previewUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

interface PageAnnotationOverlayProps {
  pageId: string;
  displayWidth: number;
  displayHeight: number;
  scale: number;
  activeTool: AnnotationTool;
  annotations: PdfAnnotation[];
  selectedAnnotationId: string | null;
  toolSettings: AnnotationToolSettings;
  stagedImage: StagedImageAsset | null;
  stagedSignature: StagedSignatureAsset | null;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (annotation: PdfAnnotation) => void;
  onMoveAnnotation: (id: string, dx: number, dy: number) => void;
  onResizeAnnotation: (id: string, width: number, height: number) => void;
  onRequestSignatureModal?: () => void;
}

type ActiveGesture =
  | {
      kind: 'move';
      id: string;
      pointerId: number;
      startX: number;
      startY: number;
      minDx: number;
      maxDx: number;
      minDy: number;
      maxDy: number;
      dx: number;
      dy: number;
    }
  | {
      kind: 'resize';
      id: string;
      pointerId: number;
      startX: number;
      startY: number;
      originW: number;
      originH: number;
      maxW: number;
      maxH: number;
      lockAspect: boolean;
      width: number;
      height: number;
    };

function createAnnotationId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function getDrawBounds(points: NormalizedPoint[]) {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function PageAnnotationOverlay({
  pageId,
  displayWidth,
  displayHeight,
  scale,
  activeTool,
  annotations,
  selectedAnnotationId,
  toolSettings,
  stagedImage,
  stagedSignature,
  onSelectAnnotation,
  onAddAnnotation,
  onMoveAnnotation,
  onResizeAnnotation,
  onRequestSignatureModal,
}: PageAnnotationOverlayProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<ActiveGesture | null>(null);

  // Live visual previews during drag/resize/draw
  const [movePreview, setMovePreview] = useState<{ id: string; dx: number; dy: number } | null>(
    null,
  );
  const [resizePreview, setResizePreview] = useState<{
    id: string;
    width: number;
    height: number;
  } | null>(null);
  const [draftHighlight, setDraftHighlight] = useState<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);
  const [draftStroke, setDraftStroke] = useState<NormalizedPoint[] | null>(null);

  function getNormalizedPoint(event: PointerEvent<Element>): NormalizedPoint | null {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height),
    };
  }

  function releaseCaptureSafe(pointerId: number) {
    const el = overlayRef.current;
    if (el && el.hasPointerCapture(pointerId)) {
      try {
        el.releasePointerCapture(pointerId);
      } catch {
        // Ignore if capture was already released.
      }
    }
  }

  function startMovingAnnotation(event: PointerEvent<Element>, ann: PdfAnnotation) {
    if (activeTool !== 'select') return;
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    onSelectAnnotation(ann.id);
    const pt = getNormalizedPoint(event);
    if (!pt) return;

    let minDx: number;
    let maxDx: number;
    let minDy: number;
    let maxDy: number;

    if (ann.type === 'draw') {
      const b = getDrawBounds(ann.points);
      minDx = -b.minX;
      maxDx = 1 - b.maxX;
      minDy = -b.minY;
      maxDy = 1 - b.maxY;
    } else if (ann.type === 'text') {
      minDx = -ann.x;
      maxDx = 0.96 - ann.x;
      minDy = -ann.y;
      maxDy = 0.96 - ann.y;
    } else {
      minDx = -ann.x;
      maxDx = Math.max(0, 1 - ann.width) - ann.x;
      minDy = -ann.y;
      maxDy = Math.max(0, 1 - ann.height) - ann.y;
    }

    gestureRef.current = {
      kind: 'move',
      id: ann.id,
      pointerId: event.pointerId,
      startX: pt.x,
      startY: pt.y,
      minDx,
      maxDx,
      minDy,
      maxDy,
      dx: 0,
      dy: 0,
    };
    setMovePreview({ id: ann.id, dx: 0, dy: 0 });
    overlayRef.current?.setPointerCapture(event.pointerId);
  }

  function startResizingAnnotation(
    event: PointerEvent<HTMLElement>,
    ann: ImageAnnotation | SignatureAnnotation | HighlightAnnotation,
  ) {
    if (activeTool !== 'select') return;
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    const pt = getNormalizedPoint(event);
    if (!pt) return;

    gestureRef.current = {
      kind: 'resize',
      id: ann.id,
      pointerId: event.pointerId,
      startX: pt.x,
      startY: pt.y,
      originW: ann.width,
      originH: ann.height,
      maxW: Math.max(0.04, 1 - ann.x),
      maxH: Math.max(0.02, 1 - ann.y),
      lockAspect: ann.type === 'image' || ann.type === 'signature',
      width: ann.width,
      height: ann.height,
    };
    setResizePreview({ id: ann.id, width: ann.width, height: ann.height });
    overlayRef.current?.setPointerCapture(event.pointerId);
  }

  function handleOverlayPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;

    if (activeTool === 'select') {
      if (event.target === overlayRef.current) {
        onSelectAnnotation(null);
      }
      return;
    }

    const pt = getNormalizedPoint(event);
    if (!pt) return;

    if (activeTool === 'text') {
      event.preventDefault();
      event.stopPropagation();
      const ann: TextAnnotation = {
        id: createAnnotationId('txt'),
        pageId,
        type: 'text',
        x: Math.min(0.88, pt.x),
        y: Math.min(0.92, pt.y),
        text: 'Teks baru',
        fontSize: toolSettings.textSize,
        color: toolSettings.textColor,
        fontFamily: toolSettings.textFontFamily,
        fontWeight: toolSettings.textFontWeight,
        fontStyle: toolSettings.textFontStyle,
        textAlign: toolSettings.textAlign,
        lineHeight: toolSettings.textLineHeight,
      };
      onAddAnnotation(ann);
      onSelectAnnotation(ann.id);
      return;
    }

    if (activeTool === 'image') {
      if (!stagedImage) return;
      event.preventDefault();
      event.stopPropagation();
      const aspect =
        stagedImage.naturalHeight > 0
          ? stagedImage.naturalWidth / stagedImage.naturalHeight
          : 1;
      const wNorm = 0.3;
      const pixelW = wNorm * displayWidth;
      const pixelH = pixelW / Math.max(0.1, aspect);
      const hNorm = Math.min(0.8, pixelH / Math.max(1, displayHeight));

      const ann: ImageAnnotation = {
        id: createAnnotationId('img'),
        pageId,
        type: 'image',
        x: clamp01(Math.min(1 - wNorm, pt.x - wNorm / 2)),
        y: clamp01(Math.min(1 - hNorm, pt.y - hNorm / 2)),
        width: wNorm,
        height: hNorm,
        mimeType: stagedImage.mimeType,
        fileName: stagedImage.fileName,
        data: stagedImage.data,
        previewUrl: stagedImage.previewUrl,
        color: '#000000',
      };
      onAddAnnotation(ann);
      onSelectAnnotation(ann.id);
      return;
    }

    if (activeTool === 'signature') {
      event.preventDefault();
      event.stopPropagation();
      if (!stagedSignature) {
        onRequestSignatureModal?.();
        return;
      }
      const aspect =
        stagedSignature.naturalHeight > 0
          ? stagedSignature.naturalWidth / stagedSignature.naturalHeight
          : 2.5;
      let wNorm = 0.24;
      let pixelW = wNorm * displayWidth;
      let pixelH = pixelW / Math.max(0.15, aspect);
      let hNorm = pixelH / Math.max(1, displayHeight);

      if (hNorm > 0.45) {
        hNorm = 0.45;
        pixelH = hNorm * displayHeight;
        pixelW = pixelH * Math.max(0.15, aspect);
        wNorm = Math.min(0.8, pixelW / Math.max(1, displayWidth));
      }

      const ann: SignatureAnnotation = {
        id: createAnnotationId('sig'),
        pageId,
        type: 'signature',
        x: clamp01(Math.min(1 - wNorm, pt.x - wNorm / 2)),
        y: clamp01(Math.min(1 - hNorm, pt.y - hNorm / 2)),
        width: wNorm,
        height: hNorm,
        label: stagedSignature.label,
        mimeType: 'image/png',
        data: stagedSignature.data,
        previewUrl: stagedSignature.previewUrl,
        color: '#111315',
      };
      onAddAnnotation(ann);
      onSelectAnnotation(ann.id);
      return;
    }

    if (activeTool === 'highlight') {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDraftHighlight({
        startX: pt.x,
        startY: pt.y,
        currX: pt.x,
        currY: pt.y,
      });
      return;
    }

    if (activeTool === 'draw') {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDraftStroke([pt]);
    }
  }

  function handleOverlayPointerMove(event: PointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current;
    if (gesture) {
      const pt = getNormalizedPoint(event);
      if (!pt) return;

      if (gesture.kind === 'move') {
        const dx = clamp(pt.x - gesture.startX, gesture.minDx, gesture.maxDx);
        const dy = clamp(pt.y - gesture.startY, gesture.minDy, gesture.maxDy);
        gesture.dx = dx;
        gesture.dy = dy;
        setMovePreview({ id: gesture.id, dx, dy });
      } else {
        const rawW = clamp(gesture.originW + (pt.x - gesture.startX), 0.04, gesture.maxW);
        if (gesture.lockAspect) {
          const ratio = rawW / Math.max(0.01, gesture.originW);
          let nextW = rawW;
          let nextH = gesture.originH * ratio;
          if (nextH > gesture.maxH) {
            nextH = gesture.maxH;
            nextW = gesture.originW * (nextH / Math.max(0.01, gesture.originH));
          }
          gesture.width = nextW;
          gesture.height = nextH;
        } else {
          gesture.width = rawW;
          gesture.height = clamp(gesture.originH + (pt.y - gesture.startY), 0.015, gesture.maxH);
        }
        setResizePreview({ id: gesture.id, width: gesture.width, height: gesture.height });
      }
      return;
    }

    if (draftHighlight) {
      const pt = getNormalizedPoint(event);
      if (!pt) return;
      setDraftHighlight((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
      return;
    }

    if (draftStroke) {
      const pt = getNormalizedPoint(event);
      if (!pt) return;
      setDraftStroke((prev) => {
        if (!prev || prev.length === 0) return [pt];
        const last = prev[prev.length - 1];
        const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
        if (dist < 0.003) return prev;
        return [...prev, pt];
      });
    }
  }

  function finishActiveGesture(commit: boolean) {
    const gesture = gestureRef.current;
    if (!gesture) return;

    gestureRef.current = null;
    setMovePreview(null);
    setResizePreview(null);
    releaseCaptureSafe(gesture.pointerId);

    if (!commit) return;

    if (gesture.kind === 'move') {
      if (Math.abs(gesture.dx) > 0.001 || Math.abs(gesture.dy) > 0.001) {
        onMoveAnnotation(gesture.id, gesture.dx, gesture.dy);
      }
    } else if (
      Math.abs(gesture.width - gesture.originW) > 0.001 ||
      Math.abs(gesture.height - gesture.originH) > 0.001
    ) {
      onResizeAnnotation(gesture.id, gesture.width, gesture.height);
    }
  }

  function handleOverlayPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (gestureRef.current) {
      finishActiveGesture(true);
      return;
    }

    if (draftHighlight) {
      const x = Math.min(draftHighlight.startX, draftHighlight.currX);
      const y = Math.min(draftHighlight.startY, draftHighlight.currY);
      const width = Math.abs(draftHighlight.currX - draftHighlight.startX);
      const height = Math.abs(draftHighlight.currY - draftHighlight.startY);
      setDraftHighlight(null);
      releaseCaptureSafe(event.pointerId);

      if (width >= 0.01 && height >= 0.008) {
        const ann: HighlightAnnotation = {
          id: createAnnotationId('hl'),
          pageId,
          type: 'highlight',
          x,
          y,
          width,
          height,
          color: toolSettings.highlightColor,
          opacity: toolSettings.highlightOpacity,
        };
        onAddAnnotation(ann);
        onSelectAnnotation(ann.id);
      }
      return;
    }

    if (draftStroke) {
      const points = draftStroke;
      setDraftStroke(null);
      releaseCaptureSafe(event.pointerId);

      if (points.length >= 2) {
        const ann: DrawAnnotation = {
          id: createAnnotationId('draw'),
          pageId,
          type: 'draw',
          points,
          color: toolSettings.drawColor,
          strokeWidth: toolSettings.drawWidth,
        };
        onAddAnnotation(ann);
        onSelectAnnotation(ann.id);
      }
    }
  }

  function handleOverlayPointerCancel(event: PointerEvent<HTMLDivElement>) {
    if (gestureRef.current) {
      finishActiveGesture(false);
    }
    setDraftHighlight(null);
    setDraftStroke(null);
    releaseCaptureSafe(event.pointerId);
  }

  const cursorClass =
    activeTool === 'text'
      ? 'cursor-text'
      : activeTool === 'highlight' ||
          activeTool === 'draw' ||
          activeTool === 'image' ||
          activeTool === 'signature'
        ? 'cursor-crosshair'
        : 'cursor-default';

  const drawAnnotations = annotations.filter(
    (ann): ann is DrawAnnotation => ann.type === 'draw',
  );
  const highlightAnnotations = annotations.filter(
    (ann): ann is HighlightAnnotation => ann.type === 'highlight',
  );
  const imageAnnotations = annotations.filter(
    (ann): ann is ImageAnnotation => ann.type === 'image',
  );
  const signatureAnnotations = annotations.filter(
    (ann): ann is SignatureAnnotation => ann.type === 'signature',
  );
  const textAnnotations = annotations.filter(
    (ann): ann is TextAnnotation => ann.type === 'text',
  );

  return (
    <div
      ref={overlayRef}
      onDragStart={(event) => event.preventDefault()}
      onPointerDown={handleOverlayPointerDown}
      onPointerMove={handleOverlayPointerMove}
      onPointerUp={handleOverlayPointerUp}
      onPointerCancel={handleOverlayPointerCancel}
      className={`absolute inset-0 select-none overflow-hidden ${cursorClass} ${
        activeTool === 'draw' || activeTool === 'highlight' ? 'touch-none' : ''
      }`}
    >
      {/* Highlight rectangles */}
      {highlightAnnotations.map((ann) => {
        const dx = movePreview?.id === ann.id ? movePreview.dx : 0;
        const dy = movePreview?.id === ann.id ? movePreview.dy : 0;
        const w = resizePreview?.id === ann.id ? resizePreview.width : ann.width;
        const h = resizePreview?.id === ann.id ? resizePreview.height : ann.height;
        const isSelected = ann.id === selectedAnnotationId;

        return (
          <div
            key={ann.id}
            onPointerDown={(e) => startMovingAnnotation(e, ann)}
            style={{
              left: `${(ann.x + dx) * 100}%`,
              top: `${(ann.y + dy) * 100}%`,
              width: `${w * 100}%`,
              height: `${h * 100}%`,
            }}
            className={`absolute touch-none rounded-[2px] ${
              activeTool === 'select' ? 'cursor-move' : 'pointer-events-none'
            } ${isSelected ? 'ring-2 ring-accent' : ''}`}
          >
            <div
              style={{ backgroundColor: ann.color, opacity: ann.opacity }}
              className="h-full w-full rounded-[2px]"
            />
            {isSelected && activeTool === 'select' && (
              <div
                role="presentation"
                title="Seret untuk mengubah ukuran"
                onPointerDown={(e) => startResizingAnnotation(e, ann)}
                className="absolute -right-1.5 -bottom-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border border-base bg-accent shadow"
              />
            )}
          </div>
        );
      })}

      {/* Live highlight draft */}
      {draftHighlight && (
        <div
          aria-hidden="true"
          style={{
            left: `${Math.min(draftHighlight.startX, draftHighlight.currX) * 100}%`,
            top: `${Math.min(draftHighlight.startY, draftHighlight.currY) * 100}%`,
            width: `${Math.abs(draftHighlight.currX - draftHighlight.startX) * 100}%`,
            height: `${Math.abs(draftHighlight.currY - draftHighlight.startY) * 100}%`,
            backgroundColor: toolSettings.highlightColor,
            opacity: toolSettings.highlightOpacity,
          }}
          className="pointer-events-none absolute rounded-[2px] ring-1 ring-accent"
        />
      )}

      {/* Freehand SVG strokes (movable in select mode with generous hit area) */}
      {(drawAnnotations.length > 0 || draftStroke) && (
        <svg
          width={displayWidth}
          height={displayHeight}
          viewBox={`0 0 ${displayWidth} ${displayHeight}`}
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {drawAnnotations.map((ann) => {
            const dx = movePreview?.id === ann.id ? movePreview.dx : 0;
            const dy = movePreview?.id === ann.id ? movePreview.dy : 0;
            const d = ann.points
              .map(
                (p, idx) =>
                  `${idx === 0 ? 'M' : 'L'} ${(p.x * displayWidth).toFixed(1)} ${(
                    p.y * displayHeight
                  ).toFixed(1)}`,
              )
              .join(' ');
            const isSelected = ann.id === selectedAnnotationId;
            const bounds = isSelected ? getDrawBounds(ann.points) : null;
            const strokePx = Math.max(1, ann.strokeWidth * scale);

            return (
              <g
                key={ann.id}
                transform={
                  dx !== 0 || dy !== 0
                    ? `translate(${(dx * displayWidth).toFixed(1)}, ${(dy * displayHeight).toFixed(1)})`
                    : undefined
                }
              >
                {bounds && (
                  <rect
                    x={bounds.minX * displayWidth - 6}
                    y={bounds.minY * displayHeight - 6}
                    width={Math.max(12, (bounds.maxX - bounds.minX) * displayWidth + 12)}
                    height={Math.max(12, (bounds.maxY - bounds.minY) * displayHeight + 12)}
                    fill="transparent"
                    stroke="#cbf23d"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    rx={3}
                    className={
                      activeTool === 'select' ? 'pointer-events-auto cursor-move touch-none' : ''
                    }
                    onPointerDown={(e) => startMovingAnnotation(e, ann)}
                  />
                )}

                {/* Wide transparent hit target so thin strokes are easy to grab & drag */}
                {activeTool === 'select' && (
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={Math.max(16, strokePx + 12)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="pointer-events-auto cursor-move touch-none"
                    onPointerDown={(e) => startMovingAnnotation(e, ann)}
                  />
                )}

                <path
                  d={d}
                  fill="none"
                  stroke={ann.color}
                  strokeWidth={strokePx}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {draftStroke && draftStroke.length >= 2 && (
            <path
              d={draftStroke
                .map(
                  (p, idx) =>
                    `${idx === 0 ? 'M' : 'L'} ${(p.x * displayWidth).toFixed(1)} ${(
                      p.y * displayHeight
                    ).toFixed(1)}`,
                )
                .join(' ')}
              fill="none"
              stroke={toolSettings.drawColor}
              strokeWidth={Math.max(1, toolSettings.drawWidth * scale)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
      )}

      {/* Embedded images (movable & resizable via bottom-right corner handle) */}
      {imageAnnotations.map((ann) => {
        const dx = movePreview?.id === ann.id ? movePreview.dx : 0;
        const dy = movePreview?.id === ann.id ? movePreview.dy : 0;
        const w = resizePreview?.id === ann.id ? resizePreview.width : ann.width;
        const h = resizePreview?.id === ann.id ? resizePreview.height : ann.height;
        const isSelected = ann.id === selectedAnnotationId;

        return (
          <div
            key={ann.id}
            onPointerDown={(e) => startMovingAnnotation(e, ann)}
            style={{
              left: `${(ann.x + dx) * 100}%`,
              top: `${(ann.y + dy) * 100}%`,
              width: `${w * 100}%`,
              height: `${h * 100}%`,
            }}
            className={`absolute touch-none ${
              activeTool === 'select' ? 'cursor-move' : 'pointer-events-none'
            } ${isSelected ? 'ring-2 ring-accent' : ''}`}
          >
            <img
              src={ann.previewUrl}
              alt={ann.fileName}
              draggable={false}
              className="pointer-events-none h-full w-full object-fill"
            />
            {isSelected && activeTool === 'select' && (
              <div
                role="presentation"
                title="Seret untuk mengubah ukuran gambar"
                onPointerDown={(e) => startResizingAnnotation(e, ann)}
                className="absolute -right-1.5 -bottom-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border border-base bg-accent shadow"
              />
            )}
          </div>
        );
      })}

      {/* Visual signatures (movable & aspect-locked resizable via bottom-right corner handle) */}
      {signatureAnnotations.map((ann) => {
        const dx = movePreview?.id === ann.id ? movePreview.dx : 0;
        const dy = movePreview?.id === ann.id ? movePreview.dy : 0;
        const w = resizePreview?.id === ann.id ? resizePreview.width : ann.width;
        const h = resizePreview?.id === ann.id ? resizePreview.height : ann.height;
        const isSelected = ann.id === selectedAnnotationId;

        return (
          <div
            key={ann.id}
            onPointerDown={(e) => startMovingAnnotation(e, ann)}
            style={{
              left: `${(ann.x + dx) * 100}%`,
              top: `${(ann.y + dy) * 100}%`,
              width: `${w * 100}%`,
              height: `${h * 100}%`,
            }}
            className={`absolute touch-none ${
              activeTool === 'select' ? 'cursor-move' : 'pointer-events-none'
            } ${isSelected ? 'ring-2 ring-accent' : ''}`}
          >
            <img
              src={ann.previewUrl}
              alt={`Tanda tangan ${ann.label}`}
              draggable={false}
              className="pointer-events-none h-full w-full object-fill"
            />
            {isSelected && activeTool === 'select' && (
              <div
                role="presentation"
                title="Seret untuk mengubah ukuran tanda tangan"
                onPointerDown={(e) => startResizingAnnotation(e, ann)}
                className="absolute -right-1.5 -bottom-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border border-base bg-accent shadow"
              />
            )}
          </div>
        );
      })}

      {/* Text overlays (movable) */}
      {textAnnotations.map((ann) => {
        const dx = movePreview?.id === ann.id ? movePreview.dx : 0;
        const dy = movePreview?.id === ann.id ? movePreview.dy : 0;
        const isSelected = ann.id === selectedAnnotationId;

        return (
          <div
            key={ann.id}
            onPointerDown={(e) => startMovingAnnotation(e, ann)}
            style={{
              left: `${(ann.x + dx) * 100}%`,
              top: `${(ann.y + dy) * 100}%`,
              color: ann.color,
              fontSize: `${ann.fontSize * scale}px`,
              lineHeight: ann.lineHeight ?? 1.25,
              fontFamily: getCssFontFamily(ann.fontFamily),
              fontWeight: ann.fontWeight ?? 'normal',
              fontStyle: ann.fontStyle ?? 'normal',
              textAlign: ann.textAlign ?? 'left',
            }}
            className={`absolute max-w-[90%] touch-none whitespace-pre-wrap rounded-[2px] px-1 ${
              activeTool === 'select' ? 'cursor-move' : 'pointer-events-none'
            } ${isSelected ? 'bg-accent/15 ring-2 ring-accent' : ''}`}
          >
            {ann.text || ' '}
          </div>
        );
      })}
    </div>
  );
}
