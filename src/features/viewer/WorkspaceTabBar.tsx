import { FileText, Home, Loader2, Plus, X } from 'lucide-react';

export interface WorkspaceTabDescriptor {
  id: string;
  name: string;
  isDirty: boolean;
}

interface WorkspaceTabBarProps {
  tabs: WorkspaceTabDescriptor[];
  activeTabId: string;
  isOpeningTab: boolean;
  onGoHome: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onOpenNewTab: () => void;
}

export function WorkspaceTabBar({
  tabs,
  activeTabId,
  isOpeningTab,
  onGoHome,
  onSelectTab,
  onCloseTab,
  onOpenNewTab,
}: WorkspaceTabBarProps) {
  return (
    <div className="flex h-10 shrink-0 items-stretch border-b border-border bg-surface">
      {/* Return to Home button */}
      <button
        type="button"
        onClick={onGoHome}
        aria-label="Kembali ke Beranda"
        title="Beranda"
        className="inline-flex shrink-0 items-center gap-2 border-r border-border px-3 text-[13px] font-medium text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text active:bg-base"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-accent"
        >
          <path
            d="M19.5 4.5C12.5 4.5 6.5 7.5 5 15.5C4.8 16.6 5.4 17.5 6.4 17.8C13.8 19.6 19.5 14 19.5 4.5Z"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path
            d="M5 19.5C7.5 15.5 11.2 12.2 16 9.5"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
        <Home className="h-3.5 w-3.5 sm:hidden" aria-hidden="true" />
        <span className="hidden sm:inline">Beranda</span>
      </button>

      {/* Open document tabs */}
      <div
        role="tablist"
        aria-label="Tab dokumen PDF terbuka"
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className={`group relative flex max-w-[240px] min-w-[132px] shrink-0 items-center border-r border-border transition-colors duration-150 ${
                isActive
                  ? 'bg-base text-text'
                  : 'bg-surface text-text-secondary hover:bg-surface-elevated hover:text-text'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.id)}
                title={tab.name}
                className="flex h-full min-w-0 flex-1 items-center gap-2 pr-1 pl-3 text-left text-[13px] font-medium"
              >
                <FileText
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isActive ? 'text-accent' : 'text-text-secondary'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{tab.name}</span>
                {tab.isDirty && (
                  <span
                    title="Belum disimpan"
                    aria-label="Perubahan belum disimpan"
                    className="shrink-0 font-mono-tabular text-xs font-semibold text-accent"
                  >
                    *
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseTab(tab.id);
                }}
                aria-label={`Tutup tab ${tab.name}`}
                title={`Tutup ${tab.name}`}
                className="mr-1.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text active:bg-border/60"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              {isActive && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-accent"
                />
              )}
            </div>
          );
        })}

        {/* Open new PDF tab button */}
        <button
          type="button"
          disabled={isOpeningTab}
          onClick={onOpenNewTab}
          aria-label="Buka file PDF di tab baru"
          title="Buka PDF di tab baru (Ctrl+O)"
          className="inline-flex h-full w-10 shrink-0 items-center justify-center text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text active:bg-base disabled:opacity-45"
        >
          {isOpeningTab ? (
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          ) : (
            <Plus className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}
