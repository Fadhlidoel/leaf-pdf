import type { ReactNode } from 'react';

interface RadioOptionCardProps {
  title: string;
  description: string;
  selected: boolean;
  disabled?: boolean;
  badge?: ReactNode;
  onSelect: () => void;
}

/**
 * DESIGN.md Section 5D Radio Option Card for right-side Settings Inspector.
 */
export function RadioOptionCard({
  title,
  description,
  selected,
  disabled = false,
  badge,
  onSelect,
}: RadioOptionCardProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={`flex w-full items-start gap-3 rounded-lg border px-3.5 py-3 text-left transition-colors duration-150 disabled:pointer-events-none disabled:opacity-45 ${
        selected
          ? 'border-[1.5px] border-accent bg-[rgba(203,242,61,0.04)]'
          : 'border-border bg-surface-elevated hover:border-border-strong hover:bg-hover'
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
          selected ? 'border-accent' : 'border-border-control'
        }`}
      >
        {selected && <span className="h-2 w-2 rounded-full bg-accent" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-text">{title}</span>
          {badge}
        </span>
        <span className="mt-0.5 block text-[12px] leading-snug text-text-secondary">
          {description}
        </span>
      </span>
    </button>
  );
}
