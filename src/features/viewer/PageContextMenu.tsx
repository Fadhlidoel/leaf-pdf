import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  RotateCcw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { PageRotationDelta } from '../../services/pdf';

export interface PageContextMenuState {
  pageId: string;
  x: number;
  y: number;
}

interface PageContextMenuProps {
  pageId: string;
  displayPageNumber: number;
  rotationDelta: PageRotationDelta;
  x: number;
  y: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
  canDelete: boolean;
  onRotate: (pageId: string, delta: 90 | -90 | 180) => void;
  onMove: (pageId: string, direction: -1 | 1) => void;
  onDelete: (pageId: string) => void;
  onClose: () => void;
}

const VIEWPORT_MARGIN = 8;

export function PageContextMenu({
  pageId,
  displayPageNumber,
  rotationDelta,
  x,
  y,
  canMoveUp,
  canMoveDown,
  canDelete,
  onRotate,
  onMove,
  onDelete,
  onClose,
}: PageContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: x,
    top: y,
  });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.height - VIEWPORT_MARGIN);

    setPosition({
      left: Math.min(Math.max(VIEWPORT_MARGIN, x), maxLeft),
      top: Math.min(Math.max(VIEWPORT_MARGIN, y), maxTop),
    });
  }, [x, y]);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>(
          'button[role="menuitem"]:not(:disabled)',
        );
        if (!buttons || buttons.length === 0) return;

        event.preventDefault();
        const items = Array.from(buttons);
        const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
        const nextIndex =
          event.key === 'ArrowDown'
            ? (currentIndex + 1) % items.length
            : (currentIndex - 1 + items.length) % items.length;
        items[nextIndex]?.focus();
      }
    }

    function handleWindowChange() {
      onClose();
    }

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleWindowChange);
    window.addEventListener('scroll', handleWindowChange, true);

    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleWindowChange);
      window.removeEventListener('scroll', handleWindowChange, true);
    };
  }, [onClose]);

  const itemClass =
    'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] text-text transition-colors duration-150 hover:bg-hover disabled:opacity-40 disabled:hover:bg-transparent';

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Aksi halaman ${displayPageNumber}`}
      style={{ left: `${position.left}px`, top: `${position.top}px` }}
      onContextMenu={(event) => event.preventDefault()}
      className="fixed z-50 min-w-[210px] rounded-lg border border-border bg-surface-elevated p-1.5 shadow-floating"
    >
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
        <span className="font-mono-tabular font-medium text-text-secondary">
          Halaman {displayPageNumber}
        </span>
        {rotationDelta !== 0 && (
          <span className="rounded bg-base px-1.5 py-0.5 font-mono-tabular text-[11px] text-accent">
            +{rotationDelta}°
          </span>
        )}
      </div>

      <div role="separator" className="my-1 h-px bg-border" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onRotate(pageId, -90);
          onClose();
        }}
        className={itemClass}
      >
        <RotateCcw className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
        <span>Putar kiri 90°</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onRotate(pageId, 90);
          onClose();
        }}
        className={itemClass}
      >
        <RotateCw className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
        <span>Putar kanan 90°</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onRotate(pageId, 180);
          onClose();
        }}
        className={itemClass}
      >
        <RotateCw className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
        <span>Putar 180°</span>
      </button>

      <div role="separator" className="my-1 h-px bg-border" />

      <button
        type="button"
        role="menuitem"
        disabled={!canMoveUp}
        onClick={() => {
          onMove(pageId, -1);
          onClose();
        }}
        className={itemClass}
      >
        <ArrowUp className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
        <span>Pindah ke atas</span>
      </button>

      <button
        type="button"
        role="menuitem"
        disabled={!canMoveDown}
        onClick={() => {
          onMove(pageId, 1);
          onClose();
        }}
        className={itemClass}
      >
        <ArrowDown className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
        <span>Pindah ke bawah</span>
      </button>

      <div role="separator" className="my-1 h-px bg-border" />

      <button
        type="button"
        role="menuitem"
        disabled={!canDelete}
        title={canDelete ? 'Hapus halaman' : 'Minimal 1 halaman harus tersisa'}
        onClick={() => {
          onDelete(pageId);
          onClose();
        }}
        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] text-error transition-colors duration-150 hover:bg-error/15 disabled:opacity-40 disabled:hover:bg-transparent"
      >
        <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Hapus halaman</span>
      </button>
    </div>
  );
}
