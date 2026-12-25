import type { ReactNode } from 'react';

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
      <div className="flex items-center gap-2.5">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-accent"
        >
          <path
            d="M19.5 4.5C12.5 4.5 6.5 7.5 5 15.5C4.8 16.6 5.4 17.5 6.4 17.8C13.8 19.6 19.5 14 19.5 4.5Z"
            fill="currentColor"
            fillOpacity="0.9"
          />
          <path
            d="M5 19.5C7.8 15.5 11.4 12.2 16 9.5"
            stroke="#0E0F11"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        <span className="text-[15px] font-semibold tracking-tight text-text">Leaf PDF</span>
      </div>

      {rightSlot && <div className="flex items-center gap-2">{rightSlot}</div>}
    </header>
  );
}
