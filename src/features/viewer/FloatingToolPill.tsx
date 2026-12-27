import {
  ChevronUp,
  Highlighter,
  ImagePlus,
  LayoutGrid,
  Lock,
  MousePointer2,
  PenTool,
  Redo2,
  RotateCcw,
  RotateCw,
  Signature,
  Stamp,
  Type,
  Undo2,
  Wrench,
} from 'lucide-react';
import type { AnnotationTool } from './PageAnnotationOverlay.tsx';
import type { WorkspaceFeatureMode } from './WorkspaceFeatureBar.tsx';

interface FloatingToolPillProps {
  activeFeature: WorkspaceFeatureMode;
  activeTool: AnnotationTool;
  isOrganizeMode: boolean;
  canUndo: boolean;
  canRedo: boolean;
  isSaving: boolean;
  isCollapsed: boolean;
  isVisible?: boolean;
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
  onToggleCollapse: () => void;
  onSelectTool: (tool: AnnotationTool) => void;
  onToggleOrganize: () => void;
  onOpenProtectPdf?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onRotateCurrentPage: (delta: 90 | -90) => void;
}

const EDIT_TOOLS: Array<{
  id: AnnotationTool;
  label: string;
  icon: typeof MousePointer2;
}> = [
  { id: 'select', label: 'Pilih', icon: MousePointer2 },
  { id: 'text', label: 'Teks', icon: Type },
  { id: 'image', label: 'Gambar', icon: ImagePlus },
  { id: 'signature', label: 'Tanda Tangan', icon: Signature },
  { id: 'highlight', label: 'Sorot', icon: Highlighter },
  { id: 'draw', label: 'Gambar bebas', icon: PenTool },
  { id: 'watermark', label: 'Watermark', icon: Stamp },
];

export function FloatingToolPill({
  activeFeature,
  activeTool,
  isOrganizeMode,
  canUndo,
  canRedo,
  isSaving,
  isCollapsed,
  isVisible = true,
  onInteractionStart,
  onInteractionEnd,
  onToggleCollapse,
  onSelectTool,
  onToggleOrganize,
  onOpenProtectPdf,
  onUndo,
  onRedo,
  onRotateCurrentPage,
}: FloatingToolPillProps) {
  const expandLabel = activeFeature === 'edit' ? 'Tampilkan alat edit' : 'Tampilkan alat lihat';
  const toolBtnBase =
    'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-[13px] font-medium transition-colors duration-150 disabled:opacity-35 2xl:px-2.5';
  const iconBtnBase =
    'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text active:bg-base disabled:opacity-35';

  return (
    <div className="pointer-events-none absolute top-3 inset-x-3 z-20 flex justify-center">
      {isCollapsed ? (
        <div
          key="collapsed"
          data-floating-bar-surface
          onMouseEnter={onInteractionStart}
          onMouseLeave={onInteractionEnd}
          onFocusCapture={onInteractionStart}
          onBlurCapture={onInteractionEnd}
          className={`inline-flex items-center justify-center rounded-lg border border-border bg-surface-elevated p-1 transition-opacity duration-150 ease-out ${
            isVisible
              ? 'pointer-events-auto opacity-100 shadow-floating'
              : 'pointer-events-none opacity-0 shadow-none'
          }`}
        >
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={false}
            aria-label={expandLabel}
            title={expandLabel}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface hover:text-text active:bg-base"
          >
            <Wrench className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div
          key="expanded"
          role="toolbar"
          data-floating-bar-surface
          aria-label={activeFeature === 'edit' ? 'Alat edit PDF' : 'Alat lihat PDF'}
          onMouseEnter={onInteractionStart}
          onMouseLeave={onInteractionEnd}
          onFocusCapture={onInteractionStart}
          onBlurCapture={onInteractionEnd}
          className={`flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg border border-border bg-surface-elevated px-1.5 py-1 transition-opacity duration-150 ease-out ${
            isVisible
              ? 'pointer-events-auto opacity-100 shadow-floating'
              : 'pointer-events-none opacity-0 shadow-none'
          }`}
        >
        {activeFeature === 'edit' ? (
          <>
            {EDIT_TOOLS.map((tool) => {
              const Icon = tool.icon;
              const isActive = !isOrganizeMode && activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  aria-pressed={isActive}
                  aria-label={tool.label}
                  title={tool.label}
                  onClick={() => onSelectTool(tool.id)}
                  className={`${toolBtnBase} ${
                    isActive
                      ? 'bg-surface text-accent'
                      : 'text-text-secondary hover:bg-surface hover:text-text active:bg-base'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden 2xl:inline">{tool.label}</span>
                </button>
              );
            })}

            <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />

            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo || isSaving}
              aria-label="Urungkan perubahan"
              title="Urungkan (Ctrl+Z)"
              className={iconBtnBase}
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo || isSaving}
              aria-label="Ulangi perubahan"
              title="Ulangi (Ctrl+Y)"
              className={iconBtnBase}
            >
              <Redo2 className="h-4 w-4" aria-hidden="true" />
            </button>

            <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />

            <button
              type="button"
              aria-pressed={isOrganizeMode}
              onClick={onToggleOrganize}
              aria-label={isOrganizeMode ? 'Kembali ke kanvas dokumen' : 'Buka grid atur halaman'}
              title="Atur halaman"
              className={`${toolBtnBase} ${
                isOrganizeMode
                  ? 'bg-surface text-accent'
                  : 'text-text-secondary hover:bg-surface hover:text-text active:bg-base'
              }`}
            >
              <LayoutGrid className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden 2xl:inline">Atur halaman</span>
            </button>

            {onOpenProtectPdf && (
              <button
                type="button"
                disabled={isSaving}
                onClick={onOpenProtectPdf}
                aria-label="Kunci PDF dengan kata sandi"
                title="Kunci PDF dengan kata sandi"
                className={`${toolBtnBase} text-text-secondary hover:bg-surface hover:text-text active:bg-base`}
              >
                <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden 2xl:inline">Kunci</span>
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              aria-pressed={isOrganizeMode}
              onClick={onToggleOrganize}
              aria-label={isOrganizeMode ? 'Kembali ke mode baca' : 'Buka grid halaman'}
              title="Grid halaman"
              className={`${toolBtnBase} ${
                isOrganizeMode
                  ? 'bg-surface text-accent'
                  : 'text-text-secondary hover:bg-surface hover:text-text active:bg-base'
              }`}
            >
              <LayoutGrid className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Grid halaman</span>
            </button>

            <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />

            <button
              type="button"
              onClick={() => onRotateCurrentPage(-90)}
              aria-label="Putar halaman saat ini ke kiri 90 derajat"
              title="Putar kiri 90°"
              className={iconBtnBase}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onRotateCurrentPage(90)}
              aria-label="Putar halaman saat ini ke kanan 90 derajat"
              title="Putar kanan 90°"
              className={iconBtnBase}
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}

        <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={true}
          aria-label="Sembunyikan bilah alat"
          title="Sembunyikan bilah alat"
          className={iconBtnBase}
        >
          <ChevronUp className="h-4 w-4" aria-hidden="true" />
        </button>
        </div>
      )}
    </div>
  );
}
