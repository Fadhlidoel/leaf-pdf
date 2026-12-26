import { applyOutputFileSuffix } from './types.ts';

interface FileSuffixInputProps {
  id: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  previewExtension: string;
  placeholder?: string;
}

/**
 * Automatic filename suffix rule to avoid overwriting original files on Save All
 * (UX_RULES.md Section 4).
 */
export function FileSuffixInput({
  id,
  value,
  onChange,
  disabled = false,
  previewExtension,
  placeholder = '_output',
}: FileSuffixInputProps) {
  const preview = applyOutputFileSuffix('document.pdf', value, previewExtension);

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted"
      >
        Akhiran Nama File Output
      </label>
      <input
        id={id}
        type="text"
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 w-full rounded-md border border-border-control bg-surface-elevated px-3 font-mono-tabular text-[12px] text-text placeholder:text-text-muted focus:border-accent disabled:opacity-45"
      />
      <p className="truncate font-mono-tabular text-[11px] text-text-muted">
        Pratinjau: <span className="text-text-secondary">{preview}</span>
      </p>
    </div>
  );
}
