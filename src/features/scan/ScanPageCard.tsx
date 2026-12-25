import type { DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Crop,
  Eye,
  FileImage,
  GripVertical,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { ScanPageItem } from '../../services/scan';
import { formatFileSize } from '../home';

interface ScanPageCardProps {
  page: ScanPageItem;
  index: number;
  totalPages: number;
  isDragging: boolean;
  isDragTarget: boolean;
  disabled?: boolean;
  onDragStart: (event: DragEvent<HTMLElement>, id: string) => void;
  onDragOver: (event: DragEvent<HTMLElement>, id: string) => void;
  onDrop: (event: DragEvent<HTMLElement>, id: string) => void;
  onDragEnd: () => void;
  onMoveLeft: (index: number) => void;
  onMoveRight: (index: number) => void;
  onRotate: (id: string) => void;
  onCrop: (id: string) => void;
  onPreview: (id: string) => void;
  onRemove: (id: string) => void;
}

export function ScanPageCard({
  page,
  index,
  totalPages,
  isDragging,
  isDragTarget,
  disabled = false,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMoveLeft,
  onMoveRight,
  onRotate,
  onCrop,
  onPreview,
  onRemove,
}: ScanPageCardProps) {
  const showCropped = Boolean(page.isCropped && page.croppedPreviewUrl);
  const isQuarterTurn = !showCropped && (page.rotation === 90 || page.rotation === 270);
  const displayWidth = showCropped
    ? (page.croppedWidth ?? page.width)
    : isQuarterTurn
      ? page.height
      : page.width;
  const displayHeight = showCropped
    ? (page.croppedHeight ?? page.height)
    : isQuarterTurn
      ? page.width
      : page.height;
  const displaySize = showCropped ? (page.croppedSize ?? page.size) : page.size;
  const isReady = page.quality.status === 'ready';
  const primaryWarning = page.quality.warnings[0];

  return (
    <article
      draggable={!disabled}
      onDragStart={(event) => onDragStart(event, page.id)}
      onDragOver={(event) => onDragOver(event, page.id)}
      onDrop={(event) => onDrop(event, page.id)}
      onDragEnd={onDragEnd}
      className={`group flex flex-col overflow-hidden rounded-lg border bg-surface transition-colors duration-150 ${
        isDragTarget
          ? 'border-accent bg-surface-elevated'
          : 'border-border hover:border-text-secondary/40'
      } ${isDragging ? 'opacity-50' : ''}`}
    >
      {/* Top Card Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            title="Seret untuk mengurutkan"
            className="inline-flex shrink-0 cursor-grab text-text-secondary active:cursor-grabbing"
          >
            <GripVertical className="h-4 w-4" />
          </span>
          <span className="rounded-md bg-base px-2 py-0.5 font-mono-tabular text-xs font-medium text-text">
            Hal {index + 1}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-border bg-base px-1.5 py-0.5 text-xs text-text-secondary">
            {page.source === 'camera' ? (
              <>
                <Camera className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Kamera</span>
              </>
            ) : (
              <>
                <FileImage className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>File</span>
              </>
            )}
          </span>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={() => onRemove(page.id)}
          aria-label={`Hapus halaman ${index + 1} (${page.name})`}
          title="Hapus halaman"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-error/15 hover:text-error disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Preview Thumbnail */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => onPreview(page.id)}
        aria-label={`Pratinjau halaman ${index + 1}: ${page.name}`}
        className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-base p-3 text-left transition-colors hover:bg-surface-elevated/60"
      >
        <img
          src={showCropped ? page.croppedPreviewUrl : page.previewUrl}
          alt={`Halaman scan ${index + 1}: ${page.name}`}
          style={
            showCropped
              ? undefined
              : {
                  transform: `rotate(${page.rotation}deg)${isQuarterTurn ? ' scale(0.75)' : ''}`,
                }
          }
          className="max-h-full max-w-full rounded-sm object-contain transition-transform duration-150"
        />

        {showCropped ? (
          <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md border border-accent/40 bg-surface/95 px-1.5 py-0.5 text-xs font-medium text-accent">
            <Crop className="h-3 w-3" aria-hidden="true" />
            <span>Diluruskan</span>
          </span>
        ) : (
          page.rotation !== 0 && (
            <span className="absolute right-2 bottom-2 rounded-md border border-border bg-surface/90 px-1.5 py-0.5 font-mono-tabular text-xs text-text">
              {page.rotation}°
            </span>
          )
        )}
      </button>

      {/* Metadata & Quality Status */}
      <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
        <div className="space-y-1.5">
          <p className="truncate text-xs font-medium text-text" title={page.name}>
            {page.name}
          </p>
          <p className="font-mono-tabular text-xs text-text-secondary">
            {displayWidth}×{displayHeight} px · {formatFileSize(displaySize)}
          </p>

          {/* Honest Scan & OCR Readiness Indicator */}
          {isReady ? (
            <div className="flex items-center gap-1.5 text-xs text-accent">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Siap dipindai & OCR</span>
            </div>
          ) : (
            <div
              className="flex items-start gap-1.5 text-xs text-error"
              title={page.quality.warnings.map((w) => `${w.label}: ${w.detail}`).join('\n')}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="line-clamp-2">
                {primaryWarning?.label}
                {page.quality.warnings.length > 1
                  ? ` (+${page.quality.warnings.length - 1} catatan)`
                  : ''}
              </span>
            </div>
          )}
        </div>

        {/* Keyboard-Accessible Action Row */}
        <div className="flex items-center justify-between gap-1 border-t border-border pt-2.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={disabled || index === 0}
              onClick={() => onMoveLeft(index)}
              aria-label={`Geser halaman ${index + 1} ke posisi sebelumnya`}
              title="Geser sebelumnya"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-35"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={disabled || index === totalPages - 1}
              onClick={() => onMoveRight(index)}
              aria-label={`Geser halaman ${index + 1} ke posisi berikutnya`}
              title="Geser berikutnya"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-35"
            >
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onCrop(page.id)}
              aria-label={`Crop dan luruskan perspektif halaman ${index + 1}`}
              title="Crop & Koreksi Perspektif"
              className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs transition-colors disabled:opacity-40 ${
                showCropped
                  ? 'border-accent/40 bg-accent/10 text-accent hover:bg-accent/20'
                  : 'border-border bg-base text-text-secondary hover:bg-surface-elevated hover:text-text'
              }`}
            >
              <Crop className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Crop</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRotate(page.id)}
              aria-label={`Putar halaman ${index + 1} 90 derajat searah jarum jam`}
              title="Putar 90°"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPreview(page.id)}
              aria-label={`Inspeksi kualitas halaman ${index + 1}`}
              title="Pratinjau & detail kualitas"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-base text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
