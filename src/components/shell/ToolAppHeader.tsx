import type { ReactNode } from 'react';
import { LeafPdfBrand } from '../LeafPdfLogo.tsx';

interface ToolAppHeaderProps {
  rightSlot?: ReactNode;
}

/**
 * DESIGN.md Section 4.2: 52px App Header / Sub-Toolbar for Dedicated Tool Tabs,
 * matching reference/03-compress.jpeg, 04-merge.jpeg, and 05-split.jpeg.
 */
export function ToolAppHeader({ rightSlot }: ToolAppHeaderProps) {
  return (
    <header className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-border bg-surface px-5">
      <LeafPdfBrand markSize={24} />

      {rightSlot && <div className="flex items-center gap-2">{rightSlot}</div>}
    </header>
  );
}
