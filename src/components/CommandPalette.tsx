import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Search } from 'lucide-react';

export interface CommandItem {
  id: string;
  label: string;
  group: string;
  keywords?: string[];
  shortcut?: string[];
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  disabled?: boolean;
  onSelect: () => void;
}

interface CommandPaletteProps {
  isOpen: boolean;
  commands: CommandItem[];
  onClose: () => void;
}

export function CommandPalette({ isOpen, commands, onClose }: CommandPaletteProps) {
  if (!isOpen) {
    return null;
  }

  return <CommandPaletteDialog commands={commands} onClose={onClose} />;
}

function CommandPaletteDialog({
  commands,
  onClose,
}: {
  commands: CommandItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    const enabled = commands.filter((cmd) => !cmd.disabled);
    if (!q) return enabled;

    return enabled.filter((cmd) => {
      if (cmd.label.toLowerCase().includes(q)) return true;
      if (cmd.group.toLowerCase().includes(q)) return true;
      return cmd.keywords?.some((kw) => kw.toLowerCase().includes(q)) ?? false;
    });
  }, [commands, query]);

  const clampedActiveIndex =
    filteredCommands.length === 0 ? -1 : Math.min(activeIndex, filteredCommands.length - 1);

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();

    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleWindowKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !dialogRef.current.contains(document.activeElement)) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }

    window.addEventListener('keydown', handleWindowKeyDown);
    return () => window.removeEventListener('keydown', handleWindowKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (clampedActiveIndex < 0) return;
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(
      `[data-command-index="${clampedActiveIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [clampedActiveIndex]);

  function handleExecute(command: CommandItem) {
    onClose();
    command.onSelect();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (filteredCommands.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredCommands.length);
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length);
      return;
    }

    if (event.key === 'Enter' && clampedActiveIndex >= 0) {
      event.preventDefault();
      handleExecute(filteredCommands[clampedActiveIndex]);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh]"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Palet Perintah"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating"
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <label htmlFor="command-palette-input" className="sr-only">
            Cari perintah
          </label>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="Ketik perintah atau aksi..."
            className="w-full rounded-md bg-transparent px-1.5 py-0.5 text-sm text-text placeholder:text-text-secondary"
          />
          <kbd className="hidden rounded-md border border-border bg-base px-1.5 py-0.5 font-mono-tabular text-xs text-text-secondary sm:inline">
            Esc
          </kbd>
        </div>

        <div
          ref={listRef}
          role="listbox"
          aria-label="Daftar perintah"
          className="max-h-80 overflow-y-auto p-2"
        >
          {filteredCommands.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-text-secondary">
              Tidak ada perintah yang cocok dengan &ldquo;{query}&rdquo;.
            </p>
          ) : (
            filteredCommands.map((cmd, index) => {
              const Icon = cmd.icon;
              const isSelected = index === clampedActiveIndex;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-command-index={index}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => handleExecute(cmd)}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left transition-colors duration-150 ${
                    isSelected
                      ? 'bg-surface text-text'
                      : 'text-text-secondary hover:bg-surface/70 hover:text-text'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isSelected ? 'text-accent' : 'text-text-secondary'
                      }`}
                      aria-hidden={true}
                    />
                    <span className="truncate text-sm font-medium">{cmd.label}</span>
                  </span>

                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="hidden text-xs text-text-secondary sm:inline">
                      {cmd.group}
                    </span>
                    {cmd.shortcut && (
                      <span className="flex items-center gap-1">
                        {cmd.shortcut.map((key) => (
                          <kbd
                            key={key}
                            className="rounded-md border border-border bg-base px-1.5 py-0.5 font-mono-tabular text-xs text-text-secondary"
                          >
                            {key}
                          </kbd>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-surface px-4 py-2 text-xs text-text-secondary">
          <span>Gunakan panah atas/bawah dan Enter</span>
          <span className="font-mono-tabular">{filteredCommands.length} aksi</span>
        </div>
      </div>
    </div>
  );
}
